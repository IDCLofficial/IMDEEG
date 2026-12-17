
import { NextResponse } from "next/server";
import { checkApiGetRateLimit } from "@/lib/apiGetRateLimit";
import { lookupRegistration, registrationStoreErrorToResponse } from "@/lib/registrationStore";

export const runtime = "nodejs";

export async function GET(req: Request) {
	const rateLimitResponse = await checkApiGetRateLimit(req);
	if (rateLimitResponse) return rateLimitResponse;

	try {
		const { searchParams } = new URL(req.url);
		const email = searchParams.get("email")?.trim() || null;
		const phone = searchParams.get("phone")?.trim() || null;

		if (!email && !phone) {
			return NextResponse.json(
				{ ok: false, message: "Provide an email or phone number to search." },
				{ status: 400 },
			);
		}

		const registration = await lookupRegistration(email, phone);
		if (!registration) return NextResponse.json({ ok: true, found: false });

		return NextResponse.json({
			ok: true,
			found: true,
			registration: {
				id: registration.id,
				fullName: registration.full_name,
				phoneNumber: registration.phone_number,
				email: registration.email,
				gender: registration.gender,
				ageBracket: registration.age_bracket,
				nin: registration.nin,
				selectedCourse: registration.selected_course,
				selectedCenter: registration.selected_center,
				timeFrame: registration.time_frame,
				status: registration.status,
				emailConfirmed: registration.email_confirmed === "true",
				completedRegistration: registration.completed_registration === "true",
				createdAt: registration.created_at,
			},
		});
	} catch (err) {
		const mapped = registrationStoreErrorToResponse(err);
		if (mapped) return NextResponse.json(mapped.body, { status: mapped.status });
		console.error("Error looking up registration:", err);
		return NextResponse.json(
			{ ok: false, message: "Failed to look up registration." },
			{ status: 500 },
		);
	}
}
