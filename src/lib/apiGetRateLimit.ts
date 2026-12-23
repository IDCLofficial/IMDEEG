import { NextResponse } from "next/server";
import {
	hashRateLimitKey,
	incrementSharedCounterWithTtl,
	isSharedRedisConfigured,
} from "./sharedRedis";

// Shared networks (exam halls, venues) put many candidates behind one IP, so the
// per-IP ceilings are deliberately generous; the per-NIN limit still blunts probing.
const GENERAL_LIMIT = 10_000;
const GENERAL_WINDOW_MS = 5 * 60_000;
const NIN_IP_LIMIT = 1000;
const NIN_IP_WINDOW_MS = 5 * 60_000;
const NIN_LIMIT = 100;
const NIN_WINDOW_MS = 15 * 60_000;
const MAX_LOCAL_COUNTERS = 10_000;

type Counter = { count: number; resetAt: number };
type CounterResult = { count: number; remainingMs: number };

const localCounters = new Map<string, Counter>();
let nextLocalCleanup = 0;

function areApiGetRateLimitsEnabled() {
	const value = process.env.API_GET_RATE_LIMIT_ENABLED?.trim().toLowerCase();
	if (!value) return true;
	if (value === "true") return true;
	if (value === "false") return false;
	throw new Error("API_GET_RATE_LIMIT_ENABLED must be either true or false.");
}

function rateLimitConfigurationError(error: unknown) {
	console.error("API GET rate-limit configuration is invalid:", error);
	return NextResponse.json(
		{ ok: false, code: "rate_limit_unavailable", message: "Requests are temporarily unavailable. Please try again shortly." },
		{ status: 503, headers: { "Cache-Control": "no-store" } },
	);
}

function clientIp(request: Request) {
	return (
		request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
		request.headers.get("x-real-ip")?.trim() ||
		"unknown"
	);
}

function incrementLocalCounter(key: string, windowMs: number): CounterResult {
	const now = Date.now();
	if (now >= nextLocalCleanup) {
		for (const [existingKey, counter] of localCounters) {
			if (counter.resetAt <= now) localCounters.delete(existingKey);
		}
		nextLocalCleanup = now + 60_000;
	}

	let counter = localCounters.get(key);
	if (!counter || counter.resetAt <= now) {
		if (!localCounters.has(key) && localCounters.size >= MAX_LOCAL_COUNTERS) {
			const oldestKey = localCounters.keys().next().value;
			if (oldestKey) localCounters.delete(oldestKey);
		}
		counter = { count: 0, resetAt: now + windowMs };
		localCounters.set(key, counter);
	}
	counter.count += 1;
	return { count: counter.count, remainingMs: Math.max(0, counter.resetAt - now) };
}

async function incrementCounter(namespace: string, identifier: string, windowMs: number) {
	const key = hashRateLimitKey(namespace, identifier);
	if (!isSharedRedisConfigured()) return incrementLocalCounter(key, windowMs);
	const result = await incrementSharedCounterWithTtl(key, windowMs);
	return { count: result.count, remainingMs: result.remainingMs };
}

function blockedResponse(limit: number, remainingMs: number, message: string) {
	return NextResponse.json(
		{ ok: false, code: "rate_limited", message },
		{
			status: 429,
			headers: {
				"Cache-Control": "no-store",
				"Retry-After": String(Math.max(1, Math.ceil(remainingMs / 1_000))),
				"X-RateLimit-Limit": String(limit),
			},
		},
	);
}

async function enforceLimit(
	namespace: string,
	identifier: string,
	limit: number,
	windowMs: number,
	message: string,
) {
	try {
		const counter = await incrementCounter(namespace, identifier, windowMs);
		if (counter.count <= limit) return null;
		return blockedResponse(limit, counter.remainingMs, message);
	} catch (error) {
		console.error(`API GET rate limit check failed (${namespace}):`, error);
		return NextResponse.json(
			{ ok: false, code: "rate_limit_unavailable", message: "Requests are temporarily unavailable. Please try again shortly." },
			{ status: 503, headers: { "Cache-Control": "no-store" } },
		);
	}
}

export function checkApiGetRateLimit(request: Request) {
	try {
		if (!areApiGetRateLimitsEnabled()) return null;
	} catch (error) {
		return rateLimitConfigurationError(error);
	}

	return enforceLimit(
		"api-get-ip:v1",
		clientIp(request),
		GENERAL_LIMIT,
		GENERAL_WINDOW_MS,
		"Too many requests. Please wait before trying again.",
	);
}

export async function checkNinGetRateLimit(request: Request, nin: string) {
	try {
		if (!areApiGetRateLimitsEnabled()) return null;
	} catch (error) {
		return rateLimitConfigurationError(error);
	}

	const ip = clientIp(request);
	const ipLimitResponse = await enforceLimit(
		"api-nin-ip:v1",
		ip,
		NIN_IP_LIMIT,
		NIN_IP_WINDOW_MS,
		"Too many NIN lookups from this network. Please try again later.",
	);
	if (ipLimitResponse) return ipLimitResponse;

	return enforceLimit(
		"api-nin-value:v1",
		nin,
		NIN_LIMIT,
		NIN_WINDOW_MS,
		"Too many lookups for this NIN. Please try again later.",
	);
}
