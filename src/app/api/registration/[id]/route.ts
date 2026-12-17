import { NextResponse } from "next/server";
import { checkApiGetRateLimit } from "@/lib/apiGetRateLimit";
import { clearRegistrationListCache } from "@/lib/csvApi";
import { registrationSchema } from "@/lib/validation";
import { isBlockedNin } from "@/lib/blockedNins";
import {
	checkPreviousCohortEligibility,
	loadPreviousCohortEntries,
} from "@/lib/cohortEligibility";
import {
	getRegistrationById,
	isValidRegistrationId,
	registrationStoreErrorToResponse,
	updateRegistration,
} from "@/lib/registrationStore";

export const runtime = "nodejs";

const n = <T>(v: T | undefined) => v ?? null;

function buildEditRegistrationUrl(siteUrl: string, registrationId: string) {
	return `${siteUrl.replace(/\/+$/, "")}/skill-up?id=${encodeURIComponent(registrationId)}`;
}

function getSiteUrl(req: Request) {
	const configured = process.env.NEXT_PUBLIC_SITE_URL?.trim();
	if (configured) return configured.replace(/\/+$/, "");
	return new URL(req.url).origin;
}

type RouteContext = {
	params: Promise<{ id: string }>;
};

function toYesNo(value: unknown): string {
	const v = String(value ?? "").trim().toLowerCase();
	if (["true", "1", "yes"].includes(v)) return "Yes";
	if (["false", "0", "no"].includes(v)) return "No";
	return "";
}

function mapRegistration(row: Record<string, unknown>) {
	return {
		id: row.id,
		fullName: row.full_name,
		phoneNumber: row.phone_number,
		email: row.email,
		gender: row.gender,
		ageBracket: row.age_bracket,
		maritalStatus: row.marital_status,
		stateOfOrigin: row.state_of_origin,
		nin: row.nin,
		localGovernment: row.local_government,
		town: row.town,
		ward: row.ward,
		residentialAddress: row.residential_address,
		pollingUnit: row.polling_unit,
		selectedCourse: row.selected_course,
		selectedCenter: row.selected_center,
		timeFrame: row.time_frame,
		hasDisability: toYesNo(row.has_disability),
		disabilityType: row.disability_type,
		bankName: row.bank_name,
		accountNumber: row.account_number,
		highestQualification: row.highest_qualification,
		courseOfStudy: row.course_of_study,
		institution: row.institution,
		digitalSkills: row.digital_skills,
		nokName: row.nok_name,
		nokPhone: row.nok_phone,
		nokNin: row.nok_nin,
		nokRelationship: row.nok_relationship,
		status: row.status,
		emailConfirmed: String(row.email_confirmed) === "true",
		completedRegistration: String(row.completed_registration) === "true",
		createdAt: row.created_at,
		updatedAt: row.updated_at,
	};
}

export async function GET(_req: Request, context: RouteContext) {
	const rateLimitResponse = await checkApiGetRateLimit(_req);
	if (rateLimitResponse) return rateLimitResponse;

	try {
		const { id } = await context.params;
		if (!isValidRegistrationId(id)) {
			return NextResponse.json({ ok: false, message: "Invalid registration id." }, { status: 400 });
		}
		const registration = await getRegistrationById(id);
		if (!registration) {
			return NextResponse.json({ ok: false, message: "Registration not found." }, { status: 404 });
		}
		return NextResponse.json({ ok: true, registration: mapRegistration(registration as unknown as Record<string, unknown>) });
	} catch (err: unknown) {
		const e = err as { code?: string };
		if (e?.code === "22P02") {
			return NextResponse.json({ ok: false, message: "Invalid registration id." }, { status: 400 });
		}
		const mapped = registrationStoreErrorToResponse(err);
		if (mapped) return NextResponse.json(mapped.body, { status: mapped.status });
		console.error("Error loading registration:", err);
		return NextResponse.json({ ok: false, message: "Failed to load registration." }, { status: 500 });
	}
}

