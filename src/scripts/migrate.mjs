// Usage: npm run db:migrate (reads DATABASE_URL from .env.local)

import { readFile } from "node:fs/promises";
import pg from "pg";

const { Client } = pg;

const url = process.env.DATABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;

if (!url) {
	console.error("DATABASE_URL is not set. Add it to .env.local first.");
	process.exit(1);
}

const client = new Client({
	connectionString: url,
	ssl: false,
});

try {
	await client.connect();

	const files = [
		new URL("../db/schema.sql", import.meta.url),
		new URL("../db/migrations/add-nin-normalized-lookup-index.sql", import.meta.url),
		new URL("../db/migrations/drop-imssbn-constraint.sql", import.meta.url),
		new URL("../db/migrations/add-graphic-design-streams.sql", import.meta.url),
		new URL("../db/migrations/add-video-photo-editing-streams.sql", import.meta.url),
	];

	let total = 0;
	for (const file of files) {
		const raw = await readFile(file, "utf8");
		const statements = raw
			.split("\n")
			.filter((line) => !line.trim().startsWith("--"))
			.map((line) => line.replace(/\s+--.*$/, ""))
			.join("\n")
			.split(";")
			.map((s) => s.trim())
			.filter(Boolean);

		for (const statement of statements) {
			await client.query(statement);
		}
		total += statements.length;
	}

	console.log(`Done. Ran ${total} statements.`);
} catch (error) {
	console.error("Migration failed:", error);
	process.exitCode = 1;
} finally {
	await client.end();
}
