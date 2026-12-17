
import pg from "pg";

const { Pool } = pg;

const globalForDb = globalThis as typeof globalThis & {
	dbPool?: InstanceType<typeof Pool>;
};

export class DatabaseQueueFullError extends Error {
	constructor() {
		super("The database request queue is full.");
		this.name = "DatabaseQueueFullError";
	}
}

function getQueueLimit() {
	const rawLimit = process.env.DATABASE_QUEUE_MAX;
	const limit = rawLimit === undefined ? 2_000 : Number(rawLimit);
	if (!Number.isInteger(limit) || limit < 0 || limit > 10_000) {
		throw new Error("DATABASE_QUEUE_MAX must be an integer between 0 and 10000.");
	}
	return limit;
}

function limitWaitingQueries(pool: InstanceType<typeof Pool>) {
	const maxWaiting = getQueueLimit();
	return new Proxy(pool, {
		get(target, property) {
			if (property === "query") {
				return (...args: unknown[]) => {
					const queueFull =
						target.idleCount === 0 &&
						target.totalCount >= target.options.max &&
						target.waitingCount >= maxWaiting;
					if (queueFull) {
						const error = new DatabaseQueueFullError();
						const callback = args.at(-1);
						if (typeof callback === "function") {
							callback(error);
							return undefined;
						}
						return Promise.reject(error);
					}
					return Reflect.apply(target.query, target, args);
				};
			}
			if (property === "connect") {
				return (...args: unknown[]) => {
					const queueFull =
						target.idleCount === 0 &&
						target.totalCount >= target.options.max &&
						target.waitingCount >= maxWaiting;
					if (queueFull) {
						const error = new DatabaseQueueFullError();
						const callback = args[0];
						if (typeof callback === "function") {
							callback(error, undefined, () => undefined);
							return undefined;
						}
						return Promise.reject(error);
					}
					return Reflect.apply(target.connect, target, args);
				};
			}
			return Reflect.get(target, property, target);
		},
	});
}

function createPool() {
	const connectionString = process.env.DATABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
	if (!connectionString) {
		throw new Error("DATABASE_URL is not set");
	}

	const rawMax = process.env.DATABASE_POOL_MAX;
	const max = rawMax === undefined ? 5 : Number(rawMax);
	if (!Number.isInteger(max) || max < 1 || max > 20) {
		throw new Error("DATABASE_POOL_MAX must be an integer between 1 and 20.");
	}

	const pool = limitWaitingQueries(new Pool({
		connectionString,
		ssl: false,
		max,
		idleTimeoutMillis: 30_000,
		connectionTimeoutMillis: 5_000,
	}));
	pool.on("error", (error) => {
		console.error("Unexpected idle PostgreSQL client error:", error);
	});
	return pool;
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
