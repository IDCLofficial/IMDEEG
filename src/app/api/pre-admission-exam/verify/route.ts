import { NextResponse } from "next/server";
import { examLinkFor } from "@/lib/examLinks";
import { SLOTS, entriesForCourse, entryTimes, getExamAccess, resolveCourse, slotWindow, type Group } from "@/lib/examTimetable";
import { recordGateOutcome } from "@/lib/gateMetrics";
import { EXAM_NIN_TTL_MS, examNinKey } from "@/lib/redisRegistrationSync";
import { listRegistrations } from "@/lib/registrationStore";
import { getSharedJsonCache, getSharedRedisValue, setSharedJsonCache, setSharedRedisValue } from "@/lib/sharedRedis";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Every response goes through here so /monitor can see live request counts without the
// gate's own logic having to remember to record them at each return site.
function respond(body: { ok: boolean; code: string; [key: string]: unknown }, init?: ResponseInit) {
	recordGateOutcome(body.code, body.ok);
	return NextResponse.json(body, init);
}

// Once a candidate is verified their record barely changes, so that outcome is cached for a
// while. A "not verified" outcome is cached too, but only briefly — long enough to absorb a
// burst of repeat checks (e.g. everyone refreshing at once) without each one hitting the
// database, but short enough that a verification which just happened still shows up fast.
const VERIFIED_CACHE_NAMESPACE = "exam-verify-candidate";
const VERIFIED_CACHE_TTL_MS = 10 * 60_000;
const NOT_VERIFIED_CACHE_TTL_MS = 20_000;
type CachedOutcome = { verified: true; candidate: Record<string, unknown> } | { verified: false };

// A NIN is verified when the registration's `status` is "verified" ("pending" otherwise).
const isVerified = (r: Record<string, unknown>) => String(r.status ?? "").trim().toLowerCase() === "verified";

const to12h = (hhmm: string) => {
	const [h, m] = hhmm.split(":").map(Number);
	return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h >= 12 ? "PM" : "AM"}`;
};
const dayLabel = (iso: string) =>
	new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });

// Split courses: course_stream 1..6 = Group A..F, each with its own window.
const STREAM_GROUPS: Record<string, Group> = { "1": "A", "2": "B", "3": "C", "4": "D", "5": "E", "6": "F" };
const groupOf = (r: Record<string, unknown>): Group | undefined => {
	const stream = String(r.course_stream ?? "").trim();
	return STREAM_GROUPS[stream];
};

// Greeting name: registrations follow NIN-slip order (surname first), so the second name is the
// given name. A single-name registration uses that name.
const displayName = (fullName: unknown) => {
	const parts = String(fullName ?? "").trim().split(/\s+/).filter(Boolean);
	return parts[1] ?? parts[0] ?? "";
};

export async function POST(req: Request) {
	let body: unknown;
	try {
		body = await req.json();
	} catch {
		return respond({ ok: false, code: "invalid", message: "Invalid request." }, { status: 400 });
	}
	const input = (body ?? {}) as { nin?: unknown; action?: unknown };

	const nin = String(input.nin ?? "").trim();
	if (!/^\d{11}$/.test(nin)) {
		return respond(
			{ ok: false, code: "invalid", message: "Your NIN must be exactly 11 digits." },
			{ status: 422 },
		);
	}

	try {
		let candidate: Record<string, unknown> | null = null;

		// Bulk mirror, refreshed by the cron sync job: covers the "everyone checks for the
		// first time at once" rush. A miss here just means "ask the database", never "not
		// registered". An unverified mirror entry is never trusted either — it only reflects
		// the last sync, so it can lag behind a verification that just happened; only a
		// *verified* mirror hit short-circuits the database.
		try {
			const mirrored = await getSharedRedisValue(examNinKey(nin));
			if (typeof mirrored === "string") {
				const parsed = JSON.parse(mirrored) as Record<string, unknown>;
				if (isVerified(parsed)) candidate = parsed;
			}
		} catch (error) {
			console.error("Exam-NIN bulk mirror lookup failed; falling back to the database:", error);
		}

		if (!candidate) {
			const cached = await getSharedJsonCache<CachedOutcome>(VERIFIED_CACHE_NAMESPACE, nin);
			if (cached.hit && !cached.value.verified) {
				return respond({ ok: false, code: "not_verified" });
			}
			if (cached.hit && cached.value.verified) {
				candidate = cached.value.candidate;
			} else {
				// Same lookup as GET /api/registrations/csv?nin=... — one simple call, nothing bespoke.
				const { data } = await listRegistrations({ limit: 1, offset: 0, sort: "created_at", filters: { nin } });

				// Only outcomes and the candidate's own exam details are returned, never raw records.
				if (data.length === 0) {
					return respond({ ok: false, code: "not_registered" });
				}
				// The NIN must be on the list AND verified to go any further. This is always a
				// fresh database read, so it reflects a verification that just happened even if
				// the bulk mirror hasn't been resynced yet.
				if (!isVerified(data[0])) {
					// Cached only briefly: absorbs a burst of repeat checks from the same NIN
					// without hammering the database, but a verification shows up again in
					// well under a minute instead of being hidden for the full 10-minute TTL.
					await setSharedJsonCache(VERIFIED_CACHE_NAMESPACE, nin, { verified: false }, NOT_VERIFIED_CACHE_TTL_MS);
					return respond({ ok: false, code: "not_verified" });
				}
				candidate = data[0];
				await setSharedJsonCache(
					VERIFIED_CACHE_NAMESPACE,
					nin,
					{ verified: true, candidate },
					VERIFIED_CACHE_TTL_MS,
				);
				// The database just confirmed "verified" — refresh the bulk mirror too, so the
				// next person with this NIN gets the fast path instead of hitting a stale miss.
				try {
					await setSharedRedisValue(
						examNinKey(nin),
						JSON.stringify({
							full_name: String(candidate.full_name ?? ""),
							status: String(candidate.status ?? ""),
							selected_course: String(candidate.selected_course ?? ""),
							course_stream: String(candidate.course_stream ?? ""),
						}),
						EXAM_NIN_TTL_MS,
					);
				} catch (error) {
					console.error("Could not refresh exam-NIN bulk mirror entry:", error);
				}
			}
		}

		const course = resolveCourse(String(candidate.selected_course ?? ""));
		if (!course) {
			return respond({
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

		// Action "enter": release the exam link, only if this candidate's exam is open right now.
		if (input.action === "enter") {
			if (access.state !== "open") {
				return respond(
					{ ok: false, code: "not_open", message: "Your exam is not open right now." },
					{ status: 409 },
				);
			}
			// The open session says which group is writing now.
			return respond({ ok: true, code: "entered", url: examLinkFor(course, access.entry.group) });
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

		return respond({
			ok: true,
			code: "details",
			serverNow: now.toISOString(),
			details: { name: displayName(candidate.full_name), course, group: group ?? null, sessions },
		});
	} catch (error) {
		console.error("Pre-admission exam NIN check failed:", error);
		return respond(
			{ ok: false, code: "unavailable", message: "We couldn't check your NIN right now. Please try again shortly." },
			{ status: 503 },
		);
	}
}
