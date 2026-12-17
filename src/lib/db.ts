
import pg from "pg";

const { Pool } = pg;

const globalForDb = globalThis as typeof globalThis & {
	dbPool?: InstanceType<typeof Pool>;
};

function createPool() {
	const connectionString = process.env.NEXT_PUBLIC_SUPABASE_URL;
	if (!connectionString) {
		throw new Error("DATABASE_URL is not set");
	}

	return new Pool({
		connectionString,
		ssl: false,
		// Pool size is tunable for exam-day bursts; keep it under your database's connection limit.
		max: Number(process.env.DB_POOL_MAX) || 10,
		idleTimeoutMillis: 30_000,
		// Fail fast instead of hanging forever when every connection is busy.
		connectionTimeoutMillis: 8_000,
	});
}

export function getDb() {
	if (!globalForDb.dbPool) {
		globalForDb.dbPool = createPool();
	}

	if (process.env.NODE_ENV !== "production") {
		return globalForDb.dbPool;
	}

	return globalForDb.dbPool;
}
