import { NextResponse } from "next/server";
import { asErrorResponse } from "@/lib/csvApi";
import { getRegistrationCourseCounts, isCsvSource } from "@/lib/registrationStore";
import { withPublicJsonCache } from "@/lib/publicJsonCache";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
	return withPublicJsonCache(request, "registration-course-counts", 30_000, async () => {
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
	});
}
