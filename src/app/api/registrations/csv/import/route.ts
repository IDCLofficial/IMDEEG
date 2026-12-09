import { NextResponse } from "next/server";
import { CsvError, parseCsv } from "@/lib/csv";
import {
	assertCanonicalHeaders,
	importRegistrations,
	normalizeRegistrationRow,
	type RegistrationCsvRow,
} from "@/lib/registrationStore";
import { asErrorResponse } from "@/lib/csvApi";
import { requireAdmin } from "@/lib/adminSession";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function getMode(url: URL): "replace" | "merge" {
	const mode = (url.searchParams.get("mode") || "replace").toLowerCase();
	if (mode !== "replace" && mode !== "merge") {
		throw new CsvError("Query param 'mode' must be 'replace' or 'merge'.", 422);
	}
	return mode;
}

async function readUpload(req: Request): Promise<string> {
	const contentType = req.headers.get("content-type") || "";
	if (contentType.includes("multipart/form-data")) {
		const form = await req.formData();
		const file = form.get("file");
		if (!(file instanceof File)) {
			throw new CsvError("Multipart upload must include a 'file' field.", 400);
		}
		return file.text();
	}
	return req.text();
}

export async function POST(req: Request) {
	const unauthorized = requireAdmin(req);
	if (unauthorized) return unauthorized;
	try {
		const mode = getMode(new URL(req.url));
		const text = await readUpload(req);
		if (!text.trim()) {
			throw new CsvError("Uploaded CSV is empty.", 400);
		}

		const parsed = parseCsv(text);
		assertCanonicalHeaders(parsed.headers);

		const incoming: RegistrationCsvRow[] = parsed.rows.map((row) =>
			normalizeRegistrationRow(row as Record<string, unknown>, { forCreate: false }),
		);

		const seen = new Set<string>();
		for (const row of incoming) {
			if (seen.has(row.id)) {
				throw new CsvError(`Duplicate id in CSV import: ${row.id}`, 409);
			}
			seen.add(row.id);
		}

		const result = await importRegistrations(incoming, mode);
		return NextResponse.json({ ok: true, mode, ...result });
	} catch (error) {
		return asErrorResponse(error);
	}
}
