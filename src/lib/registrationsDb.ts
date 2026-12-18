import { randomUUID } from "node:crypto";
import {
	canonicalCourseName,
	isSplitCourse,
	randomClassGroup,
	randomCourseStream,
} from "./courseStreams";
import { CsvError } from "./csv";

export const REGISTRATION_CSV_HEADERS = [
	"id",
	"full_name",
	"phone_number",
	"email",
	"gender",
	"age_bracket",
	"marital_status",
	"state_of_origin",
	"nin",
	"imssbn",
	"local_government",
	"town",
	"ward",
	"polling_unit",
	"residential_address",
	"selected_course",
	"course_stream",
	"class_group",
	"selected_center",
	"time_frame",
	"has_disability",
	"disability_type",
	"bank_name",
	"account_number",
	"highest_qualification",
	"course_of_study",
	"institution",
	"digital_skills",
	"nok_name",
	"nok_phone",
	"nok_nin",
	"nok_relationship",
	"status",
	"is_active",
	"email_confirmed",
	"completed_registration",
	"created_at",
	"updated_at",
	"cohort5_next_steps_email_sent_at",
] as const;

export type RegistrationCsvHeader = (typeof REGISTRATION_CSV_HEADERS)[number];
export type RegistrationCsvRow = Record<RegistrationCsvHeader, string>;

const HEADER_SET = new Set<string>(REGISTRATION_CSV_HEADERS);
const UUID_RE =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const BOOLEAN_FIELDS = new Set<RegistrationCsvHeader>([
	"is_active",
	"email_confirmed",
	"completed_registration",
]);
const DATE_FIELDS = new Set<RegistrationCsvHeader>([
	"created_at",
	"updated_at",
	"cohort5_next_steps_email_sent_at",
]);

export function emptyRegistrationRow(): RegistrationCsvRow {
	return Object.fromEntries(
		REGISTRATION_CSV_HEADERS.map((h) => [h, ""]),
	) as RegistrationCsvRow;
}

export function normalizeRegistrationRow(
	input: Record<string, unknown>,
	options: { forCreate?: boolean; existing?: RegistrationCsvRow } = {},
): RegistrationCsvRow {
	const now = new Date().toISOString();
	const base = options.existing ? { ...options.existing } : emptyRegistrationRow();

	for (const [key, value] of Object.entries(input)) {
		if (!HEADER_SET.has(key)) {
			throw new CsvError(`Unknown field: ${key}`, 422);
		}
		base[key as RegistrationCsvHeader] = value == null ? "" : String(value);
	}

	base.selected_course = canonicalCourseName(base.selected_course);

	if (options.forCreate) {
		if (!base.id.trim()) base.id = randomUUID();
		if (!base.created_at.trim()) base.created_at = now;
		if (!base.updated_at.trim()) base.updated_at = now;
		if (!base.status.trim()) base.status = "pending";
		if (!base.is_active.trim()) base.is_active = "true";
		if (!base.email_confirmed.trim()) base.email_confirmed = "false";
		if (!base.completed_registration.trim()) base.completed_registration = "true";
		if (isSplitCourse(base.selected_course)) {
			if (!base.course_stream.trim()) {
				base.course_stream = randomCourseStream(base.selected_course);
			}
			if (!base.class_group.trim()) {
				base.class_group = randomClassGroup();
			}
		}
	} else {
		base.updated_at = now;
	}

	if (!base.id.trim()) {
		throw new CsvError("Field 'id' is required.", 422);
	}
	if (!UUID_RE.test(base.id.trim())) {
		throw new CsvError("Field 'id' must be a valid UUID.", 422);
	}
	base.id = base.id.trim();

	return base;
}

export function assertCanonicalHeaders(headers: string[]) {
	const missing = REGISTRATION_CSV_HEADERS.filter((h) => !headers.includes(h));
	if (missing.length > 0) {
		throw new CsvError(
			`CSV missing required headers: ${missing.join(", ")}`,
			422,
		);
	}
}

function toIso(value: unknown): string {
	if (value == null || value === "") return "";
	if (value instanceof Date) return value.toISOString();
	const d = new Date(String(value));
	return Number.isNaN(d.getTime()) ? String(value) : d.toISOString();
}

export function dbRowToApiRow(dbRow: Record<string, unknown>): RegistrationCsvRow {
	const row = emptyRegistrationRow();
	for (const key of REGISTRATION_CSV_HEADERS) {
		const value = dbRow[key];
		if (value == null) {
			row[key] = "";
		} else if (typeof value === "boolean") {
			row[key] = value ? "true" : "false";
		} else if (value instanceof Date) {
			row[key] = value.toISOString();
		} else if (DATE_FIELDS.has(key)) {
			row[key] = toIso(value);
		} else {
			row[key] = String(value);
		}
	}
	return row;
}

function parseBoolean(value: string, field: string): boolean | null {
	const v = value.trim().toLowerCase();
	if (v === "") return null;
	if (["true", "1", "yes"].includes(v)) return true;
	if (["false", "0", "no"].includes(v)) return false;
	throw new CsvError(`Field '${field}' must be a boolean.`, 422);
}

function parseDate(value: string, field: string): string | null {
	const v = value.trim();
	if (!v) return null;
	const d = new Date(v);
	if (Number.isNaN(d.getTime())) {
		throw new CsvError(`Field '${field}' must be a valid date.`, 422);
	}
	return d.toISOString();
}

export function apiRowToDbParams(row: RegistrationCsvRow): unknown[] {
	return REGISTRATION_CSV_HEADERS.map((key) => {
		const value = row[key] ?? "";
		if (DATE_FIELDS.has(key)) return parseDate(value, key);
		if (BOOLEAN_FIELDS.has(key)) {
			const parsed = parseBoolean(value, key);
			// DB columns are NOT NULL for these three with defaults; preserve normalized values.
			if (parsed == null) {
				if (key === "is_active") return true;
				return false;
			}
			return parsed;
		}
		const trimmed = value.trim();
		return trimmed === "" ? null : value;
	});
}

export function sqlColumns(): string {
	return REGISTRATION_CSV_HEADERS.map((h) => `"${h}"`).join(", ");
}

export function sqlInsertPlaceholders(): string {
	return REGISTRATION_CSV_HEADERS.map((_, i) => `$${i + 1}`).join(", ");
}

export function sqlUpdateSet(): string {
	return REGISTRATION_CSV_HEADERS.filter((h) => h !== "id")
		.map((h) => `"${h}" = EXCLUDED."${h}"`)
		.join(", ");
}

export function isPgUniqueViolation(error: unknown): error is { code: string; constraint?: string } {
	return Boolean(
		error &&
			typeof error === "object" &&
			"code" in error &&
			(error as { code?: string }).code === "23505",
	);
}

export function uniqueViolationMessage(constraint?: string): string {
	const byConstraint: Record<string, string> = {
		registrations_pkey: `A row with this id already exists.`,
		registrations_nin_key: "This NIN is already used by another registration.",
		registrations_email_key: "This Email address is already used by another registration.",
		registrations_phone_number_key: "This Phone number is already used by another registration.",
		registrations_bank_account_key: "This Account number for this bank is already used by another registration.",
	};
	if (constraint && byConstraint[constraint]) return byConstraint[constraint];
	return "This row conflicts with an existing record.";
}
