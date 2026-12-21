import { ALL_COURSES, LEGACY_COURSES } from "@/lib/constants";

/**
 * Pre-admission exam timetable, 18-23 December 2026.
 * Server-side only: edit this file to change dates, slots or courses.
 * Times are West Africa Time (UTC+1, no daylight saving).
 */

export type Course = (typeof ALL_COURSES)[number];
export type Slot = "morning" | "noon";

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
	/** Batch key matching registrations.course_stream (Graphic Design "1"-"6", Video & Photo Editing "1"/"2"). */
	stream?: string;
	/** Optional override of the slot's default times (HH:MM, 24-hour) for this entry only. */
	start?: string;
	end?: string;
};

/** Batch number → letter for every batched course (stream "1" → "A", … "6" → "F"). */
const BATCH_LETTERS: Record<string, string> = {
	"1": "A",
	"2": "B",
	"3": "C",
	"4": "D",
	"5": "E",
	"6": "F",
};

/** Student-facing label for a candidate's assigned batch. */
export function batchLabel(_course: Course, stream: string): string {
	return `Batch ${BATCH_LETTERS[stream] ?? stream.toUpperCase()}`;
}

/** Start and end time for an entry: its own override, else the slot default. */
export function entryTimes(entry: Pick<TimetableEntry, "slot" | "start" | "end">) {
	return { start: entry.start ?? SLOTS[entry.slot].start, end: entry.end ?? SLOTS[entry.slot].end };
}

export const EXAM_TIMETABLE: readonly TimetableEntry[] = [
	{ date: "2026-12-18", slot: "morning", stream: "1", start: "11:30", end: "12:00", courses: ["Graphic Design"] },
	{ date: "2026-12-18", slot: "morning", stream: "2", start: "12:10", end: "12:40", courses: ["Graphic Design"] },
	{ date: "2026-12-18", slot: "morning", stream: "3", start: "12:50", end: "13:20", courses: ["Graphic Design"] },
	{ date: "2026-12-18", slot: "noon", stream: "4", start: "13:30", end: "14:00", courses: ["Graphic Design"] },
	{ date: "2026-12-18", slot: "noon", stream: "5", start: "14:10", end: "14:40", courses: ["Graphic Design"] },
	{ date: "2026-12-18", slot: "noon", stream: "6", start: "14:50", end: "15:20", courses: ["Graphic Design"] },
	{ date: "2026-12-21", slot: "morning", stream: "1", start: "10:00", end: "10:30", courses: ["Video & Photo Editing"] },
	{ date: "2026-12-21", slot: "morning", stream: "2", start: "10:40", end: "11:10", courses: ["Video & Photo Editing"] },
	{ date: "2026-12-21", slot: "morning", stream: "3", start: "11:20", end: "11:50", courses: ["Video & Photo Editing"] },
	{ date: "2026-12-21", slot: "morning", stream: "4", start: "12:00", end: "12:30", courses: ["Video & Photo Editing"] },
	{ date: "2026-12-22", slot: "morning", stream: "1", start: "10:00", end: "10:30", courses: ["Data Analysis"] },
	{ date: "2026-12-22", slot: "morning", stream: "2", start: "10:40", end: "11:10", courses: ["Data Analysis"] },
	{ date: "2026-12-22", slot: "morning", stream: "3", start: "11:20", end: "11:50", courses: ["Data Analysis"] },
	{ date: "2026-12-22", slot: "noon", stream: "1", start: "13:00", end: "13:30", courses: ["Computer Appreciation"] },
	{ date: "2026-12-22", slot: "noon", stream: "2", start: "13:40", end: "14:10", courses: ["Computer Appreciation"] },
	{ date: "2026-12-22", slot: "noon", stream: "3", start: "14:20", end: "14:50", courses: ["Computer Appreciation"] },
	{ date: "2026-12-23", slot: "morning", stream: "1", start: "10:00", end: "10:30", courses: ["AI Content Creation"] },
	{ date: "2026-12-23", slot: "morning", stream: "2", start: "10:40", end: "11:10", courses: ["AI Content Creation"] },
	{ date: "2026-12-23", slot: "morning", stream: "1", start: "10:00", end: "10:30", courses: ["AI Prompt Engineering"] },
	{ date: "2026-12-23", slot: "morning", stream: "2", start: "10:40", end: "11:10", courses: ["AI Prompt Engineering"] },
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

/** Timetable entries for a course (batched courses have one per stream). */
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
 * For batched courses pass the candidate's stream; without it, any entry of the course counts.
 */
export function getExamAccess(
	rawCourse: string | null | undefined,
	opts: { stream?: string; now?: Date } = {},
): ExamAccess {
	const course = resolveCourse(rawCourse);
	if (!course) return { state: "unknown_course" };

	const now = opts.now ?? new Date();
	const entries = entriesForCourse(course).filter((e) => !opts.stream || !e.stream || e.stream === opts.stream);

	let next: { entry: TimetableEntry; opensAt: Date } | null = null;
	for (const entry of entries) {
		const { opensAt, closesAt } = slotWindow(entry);
		// Lenient: once a candidate's window has opened, keep letting them in — it never auto-closes.
		if (now >= opensAt) return { state: "open", entry, closesAt };
		if (!next || opensAt < next.opensAt) next = { entry, opensAt };
	}
	return next ? { state: "not_yet", ...next } : { state: "closed" };
}
