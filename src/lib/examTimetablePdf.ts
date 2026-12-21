import { EXAM_TIMETABLE, SLOTS, batchLabel, entryTimes } from "@/lib/examTimetable";
import { PAGE, PdfPage, buildPdf, wrap } from "@/lib/simplePdf";

const GREEN: [number, number, number] = [0.07, 0.57, 0.34];
const DARK: [number, number, number] = [0.14, 0.17, 0.22];
const GREY: [number, number, number] = [0.4, 0.4, 0.4];

const MARGIN = 48;
const COLS = { date: MARGIN + 10, batch: MARGIN + 100, course: MARGIN + 270 };
const COURSE_WIDTH = PAGE.width - MARGIN - COLS.course - 10;
const CONTENT_BOTTOM = PAGE.height - 64; // leave room for the footer
const ROW_MIN_H = 44;
const HEADER_H = 26;

const fmtDate = (iso: string) =>
	new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", {
		weekday: "short",
		day: "numeric",
		month: "short",
		timeZone: "UTC",
	});

const to12h = (hhmm: string) => {
	const [h, m] = hhmm.split(":").map(Number);
	return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h >= 12 ? "PM" : "AM"}`;
};

function drawTableHeader(page: PdfPage, y: number) {
	page.rect(MARGIN, y, PAGE.width - MARGIN * 2, HEADER_H, GREEN);
	page.text(COLS.date, y + 17, "Date", 11, "F2", [1, 1, 1]);
	page.text(COLS.batch, y + 17, "Batch / Time", 11, "F2", [1, 1, 1]);
	page.text(COLS.course, y + 17, "Course(s)", 11, "F2", [1, 1, 1]);
}

function newContinuationPage(pages: PdfPage[]): { page: PdfPage; y: number } {
	const page = new PdfPage();
	pages.push(page);
	page.rect(0, 0, PAGE.width, 8, GREEN);
	page.text(MARGIN, 44, "SkillUp Imo Cohort 5", 10, "F2", GREEN);
	page.text(MARGIN, 64, "Pre-admission Exam Timetable (continued)", 16, "F2", DARK);
	const y = 84;
	drawTableHeader(page, y);
	return { page, y: y + HEADER_H };
}

export function buildExamTimetablePdf() {
	const pages: PdfPage[] = [];
	let page = new PdfPage();
	pages.push(page);

	const dates = EXAM_TIMETABLE.map((e) => e.date);
	const first = fmtDate(dates[0]);
	const last = fmtDate(dates[dates.length - 1]);
	const days = new Set(dates).size;

	page.rect(0, 0, PAGE.width, 8, GREEN);
	page.text(MARGIN, 80, "SkillUp Imo Cohort 5", 12, "F2", GREEN);
	page.text(MARGIN, 108, "Pre-admission Exam Timetable", 24, "F2", DARK);
	page.text(MARGIN, 130, `${first} to ${last} 2026  |  ${days} exam days  |  Online exams`, 11, "F1", GREY);

	let y = 160;
	drawTableHeader(page, y);
	y += HEADER_H;

	let lastDate = "";
	EXAM_TIMETABLE.forEach((entry, i) => {
		const courses = entry.courses.join(", ");
		const label = entry.stream ? batchLabel(entry.courses[0], entry.stream) : SLOTS[entry.slot].label;
		const times = entryTimes(entry);
		const lines = wrap(courses, COURSE_WIDTH, 11);
		const h = Math.max(ROW_MIN_H, lines.length * 15 + 24);

		if (y + h > CONTENT_BOTTOM) {
			({ page, y } = newContinuationPage(pages));
		}

		if (i % 2 === 1) page.rect(MARGIN, y, PAGE.width - MARGIN * 2, h, [0.96, 0.97, 0.97]);

		// The date repeats only when it changes; the row above already shows it.
		if (entry.date !== lastDate) {
			page.text(COLS.date, y + 22, fmtDate(entry.date), 11, "F2", DARK);
			lastDate = entry.date;
		}
		page.text(COLS.batch, y + 18, label, 11, "F2", DARK);
		page.text(COLS.batch, y + 33, `${to12h(times.start)} - ${to12h(times.end)}`, 9, "F1", GREY);
		lines.forEach((l, li) => page.text(COLS.course, y + 22 + li * 15, l, 11, "F1", DARK));

		y += h;
		page.line(MARGIN, y, PAGE.width - MARGIN, y);
	});

	const notes = [
		"You can only write the exam if you are registered for the SkillUp Cohort 5 program.",
		"Your NIN must be verified before you are allowed to take the exam.",
		"The exam opens only to you on your assigned day and time. All times are West Africa Time (WAT).",
		"Graphic Design, Video & Photo Editing, Data Analysis, Computer Appreciation, AI Content Creation and AI Prompt Engineering are split into batches. Your batch and time are on the exam page.",
		"Pay attention to every instruction given for the exam.",
	];
	const wrappedNotes = notes.map((n) => wrap(n, PAGE.width - MARGIN * 2 - 14, 10));
	const notesHeight = 34 + wrappedNotes.reduce((sum, lines) => sum + lines.length * 14 + 4, 0);

	if (y + notesHeight > CONTENT_BOTTOM) {
		({ page, y } = newContinuationPage(pages));
	}

	y += 34;
	page.text(MARGIN, y, "Please note", 12, "F2", DARK);
	for (const lines of wrappedNotes) {
		for (const [li, l] of lines.entries()) {
			if (li === 0) page.text(MARGIN, y + 14, "-", 10, "F2", GREEN);
			page.text(MARGIN + 14, y + 14, l, 10, "F1", DARK);
			y += 14;
		}
		y += 4;
	}

	for (const p of pages) {
		p.text(MARGIN, PAGE.height - 36, "Imo State Ministry of Digital Economy and E-Governance (MDEEG)  |  mdeeg.im.gov.ng", 8, "F1", GREY);
	}
	return buildPdf(pages);
}
