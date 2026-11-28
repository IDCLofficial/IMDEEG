// Usage: npm run db:migrate (reads NEXT_PUBLIC_DATABASE_URL from .env.local)

import { readFile } from "node:fs/promises";
import pg from "pg";

const { Client } = pg;

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;

if (!url) {
	console.error("DATABASE_URL is not set. Add it to .env.local first.");
	process.exit(1);
}

const client = new Client({
	connectionString: url,
	ssl: { rejectUnauthorized: false },
});

try {
	await client.connect();

	const raw = await readFile(
		new URL("../db/schema.sql", import.meta.url),
		"utf8",
	);

	const statements = raw
		.split("\n")
		.filter((line) => !line.trim().startsWith("--"))
		.join("\n")
		.split(";")
		.map((s) => s.trim())
		.filter(Boolean);

	for (const statement of statements) {
		await client.query(statement);
	}

	console.log(`Done. Ran ${statements.length} statements.`);
} catch (error) {
	console.error("Migration failed:", error);
	process.exitCode = 1;
} finally {
	await client.end();
}
