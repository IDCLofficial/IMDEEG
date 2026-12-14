const SPLIT_COURSE_NAMES = ["Graphic Design", "Video & Photo Editing"] as const;

const SPLIT_COURSES = new Map(
	SPLIT_COURSE_NAMES.map((name) => [courseKey(name), name] as const),
);

function courseKey(value: unknown) {
	return String(value ?? "").trim().replace(/\s+/g, " ").toLowerCase();
}

export function isSplitCourse(value: unknown) {
	return SPLIT_COURSES.has(courseKey(value));
}

export function splitCourseDisplayName(value: unknown) {
	return SPLIT_COURSES.get(courseKey(value)) ?? String(value ?? "").trim();
}

export function splitCourseCountLabel(course: unknown, stream: unknown) {
	const value = String(stream ?? "").trim();
	if ((value === "1" || value === "2") && isSplitCourse(course)) {
		return `${splitCourseDisplayName(course)} ${value}`;
	}
	return String(course ?? "").trim() || "Course not selected";
}

export function randomCourseStream() {
	return Math.random() < 0.5 ? "1" : "2";
}

export function randomClassGroup() {
	return (["A", "B", "C"] as const)[Math.floor(Math.random() * 3)];
}
