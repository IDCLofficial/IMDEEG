import { createRequestMetrics, type RequestStats } from "./requestMetrics";

// Counters for GET /api/registrations/csv?nin=... — the lookup the exam portal itself calls to
// check a candidate at entry, separate from our own /api/pre-admission-exam/verify gate.
const CODES = ["found", "not_found", "rate_limited", "error"] as const;

const metrics = createRequestMetrics("csv-nin-metrics:v1", CODES);

export function recordCsvNinOutcome(code: (typeof CODES)[number], ok: boolean) {
	metrics.record(code, ok);
}

export type CsvNinStats = RequestStats<(typeof CODES)[number]>;

export async function getCsvNinStats(): Promise<CsvNinStats> {
	return metrics.getStats();
}
