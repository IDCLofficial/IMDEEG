import { isSharedRedisConfigured, runSharedRedisPipeline, type SharedRedisCommand } from "./sharedRedis";

// Shared Redis-backed request counters for /monitor. A failure here must never affect the
// instrumented endpoint's own response: record() is fire-and-forget and swallows its own errors.
const MINUTE_BUCKET_MS = 60_000;
const MINUTE_TTL_MS = 2 * 60 * 60_000; // per-minute buckets self-expire after 2 hours
const MINUTES_IN_SERIES = 60; // last hour, for the chart

function currentMinuteBucket() {
	return Math.floor(Date.now() / MINUTE_BUCKET_MS);
}

export type RequestStats<Code extends string> = {
	total: number;
	// Named okCount, not ok: callers spread this alongside their own `ok: true` success flag,
	// and a plain `ok` field here would silently overwrite it.
	okCount: number;
	byCode: Record<Code, number>;
	series: Array<{ minute: number; total: number; ok: number }>;
};

export function createRequestMetrics<Code extends string>(prefix: string, codes: readonly Code[]) {
	function record(code: Code, ok: boolean) {
		if (!isSharedRedisConfigured()) return;
		const minute = currentMinuteBucket();
		const commands: SharedRedisCommand[] = [
			["INCR", `${prefix}:total`],
			["INCR", `${prefix}:code:${code}`],
			["INCR", `${prefix}:minute:${minute}:total`],
			["PEXPIRE", `${prefix}:minute:${minute}:total`, MINUTE_TTL_MS],
		];
		if (ok) {
			commands.push(["INCR", `${prefix}:ok`]);
			commands.push(["INCR", `${prefix}:minute:${minute}:ok`]);
			commands.push(["PEXPIRE", `${prefix}:minute:${minute}:ok`, MINUTE_TTL_MS]);
		}
		runSharedRedisPipeline(commands).catch((error) => {
			console.error(`Could not record ${prefix} metric:`, error);
		});
	}

	async function getStats(): Promise<RequestStats<Code>> {
		if (!isSharedRedisConfigured()) {
			return {
				total: 0,
				okCount: 0,
				byCode: Object.fromEntries(codes.map((c) => [c, 0])) as Record<Code, number>,
				series: [],
			};
		}

		const now = currentMinuteBucket();
		const minutes: number[] = [];
		for (let i = MINUTES_IN_SERIES - 1; i >= 0; i--) minutes.push(now - i);

		const commands: SharedRedisCommand[] = [
			["GET", `${prefix}:total`],
			["GET", `${prefix}:ok`],
			...codes.map((c) => ["GET", `${prefix}:code:${c}`] as SharedRedisCommand),
			...minutes.flatMap(
				(m) =>
					[
						["GET", `${prefix}:minute:${m}:total`],
						["GET", `${prefix}:minute:${m}:ok`],
					] as SharedRedisCommand[],
			),
		];

		const results = await runSharedRedisPipeline(commands);
		let i = 0;
		const total = Number(results[i++] ?? 0) || 0;
		const okCount = Number(results[i++] ?? 0) || 0;
		const byCode = Object.fromEntries(codes.map((c) => [c, Number(results[i++] ?? 0) || 0])) as Record<Code, number>;
		const series = minutes.map((minute) => {
			const minuteTotal = Number(results[i++] ?? 0) || 0;
			const minuteOk = Number(results[i++] ?? 0) || 0;
			return { minute, total: minuteTotal, ok: minuteOk };
		});

		return { total, okCount, byCode, series };
	}

	return { record, getStats };
}
