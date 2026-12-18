import { createRequestMetrics, type RequestStats } from "./requestMetrics";

// Lightweight, best-effort request counters for the pre-admission exam gate, read by /monitor.
const CODES = [
	"details",
	"entered",
	"not_registered",
	"not_verified",
	"unknown_course",
	"not_open",
	"invalid",
	"unavailable",
] as const;

const metrics = createRequestMetrics("gate-metrics:v1", CODES);

export function recordGateOutcome(code: string, ok: boolean) {
	// Not awaited by callers on purpose: metrics must never add latency to the gate's response.
	metrics.record(code as (typeof CODES)[number], ok);
}

export type GateStats = RequestStats<(typeof CODES)[number]>;

export async function getGateStats(): Promise<GateStats> {
	return metrics.getStats();
}
