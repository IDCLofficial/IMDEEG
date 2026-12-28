import { createDecipheriv, createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { Course } from "@/lib/examTimetable";

/**
 * Rewrite (retake) gate membership — two encrypted NIN lists (AES-256-GCM),
 * both keyed by REWRITE_NIN_KEY (env); ciphertext committed, no plaintext NINs
 * in the repo. Server-side only.
 *
 * - data/has-written-nins.enc  — NINs that already sat their exam ("has written").
 * - data/rewrite-nins.enc      — NINs on the original can-rewrite list.
 *
 * Rule: registered candidates are rewrite-eligible (missed exam day) unless they
 * are in the has-written list; the can-rewrite list only selects which notice
 * the UI shows ("scheduled" vs "missed").
 *
 * Rewrite links come from EXAM_REWRITE_LINK_<COURSE>[_<STREAM>], same
 * upper-case underscore rules as EXAM_LINK_ (see examLinks.ts).
 */

export const REWRITE_SESSION = {
	/** ISO date in West Africa Time */
	date: "2026-12-28",
	start: "10:00",
	end: "10:30",
	slot: "morning" as const,
};

const UTC_OFFSET = "+01:00";

function encFilePath(name: string): string {
	return join(process.cwd(), "data", name);
}

const HAS_WRITTEN_FILE = "has-written-nins.enc";
const SCHEDULED_FILE = "rewrite-nins.enc";

type EncSet = { set: Set<string> | null; failed: boolean };
const caches: Record<string, EncSet> = {};

function deriveKey(raw: string): Buffer {
	const trimmed = raw.trim();
	if (/^[0-9a-fA-F]{64}$/.test(trimmed)) return Buffer.from(trimmed, "hex");
	return createHash("sha256").update(trimmed, "utf8").digest();
}

function loadEncSet(file: string): Set<string> {
	const cached = caches[file];
	if (cached?.set) return cached.set;
	if (cached?.failed) return new Set();
	caches[file] = { set: null, failed: true };

	const keyRaw = process.env.REWRITE_NIN_KEY;
	if (!keyRaw?.trim()) {
		console.error("REWRITE_NIN_KEY is not set; rewrite gate lists will not be recognised.");
		return new Set();
	}

	try {
		const payload = JSON.parse(readFileSync(encFilePath(file), "utf8")) as {
			v?: number;
			alg?: string;
			iv?: string;
			tag?: string;
			data?: string;
		};
		if (payload.v !== 1 || payload.alg !== "aes-256-gcm" || !payload.iv || !payload.tag || !payload.data) {
			throw new Error("Unexpected NIN list file format.");
		}
		const decipher = createDecipheriv("aes-256-gcm", deriveKey(keyRaw), Buffer.from(payload.iv, "base64"));
		decipher.setAuthTag(Buffer.from(payload.tag, "base64"));
		const plaintext = Buffer.concat([decipher.update(Buffer.from(payload.data, "base64")), decipher.final()]).toString("utf8");
		const set = new Set(plaintext.split("\n").map((n) => n.trim()).filter(Boolean));
		caches[file] = { set, failed: false };
		return set;
	} catch (error) {
		console.error(`Could not load NIN list ${file}; related rewrite checks will fail closed:`, error);
		return new Set();
	}
}

/** Normalise a NIN the same way the gate does (digits only, optional leading-zero repair is left to the caller). */
function normalizeNin(value: unknown): string {
	return String(value ?? "").replace(/\D/g, "");
}

/** Membership with the leading-zero retry: some imports dropped the leading zero. */
function setHas(set: Set<string>, normalized: string): boolean {
	if (set.has(normalized)) return true;
	if (normalized.length === 10 && set.has(`0${normalized}`)) return true;
	if (normalized.length === 11 && normalized.startsWith("0") && set.has(normalized.slice(1))) return true;
	return false;
}

function listLoaded(file: string): boolean {
	return caches[file]?.set != null;
}

/** True when the candidate already sat their exam (in the has-written list). */
export function hasWrittenExam(nin: unknown): boolean {
	const normalized = normalizeNin(nin);
	if (!normalized) return false;
	return setHas(loadEncSet(HAS_WRITTEN_FILE), normalized);
}

/**
 * Rewrite-eligible: registered candidates who have NOT written their exam
 * (missed exam day). Fails closed — false when the has-written list cannot
 * load, so a missing key never opens the rewrite gate to everybody.
 */
export function isRewriteCandidate(nin: unknown): boolean {
	const normalized = normalizeNin(nin);
	if (!normalized) return false;
	loadEncSet(HAS_WRITTEN_FILE);
	if (!listLoaded(HAS_WRITTEN_FILE)) return false;
	return !setHas(caches[HAS_WRITTEN_FILE]!.set!, normalized);
}

/** On the original can-rewrite list — the UI shows the "scheduled" notice instead of "missed exam day". */
export function wasScheduledRewrite(nin: unknown): boolean {
	const normalized = normalizeNin(nin);
	if (!normalized) return false;
	loadEncSet(SCHEDULED_FILE);
	if (!listLoaded(SCHEDULED_FILE)) return false;
	return setHas(caches[SCHEDULED_FILE]!.set!, normalized);
}

export function rewriteSlotWindow(): { opensAt: Date; closesAt: Date } {
	return {
		opensAt: new Date(`${REWRITE_SESSION.date}T${REWRITE_SESSION.start}:00${UTC_OFFSET}`),
		closesAt: new Date(`${REWRITE_SESSION.date}T${REWRITE_SESSION.end}:00${UTC_OFFSET}`),
	};
}

/** After this moment the gate UI swaps Enter Exam for the check-result CTA (18:00 WAT on rewrite day). */
export function rewriteCongratsAt(): Date {
	return new Date(`${REWRITE_SESSION.date}T18:00:00${UTC_OFFSET}`);
}

export function rewriteLinkEnvName(course: Course, stream?: string): string {
	const base = course
		.toUpperCase()
		.replace(/[^A-Z0-9]+/g, "_")
		.replace(/^_|_$/g, "");
	return `EXAM_REWRITE_LINK_${base}${stream ? `_${stream}` : ""}`;
}

function readHttpsEnv(name: string): string | null {
	const value = process.env[name]?.trim();
	return value && /^https:\/\//i.test(value) ? value : null;
}

/** Rewrite exam link: prefers the stream-specific var, falls back to the course-level one. */
export function rewriteLinkFor(course: Course, stream?: string): string | null {
	if (stream) {
		const withStream = readHttpsEnv(rewriteLinkEnvName(course, stream));
		if (withStream) return withStream;
	}
	return readHttpsEnv(rewriteLinkEnvName(course));
}

/** Test helper: forget the cached sets so the next call reloads from disk/env. */
export function resetRewriteCacheForTests() {
	for (const key of Object.keys(caches)) delete caches[key];
}
