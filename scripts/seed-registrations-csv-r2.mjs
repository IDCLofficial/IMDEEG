#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";

const accountId = process.env.R2_ACCOUNT_ID;
const accessKeyId = process.env.R2_ACCESS_KEY_ID;
const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
const bucket = process.env.REGISTRATIONS_CSV_BUCKET?.trim();

if (!accountId || !accessKeyId || !secretAccessKey || !bucket) {
	console.error(
		"R2 CSV storage is not configured. Set R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY and REGISTRATIONS_CSV_BUCKET (a private bucket).",
	);
	process.exit(1);
}

const localPath = path.resolve(
	process.cwd(),
	process.argv[2] || "data/registrations.csv",
);
const key =
	process.env.REGISTRATIONS_CSV_KEY?.trim() || "data/registrations.csv";

if (!fs.existsSync(localPath)) {
	console.error(`Local CSV not found: ${localPath}`);
	process.exit(1);
}

const body = fs.readFileSync(localPath);
const client = new S3Client({
	region: "auto",
	endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
	credentials: { accessKeyId, secretAccessKey },
});

try {
	const result = await client.send(
		new PutObjectCommand({
			Bucket: bucket,
			Key: key,
			Body: body,
			ContentType: "text/csv; charset=utf-8",
		}),
	);

	console.log(
		`Uploaded ${localPath} (${body.length.toLocaleString()} bytes) to r2://${bucket}/${key}`,
	);
	console.log(`ETag: ${result.ETag}`);
} catch (error) {
	console.error("R2 seed failed:", error);
	process.exit(1);
}
