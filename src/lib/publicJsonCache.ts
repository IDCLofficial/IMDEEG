import { NextResponse } from "next/server";
import { getSharedJsonCache, setSharedJsonCache } from "./sharedRedis";

type CacheOptions = {
	shouldStore?: boolean;
};

function requestCacheKey(request: Request) {
	const url = new URL(request.url);
	url.searchParams.sort();
	return `${url.pathname}${url.search}`;
}

export async function withPublicJsonCache(
	request: Request,
	namespace: string,
	ttlMs: number,
	load: () => Promise<NextResponse>,
	options: CacheOptions = {},
) {
	const key = requestCacheKey(request);
	try {
		const cached = await getSharedJsonCache<unknown>(namespace, key);
		if (cached.hit) {
			return NextResponse.json(cached.value, {
				headers: {
					"Cache-Control": "no-store",
					"X-Shared-Cache": cached.source === "redis" ? "HIT" : "LOCAL",
				},
			});
		}
	} catch (error) {
		console.error(`Could not read ${namespace} response cache:`, error);
	}

	const response = await load();
	if (
		options.shouldStore !== false &&
		response.status === 200 &&
		response.headers.get("content-type")?.includes("application/json")
	) {
		try {
			const body: unknown = await response.clone().json();
			await setSharedJsonCache(namespace, key, body, ttlMs);
		} catch (error) {
			console.error(`Could not update ${namespace} response cache:`, error);
		}
	}
	response.headers.set("Cache-Control", "no-store");
	response.headers.set("X-Shared-Cache", options.shouldStore === false ? "BYPASS" : "MISS");
	return response;
}
