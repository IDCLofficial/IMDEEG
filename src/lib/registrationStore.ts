import { splitCourseCountLabel } from "./courseStreams";
import { CsvError, withCsvMutation } from "./csv";
import { DatabaseQueueFullError, getDb } from "./db";
import { invalidateExamCachesForNins } from "./redisRegistrationSync";
import {
	apiRowToDbParams,
	dbRowToApiRow,
	isPgUniqueViolation,
	normalizeRegistrationRow,
	REGISTRATION_CSV_HEADERS,
	sqlColumns,
	sqlInsertPlaceholders,
	sqlUpdateSet,
	uniqueViolationMessage,
	type RegistrationCsvRow,
} from "./registrationsDb";
import {
	assertCanonicalHeaders,
	findRegistrationIndex,
	readRegistrationsCsv,
	REGISTRATIONS_CSV_KEY,
} from "./registrationsCsv";

export type RegistrationDataSource = "db" | "csv";

export function getRegistrationDataSource(): RegistrationDataSource {
	const v = process.env.REGISTRATIONS_DATA_SOURCE?.trim().toLowerCase();
	return v === "csv" ? "csv" : "db";
}

export function isCsvSource() {
	return getRegistrationDataSource() === "csv";
}

export const UNASSIGNED_COURSE_FILTER = "__ADMIN_UNASSIGNED_COURSE__";

const UUID_RE =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidRegistrationId(id: string) {
	return UUID_RE.test(id);
}

function normalizeEmail(value: unknown) {
	return String(value ?? "").trim().toLowerCase();
}

function normalizePhone(value: unknown) {
	let digits = String(value ?? "").replace(/\D/g, "");
	if (digits.startsWith("234") && digits.length >= 13) digits = digits.slice(3);
	if (digits.startsWith("0") && digits.length === 11) digits = digits.slice(1);
	return digits;
}

function normalizeNin(value: unknown) {
	return String(value ?? "").replace(/\D/g, "");
}

function cleanText(value: unknown) {
	return String(value ?? "").trim();
}

function isTruthyBool(value: unknown) {
	const v = String(value ?? "").trim().toLowerCase();
	return v === "true" || v === "1" || v === "yes";
}

function parseDateMs(value: unknown) {
	const t = new Date(String(value ?? "")).getTime();
	return Number.isNaN(t) ? 0 : t;
}

function sortRows(rows: RegistrationCsvRow[], sort: string) {
	const desc = sort.startsWith("-");
	const key = (desc ? sort.slice(1) : sort) as keyof RegistrationCsvRow;
	if (!REGISTRATION_CSV_HEADERS.includes(key as (typeof REGISTRATION_CSV_HEADERS)[number])) {
		return rows;
	}
	const out = [...rows];
	out.sort((a, b) => {
		const av = a[key] ?? "";
		const bv = b[key] ?? "";
		let cmp = 0;
		if (key === "created_at" || key === "updated_at" || key === "cohort5_next_steps_email_sent_at") {
			cmp = parseDateMs(av) - parseDateMs(bv);
		} else {
			cmp = String(av).localeCompare(String(bv));
		}
		return desc ? -cmp : cmp;
	});
	return out;
}

function matchesFilters(row: RegistrationCsvRow, filters: Record<string, string>) {
	for (const [key, value] of Object.entries(filters)) {
		if (!value) continue;
		if (!REGISTRATION_CSV_HEADERS.includes(key as (typeof REGISTRATION_CSV_HEADERS)[number])) continue;
		const rv = String(row[key as keyof RegistrationCsvRow] ?? "");
		if (key === "selected_course" && value === UNASSIGNED_COURSE_FILTER) {
			if (rv.trim()) return false;
			continue;
		}
		if (key === "email") {
			if (normalizeEmail(rv) !== normalizeEmail(value)) return false;
		} else if (key === "phone_number") {
			if (normalizePhone(rv) !== normalizePhone(value)) return false;
		} else {
			if (rv.trim().toLowerCase() !== value.trim().toLowerCase()) return false;
		}
	}
	return true;
}

function rowValue(row: RegistrationCsvRow, key: keyof RegistrationCsvRow) {
	return String(row[key] ?? "").trim();
}

function duplicateMessage(field: "nin" | "email" | "phoneNumber" | "accountNumber", label: string) {
	return { field, message: `This ${label} has already been registered.` };
}

export function findCsvDuplicate(
	rows: RegistrationCsvRow[],
	candidate: RegistrationCsvRow,
	ignoreId?: string,
): { field: string; message: string; constraint?: string } | null {
	for (const row of rows) {
		if (ignoreId && row.id === ignoreId) continue;
		if (candidate.id && row.id === candidate.id) {
			return { field: "id", message: "A row with this id already exists.", constraint: "registrations_pkey" };
		}
		if (rowValue(candidate, "nin") && rowValue(row, "nin") === rowValue(candidate, "nin")) {
			return { ...duplicateMessage("nin", "NIN"), constraint: "registrations_nin_key" };
		}
		if (normalizeEmail(candidate.email) && normalizeEmail(row.email) === normalizeEmail(candidate.email)) {
			return { ...duplicateMessage("email", "Email address"), constraint: "registrations_email_key" };
		}
		if (normalizePhone(candidate.phone_number) && normalizePhone(row.phone_number) === normalizePhone(candidate.phone_number)) {
			return { ...duplicateMessage("phoneNumber", "Phone number"), constraint: "registrations_phone_number_key" };
		}
		const cBank = normalizeEmail(rowValue(candidate, "bank_name"));
		const nBank = normalizeEmail(rowValue(row, "bank_name"));
		const cAcct = rowValue(candidate, "account_number");
		const nAcct = rowValue(row, "account_number");
		if (cBank && cAcct && cBank === nBank && cAcct === nAcct) {
			return { ...duplicateMessage("accountNumber", "Account number for this bank"), constraint: "registrations_bank_account_key" };
		}
	}
	return null;
}

