import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import {
	getCachedRegistrationStatus,
	getSharedJsonCache,
	hashRateLimitKey,
	incrementSharedCounter,
	incrementSharedCounterWithTtl,
	isSharedRedisConfigured,
	runSharedRedisPipeline,
	setSharedJsonCache,
	setCachedRegistrationStatus,
} from "./sharedRedis";

const originalUrl = process.env.UPSTASH_REDIS_REST_URL;
const originalToken = process.env.UPSTASH_REDIS_REST_TOKEN;
const originalRedisUrl = process.env.REDIS_URL;
const originalFetch = globalThis.fetch;

beforeEach(() => {
	delete process.env.REDIS_URL;
});

afterEach(() => {
	if (originalUrl === undefined) delete process.env.UPSTASH_REDIS_REST_URL;
	else process.env.UPSTASH_REDIS_REST_URL = originalUrl;
	if (originalToken === undefined) delete process.env.UPSTASH_REDIS_REST_TOKEN;
	else process.env.UPSTASH_REDIS_REST_TOKEN = originalToken;
	if (originalRedisUrl === undefined) delete process.env.REDIS_URL;
	else process.env.REDIS_URL = originalRedisUrl;
	globalThis.fetch = originalFetch;
});

test("registration status cache stores a hashed NIN key and only the status result", async () => {
	process.env.UPSTASH_REDIS_REST_URL = "https://redis.example";
	process.env.UPSTASH_REDIS_REST_TOKEN = "test-token";
	const commands: unknown[][] = [];
	globalThis.fetch = async (_input, init) => {
		const command = JSON.parse(String(init?.body)) as unknown[];
		commands.push(command);
		const result = command[0] === "GET"
			? JSON.stringify({ found: true, verified: true, status: "verified", cachedAt: Date.now() })
			: "OK";
		return Response.json({ result });
	};

	await setCachedRegistrationStatus("12345678901", {
		found: true,
		verified: true,
		status: "verified",
	}, 300_000);
	const cached = await getCachedRegistrationStatus("12345678901");

	assert.equal(cached?.verified, true);
	assert.equal(commands[0][0], "SET");
	assert.equal(commands[0][1], hashRateLimitKey("registration-status:v1", "12345678901"));
	assert.equal(String(commands[0][1]).includes("12345678901"), false);
	assert.equal(commands[0][4], 300_000);
	assert.equal(commands[1][0], "GET");
});

test("shared rate counters use an atomic expiring Redis increment", async () => {
	process.env.UPSTASH_REDIS_REST_URL = "https://redis.example";
	process.env.UPSTASH_REDIS_REST_TOKEN = "test-token";
	let command: unknown[] = [];
	globalThis.fetch = async (_input, init) => {
		command = JSON.parse(String(init?.body)) as unknown[];
		return Response.json({ result: 3 });
	};

	assert.equal(await incrementSharedCounter("exam-attempts:test", 60_000), 3);
	assert.equal(command[0], "EVAL");
	assert.equal(command[2], 1);
	assert.equal(command[3], "exam-attempts:test");
	assert.equal(command[4], 60_000);
});

test("shared rate counters return the remaining Redis window", async () => {
	process.env.UPSTASH_REDIS_REST_URL = "https://redis.example";
	process.env.UPSTASH_REDIS_REST_TOKEN = "test-token";
	globalThis.fetch = async () => Response.json({ result: [4, 25_000] });

	assert.deepEqual(
		await incrementSharedCounterWithTtl("api-get-ip:test", 60_000),
		{ count: 4, remainingMs: 25_000 },
	);
});

test("shared Redis pipeline uses Upstash REST pipeline endpoint", async () => {
	process.env.UPSTASH_REDIS_REST_URL = "https://redis.example/";
	process.env.UPSTASH_REDIS_REST_TOKEN = "test-token";
	let requestUrl = "";
	let requestBody: unknown;
	globalThis.fetch = async (input, init) => {
		requestUrl = String(input);
		requestBody = JSON.parse(String(init?.body));
		return Response.json([{ result: "OK" }, { result: 2 }]);
	};

	const results = await runSharedRedisPipeline([
		["SET", "mirror:item", "{\"id\":\"1\"}"],
		["SADD", "mirror:ids", "1"],
	]);

	assert.equal(requestUrl, "https://redis.example/pipeline");
	assert.deepEqual(requestBody, [
		["SET", "mirror:item", "{\"id\":\"1\"}"],
		["SADD", "mirror:ids", "1"],
	]);
	assert.deepEqual(results, ["OK", 2]);
});

test("registration status cache works in-process without Redis", async () => {
	delete process.env.UPSTASH_REDIS_REST_URL;
	delete process.env.UPSTASH_REDIS_REST_TOKEN;
	await setCachedRegistrationStatus("10987654321", {
		found: true,
		verified: false,
		status: "pending",
	}, 300_000);
	const cached = await getCachedRegistrationStatus("10987654321");

	assert.equal(cached?.found, true);
	assert.equal(cached?.verified, false);
	assert.equal(cached?.status, "pending");
	assert.equal(typeof cached?.cachedAt, "number");
});

test("public JSON cache reads and writes in-process without Redis", async () => {
	delete process.env.UPSTASH_REDIS_REST_URL;
	delete process.env.UPSTASH_REDIS_REST_TOKEN;
	const payload = { count: 2, data: ["a", "b"] };
	await setSharedJsonCache("test-public-list", "/list", payload, 30_000);

	assert.deepEqual(await getSharedJsonCache("test-public-list", "/list"), {
		hit: true,
		value: payload,
		source: "memory",
	});
});

test("partial Redis configuration is rejected", () => {
	process.env.UPSTASH_REDIS_REST_URL = "https://redis.example";
	delete process.env.UPSTASH_REDIS_REST_TOKEN;
	assert.throws(() => isSharedRedisConfigured(), /both UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN/i);
});

test("a TCP/TLS Redis URL enables shared cache without REST credentials", () => {
	process.env.REDIS_URL = "rediss://default:secret@redis.example:6379";
	delete process.env.UPSTASH_REDIS_REST_URL;
	delete process.env.UPSTASH_REDIS_REST_TOKEN;
	assert.equal(isSharedRedisConfigured(), true);
});
