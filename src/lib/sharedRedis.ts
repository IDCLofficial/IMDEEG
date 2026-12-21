import { createHash } from "node:crypto";
import Redis from "ioredis";

type RedisValue = string | number;
export type SharedRedisCommand = [string, ...RedisValue[]];

const COUNTER_SCRIPT = [
	"local count = redis.call('INCR', KEYS[1])",
	"if count == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end",
	"return count",
].join("\n");
const COUNTER_WITH_TTL_SCRIPT = [
	"local count = redis.call('INCR', KEYS[1])",
	"if count == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end",
	"return {count, redis.call('PTTL', KEYS[1])}",
].join("\n");

export type CachedRegistrationStatus = {
	found: boolean;
	verified: boolean;
	status: string | null;
	cachedAt: number;
};

const localStatusCache = new Map<string, CachedRegistrationStatus>();
const localJsonCache = new Map<string, { value: string; expiresAt: number }>();
const MAX_LOCAL_CACHE_ENTRIES = 1_000;
const globalForRedis = globalThis as typeof globalThis & {
	redisClient?: Redis;
	redisUrl?: string;
	redisConnectPromise?: Promise<void>;
};

function redisConfig() {
	if (process.env.REDIS_URL?.trim()) return null;
	const url = process.env.UPSTASH_REDIS_REST_URL?.trim();
	const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
	if (!url && !token) return null;
	if (!url || !token) {
		throw new Error("Both UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN are required.");
	}
	return { url: url.replace(/\/+$/, ""), token };
}

export function isSharedRedisConfigured() {
	return Boolean(process.env.REDIS_URL?.trim()) || redisConfig() !== null;
}

async function getRedisClient() {
	const url = process.env.REDIS_URL?.trim();
	if (!url) throw new Error("REDIS_URL is not configured.");

	if (globalForRedis.redisUrl !== url) {
		globalForRedis.redisClient?.disconnect();
		globalForRedis.redisClient = new Redis(url, {
			lazyConnect: true,
			enableOfflineQueue: false,
			maxRetriesPerRequest: 1,
			connectTimeout: 5_000,
			commandTimeout: 2_000,
			retryStrategy: (attempt) => Math.min(attempt * 200, 3_000),
		});
		globalForRedis.redisClient.on("error", (error) => {
			console.error("Shared Redis connection error:", error);
		});
		globalForRedis.redisUrl = url;
		globalForRedis.redisConnectPromise = undefined;
	}

	const client = globalForRedis.redisClient!;
	if (client.status === "wait") {
		globalForRedis.redisConnectPromise ??= new Promise<void>((resolve, reject) => {
			const timeout = setTimeout(() => reject(new Error("Timed out connecting to shared Redis.")), 5_000);
			client.connect().then(
				() => {
					clearTimeout(timeout);
					resolve();
				},
				(error: unknown) => {
					clearTimeout(timeout);
					reject(error);
				},
			);
		}).finally(() => {
			globalForRedis.redisConnectPromise = undefined;
		});
		await globalForRedis.redisConnectPromise;
	}
	if (client.status !== "ready") {
		throw new Error(`Shared Redis is not ready (status: ${client.status}).`);
	}
	return client;
}

async function redisCommand<T>(command: RedisValue[]): Promise<T> {
	if (process.env.REDIS_URL?.trim()) {
		const client = await getRedisClient();
		return await client.call(
			String(command[0]),
			...command.slice(1).map(String),
		) as T;
	}

	const config = redisConfig();
	if (!config) throw new Error("Shared Redis is not configured.");

	const response = await fetch(config.url, {
		method: "POST",
		headers: {
			Authorization: `Bearer ${config.token}`,
			"Content-Type": "application/json",
		},
		body: JSON.stringify(command),
		signal: AbortSignal.timeout(2_000),
		cache: "no-store",
	});
	if (!response.ok) {
		throw new Error(`Shared Redis request failed with HTTP ${response.status}.`);
	}
	const payload = (await response.json()) as { result?: T; error?: string };
	if (payload.error) throw new Error(`Shared Redis command failed: ${payload.error}`);
	if (!("result" in payload)) throw new Error("Shared Redis returned an invalid response.");
	return payload.result as T;
}

