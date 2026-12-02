import { NextResponse } from "next/server";
import { stringifyCsv } from "@/lib/csv";
import { csvErrorResponse } from "@/lib/csvApi";
import {
	REGISTRATION_CSV_HEADERS,
	readRegistrationsCsv,
} from "@/lib/registrationsCsv";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
	try {
		const { rows } = await readRegistrationsCsv();
		const csv = stringifyCsv([...REGISTRATION_CSV_HEADERS], rows);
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
