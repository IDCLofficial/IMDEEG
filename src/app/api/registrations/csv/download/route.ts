import { NextResponse } from "next/server";
import { checkApiGetRateLimit } from "@/lib/apiGetRateLimit";
import { stringifyCsv } from "@/lib/csv";
import { listRegistrations, REGISTRATION_CSV_HEADERS } from "@/lib/registrationStore";
import { asErrorResponse } from "@/lib/csvApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
	const rateLimitResponse = await checkApiGetRateLimit(req);
	if (rateLimitResponse) return rateLimitResponse;

	try {
		const { data } = await listRegistrations({ limit: 1000000, offset: 0, sort: "created_at", filters: {} });
		const csv = stringifyCsv([...REGISTRATION_CSV_HEADERS], data);
		return new NextResponse(csv, {
			status: 200,
			headers: {
				"content-type": "text/csv; charset=utf-8",
				"content-disposition": 'attachment; filename="registrations.csv"',
				"cache-control": "no-store",
			},
		});
	} catch (error) {
		return asErrorResponse(error);
	}
}
