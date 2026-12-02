import { escapeHtml } from "@/lib/email/format";

export const SKILLUP_COHORT5_NEXT_STEPS_SUBJECT =
	"Required Next Steps — SkillUp Imo Cohort 5 Programme";

const WHATSAPP_CHANNEL_URL =
	"https://whatsapp.com/channel/0029VbEW72NJuyA7Rb9ubk3U";
const FACEBOOK_GROUP_URL = "https://facebook.com/groups/754334617661921/";
const INEC_REGISTRATION_URL = "https://pres.inecnigeria.org/register";

const STEPS = [
	{
		title: "Join the Official WhatsApp Channel",
		body: "All official announcements will be disseminated through this channel. Please review previous announcements upon joining.",
		linkText: "Join the WhatsApp Channel",
		url: WHATSAPP_CHANNEL_URL,
	},
	{
		title: "Join the Official Facebook Group",
		body: "This platform is available for engaging with fellow applicants and obtaining accurate responses to enquiries from our designated contact persons.",
		linkText: "Join the Facebook Group",
		url: FACEBOOK_GROUP_URL,
	},
	{
		title: "Complete INEC Ad Hoc Staff Registration",
		body: "The registration portal closes at 11:59 p.m. today, 2 December 2026. Should you experience any difficulties, please seek assistance through the Facebook group or the question-and-answer feature on the WhatsApp channel.",
		linkText: "Register with INEC",
		url: INEC_REGISTRATION_URL,
	},
	{
		title: "Complete NIN Verification",
		body: "All applicants are required to complete NIN verification from 7 to 9 December 2026 using the My Imo app. This step is compulsory. Detailed instructions will be communicated through the WhatsApp channel.",
		linkText: null,
		url: "",
	},
	{
		title: "Sit for the Pre-Admission Examination",
		body: "The compulsory online pre-admission examination for all registered candidates will hold on 10 December 2026. Further information regarding the examination format and procedures will be shared through the WhatsApp channel and other official communication channels.",
		linkText: null,
		url: "",
	},
] as const;

export function buildSkillUpCohort5NextStepsHtml({ firstName }: { firstName: string }) {
	const safeFirstName = escapeHtml(firstName || "Participant");
	const steps = STEPS.map(
		(step, index) => `
      <h3>${index + 1}. ${step.title}</h3>
      <p>${step.body}</p>
      ${
				step.linkText
					? `<p><a href="${step.url}" style="display: inline-block; background: #2563eb; color: #ffffff; padding: 12px 20px; text-decoration: none; border-radius: 5px;">${step.linkText}</a></p>`
					: ""
			}`,
	).join("");

	return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${SKILLUP_COHORT5_NEXT_STEPS_SUBJECT}</title>
  </head>
  <body style="margin: 0; padding: 24px 12px; background-color: #f6f7f9;">
    <div style="font-family: Arial, Helvetica, sans-serif; max-width: 600px; margin: 0 auto; color: #333333; line-height: 1.6; background: #ffffff; padding: 24px; border-radius: 8px;">
      <p>Dear ${safeFirstName},</p>

      <p>On behalf of the SkillUp Imo Cohort 5 Management, I write to outline the required steps for your continued participation in the programme. Kindly ensure that each action below is completed within the stipulated timeframe.</p>

      ${steps}

      <p>We appreciate your prompt attention to these requirements and look forward to your successful participation in the programme.</p>

      <p>Yours faithfully,<br><strong>SkillUp Imo Cohort 5 Management</strong></p>
    </div>
  </body>
</html>`;
}

export function buildSkillUpCohort5NextStepsText({ firstName }: { firstName: string }) {
	const name = firstName || "Participant";
	const steps = STEPS.map(
		(step, index) =>
			`${index + 1}. ${step.title}\n${step.body}${
				step.linkText ? `\n${step.url}` : ""
			}`,
	).join("\n\n");

	return `Dear ${name},

On behalf of the SkillUp Imo Cohort 5 Management, I write to outline the required steps for your continued participation in the programme. Kindly ensure that each action below is completed within the stipulated timeframe.

${steps}

We appreciate your prompt attention to these requirements and look forward to your successful participation in the programme.

Yours faithfully,
SkillUp Imo Cohort 5 Management`;
}
