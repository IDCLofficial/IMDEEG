import { promises as fs } from "node:fs";
import path from "node:path";

export type CsvRow = Record<string, string>;

type CsvCache = {
	mtimeMs: number;
	size: number;
	headers: string[];
	rows: CsvRow[];
};

const cache = new Map<string, CsvCache>();
const locks = new Map<string, Promise<void>>();

export class CsvError extends Error {
	status: number;

	constructor(message: string, status = 400) {
		super(message);
		this.name = "CsvError";
		this.status = status;
	}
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

async function readCache(filePath: string): Promise<CsvCache> {
	const abs = path.resolve(filePath);
	let stat;
	try {
		stat = await fs.stat(abs);
	} catch (error) {
		const err = error as NodeJS.ErrnoException;
		if (err.code === "ENOENT") {
			throw new CsvError(`CSV file not found: ${abs}`, 404);
		}
		throw error;
	}

	const cached = cache.get(abs);
	if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
		return cached;
	}

	const text = normalizeNewlines(await fs.readFile(abs, "utf8"));
	const { headers, rows } = parseCsv(text);
	const next: CsvCache = { mtimeMs: stat.mtimeMs, size: stat.size, headers, rows };
	cache.set(abs, next);
	return next;
}

export async function readCsvFile(
	filePath: string,
): Promise<{ headers: string[]; rows: CsvRow[] }> {
	const cached = await readCache(filePath);
	return {
		headers: [...cached.headers],
		rows: cached.rows.map((r) => ({ ...r })),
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
	filePath: string,
	headers: string[],
	rows: CsvRow[],
): Promise<void> {
	const abs = path.resolve(filePath);
	const content = stringifyCsv(headers, rows);
	await atomicWrite(abs, content);
	const stat = await fs.stat(abs);
	cache.set(abs, {
		mtimeMs: stat.mtimeMs,
		size: stat.size,
		headers: [...headers],
		rows: rows.map((r) => ({ ...r })),
	});
}

export async function withCsvLock<T>(
	filePath: string,
	fn: () => Promise<T>,
): Promise<T> {
	const abs = path.resolve(filePath);
	const previous = locks.get(abs) ?? Promise.resolve();
	let release!: () => void;
	const current = new Promise<void>((resolve) => {
		release = resolve;
	});
	const tail = previous.then(() => current);
	locks.set(abs, tail);

	await previous.catch(() => undefined);
	try {
		return await fn();
	} finally {
		release();
		if (locks.get(abs) === tail) {
			locks.delete(abs);
		}
	}
}

export function clearCsvCache(filePath?: string) {
	if (filePath) {
		cache.delete(path.resolve(filePath));
		return;
	}
	cache.clear();
}
