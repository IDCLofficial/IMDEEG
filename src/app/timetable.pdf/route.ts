import { buildExamTimetablePdf } from "@/lib/examTimetablePdf";

export const runtime = "nodejs";
export const dynamic = "force-static";

export function GET() {
	return new Response(buildExamTimetablePdf() as BodyInit, {
		headers: {
			"Content-Type": "application/pdf",
			"Content-Disposition": 'attachment; filename="SkillUp-Imo-Cohort5-Exam-Timetable.pdf"',
			"Cache-Control": "public, max-age=300",
		},
	});
}
