import { escapeHtml } from "./format";

export const SKILLUP_COHORT5_WHATSAPP_NOTICE_SUBJECT =
	"IMPORTANT NOTICE — SkillUp Imo Cohort 5 Applicants";

export const SKILLUP_COHORT5_WHATSAPP_CHANNEL_URL =
	"https://whatsapp.com/channel/0029VbEW72NJuyA7Rb9ubk3U";

export function buildSkillUpCohort5WhatsAppNoticeHtml({
	firstName,
}: {
	firstName: string;
}) {
	const safeFirstName = escapeHtml(firstName || "Applicant");

	return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${SKILLUP_COHORT5_WHATSAPP_NOTICE_SUBJECT}</title>
  </head>
  <body style="margin: 0; padding: 24px 12px; background-color: #f6f7f9;">
    <div style="font-family: Arial, Helvetica, sans-serif; max-width: 600px; margin: 0 auto; color: #333333; line-height: 1.6; background: #ffffff; padding: 24px; border-radius: 8px;">
      <p>Dear ${safeFirstName},</p>

      <p><strong>IMPORTANT NOTICE TO ALL SKILLUP IMO COHORT 5 APPLICANTS</strong></p>

      <p>All SkillUp Imo Cohort 5 applicants are officially requested to join the WhatsApp Channel below:</p>

      <p style="text-align: center; margin: 24px 0;">
        <a href="${SKILLUP_COHORT5_WHATSAPP_CHANNEL_URL}" style="display: inline-block; background: #16a34a; color: #ffffff; padding: 12px 20px; text-decoration: none; border-radius: 5px; font-weight: bold;">Join the WhatsApp Channel</a>
      </p>

      <p>Important information and updates on the programme, including the Computer-Based Test (CBT) scheduled for <strong>Thursday, 17th December 2026</strong>, will be shared through this Channel.</p>

      <p>Kindly join immediately and share this notice with other Cohort 5 applicants to ensure that no one misses any vital information.</p>

      <p>Thank you.</p>

      <p>Yours faithfully,<br><strong>SkillUp Imo Management</strong></p>
    </div>
  </body>
</html>`;
}

export function buildSkillUpCohort5WhatsAppNoticeText({
	firstName,
}: {
	firstName: string;
}) {
	const name = firstName || "Applicant";

	return `Dear ${name},

IMPORTANT NOTICE TO ALL SKILLUP IMO COHORT 5 APPLICANTS

All SkillUp Imo Cohort 5 applicants are officially requested to join the WhatsApp Channel below:

${SKILLUP_COHORT5_WHATSAPP_CHANNEL_URL}

Important information and updates on the programme, including the Computer-Based Test (CBT) scheduled for Thursday, 17th December 2026, will be shared through this Channel.

Kindly join immediately and share this notice with other Cohort 5 applicants to ensure that no one misses any vital information.

Thank you.

Yours faithfully,
SkillUp Imo Management`;
}
