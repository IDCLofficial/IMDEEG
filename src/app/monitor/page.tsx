"use client";

import { useEffect, useRef, useState } from "react";

type GateStats = {
	ok: boolean;
	total: number;
	okCount: number;
	byCode: Record<string, number>;
	series: Array<{ minute: number; total: number; ok: number }>;
};

const CODE_LABELS: Record<string, string> = {
	details: "Viewed details",
	entered: "Entered exam",
	not_registered: "Not registered",
	not_verified: "Not verified",
	unknown_course: "Unknown course",
	not_open: "Exam not open",
	invalid: "Invalid NIN",
	unavailable: "Server error",
};

const POLL_MS = 4000;

function StatCard({ label, value, tone }: { label: string; value: string; tone?: "green" | "red" | "default" }) {
	const color = tone === "green" ? "text-primary-green" : tone === "red" ? "text-red-600" : "text-[#1e1e1e]";
	return (
		<div className="rounded-lg border border-gray-200 bg-white p-4">
			<p className="text-sm text-gray-500">{label}</p>
			<p className={`mt-1 text-3xl font-bold ${color}`}>{value}</p>
		</div>
	);
}

function MinuteChart({ series }: { series: GateStats["series"] }) {
	const maxTotal = Math.max(1, ...series.map((s) => s.total));
	const width = 900;
	const height = 160;
	const barGap = 2;
	const barWidth = series.length ? width / series.length - barGap : 0;

	return (
		<svg viewBox={`0 0 ${width} ${height}`} className="w-full" preserveAspectRatio="none" style={{ height }}>
			{series.map((s, i) => {
				const x = i * (barWidth + barGap);
				const totalH = (s.total / maxTotal) * (height - 4);
				const okH = (s.ok / maxTotal) * (height - 4);
				const failH = totalH - okH;
				return (
					<g key={s.minute}>
						{failH > 0 && (
							<rect
								x={x}
								y={height - totalH}
								width={Math.max(barWidth, 1)}
								height={failH}
								fill="#f87171"
							/>
						)}
						{okH > 0 && (
							<rect
								x={x}
								y={height - okH}
								width={Math.max(barWidth, 1)}
								height={okH}
								fill="#1f9d55"
							/>
						)}
					</g>
				);
			})}
		</svg>
	);
}

function LoginGate({ onAuthenticated }: { onAuthenticated: () => void }) {
	const [password, setPassword] = useState("");
	const [error, setError] = useState("");
	const [submitting, setSubmitting] = useState(false);

	async function submit(e: React.FormEvent) {
		e.preventDefault();
		setSubmitting(true);
		setError("");
		try {
			const res = await fetch("/api/monitor/auth", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ password }),
			});
			const body = await res.json();
			if (!res.ok || !body.ok) {
				setError(body.message || "Invalid password.");
				return;
			}
			onAuthenticated();
		} catch {
			setError("Could not reach the server.");
		} finally {
			setSubmitting(false);
		}
	}

	return (
		<main className="flex min-h-screen items-center justify-center bg-[#f4f8f6] p-6 text-[#1e1e1e]">
			<form onSubmit={submit} className="w-full max-w-sm space-y-4 rounded-lg border border-gray-200 bg-white p-6">
				<h1 className="text-lg font-bold">Gate Monitor</h1>
				<div>
					<label htmlFor="monitor-password" className="block text-sm font-medium text-gray-700">
						Password
					</label>
					<input
						id="monitor-password"
						type="password"
						autoFocus
						value={password}
						onChange={(e) => setPassword(e.target.value)}
						className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary-green focus:outline-none"
					/>
				</div>
				{error && <p className="text-sm text-red-600">{error}</p>}
				<button
					type="submit"
					disabled={submitting || !password}
					className="w-full rounded-lg bg-primary-green px-4 py-2 text-sm font-semibold text-white transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-60"
				>
					{submitting ? "Checking…" : "Enter"}
				</button>
			</form>
		</main>
	);
}

