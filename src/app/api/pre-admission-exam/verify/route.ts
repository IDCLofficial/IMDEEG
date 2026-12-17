import { NextResponse } from "next/server";
import { ExamLookupBusyError, findExamCandidates } from "@/lib/examLookup";
import { EXAM_PASS_COOKIE, createExamPass } from "@/lib/examPass";
import { SLOTS, entriesForCourse, getExamAccess, resolveCourse, slotWindow } from "@/lib/examTimetable";
import {
	deleteSharedKey,
	getSharedCounter,
	hashRateLimitKey,
	incrementSharedCounter,
	isSharedRedisConfigured,
} from "@/lib/sharedRedis";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// A NIN is verified when the registration's `status` is "verified" ("pending" otherwise).
const isVerified = (r: Record<string, unknown>) => String(r.status ?? "").trim().toLowerCase() === "verified";

// Per-IP throttle. Generous, because cyber cafes and campuses put many candidates behind one IP.
const WINDOW_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 300;
const attempts = new Map<string, { count: number; resetAt: number }>();

async function tooMany(ip: string) {
	if (isSharedRedisConfigured()) {
		const count = await incrementSharedCounter(hashRateLimitKey("exam-attempts:v1", ip), WINDOW_MS);
		return count > MAX_ATTEMPTS;
	}

	const now = Date.now();
	const entry = attempts.get(ip);
	if (!entry || entry.resetAt < now) {
		attempts.set(ip, { count: 1, resetAt: now + WINDOW_MS });
		return false;
	}
	entry.count += 1;
	return entry.count > MAX_ATTEMPTS;
}

// Per-NIN lockout: the phone check is only 4 digits, so wrong guesses are limited.
const NIN_MAX_FAILS = 5;
const NIN_LOCK_MS = 15 * 60 * 1000;
const ninFails = new Map<string, { count: number; resetAt: number }>();

async function isLocked(nin: string) {
	if (isSharedRedisConfigured()) {
		return (await getSharedCounter(hashRateLimitKey("exam-nin-failures:v1", nin))) >= NIN_MAX_FAILS;
	}
	const e = ninFails.get(nin);
	return !!e && e.resetAt > Date.now() && e.count >= NIN_MAX_FAILS;
}

async function recordFail(nin: string) {
	if (isSharedRedisConfigured()) {
		await incrementSharedCounter(hashRateLimitKey("exam-nin-failures:v1", nin), NIN_LOCK_MS);
		return;
	}
	const now = Date.now();
	const e = ninFails.get(nin);
	if (!e || e.resetAt < now) ninFails.set(nin, { count: 1, resetAt: now + NIN_LOCK_MS });
	else e.count += 1;
}

async function clearFails(nin: string) {
	if (isSharedRedisConfigured()) {
		await deleteSharedKey(hashRateLimitKey("exam-nin-failures:v1", nin));
		return;
	}
	ninFails.delete(nin);
}

