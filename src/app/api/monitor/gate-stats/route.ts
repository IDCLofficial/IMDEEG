import { NextResponse } from "next/server";
import { getGateStats } from "@/lib/gateMetrics";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
	try {
		const stats = await getGateStats();
		return NextResponse.json({ ok: true, ...stats }, { headers: { "Cache-Control": "no-store" } });
	} catch (error) {
		console.error("Could not load gate stats:", error);
		return NextResponse.json(
			{ ok: false, message: "Could not load gate stats right now." },
			{ status: 503, headers: { "Cache-Control": "no-store" } },
		);
	}
}
