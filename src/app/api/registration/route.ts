
import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";

export const runtime = "nodejs";

export async function GET(req: Request) {
	try {
		const { searchParams } = new URL(req.url);

		const email = searchParams.get("email")?.trim() || null;
		const phone = searchParams.get("phone")?.trim() || null;

		if (!email && !phone) {
			return NextResponse.json(
				{
					ok: false,
					message: "Provide an email or phone number to search.",
				},
				{ status: 400 },
			);
		}

		const db = getDb();

		let result;

		// Search using both email and phone
		if (email && phone) {
			result = await db.query(
				`
					SELECT *
					FROM registrations
					WHERE LOWER(BTRIM(email)) = LOWER(BTRIM($1))
					AND (
						CASE
							WHEN regexp_replace(phone_number, '[^0-9]', '', 'g') LIKE '234%'
							THEN '0' || SUBSTRING(
								regexp_replace(phone_number, '[^0-9]', '', 'g')
								FROM 4
							)
							ELSE regexp_replace(phone_number, '[^0-9]', '', 'g')
						END
					) = (
						CASE
							WHEN regexp_replace($2, '[^0-9]', '', 'g') LIKE '234%'
							THEN '0' || SUBSTRING(
								regexp_replace($2, '[^0-9]', '', 'g')
								FROM 4
							)
							ELSE regexp_replace($2, '[^0-9]', '', 'g')
						END
					)
					LIMIT 1
				`,
				[email, phone],
			);
		}

		// Search using email only
		else if (email) {
			result = await db.query(
				`
					SELECT *
					FROM registrations
					WHERE LOWER(BTRIM(email)) = LOWER(BTRIM($1))
					LIMIT 1
				`,
				[email],
			);
		}

		// Search using phone only
		else {
			result = await db.query(
				`
					SELECT *
					FROM registrations
					WHERE (
						CASE
							WHEN regexp_replace(phone_number, '[^0-9]', '', 'g') LIKE '234%'
							THEN '0' || SUBSTRING(
								regexp_replace(phone_number, '[^0-9]', '', 'g')
								FROM 4
							)
							ELSE regexp_replace(phone_number, '[^0-9]', '', 'g')
						END
					) = (
						CASE
							WHEN regexp_replace($1, '[^0-9]', '', 'g') LIKE '234%'
							THEN '0' || SUBSTRING(
								regexp_replace($1, '[^0-9]', '', 'g')
								FROM 4
							)
							ELSE regexp_replace($1, '[^0-9]', '', 'g')
						END
					)
					LIMIT 1
				`,
				[phone],
			);
		}

		if (result.rows.length === 0) {
			return NextResponse.json({
				ok: true,
				found: false,
			});
		}

		const registration = result.rows[0];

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
				emailConfirmed: Boolean(registration.email_confirmed),
				completedRegistration: Boolean(registration.completed_registration),
				createdAt: registration.created_at,
			},
		});
	} catch (err) {
		console.error("Error looking up registration:", err);

		return NextResponse.json(
			{
				ok: false,
				message: "Failed to look up registration.",
			},
			{ status: 500 },
		);
	}
}