const to12h = (hhmm: string) => {
	const [h, m] = hhmm.split(":").map(Number);
	return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h >= 12 ? "PM" : "AM"}`;
};
const dayLabel = (iso: string) =>
	new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });

// Split courses: course_stream 1 = Group A (morning), 2 = Group B (noon).
const groupOf = (r: Record<string, unknown>): "A" | "B" | undefined => {
	const stream = String(r.course_stream ?? "").trim();
	return stream === "1" ? "A" : stream === "2" ? "B" : undefined;
};

// Greeting name: registrations follow NIN-slip order (surname first), so the second name is the
// given name. A single-name registration uses that name.
const displayName = (fullName: unknown) => {
	const parts = String(fullName ?? "").trim().split(/\s+/).filter(Boolean);
	return parts[1] ?? parts[0] ?? "";
};

export async function POST(req: Request) {
	const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
	try {
		if (await tooMany(ip)) {
			return NextResponse.json(
				{ ok: false, code: "rate_limited", message: "Too many attempts. Please wait a few minutes and try again." },
				{ status: 429 },
			);
		}
	} catch (error) {
		console.error("Pre-admission exam rate limit check failed:", error);
		return NextResponse.json(
			{ ok: false, code: "unavailable", message: "Verification is temporarily unavailable. Please try again shortly." },
			{ status: 503 },
		);
	}

	let body: unknown;
	try {
		body = await req.json();
	} catch {
		return NextResponse.json({ ok: false, code: "invalid", message: "Invalid request." }, { status: 400 });
	}
	const input = (body ?? {}) as { nin?: unknown; action?: unknown };

	const nin = String(input.nin ?? "").trim();
	if (!/^\d{11}$/.test(nin)) {
		return NextResponse.json(
			{ ok: false, code: "invalid", message: "Your NIN must be exactly 11 digits." },
			{ status: 422 },
		);
	}

	// Step 1 sends only the NIN; later steps send the NIN with the phone digits.
	const stepOne = input.phoneLast4 === undefined || input.phoneLast4 === null || input.phoneLast4 === "";
	const phone4 = String(input.phoneLast4 ?? "").trim();
	if (!stepOne && !/^\d{4}$/.test(phone4)) {
		return NextResponse.json(
			{ ok: false, code: "invalid", message: "Enter the last 4 digits of your registered phone number." },
			{ status: 422 },
		);
	}

	try {
		if (await isLocked(nin)) {
			return NextResponse.json(
				{ ok: false, code: "rate_limited", message: "Too many incorrect attempts for this NIN. Please try again in 15 minutes." },
				{ status: 429 },
			);
		}
	} catch (error) {
		console.error("Pre-admission exam NIN lockout check failed:", error);
		return NextResponse.json(
			{ ok: false, code: "unavailable", message: "Verification is temporarily unavailable. Please try again shortly." },
			{ status: 503 },
		);
	}

	try {
		const data = await findExamCandidates(nin);

		// Only outcomes and the candidate's own exam details are returned, never raw records.
		if (data.length === 0) {
			return NextResponse.json({ ok: false, code: "not_registered" });
		}
		// Step 1 gate: the NIN must be on the list AND verified to go any further.
		if (!data.some((r: Record<string, unknown>) => isVerified(r))) {
			return NextResponse.json({ ok: false, code: "not_verified" });
		}
		if (stepOne) {
			return NextResponse.json({ ok: true, code: "nin_found" });
		}

		// Second check: last 4 digits of the phone number on the registration.
		const matches = data.filter((r: Record<string, unknown>) => last4(r.phone_number) === phone4);
		if (matches.length === 0) {
			await recordFail(nin);
			return NextResponse.json({ ok: false, code: "phone_mismatch" });
		}
		await clearFails(nin);

		const candidate = matches.find((r: Record<string, unknown>) => isVerified(r)) as
			| Record<string, unknown>
			| undefined;
		if (!candidate) {
			return NextResponse.json({ ok: false, code: "not_verified" });
		}

		const course = resolveCourse(String(candidate.selected_course ?? ""));
		if (!course) {
			return NextResponse.json({
				ok: false,
				code: "unknown_course",
				message: "We could not find a timetable for your course. Please contact the SkillUp Imo support team.",
			});
		}

		// Groups only apply to courses the timetable splits (Graphic Design, Video & Photo Editing).
		const isSplitCourse = entriesForCourse(course).some((e) => e.group);
		const group = isSplitCourse ? groupOf(candidate) : undefined;
		const now = new Date();
		const access = getExamAccess(course, { group, now });

		// Action "enter": issue the exam pass, only if the exam is open right now.
		if (input.action === "enter") {
			if (access.state !== "open") {
				return NextResponse.json(
					{ ok: false, code: "not_open", message: "Your exam is not open right now." },
					{ status: 409 },
				);
			}
			const exp = Math.floor(slotWindow(access.entry).closesAt.getTime() / 1000);
			// The open session says which group is writing now (Group A morning, Group B noon).
			const url = examLinkFor(course, access.entry.group);
			const response = NextResponse.json({ ok: true, code: "entered", url });
			response.cookies.set(
				EXAM_PASS_COOKIE,
				createExamPass({ rid: String(candidate.id ?? ""), course, exp }),
				{
					httpOnly: true,
					secure: process.env.NODE_ENV === "production",
					sameSite: "strict",
					path: "/",
					maxAge: exp - Math.floor(now.getTime() / 1000),
				},
			);
			return response;
		}

		// Action "check": show the candidate their course, group and exam time.
		const sessions = entriesForCourse(course)
			.filter((e) => !group || !e.group || e.group === group)
			.map((e) => {
				const { opensAt, closesAt } = slotWindow(e);
				return {
					day: dayLabel(e.date),
					slot: SLOTS[e.slot].label,
					time: `${to12h(entryTimes(e).start)} to ${to12h(entryTimes(e).end)}`,
					group: e.group ?? null,
					opensAt: opensAt.toISOString(),
					closesAt: closesAt.toISOString(),
				};
			});

		return NextResponse.json({
			ok: true,
			code: "details",
			serverNow: now.toISOString(),
			details: { name: displayName(candidate.full_name), course, group: group ?? null, sessions },
		});
	} catch (error) {
		if (error instanceof ExamLookupBusyError) {
			return NextResponse.json(
				{ ok: false, code: "busy", message: "The exam portal is very busy right now. Please try again in a moment." },
				{ status: 503, headers: { "Retry-After": "2" } },
			);
		}
		console.error("Pre-admission exam NIN check failed:", error);
		return NextResponse.json(
			{ ok: false, code: "unavailable", message: "We couldn't check your NIN right now. Please try again shortly." },
			{ status: 503 },
		);
	}
}
