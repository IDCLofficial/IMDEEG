import { createDecipheriv, createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { Course } from "@/lib/examTimetable";

/**
 * Rewrite (retake) candidates: NINs from data/rewrite-nins.enc (AES-256-GCM).
 * The ciphertext is committed; the key lives only in REWRITE_NIN_KEY (env).
 * Server-side only.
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

function encFilePath(): string {
	return join(process.cwd(), "data", "rewrite-nins.enc");
}

let cachedSet: Set<string> | null = null;
let loadFailed = false;

function deriveKey(raw: string): Buffer {
	const trimmed = raw.trim();
	if (/^[0-9a-fA-F]{64}$/.test(trimmed)) return Buffer.from(trimmed, "hex");
	return createHash("sha256").update(trimmed, "utf8").digest();
}

function loadRewriteSet(): Set<string> {
	if (cachedSet) return cachedSet;
	if (loadFailed) return new Set();

	const keyRaw = process.env.REWRITE_NIN_KEY;
	if (!keyRaw?.trim()) {
		loadFailed = true;
		console.error("REWRITE_NIN_KEY is not set; rewrite candidates will not be recognised.");
		return new Set();
	}

	try {
		const payload = JSON.parse(readFileSync(encFilePath(), "utf8")) as {
			v?: number;
			alg?: string;
			iv?: string;
			tag?: string;
			data?: string;
		};
		if (payload.v !== 1 || payload.alg !== "aes-256-gcm" || !payload.iv || !payload.tag || !payload.data) {
			throw new Error("Unexpected rewrite NIN file format.");
		}
		const decipher = createDecipheriv("aes-256-gcm", deriveKey(keyRaw), Buffer.from(payload.iv, "base64"));
		decipher.setAuthTag(Buffer.from(payload.tag, "base64"));
		const plaintext = Buffer.concat([decipher.update(Buffer.from(payload.data, "base64")), decipher.final()]).toString("utf8");
		cachedSet = new Set(plaintext.split("\n").map((n) => n.trim()).filter(Boolean));
		return cachedSet;
	} catch (error) {
		loadFailed = true;
		console.error("Could not load rewrite NIN list; rewrite candidates will not be recognised:", error);
		return new Set();
	}
}

/** Normalise a NIN the same way the gate does (digits only, optional leading-zero repair is left to the caller). */
function normalizeNin(value: unknown): string {
	return String(value ?? "").replace(/\D/g, "");
}

export function isRewriteCandidate(nin: unknown): boolean {
	const normalized = normalizeNin(nin);
	if (!normalized) return false;
	const set = loadRewriteSet();
	if (set.has(normalized)) return true;
	// Same leading-zero retry as the verify route: some imports dropped it.
	if (normalized.length === 10 && set.has(`0${normalized}`)) return true;
	if (normalized.length === 11 && normalized.startsWith("0") && set.has(normalized.slice(1))) return true;
	return false;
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

/** Test helper: forget the cached set so the next call reloads from disk/env. */
export function resetRewriteCacheForTests() {
	cachedSet = null;
	loadFailed = false;
}
