#!/usr/bin/env node
import { Resend } from "resend";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import {
	SKILLUP_COHORT5_WHATSAPP_NOTICE_SUBJECT,
	buildSkillUpCohort5WhatsAppNoticeHtml,
	buildSkillUpCohort5WhatsAppNoticeText,
} from "../src/lib/email/skillup-cohort5-whatsapp-notice";
import { getFirstName, maskEmail } from "../src/lib/email/format";
import {
	countBroadcastRemaining,
	getBroadcastCounts,
	getBroadcastFirstAny,
	getBroadcastRecipients,
} from "../src/lib/registrationStore";

const CAMPAIGN = "skillup-cohort5-whatsapp-notice-2026-12";
const DEFAULT_LIMIT = 500;
const MAX_LIMIT = 1000;
const BATCH_SIZE = 100;
const BATCH_DELAY_MS = 500;
const MAX_RETRIES = 4;
const LEDGER_DIR = path.join("data", "email-runs");
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type RecipientRow = {
	id: string;
	full_name: string;
	email: string;
	created_at: string | Date;
};

type Cursor = {
	createdAt: string;
	id: string;
};

type Failure = {
	email: string;
	reason: string;
};

type Ledger = {
	campaign: string;
	startedAt: string;
	updatedAt: string;
	sent: number;
	failed: number;
	failures: Failure[];
	nextCursor: Cursor | null;
	done: boolean;
};

type Options = {
	send: boolean;
	limit: number;
	maxRequests: number;
	test: string | null;
	resume: string | null;
	force: boolean;
	help: boolean;
};

const HELP = `Send the SkillUp Imo Cohort 5 WhatsApp/CBT notice.

Usage:
  node --env-file=.env.local --import tsx scripts/send-skillup-cohort5-whatsapp-notice.ts [options]

Options:
  --send                Deliver the emails (default is a read-only preview).
  --limit <n>           Recipients per page, 1-${MAX_LIMIT} (default: ${DEFAULT_LIMIT}).
  --max-requests <n>    Stop after n recipient pages.
  --test <email>        Send one real email to <email> and exit.
  --resume <ledger>     Continue a previous run from its ledger file.
  --force               Start a new run even if a previous ledger exists.
  --help                Show this message.`;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const toIsoString = (value: string | Date) => {
	const date = value instanceof Date ? value : new Date(value);
	if (Number.isNaN(date.getTime())) throw new Error("Invalid registration date");
	return date.toISOString();
};

function fail(message: string, code = 1): never {
	console.error(`\n✖ ${message}`);
	process.exit(code);
}

function formatCount(value: number) {
	return Number(value ?? 0).toLocaleString("en-US");
}

function parseArgs(argv: string[]): Options {
	const options: Options = {
		send: false,
		limit: DEFAULT_LIMIT,
		maxRequests: Infinity,
		test: null,
		resume: null,
		force: false,
		help: false,
	};

	for (let index = 0; index < argv.length; index += 1) {
		const arg = argv[index];
		const nextValue = () => {
			const value = argv[index + 1];
			if (value === undefined || value.startsWith("--")) {
				fail(`Missing value for ${arg}.`, 2);
			}
			index += 1;
			return value;
		};

		switch (arg) {
			case "--send":
				options.send = true;
				break;
			case "--limit":
				options.limit = Number(nextValue());
				break;
			case "--max-requests":
				options.maxRequests = Number(nextValue());
				break;
			case "--test":
				options.test = nextValue().trim();
				break;
			case "--resume":
				options.resume = nextValue().trim();
				break;
			case "--force":
				options.force = true;
				break;
			case "--help":
			case "-h":
				options.help = true;
				break;
			default:
				fail(`Unknown option: ${arg}\n\n${HELP}`, 2);
		}
	}

	return options;
}

function resolveConfig(options: Options) {
	const apiKey = process.env.RESEND_API_KEY?.trim() || "";
	const from =
		process.env.EMAIL_FROM?.trim() ||
		"SkillUp Imo <no-reply@mdeeg.im.gov.ng>";
	const replyTo =
		process.env.EMAIL_REPLY_TO?.trim() || "contact@mdeeg.im.gov.ng";

	if ((options.send || options.test) && !apiKey) {
		fail("No Resend API key. Set RESEND_API_KEY in .env.local.", 2);
	}
	if (!Number.isFinite(options.limit) || options.limit < 1) {
		fail("--limit must be a positive number.", 2);
	}
	if (options.limit > MAX_LIMIT) {
		console.warn(`--limit capped at ${MAX_LIMIT}.`);
		options.limit = MAX_LIMIT;
	}
	if (
		options.maxRequests !== Infinity &&
		(!Number.isFinite(options.maxRequests) || options.maxRequests < 1)
	) {
		fail("--max-requests must be a positive number.", 2);
	}
	if (options.test && !EMAIL_PATTERN.test(options.test)) {
		fail("--test must be a valid email address.", 2);
	}

	return {
		apiKey,
		from,
		replyTo,
		limit: Math.floor(options.limit),
		maxRequests: Number.isFinite(options.maxRequests)
			? Math.floor(options.maxRequests)
			: Infinity,
	};
}

