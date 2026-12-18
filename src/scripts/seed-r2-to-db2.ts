
import { readFile } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import pg from "pg";
import { from as copyFrom } from "pg-copy-streams";

import { parseCsv } from "../lib/csv";
import { REGISTRATIONS_CSV_KEY } from "../lib/registrationsCsv";
import {
	apiRowToDbParams,
	assertCanonicalHeaders,
	emptyRegistrationRow,
	REGISTRATION_CSV_HEADERS,
	sqlColumns,
	sqlUpdateSet,
	type RegistrationCsvRow,
} from "../lib/registrationsDb";
import { readCsvObject } from "../../lib/r2";

const { Pool } = pg;

const UUID_RE =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const BATCH_PROGRESS_INTERVAL = 5000;

function parseOptions(args: string[]) {
	let filePath: string | undefined;
	let apply = false;
	let dryRun = false;

	for (let index = 0; index < args.length; index += 1) {
		const arg = args[index];

		if (arg === "--file") {
			const value = args[index + 1];

			if (!value || value.startsWith("--")) {
				throw new Error("--file requires a CSV path.");
			}

			if (filePath) {
				throw new Error("--file may only be specified once.");
			}

			filePath = value;
			index += 1;
		} else if (arg === "--apply") {
			apply = true;
		} else if (arg === "--dry-run") {
			dryRun = true;
		} else {
			throw new Error(`Unknown option: ${arg}`);
		}
	}

	if (apply && dryRun) {
		throw new Error("Choose either --apply or --dry-run, not both.");
	}

	return { filePath, apply };
}

function getRows(csv: string): RegistrationCsvRow[] {
	const parsed = parseCsv(csv);

	assertCanonicalHeaders(parsed.headers);

	const unexpectedHeaders = parsed.headers.filter(
		(header) =>
			!REGISTRATION_CSV_HEADERS.includes(
				header as (typeof REGISTRATION_CSV_HEADERS)[number],
			),
	);

	if (unexpectedHeaders.length > 0) {
		throw new Error(
			`CSV has unsupported columns: ${unexpectedHeaders.join(", ")}`,
		);
	}

	const ids = new Set<string>();

	return parsed.rows.map((row, index) => {
		const normalized = emptyRegistrationRow();

		for (const header of REGISTRATION_CSV_HEADERS) {
			normalized[header] = row[header] ?? "";
		}

		const id = normalized.id.trim();

		if (!UUID_RE.test(id)) {
			throw new Error(
				`CSV row ${index + 2} has an invalid registration UUID.`,
			);
		}

		if (ids.has(id)) {
			throw new Error(
				`CSV contains duplicate registration UUID: ${id}`,
			);
		}

		ids.add(id);
		normalized.id = id;

		return normalized;
	});
}

/**
 * PostgreSQL CSV encoding:
 * - NULL/undefined becomes an unquoted empty field.
 * - Other values are quoted and internal quotes are escaped.
 * This preserves empty strings separately from SQL NULL.
 */
function toCopyCsvValue(value: unknown): string {
	if (value === null || value === undefined) {
		return "";
	}

	const stringValue =
		value instanceof Date ? value.toISOString() : String(value);

	return `"${stringValue.replace(/"/g, '""')}"`;
}

