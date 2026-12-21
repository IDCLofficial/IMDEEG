#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import pg from 'pg';

const { Pool } = pg;

const ROOT = process.cwd();
const PUBLIC_CSV = path.join(ROOT, 'data/public_registrations.csv');
const APPLY = process.argv.includes('--apply');

const CANONICAL = [
	"id","full_name","phone_number","email","gender","age_bracket","marital_status","state_of_origin","nin","imssbn",
	"local_government","town","ward","polling_unit","residential_address","selected_course","course_stream","class_group","selected_center","time_frame",
	"has_disability","disability_type","bank_name","account_number","highest_qualification","course_of_study","institution","digital_skills","nok_name","nok_phone",
	"nok_nin","nok_relationship","status","is_active","email_confirmed","completed_registration","created_at","updated_at","cohort5_next_steps_email_sent_at",
];

const SPLIT_STREAMS = new Map([
	["Graphic Design", 6],
	["Graphics Design", 6],
	["Video & Photo Editing", 4],
	["Data Analysis", 3],
	["Computer Appreciation", 3],
	["AI Content Creation", 2],
]);
const SPLIT = new Set(SPLIT_STREAMS.keys());

function parseCsv(text) {
	const rows = []; let row = []; let field = ''; let i = 0; let inQ = false;
	if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
	while (i < text.length) {
		const c = text[i];
		if (inQ) {
			if (c === '"') { if (text[i + 1] === '"') { field += '"'; i += 2; continue; } inQ = false; i++; continue; }
			field += c; i++; continue;
		}
		if (c === '"') { inQ = true; i++; continue; }
		if (c === ',') { row.push(field); field = ''; i++; continue; }
		if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; i++; continue; }
		if (c === '\r') { i++; continue; }
		field += c; i++;
	}
	if (field.length > 0 || row.length > 0) { row.push(field); rows.push(row); }
	const headers = rows.shift() || [];
	return rows.filter(r => r.some(v => v !== '')).map(r => {
		const o = {}; headers.forEach((h, idx) => { o[h] = r[idx] ?? ''; }); return o;
	});
}

function normStr(v) { return String(v ?? '').trim(); }
function normBool(v, fallback = false) {
	const s = normStr(v).toLowerCase();
	if (['t', 'true', '1', 'yes'].includes(s)) return true;
	if (['f', 'false', '0', 'no'].includes(s)) return false;
	if (s === '') return fallback;
	return fallback;
}
function normDate(v) {
	const s = normStr(v); if (!s) return null;
	const d = new Date(s); return Number.isNaN(d.getTime()) ? null : d.toISOString();
}
function normEmail(v) { const s = normStr(v).toLowerCase(); return s || null; }
function normPhone(v) {
	let digits = normStr(v).replace(/[^0-9]/g, '');
	if (digits.startsWith('234')) digits = '0' + digits.slice(3);
	return digits || null;
}
function pickStream(course) { const count = SPLIT_STREAMS.get(course) || 2; return String(1 + Math.floor(Math.random() * count)); }
function pickGroup() { return ['A', 'B', 'C'][Math.floor(Math.random() * 3)]; }

function mapRow(src) {
	const out = {};
	for (const k of CANONICAL) out[k] = null;
	for (const k of CANONICAL) if (Object.prototype.hasOwnProperty.call(src, k)) out[k] = normStr(src[k]) || null;

	out.id = normStr(src.id) || randomUUID();
	out.created_at = normDate(src.created_at) || new Date().toISOString();
	out.updated_at = normDate(src.updated_at) || out.created_at;
	out.status = normStr(src.status) || 'pending';
	out.is_active = normBool(src.is_active, true);
	out.email_confirmed = normBool(src.email_confirmed, false);
	out.completed_registration = true;
	out.time_frame = normStr(src.time_frame) || 'Intermediate: 4-12 weeks';
	out.has_disability = normStr(src.has_disability) || 'No';
	out.nin = normStr(src.nin) || null;
	out.nok_nin = normStr(src.nok_nin) || null;
	out.cohort5_next_steps_email_sent_at = normDate(src.cohort5_next_steps_email_sent_at);
	out.email = normEmail(src.email);
	out.phone_number = normStr(src.phone_number) || null;

	for (const k of CANONICAL) if (out[k] === '') out[k] = null;
	// re-apply typed fields after blanking
	out.is_active = normBool(src.is_active, true);
	out.email_confirmed = normBool(src.email_confirmed, false);
	out.completed_registration = true;
	out.created_at = normDate(src.created_at) || new Date().toISOString();
	out.updated_at = normDate(src.updated_at) || out.created_at;
	out.cohort5_next_steps_email_sent_at = normDate(src.cohort5_next_steps_email_sent_at);
	out.email = normEmail(src.email);

	const course = normStr(out.selected_course);
	if (SPLIT.has(course)) {
		out.course_stream = normStr(src.course_stream) || pickStream(course);
		out.class_group = normStr(src.class_group) || pickGroup();
	} else {
		out.course_stream = normStr(src.course_stream) || null;
		out.class_group = normStr(src.class_group) || null;
	}
	return out;
}

