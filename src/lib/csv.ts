import { promises as fs } from "node:fs";
import path from "node:path";
import {
	getCsvObjectVersion,
	readCsvObject,
	writeCsvObject,
} from "../../lib/r2";

export type CsvRow = Record<string, string>;

type CsvCache = {
	version: string;
	headers: string[];
	rows: CsvRow[];
	checkedAt: number;
};

const cache = new Map<string, CsvCache>();
const locks = new Map<string, Promise<void>>();
const VERSION_CHECK_TTL_MS = Number(process.env.CSV_VERSION_CHECK_TTL_MS ?? "5000");

export class CsvError extends Error {
	status: number;

	constructor(message: string, status = 400) {
		super(message);
		this.name = "CsvError";
		this.status = status;
	}
}

class CsvConflictError extends CsvError {
	constructor(message = "CSV was modified by another request.") {
		super(message, 409);
		this.name = "CsvConflictError";
	}
}

function errorStatus(error: unknown): number | undefined {
	return (error as { $metadata?: { httpStatusCode?: number } })?.$metadata
		?.httpStatusCode;
}

function isNotFound(error: unknown): boolean {
	const name = (error as { name?: string })?.name;
	return errorStatus(error) === 404 || name === "NotFound" || name === "NoSuchKey";
}

type CsvStorage = {
	name: string;
	getVersion(key: string): Promise<string>;
	readText(key: string): Promise<string>;
	writeText(
		key: string,
		content: string,
		expectedVersion?: string,
	): Promise<string>;
};

const fileStorage: CsvStorage = {
	name: "file",
	async getVersion(key) {
		const abs = path.resolve(process.cwd(), key);
		try {
			const stat = await fs.stat(abs);
			return `${stat.mtimeMs}:${stat.size}`;
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code === "ENOENT") {
				throw new CsvError(`CSV file not found: ${abs}`, 404);
			}
			throw error;
		}
	},
	async readText(key) {
		return fs.readFile(path.resolve(process.cwd(), key), "utf8");
	},
	async writeText(key, content) {
		await atomicWrite(path.resolve(process.cwd(), key), content);
		return fileStorage.getVersion(key);
	},
};

const r2Storage: CsvStorage = {
	name: "r2",
	async getVersion(key) {
		try {
			return await getCsvObjectVersion(key);
		} catch (error) {
			if (isNotFound(error)) {
				throw new CsvError(`CSV object not found in R2: ${key}`, 404);
			}
			throw error;
		}
	},
	async readText(key) {
		try {
			return await readCsvObject(key);
		} catch (error) {
			if (isNotFound(error)) {
				throw new CsvError(`CSV object not found in R2: ${key}`, 404);
			}
			throw error;
		}
	},
	async writeText(key, content, expectedVersion) {
		try {
			return await writeCsvObject(key, content, expectedVersion);
		} catch (error) {
			if (errorStatus(error) === 412) {
				throw new CsvConflictError();
			}
			if (isNotFound(error)) {
				throw new CsvError(`CSV object not found in R2: ${key}`, 404);
			}
			throw error;
		}
	},
};

function getStorage(): CsvStorage {
	const override = process.env.CSV_STORAGE?.trim().toLowerCase();
	if (override === "r2") return r2Storage;
	if (override === "file") return fileStorage;
	return process.env.VERCEL ? r2Storage : fileStorage;
}

function cacheKey(storage: CsvStorage, key: string) {
	return `${storage.name}:${key}`;
}

function normalizeNewlines(text: string) {
	return text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}

export function parseCsv(text: string): { headers: string[]; rows: CsvRow[] } {
	const input = text.replace(/^\uFEFF/, "");
	const records: string[][] = [];
	let row: string[] = [];
	let field = "";
	let quoted = false;

	for (let i = 0; i < input.length; i += 1) {
		const char = input[i];

		if (quoted) {
			if (char === '"') {
				if (input[i + 1] === '"') {
					field += '"';
					i += 1;
				} else {
					quoted = false;
				}
			} else {
				field += char;
			}
			continue;
		}

		if (char === '"') {
			quoted = true;
			continue;
		}

		if (char === ",") {
			row.push(field);
			field = "";
			continue;
		}

		if (char === "\n" || char === "\r") {
			if (char === "\r" && input[i + 1] === "\n") i += 1;
			row.push(field);
			field = "";
			const isEmpty = row.every((v) => v.trim() === "");
			if (!isEmpty) records.push(row);
			row = [];
			continue;
		}

		field += char;
	}

	if (quoted) {
		throw new CsvError("Malformed CSV: unterminated quoted field.");
	}

	if (field.length > 0 || row.length > 0) {
		row.push(field);
		const isEmpty = row.every((v) => v.trim() === "");
		if (!isEmpty) records.push(row);
	}

	if (records.length === 0) {
		return { headers: [], rows: [] };
	}

	const headers = records[0].map((h) => h.trim());
	if (headers.length === 0 || headers.some((h) => h === "")) {
		throw new CsvError("Malformed CSV: empty header name.");
	}

	const seen = new Set<string>();
	for (const h of headers) {
		if (seen.has(h)) {
			throw new CsvError(`Malformed CSV: duplicate header "${h}".`);
		}
		seen.add(h);
	}

	const rows = records.slice(1).map((values, index) => {
		if (values.length > headers.length) {
			throw new CsvError(
				`Malformed CSV: row ${index + 2} has ${values.length} columns, expected ${headers.length}.`,
			);
		}
		const record: CsvRow = {};
		for (let c = 0; c < headers.length; c += 1) {
			record[headers[c]] = values[c] ?? "";
		}
		return record;
	});

	return { headers, rows };
}