async function main() {
	if (process.argv.includes("--help")) {
		console.log(
			"Usage: npm run db:seed-r2 -- [--file <path>] [--dry-run|--apply]\n" +
				"Reads the configured registrations CSV object from R2, or a local CSV with --file, and upserts rows by id.\n" +
				"Uses PostgreSQL COPY and a temporary staging table; stale rows with conflicting unique keys are removed first.\n" +
				"Dry-run is the default; --apply commits the import.",
		);
		return;
	}

	const { filePath, apply } = parseOptions(process.argv.slice(2));

	const csv = filePath
		? await readFile(path.resolve(filePath), "utf8")
		: await readCsvObject(REGISTRATIONS_CSV_KEY);

	const source = filePath
		? path.resolve(filePath)
		: `R2 object ${REGISTRATIONS_CSV_KEY}`;

	const rows = getRows(csv);

	if (rows.length === 0) {
		throw new Error(`No registration rows found in ${source}.`);
	}

	const connectionString = process.env.DATABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;

	if (!connectionString) {
		throw new Error(
			"DATABASE_URL is not set in the environment.",
		);
	}

	console.log(
		`Loaded ${rows.length} registrations from ${source}; starting ${
			apply ? "seed" : "dry run"
		}.`,
	);

	const ssl =
		process.env.DATABASE_SSL?.trim().toLowerCase() !== "false";

	if (!ssl) {
		console.warn(
			"WARNING: database TLS is disabled. Use only on a trusted private network; enable TLS for public connections.",
		);
	}

	const pool = new Pool({
		connectionString,
		ssl: false,
		max: 1,
		connectionTimeoutMillis: 10000,
	});

	let client: pg.PoolClient | undefined;
	let transactionOpen = false;

	try {
		client = await pool.connect();

		await client.query("BEGIN");
		transactionOpen = true;

		console.log("Database connected; preparing staging table.");

		// Convert the existing application mapping into COPY-compatible rows.
		const parameterRows = rows.map(apiRowToDbParams);

		const expectedColumnCount = parameterRows[0]?.length ?? 0;

		if (
			expectedColumnCount === 0 ||
			parameterRows.some(
				(params) => params.length !== expectedColumnCount,
			)
		) {
			throw new Error(
				"Inconsistent registration database parameter counts.",
			);
		}

		// Temporary table has the same column definitions as registrations.
		// It disappears automatically when this transaction commits/rolls back.
		await client.query(`
			CREATE TEMP TABLE registrations_seed_stage
			(LIKE registrations INCLUDING DEFAULTS)
			ON COMMIT DROP
		`);

		console.log(
			`Staging ${rows.length} registrations using PostgreSQL COPY.`,
		);

		const copySql = `
			COPY registrations_seed_stage (${sqlColumns()})
			FROM STDIN
			WITH (FORMAT CSV, NULL '')
		`;

		const copyStream = client.query(copyFrom(copySql));

		async function* generateCsvRows() {
			for (const [index, params] of parameterRows.entries()) {
				yield (
					params.map(toCopyCsvValue).join(",") + "\n"
				);

				const processed = index + 1;

				if (
					processed % BATCH_PROGRESS_INTERVAL === 0 ||
					processed === parameterRows.length
				) {
					console.log(
						`Prepared ${processed}/${parameterRows.length} registrations for COPY.`,
					);
				}
			}
		}

		await pipeline(
			Readable.from(generateCsvRows()),
			copyStream,
		);

		console.log(
			"Bulk upload complete; removing stale conflicting registrations.",
		);

		await client.query(`
			CREATE INDEX registrations_seed_stage_nin_idx
			ON registrations_seed_stage (nin)
			WHERE nin IS NOT NULL AND btrim(nin) <> '';
			CREATE INDEX registrations_seed_stage_email_idx
			ON registrations_seed_stage (lower(btrim(email)))
			WHERE email IS NOT NULL AND btrim(email) <> '';
			CREATE INDEX registrations_seed_stage_phone_idx
			ON registrations_seed_stage ((
				CASE
					WHEN regexp_replace(phone_number, '[^0-9]', '', 'g') LIKE '234%'
						THEN '0' || substr(regexp_replace(phone_number, '[^0-9]', '', 'g'), 4)
					ELSE regexp_replace(phone_number, '[^0-9]', '', 'g')
				END
			))
			WHERE phone_number IS NOT NULL AND btrim(phone_number) <> '';
			CREATE INDEX registrations_seed_stage_bank_account_idx
			ON registrations_seed_stage (lower(btrim(bank_name)), btrim(account_number))
			WHERE bank_name IS NOT NULL AND account_number IS NOT NULL
				AND btrim(bank_name) <> '' AND btrim(account_number) <> '';
		`);

		const removeConflictStatements = [
			`DELETE FROM registrations existing
			 USING registrations_seed_stage staged
			 WHERE existing.id <> staged.id
				AND staged.nin IS NOT NULL
				AND btrim(staged.nin) <> ''
				AND existing.nin = staged.nin`,
			`DELETE FROM registrations existing
			 USING registrations_seed_stage staged
			 WHERE existing.id <> staged.id
				AND staged.email IS NOT NULL
				AND btrim(staged.email) <> ''
				AND lower(btrim(existing.email)) = lower(btrim(staged.email))`,
			`DELETE FROM registrations existing
			 USING registrations_seed_stage staged
			 WHERE existing.id <> staged.id
				AND staged.phone_number IS NOT NULL
				AND btrim(staged.phone_number) <> ''
				AND (
					CASE
						WHEN regexp_replace(existing.phone_number, '[^0-9]', '', 'g') LIKE '234%'
							THEN '0' || substr(regexp_replace(existing.phone_number, '[^0-9]', '', 'g'), 4)
						ELSE regexp_replace(existing.phone_number, '[^0-9]', '', 'g')
					END
				) = (
					CASE
						WHEN regexp_replace(staged.phone_number, '[^0-9]', '', 'g') LIKE '234%'
							THEN '0' || substr(regexp_replace(staged.phone_number, '[^0-9]', '', 'g'), 4)
						ELSE regexp_replace(staged.phone_number, '[^0-9]', '', 'g')
					END
				)`,
			`DELETE FROM registrations existing
			 USING registrations_seed_stage staged
			 WHERE existing.id <> staged.id
				AND staged.bank_name IS NOT NULL
				AND staged.account_number IS NOT NULL
				AND btrim(staged.bank_name) <> ''
				AND btrim(staged.account_number) <> ''
				AND lower(btrim(existing.bank_name)) = lower(btrim(staged.bank_name))
				AND btrim(existing.account_number) = btrim(staged.account_number)`,
		];

		let removed = 0;
		for (const statement of removeConflictStatements) {
			const conflicts = await client.query(statement);
			removed += conflicts.rowCount ?? 0;
		}
		console.log(`Found ${removed} stale conflicting registrations to remove.`);

		const mergeStatement = `
			WITH upserted AS (
				INSERT INTO registrations (${sqlColumns()})
				SELECT ${sqlColumns()}
				FROM registrations_seed_stage
				ON CONFLICT (id)
				DO UPDATE SET ${sqlUpdateSet()}
				RETURNING (xmax = 0) AS inserted
			)
			SELECT
				COUNT(*) FILTER (WHERE inserted)::int AS created,
				COUNT(*) FILTER (WHERE NOT inserted)::int AS updated
			FROM upserted
		`;

		const result = await client.query(mergeStatement);

		const created = Number(result.rows[0]?.created ?? 0);
		const updated = Number(result.rows[0]?.updated ?? 0);

		if (apply) {
			await client.query("COMMIT");
			transactionOpen = false;

			console.log(
				`Seeded ${rows.length} registrations from ${source} (${created} inserted, ${updated} updated, ${removed} stale conflicts removed).`,
			);
		} else {
			await client.query("ROLLBACK");
			transactionOpen = false;

			console.log(
				`Dry run succeeded for ${rows.length} registrations from ${source} (${created} would be inserted, ${updated} would be updated, ${removed} stale conflicts would be removed). No database changes were made.`,
			);

			console.log("Run with --apply to commit these changes.");
		}
	} catch (error) {
		if (transactionOpen && client) {
			try {
				await client.query("ROLLBACK");
			} catch (rollbackError) {
				console.error(
					"Could not roll back the seed transaction:",
					rollbackError,
				);
			}
		}

		throw error;
	} finally {
		client?.release();
		await pool.end();
	}
}

main().catch((error: unknown) => {
	console.error("R2-to-database seed failed:", error);
	process.exitCode = 1;
});
