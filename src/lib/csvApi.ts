import { NextResponse } from "next/server";
import { CsvError } from "./csv";

export function csvErrorResponse(error: unknown) {
	if (error instanceof CsvError) {
		return NextResponse.json(
			{ ok: false, message: error.message },
			{ status: error.status },
		);
	}

	console.error("CSV operation failed:", error);

	const showDetail =
		process.env.NODE_ENV !== "production" ||
		process.env.CSV_DEBUG === "true";
	const message =
		showDetail && error instanceof Error
			? `CSV operation failed: ${error.message}`
			: "CSV operation failed.";

	return NextResponse.json({ ok: false, message }, { status: 500 });
}
