/**
 * Encrypts the rewrite-candidate NIN list into data/rewrite-nins.enc (AES-256-GCM).
 *
 * Usage:
 *   node --env-file-if-exists=.env.local scripts/generate-rewrite-nins.mjs <input.csv> [output.enc]
 *
 * Input CSV must have a NIN column (header required). Only the NIN column is kept.
 * Key: REWRITE_NIN_KEY — 64-char hex (32 bytes) or any passphrase (hashed with SHA-256).
 */
import { createCipheriv, createHash, randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const ALGO = "aes-256-gcm";

function deriveKey(raw) {
	const trimmed = String(raw ?? "").trim();
	if (!trimmed) {
		throw new Error("REWRITE_NIN_KEY is not set.");
	}
	if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
		return Buffer.from(trimmed, "hex");
	}
	return createHash("sha256").update(trimmed, "utf8").digest();
}

function parseNins(csvText) {
	const lines = csvText.split(/\r?\n/).filter((l) => l.trim().length > 0);
	if (lines.length === 0) throw new Error("CSV is empty.");
	const header = lines[0];
	const cols = header.split(",").map((c) => c.trim().replace(/^"|"$/g, ""));
	const ninIdx = cols.findIndex((c) => c.toLowerCase() === "nin");
	if (ninIdx < 0) throw new Error("CSV has no NIN column.");

	const seen = new Set();
	const nins = [];
	for (let i = 1; i < lines.length; i++) {
		// NIN is the first column and never contains commas; keep it simple and robust.
		const nin = lines[i].split(",")[ninIdx].trim().replace(/\D/g, "");
		if (!nin || seen.has(nin)) continue;
		seen.add(nin);
		nins.push(nin);
	}
	if (nins.length === 0) throw new Error("No NINs found in CSV.");
	return nins;
}

function main() {
	const input = process.argv[2];
	if (!input) {
		console.error("Usage: node scripts/generate-rewrite-nins.mjs <input.csv> [output.enc]");
		process.exit(1);
	}
	const output = resolve(process.argv[3] ?? "data/rewrite-nins.enc");
	const key = deriveKey(process.env.REWRITE_NIN_KEY);

	const nins = parseNins(readFileSync(resolve(input), "utf8"));
	const iv = randomBytes(12);
	const cipher = createCipheriv(ALGO, key, iv);
	const ciphertext = Buffer.concat([cipher.update(nins.join("\n"), "utf8"), cipher.final()]);
	const tag = cipher.getAuthTag();

	const payload = {
		v: 1,
		alg: ALGO,
		iv: iv.toString("base64"),
		tag: tag.toString("base64"),
		data: ciphertext.toString("base64"),
	};
	writeFileSync(output, `${JSON.stringify(payload)}\n`, "utf8");
	console.log(`Wrote ${nins.length} NINs → ${output}`);
}

main();
