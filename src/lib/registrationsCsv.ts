import { randomUUID } from "node:crypto";
import {
	isSplitCourse,
	randomClassGroup,
	randomCourseStream,
} from "./courseStreams";
import { CsvError, readCsvFile, type CsvRow, writeCsvFile } from "./csv";

// Storage key: local file path in "file" mode, R2 object key in "r2" mode.
export const REGISTRATIONS_CSV_KEY =
	process.env.REGISTRATIONS_CSV_KEY?.trim() || "data/registrations.csv";

export const REGISTRATIONS_CSV_PATH = REGISTRATIONS_CSV_KEY;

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

	if (options.forCreate) {
		if (!base.id.trim()) base.id = randomUUID();
		if (!base.created_at.trim()) base.created_at = now;
		if (!base.updated_at.trim()) base.updated_at = now;
		if (!base.status.trim()) base.status = "pending";
		if (!base.is_active.trim()) base.is_active = "true";
		if (!base.email_confirmed.trim()) base.email_confirmed = "false";
		if (!base.completed_registration.trim()) base.completed_registration = "false";
		if (isSplitCourse(base.selected_course)) {
			if (!base.course_stream.trim()) {
				base.course_stream = randomCourseStream();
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

export async function readRegistrationsCsv(): Promise<{
	headers: string[];
	rows: RegistrationCsvRow[];
}> {
	const { headers, rows } = await readCsvFile(REGISTRATIONS_CSV_PATH);
	const effectiveHeaders =
		headers.length === 0 ? [...REGISTRATION_CSV_HEADERS] : headers;
	assertCanonicalHeaders(effectiveHeaders);

	const typedRows = rows.map((row) => {
		const normalized = emptyRegistrationRow();
		for (const key of REGISTRATION_CSV_HEADERS) {
			normalized[key] = row[key] ?? "";
		}
		return normalized;
	});

	return { headers: [...REGISTRATION_CSV_HEADERS], rows: typedRows };
}

export async function writeRegistrationsCsv(rows: CsvRow[]): Promise<void> {
	await writeCsvFile(REGISTRATIONS_CSV_PATH, [...REGISTRATION_CSV_HEADERS], rows);
}

export function findRegistrationIndex(rows: RegistrationCsvRow[], id: string) {
	return rows.findIndex((r) => r.id === id);
}
