import { NextResponse } from "next/server";
import { CsvError } from "./csv";
import { RegistrationStoreError, registrationStoreErrorToResponse } from "./registrationStore";

type RegistrationListCacheEntry = { at: number; body: unknown };

const globalForCsvApi = globalThis as typeof globalThis & {
	registrationListCache?: Map<string, RegistrationListCacheEntry>;
};

const registrationListCache =
	globalForCsvApi.registrationListCache ?? new Map<string, RegistrationListCacheEntry>();
globalForCsvApi.registrationListCache = registrationListCache;

const REGISTRATION_LIST_CACHE_TTL_MS = Number(process.env.REGISTRATIONS_CSV_CACHE_TTL_MS ?? "15000");
const REGISTRATION_LIST_CACHE_MAX = 500;

export function getCachedRegistrationList(search: string) {
	const cached = registrationListCache.get(search);
	if (!cached) return null;
	if (Date.now() - cached.at >= REGISTRATION_LIST_CACHE_TTL_MS) {
		registrationListCache.delete(search);
		return null;
	}
	return cached.body;
}

export function setCachedRegistrationList(search: string, body: unknown) {
	if (registrationListCache.size >= REGISTRATION_LIST_CACHE_MAX) {
		const oldest = registrationListCache.keys().next().value;
		if (oldest) registrationListCache.delete(oldest);
	}
	registrationListCache.set(search, { at: Date.now(), body });
}

export function clearRegistrationListCache() {
	registrationListCache.clear();
}

export function asErrorResponse(error: unknown) {
	const mapped = registrationStoreErrorToResponse(error);
	if (mapped) return NextResponse.json(mapped.body, { status: mapped.status });

	if (error instanceof CsvError || error instanceof RegistrationStoreError) {
		const status = (error as CsvError).status ?? 400;
		return NextResponse.json(
			{ ok: false, message: error.message },
			{ status },
		);
	}

	// R2 misconfiguration / missing envs (e.g. REGISTRATIONS_CSV_BUCKET not set)
	if (error instanceof Error && /Missing environment variable/i.test(error.message)) {
		return NextResponse.json(
			{ ok: false, message: "CSV storage is not configured on the server." },
			{ status: 503 },
		);
	}

	// Defensive mapping for Postgres errors that bubble up unexpectedly.
	const pg = error as { code?: string; message?: string };
	if (pg?.code === "22P02") {
		return NextResponse.json({ ok: false, message: "Invalid value for field (bad UUID or format)." }, { status: 422 });
	}
	if (pg?.code === "22007" || pg?.code === "22008") {
		return NextResponse.json({ ok: false, message: "Invalid date/time value." }, { status: 422 });
	}
	if (pg?.code === "23505") {
		return NextResponse.json({ ok: false, message: "This row conflicts with an existing record." }, { status: 409 });
	}

	console.error("CSV API error:", error);
	return NextResponse.json(
		{ ok: false, message: "Internal server error." },
		{ status: 500 },
	);
}

export function parsePagination(searchParams: URLSearchParams) {
	const limit = Math.min(Number(searchParams.get("limit") ?? "50") || 50, 500);
	const offset = Math.max(Number(searchParams.get("offset") ?? "0") || 0, 0);
	return { limit, offset };
}
