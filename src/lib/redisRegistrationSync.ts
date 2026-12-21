import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { getDb } from "./db";
import { readRegistrationsCsv } from "./registrationsCsv";
import {
	deleteCachedRegistrationStatus,
	deleteSharedJsonCache,
	getSharedRedisSetMembers,
	getSharedRedisValue,
	isSharedRedisConfigured,
	runSharedRedisPipeline,
	type SharedRedisCommand,
} from "./sharedRedis";

const BATCH_SIZE = 200;
const REDIS_PREFIX = "dbmirror:v1:registrations";
const ACTIVE_KEY = `${REDIS_PREFIX}:active`;
const STAGING_KEY = `${REDIS_PREFIX}:staging`;
const RETIRED_KEY = `${REDIS_PREFIX}:retired`;
const LOCK_NAMESPACE = 73001;
const LOCK_ID = 1;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NIN_RE = /^\d{11}$/;

// Flat NIN -> candidate cache for the exam gate. No snapshots, no active pointer: each key is
// just overwritten in place and left to expire on its own TTL, so a sync never needs to clean
// anything up. A miss here just means "ask the database", never "not registered".
const EXAM_NIN_PREFIX = "exam-nin:v1";
export const EXAM_NIN_TTL_MS = 24 * 60 * 60_000;
export function examNinKey(nin: string) {
	return `${EXAM_NIN_PREFIX}:${nin}`;
}

export const EXAM_VERIFY_CACHE_NAMESPACE = "exam-verify-candidate";

export async function invalidateExamCachesForNins(nins: Array<string | null | undefined>) {
	try {
		const unique = [...new Set(nins
			.map((value) => String(value ?? "").replace(/\D/g, ""))
			.map((digits) => (/^\d{10}$/.test(digits) ? `0${digits}` : digits))
			.filter((nin) => NIN_RE.test(nin)))];
		if (unique.length === 0) return;
		await Promise.all(unique.map(async (nin) => {
			await deleteSharedJsonCache(EXAM_VERIFY_CACHE_NAMESPACE, nin);
			await deleteCachedRegistrationStatus(nin);
		}));
		if (!isSharedRedisConfigured()) return;
		await runSharedRedisPipeline(unique.map((nin) => ["DEL", examNinKey(nin)]));
	} catch (error) {
		console.error("Could not invalidate exam caches for registration changes:", error);
	}
}

export async function clearExamNinMirror() {
	if (!isSharedRedisConfigured()) return;
	const keys: string[] = [];
	let cursor = "0";
	do {
		const result = await runSharedRedisPipeline([["SCAN", cursor, "MATCH", `${EXAM_NIN_PREFIX}:*`, "COUNT", "500"]]);
		const [nextCursor, found] = Array.isArray(result[0]) ? result[0] as [string, string[]] : ["0", []];
		cursor = String(nextCursor ?? "0");
		keys.push(...found.map(String));
	} while (cursor !== "0");
	for (let index = 0; index < keys.length; index += 100) {
		await runSharedRedisPipeline([["DEL", ...keys.slice(index, index + 100)]]);
	}
}

function assertSnapshotId(value: string) {
	if (!UUID_RE.test(value)) throw new Error("Redis registration snapshot has an invalid ID.");
}

async function getRedisString(key: string) {
	const value = await getSharedRedisValue(key);
	if (value === null) return null;
	if (typeof value !== "string") throw new Error(`Redis key ${key} is not a string.`);
	return value;
}

function snapshotIndexKey(snapshotId: string) {
	return `${REDIS_PREFIX}:${snapshotId}:ids`;
}

async function removeSnapshot(snapshotId: string) {
	assertSnapshotId(snapshotId);
	const indexKey = snapshotIndexKey(snapshotId);
	// The index is a Redis set (built with SADD), so it must be read with SMEMBERS, not GET —
	// GET on a set key fails with WRONGTYPE, which was silently breaking cleanup every run.
	const ids = await getSharedRedisSetMembers(indexKey);
	const keys: string[] = [];
	for (const id of ids) {
		if (!UUID_RE.test(id)) {
			throw new Error("Redis registration snapshot contains an invalid registration ID.");
		}
		keys.push(`${REDIS_PREFIX}:${snapshotId}:${id}`);
	}
	for (let index = 0; index < keys.length; index += 100) {
		await runSharedRedisPipeline([["DEL", ...keys.slice(index, index + 100)]]);
	}
	await runSharedRedisPipeline([["DEL", indexKey]]);
}

function examNinCommand(row: Record<string, unknown>): SharedRedisCommand | null {
	const nin = String(row.nin ?? "").trim();
	if (!NIN_RE.test(nin)) return null;
	return [
		"SET",
		examNinKey(nin),
		JSON.stringify({
			full_name: String(row.full_name ?? ""),
			status: String(row.status ?? ""),
			selected_course: String(row.selected_course ?? ""),
			course_stream: String(row.course_stream ?? ""),
		}),
		"PX",
		EXAM_NIN_TTL_MS,
	];
}

