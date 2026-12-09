import { NextResponse } from "next/server";

export const ADMIN_SESSION_COOKIE = "admin_session";
const ADMIN_SESSION_VALUE = "admin-ok";

export function isAdminAuthenticated(request: Request) {
	const cookieHeader = request.headers.get("cookie") ?? "";
	const cookie = cookieHeader
		.split(";")
		.map((part) => part.trim())
		.find((part) => part.startsWith(`${ADMIN_SESSION_COOKIE}=`));
	const token = cookie?.slice(ADMIN_SESSION_COOKIE.length + 1);
	return token === ADMIN_SESSION_VALUE;
}

export function requireAdmin(request: Request) {
	if (isAdminAuthenticated(request)) return null;
	return NextResponse.json(
		{ ok: false, message: "Admin authentication required." },
		{ status: 401 },
	);
}

export function adminSessionValue() {
	return ADMIN_SESSION_VALUE;
}
