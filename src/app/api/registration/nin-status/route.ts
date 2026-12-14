import { NextResponse } from "next/server";
import {
	lookupRegistrationByNin,
	registrationStoreErrorToResponse,
} from "@/lib/registrationStore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NIN_RE = /^\d{11}$/;

function json(body: Record<string, unknown>, init?: ResponseInit) {
	return NextResponse.json(body, {
		...init,
		headers: { ...init?.headers, "Cache-Control": "no-store" },
	});
}

export async function GET(req: Request) {
	try {
		const rawNin = new URL(req.url).searchParams.get("nin")?.trim() ?? "";
		const nin = rawNin.replace(/[\s-]/g, "");

		if (!NIN_RE.test(nin)) {
			return json(
				{ ok: false, message: "Provide a valid 11-digit NIN." },
				{ status: 400 },
			);
		}

		const registration = await lookupRegistrationByNin(nin);
		if (!registration) {
			return json({
				ok: true,
				found: false,
				nin,
				verified: false,
				status: null,
			});
		}

		const status = String(registration.status ?? "").trim().toLowerCase();
		return json({
			ok: true,
			found: true,
			nin,
			verified: status === "verified",
			status: status || null,
			person: {
				fullName: registration.full_name,
				email: registration.email,
				phoneNumber: registration.phone_number,
				selectedCourse: registration.selected_course,
				courseStream: registration.course_stream || null,
				classGroup: registration.class_group || null,
				selectedCenter: registration.selected_center,
				createdAt: registration.created_at,
			},
		});
	} catch (err) {
		const mapped = registrationStoreErrorToResponse(err);
		if (mapped) return json(mapped.body, { status: mapped.status });
		console.error("Error checking NIN verification status:", err);
		return json(
			{ ok: false, message: "Failed to check NIN verification status." },
			{ status: 500 },
		);
	}
}
