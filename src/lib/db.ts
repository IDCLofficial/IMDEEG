
import pg from "pg";

const { Pool } = pg;

const connectionString = process.env.NEXT_PUBLIC_SUPABASE_URL;

if (!connectionString) {
	throw new Error("NEXT_PUBLIC_SUPABASE_URL is not set");
}

const globalForDb = globalThis as typeof globalThis & {
	dbPool?: InstanceType<typeof Pool>;
};

const pool =
	globalForDb.dbPool ??
	new Pool({
		connectionString,
		ssl: { rejectUnauthorized: false },
		max: 10,
		idleTimeoutMillis: 30000,
		connectionTimeoutMillis: 10000,
	});

if (process.env.NODE_ENV !== "production") {
	globalForDb.dbPool = pool;
}

export function getDb() {
	return pool;
}
