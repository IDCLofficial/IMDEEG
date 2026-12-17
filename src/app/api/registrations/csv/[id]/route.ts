import { NextResponse } from "next/server";
import { checkApiGetRateLimit } from "@/lib/apiGetRateLimit";
import {
	deleteRegistration,
	getRegistrationById,
	isValidRegistrationId,
	updateRegistration,
} from "@/lib/registrationStore";
import { asErrorResponse, clearRegistrationListCache } from "@/lib/csvApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, context: Ctx) {
	const rateLimitResponse = await checkApiGetRateLimit(req);
	if (rateLimitResponse) return rateLimitResponse;

	try {
		const { id } = await context.params;
		if (!isValidRegistrationId(id)) {
			return NextResponse.json({ ok: false, message: "Invalid registration id." }, { status: 422 });
		}
		const row = await getRegistrationById(id);
		if (!row) return NextResponse.json({ ok: false, message: "Registration not found." }, { status: 404 });
		return NextResponse.json({ ok: true, data: row });
	} catch (error) {
		return asErrorResponse(error);
	}
}

export async function PATCH(req: Request, context: Ctx) {
	let body: unknown;
	try {
		body = await req.json();
	} catch {
		return NextResponse.json({ ok: false, message: "Invalid JSON body." }, { status: 400 });
	}
	if (!body || typeof body !== "object" || Array.isArray(body)) {
		return NextResponse.json({ ok: false, message: "Body must be a JSON object." }, { status: 400 });
	}
	try {
		const { id } = await context.params;
		if (!isValidRegistrationId(id)) {
			return NextResponse.json({ ok: false, message: "Invalid registration id." }, { status: 422 });
		}
		const row = await updateRegistration(id, body as Record<string, unknown>);
		clearRegistrationListCache();
		return NextResponse.json({ ok: true, data: row });
	} catch (error) {
		return asErrorResponse(error);
	}
}

export async function DELETE(req: Request, context: Ctx) {
	try {
		const { id } = await context.params;
		if (!isValidRegistrationId(id)) {
			return NextResponse.json({ ok: false, message: "Invalid registration id." }, { status: 422 });
		}
		const deleted = await deleteRegistration(id);
		clearRegistrationListCache();
		return NextResponse.json({ ok: true, data: deleted });
	} catch (error) {
		return asErrorResponse(error);
	}
}
