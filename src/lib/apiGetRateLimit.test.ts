import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { checkApiGetRateLimit, checkNinGetRateLimit } from "./apiGetRateLimit";

const originalUrl = process.env.UPSTASH_REDIS_REST_URL;
const originalToken = process.env.UPSTASH_REDIS_REST_TOKEN;
const originalRedisUrl = process.env.REDIS_URL;
const originalRateLimitEnabled = process.env.API_GET_RATE_LIMIT_ENABLED;

beforeEach(() => {
	delete process.env.REDIS_URL;
	delete process.env.UPSTASH_REDIS_REST_URL;
	delete process.env.UPSTASH_REDIS_REST_TOKEN;
	delete process.env.API_GET_RATE_LIMIT_ENABLED;
});

afterEach(() => {
	if (originalUrl === undefined) delete process.env.UPSTASH_REDIS_REST_URL;
	else process.env.UPSTASH_REDIS_REST_URL = originalUrl;
	if (originalToken === undefined) delete process.env.UPSTASH_REDIS_REST_TOKEN;
	else process.env.UPSTASH_REDIS_REST_TOKEN = originalToken;
	if (originalRedisUrl === undefined) delete process.env.REDIS_URL;
	else process.env.REDIS_URL = originalRedisUrl;
	if (originalRateLimitEnabled === undefined) delete process.env.API_GET_RATE_LIMIT_ENABLED;
	else process.env.API_GET_RATE_LIMIT_ENABLED = originalRateLimitEnabled;
});

test("general GET rate limit blocks the 1001st request from an IP", async () => {
	const ip = `198.51.100.${Math.floor(Math.random() * 200) + 1}`;
	const request = new Request("https://example.test/api/banks", {
		headers: { "x-forwarded-for": ip },
	});

	for (let attempt = 0; attempt < 1000; attempt += 1) {
		assert.equal(await checkApiGetRateLimit(request), null);
	}

	const response = await checkApiGetRateLimit(request);
	assert.equal(response?.status, 429);
	assert.equal(response?.headers.get("Retry-After"), "600");
});

test("NIN lookup rate limit blocks the thirteenth query for a normalized NIN", async () => {
	const request = new Request("https://example.test/api/registration/nin-status", {
		headers: { "x-forwarded-for": "198.51.100.220" },
	});

	for (let attempt = 0; attempt < 12; attempt += 1) {
		assert.equal(await checkNinGetRateLimit(request, "12345678901"), null);
	}

	const response = await checkNinGetRateLimit(request, "12345678901");
	assert.equal(response?.status, 429);
	assert.equal(response?.headers.get("Retry-After"), "900");
});

test("API GET rate limits can be disabled by environment setting", async () => {
	process.env.API_GET_RATE_LIMIT_ENABLED = "false";
	const request = new Request("https://example.test/api/registration/nin-status", {
		headers: { "x-forwarded-for": "198.51.100.220" },
	});

	for (let attempt = 0; attempt < 125; attempt += 1) {
		assert.equal(await checkApiGetRateLimit(request), null);
		assert.equal(await checkNinGetRateLimit(request, "12345678901"), null);
	}
});
