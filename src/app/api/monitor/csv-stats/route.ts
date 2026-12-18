import { NextResponse } from "next/server";
import { getCsvNinStats } from "@/lib/csvNinMetrics";
import { requireMonitor } from "@/lib/monitorSession";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
	const authResponse = requireMonitor(request);
	if (authResponse) return authResponse;

	try {
		const stats = await getCsvNinStats();
		return NextResponse.json({ ok: true, ...stats }, { headers: { "Cache-Control": "no-store" } });
	} catch (error) {
		console.error("Could not load CSV NIN stats:", error);
		return NextResponse.json(
			{ ok: false, message: "Could not load CSV stats right now." },
			{ status: 503, headers: { "Cache-Control": "no-store" } },
		);
	}
}