function escapeField(value: string) {
	const needsQuotes = /[",\n\r]/.test(value);
	if (!needsQuotes) return value;
	return `"${value.replace(/"/g, '""')}"`;
}

export function stringifyCsv(headers: string[], rows: CsvRow[]): string {
	const lines: string[] = [];
	lines.push(headers.map(escapeField).join(","));
	for (const row of rows) {
		lines.push(headers.map((h) => escapeField(row[h] ?? "")).join(","));
	}
	return `${lines.join("\n")}\n`;
}

async function readCache(key: string): Promise<CsvCache> {
	const storage = getStorage();
	const cacheId = cacheKey(storage, key);
	const cached = cache.get(cacheId);
	const now = Date.now();
	if (cached && now - cached.checkedAt < VERSION_CHECK_TTL_MS) {
		return cached;
	}
	const version = await storage.getVersion(key);

	if (cached && cached.version === version) {
		cached.checkedAt = now;
		return cached;
	}

	const text = normalizeNewlines(await storage.readText(key));
	const { headers, rows } = parseCsv(text);
	const next: CsvCache = { version, headers, rows, checkedAt: now };
	cache.set(cacheId, next);
	return next;
}

export async function readCsvFile(
	key: string,
	options: { mutable?: boolean } = {},
): Promise<{ headers: string[]; rows: CsvRow[] }> {
	const cached = await readCache(key);
	return {
		headers: cached.headers.slice(),
		rows: options.mutable ? cached.rows.map((r) => ({ ...r })) : cached.rows,
	};
}

async function atomicWrite(filePath: string, content: string) {
	const abs = path.resolve(filePath);
	const dir = path.dirname(abs);
	await fs.mkdir(dir, { recursive: true });
	const tmp = path.join(
		dir,
		`.${path.basename(abs)}.${process.pid}.${Date.now()}.tmp`,
	);
	const handle = await fs.open(tmp, "w");
	try {
		await handle.writeFile(content, "utf8");
		await handle.sync();
	} finally {
		await handle.close();
	}
	await fs.rename(tmp, abs);
	try {
		const dirHandle = await fs.open(dir, "r");
		try {
			await dirHandle.sync();
		} finally {
			await dirHandle.close();
		}
	} catch {
		// Directory fsync is not supported everywhere; rename already completed.
	}
}

export async function writeCsvFile(
	key: string,
	headers: string[],
	rows: CsvRow[],
): Promise<void> {
	const storage = getStorage();
	const cacheId = cacheKey(storage, key);
	const expectedVersion = cache.get(cacheId)?.version;
	const content = stringifyCsv(headers, rows);
	const version = await storage.writeText(key, content, expectedVersion);
	cache.set(cacheId, {
		version,
		headers: [...headers],
		rows: rows.map((r) => ({ ...r })),
		checkedAt: Date.now(),
	});
}

export async function withCsvLock<T>(
	key: string,
	fn: () => Promise<T>,
): Promise<T> {
	const lockKey = cacheKey(getStorage(), key);
	const previous = locks.get(lockKey) ?? Promise.resolve();
	let release!: () => void;
	const current = new Promise<void>((resolve) => {
		release = resolve;
	});
	const tail = previous.then(() => current);
	locks.set(lockKey, tail);

	await previous.catch(() => undefined);
	try {
		return await fn();
	} finally {
		release();
		if (locks.get(lockKey) === tail) {
			locks.delete(lockKey);
		}
	}
}

export type CsvMutationResult<T> = T & { rows?: CsvRow[]; headers?: string[] };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function withCsvMutation<T>(
	key: string,
	fn: () => Promise<CsvMutationResult<T> | void>,
): Promise<T> {
	const storage = getStorage();
	const cacheId = cacheKey(storage, key);
	const maxAttempts = 10;

	return withCsvLock(key, async () => {
		for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
			try {
				const result = (await fn()) as CsvMutationResult<T> | void;
				if (result && Array.isArray(result.rows)) {
					const headers =
						Array.isArray(result.headers) && result.headers.length > 0
							? result.headers
							: (cache.get(cacheId)?.headers ?? (await readCache(key)).headers);
					await writeCsvFile(key, headers, result.rows);
				}
				return result as T;
			} catch (error) {
				if (error instanceof CsvConflictError && attempt < maxAttempts) {
					cache.delete(cacheId);
					const backoffMs = Math.min(1500, 75 * attempt) + Math.floor(Math.random() * 125);
					await sleep(backoffMs);
					continue;
				}
				throw error;
			}
		}

		throw new CsvConflictError(
			"CSV update could not be applied due to concurrent changes.",
		);
	});
}

export function clearCsvCache(key?: string) {
	if (key) {
		cache.delete(`file:${key}`);
		cache.delete(`r2:${key}`);
		return;
	}
	cache.clear();
}
