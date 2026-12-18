const SPLIT_COURSE_STREAMS = new Map<string, { name: string; count: number }>(
	([
		["Graphic Design", 6],
		["Video & Photo Editing", 4],
		["Data Analysis", 3],
		["Computer Appreciation", 3],
		["AI Content Creation", 2],
	] as const).map(([name, count]) => [courseKey(name), { name, count }] as const),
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
	if (isValidCourseStream(course, stream)) {
		return `${splitCourseDisplayName(course)} ${String(stream).trim()}`;
	}
	return String(course ?? "").trim() || "Course not selected";
}

export function randomCourseStream(course?: unknown) {
	const count = splitCourseStreamCount(course) || 2;
	return String(1 + Math.floor(Math.random() * count));
}

export function examGroupForCourseStream(course: unknown, stream: unknown) {
	if (!isValidCourseStream(course, stream)) return undefined;
	const value = Number(String(stream).trim());
	const count = splitCourseStreamCount(course);
	return value <= Math.ceil(count / 2) ? "A" : "B";
}

export function randomClassGroup() {
	return (["A", "B", "C"] as const)[Math.floor(Math.random() * 3)];
}
