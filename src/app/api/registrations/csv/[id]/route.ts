import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { CsvError } from "@/lib/csv";
import { csvErrorResponse, csvPgErrorResponse } from "@/lib/csvApi";
import {
	apiRowToDbParams,
	dbRowToApiRow,
	isPgUniqueViolation,
	normalizeRegistrationRow,
	sqlColumns,
} from "@/lib/registrationsDb";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const UUID_RE =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function assertUuid(id: string) {
	if (!UUID_RE.test(id)) {
		throw new CsvError("Invalid registration id.", 422);
	}
}

const selectById = `SELECT ${sqlColumns()} FROM registrations WHERE id = $1::uuid LIMIT 1`;

export async function GET(_req: Request, { params }: Params) {
	try {
		const { id } = await params;
		assertUuid(id);
		const db = getDb();
		const result = await db.query(selectById, [id]);
		const dbRow = result.rows[0];
		if (!dbRow) {
			return NextResponse.json(
				{ ok: false, message: "Row not found." },
				{ status: 404 },
			);
		}
		return NextResponse.json({ ok: true, row: dbRowToApiRow(dbRow) });
	} catch (error) {
		return csvErrorResponse(error);
	}
}

export async function PATCH(req: Request, { params }: Params) {
	try {
		const { id } = await params;
		assertUuid(id);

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

		const db = getDb();
		const existingResult = await db.query(selectById, [id]);
		const existing = existingResult.rows[0];
		if (!existing) {
			return NextResponse.json(
				{ ok: false, message: "Row not found." },
				{ status: 404 },
			);
		}

		const updated = normalizeRegistrationRow(input, {
			existing: dbRowToApiRow(existing),
		});
		updated.id = id;
		const values = apiRowToDbParams(updated);
		const updateValues = values.slice(1); // drop id
		const cols = [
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
		const setClause = cols.map((col, i) => `"${col}" = $${i + 1}`).join(", ");

		try {
			const result = await db.query(
				`UPDATE registrations SET ${setClause} WHERE id = $${updateValues.length + 1}::uuid RETURNING ${sqlColumns()}`,
				[...updateValues, id],
			);
			return NextResponse.json({
				ok: true,
				row: dbRowToApiRow(result.rows[0]),
			});
		} catch (error) {
			if (isPgUniqueViolation(error)) return csvPgErrorResponse(error);
			throw error;
		}
	} catch (error) {
		return csvErrorResponse(error);
	}
}

export async function DELETE(_req: Request, { params }: Params) {
	try {
		const { id } = await params;
		assertUuid(id);
		const db = getDb();
		const result = await db.query(
			`DELETE FROM registrations WHERE id = $1::uuid RETURNING id`,
			[id],
		);
		if (result.rows.length === 0) {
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
