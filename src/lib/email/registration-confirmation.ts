import { Resend } from "resend";
import { FACEBOOK_FORUM_URL } from "@/lib/links";
import { escapeHtml, getFirstName } from "@/lib/email/format";
import { buildWhatsAppGroupsHtml, buildWhatsAppGroupsText } from "./whatsapp-groups";

export const REGISTRATION_CONFIRMATION_SUBJECT =
	"Your SkillUp Imo registration is confirmed";

export function buildRegistrationConfirmationHtml({
	firstName,
	reference,
	editUrl,
	center,
}: {
	firstName: string;
	reference: string;
	editUrl: string;
	center?: string;
}) {
	const safeFirstName = escapeHtml(firstName || "there");
	const safeReference = escapeHtml(reference);
	const safeEditUrl = escapeHtml(editUrl);
	const whatsappGroups = buildWhatsAppGroupsHtml({ center });

	return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${REGISTRATION_CONFIRMATION_SUBJECT}</title>
  </head>
  <body style="margin: 0; padding: 24px 12px; background-color: #f6f7f9;">
    <div style="font-family: Arial, Helvetica, sans-serif; max-width: 600px; margin: 0 auto; color: #333333; line-height: 1.6; background: #ffffff; padding: 24px; border-radius: 8px;">
      <p>Dear ${safeFirstName},</p>

      <p>Your registration with SkillUp Imo has been confirmed.</p>

      <p style="padding: 14px 16px; background: #eff8f2; color: #087744; font-size: 18px; font-weight: 700; border-radius: 6px;">
        Reference: ${safeReference}
      </p>

      <p>Please complete these important steps to stay connected with our community.</p>

      <h3>1. Review or Edit Your Registration</h3>
      <p>If you need to correct your details, use the link below. Your selected course and learning centre cannot be changed.</p>
      <p><a href="${safeEditUrl}" style="display: inline-block; background: #2563eb; color: #ffffff; padding: 12px 20px; text-decoration: none; border-radius: 5px;">Edit Your Registration</a></p>

      <h3>2. Join Our Facebook Forum</h3>
      <p>Stay informed, connect with other members, participate in discussions, and receive important updates by joining our Facebook forum.</p>
      <p><a href="${FACEBOOK_FORUM_URL}" style="display: inline-block; background: #2563eb; color: #ffffff; padding: 12px 20px; text-decoration: none; border-radius: 5px;">Join the Facebook Forum</a></p>

      ${whatsappGroups}

      <p>Thank you for your time and continued participation.</p>

      <p>Best regards,<br><strong>The Team</strong></p>
    </div>
  </body>
</html>`;
}

export function buildRegistrationConfirmationText({
	firstName,
	reference,
	editUrl,
	center,
}: {
	firstName: string;
	reference: string;
	editUrl: string;
	center?: string;
}) {
	const name = firstName || "there";
	const whatsappGroups = buildWhatsAppGroupsText({ center });

	return `Dear ${name},

Your registration with SkillUp Imo has been confirmed.

Reference: ${reference}

Please complete these important steps to stay connected with our community.

1. Review or Edit Your Registration
If you need to correct your details, use the link below. Your selected course and learning centre cannot be changed.
${editUrl}

2. Join Our Facebook Forum
Stay informed, connect with other members, participate in discussions, and receive important updates by joining our Facebook forum.
${FACEBOOK_FORUM_URL}

${whatsappGroups}

Thank you for your time and continued participation.

Best regards,
The Team`;
}

export type ConfirmationSendResult =
	| { ok: true; id?: string }
	| { ok: false; skipped?: boolean; error: string };

export async function sendRegistrationConfirmation({
	id,
	fullName,
	email,
	reference,
	editUrl,
	center,
}: {
	id: string;
	fullName: string;
	email: string;
	reference: string;
	editUrl: string;
	center?: string;
}): Promise<ConfirmationSendResult> {
	const apiKey = process.env.RESEND_API_KEY?.trim();
	if (!apiKey) {
		return {
			ok: false,
			skipped: true,
			error: "RESEND_API_KEY is not set.",
		};
	}

	const from =
		process.env.EMAIL_FROM?.trim() ||
		"SkillUp Imo <no-reply@mdeeg.im.gov.ng>";
	const replyTo =
		process.env.EMAIL_REPLY_TO?.trim() || "contact@mdeeg.im.gov.ng";
	const firstName = getFirstName(fullName);

	const payload = {
		from,
		to: email,
		subject: REGISTRATION_CONFIRMATION_SUBJECT,
		html: buildRegistrationConfirmationHtml({ firstName, reference, editUrl, center }),
		text: buildRegistrationConfirmationText({ firstName, reference, editUrl, center }),
		replyTo,
		tags: [{ name: "campaign", value: "registration-confirmation" }],
	};

	const resend = new Resend(apiKey);

	// Single attempt with timeout — a slow or failing Resend call must not
	// block the registration response.
	try {
		const result = await resend.emails.send(payload, {
			idempotencyKey: `registration-confirmation-${id}`,
			signal: AbortSignal.timeout(10_000),
		});

		if (!result.error) {
			return { ok: true, id: result.data?.id };
		}

		return {
			ok: false,
			error: result.error.message || "Resend rejected the confirmation email.",
		};
	} catch (error) {
		// Timeout or other error — caller (register route) will roll back the registration.
		return {
			ok: false,
			error: error instanceof DOMException && error.name === "TimeoutError"
				? "Confirmation email timed out."
				: error instanceof Error
					? error.message
					: "Confirmation email failed.",
		};
	}
}