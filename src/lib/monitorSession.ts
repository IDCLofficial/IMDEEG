import { NextResponse } from "next/server";

export const MONITOR_SESSION_COOKIE = "monitor_session";
const MONITOR_SESSION_VALUE = "monitor-ok";

export function isMonitorAuthenticated(request: Request) {
	const cookieHeader = request.headers.get("cookie") ?? "";
	const cookie = cookieHeader
		.split(";")
		.map((part) => part.trim())
		.find((part) => part.startsWith(`${MONITOR_SESSION_COOKIE}=`));
	const token = cookie?.slice(MONITOR_SESSION_COOKIE.length + 1);
	return token === MONITOR_SESSION_VALUE;
}

export function requireMonitor(request: Request) {
	if (isMonitorAuthenticated(request)) return null;
	return NextResponse.json({ ok: false, message: "Authentication required." }, { status: 401 });
}

export function monitorSessionValue() {
	return MONITOR_SESSION_VALUE;
}
