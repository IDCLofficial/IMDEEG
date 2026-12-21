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

const COURSE_ALIASES = new Map<string, string>([
	[courseKey("Graphics Design"), "Graphic Design"],
]);

function courseKey(value: unknown) {
	return String(value ?? "").trim().replace(/\s+/g, " ").toLowerCase();
}

function canonicalCourseKey(value: unknown) {
	const key = courseKey(value);
	return courseKey(COURSE_ALIASES.get(key) ?? key);
}

export function isSplitCourse(value: unknown) {
	return SPLIT_COURSE_STREAMS.has(canonicalCourseKey(value));
}

export function canonicalCourseName(value: unknown) {
	const raw = String(value ?? "").trim();
	return COURSE_ALIASES.get(courseKey(raw)) ?? raw;
}

export function splitCourseDisplayName(value: unknown) {
	return SPLIT_COURSE_STREAMS.get(canonicalCourseKey(value))?.name ?? canonicalCourseName(value);
}

export function splitCourseStreamCount(value: unknown) {
	return SPLIT_COURSE_STREAMS.get(canonicalCourseKey(value))?.count ?? 0;
}

export function isValidCourseStream(course: unknown, stream: unknown) {
	const count = splitCourseStreamCount(course);
	const value = String(stream ?? "").trim();
	if (count === 0 || !/^\d+$/.test(value)) return false;
	const parsed = Number(value);
	return Number.isInteger(parsed) && parsed >= 1 && parsed <= count;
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
