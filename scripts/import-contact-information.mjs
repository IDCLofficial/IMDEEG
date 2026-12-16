#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import pg from 'pg';

const { Pool } = pg;
const ROOT = process.cwd();
const fileArgIdx = process.argv.indexOf('--file');
const CSV = fileArgIdx >= 0 && process.argv[fileArgIdx + 1]
	? path.resolve(ROOT, process.argv[fileArgIdx + 1])
	: path.join(ROOT, 'data/Contact Information.csv');
const APPLY = process.argv.includes('--apply');
const ALLOW_MISSING_LOCATION = process.argv.includes('--allow-missing-location');

const CANONICAL = [
	"id","full_name","phone_number","email","gender","age_bracket","marital_status","state_of_origin","nin","imssbn",
	"local_government","town","ward","polling_unit","residential_address","selected_course","course_stream","class_group","selected_center","time_frame",
	"has_disability","disability_type","bank_name","account_number","highest_qualification","course_of_study","institution","digital_skills","nok_name","nok_phone",
	"nok_nin","nok_relationship","status","is_active","email_confirmed","completed_registration","created_at","updated_at","cohort5_next_steps_email_sent_at",
];
const SPLIT = new Set(["Graphic Design", "Video & Photo Editing"]);
const VALID_AGES = new Set(["15-19","20-24","25-29","30-34","35-39","40-44","45 and above"]);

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
	return rows.filter(r => r.some(v => String(v).trim() !== '')).map(r => {
		const o = {}; headers.forEach((h, idx) => { o[String(h).trim()] = r[idx] ?? ''; }); return o;
	});
}

