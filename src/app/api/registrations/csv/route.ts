import { NextResponse } from "next/server";
import {
	createRegistration,
	isCsvSource,
	listRegistrations,
	REGISTRATION_CSV_HEADERS,
} from "@/lib/registrationStore";
import { asErrorResponse, parsePagination } from "@/lib/csvApi";
import { requireAdmin } from "@/lib/adminSession";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function getFilters(searchParams: URLSearchParams): Record<string, string> {
	const reserved = new Set(["limit", "offset", "sort", "q"]);
	const filters: Record<string, string> = {};
	for (const [key, value] of searchParams.entries()) {
		if (reserved.has(key)) continue;
		if (REGISTRATION_CSV_HEADERS.includes(key as (typeof REGISTRATION_CSV_HEADERS)[number])) {
			filters[key] = value;
		}
	}
	return filters;
}

export async function GET(req: Request) {
	const unauthorized = requireAdmin(req);
	if (unauthorized) return unauthorized;
	try {
		const { searchParams } = new URL(req.url);
		const { limit, offset } = parsePagination(searchParams);
		const sort = searchParams.get("sort") || "created_at";
		const filters = getFilters(searchParams);
		const search = searchParams.get("q")?.trim() || "";
		const { total, data } = await listRegistrations({ limit, offset, sort, filters, search });
		return NextResponse.json({ ok: true, source: isCsvSource() ? "csv" : "db", total, limit, offset, data });
	} catch (error) {
		return asErrorResponse(error);
	}
}

export async function POST(req: Request) {
	const unauthorized = requireAdmin(req);
	if (unauthorized) return unauthorized;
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
		return NextResponse.json({ ok: true, data }, { status: 201 });
	} catch (error) {
		return asErrorResponse(error);
	}
}
