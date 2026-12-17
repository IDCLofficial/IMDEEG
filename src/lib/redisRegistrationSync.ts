import { randomUUID } from "node:crypto";
import { getDb } from "./db";
import {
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

export async function syncRegistrationsToRedis() {
	if (!isSharedRedisConfigured()) {
		throw new Error("Shared Redis must be configured before syncing registrations.");
	}

	const client = await getDb().connect();
	let locked = false;
	let transactionOpen = false;

	try {
		const lockResult = await client.query<{ acquired: boolean }>(
			"SELECT pg_try_advisory_lock($1, $2) AS acquired",
			[LOCK_NAMESPACE, LOCK_ID],
		);
		locked = lockResult.rows[0]?.acquired === true;
		if (!locked) return { status: "already-running" as const, rowCount: 0 };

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

		await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
		transactionOpen = true;
		let cursor: string | null = null;
		let rowCount = 0;

		while (true) {
			let rows: Record<string, unknown>[];
			if (cursor === null) {
				const page = await client.query<Record<string, unknown>>(
					"SELECT * FROM registrations ORDER BY id ASC LIMIT $1",
					[BATCH_SIZE],
				);
				rows = page.rows;
			} else {
				const page = await client.query<Record<string, unknown>>(
					"SELECT * FROM registrations WHERE id > $1::uuid ORDER BY id ASC LIMIT $2",
					[cursor, BATCH_SIZE],
				);
				rows = page.rows;
			}
			if (rows.length === 0) break;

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

				const nin = String(row.nin ?? "").trim();
				if (NIN_RE.test(nin)) {
					commands.push([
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
					]);
				}
			}
			commands.push(["SADD", snapshotIndexKey(snapshotId), ...ids]);
			await runSharedRedisPipeline(commands);

			rowCount += rows.length;
			cursor = String(rows[rows.length - 1].id);
		}

		await client.query("COMMIT");
		transactionOpen = false;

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

		return { status: "synced" as const, rowCount, snapshotId, cleanupPending };
	} catch (error) {
		if (transactionOpen) {
			try {
				await client.query("ROLLBACK");
			} catch (rollbackError) {
				console.error("Could not roll back the Redis registration snapshot transaction:", rollbackError);
			}
		}
		throw error;
	} finally {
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
