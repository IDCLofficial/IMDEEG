import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { syncRegistrationsToRedis } from "@/lib/redisRegistrationSync";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function json(body: Record<string, unknown>, status = 200) {
	return NextResponse.json(body, {
		status,
		headers: { "Cache-Control": "no-store" },
	});
}

function isAuthorized(request: Request, secret: string) {
	const provided = Buffer.from(request.headers.get("authorization") ?? "");
	const expected = Buffer.from(`Bearer ${secret}`);
	return provided.length === expected.length && timingSafeEqual(provided, expected);
}

export async function GET(request: Request) {
	const secret = process.env.CRON_SECRET;
	if (!secret) {
		console.error("CRON_SECRET is not configured for the Redis registration sync.");
		return json({ ok: false, message: "Redis sync is not configured." }, 503);
	}
	if (!isAuthorized(request, secret)) {
		return json({ ok: false, message: "Unauthorized." }, 401);
	}

	try {
		const result = await syncRegistrationsToRedis();
		return json({ ok: true, ...result });
	} catch (error) {
		console.error("Redis registration snapshot failed:", error);
		return json({ ok: false, message: "Redis registration sync failed." }, 500);
	}
}
