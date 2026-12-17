import { NextResponse } from "next/server";
import { checkApiGetRateLimit } from "@/lib/apiGetRateLimit";
import {
	createRegistration,
	isCsvSource,
	listRegistrations,
	REGISTRATION_CSV_HEADERS,
	UNASSIGNED_COURSE_FILTER,
} from "@/lib/registrationStore";
import {
	asErrorResponse,
	clearRegistrationListCache,
	getCachedRegistrationList,
	parsePagination,
	setCachedRegistrationList,
} from "@/lib/csvApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function getFilters(searchParams: URLSearchParams): Record<string, string> {
	const reserved = new Set(["limit", "offset", "sort", "q", "course_missing"]);
	const filters: Record<string, string> = {};
	for (const [key, value] of searchParams.entries()) {
		if (reserved.has(key)) continue;
		if (REGISTRATION_CSV_HEADERS.includes(key as (typeof REGISTRATION_CSV_HEADERS)[number])) {
			filters[key] = value;
		}
	}
	if (searchParams.get("course_missing") === "1") {
		filters.selected_course = UNASSIGNED_COURSE_FILTER;
	}
	return filters;
}

export async function GET(req: Request) {
	const rateLimitResponse = await checkApiGetRateLimit(req);
	if (rateLimitResponse) return rateLimitResponse;

	try {
		const url = new URL(req.url);
		const cached = getCachedRegistrationList(url.search);
		if (cached) {
			return NextResponse.json(cached, { headers: { "X-Registrations-Cache": "HIT" } });
		}
		const { searchParams } = url;
		const { limit, offset } = parsePagination(searchParams);
		const sort = searchParams.get("sort") || "created_at";
		const filters = getFilters(searchParams);
		const search = searchParams.get("q")?.trim() || "";
		const { total, data } = await listRegistrations({ limit, offset, sort, filters, search });
		const body = { ok: true, source: isCsvSource() ? "csv" : "db", total, limit, offset, data };
		setCachedRegistrationList(url.search, body);
		return NextResponse.json(body, { headers: { "X-Registrations-Cache": "MISS" } });
	} catch (error) {
		return asErrorResponse(error);
	}
}

export async function POST(req: Request) {
	let body: unknown;
	try {
		body = await req.json();
	} catch {
		return NextResponse.json({ ok: false, message: "Invalid JSON body." }, { status: 400 });
	}

	if (!body || typeof body !== "object" || Array.isArray(body)) {
		return NextResponse.json({ ok: false, message: "Body must be a JSON object." }, { status: 400 });
	}

	try {
		const data = await createRegistration(body as Record<string, unknown>);
		clearRegistrationListCache();
		return NextResponse.json({ ok: true, data }, { status: 201 });
	} catch (error) {
		return asErrorResponse(error);
	}
}
