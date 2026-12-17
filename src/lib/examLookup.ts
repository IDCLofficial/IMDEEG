import { getDb } from "@/lib/db";
import { isCsvSource, listRegistrations } from "@/lib/registrationStore";

/**
 * Fast NIN lookup for the exam gate, built for bursts of tens of thousands of candidates.
 *  - One narrow indexed query per NIN. `nin` is CHAR(11), so the parameter is cast to char(11)
 *    (casting the column would defeat its unique index and force a full table scan).
 *  - Short result cache, and identical concurrent lookups share one query.
 *  - A cap on queries in flight: past it, callers get ExamLookupBusyError and the client retries,
 *    so a spike queues cheaply instead of exhausting the database.
 */

export type ExamCandidateRow = {
	id: string;
	full_name: string;
	status: string;
	selected_course: string;
	course_stream: string;
};

export class ExamLookupBusyError extends Error {}

// Verified candidates are cached longer, so Enter Exam is served from memory even when the
// database is busy. Anyone not (yet) verified is re-checked quickly so new verifications show up.
const CACHE_TTL_MS = 20_000;
const VERIFIED_TTL_MS = 10 * 60_000;
const ttlFor = (rows: ExamCandidateRow[]) =>
	rows.some((r) => r.status.trim().toLowerCase() === "verified") ? VERIFIED_TTL_MS : CACHE_TTL_MS;
const CACHE_MAX = 30_000;
const MAX_QUERIES_IN_FLIGHT = Number(process.env.EXAM_LOOKUP_MAX_INFLIGHT) || 300;

const cache = new Map<string, { at: number; ttl: number; rows: ExamCandidateRow[] }>();
const inflight = new Map<string, Promise<ExamCandidateRow[]>>();
let active = 0;

function remember(nin: string, rows: ExamCandidateRow[]) {
	if (cache.size >= CACHE_MAX) {
		const now = Date.now();
		for (const [k, v] of cache) if (now - v.at > v.ttl) cache.delete(k);
		if (cache.size >= CACHE_MAX) cache.clear();
	}
	cache.set(nin, { at: Date.now(), ttl: ttlFor(rows), rows });
}

async function query(nin: string): Promise<ExamCandidateRow[]> {
	if (isCsvSource()) {
		const { data } = await listRegistrations({ limit: 50, offset: 0, sort: "created_at", filters: { nin } });
		return data.map((r: Record<string, unknown>) => ({
			id: String(r.id ?? ""),
			full_name: String(r.full_name ?? ""),
			status: String(r.status ?? ""),
			selected_course: String(r.selected_course ?? ""),
			course_stream: String(r.course_stream ?? ""),
		}));
	}
	const result = await getDb().query(
		`SELECT id::text AS id, full_name, status, selected_course, course_stream::text AS course_stream
		   FROM registrations WHERE nin = $1::char(11) LIMIT 10`,
		[nin],
	);
	return result.rows.map((r) => ({
		id: String(r.id ?? ""),
		full_name: String(r.full_name ?? ""),
		status: String(r.status ?? ""),
		selected_course: String(r.selected_course ?? ""),
		course_stream: String(r.course_stream ?? ""),
	}));
}

export async function findExamCandidates(nin: string): Promise<ExamCandidateRow[]> {
	const hit = cache.get(nin);
	if (hit && Date.now() - hit.at < hit.ttl) return hit.rows;

	const pending = inflight.get(nin);
	if (pending) return pending;

	if (active >= MAX_QUERIES_IN_FLIGHT) throw new ExamLookupBusyError("busy");

	active++;
	const p = query(nin)
		.then((rows) => {
			remember(nin, rows);
			return rows;
		})
		.finally(() => {
			active--;
			inflight.delete(nin);
		});
	inflight.set(nin, p);
	return p;
}
