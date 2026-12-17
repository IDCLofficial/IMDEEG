import { readFile } from "node:fs/promises";
import path from "node:path";
import pg from "pg";
import { parseCsv } from "../lib/csv";
import { REGISTRATIONS_CSV_KEY } from "../lib/registrationsCsv";
import {
	apiRowToDbParams,
	assertCanonicalHeaders,
	emptyRegistrationRow,
	REGISTRATION_CSV_HEADERS,
	sqlColumns,
	sqlInsertPlaceholders,
	sqlUpdateSet,
	type RegistrationCsvRow,
} from "../lib/registrationsDb";
import { readCsvObject } from "../../lib/r2";

const { Pool } = pg;
const UUID_RE =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
		throw new Error(`CSV has unsupported columns: ${unexpectedHeaders.join(", ")}`);
	}

	const ids = new Set<string>();
	return parsed.rows.map((row, index) => {
		const normalized = emptyRegistrationRow();
		for (const header of REGISTRATION_CSV_HEADERS) {
			normalized[header] = row[header] ?? "";
		}

		const id = normalized.id.trim();
		if (!UUID_RE.test(id)) {
			throw new Error(`CSV row ${index + 2} has an invalid registration UUID.`);
		}
		if (ids.has(id)) {
			throw new Error(`CSV contains duplicate registration UUID: ${id}`);
		}
		ids.add(id);
		normalized.id = id;
		return normalized;
	});
}

async function main() {
	if (process.argv.includes("--help")) {
		console.log(
			"Usage: npm run db:seed-r2 -- [--file <path>] [--dry-run|--apply]\n" +
				"Reads the configured registrations CSV object from R2, or a local CSV with --file, and upserts rows by id.\n" +
				"Dry-run is the default; --apply commits the import.",
		);
		return;
	}

	const { filePath, apply } = parseOptions(process.argv.slice(2));
	const csv = filePath
		? await readFile(path.resolve(filePath), "utf8")
		: await readCsvObject(REGISTRATIONS_CSV_KEY);
	const source = filePath ? path.resolve(filePath) : `R2 object ${REGISTRATIONS_CSV_KEY}`;
	const rows = getRows(csv);
	if (rows.length === 0) {
		throw new Error(`No registration rows found in ${source}.`);
	}

	const connectionString = process.env.DATABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
	if (!connectionString) {
		throw new Error("DATABASE_URL is not set in the environment.");
	}

	console.log(
		`Loaded ${rows.length} registrations from ${source}; starting ${apply ? "seed" : "dry run"}.`,
	);

	const ssl = process.env.DATABASE_SSL?.trim().toLowerCase() !== "false";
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
	const client = await pool.connect();
	let transactionOpen = false;
	let created = 0;
	let updated = 0;

	try {
		await client.query("BEGIN");
		transactionOpen = true;
		console.log("Database connected; processing registrations.");

		const statement = `
			INSERT INTO registrations (${sqlColumns()})
			VALUES (${sqlInsertPlaceholders()})
			ON CONFLICT (id) DO UPDATE SET ${sqlUpdateSet()}
			RETURNING (xmax = 0) AS inserted
		`;

		const startedAt = Date.now();
		for (const [index, row] of rows.entries()) {
			const result = await client.query(statement, apiRowToDbParams(row));
			if (result.rows[0]?.inserted) created += 1;
			else updated += 1;

			const processed = index + 1;
			if (processed % 1000 === 0 || processed === rows.length) {
				const elapsedSeconds = ((Date.now() - startedAt) / 1000).toFixed(1);
				console.log(
					`Processed ${processed}/${rows.length} registrations (${elapsedSeconds}s).`,
				);
			}
		}

		if (apply) {
			await client.query("COMMIT");
			transactionOpen = false;
			console.log(
				`Seeded ${rows.length} registrations from ${source} (${created} inserted, ${updated} updated).`,
			);
		} else {
			await client.query("ROLLBACK");
			transactionOpen = false;
			console.log(
				`Dry run succeeded for ${rows.length} registrations from ${source} (${created} would be inserted, ${updated} would be updated). No database changes were made.`,
			);
			console.log("Run with --apply to commit these changes.");
		}
	} catch (error) {
		if (transactionOpen) {
			try {
				await client.query("ROLLBACK");
			} catch (rollbackError) {
				console.error("Could not roll back the seed transaction:", rollbackError);
			}
		}
		throw error;
	} finally {
		client.release();
		await pool.end();
	}
}

main().catch((error: unknown) => {
	console.error("R2-to-database seed failed:", error);
	process.exitCode = 1;
});
