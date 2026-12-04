
import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import {
	ALL_COURSES,
	DISABILITY_COURSES,
	LEGACY_COURSES,
} from "@/lib/constants";
import { registrationSchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID_PATTERN =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const n = <T>(value: T | undefined) => value ?? null;

const referenceFor = (id: string) =>
	"SKILLUP-" + String(id).slice(0, 8).toUpperCase();

export async function GET(
	_req: Request,
	{ params }: { params: Promise<{ id: string }> },
) {
	const { id } = await params;

	if (!UUID_PATTERN.test(id)) {
		return NextResponse.json(
			{ ok: false, message: "Invalid registration id." },
			{ status: 400 },
		);
	}

	try {
		const db = getDb();

		const result = await db.query(
			`
			SELECT
				id, full_name, phone_number, email, gender, age_bracket,
				marital_status, state_of_origin, nin,
				local_government, town, ward, polling_unit,
				residential_address, selected_course, selected_center,
				time_frame, has_disability, disability_type,
				bank_name, account_number, highest_qualification,
				course_of_study, institution, digital_skills,
				nok_name, nok_phone, nok_nin, nok_relationship,
				status, created_at, email_confirmed, completed_registration
			FROM registrations
			WHERE id = $1::uuid
			LIMIT 1
			`,
			[id],
		);

		const row = result.rows[0];

		if (!row) {
			return NextResponse.json(
				{ ok: false, message: "Registration not found." },
				{ status: 404 },
			);
		}

		return NextResponse.json({
			ok: true,
			registration: {
				id: row.id,
				fullName: row.full_name ?? "",
				phoneNumber: row.phone_number ?? "",
				email: row.email ?? "",
				gender: row.gender ?? "",
				ageBracket: row.age_bracket ?? "",
				maritalStatus: row.marital_status ?? "",
				stateOfOrigin: row.state_of_origin ?? "Imo",
				nin: row.nin ?? "",
				localGovernment: row.local_government ?? "",
				town: row.town ?? "",
				ward: row.ward ?? "",
				pollingUnit: row.polling_unit ?? "",
				residentialAddress: row.residential_address ?? "",
				selectedCourse: row.selected_course ?? "",
				selectedCenter: row.selected_center ?? "",
				timeFrame: row.time_frame ?? "",
				hasDisability: row.has_disability ?? "",
				disabilityType: row.disability_type ?? "",
				bankName: row.bank_name ?? "",
				accountNumber: row.account_number ?? "",
				highestQualification: row.highest_qualification ?? "",
				courseOfStudy: row.course_of_study ?? "",
				institution: row.institution ?? "",
				digitalSkills: row.digital_skills ?? "",
				nokName: row.nok_name ?? "",
				nokPhone: row.nok_phone ?? "",
				nokNin: row.nok_nin ?? "",
				nokRelationship: row.nok_relationship ?? "",
				status: row.status ?? "pending",
				emailConfirmed: Boolean(row.email_confirmed),
				completedRegistration: Boolean(row.completed_registration),
				reference: referenceFor(row.id),
			},
		});
	} catch (error) {
		console.error("Error loading registration:", error);

		return NextResponse.json(
			{ ok: false, message: "Failed to load this registration." },
			{ status: 500 },
		);
	}
}

export async function PATCH(
	req: Request,
	{ params }: { params: Promise<{ id: string }> },
) {
	const { id } = await params;

	if (!UUID_PATTERN.test(id)) {
		return NextResponse.json(
			{ ok: false, message: "Invalid registration id." },
			{ status: 400 },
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

	if (!body || typeof body !== "object" || Array.isArray(body)) {
		return NextResponse.json(
			{ ok: false, message: "Invalid request." },
			{ status: 400 },
		);
	}

	const input = body as Record<string, unknown>;

	try {
		const db = getDb();
		const existingResult = await db.query(
			`
			SELECT selected_course, selected_center
			FROM registrations
			WHERE id = $1::uuid
			LIMIT 1
			`,
			[id],
		);

		const existing = existingResult.rows[0] as
			| { selected_course: string | null; selected_center: string | null }
			| undefined;

		if (!existing) {
			return NextResponse.json(
				{ ok: false, message: "Registration not found." },
				{ status: 404 },
			);
		}

		const selectedCourse = String(existing.selected_course ?? "").trim();
		const selectedCenter = String(existing.selected_center ?? "").trim();

		const isLegacyCourse = (
			LEGACY_COURSES as readonly string[]
		).includes(selectedCourse);

		const validationCourse = isLegacyCourse
			? input.hasDisability === "Yes"
				? DISABILITY_COURSES[0]
				: ALL_COURSES[0]
			: selectedCourse;

		const parsed = registrationSchema.safeParse({
			...input,
			selectedCourse: validationCourse,
			selectedCenter,
		});

		if (!parsed.success) {
			return NextResponse.json(
				{ ok: false, errors: parsed.error.flatten().fieldErrors },
				{ status: 422 },
			);
		}

		const d = parsed.data;
		const courseToSave = selectedCourse || d.selectedCourse;
		const centerToSave = selectedCenter || d.selectedCenter;

		const values = [
			d.fullName,
			d.phoneNumber,
			d.email,
			d.gender,
			d.ageBracket,
			n(d.maritalStatus),
			n(d.stateOfOrigin),
			d.nin,
			d.localGovernment,
			d.town,
			d.ward,
			n(d.pollingUnit),
			n(d.residentialAddress),
			courseToSave,
			centerToSave,
			d.hasDisability,
			n(d.disabilityType),
			n(d.highestQualification),
			n(d.courseOfStudy),
			n(d.institution),
			n(d.digitalSkills),
			n(d.bankName),
			n(d.accountNumber),
			n(d.nokName),
			n(d.nokPhone),
			n(d.nokNin),
			n(d.nokRelationship),
			id,
		];

		const result = await db.query(
			`
			UPDATE registrations SET
				full_name = $1,
				phone_number = $2,
				email = $3,
				gender = $4,
				age_bracket = $5,
				marital_status = $6,
				state_of_origin = $7,
				nin = $8,
				local_government = $9,
				town = $10,
				ward = $11,
				polling_unit = $12,
				residential_address = $13,
				selected_course = $14,
				selected_center = $15,
				has_disability = $16,
				disability_type = $17,
				highest_qualification = $18,
				course_of_study = $19,
				institution = $20,
				digital_skills = $21,
				bank_name = $22,
				account_number = $23,
				nok_name = $24,
				nok_phone = $25,
				nok_nin = $26,
				nok_relationship = $27,
				completed_registration = TRUE,
				updated_at = NOW()
			WHERE id = $28::uuid
			RETURNING id
			`,
			values,
		);

		if (result.rows.length === 0) {
			return NextResponse.json(
				{ ok: false, message: "Registration not found." },
				{ status: 404 },
			);
		}

		return NextResponse.json({
			ok: true,
			reference: referenceFor(result.rows[0].id),
		});
	} catch (error: unknown) {
		const e = error as {
			code?: string;
			constraint?: string;
		};

		if (e?.code === "23505") {
			const duplicateFields: Record<
				string,
				{ field: string; label: string }
			> = {
				registrations_nin_key: { field: "nin", label: "NIN" },
				registrations_email_key: {
					field: "email",
					label: "Email address",
				},
				registrations_phone_number_key: {
					field: "phoneNumber",
					label: "Phone number",
				},
				registrations_bank_account_key: {
					field: "accountNumber",
					label: "Account number for this bank",
				},
			};

			const duplicate = e.constraint
				? duplicateFields[e.constraint]
				: undefined;

			if (duplicate) {
				return NextResponse.json(
					{
						ok: false,
						errors: {
							[duplicate.field]: [
								`This ${duplicate.label} is already used by another registration.`,
							],
						},
					},
					{ status: 409 },
				);
			}

			return NextResponse.json(
				{
					ok: false,
					message: "This update conflicts with an existing record.",
				},
				{ status: 409 },
			);
		}

		console.error("Registration update failed:", error);

		return NextResponse.json(
			{
				ok: false,
				message: "We could not save your changes. Please try again.",
			},
			{ status: 500 },
		);
	}
}
