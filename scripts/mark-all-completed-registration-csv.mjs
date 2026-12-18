#!/usr/bin/env node
import { withCsvMutation } from "../src/lib/csv.ts";
import {
	readRegistrationsCsv,
	REGISTRATIONS_CSV_KEY,
} from "../src/lib/registrationsCsv.ts";

const APPLY = process.argv.includes("--apply");

function isCompleted(value) {
	return /^(true|1|yes)$/i.test(String(value ?? "").trim());
}

function counts(rows) {
	const completed = rows.filter((row) => isCompleted(row.completed_registration)).length;
	return {
		total: rows.length,
		completed,
		notCompleted: rows.length - completed,
	};
}

if (!APPLY) {
	const { rows } = await readRegistrationsCsv();
	console.log(JSON.stringify({
		mode: "DRY_RUN",
		storageKey: REGISTRATIONS_CSV_KEY,
		before: counts(rows),
		wouldUpdate: rows.filter((row) => row.completed_registration !== "true").length,
	}, null, 2));
} else {
	let summary;
	await withCsvMutation(REGISTRATIONS_CSV_KEY, async () => {
		const { rows } = await readRegistrationsCsv({ mutable: true });
		const before = counts(rows);
		let updated = 0;
		const nextRows = rows.map((row) => {
			if (row.completed_registration === "true") return row;
			updated += 1;
			return { ...row, completed_registration: "true" };
		});
		summary = {
			storageKey: REGISTRATIONS_CSV_KEY,
			before,
			updated,
			after: counts(nextRows),
		};
		if (updated === 0) return;
		return { rows: nextRows };
	});
	console.log(JSON.stringify({ mode: "APPLY", ...summary }, null, 2));
}
