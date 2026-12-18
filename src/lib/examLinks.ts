import type { Course } from "@/lib/examTimetable";

/**
 * Exam room links come from environment variables, never from the code or the page.
 * A link is returned to a candidate only when they click "Enter Exam" while their exam is open.
 *
 * Variable name: EXAM_LINK_<COURSE>[_<STREAM>], upper-case with underscores, for example
 *   EXAM_LINK_GRAPHIC_DESIGN_1 ... EXAM_LINK_GRAPHIC_DESIGN_6,
 *   EXAM_LINK_VIDEO_PHOTO_EDITING_1, EXAM_LINK_VIDEO_PHOTO_EDITING_2,
 *   EXAM_LINK_DATA_ANALYSIS (courses without streams have no suffix).
 * A course with no variable set has no exam link yet.
 */
export function examLinkEnvName(course: Course, stream?: string) {
	const base = course
		.toUpperCase()
		.replace(/[^A-Z0-9]+/g, "_")
		.replace(/^_|_$/g, "");
	return `EXAM_LINK_${base}${stream ? `_${stream}` : ""}`;
}

export function examLinkFor(course: Course, stream?: string): string | null {
	const value = process.env[examLinkEnvName(course, stream)]?.trim();
	return value && /^https:\/\//i.test(value) ? value : null;
}
