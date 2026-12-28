import assert from "node:assert/strict";
import { createCipheriv, randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";

import {
	hasWrittenExam,
	isRewriteCandidate,
	resetRewriteCacheForTests,
	rewriteLinkEnvName,
	rewriteLinkFor,
	rewriteSlotWindow,
	wasScheduledRewrite,
	REWRITE_SESSION,
} from "./rewriteCandidates";

const originalKey = process.env.REWRITE_NIN_KEY;
const originalAcc = process.env.EXAM_REWRITE_LINK_AI_CONTENT_CREATION;
const originalAccStream = process.env.EXAM_REWRITE_LINK_AI_CONTENT_CREATION_1;
const realCwd = process.cwd();

beforeEach(() => {
	resetRewriteCacheForTests();
	delete process.env.EXAM_REWRITE_LINK_AI_CONTENT_CREATION;
	delete process.env.EXAM_REWRITE_LINK_AI_CONTENT_CREATION_1;
});

afterEach(() => {
	process.chdir(realCwd);
	if (originalKey === undefined) delete process.env.REWRITE_NIN_KEY;
	else process.env.REWRITE_NIN_KEY = originalKey;
	if (originalAcc === undefined) delete process.env.EXAM_REWRITE_LINK_AI_CONTENT_CREATION;
	else process.env.EXAM_REWRITE_LINK_AI_CONTENT_CREATION = originalAcc;
	if (originalAccStream === undefined) delete process.env.EXAM_REWRITE_LINK_AI_CONTENT_CREATION_1;
	else process.env.EXAM_REWRITE_LINK_AI_CONTENT_CREATION_1 = originalAccStream;
	resetRewriteCacheForTests();
});

function encryptNins(nins: string[], keyHex: string): string {
	const key = Buffer.from(keyHex, "hex");
	const iv = randomBytes(12);
	const cipher = createCipheriv("aes-256-gcm", key, iv);
	const data = Buffer.concat([cipher.update(nins.join("\n"), "utf8"), cipher.final()]);
	const payload = {
		v: 1,
		alg: "aes-256-gcm",
		iv: iv.toString("base64"),
		tag: cipher.getAuthTag().toString("base64"),
		data: data.toString("base64"),
	};
	return `${JSON.stringify(payload)}\n`;
}

/** Build encrypted fixtures under cwd/data/ and chdir there. */
function useEncFixture(
	files: { hasWritten?: string[]; scheduled?: string[] },
	keyHex: string,
) {
	const cwd = mkdtempSync(join(tmpdir(), "rewrite-cwd-"));
	mkdirSync(join(cwd, "data"), { recursive: true });
	if (files.hasWritten) {
		writeFileSync(join(cwd, "data", "has-written-nins.enc"), encryptNins(files.hasWritten, keyHex), "utf8");
	}
	if (files.scheduled) {
		writeFileSync(join(cwd, "data", "rewrite-nins.enc"), encryptNins(files.scheduled, keyHex), "utf8");
	}
	process.chdir(cwd);
	process.env.REWRITE_NIN_KEY = keyHex;
	resetRewriteCacheForTests();
}

test("has-written NINs are not rewrite-eligible; everyone else is", () => {
	const key = randomBytes(32).toString("hex");
	useEncFixture({ hasWritten: ["42405780060", "74206930772"] }, key);

	assert.equal(hasWrittenExam("42405780060"), true);
	assert.equal(isRewriteCandidate("42405780060"), false);
	assert.equal(isRewriteCandidate("74206930772"), false);

	// Neither list → missed exam day → rewrite-eligible.
	assert.equal(hasWrittenExam("99999999999"), false);
	assert.equal(isRewriteCandidate("99999999999"), true);
	assert.equal(wasScheduledRewrite("99999999999"), false);

	assert.equal(isRewriteCandidate(""), false);
});

test("can-rewrite list marks the scheduled reason but still allows rewrite", () => {
	const key = randomBytes(32).toString("hex");
	useEncFixture({ hasWritten: ["11111111111"], scheduled: ["74206930772"] }, key);

	assert.equal(isRewriteCandidate("74206930772"), true);
	assert.equal(wasScheduledRewrite("74206930772"), true);
	assert.equal(hasWrittenExam("74206930772"), false);

	// Has-written wins over any other list membership.
	assert.equal(wasScheduledRewrite("11111111111"), false);
	assert.equal(isRewriteCandidate("11111111111"), false);
});

test("leading zero is repaired in both directions", () => {
	const key = randomBytes(32).toString("hex");
	useEncFixture({ hasWritten: ["04240578006"], scheduled: ["07420693077"] }, key);

	assert.equal(hasWrittenExam("4240578006"), true);
	assert.equal(isRewriteCandidate("4240578006"), false);
	assert.equal(wasScheduledRewrite("7420693077"), true);
});

test("isRewriteCandidate fails closed without REWRITE_NIN_KEY", () => {
	useEncFixture({ hasWritten: ["42405780060"] }, randomBytes(32).toString("hex"));
	delete process.env.REWRITE_NIN_KEY;
	resetRewriteCacheForTests();

	assert.equal(isRewriteCandidate("99999999999"), false);
	assert.equal(hasWrittenExam("42405780060"), false);
	assert.equal(wasScheduledRewrite("74206930772"), false);
});

test("rewrite session is Dec 28 10:00-10:30 WAT", () => {
	assert.equal(REWRITE_SESSION.date, "2026-12-28");
	assert.equal(REWRITE_SESSION.start, "10:00");
	assert.equal(REWRITE_SESSION.end, "10:30");
	const { opensAt, closesAt } = rewriteSlotWindow();
	// 10:00 WAT (UTC+1) = 09:00 UTC
	assert.equal(opensAt.toISOString(), "2026-12-28T09:00:00.000Z");
	assert.equal(closesAt.toISOString(), "2026-12-28T09:30:00.000Z");
});

test("rewriteLinkEnvName follows EXAM_REWRITE_LINK_ rules", () => {
	assert.equal(rewriteLinkEnvName("AI Content Creation"), "EXAM_REWRITE_LINK_AI_CONTENT_CREATION");
	assert.equal(rewriteLinkEnvName("AI Content Creation", "1"), "EXAM_REWRITE_LINK_AI_CONTENT_CREATION_1");
	assert.equal(rewriteLinkEnvName("Video & Photo Editing", "2"), "EXAM_REWRITE_LINK_VIDEO_PHOTO_EDITING_2");
});

test("rewriteLinkFor requires https and prefers stream-specific var", () => {
	process.env.EXAM_REWRITE_LINK_AI_CONTENT_CREATION = "http://insecure.example";
	assert.equal(rewriteLinkFor("AI Content Creation"), null);

	process.env.EXAM_REWRITE_LINK_AI_CONTENT_CREATION = "https://exam.example/course";
	assert.equal(rewriteLinkFor("AI Content Creation"), "https://exam.example/course");
	assert.equal(rewriteLinkFor("AI Content Creation", "1"), "https://exam.example/course");

	process.env.EXAM_REWRITE_LINK_AI_CONTENT_CREATION_1 = "https://exam.example/stream1";
	assert.equal(rewriteLinkFor("AI Content Creation", "1"), "https://exam.example/stream1");
	assert.equal(rewriteLinkFor("AI Content Creation", "2"), "https://exam.example/course");
});
