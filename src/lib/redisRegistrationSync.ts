import { randomUUID } from "node:crypto";
import { getDb } from "./db";
import {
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

// Compact NIN-keyed mirror, kept alongside the full by-id one: the exam gate (and anything
// else that only needs to look a candidate up by NIN) reads this instead of querying Postgres.
export const EXAM_NIN_PREFIX = "dbmirror:v1:exam-nin";
export const EXAM_NIN_ACTIVE_KEY = `${EXAM_NIN_PREFIX}:active`;
const examNinIndexKey = (snapshotId: string) => `${EXAM_NIN_PREFIX}:${snapshotId}:nins`;
export const examNinKey = (snapshotId: string, nin: string) => `${EXAM_NIN_PREFIX}:${snapshotId}:${nin}`;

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
	const value = await getSharedRedisValue(indexKey);
	if (value !== null && !Array.isArray(value)) {
		throw new Error("Redis registration snapshot index has an invalid shape.");
	}
	const ids = (value ?? []) as unknown[];
	const keys: string[] = [];
	for (const id of ids) {
		if (typeof id !== "string" || !UUID_RE.test(id)) {
			throw new Error("Redis registration snapshot contains an invalid registration ID.");
		}
		keys.push(`${REDIS_PREFIX}:${snapshotId}:${id}`);
	}
	for (let index = 0; index < keys.length; index += 100) {
		await runSharedRedisPipeline([["DEL", ...keys.slice(index, index + 100)]]);
	}
	await runSharedRedisPipeline([["DEL", indexKey]]);
}

async function removeExamNinSnapshot(snapshotId: string) {
	assertSnapshotId(snapshotId);
	const indexKey = examNinIndexKey(snapshotId);
	const value = await getSharedRedisValue(indexKey);
	if (value !== null && !Array.isArray(value)) {
		throw new Error("Redis exam-NIN snapshot index has an invalid shape.");
	}
	const nins = (value ?? []) as unknown[];
	const keys: string[] = [];
	for (const nin of nins) {
		if (typeof nin !== "string" || !NIN_RE.test(nin)) {
			throw new Error("Redis exam-NIN snapshot contains an invalid NIN.");
		}
		keys.push(examNinKey(snapshotId, nin));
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
		const activeExamNinSnapshot = await getRedisString(EXAM_NIN_ACTIVE_KEY);

		if (retiredSnapshot && retiredSnapshot !== activeSnapshot) {
			await removeSnapshot(retiredSnapshot);
			await removeExamNinSnapshot(retiredSnapshot);
		}
		await runSharedRedisPipeline([["DEL", RETIRED_KEY]]);

		if (stagingSnapshot && stagingSnapshot !== activeSnapshot) {
			await removeSnapshot(stagingSnapshot);
			await removeExamNinSnapshot(stagingSnapshot);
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
			const nins: string[] = [];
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
					nins.push(nin);
					commands.push([
						"SET",
						examNinKey(snapshotId, nin),
						JSON.stringify({
							id,
							full_name: String(row.full_name ?? ""),
							status: String(row.status ?? ""),
							selected_course: String(row.selected_course ?? ""),
							course_stream: String(row.course_stream ?? ""),
						}),
					]);
				}
			}
			commands.push(["SADD", snapshotIndexKey(snapshotId), ...ids]);
			if (nins.length > 0) commands.push(["SADD", examNinIndexKey(snapshotId), ...nins]);
			await runSharedRedisPipeline(commands);

			rowCount += rows.length;
			cursor = String(rows[rows.length - 1].id);
		}

		await client.query("COMMIT");
		transactionOpen = false;

		const publishCommands: SharedRedisCommand[] = activeSnapshot
			? [["SET", RETIRED_KEY, activeSnapshot]]
			: [["DEL", RETIRED_KEY]];
		publishCommands.push(
			["SET", ACTIVE_KEY, snapshotId],
			["DEL", STAGING_KEY],
			["SET", EXAM_NIN_ACTIVE_KEY, snapshotId],
		);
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
		if (activeExamNinSnapshot) {
			try {
				await removeExamNinSnapshot(activeExamNinSnapshot);
			} catch (error) {
				cleanupPending = true;
				console.error("Could not remove the retired Redis exam-NIN snapshot:", error);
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
