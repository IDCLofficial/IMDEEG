import assert from "node:assert/strict";
import { createCipheriv, randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";

import {
	isRewriteCandidate,
	resetRewriteCacheForTests,
	rewriteLinkEnvName,
	rewriteLinkFor,
	rewriteSlotWindow,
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

/** Build an encrypted fixture under cwd/data/rewrite-nins.enc and chdir there. */
function useEncFixture(nins: string[], keyHex: string) {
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
	const cwd = mkdtempSync(join(tmpdir(), "rewrite-cwd-"));
	mkdirSync(join(cwd, "data"), { recursive: true });
	writeFileSync(join(cwd, "data", "rewrite-nins.enc"), `${JSON.stringify(payload)}\n`, "utf8");
	process.chdir(cwd);
	process.env.REWRITE_NIN_KEY = keyHex;
	resetRewriteCacheForTests();
}

test("isRewriteCandidate matches NINs from the encrypted list", () => {
	useEncFixture(["42405780060", "74206930772"], randomBytes(32).toString("hex"));

	assert.equal(isRewriteCandidate("42405780060"), true);
	assert.equal(isRewriteCandidate("74206930772"), true);
	assert.equal(isRewriteCandidate("99999999999"), false);
	assert.equal(isRewriteCandidate(""), false);
});

test("isRewriteCandidate is false without REWRITE_NIN_KEY", () => {
	delete process.env.REWRITE_NIN_KEY;
	resetRewriteCacheForTests();
	assert.equal(isRewriteCandidate("42405780060"), false);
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
