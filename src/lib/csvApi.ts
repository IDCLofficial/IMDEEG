import { NextResponse } from "next/server";
import { CsvError } from "./csv";
import {
	isPgUniqueViolation,
	uniqueViolationMessage,
} from "./registrationsDb";

export function csvPgErrorResponse(error: unknown): NextResponse {
	if (isPgUniqueViolation(error)) {
		return NextResponse.json(
			{ ok: false, message: uniqueViolationMessage(error.constraint) },
			{ status: 409 },
		);
	}
	return csvErrorResponse(error);
}

export function csvErrorResponse(error: unknown): NextResponse {
	if (error instanceof CsvError) {
		return NextResponse.json(
			{ ok: false, message: error.message },
			{ status: error.status },
		);
	}

	if (isPgUniqueViolation(error)) {
		return csvPgErrorResponse(error);
	}

	const pgCode = (error as { code?: string })?.code;
	if (pgCode === "22P02" || pgCode === "22007" || pgCode === "22008") {
		return NextResponse.json(
			{ ok: false, message: "Invalid value for one or more fields." },
			{ status: 422 },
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
