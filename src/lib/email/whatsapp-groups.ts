import { WHATSAPP_CHANNEL_URL } from "@/lib/links";

export function buildWhatsAppGroupsHtml() {
	return `<h3>3. Join Our Official WhatsApp Channel</h3>
      <p>Get official announcements and updates by joining our WhatsApp channel.</p>
      <p><a href="${WHATSAPP_CHANNEL_URL}" style="display: inline-block; background: #128c7e; color: #ffffff; padding: 12px 20px; text-decoration: none; border-radius: 5px; font-weight: 600;">
      Join our Official WhatsApp Channel</a></p>`;
}

export function buildWhatsAppGroupsText() {
	return `3. Join Our Official WhatsApp Channel
Get official announcements and updates by joining our WhatsApp channel.
${WHATSAPP_CHANNEL_URL}`;
}
