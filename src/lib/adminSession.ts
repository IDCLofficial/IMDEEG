import { NextResponse } from "next/server";
import { verifyToken } from "../../lib/passwordHandler";

export const ADMIN_SESSION_COOKIE = "admin_session";

export function isAdminAuthenticated(request: Request) {
	const cookieHeader = request.headers.get("cookie") ?? "";
	const cookie = cookieHeader
		.split(";")
		.map((part) => part.trim())
		.find((part) => part.startsWith(`${ADMIN_SESSION_COOKIE}=`));
	const token = cookie?.slice(ADMIN_SESSION_COOKIE.length + 1);
	if (!token || !process.env.ADMIN_EMAIL) return false;

	try {
		const payload = verifyToken(token);
		return (
			typeof payload === "object" &&
			typeof payload.user === "object" &&
			payload.user !== null &&
			"email" in payload.user &&
			payload.user.email === process.env.ADMIN_EMAIL
		);
	} catch {
		return false;
	}
}

export function requireAdmin(request: Request) {
	if (isAdminAuthenticated(request)) return null;
	return NextResponse.json(
		{ ok: false, message: "Admin authentication required." },
		{ status: 401 },
	);
}