const pub = parseCsv(fs.readFileSync(PUBLIC_CSV, 'utf8'));

const conn = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.DATABASE_URL;
if (!conn) { console.error('No DB connection string (NEXT_PUBLIC_SUPABASE_URL/DATABASE_URL)'); process.exit(2); }
const pool = new Pool({ connectionString: conn, ssl: false });
const client = await pool.connect();

try {
	const dbRes = await client.query(`
		SELECT id::text, nin, lower(btrim(email)) AS email,
			CASE WHEN regexp_replace(phone_number, '[^0-9]', '', 'g') LIKE '234%'
				THEN '0' || substr(regexp_replace(phone_number, '[^0-9]', '', 'g'), 4)
				ELSE regexp_replace(phone_number, '[^0-9]', '', 'g') END AS phone
		FROM registrations`);
	const dbNins = new Set();
	const dbIds = new Set();
	const dbEmails = new Set();
	const dbPhones = new Set();
	for (const r of dbRes.rows) {
		if (r.nin) dbNins.add(normStr(r.nin));
		if (r.id) dbIds.add(normStr(r.id));
		if (r.email) dbEmails.add(normStr(r.email).toLowerCase());
		if (r.phone) dbPhones.add(normStr(r.phone));
	}

	const missing = [];
	const skippedSameNinDiffId = [];
	const skippedIdConflict = [];
	const skippedBothExist = [];
	for (const r of pub) {
		const nin = normStr(r.nin); const id = normStr(r.id);
		if (!nin || !id) continue;
		const ninExists = dbNins.has(nin);
		const idExists = dbIds.has(id);
		if (!ninExists && !idExists) { missing.push(r); continue; }
		if (ninExists && !idExists) { skippedSameNinDiffId.push(r); continue; }
		if (!ninExists && idExists) { skippedIdConflict.push(r); continue; }
		skippedBothExist.push(r);
	}

	const emailConf = [];
	const phoneConf = [];
	const safe = [];
	for (const r of missing) {
		const email = normEmail(r.email);
		const phone = normPhone(r.phone_number);
		const e = email && dbEmails.has(email);
		const p = phone && dbPhones.has(phone);
		if (e || p) {
			if (e) emailConf.push({ nin: r.nin, email, id: r.id, name: r.full_name, phone: r.phone_number });
			if (p && !e) phoneConf.push({ nin: r.nin, phone, id: r.id, name: r.full_name, email: r.email });
			continue;
		}
		safe.push(r);
	}

	const seenNin = new Set(); const seenId = new Set(); const deduped = [];
	for (const r of safe) {
		const nin = normStr(r.nin); const id = normStr(r.id);
		if (seenNin.has(nin) || seenId.has(id)) continue;
		seenNin.add(nin); seenId.add(id); deduped.push(r);
	}

	const summary = {
		mode: APPLY ? 'APPLY' : 'DRY_RUN',
		publicRows: pub.length,
		dbRows: dbRes.rows.length,
		missingByNinAndId: missing.length,
		skippedSameNinDiffId: skippedSameNinDiffId.length,
		skippedIdConflictDifferentNin: skippedIdConflict.length,
		skippedBothExist: skippedBothExist.length,
		excludedEmailConflict: emailConf.length,
		excludedPhoneOnlyConflict: phoneConf.length,
		insertableSafe: deduped.length,
		idConflictSamples: skippedIdConflict.slice(0, 5).map(r => ({ id: r.id, nin: r.nin, name: r.full_name })),
		emailConflictSamples: emailConf.slice(0, 8),
		phoneConflictSamples: phoneConf.slice(0, 8),
		sampleInsert: deduped.slice(0, 3).map(r => ({ id: r.id, nin: r.nin, name: r.full_name, course: r.selected_course, created_at: r.created_at })),
	};
	console.log(JSON.stringify(summary, null, 2));

	if (!APPLY) {
		await pool.end();
		process.exit(0);
	}

	await client.query('BEGIN');
	const cols = CANONICAL.map(c => `"${c}" text`).join(',');
	await client.query(`CREATE TEMP TABLE _public_import (${cols}) ON COMMIT DROP`);
	const batchSize = 500;
	for (let i = 0; i < deduped.length; i += batchSize) {
		const batch = deduped.slice(i, i + batchSize).map(mapRow);
		const values = [];
		const params = [];
		batch.forEach((row, ri) => {
			const ph = CANONICAL.map((_, ci) => `$${ri * CANONICAL.length + ci + 1}`);
			values.push(`(${ph})`);
			for (const c of CANONICAL) params.push(row[c] === undefined ? null : row[c]);
		});
		await client.query(`INSERT INTO _public_import (${CANONICAL.map(c => `"${c}"`).join(',')}) VALUES ${values.join(',')}`, params);
	}

	const insertSql = `
		INSERT INTO registrations (${CANONICAL.map(c => `"${c}"`).join(',')})
		SELECT
			"id"::uuid,
			"full_name","phone_number",NULLIF("email",''),"gender","age_bracket","marital_status","state_of_origin","nin","imssbn",
			"local_government","town","ward","polling_unit","residential_address","selected_course",NULLIF("course_stream",''),NULLIF("class_group",''),"selected_center","time_frame",
			"has_disability","disability_type","bank_name","account_number","highest_qualification","course_of_study","institution","digital_skills","nok_name","nok_phone",
			NULLIF("nok_nin",''),"nok_relationship","status",
			COALESCE(NULLIF("is_active",''),'true')::boolean,
			COALESCE(NULLIF("email_confirmed",''),'false')::boolean,
			COALESCE(NULLIF("completed_registration",''),'false')::boolean,
			"created_at"::timestamptz,"updated_at"::timestamptz,
			NULLIF("cohort5_next_steps_email_sent_at",'')::timestamptz
		FROM _public_import p
		WHERE NOT EXISTS (SELECT 1 FROM registrations r WHERE r.nin = p.nin)
		  AND NOT EXISTS (SELECT 1 FROM registrations r WHERE r.id = p.id::uuid)
		  AND NOT EXISTS (SELECT 1 FROM registrations r WHERE lower(btrim(r.email)) = lower(btrim(p.email)) AND btrim(p.email) <> '')
		  AND NOT EXISTS (
			SELECT 1 FROM registrations r
			WHERE (CASE WHEN regexp_replace(r.phone_number, '[^0-9]', '', 'g') LIKE '234%'
				THEN '0' || substr(regexp_replace(r.phone_number, '[^0-9]', '', 'g'), 4)
				ELSE regexp_replace(r.phone_number, '[^0-9]', '', 'g') END)
			= (CASE WHEN regexp_replace(p.phone_number, '[^0-9]', '', 'g') LIKE '234%'
				THEN '0' || substr(regexp_replace(p.phone_number, '[^0-9]', '', 'g'), 4)
				ELSE regexp_replace(p.phone_number, '[^0-9]', '', 'g') END)
			AND btrim(p.phone_number) <> ''
		  )
		ON CONFLICT DO NOTHING
		RETURNING id`;
	const res = await client.query(insertSql);
	await client.query('COMMIT');
	console.log(JSON.stringify({ inserted: res.rowCount }, null, 2));
} catch (e) {
	try { await client.query('ROLLBACK'); } catch {}
	console.error('IMPORT FAILED, rolled back');
	console.error(e && e.stack ? e.stack : e);
	process.exit(1);
} finally {
	client.release();
	await pool.end();
}