export async function runSharedRedisPipeline(commands: SharedRedisCommand[]) {
	if (commands.length === 0) return [];

	if (process.env.REDIS_URL?.trim()) {
		const client = await getRedisClient();
		const pipeline = client.pipeline();
		for (const [command, ...args] of commands) {
			pipeline.call(command, ...args.map(String));
		}
		const results = await pipeline.exec();
		if (!results) throw new Error("Shared Redis returned no pipeline results.");
		for (const [error] of results) {
			if (error) throw new Error(`Shared Redis pipeline command failed: ${error.message}`);
		}
		return results.map(([, result]) => result);
	}

	const config = redisConfig();
	if (!config) throw new Error("Shared Redis is not configured.");
	const response = await fetch(`${config.url}/pipeline`, {
		method: "POST",
		headers: {
			Authorization: `Bearer ${config.token}`,
			"Content-Type": "application/json",
		},
		body: JSON.stringify(commands),
		signal: AbortSignal.timeout(2_000),
		cache: "no-store",
	});
	if (!response.ok) {
		throw new Error(`Shared Redis pipeline failed with HTTP ${response.status}.`);
	}
	const results = await response.json() as Array<{ result?: unknown; error?: string }>;
	if (!Array.isArray(results) || results.length !== commands.length) {
		throw new Error("Shared Redis returned invalid pipeline results.");
	}
	for (const result of results) {
		if (result.error) {
			throw new Error(`Shared Redis pipeline command failed: ${result.error}`);
		}
		if (!("result" in result)) {
			throw new Error("Shared Redis returned an invalid pipeline result.");
		}
	}
	return results.map(({ result }) => result);
}

export async function getSharedRedisValue(key: string) {
	return redisCommand<unknown>(["GET", key]);
}

export async function setSharedRedisValue(key: string, value: string, ttlMs: number) {
	await redisCommand(["SET", key, value, "PX", ttlMs]);
}

export async function getSharedRedisSetMembers(key: string) {
	const result = await redisCommand<unknown>(["SMEMBERS", key]);
	if (!Array.isArray(result)) throw new Error(`Redis key ${key} is not a set.`);
	return result.map((value) => String(value));
}

function privateKey(namespace: string, value: string) {
	const digest = createHash("sha256").update(value).digest("hex");
	return `${namespace}:${digest}`;
}

function localJsonCacheKey(namespace: string, key: string) {
	return privateKey(`public-json:v1:${namespace}`, key);
}

type JsonCacheRead<T> =
	| { hit: true; value: T; source: "memory" | "redis" }
	| { hit: false };

function getLocalJsonCache<T>(namespace: string, key: string): JsonCacheRead<T> {
	const cacheKey = localJsonCacheKey(namespace, key);
	const entry = localJsonCache.get(cacheKey);
	if (!entry) return { hit: false };
	if (entry.expiresAt <= Date.now()) {
		localJsonCache.delete(cacheKey);
		return { hit: false };
	}
	try {
		return { hit: true, value: JSON.parse(entry.value) as T, source: "memory" };
	} catch (error) {
		console.error("Ignoring invalid local public-response cache entry:", error);
		localJsonCache.delete(cacheKey);
		return { hit: false };
	}
}

export async function getSharedJsonCache<T>(namespace: string, key: string) {
	const local = getLocalJsonCache<T>(namespace, key);
	try {
		if (!isSharedRedisConfigured()) return local;
		const value = await redisCommand<string | null>(["GET", localJsonCacheKey(namespace, key)]);
		if (value === null) return local;
		return { hit: true, value: JSON.parse(value) as T, source: "redis" };
	} catch (error) {
		console.error("Could not read shared public-response cache; using local cache:", error);
		return local;
	}
}

export async function deleteSharedJsonCache(namespace: string, key: string) {
	const cacheKey = localJsonCacheKey(namespace, key);
	localJsonCache.delete(cacheKey);
	if (!isSharedRedisConfigured()) return;
	await redisCommand(["DEL", cacheKey]);
}

export async function setSharedJsonCache(
	namespace: string,
	key: string,
	value: unknown,
	ttlMs: number,
) {
	const cacheKey = localJsonCacheKey(namespace, key);
	const serialized = JSON.stringify(value);
	if (serialized === undefined) throw new Error("Public-response cache value is not JSON serializable.");

	const now = Date.now();
	for (const [existingKey, entry] of localJsonCache) {
		if (entry.expiresAt <= now) localJsonCache.delete(existingKey);
	}
	if (!localJsonCache.has(cacheKey) && localJsonCache.size >= MAX_LOCAL_CACHE_ENTRIES) {
		const oldestKey = localJsonCache.keys().next().value;
		if (oldestKey) localJsonCache.delete(oldestKey);
	}
	localJsonCache.set(cacheKey, { value: serialized, expiresAt: now + ttlMs });

	if (!isSharedRedisConfigured()) return;
	await redisCommand(["SET", cacheKey, serialized, "PX", ttlMs]);
}