async function dbRowsInBatches(
	client: PoolClient,
	onRows: (rows: Record<string, unknown>[]) => Promise<void>,
) {
	let cursor: string | null = null;
	let rowCount = 0;
	while (true) {
		const page: { rows: Record<string, unknown>[] } = cursor === null
			? await client.query<Record<string, unknown>>(
				"SELECT * FROM registrations ORDER BY id ASC LIMIT $1",
				[BATCH_SIZE],
			)
			: await client.query<Record<string, unknown>>(
				"SELECT * FROM registrations WHERE id > $1::uuid ORDER BY id ASC LIMIT $2",
				[cursor, BATCH_SIZE],
			);
		if (page.rows.length === 0) break;
		await onRows(page.rows);
		rowCount += page.rows.length;
		cursor = String(page.rows[page.rows.length - 1].id);
	}
	return rowCount;
}

async function csvRowsInBatches(onRows: (rows: Record<string, unknown>[]) => Promise<void>) {
	const { rows } = await readRegistrationsCsv();
	let rowCount = 0;
	for (let offset = 0; offset < rows.length; offset += BATCH_SIZE) {
		const page = rows.slice(offset, offset + BATCH_SIZE) as unknown as Record<string, unknown>[];
		await onRows(page);
		rowCount += page.length;
	}
	return rowCount;
}

export async function syncRegistrationsToRedis() {
	if (!isSharedRedisConfigured()) {
		throw new Error("Shared Redis must be configured before syncing registrations.");
	}

	const useCsvSource = process.env.REGISTRATIONS_DATA_SOURCE?.trim().toLowerCase() === "csv";
	const client = useCsvSource ? null : await getDb().connect();
	let locked = false;
	let transactionOpen = false;

	try {
		if (client) {
			const lockResult = await client.query<{ acquired: boolean }>(
				"SELECT pg_try_advisory_lock($1, $2) AS acquired",
				[LOCK_NAMESPACE, LOCK_ID],
			);
			locked = lockResult.rows[0]?.acquired === true;
			if (!locked) return { status: "already-running" as const, rowCount: 0 };
		}

		const activeSnapshot = await getRedisString(ACTIVE_KEY);
		const stagingSnapshot = await getRedisString(STAGING_KEY);
		const retiredSnapshot = await getRedisString(RETIRED_KEY);

		if (retiredSnapshot && retiredSnapshot !== activeSnapshot) {
			await removeSnapshot(retiredSnapshot);
		}
		await runSharedRedisPipeline([["DEL", RETIRED_KEY]]);

		if (stagingSnapshot && stagingSnapshot !== activeSnapshot) {
			await removeSnapshot(stagingSnapshot);
		}

		const snapshotId = randomUUID();
		await runSharedRedisPipeline([["SET", STAGING_KEY, snapshotId]]);
		await clearExamNinMirror();

		if (client) {
			await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
			transactionOpen = true;
		}
		let rowCount = 0;

		const writeRows = async (rows: Record<string, unknown>[]) => {
			const commands: SharedRedisCommand[] = [];
			const ids: string[] = [];
			for (const row of rows) {
				const id = String(row.id);
				if (!UUID_RE.test(id)) throw new Error("A registration has an invalid ID.");
				ids.push(id);
				commands.push([
					"SET",
					`${REDIS_PREFIX}:${snapshotId}:${id}`,
					JSON.stringify(row),
				]);
				const examNin = examNinCommand(row);
				if (examNin) commands.push(examNin);
			}
			commands.push(["SADD", snapshotIndexKey(snapshotId), ...ids]);
			await runSharedRedisPipeline(commands);
		};
		rowCount = client
			? await dbRowsInBatches(client, writeRows)
			: await csvRowsInBatches(writeRows);

		if (client) {
			await client.query("COMMIT");
			transactionOpen = false;
		}

		const publishCommands: SharedRedisCommand[] = activeSnapshot
			? [["SET", RETIRED_KEY, activeSnapshot]]
			: [["DEL", RETIRED_KEY]];
		publishCommands.push(["SET", ACTIVE_KEY, snapshotId], ["DEL", STAGING_KEY]);
		await runSharedRedisPipeline(publishCommands);

		let cleanupPending = false;
		if (activeSnapshot) {
			try {
				await removeSnapshot(activeSnapshot);
				await runSharedRedisPipeline([["DEL", RETIRED_KEY]]);
			} catch (error) {
				cleanupPending = true;
				console.error("Could not remove the retired Redis registration snapshot:", error);
			}
		}

		return { status: "synced" as const, source: useCsvSource ? "csv" as const : "db" as const, rowCount, snapshotId, cleanupPending };
	} catch (error) {
		if (transactionOpen && client) {
			try {
				await client.query("ROLLBACK");
			} catch (rollbackError) {
				console.error("Could not roll back the Redis registration snapshot transaction:", rollbackError);
			}
		}
		throw error;
	} finally {
		if (client) {
			if (locked) {
				try {
					await client.query("SELECT pg_advisory_unlock($1, $2)", [LOCK_NAMESPACE, LOCK_ID]);
				} catch (error) {
					console.error("Could not release the Redis registration sync lock:", error);
				}
			}
			client.release();
		}
	}
}
