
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