function getLocalCachedStatus(nin: string) {
	const key = privateKey("registration-status:v1", nin);
	const value = localStatusCache.get(key);
	if (!value) return null;
	if (Date.now() - value.cachedAt > 5 * 60_000) {
		localStatusCache.delete(key);
		return null;
	}
	return value;
}

function setLocalCachedStatus(nin: string, status: Omit<CachedRegistrationStatus, "cachedAt">) {
	const now = Date.now();
	for (const [key, value] of localStatusCache) {
		if (now - value.cachedAt > 5 * 60_000) localStatusCache.delete(key);
	}
	const key = privateKey("registration-status:v1", nin);
	if (!localStatusCache.has(key) && localStatusCache.size >= MAX_LOCAL_CACHE_ENTRIES) {
		const oldestKey = localStatusCache.keys().next().value;
		if (oldestKey) localStatusCache.delete(oldestKey);
	}
	localStatusCache.set(key, { ...status, cachedAt: now });
}

export async function getCachedRegistrationStatus(nin: string) {
	const localValue = getLocalCachedStatus(nin);
	let value: string | null;
	try {
		if (!isSharedRedisConfigured()) return localValue;
		value = await redisCommand<string | null>(["GET", privateKey("registration-status:v1", nin)]);
	} catch (error) {
		console.error("Could not read shared registration status cache; using local cache:", error);
		return localValue;
	}
	if (value === null) return localValue;
	try {
		const parsed = JSON.parse(value) as CachedRegistrationStatus;
		if (
			typeof parsed.found !== "boolean" ||
			typeof parsed.verified !== "boolean" ||
			!(typeof parsed.status === "string" || parsed.status === null) ||
			typeof parsed.cachedAt !== "number" ||
			!Number.isFinite(parsed.cachedAt)
		) {
			throw new Error("Cached registration status has an invalid shape.");
		}
		return localValue && localValue.cachedAt > parsed.cachedAt ? localValue : parsed;
	} catch (error) {
		console.error("Ignoring invalid cached registration status:", error);
		return localValue;
	}
}

export async function deleteCachedRegistrationStatus(nin: string) {
	const key = privateKey("registration-status:v1", nin);
	localStatusCache.delete(key);
	if (!isSharedRedisConfigured()) return;
	await redisCommand(["DEL", key]);
}

export async function setCachedRegistrationStatus(
	nin: string,
	status: Omit<CachedRegistrationStatus, "cachedAt">,
	maxAgeMs: number,
) {
	setLocalCachedStatus(nin, status);
	if (!isSharedRedisConfigured()) return;
	const value: CachedRegistrationStatus = { ...status, cachedAt: Date.now() };
	await redisCommand(["SET", privateKey("registration-status:v1", nin), JSON.stringify(value), "PX", maxAgeMs]);
}

export async function incrementSharedCounter(key: string, ttlMs: number) {
	return redisCommand<number>([
		"EVAL",
		COUNTER_SCRIPT,
		1,
		key,
		ttlMs,
	]);
}

export async function incrementSharedCounterWithTtl(key: string, ttlMs: number) {
	const result = await redisCommand<unknown>([
		"EVAL",
		COUNTER_WITH_TTL_SCRIPT,
		1,
		key,
		ttlMs,
	]);
	if (!Array.isArray(result) || result.length !== 2) {
		throw new Error("Shared Redis returned an invalid rate-limit counter.");
	}
	const count = Number(result[0]);
	const remainingMs = Number(result[1]);
	if (!Number.isSafeInteger(count) || count < 1 || !Number.isFinite(remainingMs) || remainingMs < 0) {
		throw new Error("Shared Redis returned an invalid rate-limit counter.");
	}
	return { count, remainingMs };
}

export async function getSharedCounter(key: string) {
	const value = await redisCommand<string | null>(["GET", key]);
	return value === null ? 0 : Number(value);
}

export async function deleteSharedKey(key: string) {
	await redisCommand(["DEL", key]);
}

export function hashRateLimitKey(namespace: string, value: string) {
	return privateKey(namespace, value);
}
