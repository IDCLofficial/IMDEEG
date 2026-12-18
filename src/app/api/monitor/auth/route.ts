import { NextResponse } from "next/server";
import { isMonitorAuthenticated, MONITOR_SESSION_COOKIE, monitorSessionValue } from "@/lib/monitorSession";
import { verifyPassword } from "@/lib/passwordHash";

export async function GET(request: Request) {
	return NextResponse.json({ ok: true, authenticated: isMonitorAuthenticated(request) });
}

export async function POST(request: Request) {
	let body: unknown;
	try {
		body = await request.json();
	} catch {
		return NextResponse.json({ ok: false, message: "Invalid request." }, { status: 400 });
	}

	const password =
		body && typeof body === "object" && "password" in (body as Record<string, unknown>)
			? String((body as Record<string, unknown>).password ?? "")
			: "";

	const storedHash = process.env.MONITOR_PASSWORD_HASH;
	if (!storedHash || !verifyPassword(password, storedHash)) {
		return NextResponse.json({ ok: false, message: "Invalid password." }, { status: 401 });
	}

	const response = NextResponse.json({ ok: true });
	response.cookies.set(MONITOR_SESSION_COOKIE, monitorSessionValue(), {
		httpOnly: true,
		secure: process.env.NODE_ENV === "production",
		sameSite: "lax",
		path: "/",
		maxAge: 60 * 60 * 24,
	});
	return response;
}

export async function DELETE() {
	const response = NextResponse.json({ ok: true });
	response.cookies.set(MONITOR_SESSION_COOKIE, "", {
		httpOnly: true,
		secure: process.env.NODE_ENV === "production",
		sameSite: "lax",
		path: "/",
		maxAge: 0,
	});
	return response;
}
