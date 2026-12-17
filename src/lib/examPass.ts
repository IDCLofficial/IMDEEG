import crypto from "node:crypto";

/**
 * Short-lived signed pass issued after a candidate passes every exam-room check.
 * The exam room must call verifyExamPass on every request; it is the enforcement point.
 */

export const EXAM_PASS_COOKIE = "exam_pass";

export type ExamPassPayload = {
	/** "ticket": issued with the exam details, exchanged for a pass (and the link) at the slot.
	 *  "pass": issued when the candidate enters; what the exam room verifies. */
	kind: "ticket" | "pass";
	/** registration id */
	rid: string;
	course: string;
	group?: "A" | "B";
	/** expiry, epoch seconds: the end of the candidate's slot */
	exp: number;
};

const secret = () => {
	const s = process.env.EXAM_PASS_SECRET;
	if (!s) throw new Error("EXAM_PASS_SECRET is not configured.");
	return s;
};

const b64 = (buf: Buffer) => buf.toString("base64url");
const sign = (data: string) => b64(crypto.createHmac("sha256", secret()).update(data).digest());

export function createExamPass(payload: ExamPassPayload) {
	const body = b64(Buffer.from(JSON.stringify(payload)));
	return `${body}.${sign(body)}`;
}

export function verifyExamPass(token: string | undefined | null): ExamPassPayload | null {
	if (!token) return null;
	const [body, sig] = token.split(".");
	if (!body || !sig) return null;
	const expected = Buffer.from(sign(body));
	const given = Buffer.from(sig);
	if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return null;
	try {
		const payload = JSON.parse(Buffer.from(body, "base64url").toString()) as ExamPassPayload;
		return payload.exp * 1000 > Date.now() ? payload : null;
	} catch {
		return null;
	}
}
