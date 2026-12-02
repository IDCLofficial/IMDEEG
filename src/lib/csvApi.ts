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
	return NextResponse.json(
		{ ok: false, message: "CSV operation failed." },
		{ status: 500 },
	);
}
