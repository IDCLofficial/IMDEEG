const SPLIT_COURSE_NAMES = [
	"Graphic Design",
	"Video & Photo Editing",
	"Data Analysis",
	"Computer Appreciation",
	"AI Content Creation",
	"AI Prompt Engineering",
] as const;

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
	if (/^[1-9]$/.test(value) && isSplitCourse(course)) {
		return `${splitCourseDisplayName(course)} ${value}`;
	}
	return String(course ?? "").trim() || "Course not selected";
}

/** How many streams each split course is divided into (matches the exam timetable). */
const STREAM_COUNTS: Record<string, number> = {
	"graphic design": 6,
	"video & photo editing": 4,
	"data analysis": 3,
	"computer appreciation": 3,
	"ai content creation": 2,
	"ai prompt engineering": 2,
};

export function randomCourseStream(course?: unknown) {
	const count = STREAM_COUNTS[courseKey(course)] ?? 2;
	return String(1 + Math.floor(Math.random() * count));
}

export function randomClassGroup() {
	return (["A", "B", "C"] as const)[Math.floor(Math.random() * 3)];
}
