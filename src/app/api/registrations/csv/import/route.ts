import { NextResponse } from "next/server";
import { CsvError, parseCsv, withCsvMutation } from "@/lib/csv";
import { csvErrorResponse } from "@/lib/csvApi";
import {
	REGISTRATIONS_CSV_PATH,
	emptyRegistrationRow,
	findRegistrationIndex,
	normalizeRegistrationRow,
	readRegistrationsCsv,
	writeRegistrationsCsv,
} from "@/lib/registrationsCsv";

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

		const result = await withCsvMutation(REGISTRATIONS_CSV_PATH, async () => {
			if (mode === "replace") {
				await writeRegistrationsCsv(incoming);
				return {
					total: incoming.length,
					created: incoming.length,
					updated: 0,
				};
			}

			const { rows } = await readRegistrationsCsv();
			let created = 0;
			let updated = 0;
			for (const row of incoming) {
				const index = findRegistrationIndex(rows, row.id);
				if (index === -1) {
					rows.push(row);
					created += 1;
				} else {
					rows[index] = { ...emptyRegistrationRow(), ...row, id: row.id };
					updated += 1;
				}
			}
			await writeRegistrationsCsv(rows);
			return { total: rows.length, created, updated };
		});

		return NextResponse.json({ ok: true, mode, ...result });
	} catch (error) {
		return csvErrorResponse(error);
	}
}
