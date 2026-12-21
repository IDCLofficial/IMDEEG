#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { canonicalCourseName } from '../src/lib/courseStreams.ts';
import { withCsvMutation } from '../src/lib/csv.ts';
import { readRegistrationsCsv, REGISTRATIONS_CSV_KEY } from '../src/lib/registrationsCsv.ts';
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
const SPLIT_STREAMS = new Map([
	["Graphic Design", 6],
	["Graphics Design", 6],
	["Video & Photo Editing", 4],
	["Data Analysis", 3],
	["Computer Appreciation", 3],
	["AI Content Creation", 2],
]);
const SPLIT = new Set(SPLIT_STREAMS.keys());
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
	return s ? canonicalCourseName(s) : null;
}
function normCenter(v) {
	return clean(v).replace(/\s+/g, ' ').trim() || null;
}
function pickStream(course) { const count = SPLIT_STREAMS.get(course) || 2; return String(1 + Math.floor(Math.random() * count)); }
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
	out.completed_registration = true;
	const ts = normDate(src['Timestamp']);
	out.created_at = ts || new Date().toISOString();
	out.updated_at = out.created_at;
	out.cohort5_next_steps_email_sent_at = null;

	const course = out.selected_course || '';
	if (SPLIT.has(course)) { out.course_stream = pickStream(course); out.class_group = pickGroup(); }
	return out;
}

function reasonToSkip(mapped) {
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

function planImport(existingRows) {
	const existingNins = new Set(existingRows.map(row => normNin(row.nin)).filter(Boolean));
	const existingEmails = new Set(existingRows.map(row => normEmail(row.email)).filter(Boolean));
	const existingPhones = new Set(existingRows.map(row => normPhone(row.phone_number)).filter(Boolean));
	const existingBank = new Set(existingRows
		.filter(row => clean(row.bank_name) && clean(row.account_number))
		.map(row => `${clean(row.bank_name).toLowerCase()}|${digits(row.account_number) || clean(row.account_number)}`));
	const seenNin = new Set();
	const seenEmail = new Set();
	const seenPhone = new Set();
	const seenBank = new Set();
	const skipReasons = {};
	const conflicts = {
		ninInCsv: 0,
		emailInCsv: 0,
		phoneInCsv: 0,
		bankInCsv: 0,
		duplicateNinInFile: 0,
		duplicateEmailInFile: 0,
		duplicatePhoneInFile: 0,
		duplicateBankInFile: 0,
	};
	const insertable = [];

	for (const src of rawRows) {
		const mapped = mapRow(src);
		const reason = reasonToSkip(mapped);
		if (reason) {
			skipReasons[reason] = (skipReasons[reason] || 0) + 1;
			continue;
		}
		if (existingNins.has(mapped.nin)) { conflicts.ninInCsv++; continue; }
		if (seenNin.has(mapped.nin)) { conflicts.duplicateNinInFile++; continue; }
		const email = normEmail(mapped.email);
		const phone = normPhone(mapped.phone_number);
		const bankKey = (mapped.bank_name && mapped.account_number)
			? `${mapped.bank_name.toLowerCase().trim()}|${digits(mapped.account_number) || String(mapped.account_number).trim()}`
			: null;
		if (email && existingEmails.has(email)) { conflicts.emailInCsv++; continue; }
		if (phone && existingPhones.has(phone)) { conflicts.phoneInCsv++; continue; }
		if (bankKey && existingBank.has(bankKey)) { conflicts.bankInCsv++; continue; }
		if (email && seenEmail.has(email)) { conflicts.duplicateEmailInFile++; continue; }
		if (phone && seenPhone.has(phone)) { conflicts.duplicatePhoneInFile++; continue; }
		if (bankKey && seenBank.has(bankKey)) { conflicts.duplicateBankInFile++; continue; }

		seenNin.add(mapped.nin);
		if (email) seenEmail.add(email);
		if (phone) seenPhone.add(phone);
		if (bankKey) seenBank.add(bankKey);
		insertable.push(Object.fromEntries(
			CANONICAL.map(key => [key, mapped[key] == null ? '' : String(mapped[key])]),
		));
	}

	return { insertable, skipReasons, conflicts };
}

if (!APPLY) {
	const { rows } = await readRegistrationsCsv();
	const plan = planImport(rows);
	console.log(JSON.stringify({
		mode: 'DRY_RUN',
		storageKey: REGISTRATIONS_CSV_KEY,
		currentCsvRows: rows.length,
		sourceRows: rawRows.length,
		insertable: plan.insertable.length,
		skipped: rawRows.length - plan.insertable.length,
		skipReasons: plan.skipReasons,
		conflicts: plan.conflicts,
	}, null, 2));
} else {
	let summary;
	await withCsvMutation(REGISTRATIONS_CSV_KEY, async () => {
		const { rows } = await readRegistrationsCsv();
		const plan = planImport(rows);
		summary = {
			storageKey: REGISTRATIONS_CSV_KEY,
			currentCsvRows: rows.length,
			sourceRows: rawRows.length,
			inserted: plan.insertable.length,
			skipped: rawRows.length - plan.insertable.length,
			skipReasons: plan.skipReasons,
			conflicts: plan.conflicts,
		};
		if (plan.insertable.length === 0) return;
		return { rows: [...rows, ...plan.insertable] };
	});
	console.log(JSON.stringify({ mode: 'APPLY', ...summary }, null, 2));
}
