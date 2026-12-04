import { NextResponse } from "next/server";
import { withCsvMutation } from "@/lib/csv";
import { csvErrorResponse } from "@/lib/csvApi";
import {
	REGISTRATIONS_CSV_PATH,
	findRegistrationIndex,
	normalizeRegistrationRow,
	readRegistrationsCsv,
	writeRegistrationsCsv,
} from "@/lib/registrationsCsv";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Params) {
	try {
		const { id } = await params;
		const { rows } = await readRegistrationsCsv();
		const row = rows.find((r) => r.id === id);
		if (!row) {
			return NextResponse.json(
				{ ok: false, message: "Row not found." },
				{ status: 404 },
			);
		}
		return NextResponse.json({ ok: true, row });
	} catch (error) {
		return csvErrorResponse(error);
	}
}

export async function PATCH(req: Request, { params }: Params) {
	try {
		const { id } = await params;

		let body: unknown;
		try {
			body = await req.json();
		} catch {
			return NextResponse.json(
				{ ok: false, message: "Invalid JSON body." },
				{ status: 400 },
			);
		}

		if (!body || typeof body !== "object" || Array.isArray(body)) {
			return NextResponse.json(
				{ ok: false, message: "Body must be a row object." },
				{ status: 400 },
			);
		}

		const input = { ...(body as Record<string, unknown>) };
		if ("id" in input && String(input.id) !== id) {
			return NextResponse.json(
				{ ok: false, message: "The 'id' field cannot be changed." },
				{ status: 422 },
			);
		}
		delete input.id;

		const result = await withCsvMutation(REGISTRATIONS_CSV_PATH, async () => {
			const { rows } = await readRegistrationsCsv();
			const index = findRegistrationIndex(rows, id);
			if (index === -1) return { found: false as const };

			const updated = normalizeRegistrationRow(input, {
				existing: rows[index],
			});
			updated.id = id;
			rows[index] = updated;
			await writeRegistrationsCsv(rows);
			return { found: true as const, row: updated };
		});

		if (!result.found) {
			return NextResponse.json(
				{ ok: false, message: "Row not found." },
				{ status: 404 },
			);
		}

		return NextResponse.json({ ok: true, row: result.row });
	} catch (error) {
		return csvErrorResponse(error);
	}
}

export async function DELETE(_req: Request, { params }: Params) {
	try {
		const { id } = await params;

		const result = await withCsvMutation(REGISTRATIONS_CSV_PATH, async () => {
			const { rows } = await readRegistrationsCsv();
			const index = findRegistrationIndex(rows, id);
			if (index === -1) return { found: false as const };

			rows.splice(index, 1);
			await writeRegistrationsCsv(rows);
			return { found: true as const };
		});

		if (!result.found) {
			return NextResponse.json(
				{ ok: false, message: "Row not found." },
				{ status: 404 },
			);
		}

		return NextResponse.json({ ok: true, id });
	} catch (error) {
		return csvErrorResponse(error);
	}
}
