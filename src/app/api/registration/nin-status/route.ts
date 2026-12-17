import { NextResponse } from "next/server";
import {
	checkApiGetRateLimit,
	checkNinGetRateLimit,
} from "@/lib/apiGetRateLimit";
import {
	lookupRegistrationByNin,
	registrationStoreErrorToResponse,
} from "@/lib/registrationStore";
import {
	getCachedRegistrationStatus,
	setCachedRegistrationStatus,
	type CachedRegistrationStatus,
} from "@/lib/sharedRedis";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NIN_RE = /^\d{11}$/;
const FRESH_CACHE_MS = 30_000;
const STALE_CACHE_MS = 5 * 60_000;

function json(body: Record<string, unknown>, init?: ResponseInit) {
	return NextResponse.json(body, {
		...init,
		headers: { ...init?.headers, "Cache-Control": "no-store" },
	});
}

function statusResult(nin: string, cached: CachedRegistrationStatus, stale = false) {
	return {
		ok: true,
		found: cached.found,
		nin,
		verified: cached.verified,
		status: cached.status,
		cached: true,
		...(stale ? { stale: true } : {}),
	};
}

export async function GET(req: Request) {
	const generalRateLimitResponse = await checkApiGetRateLimit(req);
	if (generalRateLimitResponse) return generalRateLimitResponse;

	const rawNin = new URL(req.url).searchParams.get("nin")?.trim() ?? "";
	const nin = rawNin.replace(/[\s-]/g, "");

	if (!NIN_RE.test(nin)) {
		return json(
			{ ok: false, message: "Provide a valid 11-digit NIN." },
			{ status: 400 },
		);
	}

	const ninRateLimitResponse = await checkNinGetRateLimit(req, nin);
	if (ninRateLimitResponse) return ninRateLimitResponse;

	let cached: CachedRegistrationStatus | null = null;
	try {
		cached = await getCachedRegistrationStatus(nin);
		const cacheAge = cached ? Date.now() - cached.cachedAt : Infinity;
		if (cached && cacheAge >= 0 && cacheAge <= FRESH_CACHE_MS) {
			return json(statusResult(nin, cached));
		}
	} catch (error) {
		console.error("Could not read registration status cache:", error);
	}

	try {
		const registration = await lookupRegistrationByNin(nin);
		const status = registration
			? String(registration.status ?? "").trim().toLowerCase() || null
			: null;
		const result = {
			found: Boolean(registration),
			verified: status === "verified",
			status,
		};
		try {
			await setCachedRegistrationStatus(nin, result, STALE_CACHE_MS);
		} catch (error) {
			console.error("Could not update registration status cache:", error);
		}
		if (!registration) {
			return json({
				ok: true,
				found: false,
				nin,
				verified: false,
				status: null,
			});
		}

		return json({
			ok: true,
			found: true,
			nin,
			verified: status === "verified",
			status: status || null,
			person: {
				fullName: registration.full_name,
				email: registration.email,
				phoneNumber: registration.phone_number,
				selectedCourse: registration.selected_course,
				courseStream: registration.course_stream || null,
				classGroup: registration.class_group || null,
				selectedCenter: registration.selected_center,
				createdAt: registration.created_at,
			},
		});
	} catch (err) {
		if (!cached) {
			try {
				cached = await getCachedRegistrationStatus(nin);
			} catch (cacheError) {
				console.error("Could not read registration status cache after lookup failure:", cacheError);
			}
		}
		const cacheAge = cached ? Date.now() - cached.cachedAt : Infinity;
		if (cached && cacheAge >= 0 && cacheAge <= STALE_CACHE_MS) {
			return json(statusResult(nin, cached, true));
		}
		const mapped = registrationStoreErrorToResponse(err);
		if (mapped && mapped.status < 500) return json(mapped.body, { status: mapped.status });
		console.error("Error checking NIN verification status:", err);
		return json(
			{ ok: false, code: "unavailable", message: "Verification status is temporarily unavailable. Please try again shortly." },
			{ status: 503 },
		);
	}
}
