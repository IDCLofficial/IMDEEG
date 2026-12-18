import { ALL_COURSES, LEGACY_COURSES } from "@/lib/constants";

/**
 * Pre-admission exam timetable, 18-23 December 2026.
 * Server-side only: edit this file to change dates, slots or courses.
 * Times are West Africa Time (UTC+1, no daylight saving).
 */

export type Course = (typeof ALL_COURSES)[number];
export type Slot = "morning" | "noon";
export type Group = "A" | "B" | "C" | "D" | "E" | "F";

const UTC_OFFSET = "+01:00";

export const SLOTS: Record<Slot, { label: string; start: string; end: string }> = {
	morning: { label: "Morning", start: "10:00", end: "12:00" },
	noon: { label: "Noon", start: "13:00", end: "15:00" },
};

export type TimetableEntry = {
	/** ISO date in West Africa Time */
	date: string;
	slot: Slot;
	courses: readonly Course[];
	/** Set when a course is split across groups, each with its own window. */
	group?: Group;
	/** Optional override of the slot's default times (HH:MM, 24-hour) for this entry only. */
	start?: string;
	end?: string;
};

/** Start and end time for an entry: its own override, else the slot default. */
export function entryTimes(entry: Pick<TimetableEntry, "slot" | "start" | "end">) {
	return { start: entry.start ?? SLOTS[entry.slot].start, end: entry.end ?? SLOTS[entry.slot].end };
}

export const EXAM_TIMETABLE: readonly TimetableEntry[] = [
	// Graphic Design, 2026-12-18: six narrow groups instead of two, one per course_stream value.
	{ date: "2026-12-18", slot: "morning", start: "11:30", end: "12:00", group: "A", courses: ["Graphic Design"] },
	{ date: "2026-12-18", slot: "morning", start: "12:10", end: "12:40", group: "B", courses: ["Graphic Design"] },
	{ date: "2026-12-18", slot: "noon", start: "13:00", end: "13:30", group: "C", courses: ["Graphic Design"] },
	{ date: "2026-12-18", slot: "noon", start: "13:40", end: "14:10", group: "D", courses: ["Graphic Design"] },
	{ date: "2026-12-18", slot: "noon", start: "14:20", end: "14:50", group: "E", courses: ["Graphic Design"] },
	{ date: "2026-12-18", slot: "noon", start: "15:00", end: "15:30", group: "F", courses: ["Graphic Design"] },
	{ date: "2026-12-21", slot: "morning", group: "A", courses: ["Video & Photo Editing"] },
	{ date: "2026-12-21", slot: "noon", group: "B", courses: ["Video & Photo Editing"] },
	{ date: "2026-12-22", slot: "morning", courses: ["Data Analysis"] },
	{ date: "2026-12-22", slot: "noon", courses: ["Computer Appreciation"] },
	{ date: "2026-12-23", slot: "morning", courses: ["AI Content Creation", "AI Prompt Engineering"] },
	{
		date: "2026-12-23",
		slot: "noon",
		courses: [
			"Digital Marketing",
			"Virtual Assistant",
			"CCTV Engineer",
			"Drone Pilot",
			"Phone Repairs",
			"Clean Energy",
			"Voice Acting",
		],
	},
];

/** Older registration spellings that belong to a current course. */
const COURSE_ALIASES: Record<string, Course> = Object.fromEntries([
	...LEGACY_COURSES.map((c) => [norm(c), "Video & Photo Editing" as Course]),
	["computerappreciation", "Computer Appreciation" as Course],
	["graphics design", "Graphic Design" as Course],
]);

function norm(value: string) {
	return value.toLowerCase().replace(/\s+/g, " ").trim();
}

/** Maps the course text on a registration to a timetable course, or null if unknown. */
export function resolveCourse(raw: string | null | undefined): Course | null {
	const key = norm(String(raw ?? ""));
	if (!key) return null;
	const exact = ALL_COURSES.find((c) => norm(c) === key);
	return exact ?? COURSE_ALIASES[key] ?? COURSE_ALIASES[key.replace(/\s/g, "")] ?? null;
}

/** Timetable entries for a course (two for split courses). */
export function entriesForCourse(course: Course) {
	return EXAM_TIMETABLE.filter((e) => e.courses.includes(course));
}

export function slotWindow(entry: Pick<TimetableEntry, "date" | "slot" | "start" | "end">) {
	const { start, end } = entryTimes(entry);
	return {
		opensAt: new Date(`${entry.date}T${start}:00${UTC_OFFSET}`),
		closesAt: new Date(`${entry.date}T${end}:00${UTC_OFFSET}`),
	};
}

export type ExamAccess =
	| { state: "unknown_course" }
	| { state: "open"; entry: TimetableEntry; closesAt: Date }
	| { state: "not_yet"; entry: TimetableEntry; opensAt: Date }
	| { state: "closed" };

/**
 * Whether a course's exam is open right now.
 * For split courses pass the candidate's batch group; without it, any slot of the course counts.
 */
export function getExamAccess(
	rawCourse: string | null | undefined,
	opts: { group?: Group; now?: Date } = {},
): ExamAccess {
	const course = resolveCourse(rawCourse);
	if (!course) return { state: "unknown_course" };

	const now = opts.now ?? new Date();
	const entries = entriesForCourse(course).filter((e) => !opts.group || !e.group || e.group === opts.group);

	let next: { entry: TimetableEntry; opensAt: Date } | null = null;
	for (const entry of entries) {
		const { opensAt, closesAt } = slotWindow(entry);
		if (now >= opensAt && now < closesAt) return { state: "open", entry, closesAt };
		if (now < opensAt && (!next || opensAt < next.opensAt)) next = { entry, opensAt };
	}
	return next ? { state: "not_yet", ...next } : { state: "closed" };
}
