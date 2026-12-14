
import { NextResponse } from "next/server";
import { TIME_FRAME } from "@/lib/constants";
import { registrationSchema } from "@/lib/validation";
import { isBlockedNin } from "@/lib/blockedNins";
import {
	checkPreviousCohortEligibility,
	loadPreviousCohortEntries,
} from "@/lib/cohortEligibility";
import { sendRegistrationConfirmation } from "@/lib/email/registration-confirmation";
import {
	createRegistration,
	markRegistrationEmailConfirmed,
	registrationStoreErrorToResponse,
} from "@/lib/registrationStore";

export const runtime = "nodejs";

const n = <T>(v: T | undefined) => v ?? null;

function getSiteUrl(req: Request) {
	const configured = process.env.NEXT_PUBLIC_SITE_URL?.trim();
	if (configured) return configured.replace(/\/+$/, "");
	return new URL(req.url).origin;
}

function buildEditRegistrationUrl(siteUrl: string, registrationId: string) {
	return `${siteUrl.replace(/\/+$/, "")}/skill-up?id=${encodeURIComponent(registrationId)}`;
}

function isRegistrationOpen(req?: Request) {
	const envOpen = process.env.REGISTRATION_OPEN?.trim().toLowerCase() !== "false";
	if (envOpen) return true;
	if (!req) return false;
	return new URL(req.url).searchParams.has("allow");
}

export async function POST(req: Request) {
	if (!isRegistrationOpen(req)) {
		return NextResponse.json(
			{ ok: false, message: "Registration is currently closed." },
			{ status: 403 },
		);
	}

	let body: unknown;

	try {
		body = await req.json();
	} catch {
		return NextResponse.json(
			{ ok: false, message: "Invalid request." },
			{ status: 400 },
		);
	}

	const parsed = registrationSchema.safeParse(body);

	if (!parsed.success) {
		return NextResponse.json(
			{ ok: false, errors: parsed.error.flatten().fieldErrors },
			{ status: 422 },
		);
	}

	const d = parsed.data;

	// Honeypot filled in: pretend it worked, store nothing.
	if (d.website) {
		return NextResponse.json({ ok: true, reference: "SKILLUP-000000" });
	}

	if (isBlockedNin(d.nin)) {
		return NextResponse.json(
			{
				ok: false,
				errors: {
					nin: [
						"This NIN has already participated in this programme and cannot register again.",
					],
				},
			},
			{ status: 409 },
		);
	}

	const cohortEligibilityError = checkPreviousCohortEligibility(
		d,
		loadPreviousCohortEntries(),
	);

	if (cohortEligibilityError) {
		return NextResponse.json(
			{
				ok: false,
				errors: {
					[cohortEligibilityError.field]: [cohortEligibilityError.message],
				},
			},
			{ status: 409 },
		);
	}

	try {
		const row = await createRegistration({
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
			selected_course: d.selectedCourse,
			selected_center: d.selectedCenter,
			time_frame: TIME_FRAME,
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

		const registrationId = String(row.id);
		const reference = "SKILLUP-" + registrationId.slice(0, 8).toUpperCase();
		const editUrl = buildEditRegistrationUrl(getSiteUrl(req), registrationId);

		try {
			const emailResult = await sendRegistrationConfirmation({
				id: registrationId,
				fullName: d.fullName,
				email: d.email,
				reference,
				editUrl,
			});

			if (emailResult.ok) {
				await markRegistrationEmailConfirmed(registrationId);
			} else if (emailResult.skipped) {
				console.error("Registration confirmation email skipped: RESEND_API_KEY is not set.");
			} else {
				console.error("Registration saved, but confirmation email failed:", emailResult.error);
			}
		} catch (emailError) {
			console.error("Registration saved, but confirmation email could not be sent:", emailError);
		}

		return NextResponse.json(
			{ ok: true, reference, id: registrationId, editUrl },
			{ status: 201 },
		);
	} catch (err: unknown) {
		const mapped = registrationStoreErrorToResponse(err);
		if (mapped) return NextResponse.json(mapped.body, { status: mapped.status });

		console.error("Registration insert failed:", err);
		return NextResponse.json(
			{ ok: false, message: "We could not save your registration. Please try again." },
			{ status: 500 },
		);
	}
}
