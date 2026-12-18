import type { Course, Group } from "@/lib/examTimetable";

/**
 * Exam room links come from environment variables, never from the code or the page.
 * A link is returned to a candidate only when they click "Enter Exam" while their exam is open.
 *
 * Variable name: EXAM_LINK_<COURSE>[_<GROUP>], upper-case with underscores, for example
 *   EXAM_LINK_GRAPHIC_DESIGN_A .. EXAM_LINK_GRAPHIC_DESIGN_F,
 *   EXAM_LINK_VIDEO_PHOTO_EDITING_A, EXAM_LINK_DATA_ANALYSIS (courses without groups have no suffix).
 * A course with no variable set has no exam link yet.
 */
export function examLinkEnvName(course: Course, group?: Group) {
	const base = course
		.toUpperCase()
		.replace(/[^A-Z0-9]+/g, "_")
		.replace(/^_|_$/g, "");
	return `EXAM_LINK_${base}${group ? `_${group}` : ""}`;
}

export function examLinkFor(course: Course, group?: Group): string | null {
	const value = process.env[examLinkEnvName(course, group)]?.trim();
	return value && /^https:\/\//i.test(value) ? value : null;
}
