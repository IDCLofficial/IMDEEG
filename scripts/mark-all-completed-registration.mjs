#!/usr/bin/env node
import pg from "pg";

const { Pool } = pg;
const APPLY = process.argv.includes("--apply");
const conn = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.DATABASE_URL;

if (!conn) {
	console.error("No DB connection string (NEXT_PUBLIC_SUPABASE_URL/DATABASE_URL)");
	process.exit(2);
}

const pool = new Pool({ connectionString: conn, ssl: false });
const client = await pool.connect();

try {
	const before = await client.query(
		`SELECT count(*)::int AS total,
			count(*) FILTER (WHERE completed_registration)::int AS completed_true,
			count(*) FILTER (WHERE NOT completed_registration)::int AS completed_false
		 FROM registrations`,
	);
	console.log(JSON.stringify({ mode: APPLY ? "APPLY" : "DRY_RUN", before: before.rows[0] }, null, 2));

	if (!APPLY) {
		client.release();
		await pool.end();
		process.exit(0);
	}

	await client.query("BEGIN");
	const res = await client.query(
		`UPDATE registrations
		 SET completed_registration = TRUE, updated_at = now()
		 WHERE completed_registration = FALSE`,
	);
	const after = await client.query(
		`SELECT count(*)::int AS total,
			count(*) FILTER (WHERE completed_registration)::int AS completed_true,
			count(*) FILTER (WHERE NOT completed_registration)::int AS completed_false
		 FROM registrations`,
	);
	await client.query("COMMIT");
	console.log(JSON.stringify({ updated: res.rowCount, after: after.rows[0] }, null, 2));
} catch (e) {
	try {
		await client.query("ROLLBACK");
	} catch {}
	console.error("FAILED, rolled back");
	console.error(e && e.stack ? e.stack : e);
	process.exit(1);
} finally {
	client.release();
	await pool.end();
}
