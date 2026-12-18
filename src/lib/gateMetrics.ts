import { isSharedRedisConfigured, runSharedRedisPipeline, type SharedRedisCommand } from "./sharedRedis";

// Lightweight, best-effort request counters for the pre-admission exam gate, read by
// /monitor. A failure here must never affect the gate's own response — every call is
// fire-and-forget and swallows its own errors.
const PREFIX = "gate-metrics:v1";
const MINUTE_BUCKET_MS = 60_000;
const MINUTE_TTL_MS = 2 * 60 * 60_000; // per-minute buckets self-expire after 2 hours
const MINUTES_IN_SERIES = 60; // last hour, for the chart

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

function currentMinuteBucket() {
	return Math.floor(Date.now() / MINUTE_BUCKET_MS);
}

export function recordGateOutcome(code: string, ok: boolean) {
	if (!isSharedRedisConfigured()) return;
	const minute = currentMinuteBucket();
	const commands: SharedRedisCommand[] = [
		["INCR", `${PREFIX}:total`],
		["INCR", `${PREFIX}:code:${code}`],
		["INCR", `${PREFIX}:minute:${minute}:total`],
		["PEXPIRE", `${PREFIX}:minute:${minute}:total`, MINUTE_TTL_MS],
	];
	if (ok) {
		commands.push(["INCR", `${PREFIX}:ok`]);
		commands.push(["INCR", `${PREFIX}:minute:${minute}:ok`]);
		commands.push(["PEXPIRE", `${PREFIX}:minute:${minute}:ok`, MINUTE_TTL_MS]);
	}
	// Not awaited by callers on purpose: metrics must never add latency to the gate's response.
	runSharedRedisPipeline(commands).catch((error) => {
		console.error("Could not record gate metric:", error);
	});
}

export type GateStats = {
	total: number;
	// Named okCount, not ok: the gate-stats API spreads this object alongside its own
	// `ok: true` success flag, and a plain `ok` field here would silently overwrite it.
	okCount: number;
	byCode: Record<(typeof CODES)[number], number>;
	series: Array<{ minute: number; total: number; ok: number }>;
};

export async function getGateStats(): Promise<GateStats> {
	if (!isSharedRedisConfigured()) {
		return {
			total: 0,
			okCount: 0,
			byCode: Object.fromEntries(CODES.map((c) => [c, 0])) as GateStats["byCode"],
			series: [],
		};
	}

	const now = currentMinuteBucket();
	const minutes: number[] = [];
	for (let i = MINUTES_IN_SERIES - 1; i >= 0; i--) minutes.push(now - i);

	const commands: SharedRedisCommand[] = [
		["GET", `${PREFIX}:total`],
		["GET", `${PREFIX}:ok`],
		...CODES.map((c) => ["GET", `${PREFIX}:code:${c}`] as SharedRedisCommand),
		...minutes.flatMap(
			(m) =>
				[
					["GET", `${PREFIX}:minute:${m}:total`],
					["GET", `${PREFIX}:minute:${m}:ok`],
				] as SharedRedisCommand[],
		),
	];

	const results = await runSharedRedisPipeline(commands);
	let i = 0;
	const total = Number(results[i++] ?? 0) || 0;
	const okCount = Number(results[i++] ?? 0) || 0;
	const byCode = Object.fromEntries(CODES.map((c) => [c, Number(results[i++] ?? 0) || 0])) as GateStats["byCode"];
	const series = minutes.map((minute) => {
		const minuteTotal = Number(results[i++] ?? 0) || 0;
		const minuteOk = Number(results[i++] ?? 0) || 0;
		return { minute, total: minuteTotal, ok: minuteOk };
	});

	return { total, okCount, byCode, series };
}
