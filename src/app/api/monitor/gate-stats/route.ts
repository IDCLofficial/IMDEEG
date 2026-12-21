import { NextResponse } from "next/server";
import { getGateStats } from "@/lib/gateMetrics";
import { requireMonitor } from "@/lib/monitorSession";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
	const authResponse = requireMonitor(request);
	if (authResponse) return authResponse;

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