function clean(v) {
	return String(v ?? '')
		.trim()
		.replace(/^"+|"+$/g, '')
		.replace(/,+$/g, '')
		.replace(/"+$/g, '')
		.trim();
}
function digits(v) { return clean(v).replace(/\D/g, ''); }
function normEmail(v) { const s = clean(v).toLowerCase(); return s || null; }
function normPhone(v) {
	let d = digits(v);
	if (d.startsWith('234') && d.length === 13) d = '0' + d.slice(3);
	return d || null;
}
function normNin(v) {
	const d = digits(v);
	return /^\d{11}$/.test(d) ? d : null;
}
function normAge(v) {
	const s = clean(v).replace(/\s+/g, ' ').trim();
	if (VALID_AGES.has(s)) return s;
	// common variants
	const m = s.match(/(\d{2})\s*-\s*(\d{2})/);
	if (m) { const cand = `${m[1]}-${m[2]}`; if (VALID_AGES.has(cand)) return cand; }
	if (/45/.test(s) && /above/i.test(s)) return '45 and above';
	return null;
}
function normGender(v) {
	const s = clean(v).toLowerCase();
	if (s === 'male' || s === 'm') return 'Male';
	if (s === 'female' || s === 'f') return 'Female';
	return null;
}
function normCourse(v) {
	const s = clean(v).replace(/\s+/g, ' ').trim();
	return s || null;
}
function normCenter(v) {
	return clean(v).replace(/\s+/g, ' ').trim() || null;
}
function pickStream() { return Math.random() < 0.5 ? '1' : '2'; }
function pickGroup() { return ['A', 'B', 'C'][Math.floor(Math.random() * 3)]; }
function normDate(v) {
	const s = clean(v); if (!s) return null;
	// format like 2026/12/11 8:46:52 AM GMT+1
	const d = new Date(s.replace(/\//g, '-').replace(' GMT+1',' +01:00'));
	if (!Number.isNaN(d.getTime())) return d.toISOString();
	const d2 = new Date(s);
	return Number.isNaN(d2.getTime()) ? null : d2.toISOString();
}

function mapRow(src) {
	const out = {};
	for (const k of CANONICAL) out[k] = null;

	const rawName = clean(src['Full name as on NIN']);
	const rawNin = clean(src['NIN']);
	let nin = normNin(rawNin);
	let fullName = rawName;
	// fix swapped name/nin
	if (!nin && normNin(rawName)) {
		nin = normNin(rawName);
		// can't recover name; leave as-is
	}
	if (normNin(rawName) && normNin(rawName) === nin) {
		// name is just the NIN; unusable as name
		fullName = '';
	}

	out.id = randomUUID();
	out.full_name = fullName || null;
	out.phone_number = normPhone(src['Phone number']);
	out.email = normEmail(src['Email']);
	out.gender = normGender(src['Gender']);
	out.age_bracket = normAge(src['Age']);
	out.marital_status = null;
	out.state_of_origin = 'Imo';
	out.nin = nin;
	out.imssbn = null;
	out.local_government = clean(src['LGA']) || (ALLOW_MISSING_LOCATION ? 'Unknown' : null);
	out.town = clean(src['Town']) || (ALLOW_MISSING_LOCATION ? 'Unknown' : null);
	out.ward = clean(src['Ward']) || (ALLOW_MISSING_LOCATION ? 'Unknown' : null);
	out.polling_unit = clean(src['Polling Unit']) || null;
	out.residential_address = clean(src['Address']) || null;
	out.selected_course = normCourse(src['Course']);
	out.selected_center = normCenter(src['Center']);
	out.time_frame = 'Intermediate: 4-12 weeks';
	out.has_disability = 'No';
	out.disability_type = null;
	out.bank_name = clean(src['Bank name']) || null;
	out.account_number = digits(src['Account number']) || clean(src['Account number']) || null;
	out.highest_qualification = null;
	out.course_of_study = null;
	out.institution = null;
	out.digital_skills = null;
	out.nok_name = null;
	out.nok_phone = null;
	out.nok_nin = null;
	out.nok_relationship = null;
	out.status = 'pending';
	out.is_active = true;
	out.email_confirmed = false;
	out.completed_registration = false;
	const ts = normDate(src['Timestamp']);
	out.created_at = ts || new Date().toISOString();
	out.updated_at = out.created_at;
	out.cohort5_next_steps_email_sent_at = null;

	const course = out.selected_course || '';
	if (SPLIT.has(course)) { out.course_stream = pickStream(); out.class_group = pickGroup(); }
	return out;
}

function reasonToSkip(row, mapped) {
	if (!mapped.nin) return 'invalid_or_missing_nin';
	if (!mapped.full_name) return 'missing_full_name';
	if (!mapped.email) return 'missing_email';
	if (!mapped.phone_number) return 'missing_phone_number';
	if (!mapped.gender) return 'missing_or_invalid_gender';
	if (!mapped.age_bracket) return 'missing_or_invalid_age';
	if (!ALLOW_MISSING_LOCATION) {
		if (!mapped.local_government) return 'missing_lga';
		if (!mapped.town) return 'missing_town';
		if (!mapped.ward) return 'missing_ward';
	}
	if (!mapped.selected_course) return 'missing_course';
	if (!mapped.selected_center) return 'missing_center';
	return null;
}

const rawRows = parseCsv(fs.readFileSync(CSV, 'utf8'));

const conn = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.DATABASE_URL;
if (!conn) { console.error('No DB connection string'); process.exit(2); }
const pool = new Pool({ connectionString: conn, ssl: false });
const client = await pool.connect();

try {
	const dbRes = await client.query(`
		SELECT id::text, nin, lower(btrim(email)) AS email,
			CASE WHEN regexp_replace(phone_number, '[^0-9]', '', 'g') LIKE '234%'
				THEN '0' || substr(regexp_replace(phone_number, '[^0-9]', '', 'g'), 4)
				ELSE regexp_replace(phone_number, '[^0-9]', '', 'g') END AS phone,
			lower(btrim(bank_name)) as bank_name, btrim(account_number) as account_number
		FROM registrations`);
	const dbNins = new Set(); const dbIds = new Set(); const dbEmails = new Set(); const dbPhones = new Set(); const dbBank = new Set();
	for (const r of dbRes.rows) {
		if (r.nin) dbNins.add(clean(r.nin));
		if (r.id) dbIds.add(clean(r.id));
		if (r.email) dbEmails.add(clean(r.email).toLowerCase());
		if (r.phone) dbPhones.add(clean(r.phone));
		if (r.bank_name && r.account_number) dbBank.add(`${r.bank_name}|${r.account_number}`);
	}

	const seenNin = new Set();
	const seenEmail = new Set();
	const seenPhone = new Set();
	const seenBank = new Set();
	const skipReasons = {};
	const conflicts = { ninInDb:0, emailInDb:0, phoneInDb:0, bankInDb:0, dupNinInFile:0, dupEmailInFile:0, dupPhoneInFile:0, dupBankInFile:0 };
	const insertable = [];
	const skipped = [];

	for (const src of rawRows) {
		const mapped = mapRow(src);
		const reason = reasonToSkip(src, mapped);
		if (reason) { skipReasons[reason] = (skipReasons[reason]||0)+1; skipped.push({reason, nin:mapped.nin, name:mapped.full_name, email:mapped.email, rawNin:clean(src['NIN']), rawName:clean(src['Full name as on NIN'])}); continue; }
		if (dbNins.has(mapped.nin)) { conflicts.ninInDb++; skipped.push({reason:'nin_exists_in_db', nin:mapped.nin, name:mapped.full_name}); continue; }
		if (seenNin.has(mapped.nin)) { conflicts.dupNinInFile++; skipped.push({reason:'duplicate_nin_in_file', nin:mapped.nin, name:mapped.full_name}); continue; }
		const email = (mapped.email||'').toLowerCase();
		const phone = mapped.phone_number||'';
		const bankKey = (mapped.bank_name && mapped.account_number) ? `${mapped.bank_name.toLowerCase().trim()}|${String(mapped.account_number).trim()}` : null;
		if (email && dbEmails.has(email)) { conflicts.emailInDb++; skipped.push({reason:'email_exists_in_db', nin:mapped.nin, email}); continue; }
		if (phone && dbPhones.has(phone)) { conflicts.phoneInDb++; skipped.push({reason:'phone_exists_in_db', nin:mapped.nin, phone}); continue; }
		if (bankKey && dbBank.has(bankKey)) { conflicts.bankInDb++; skipped.push({reason:'bank_account_exists_in_db', nin:mapped.nin, bankKey}); continue; }
		if (email && seenEmail.has(email)) { conflicts.dupEmailInFile++; skipped.push({reason:'duplicate_email_in_file', nin:mapped.nin, email}); continue; }
		if (phone && seenPhone.has(phone)) { conflicts.dupPhoneInFile++; skipped.push({reason:'duplicate_phone_in_file', nin:mapped.nin, phone}); continue; }
		if (bankKey && seenBank.has(bankKey)) { conflicts.dupBankInFile++; skipped.push({reason:'duplicate_bank_in_file', nin:mapped.nin, bankKey}); continue; }

		seenNin.add(mapped.nin);
		if (email) seenEmail.add(email);
		if (phone) seenPhone.add(phone);
		if (bankKey) seenBank.add(bankKey);
		insertable.push(mapped);
	}

	const summary = {
		mode: APPLY ? 'APPLY' : 'DRY_RUN',
		allowMissingLocation: ALLOW_MISSING_LOCATION,
		sourceRows: rawRows.length,
		dbRows: dbRes.rows.length,
		insertable: insertable.length,
		skipped: skipped.length,
		skipReasons,
		conflicts,
		sampleInsert: insertable.slice(0,5).map(r=>({nin:r.nin,name:r.full_name,email:r.email,phone:r.phone_number,course:r.selected_course,center:r.selected_center,created_at:r.created_at})),
		sampleSkipped: skipped.slice(0,15),
	};
	console.log(JSON.stringify(summary, null, 2));

	if (!APPLY) { client.release(); await pool.end(); process.exit(0); }

	await client.query('BEGIN');
	const cols = CANONICAL.map(c => `"${c}" text`).join(',');
	await client.query(`CREATE TEMP TABLE _contact_import (${cols}) ON COMMIT DROP`);
	const batchSize = 500;
	for (let i = 0; i < insertable.length; i += batchSize) {
		const batch = insertable.slice(i, i + batchSize);
		const values = []; const params = [];
		batch.forEach((row, ri) => {
			const ph = CANONICAL.map((_, ci) => `$${ri * CANONICAL.length + ci + 1}`);
			values.push(`(${ph})`);
			for (const c of CANONICAL) {
				const v = row[c];
				params.push(v === undefined || v === null ? null : String(v));
			}
		});
		await client.query(`INSERT INTO _contact_import (${CANONICAL.map(c=>`"${c}"`).join(',')}) VALUES ${values.join(',')}`, params);
	}

	const insertSql = `
		INSERT INTO registrations (${CANONICAL.map(c=>`"${c}"`).join(',')})
		SELECT
			"id"::uuid,
			"full_name","phone_number",NULLIF("email",''),"gender","age_bracket","marital_status","state_of_origin","nin",NULLIF("imssbn",''),
			"local_government","town","ward","polling_unit","residential_address","selected_course",NULLIF("course_stream",''),NULLIF("class_group",''),"selected_center","time_frame",
			"has_disability","disability_type","bank_name","account_number","highest_qualification","course_of_study","institution","digital_skills","nok_name","nok_phone",
			NULLIF("nok_nin",''),"nok_relationship","status",
			COALESCE(NULLIF("is_active",''),'true')::boolean,
			COALESCE(NULLIF("email_confirmed",''),'false')::boolean,
			COALESCE(NULLIF("completed_registration",''),'false')::boolean,
			"created_at"::timestamptz,"updated_at"::timestamptz,
			NULLIF("cohort5_next_steps_email_sent_at",'')::timestamptz
		FROM _contact_import p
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