export async function PATCH(req: Request, context: RouteContext) {
	let body: unknown;
	try {
		body = await req.json();
	} catch {
		return NextResponse.json({ ok: false, message: "Invalid request." }, { status: 400 });
	}

	const parsed = registrationSchema.safeParse(body);
	if (!parsed.success) {
		return NextResponse.json({ ok: false, errors: parsed.error.flatten().fieldErrors }, { status: 422 });
	}

	const d = parsed.data;
	if (d.website) return NextResponse.json({ ok: true, ignored: true });

	try {
		const { id } = await context.params;
		if (!isValidRegistrationId(id)) {
			return NextResponse.json({ ok: false, message: "Invalid registration id." }, { status: 400 });
		}
		const existing = await getRegistrationById(id);
		if (!existing) {
			return NextResponse.json({ ok: false, message: "Registration not found." }, { status: 404 });
		}

		if (String(existing.status ?? "").trim().toLowerCase() === "verified") {
			return NextResponse.json(
				{ ok: false, message: "This registration is NIN verified and can no longer be edited." },
				{ status: 403 },
			);
		}

		const existingCourse = String(existing.selected_course ?? "");
		const existingCenter = String(existing.selected_center ?? "");
		const requestedCourse = d.selectedCourse;
		const requestedCenter = d.selectedCenter;

		if ((requestedCourse && requestedCourse !== existingCourse) || (requestedCenter && requestedCenter !== existingCenter)) {
			return NextResponse.json(
				{
					ok: false,
					errors: {
						...(requestedCourse && requestedCourse !== existingCourse ? { selectedCourse: ["Course cannot be changed after registration."] } : {}),
						...(requestedCenter && requestedCenter !== existingCenter ? { selectedCenter: ["Centre cannot be changed after registration."] } : {}),
					},
				},
				{ status: 422 },
			);
		}

		if (d.nin !== existing.nin && isBlockedNin(d.nin)) {
			return NextResponse.json({ ok: false, errors: { nin: ["This NIN has already participated in this programme and cannot register again."] } }, { status: 409 });
		}

		const cohortEligibilityError = checkPreviousCohortEligibility(d, loadPreviousCohortEntries());
		if (cohortEligibilityError) {
			return NextResponse.json({ ok: false, errors: { [cohortEligibilityError.field]: [cohortEligibilityError.message] } }, { status: 409 });
		}

		const registration = await updateRegistration(id, {
			full_name: d.fullName,
			phone_number: d.phoneNumber,
			email: d.email,
			gender: d.gender,
			age_bracket: d.ageBracket,
			marital_status: n(d.maritalStatus),
			state_of_origin: n(d.stateOfOrigin),
			nin: d.nin,
			local_government: d.localGovernment,
			town: d.town,
			ward: d.ward,
			residential_address: n(d.residentialAddress),
			polling_unit: n(d.pollingUnit),
			selected_course: existingCourse || d.selectedCourse,
			selected_center: existingCenter || d.selectedCenter,
			has_disability: d.hasDisability,
			disability_type: n(d.disabilityType),
			bank_name: n(d.bankName),
			account_number: n(d.accountNumber),
			highest_qualification: n(d.highestQualification),
			course_of_study: n(d.courseOfStudy),
			institution: n(d.institution),
			digital_skills: n(d.digitalSkills),
			nok_name: n(d.nokName),
			nok_phone: n(d.nokPhone),
			nok_nin: n(d.nokNin),
			nok_relationship: n(d.nokRelationship),
			completed_registration: "true",
		});
		clearRegistrationListCache();

		return NextResponse.json({
			ok: true,
			message: "Registration updated successfully.",
			editUrl: buildEditRegistrationUrl(getSiteUrl(req), id),
			registration: mapRegistration(registration as unknown as Record<string, unknown>),
		});
	} catch (err: unknown) {
		const e = err as { code?: string };
		if (e?.code === "22P02") {
			return NextResponse.json({ ok: false, message: "Invalid registration id." }, { status: 400 });
		}
		const mapped = registrationStoreErrorToResponse(err);
		if (mapped) return NextResponse.json(mapped.body, { status: mapped.status });
		console.error("Registration update failed:", err);
		return NextResponse.json({ ok: false, message: "We could not update your registration. Please try again." }, { status: 500 });
	}
}
