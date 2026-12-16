import type { Metadata } from "next";
import { ExamNinForm } from "@/components/ExamNinForm";

const siteUrl = "https://mdeeg.im.gov.ng";
const title = "SkillUp Imo Cohort 5 Pre-admission Exam | MDEEG";
const description =
	"Verify your NIN to access the SkillUp Imo Cohort 5 pre-admission exam. Only registered Cohort 5 candidates with a verified NIN can write the exam.";

export const metadata: Metadata = {
	title,
	description,
	alternates: { canonical: `${siteUrl}/pre-admission-exam` },
	openGraph: { title, description, url: `${siteUrl}/pre-admission-exam`, type: "website" },
};

const rules = [
	"You can only write the exam if you are registered for the SkillUp Cohort 5 program.",
	"Your NIN must be verified before you are allowed to take the exam.",
	"The exam opens only on your assigned day and time.",
	"Pay attention to every instruction given for the exam.",
];

export default function PreAdmissionExamPage() {
	return (
		<main className="min-h-screen bg-[#f4f8f6] px-4 pb-20 pt-32 text-[#1e1e1e] md:px-12">
			<div className="mx-auto max-w-2xl">
				<header className="mb-8">
					<p className="text-sm font-semibold uppercase tracking-wider text-primary-green">
						SkillUp Imo Cohort 5
					</p>
					<h1 className="mt-1 text-3xl font-bold md:text-4xl">Pre-admission Exam</h1>
					<p className="mt-3 text-gray-700">
						Before you can access the exam, confirm your identity with your NIN.
					</p>
				</header>

				<section
					aria-label="NIN verification"
					className="rounded-2xl bg-white p-6 shadow-lg md:p-8"
				>
					<ExamNinForm />
				</section>

				<section className="mt-8" aria-labelledby="rules-heading">
					<h2 id="rules-heading" className="text-lg font-bold">
						Exam rules
					</h2>
					<ol className="mt-3 list-decimal space-y-2 pl-5 text-sm text-gray-700 marker:font-semibold marker:text-primary-green">
						{rules.map((r) => (
							<li key={r}>{r}</li>
						))}
					</ol>
				</section>
			</div>
		</main>
	);
}