export class RegistrationStoreError extends Error {
	status: number;
	errors?: Record<string, string[]>;
	constructor(message: string, status = 400, errors?: Record<string, string[]>) {
		super(message);
		this.status = status;
		this.errors = errors;
	}
}

function throwDuplicate(dup: { field: string; message: string; constraint?: string }): never {
	if (dup.field === "id") throw new RegistrationStoreError(dup.message, 409);
	throw new RegistrationStoreError("Duplicate value.", 409, { [dup.field]: [dup.message] });
}

export type RegistrationCreateInput = Record<string, unknown>;

// --- CSV helpers ---

type CsvIndex = { rows: RegistrationCsvRow[]; byNin: Map<string, RegistrationCsvRow[]> };
let csvIndex: CsvIndex | null = null;

function getCsvIndex(rows: RegistrationCsvRow[]): CsvIndex {
	if (csvIndex && csvIndex.rows === rows) return csvIndex;
	const byNin = new Map<string, RegistrationCsvRow[]>();
	for (const row of rows) {
		const nin = normalizeNin(row.nin);
		if (!nin) continue;
		const bucket = byNin.get(nin);
		if (bucket) bucket.push(row);
		else byNin.set(nin, [row]);
	}
	csvIndex = { rows, byNin };
	return csvIndex;
}

async function csvRowsIndexed() {
	const { rows } = await readRegistrationsCsv();
	return getCsvIndex(rows);
}

async function csvList(opts: {
	limit: number;
	offset: number;
	sort: string;
	filters: Record<string, string>;
	search?: string;
}) {
	const { rows } = await readRegistrationsCsv();
	const search = opts.search?.trim().toLowerCase() ?? "";
	const ninOnly =
		!search &&
		Object.keys(opts.filters).length === 1 &&
		typeof opts.filters.nin === "string" &&
		opts.filters.nin.trim() !== "";
	let source = rows;
	if (ninOnly) {
		const idx = getCsvIndex(rows);
		source = idx.byNin.get(normalizeNin(opts.filters.nin)) ?? [];
	}
	let filtered = source.filter((r) =>
		matchesFilters(r, opts.filters) &&
		(!search || [r.id, r.full_name, r.email, r.phone_number, r.nin]
			.some((value) => value.toLowerCase().includes(search))),
	);
	filtered = sortRows(filtered, opts.sort);
	const total = filtered.length;
	const data = filtered.slice(opts.offset, opts.offset + opts.limit);
	return { total, data };
}

async function csvGetById(id: string) {
	const { rows } = await readRegistrationsCsv();
	return rows.find((r) => r.id === id) ?? null;
}

async function csvCourseCounts() {
	const { rows } = await readRegistrationsCsv();
	const counts = new Map<
		string,
		{ course: string; count: number; selected_course: string; course_stream: string }
	>();
	for (const row of rows) {
		const selectedCourse = row.selected_course.trim();
		const stream = row.course_stream.trim();
		const course = splitCourseCountLabel(selectedCourse, stream);
		const key = `${selectedCourse.toLowerCase()}::${stream}`;
		const existing = counts.get(key);
		counts.set(key, {
			course: existing?.course ?? course,
			count: (existing?.count ?? 0) + 1,
			selected_course: selectedCourse,
			course_stream: stream,
		});
	}
	return [...counts.values()]
		.sort((a, b) => b.count - a.count || a.course.localeCompare(b.course));
}

async function csvCreate(input: RegistrationCreateInput) {
	const candidate = normalizeRegistrationRow(input, { forCreate: true });
	const result = await withCsvMutation(REGISTRATIONS_CSV_KEY, async () => {
		const { rows } = await readRegistrationsCsv();
		const dup = findCsvDuplicate(rows, candidate);
		if (dup) throwDuplicate(dup);
		return { rows: [...rows, candidate] };
	});
	void result;
	return candidate;
}

async function csvUpdate(id: string, patch: Record<string, unknown>) {
	let updated: RegistrationCsvRow | null = null;
	await withCsvMutation(REGISTRATIONS_CSV_KEY, async () => {
		const { rows } = await readRegistrationsCsv();
		const index = findRegistrationIndex(rows, id);
		if (index < 0) {
			throw new RegistrationStoreError("Registration not found.", 404);
		}
		const next = normalizeRegistrationRow(patch, { existing: rows[index] });
		// prevent id change issues
		next.id = rows[index].id;
		const dup = findCsvDuplicate(rows, next, id);
		if (dup) throwDuplicate(dup);
		rows[index] = next;
		updated = next;
		return { rows };
	});
	if (!updated) throw new RegistrationStoreError("Registration not found.", 404);
	return updated;
}

