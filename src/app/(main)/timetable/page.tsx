import type { Metadata } from "next";
import Link from "next/link";
import { EXAM_TIMETABLE, SLOTS, batchLabel, entryTimes } from "@/lib/examTimetable";

const siteUrl = "https://mdeeg.im.gov.ng";
const title = "Pre-admission Exam Timetable | MDEEG";
const description =
	"SkillUp Imo Cohort 5 pre-admission exam timetable: dates, times and batches for every course.";

export const metadata: Metadata = {
	title,
	description,
	alternates: { canonical: `${siteUrl}/timetable` },
	openGraph: { title, description, url: `${siteUrl}/timetable`, type: "website" },
};

const fmtDate = (iso: string) =>
	new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", {
		weekday: "long",
		day: "numeric",
		month: "long",
		timeZone: "UTC",
	});

const to12h = (hhmm: string) => {
	const [h, m] = hhmm.split(":").map(Number);
	return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h >= 12 ? "PM" : "AM"}`;
};

const notes = [
	"You can only write the exam if you are registered for the SkillUp Cohort 5 program.",
	"Your NIN must be verified before you are allowed to take the exam.",
	"The exam opens only to you on your assigned day and time. All times are West Africa Time (WAT).",
	"Graphic Design is split into Batch A-F and Video & Photo Editing into Morning/Afternoon batches. Your batch and time are on the exam page.",
	"Pay attention to every instruction given for the exam.",
];

export default function TimetablePage() {
	const dates = [...new Set(EXAM_TIMETABLE.map((e) => e.date))];

	return (
		<main className="min-h-screen bg-[#f4f8f6] px-4 pb-20 pt-32 text-[#1e1e1e] md:px-12">
			<div className="mx-auto max-w-3xl">
				<header className="mb-8 flex flex-wrap items-end justify-between gap-4">
					<div>
						<p className="text-sm font-semibold uppercase tracking-wider text-primary-green">
							SkillUp Imo Cohort 5
						</p>
						<h1 className="mt-1 text-3xl font-bold md:text-4xl">Pre-admission Exam Timetable</h1>
						<p className="mt-3 text-gray-700">
							{dates.length} exam days &middot; online exams &middot; all times West Africa Time (WAT)
						</p>
					</div>
					<Link
						href="/timetable.pdf"
						download
						className="shrink-0 rounded-md border border-primary-green px-4 py-2 text-sm font-semibold text-primary-green transition hover:bg-primary-green hover:text-white"
					>
						Download PDF
					</Link>
				</header>

				{dates.map((date) => {
					const entries = EXAM_TIMETABLE.filter((e) => e.date === date);
					return (
						<section key={date} className="mb-8">
							<h2 className="mb-3 text-lg font-bold">{fmtDate(date)}</h2>
							<div className="overflow-hidden rounded-2xl bg-white shadow-lg">
								<table className="w-full text-left text-sm">
									<thead>
										<tr className="bg-primary-green text-white">
											<th className="px-4 py-3 font-semibold">Time</th>
											<th className="px-4 py-3 font-semibold">Course(s)</th>
										</tr>
									</thead>
									<tbody>
										{entries.map((entry, i) => {
											const times = entryTimes(entry);
											const label = entry.stream
												? batchLabel(entry.courses[0], entry.stream)
												: SLOTS[entry.slot].label;
											return (
												<tr
													key={`${entry.date}-${entry.slot}-${entry.stream ?? i}`}
													className={i % 2 === 1 ? "bg-gray-50" : ""}
												>
													<td className="px-4 py-3 align-top">
														<p className="font-semibold">{label}</p>
														<p className="text-xs text-gray-500">
															{to12h(times.start)} - {to12h(times.end)}
														</p>
													</td>
													<td className="px-4 py-3 align-top">{entry.courses.join(", ")}</td>
												</tr>
											);
										})}
									</tbody>
								</table>
							</div>
						</section>
					);
				})}

				<section aria-labelledby="notes-heading" className="rounded-2xl bg-white p-6 shadow-lg">
					<h2 id="notes-heading" className="text-lg font-bold">
						Please note
					</h2>
					<ul className="mt-3 list-disc space-y-2 pl-5 text-sm text-gray-700 marker:text-primary-green">
						{notes.map((n) => (
							<li key={n}>{n}</li>
						))}
					</ul>
				</section>
			</div>
		</main>
	);
}
