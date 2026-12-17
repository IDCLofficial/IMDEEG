import { getDb } from "@/lib/db";
import { EXAM_NIN_ACTIVE_KEY, examNinKey } from "@/lib/redisRegistrationSync";
import { isCsvSource, listRegistrations } from "@/lib/registrationStore";
import { getSharedRedisValue, isSharedRedisConfigured } from "@/lib/sharedRedis";

/**
 * Fast NIN lookup for the exam gate, built for bursts of tens of thousands of candidates.
 *  - A Redis mirror of the registrations table (kept fresh by the cron sync job) is tried
 *    first, so a burst of distinct NINs barely touches Postgres at all. A Redis miss falls
 *    through to the database rather than being treated as "not registered" — the mirror
 *    only ever short-circuits on a hit, never on an absence.
 *  - One narrow indexed query per NIN. `nin` is CHAR(11), so the parameter is cast to char(11)
 *    (casting the column would defeat its unique index and force a full table scan).
 *  - Short result cache, and identical concurrent lookups share one query.
 */

export type ExamCandidateRow = {
	id: string;
	full_name: string;
	status: string;
	selected_course: string;
	course_stream: string;
};

// Verified candidates are cached longer, so Enter Exam is served from memory even when the
// database is busy. Anyone not (yet) verified is re-checked quickly so new verifications show up.
const CACHE_TTL_MS = 20_000;
const VERIFIED_TTL_MS = 10 * 60_000;
const ttlFor = (rows: ExamCandidateRow[]) =>
	rows.some((r) => r.status.trim().toLowerCase() === "verified") ? VERIFIED_TTL_MS : CACHE_TTL_MS;
const CACHE_MAX = 30_000;

const cache = new Map<string, { at: number; ttl: number; rows: ExamCandidateRow[] }>();
const inflight = new Map<string, Promise<ExamCandidateRow[]>>();

function remember(nin: string, rows: ExamCandidateRow[]) {
	if (cache.size >= CACHE_MAX) {
		const now = Date.now();
		for (const [k, v] of cache) if (now - v.at > v.ttl) cache.delete(k);
		if (cache.size >= CACHE_MAX) cache.clear();
	}
	cache.set(nin, { at: Date.now(), ttl: ttlFor(rows), rows });
}

async function queryRedisMirror(nin: string): Promise<ExamCandidateRow[] | null> {
	if (!isSharedRedisConfigured()) return null;
	try {
		const snapshotId = await getSharedRedisValue(EXAM_NIN_ACTIVE_KEY);
		if (typeof snapshotId !== "string" || !snapshotId) return null;
		const raw = await getSharedRedisValue(examNinKey(snapshotId, nin));
		if (typeof raw !== "string") return null;
		const parsed = JSON.parse(raw) as Record<string, unknown>;
		return [{
			id: String(parsed.id ?? ""),
			full_name: String(parsed.full_name ?? ""),
			status: String(parsed.status ?? ""),
			selected_course: String(parsed.selected_course ?? ""),
			course_stream: String(parsed.course_stream ?? ""),
		}];
	} catch (error) {
		console.error("Exam-NIN Redis mirror lookup failed; falling back to the database:", error);
		return null;
	}
}

async function query(nin: string): Promise<ExamCandidateRow[]> {
	if (!isCsvSource()) {
		const mirrored = await queryRedisMirror(nin);
		if (mirrored) return mirrored;
	}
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

	const p = query(nin)
		.then((rows) => {
			remember(nin, rows);
			return rows;
		})
		.finally(() => {
			inflight.delete(nin);
		});
	inflight.set(nin, p);
	return p;
}