async function csvDelete(id: string) {
	let deleted: RegistrationCsvRow | null = null;
	await withCsvMutation(REGISTRATIONS_CSV_KEY, async () => {
		const { rows } = await readRegistrationsCsv();
		const index = findRegistrationIndex(rows, id);
		if (index < 0) throw new RegistrationStoreError("Registration not found.", 404);
		deleted = rows[index];
		rows.splice(index, 1);
		return { rows };
	});
	return deleted as unknown as RegistrationCsvRow;
}

async function csvLookup(email?: string | null, phone?: string | null) {
	const { rows } = await readRegistrationsCsv();
	const e = email ? normalizeEmail(email) : "";
	const p = phone ? normalizePhone(phone) : "";
	const found = rows.find((r) => {
		const em = e ? normalizeEmail(r.email) === e : true;
		const ph = p ? normalizePhone(r.phone_number) === p : true;
		if (e && p) return em && ph;
		if (e) return em;
		if (p) return ph;
		return false;
	});
	return found ?? null;
}

async function csvLookupByNin(nin: string) {
	const idx = await csvRowsIndexed();
	const target = normalizeNin(nin);
	return idx.byNin.get(target)?.[0] ?? null;
}

async function csvImportRows(incoming: RegistrationCsvRow[], mode: "replace" | "merge") {
	let total = 0;
	let created = 0;
	let updated = 0;
	await withCsvMutation(REGISTRATIONS_CSV_KEY, async () => {
		const { rows } = await readRegistrationsCsv();
		if (mode === "replace") {
			// validate duplicates within incoming
			const seen = new Set<string>();
			for (const r of incoming) {
				if (seen.has(r.id)) throw new RegistrationStoreError(`Duplicate id in CSV import: ${r.id}`, 409);
				seen.add(r.id);
			}
			// also uniqueness by fields
			const byNin = new Set<string>(), byEmail = new Set<string>(), byPhone = new Set<string>(), byBank = new Set<string>();
			for (const r of incoming) {
				const nin = rowValue(r, "nin"); if (nin) { if (byNin.has(nin)) throw new RegistrationStoreError("Duplicate NIN in CSV import.", 409); byNin.add(nin); }
				const em = normalizeEmail(r.email); if (em) { if (byEmail.has(em)) throw new RegistrationStoreError("Duplicate email in CSV import.", 409); byEmail.add(em); }
				const ph = normalizePhone(r.phone_number); if (ph) { if (byPhone.has(ph)) throw new RegistrationStoreError("Duplicate phone in CSV import.", 409); byPhone.add(ph); }
				const bank = normalizeEmail(rowValue(r, "bank_name")); const acct = rowValue(r, "account_number");
				if (bank && acct) { const k = bank + "::" + acct; if (byBank.has(k)) throw new RegistrationStoreError("Duplicate bank account in CSV import.", 409); byBank.add(k); }
			}
			total = incoming.length; created = incoming.length; updated = 0;
			return { rows: incoming };
		}
		const map = new Map(rows.map((r) => [r.id, r] as const));
		for (const row of incoming) {
			const others = Array.from(map.values()).filter((r) => r.id !== row.id);
			const dup = findCsvDuplicate(others, row, row.id);
			if (dup) throwDuplicate(dup);
			const exists = map.has(row.id);
			map.set(row.id, row);
			total += 1;
			if (exists) updated += 1; else created += 1;
		}
		// preserve existing order, append new ones at end
		const merged: RegistrationCsvRow[] = [];
		const seen = new Set<string>();
		for (const r of rows) { const n = map.get(r.id); if (n) { merged.push(n); seen.add(r.id); } }
		for (const [id, r] of map.entries()) { if (!seen.has(id)) merged.push(r); }
		return { rows: merged };
	});
	return { total, created, updated };
}

function csvMarkEmailConfirmed(id: string) {
	return withCsvMutation(REGISTRATIONS_CSV_KEY, async () => {
		const { rows } = await readRegistrationsCsv();
		const index = findRegistrationIndex(rows, id);
		if (index < 0) return;
		if (rows[index].email_confirmed === "true") return;
		rows[index] = { ...rows[index], email_confirmed: "true" };
		return { rows };
	});
}

function csvMarkCohort5NextStepsSent(ids: string[]) {
	if (ids.length === 0) return Promise.resolve();
	const set = new Set(ids);
	const now = new Date().toISOString();
	return withCsvMutation(REGISTRATIONS_CSV_KEY, async () => {
		const { rows } = await readRegistrationsCsv();
		let changed = false;
		for (let i = 0; i < rows.length; i++) {
			if (set.has(rows[i].id) && !rows[i].cohort5_next_steps_email_sent_at) {
				rows[i] = { ...rows[i], cohort5_next_steps_email_sent_at: now };
				changed = true;
			}
		}
		if (!changed) return;
		return { rows };
	});
}

// --- DB helpers ---

