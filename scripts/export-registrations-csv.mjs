#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import pg from "pg";

const { Pool } = pg;

const HEADERS = [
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
];

const DATE_COLUMNS = new Set([
	"created_at",
	"updated_at",
	"cohort5_next_steps_email_sent_at",
]);

function escapeField(value) {
	const text = value == null ? "" : String(value);
	if (!/[",\n\r]/.test(text)) return text;
	return `"${text.replace(/"/g, '""')}"`;
}

function toIso(value) {
	if (value == null) return "";
	if (value instanceof Date) return value.toISOString();
	return String(value);
}

function serialize(rows) {
	const lines = [HEADERS.join(",")];
	for (const row of rows) {
		lines.push(HEADERS.map((header) => escapeField(row[header])).join(","));
	}
	return `${lines.join("\n")}\n`;
}

function atomicWrite(filePath, content) {
	const dir = path.dirname(filePath);
	fs.mkdirSync(dir, { recursive: true });
	const tmp = path.join(dir, `.${path.basename(filePath)}.${process.pid}.tmp`);
	fs.writeFileSync(tmp, content, "utf8");
	fs.renameSync(tmp, filePath);
}

async function main() {
	const connectionString =
		process.env.NEXT_PUBLIC_SUPABASE_URL ||
		process.env.NEXT_PUBLIC_DATABASE_URL ||
		process.env.DATABASE_URL;

	if (!connectionString) {
		console.error(
			"Missing database connection string. Set NEXT_PUBLIC_SUPABASE_URL (or DATABASE_URL).",
		);
		process.exit(1);
	}

	const outputPath = path.resolve(
		process.cwd(),
		process.argv[2] || "data/registrations.csv",
	);

	const pool = new Pool({
		connectionString,
		ssl: false,
	});

	try {
		const columns = HEADERS.map((h) => `"${h}"`).join(", ");
		const { rows } = await pool.query(
			`SELECT ${columns} FROM registrations ORDER BY created_at ASC, id ASC`,
		);

		for (const row of rows) {
			for (const column of DATE_COLUMNS) {
				if (column in row) row[column] = toIso(row[column]);
			}
		}

		atomicWrite(outputPath, serialize(rows));
		console.log(`Exported ${rows.length} registrations to ${outputPath}`);
	} finally {
		await pool.end();
	}
}

main().catch((error) => {
	console.error("Registration export failed:", error);
	process.exit(1);
});
