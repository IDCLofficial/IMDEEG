import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { stringifyCsv } from "@/lib/csv";
import { csvErrorResponse } from "@/lib/csvApi";
import {
	REGISTRATION_CSV_HEADERS,
	dbRowToApiRow,
	sqlColumns,
} from "@/lib/registrationsDb";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
	try {
		const db = getDb();
		const { rows } = await db.query(
			`SELECT ${sqlColumns()} FROM registrations ORDER BY created_at ASC, id ASC`,
		);
		const apiRows = rows.map((r) => dbRowToApiRow(r));
		const csv = stringifyCsv([...REGISTRATION_CSV_HEADERS], apiRows);
		const date = new Date().toISOString().slice(0, 10);

		return new NextResponse(csv, {
			status: 200,
			headers: {
				"Content-Type": "text/csv; charset=utf-8",
				"Content-Disposition": `attachment; filename="registrations-${date}.csv"`,
				"Cache-Control": "no-store",
			},
		});
	} catch (error) {
		return csvErrorResponse(error);
	}
}
