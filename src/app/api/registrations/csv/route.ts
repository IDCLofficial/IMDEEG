import { NextResponse } from "next/server";
import { withCsvMutation } from "@/lib/csv";
import { csvErrorResponse } from "@/lib/csvApi";
import {
	REGISTRATION_CSV_HEADERS,
	REGISTRATIONS_CSV_PATH,
	findRegistrationIndex,
	normalizeRegistrationRow,
	readRegistrationsCsv,
	writeRegistrationsCsv,
} from "@/lib/registrationsCsv";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SEARCH_FIELDS = [
	"full_name",
	"email",
	"phone_number",
	"nin",
	"imssbn",
] as const;

const MAX_LIMIT = 500;

function parsePositiveInt(value: string | null, fallback: number) {
	const parsed = Number.parseInt(value ?? "", 10);
	if (!Number.isFinite(parsed) || parsed < 1) return fallback;
	return parsed;
}

export async function GET(req: Request) {
	try {
		const { searchParams } = new URL(req.url);
		const { headers, rows } = await readRegistrationsCsv();

		const page = parsePositiveInt(searchParams.get("page"), 1);
		const limit = Math.min(
			parsePositiveInt(searchParams.get("limit"), 50),
			MAX_LIMIT,
		);
		const q = searchParams.get("q")?.trim().toLowerCase() ?? "";

		const filters: Array<[string, string]> = [];
		for (const header of REGISTRATION_CSV_HEADERS) {
			const value = searchParams.get(header);
			if (value !== null && value !== "") {
				filters.push([header, value.toLowerCase()]);
			}
		}

		let filtered = rows;
		if (q) {
			filtered = filtered.filter((row) =>
				SEARCH_FIELDS.some((field) => row[field].toLowerCase().includes(q)),
			);
		}

		if (filters.length > 0) {
			filtered = filtered.filter((row) =>
				filters.every(([key, value]) =>
					(row[key as keyof typeof row] ?? "").toLowerCase() === value,
				),
			);
		}

		const sortParam = searchParams.get("sort") ?? "";
		const sortKey = (REGISTRATION_CSV_HEADERS as readonly string[]).includes(
			sortParam,
		)
			? (sortParam as keyof (typeof rows)[number])
			: null;
		if (sortKey) {
			const direction = searchParams.get("order")?.toLowerCase() === "desc" ? -1 : 1;
			filtered = [...filtered].sort((a, b) =>
				a[sortKey].localeCompare(b[sortKey], undefined, {
					numeric: true,
					sensitivity: "base",
				}) * direction,
			);
		}

		const total = filtered.length;
		const pages = Math.max(1, Math.ceil(total / limit));
		const start = (page - 1) * limit;
		const data = filtered.slice(start, start + limit);

		return NextResponse.json({
			ok: true,
			total,
			page,
			limit,
			pages,
			headers,
			rows: data,
		});
	} catch (error) {
		return csvErrorResponse(error);
	}
}

export async function POST(req: Request) {
	try {
		let body: unknown;
		try {
			body = await req.json();
		} catch {
			return NextResponse.json(
				{ ok: false, message: "Invalid JSON body." },
				{ status: 400 },
			);
		}

		if (!body || typeof body !== "object" || Array.isArray(body)) {
			return NextResponse.json(
				{ ok: false, message: "Body must be a row object." },
				{ status: 400 },
			);
		}

		const result = await withCsvMutation(REGISTRATIONS_CSV_PATH, async () => {
			const { rows } = await readRegistrationsCsv();
			const row = normalizeRegistrationRow(body as Record<string, unknown>, {
				forCreate: true,
			});

			if (findRegistrationIndex(rows, row.id) !== -1) {
				return { conflict: true as const, id: row.id };
			}

			rows.push(row);
			await writeRegistrationsCsv(rows);
			return { conflict: false as const, row };
		});

		if (result.conflict) {
			return NextResponse.json(
				{ ok: false, message: `A row with id "${result.id}" already exists.` },
				{ status: 409 },
			);
		}

		return NextResponse.json({ ok: true, row: result.row }, { status: 201 });
	} catch (error) {
		return csvErrorResponse(error);
	}
}