function emailPayload(row: RecipientRow, config: ReturnType<typeof resolveConfig>) {
	const firstName = getFirstName(row.full_name);
	return {
		from: config.from,
		to: row.email.trim(),
		subject: SKILLUP_COHORT5_WHATSAPP_NOTICE_SUBJECT,
		html: buildSkillUpCohort5WhatsAppNoticeHtml({ firstName }),
		text: buildSkillUpCohort5WhatsAppNoticeText({ firstName }),
		replyTo: config.replyTo,
		tags: [{ name: "campaign", value: CAMPAIGN }],
	};
}

async function sendBatch(
	resend: Resend,
	payloads: ReturnType<typeof emailPayload>[],
	idempotencyKey: string,
) {
	for (let attempt = 0; attempt < MAX_RETRIES; attempt += 1) {
		const result = await resend.batch.send(payloads, {
			batchValidation: "permissive",
			idempotencyKey,
		});

		if (!result.error) return result;

		if (result.error.statusCode === 429 && attempt < MAX_RETRIES - 1) {
			await sleep(1000 * 2 ** attempt);
			continue;
		}

		throw new Error(result.error.message || "Resend rejected the email batch.");
	}

	throw new Error("Resend rate limit reached. Try again later.");
}

async function previewRecipients() {
	const [counts, sampleRows] = await Promise.all([
		getBroadcastCounts({ includeCompleted: true }),
		getBroadcastRecipients({
			limit: 3,
			cursor: null,
			includeCompleted: true,
			onlyUnsent: false,
		}),
	]);

	return {
		total: counts.total,
		pending: counts.pending,
		completed: counts.completed,
		sample: sampleRows.map((row) => ({
			firstName: getFirstName(row.full_name),
			email: maskEmail(row.email),
		})),
	};
}

async function sendTest(config: ReturnType<typeof resolveConfig>, to: string) {
	const sample = (await getBroadcastFirstAny()) as unknown as RecipientRow | null;
	if (!sample) fail("No registration with an email is available to test with.");

	const resend = new Resend(config.apiKey);
	const payload = emailPayload(sample, config);
	const result = await sendBatch(
		resend,
		[{ ...payload, to }],
		`${CAMPAIGN}-test-${Date.now()}`,
	);
	const batchErrors = result.data?.errors ?? [];
	if (batchErrors.length > 0) {
		fail(batchErrors[0]?.message || "Resend rejected the test email.");
	}

	console.log(`✔ Test email sent to ${to}`);
}

async function readLedger(file: string): Promise<Ledger> {
	const raw = await readFile(file, "utf8");
	const parsed = JSON.parse(raw) as Partial<Ledger>;
	if (
		parsed.campaign !== CAMPAIGN ||
		typeof parsed.startedAt !== "string" ||
		typeof parsed.updatedAt !== "string" ||
		typeof parsed.sent !== "number" ||
		typeof parsed.failed !== "number" ||
		!Array.isArray(parsed.failures) ||
		typeof parsed.done !== "boolean"
	) {
		fail(`Ledger ${file} is not a valid ${CAMPAIGN} ledger.`, 2);
	}
	return {
		campaign: CAMPAIGN,
		startedAt: parsed.startedAt,
		updatedAt: parsed.updatedAt,
		sent: parsed.sent,
		failed: parsed.failed,
		failures: parsed.failures,
		nextCursor: parsed.nextCursor ?? null,
		done: parsed.done,
	};
}

async function writeLedger(file: string, ledger: Ledger) {
	await mkdir(path.dirname(file), { recursive: true });
	ledger.updatedAt = new Date().toISOString();
	await writeFile(file, `${JSON.stringify(ledger, null, 2)}\n`, "utf8");
}

function ledgerPath() {
	const stamp = new Date().toISOString().replace(/[:.]/g, "-");
	return path.join(LEDGER_DIR, `${CAMPAIGN}-${stamp}.json`);
}

async function existingLedgers() {
	try {
		const entries = await readdir(LEDGER_DIR);
		return entries
			.filter((entry) => entry.startsWith(`${CAMPAIGN}-`) && entry.endsWith(".json"))
			.sort()
			.map((entry) => path.join(LEDGER_DIR, entry));
	} catch {
		return [];
	}
}

