import { NextResponse } from "next/server";
import { checkApiGetRateLimit } from "@/lib/apiGetRateLimit";
import {
	ADMIN_SESSION_COOKIE,
	adminSessionValue,
	isAdminAuthenticated,
} from "@/lib/adminSession";

export async function GET(request: Request) {
	const rateLimitResponse = await checkApiGetRateLimit(request);
	if (rateLimitResponse) return rateLimitResponse;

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

	if (email !== "admin@mail.com" || password !== "12345") {
		return NextResponse.json(
			{ ok: false, message: "Invalid email or password." },
			{ status: 401 },
		);
	}

	const response = NextResponse.json({ ok: true });
	response.cookies.set(ADMIN_SESSION_COOKIE, adminSessionValue(), {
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