async function dbList(opts: {
	limit: number;
	offset: number;
	sort: string;
	filters: Record<string, string>;
	search?: string;
}) {
	const db = getDb();
	const desc = opts.sort.startsWith("-");
	const sortKey = desc ? opts.sort.slice(1) : opts.sort;
	const sortColumn = REGISTRATION_CSV_HEADERS.includes(sortKey as (typeof REGISTRATION_CSV_HEADERS)[number])
		? sortKey
		: "created_at";
	const where: string[] = [];
	const values: unknown[] = [];
	for (const [key, value] of Object.entries(opts.filters)) {
		if (!value) continue;
		if (!REGISTRATION_CSV_HEADERS.includes(key as (typeof REGISTRATION_CSV_HEADERS)[number])) continue;
		if (key === "selected_course" && value === UNASSIGNED_COURSE_FILTER) {
			where.push(`NULLIF(BTRIM(selected_course), '') IS NULL`);
			continue;
		}
		values.push(value);
		if (key === "email") where.push(`LOWER(BTRIM(email)) = LOWER(BTRIM($${values.length}))`);
		else if (key === "phone_number") where.push(`regexp_replace(phone_number, '[^0-9]', '', 'g') = regexp_replace($${values.length}, '[^0-9]', '', 'g')`);
		else if (key === "selected_course") where.push(`LOWER(BTRIM(selected_course)) = LOWER(BTRIM($${values.length}))`);
		// `nin` is `character(11)`, not `text` — casting the column (the generic branch below)
		// stops Postgres from using the unique index on it, forcing a full table scan on every
		// lookup. Casting the parameter instead keeps the comparison on the indexed type.
		else if (key === "nin") where.push(`"nin" = $${values.length}::character(11)`);
		else where.push(`"${key}"::text = $${values.length}`);
	}
	const search = opts.search?.trim();
	if (search) {
		values.push(`%${search}%`);
		const parameter = `$${values.length}`;
		where.push(`(id::text ILIKE ${parameter} OR full_name ILIKE ${parameter} OR email ILIKE ${parameter} OR phone_number ILIKE ${parameter} OR nin ILIKE ${parameter})`);
	}
	const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
	const count = await db.query(`SELECT count(*)::int AS total FROM registrations ${whereSql}`, values);
	const dataValues = [...values, opts.limit, opts.offset];
	const result = await db.query(
		`SELECT ${sqlColumns()} FROM registrations ${whereSql} ORDER BY "${sortColumn}" ${desc ? "DESC" : "ASC"} LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
		dataValues,
	);
	return { total: Number(count.rows[0]?.total ?? 0), data: result.rows.map((r) => dbRowToApiRow(r as Record<string, unknown>)) };
}

async function dbGetById(id: string) {
	const db = getDb();
	const result = await db.query(`SELECT ${sqlColumns()} FROM registrations WHERE id = $1::uuid LIMIT 1`, [id]);
	return result.rows[0] ? dbRowToApiRow(result.rows[0] as Record<string, unknown>) : null;
}

async function dbCourseCounts() {
	const db = getDb();
	const result = await db.query(
		`WITH normalized_courses AS (
			SELECT COALESCE(NULLIF(BTRIM(selected_course), ''), 'Course not selected') AS selected_course,
				NULLIF(BTRIM(course_stream), '') AS course_stream
			FROM registrations
		)
		SELECT
			selected_course,
			COALESCE(course_stream, '') AS course_stream,
			COUNT(*)::int AS count
		FROM normalized_courses
		GROUP BY 1, 2`,
	);
	return result.rows
		.map((row) => ({
			course: splitCourseCountLabel(row.selected_course, row.course_stream),
			count: Number(row.count),
			selected_course: String(row.selected_course),
			course_stream: String(row.course_stream ?? ""),
		}))
		.sort((a, b) => b.count - a.count || a.course.localeCompare(b.course));
}

async function dbCreate(input: RegistrationCreateInput) {
	const candidate = normalizeRegistrationRow(input, { forCreate: true });
	const params = apiRowToDbParams(candidate);
	const db = getDb();
	try {
		const result = await db.query(
			`INSERT INTO registrations (${sqlColumns()}) VALUES (${sqlInsertPlaceholders()}) RETURNING ${sqlColumns()}`,
			params,
		);
		return dbRowToApiRow(result.rows[0] as Record<string, unknown>);
	} catch (error) {
		if (isPgUniqueViolation(error)) {
			const msg = uniqueViolationMessage(error.constraint);
			const fieldMap: Record<string, string> = { registrations_nin_key: "nin", registrations_email_key: "email", registrations_phone_number_key: "phoneNumber", registrations_bank_account_key: "accountNumber" };
			const field = error.constraint ? fieldMap[error.constraint] : undefined;
			if (field) throw new RegistrationStoreError("Duplicate value.", 409, { [field]: [msg] });
			throw new RegistrationStoreError(msg, 409);
		}
		throw error;
	}
}

async function dbUpdate(id: string, patch: Record<string, unknown>) {
	const db = getDb();
	const existing = await dbGetById(id);
	if (!existing) throw new RegistrationStoreError("Registration not found.", 404);
	const next = normalizeRegistrationRow(patch, { existing });
	next.id = existing.id;
	const params = apiRowToDbParams(next);
	try {
		const result = await db.query(
			`INSERT INTO registrations (${sqlColumns()}) VALUES (${sqlInsertPlaceholders()})
			 ON CONFLICT (id) DO UPDATE SET ${sqlUpdateSet()} RETURNING ${sqlColumns()}`,
			params,
		);
		return dbRowToApiRow(result.rows[0] as Record<string, unknown>);
	} catch (error) {
		if (isPgUniqueViolation(error)) {
			const msg = uniqueViolationMessage(error.constraint);
			const fieldMap: Record<string, string> = { registrations_nin_key: "nin", registrations_email_key: "email", registrations_phone_number_key: "phoneNumber", registrations_bank_account_key: "accountNumber" };
			const field = error.constraint ? fieldMap[error.constraint] : undefined;
			if (field) throw new RegistrationStoreError("Duplicate value.", 409, { [field]: [msg] });
			throw new RegistrationStoreError(msg, 409);
		}
		throw error;
	}
}

async function dbDelete(id: string) {
	const db = getDb();
	const result = await db.query(`DELETE FROM registrations WHERE id = $1::uuid RETURNING ${sqlColumns()}`, [id]);
	if (!result.rows[0]) throw new RegistrationStoreError("Registration not found.", 404);
	return dbRowToApiRow(result.rows[0] as Record<string, unknown>);
}

async function dbLookup(email?: string | null, phone?: string | null) {
	const db = getDb();
	let result;
	if (email && phone) {
		result = await db.query(
			`SELECT * FROM registrations WHERE LOWER(BTRIM(email)) = LOWER(BTRIM($1))
			 AND ((CASE WHEN regexp_replace(phone_number, '[^0-9]', '', 'g') LIKE '234%' THEN '0' || SUBSTRING(regexp_replace(phone_number, '[^0-9]', '', 'g') FROM 4) ELSE regexp_replace(phone_number, '[^0-9]', '', 'g') END)
			 = (CASE WHEN regexp_replace($2, '[^0-9]', '', 'g') LIKE '234%' THEN '0' || SUBSTRING(regexp_replace($2, '[^0-9]', '', 'g') FROM 4) ELSE regexp_replace($2, '[^0-9]', '', 'g') END)) LIMIT 1`,
			[email, phone],
		);
	} else if (email) {
		result = await db.query(`SELECT * FROM registrations WHERE LOWER(BTRIM(email)) = LOWER(BTRIM($1)) LIMIT 1`, [email]);
	} else {
		result = await db.query(
			`SELECT * FROM registrations WHERE ((CASE WHEN regexp_replace(phone_number, '[^0-9]', '', 'g') LIKE '234%' THEN '0' || SUBSTRING(regexp_replace(phone_number, '[^0-9]', '', 'g') FROM 4) ELSE regexp_replace(phone_number, '[^0-9]', '', 'g') END)
			 = (CASE WHEN regexp_replace($1, '[^0-9]', '', 'g') LIKE '234%' THEN '0' || SUBSTRING(regexp_replace($1, '[^0-9]', '', 'g') FROM 4) ELSE regexp_replace($1, '[^0-9]', '', 'g') END)) LIMIT 1`,
			[phone],
		);
	}
	if (result.rows.length === 0) return null;
	return dbRowToApiRow(result.rows[0] as Record<string, unknown>);
}

async function dbLookupByNin(nin: string) {
	const db = getDb();
	const result = await db.query(
		`SELECT id, nin, full_name, email, phone_number, selected_course,
		        selected_center, course_stream, class_group, status, created_at
		 FROM registrations
		 WHERE regexp_replace(nin, '[^0-9]', '', 'g') = $1
		 LIMIT 1`,
		[normalizeNin(nin)],
	);
	if (result.rows.length === 0) return null;
	return dbRowToApiRow(result.rows[0] as Record<string, unknown>);
}

async function dbImportRows(incoming: RegistrationCsvRow[], mode: "replace" | "merge") {
	const db = getDb();
	const client = await db.connect();
	let total = 0; let created = 0; let updated = 0;
	try {
		await client.query("BEGIN");
		if (mode === "replace") {
			await client.query("DELETE FROM registrations");
			for (const row of incoming) {
				await client.query(`INSERT INTO registrations (${sqlColumns()}) VALUES (${sqlInsertPlaceholders()})`, apiRowToDbParams(row));
			}
			total = incoming.length; created = incoming.length; updated = 0;
		} else {
			for (const row of incoming) {
				const result = await client.query(
					`INSERT INTO registrations (${sqlColumns()}) VALUES (${sqlInsertPlaceholders()})
					 ON CONFLICT (id) DO UPDATE SET ${sqlUpdateSet()} RETURNING (xmax = 0) AS inserted`,
					apiRowToDbParams(row),
				);
				total += 1;
				if (result.rows[0]?.inserted) created += 1; else updated += 1;
			}
		}
		await client.query("COMMIT");
		return { total, created, updated };
	} catch (error) {
		await client.query("ROLLBACK");
		if (isPgUniqueViolation(error)) throw new RegistrationStoreError(uniqueViolationMessage(error.constraint), 409);
		throw error;
	} finally {
		client.release();
	}
}

async function dbMarkEmailConfirmed(id: string) {
	const db = getDb();
	await db.query(`UPDATE registrations SET email_confirmed = TRUE, updated_at = NOW() WHERE id = $1::uuid`, [id]);
}

async function dbMarkCohort5NextStepsSent(ids: string[]) {
	if (ids.length === 0) return;
	const db = getDb();
	await db.query(`UPDATE registrations SET cohort5_next_steps_email_sent_at = now() WHERE id = ANY($1::uuid[]) AND cohort5_next_steps_email_sent_at IS NULL`, [ids]);
}

// --- Broadcast selection (CSV) ---

type BroadcastRow = { id: string; full_name: string; email: string; selected_center: string; created_at: string };

function toBroadcastRow(r: RegistrationCsvRow): BroadcastRow {
	return { id: r.id, full_name: r.full_name, email: r.email, selected_center: r.selected_center, created_at: r.created_at };
}

function csvEligible(rows: RegistrationCsvRow[], opts: { includeCompleted?: boolean; onlyUnsent?: boolean; unsentField?: "email_confirmed" | "cohort5_next_steps_email_sent_at" }) {
	return rows.filter((r) => {
		if (!cleanText(r.email)) return false;
		if (!opts.includeCompleted && isTruthyBool(r.completed_registration)) return false;
		if (opts.onlyUnsent) {
			const field = opts.unsentField ?? "email_confirmed";
			if (field === "email_confirmed") { if (isTruthyBool(r.email_confirmed)) return false; }
			else { if (cleanText(r.cohort5_next_steps_email_sent_at)) return false; }
		}
		return true;
	});
}

function sortByCreatedId(rows: RegistrationCsvRow[]) {
	return [...rows].sort((a, b) => {
		const d = parseDateMs(a.created_at) - parseDateMs(b.created_at);
		if (d !== 0) return d;
		return a.id.localeCompare(b.id);
	});
}

async function csvBroadcastCounts(opts: { includeCompleted?: boolean; onlyUnsent?: boolean; unsentField?: "email_confirmed" | "cohort5_next_steps_email_sent_at" }) {
	const { rows } = await readRegistrationsCsv();
	const withEmail = rows.filter((r) => cleanText(r.email));
	const total = withEmail.length;
	const pending = withEmail.filter((r) => !isTruthyBool(r.completed_registration)).length;
	const completed = withEmail.filter((r) => isTruthyBool(r.completed_registration)).length;
	const alreadyEmailed = withEmail.filter((r) => isTruthyBool(r.email_confirmed)).length;
	const cohort5AlreadyEmailed = withEmail.filter((r) => cleanText(r.cohort5_next_steps_email_sent_at)).length;
	const audienceCount = csvEligible(rows, opts).length;
	return { total, pending, completed, alreadyEmailed, cohort5AlreadyEmailed, audienceCount };
}

async function csvBroadcastRecipients(opts: {
	limit: number;
	cursor: { createdAt: string; id: string } | null;
	includeCompleted?: boolean;
	onlyUnsent?: boolean;
	unsentField?: "email_confirmed" | "cohort5_next_steps_email_sent_at";
}) {
	const { rows } = await readRegistrationsCsv();
	let eligible = sortByCreatedId(csvEligible(rows, opts));
	if (opts.cursor) {
		const cMs = parseDateMs(opts.cursor.createdAt);
		eligible = eligible.filter((r) => {
			const ms = parseDateMs(r.created_at);
			if (ms !== cMs) return ms > cMs;
			return r.id > opts.cursor!.id;
		});
	}
	return eligible.slice(0, opts.limit).map(toBroadcastRow);
}

async function csvBroadcastRemaining(opts: { cursor: { createdAt: string; id: string }; includeCompleted?: boolean; onlyUnsent?: boolean; unsentField?: "email_confirmed" | "cohort5_next_steps_email_sent_at" }) {
	const rows = await csvBroadcastRecipients({ ...opts, limit: Number.MAX_SAFE_INTEGER, cursor: opts.cursor });
	return rows.length;
}

async function csvBroadcastSample(opts: { includeCompleted?: boolean; onlyUnsent?: boolean; unsentField?: "email_confirmed" | "cohort5_next_steps_email_sent_at"; limit?: number }) {
	return (await csvBroadcastRecipients({ ...opts, limit: opts.limit ?? 3, cursor: null }));
}

async function csvBroadcastById(id: string) {
	const r = await csvGetById(id);
	return r && cleanText(r.email) ? toBroadcastRow(r) : null;
}

async function csvBroadcastFirstAny() {
	const { rows } = await readRegistrationsCsv();
	const found = sortByCreatedId(rows.filter((r) => cleanText(r.email)))[0];
	return found ? toBroadcastRow(found) : null;
}

// --- DB broadcast helpers ---

async function dbBroadcastCounts(opts: { includeCompleted?: boolean; onlyUnsent?: boolean; unsentField?: "email_confirmed" | "cohort5_next_steps_email_sent_at" }) {
	const db = getDb();
	const unsentField = opts.unsentField ?? "email_confirmed";
	const unsentClause = unsentField === "email_confirmed" ? "email_confirmed = TRUE" : "cohort5_next_steps_email_sent_at IS NOT NULL";
	const [total, pending, completed, alreadyEmailed, cohort5, audience] = await Promise.all([
		db.query(`SELECT count(*)::int AS n FROM registrations WHERE btrim(email) <> ''`),
		db.query(`SELECT count(*)::int AS n FROM registrations WHERE btrim(email) <> '' AND completed_registration = FALSE`),
		db.query(`SELECT count(*)::int AS n FROM registrations WHERE btrim(email) <> '' AND completed_registration = TRUE`),
		db.query(`SELECT count(*)::int AS n FROM registrations WHERE btrim(email) <> '' AND email_confirmed = TRUE`),
		db.query(`SELECT count(*)::int AS n FROM registrations WHERE btrim(email) <> '' AND cohort5_next_steps_email_sent_at IS NOT NULL`),
		db.query(
			`SELECT count(*)::int AS n FROM registrations WHERE btrim(email) <> '' AND ($1::boolean OR completed_registration = FALSE) AND ($2::boolean OR NOT (${unsentClause}))`,
			[!!opts.includeCompleted, !!opts.onlyUnsent],
		),
	]);
	return {
		total: Number(total.rows[0]?.n ?? 0),
		pending: Number(pending.rows[0]?.n ?? 0),
		completed: Number(completed.rows[0]?.n ?? 0),
		alreadyEmailed: Number(alreadyEmailed.rows[0]?.n ?? 0),
		cohort5AlreadyEmailed: Number(cohort5.rows[0]?.n ?? 0),
		audienceCount: Number(audience.rows[0]?.n ?? 0),
	};
}

async function dbBroadcastRecipients(opts: { limit: number; cursor: { createdAt: string; id: string } | null; includeCompleted?: boolean; onlyUnsent?: boolean; unsentField?: "email_confirmed" | "cohort5_next_steps_email_sent_at" }) {
	const db = getDb();
	const unsentField = opts.unsentField ?? "email_confirmed";
	const unsentClause = unsentField === "email_confirmed" ? "email_confirmed = FALSE" : "cohort5_next_steps_email_sent_at IS NULL";
	const base = `SELECT id, full_name, email, selected_center, created_at FROM registrations WHERE btrim(email) <> '' AND ($1::boolean OR completed_registration = FALSE) AND ($2::boolean OR ${unsentClause})`;
	if (opts.cursor) {
		const r = await db.query(
			`${base} AND (created_at, id) > ($3::timestamptz, $4::uuid) ORDER BY created_at, id LIMIT $5`,
			[!!opts.includeCompleted, !opts.onlyUnsent, opts.cursor.createdAt, opts.cursor.id, opts.limit],
		);
		return r.rows.map((row) => ({ ...(row as BroadcastRow), created_at: new Date((row as BroadcastRow).created_at).toISOString() }));
	}
	const r = await db.query(`${base} ORDER BY created_at, id LIMIT $3`, [!!opts.includeCompleted, !opts.onlyUnsent, opts.limit]);
	return r.rows.map((row) => ({ ...(row as BroadcastRow), created_at: new Date((row as BroadcastRow).created_at).toISOString() }));
}

async function dbBroadcastRemaining(opts: { cursor: { createdAt: string; id: string }; includeCompleted?: boolean; onlyUnsent?: boolean; unsentField?: "email_confirmed" | "cohort5_next_steps_email_sent_at" }) {
	const db = getDb();
	const unsentField = opts.unsentField ?? "email_confirmed";
	const unsentClause = unsentField === "email_confirmed" ? "email_confirmed = FALSE" : "cohort5_next_steps_email_sent_at IS NULL";
	const r = await db.query(
		`SELECT count(*)::int AS n FROM registrations WHERE btrim(email) <> '' AND ($1::boolean OR completed_registration = FALSE) AND ($2::boolean OR ${unsentClause}) AND (created_at, id) > ($3::timestamptz, $4::uuid)`,
		[!!opts.includeCompleted, !opts.onlyUnsent, opts.cursor.createdAt, opts.cursor.id],
	);
	return Number(r.rows[0]?.n ?? 0);
}

async function dbBroadcastById(id: string) {
	const db = getDb();
	const r = await db.query(`SELECT id, full_name, email, selected_center, created_at FROM registrations WHERE id = $1::uuid LIMIT 1`, [id]);
	const row = r.rows[0] as BroadcastRow | undefined;
	if (!row || !cleanText(row.email)) return null;
	return { ...row, created_at: new Date(row.created_at).toISOString() };
}
async function dbBroadcastFirstAny() {
	const db = getDb();
	const r = await db.query(`SELECT id, full_name, email, selected_center, created_at FROM registrations WHERE btrim(email) <> '' ORDER BY created_at, id LIMIT 1`);
	const row = r.rows[0] as BroadcastRow | undefined;
	return row ? { ...row, created_at: new Date(row.created_at).toISOString() } : null;
}

async function dbBroadcastSample(opts: { includeCompleted?: boolean; onlyUnsent?: boolean; unsentField?: "email_confirmed" | "cohort5_next_steps_email_sent_at"; limit?: number }) {
	return dbBroadcastRecipients({ ...opts, limit: opts.limit ?? 3, cursor: null });
}


// --- Public API ---

export async function listRegistrations(opts: { limit: number; offset: number; sort: string; filters: Record<string, string>; search?: string }) {
	return isCsvSource() ? csvList(opts) : dbList(opts);
}
export async function getRegistrationById(id: string) {
	return isCsvSource() ? csvGetById(id) : dbGetById(id);
}
export async function getRegistrationCourseCounts() {
	return isCsvSource() ? csvCourseCounts() : dbCourseCounts();
}
export async function createRegistration(input: RegistrationCreateInput) {
	const created = isCsvSource() ? await csvCreate(input) : await dbCreate(input);
	await invalidateExamCachesForNins([created.nin]);
	return created;
}
export async function updateRegistration(id: string, patch: Record<string, unknown>) {
	const existing = await getRegistrationById(id);
	const updated = isCsvSource() ? await csvUpdate(id, patch) : await dbUpdate(id, patch);
	await invalidateExamCachesForNins([existing?.nin, updated.nin]);
	return updated;
}
export async function deleteRegistration(id: string) {
	const deleted = isCsvSource() ? await csvDelete(id) : await dbDelete(id);
	await invalidateExamCachesForNins([deleted.nin]);
	return deleted;
}
export async function lookupRegistration(email?: string | null, phone?: string | null) {
	return isCsvSource() ? csvLookup(email, phone) : dbLookup(email, phone);
}
export async function lookupRegistrationByNin(nin: string) {
	return isCsvSource() ? csvLookupByNin(nin) : dbLookupByNin(nin);
}
export async function importRegistrations(rows: RegistrationCsvRow[], mode: "replace" | "merge") {
	const nins = new Set<string>(rows.map((row) => row.nin));
	if (mode === "replace") {
		const before = isCsvSource()
			? (await readRegistrationsCsv()).rows
			: (await listRegistrations({ limit: Number.MAX_SAFE_INTEGER, offset: 0, sort: "id", filters: {} })).data;
		for (const row of before) nins.add(row.nin);
	} else {
		const incomingIds = new Set(rows.map((row) => row.id));
		const before = isCsvSource()
			? (await readRegistrationsCsv()).rows.filter((row) => incomingIds.has(row.id))
			: (await Promise.all([...incomingIds].map((id) => dbGetById(id)))).filter((row) => row !== null);
		for (const row of before) nins.add(row.nin);
	}
	const result = isCsvSource() ? await csvImportRows(rows, mode) : await dbImportRows(rows, mode);
	await invalidateExamCachesForNins([...nins]);
	return result;
}
async function csvMarkEmailConfirmedMany(ids: string[]) {
	if (ids.length === 0) return;
	const set = new Set(ids);
	return withCsvMutation(REGISTRATIONS_CSV_KEY, async () => {
		const { rows } = await readRegistrationsCsv();
		let changed = false;
		for (let i = 0; i < rows.length; i++) {
			if (set.has(rows[i].id) && rows[i].email_confirmed !== "true") {
				rows[i] = { ...rows[i], email_confirmed: "true" };
				changed = true;
			}
		}
		if (!changed) return;
		return { rows };
	});
}

async function dbMarkEmailConfirmedMany(ids: string[]) {
	if (ids.length === 0) return;
	const db = getDb();
	await db.query(`UPDATE registrations SET email_confirmed = TRUE, updated_at = NOW() WHERE id = ANY($1::uuid[])`, [ids]);
}

export async function markRegistrationEmailConfirmed(id: string) {
	return isCsvSource() ? csvMarkEmailConfirmed(id) : dbMarkEmailConfirmed(id);
}

export async function markRegistrationEmailConfirmedMany(ids: string[]) {
	return isCsvSource() ? csvMarkEmailConfirmedMany(ids) : dbMarkEmailConfirmedMany(ids);
}
export async function markCohort5NextStepsSent(ids: string[]) {
	return isCsvSource() ? csvMarkCohort5NextStepsSent(ids) : dbMarkCohort5NextStepsSent(ids);
}

export async function getBroadcastCounts(opts: { includeCompleted?: boolean; onlyUnsent?: boolean; unsentField?: "email_confirmed" | "cohort5_next_steps_email_sent_at" }) {
	return isCsvSource() ? csvBroadcastCounts(opts) : dbBroadcastCounts(opts);
}
export async function getBroadcastRecipients(opts: { limit: number; cursor: { createdAt: string; id: string } | null; includeCompleted?: boolean; onlyUnsent?: boolean; unsentField?: "email_confirmed" | "cohort5_next_steps_email_sent_at" }) {
	return isCsvSource() ? csvBroadcastRecipients(opts) : dbBroadcastRecipients(opts);
}
export async function countBroadcastRemaining(opts: { cursor: { createdAt: string; id: string }; includeCompleted?: boolean; onlyUnsent?: boolean; unsentField?: "email_confirmed" | "cohort5_next_steps_email_sent_at" }) {
	return isCsvSource() ? csvBroadcastRemaining(opts) : dbBroadcastRemaining(opts);
}
export async function getBroadcastSample(opts: { includeCompleted?: boolean; onlyUnsent?: boolean; unsentField?: "email_confirmed" | "cohort5_next_steps_email_sent_at"; limit?: number }) {
	return isCsvSource() ? csvBroadcastSample(opts) : dbBroadcastSample(opts);
}
export async function getBroadcastById(id: string) {
	return isCsvSource() ? csvBroadcastById(id) : dbBroadcastById(id);
}
export async function getBroadcastFirstAny() {
	return isCsvSource() ? csvBroadcastFirstAny() : dbBroadcastFirstAny();
}

export function registrationStoreErrorToResponse(err: unknown) {
	if (err instanceof DatabaseQueueFullError) {
		return { status: 503, body: { ok: false, code: "overloaded", message: "The service is busy. Please try again shortly." } };
	}
	if (err instanceof RegistrationStoreError) {
		return { status: err.status, body: err.errors ? { ok: false, errors: err.errors } : { ok: false, message: err.message } };
	}
	if (err instanceof CsvError) {
		return { status: err.status, body: { ok: false, message: err.message } };
	}
	const e = err as { code?: string; constraint?: string };
	if (isPgUniqueViolation(e)) {
		const msg = uniqueViolationMessage(e.constraint);
		const fieldMap: Record<string, string> = { registrations_nin_key: "nin", registrations_email_key: "email", registrations_phone_number_key: "phoneNumber", registrations_bank_account_key: "accountNumber" };
		const field = e.constraint ? fieldMap[e.constraint] : undefined;
		if (field) return { status: 409, body: { ok: false, errors: { [field]: [msg] } } };
		return { status: 409, body: { ok: false, message: msg } };
	}
	return null;
}

export { REGISTRATION_CSV_HEADERS, normalizeRegistrationRow, assertCanonicalHeaders };
export type { RegistrationCsvRow };