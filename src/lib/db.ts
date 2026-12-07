
import pg from "pg";

const { Pool } = pg;

const globalForDb = globalThis as typeof globalThis & {
	dbPool?: InstanceType<typeof Pool>;
};

function createPool() {
	const connectionString = process.env.NEXT_PUBLIC_SUPABASE_URL;
	if (!connectionString) {
		throw new Error("NEXT_PUBLIC_SUPABASE_URL is not set");
	}

	return new Pool({
		connectionString,
		ssl: { rejectUnauthorized: false },
		max: 10,
		idleTimeoutMillis: 30000,
		connectionTimeoutMillis: 10000,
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
