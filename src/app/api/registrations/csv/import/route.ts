import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { CsvError, parseCsv } from "@/lib/csv";
import { csvErrorResponse, csvPgErrorResponse } from "@/lib/csvApi";
import {
	apiRowToDbParams,
	isPgUniqueViolation,
	normalizeRegistrationRow,
	sqlColumns,
	sqlInsertPlaceholders,
	sqlUpdateSet,
} from "@/lib/registrationsDb";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function readUpload(req: Request): Promise<{ text: string; mode: string }> {
	const contentType = req.headers.get("content-type") ?? "";

	if (contentType.includes("multipart/form-data")) {
		const form = await req.formData();
		const file = form.get("file");
		if (!file || typeof file === "string") {
			throw new CsvError("Upload a CSV file in the 'file' field.", 400);
		}
		const text = await file.text();
		const mode = String(form.get("mode") ?? "replace").toLowerCase();
		return { text, mode };
	}

	const text = await req.text();
	const url = new URL(req.url);
	const mode = (url.searchParams.get("mode") ?? "replace").toLowerCase();
	return { text, mode };
}

export async function POST(req: Request) {
	try {
		const { text, mode } = await readUpload(req);
		if (mode !== "replace" && mode !== "merge") {
			throw new CsvError("mode must be 'replace' or 'merge'.", 400);
		}
		if (!text.trim()) {
			throw new CsvError("Uploaded CSV is empty.", 400);
		}

		const parsed = parseCsv(text);
		if (parsed.rows.length === 0) {
			throw new CsvError("Uploaded CSV has no data rows.", 400);
		}

		const incoming = parsed.rows.map((row, index) => {
			try {
				return normalizeRegistrationRow(row, { forCreate: true });
			} catch (error) {
				const message =
					error instanceof Error ? error.message : "Invalid row.";
				throw new CsvError(`Row ${index + 2}: ${message}`, 422);
			}
		});

		const seen = new Set<string>();
		for (let i = 0; i < incoming.length; i += 1) {
			const id = incoming[i].id;
			if (seen.has(id)) {
				throw new CsvError(
					`Row ${i + 2}: duplicate id "${id}" in upload.`,
					422,
				);
			}
			seen.add(id);
		}

		const db = getDb();
		const client = await db.connect();
		let result: { total: number; created: number; updated: number };

		try {
			await client.query("BEGIN");

			if (mode === "replace") {
				await client.query("DELETE FROM registrations");
				for (const row of incoming) {
					await client.query(
						`INSERT INTO registrations (${sqlColumns()}) VALUES (${sqlInsertPlaceholders()})`,
						apiRowToDbParams(row),
					);
				}
				result = { total: incoming.length, created: incoming.length, updated: 0 };
			} else {
				let created = 0;
				let updated = 0;
				const updateStart = 2;
				const updateParams = sqlUpdateSet().replace(/\$(\d+)/g, (_m, n) =>
					String(Number(n) + updateStart - 1),
				);

				for (const row of incoming) {
					const params = apiRowToDbParams(row);
					const result = await client.query(
						`INSERT INTO registrations (${sqlColumns()}) VALUES (${sqlInsertPlaceholders()})
						ON CONFLICT (id) DO UPDATE SET ${updateParams}
						RETURNING (xmax = 0) AS inserted`,
						params,
					);
					if (result.rows[0]?.inserted) created += 1;
					else updated += 1;
				}

				const count = await client.query(`SELECT COUNT(*)::int AS count FROM registrations`);
				result = { total: Number(count.rows[0].count), created, updated };
			}

			await client.query("COMMIT");
		} catch (error) {
			await client.query("ROLLBACK");
			if (isPgUniqueViolation(error)) return csvPgErrorResponse(error);
			throw error;
		} finally {
			client.release();
		}

		return NextResponse.json({ ok: true, mode, ...result });
	} catch (error) {
		return csvErrorResponse(error);
	}
}