async function sendAll(
	config: ReturnType<typeof resolveConfig>,
	options: Options,
) {
	if (!options.resume && !options.force) {
		const previous = await existingLedgers();
		if (previous.length > 0) {
			fail(
				`A previous ${CAMPAIGN} run already exists.\n` +
					`Resume with --resume ${previous[previous.length - 1]}\n` +
					`or start over with --force.`,
			);
		}
	}

	const file = options.resume || ledgerPath();
	const ledger: Ledger = options.resume
		? await readLedger(options.resume)
		: {
				campaign: CAMPAIGN,
				startedAt: new Date().toISOString(),
				updatedAt: new Date().toISOString(),
				sent: 0,
				failed: 0,
				failures: [],
				nextCursor: null,
				done: false,
			};

	if (ledger.done) {
		console.log(`✔ Ledger already complete: ${file}`);
		return;
	}

	const resend = new Resend(config.apiKey);
	const seenEmails = new Set<string>();
	let cursor = ledger.nextCursor;
	let requests = 0;

	while (requests < config.maxRequests) {
		const rows = (await getBroadcastRecipients({
			limit: config.limit,
			cursor,
			includeCompleted: true,
			onlyUnsent: false,
		})) as unknown as RecipientRow[];

		if (rows.length === 0) {
			ledger.done = true;
			ledger.nextCursor = null;
			await writeLedger(file, ledger);
			break;
		}

		requests += 1;

		for (let index = 0; index < rows.length; index += BATCH_SIZE) {
			const batch = rows.slice(index, index + BATCH_SIZE);
			const valid = batch.filter((row) => {
				const email = row.email.trim().toLowerCase();
				return EMAIL_PATTERN.test(email) && !seenEmails.has(email);
			});

			for (const row of batch) {
				seenEmails.add(row.email.trim().toLowerCase());
			}

			for (const row of batch) {
				if (!EMAIL_PATTERN.test(row.email.trim())) {
					ledger.failed += 1;
					ledger.failures.push({
						email: maskEmail(row.email),
						reason: "Invalid email address",
					});
				}
			}

			if (valid.length > 0) {
				const first = valid[0];
				const last = valid[valid.length - 1];
				const result = await sendBatch(
					resend,
					valid.map((row) => emailPayload(row, config)),
					`${CAMPAIGN}-${first.id}-${last.id}`,
				);
				const batchErrors = result.data?.errors ?? [];
				const failedIndexes = new Set(batchErrors.map((error) => error.index));

				ledger.sent += valid.length - failedIndexes.size;
				for (const error of batchErrors) {
					const row = valid[error.index];
					ledger.failed += 1;
					ledger.failures.push({
						email: row ? maskEmail(row.email) : "unknown",
						reason: error.message,
					});
				}
			}

			const lastRow = batch[batch.length - 1];
			cursor = {
				createdAt: toIsoString(lastRow.created_at),
				id: lastRow.id,
			};
			ledger.nextCursor = cursor;
			await writeLedger(file, ledger);

			if (index + BATCH_SIZE < rows.length) {
				await sleep(BATCH_DELAY_MS);
			}
		}

		const lastRow = rows[rows.length - 1];
		const pageCursor: Cursor = {
			createdAt: toIsoString(lastRow.created_at),
			id: lastRow.id,
		};
		cursor = pageCursor;

		const remaining = await countBroadcastRemaining({
			cursor: pageCursor,
			includeCompleted: true,
			onlyUnsent: false,
		});
		console.log(
			`Sent ${formatCount(ledger.sent)} · failed ${formatCount(ledger.failed)} · remaining ${formatCount(remaining)}`,
		);

		if (remaining === 0) {
			ledger.done = true;
			ledger.nextCursor = null;
			await writeLedger(file, ledger);
			break;
		}
	}

	if (!ledger.done) {
		await writeLedger(file, ledger);
		console.log(`\nPaused. Resume with --resume ${file}`);
	}

	console.log(`\nLedger: ${file}`);
	if (ledger.failures.length > 0) {
		console.log(`Failures: ${ledger.failures.length}`);
		for (const failure of ledger.failures.slice(0, 20)) {
			console.log(`  ${failure.email}: ${failure.reason}`);
		}
	}
}

async function main() {
	const options = parseArgs(process.argv.slice(2));
	if (options.help) {
		console.log(HELP);
		return;
	}

	const config = resolveConfig(options);

	if (options.test) {
		await sendTest(config, options.test);
		return;
	}

	const preview = await previewRecipients();
	console.log(`Audience     ${formatCount(preview.total)} recipients with email`);
	console.log(`  pending    ${formatCount(preview.pending)}`);
	console.log(`  completed  ${formatCount(preview.completed)}`);
	console.log(`From         ${config.from}`);
	console.log(`Subject      ${SKILLUP_COHORT5_WHATSAPP_NOTICE_SUBJECT}`);
	console.log(`Campaign     ${CAMPAIGN}`);
	console.log("Sample:");
	for (const row of preview.sample) {
		console.log(`  ${row.firstName} <${row.email}>`);
	}

	if (!options.send) {
		console.log("\nPreview only. Re-run with --send to deliver.");
		return;
	}

	await sendAll(config, options);
}

main().catch((error) => {
	console.error(
		`\n✖ ${error instanceof Error ? error.message : String(error)}`,
	);
	process.exitCode = 1;
});