export default function MonitorPage() {
	const [authState, setAuthState] = useState<"checking" | "out" | "in">("checking");
	const [stats, setStats] = useState<GateStats | null>(null);
	const [error, setError] = useState("");
	const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
	const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

	useEffect(() => {
		fetch("/api/monitor/auth", { cache: "no-store" })
			.then((res) => res.json())
			.then((body) => setAuthState(body.authenticated ? "in" : "out"))
			.catch(() => setAuthState("out"));
	}, []);

	useEffect(() => {
		if (authState !== "in") return;
		let cancelled = false;

		async function load() {
			try {
				const res = await fetch("/api/monitor/gate-stats", { cache: "no-store" });
				const body = await res.json();
				if (cancelled) return;
				if (res.status === 401) {
					setAuthState("out");
					return;
				}
				if (!res.ok || !body.ok) {
					setError(body.message || "Could not load stats.");
					return;
				}
				setStats(body);
				setError("");
				setLastUpdated(new Date());
			} catch {
				if (!cancelled) setError("Could not reach the stats endpoint.");
			}
		}

		load();
		timerRef.current = setInterval(load, POLL_MS);
		return () => {
			cancelled = true;
			if (timerRef.current) clearInterval(timerRef.current);
		};
	}, [authState]);

	if (authState === "checking") {
		return <main className="min-h-screen bg-[#f4f8f6]" />;
	}
	if (authState === "out") {
		return <LoginGate onAuthenticated={() => setAuthState("in")} />;
	}

	const total = stats?.total ?? 0;
	const ok = stats?.okCount ?? 0;
	const failed = total - ok;
	const successRate = total > 0 ? ((ok / total) * 100).toFixed(1) : "—";

	const recentSeries = stats?.series.slice(-30) ?? [];
	const recentTotal = recentSeries.reduce((sum, s) => sum + s.total, 0);
	const recentOk = recentSeries.reduce((sum, s) => sum + s.ok, 0);
	const recentRate = recentTotal > 0 ? ((recentOk / recentTotal) * 100).toFixed(1) : "—";

	return (
		<main className="min-h-screen bg-[#f4f8f6] p-6 text-[#1e1e1e]">
			<div className="mx-auto max-w-5xl space-y-6">
				<div className="flex items-center justify-between">
					<div>
						<h1 className="text-2xl font-bold">Pre-Admission Exam Gate — Live Monitor</h1>
						<p className="text-sm text-gray-600">
							/api/pre-admission-exam/verify · refreshes every {POLL_MS / 1000}s
						</p>
					</div>
					<div className="text-right text-xs text-gray-500">
						{lastUpdated ? (
							<>
								<span className="inline-block h-2 w-2 rounded-full bg-primary-green align-middle" />{" "}
								Updated {lastUpdated.toLocaleTimeString()}
							</>
						) : (
							"Connecting…"
						)}
					</div>
				</div>

				{error && (
					<div className="rounded-lg border border-red-300 bg-red-50 p-4 text-sm text-red-800">{error}</div>
				)}

				<div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
					<StatCard label="Total requests" value={total.toLocaleString()} />
					<StatCard label="Successful" value={ok.toLocaleString()} tone="green" />
					<StatCard label="Failed / blocked" value={failed.toLocaleString()} tone="red" />
					<StatCard label="Success rate" value={total > 0 ? `${successRate}%` : "—"} />
				</div>

				<div className="rounded-lg border border-gray-200 bg-white p-4">
					<div className="mb-2 flex items-center justify-between">
						<h2 className="font-semibold">Requests per minute (last hour)</h2>
						<p className="text-xs text-gray-500">
							Last 30 min: {recentTotal.toLocaleString()} requests, {recentRate}% successful
						</p>
					</div>
					{stats && stats.series.length > 0 ? (
						<MinuteChart series={stats.series} />
					) : (
						<p className="py-10 text-center text-sm text-gray-500">No traffic recorded yet.</p>
					)}
					<div className="mt-2 flex items-center gap-4 text-xs text-gray-500">
						<span className="flex items-center gap-1">
							<span className="inline-block h-2 w-2 rounded-sm" style={{ background: "#1f9d55" }} /> Successful
						</span>
						<span className="flex items-center gap-1">
							<span className="inline-block h-2 w-2 rounded-sm" style={{ background: "#f87171" }} /> Failed / blocked
						</span>
					</div>
				</div>

				<div className="rounded-lg border border-gray-200 bg-white p-4">
					<h2 className="mb-3 font-semibold">Breakdown by outcome</h2>
					<dl className="divide-y divide-gray-200 text-sm">
						{Object.entries(stats?.byCode ?? {})
							.sort(([, a], [, b]) => b - a)
							.map(([code, count]) => (
								<div key={code} className="flex items-center justify-between py-2">
									<dt className="text-gray-700">{CODE_LABELS[code] ?? code}</dt>
									<dd className="font-semibold">
										{count.toLocaleString()}
										{total > 0 && (
											<span className="ml-2 text-xs font-normal text-gray-500">
												({((count / total) * 100).toFixed(1)}%)
											</span>
										)}
									</dd>
								</div>
							))}
					</dl>
				</div>
			</div>
		</main>
	);
}
