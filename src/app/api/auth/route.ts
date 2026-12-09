import { NextResponse } from "next/server";
import { comparePassword, generateToken } from "../../../../lib/passwordHandler";
import { ADMIN_SESSION_COOKIE, isAdminAuthenticated } from "@/lib/adminSession";

export async function GET(request: Request) {
	return NextResponse.json({ ok: true, authenticated: isAdminAuthenticated(request) });
}

export async function POST(request: Request) {
	let body: unknown;
	try {
		body = await request.json();
	} catch {
		return NextResponse.json({ ok: false, message: "Invalid request." }, { status: 400 });
	}

	if (!body || typeof body !== "object" || Array.isArray(body)) {
		return NextResponse.json({ ok: false, message: "Invalid request." }, { status: 400 });
	}

	const credentials = body as Record<string, unknown>;
	const email = typeof credentials.email === "string" ? credentials.email.trim() : "";
	const password = typeof credentials.password === "string" ? credentials.password : "";
	const adminEmail = process.env.ADMIN_EMAIL?.trim();
	const adminHash = process.env.ADMIN_HASH?.trim();
	const jwtSecret = process.env.JWT_SECRET;

	if (!adminEmail || !adminHash || !jwtSecret) {
		return NextResponse.json(
			{ ok: false, message: "Admin authentication is not configured on the server." },
			{ status: 503 },
		);
	}

	if (
		!email ||
		!password ||
		email.toLowerCase() !== adminEmail.toLowerCase() ||
		!comparePassword(password, adminHash)
	) {
		return NextResponse.json(
			{ ok: false, message: "Invalid email or password." },
			{ status: 401 },
		);
	}

	const response = NextResponse.json({ ok: true });
	response.cookies.set(ADMIN_SESSION_COOKIE, generateToken({ email: adminEmail }), {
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
	response.cookies.set(ADMIN_SESSION_COOKIE, "", {
		httpOnly: true,
		secure: process.env.NODE_ENV === "production",
		sameSite: "lax",
		path: "/",
		maxAge: 0,
	});
	return response;
}
