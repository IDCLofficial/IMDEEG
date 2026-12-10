import { NextResponse } from "next/server";
import { asErrorResponse } from "@/lib/csvApi";
import { getRegistrationCourseCounts, isCsvSource } from "@/lib/registrationStore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
	try {
		const courses = await getRegistrationCourseCounts();
		return NextResponse.json({
			ok: true,
			source: isCsvSource() ? "csv" : "db",
			courses,
		});
	} catch (error) {
		return asErrorResponse(error);
	}
}
