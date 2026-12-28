"use client";

import { useEffect, useState } from "react";

const NIN_LENGTH = 11;
const RESULT_URL = "https://idcl-form-ninja-rho.vercel.app/check-result";

type Session = {
	day: string;
	slot: string;
	time: string;
	stream: string | null;
	batch: string | null;
	opensAt: string;
	closesAt: string;
};

type Details = {
	name: string;
	course: string;
	stream: string | null;
	batch: string | null;
	rewrite?: boolean;
	rewriteReason?: "scheduled" | "missed";
	congratsAt?: string;
	sessions: Session[];
};

type Result =
	| null
	| { code: "details" | "entered"; message?: string; details?: Details; serverNow?: string; url?: string | null }
	| {
			code:
				| "not_registered"
				| "not_verified"
				| "not_open"
				| "unknown_course"
				| "unavailable"
				| "busy"
				| "rate_limited"
				| "invalid";
			message?: string;
	  };

const ERRORS: Record<string, { title: string; body: string }> = {
	not_registered: {
		title: "Not on the Cohort 5 list",
		body: "Your NIN is not on the skill up cohort 5 registration list, you are not eligible for this exam.",
	},
	unknown_course: {
		title: "Course not on timetable",
		body: "We could not find a timetable for your course. Please contact the SkillUp Imo support team.",
	},
	not_verified: {
		title: "NIN not verified",
		body: "Your NIN is not verified, you are not eligible for this pre admission.",
	},
};

const titleCase = (name: string) =>
	name
		.toLowerCase()
		.replace(/(^|[\s'-])(\p{L})/gu, (_, sep: string, ch: string) => sep + ch.toUpperCase());

// Greeting by the hour in West Africa Time (UTC+1).
const greeting = (ms: number) => {
	const hour = new Date(ms + 3600000).getUTCHours();
	return hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
};

export function ExamNinForm() {
	const [step, setStep] = useState<1 | 2>(1);
	const [details, setDetails] = useState<Details | null>(null);
	const [skew, setSkew] = useState(0);
	const [now, setNow] = useState(() => Date.now());
	const [entered, setEntered] = useState(false);
	const [examUrl, setExamUrl] = useState<string | null>(null);
	const [nin, setNin] = useState("");
	const [touched, setTouched] = useState(false);
	const [loading, setLoading] = useState(false);
	const [result, setResult] = useState<Result>(null);

	useEffect(() => {
		if (step !== 2) return;
		const t = setInterval(() => setNow(Date.now()), 1000);
		return () => clearInterval(t);
	}, [step]);

	// 10 digits is accepted too: a dropped leading zero is the usual reason an 11-digit NIN comes in short.
	const isUsableNin = (n: string) => n.length === NIN_LENGTH - 1 || n.length === NIN_LENGTH;
	const fullNin = (n: string) => (n.length === NIN_LENGTH - 1 ? `0${n}` : n);

	const ninError = !touched
		? ""
		: nin.length === 0
			? "Enter your NIN to continue."
			: !isUsableNin(nin)
				? `Your NIN must be 10 or 11 digits. You have entered ${nin.length}.`
				: "";
	const call = async (payload: Record<string, string>): Promise<Result> => {
		try {
			const res = await fetch("/api/pre-admission-exam/verify", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(payload),
			});
			const data = await res.json();
			return {
				code: data.code ?? "unavailable",
				message: data.message,
				details: data.details,
				serverNow: data.serverNow,
				url: data.url,
			};
		} catch {
			return { code: "unavailable", message: "Unable to connect. Check your network and try again." };
		}
	};

	// The NIN is checked only when the candidate clicks the button.
	const submitNin = async (e: React.FormEvent<HTMLFormElement>) => {
		e.preventDefault();
		setTouched(true);
		if (!isUsableNin(nin) || loading) return;
		const payload = fullNin(nin);

		setLoading(true);
		setResult(null);
		// Retry with a short random delay if the portal is busy (many candidates at once).
		let r: Result = null;
		for (let attempt = 0; attempt < 5; attempt++) {
			r = await call({ nin: payload });
			if (r?.code !== "busy" && r?.code !== "unavailable") break;
			await new Promise((res) => setTimeout(res, 800 + Math.random() * 2200));
		}
		setLoading(false);

		if (r?.code === "details" && r.details) {
			setDetails(r.details);
			setSkew(r.serverNow ? new Date(r.serverNow).getTime() - Date.now() : 0);
			setNow(Date.now());
			setEntered(false);
			setTouched(false);
			setStep(2);
		} else {
			setResult(r);
		}
	};

	const enterExam = async () => {
		if (loading) return;
		setLoading(true);
		setResult(null);
		// Retry briefly if the portal is busy, as with the NIN check.
		let r: Result = null;
		for (let attempt = 0; attempt < 4; attempt++) {
			r = await call({ nin: fullNin(nin), action: "enter" });
			if (r?.code !== "busy" && r?.code !== "unavailable") break;
			await new Promise((res) => setTimeout(res, 600 + Math.random() * 1800));
		}
		setLoading(false);
		if (r?.code === "entered") {
			setEntered(true);
			if (r.url) {
				setExamUrl(r.url);
				window.location.assign(r.url);
			}
		}
		else setResult(r);
	};

	const changeNin = () => {
		setStep(1);
		setDetails(null);
		setTouched(false);
		setResult(null);
	};

	const resultBox =
		result && result.code !== "details" && result.code !== "entered" ? (
			<div role="alert" className="rounded-lg border border-red-300 bg-red-50 p-4 text-sm text-red-800">
				<p className="font-bold">{ERRORS[result.code]?.title ?? "Something went wrong"}</p>
				<p className="mt-1">{ERRORS[result.code]?.body ?? result.message ?? "Please try again."}</p>
			</div>
		) : null;

	const buttonClass =
		"w-full rounded-lg bg-primary-green px-6 py-3 text-base font-semibold text-white transition hover:brightness-110 disabled:opacity-60";

	if (step === 2 && details) {
		const t = now + skew;
		// Lenient: once a session has opened, it stays open — we never lock candidates out for being late.
		const open = details.sessions.find((x) => t >= +new Date(x.opensAt));
		const upcoming = details.sessions
			.filter((x) => t < +new Date(x.opensAt))
			.sort((a, b) => +new Date(a.opensAt) - +new Date(b.opensAt))[0];
		const batchText = details.batch
			? details.batch
			: details.sessions.some((x) => x.batch)
				? "Not yet assigned"
				: null;
		const isRewrite = !!details.rewrite;
		// WAT (UTC+1) calendar helpers.
		const watDay = (ms: number) => new Date(ms + 3600000).toISOString().slice(0, 10);
		const endOfWatDay = (ms: number) => +new Date(`${watDay(ms)}T23:59:59.999+01:00`);
		// Exam day over → congratulations + check-result CTA instead of Enter Exam.
		// Rewrite candidates use the server-sent 18:00 WAT cut-off; everyone else
		// flips once their exam date (WAT) has ended.
		const congratsAtMs = details.congratsAt
			? +new Date(details.congratsAt)
			: open
				? endOfWatDay(+new Date(open.opensAt))
				: Number.NaN;
		// Only flip to congrats once nothing is upcoming (guards multi-session courses).
		const congrats = !!open && !upcoming && t >= congratsAtMs;

		let status: { tone: "green" | "amber"; title: string; body: string };
		if (congrats && open) {
			status = {
				tone: "green",
				title: "Congratulations on your exam!",
				body: `Your exam was on ${open.day}. Check your result below.`,
			};
		} else if (open) {
			const stillWithinWindow = t < +new Date(open.closesAt);
			status = {
				tone: "green",
				title: isRewrite ? "Your rewrite exam is open" : "Your exam is open",
				body: stillWithinWindow
					? `You can enter now. The exam closes at ${open.time.split(" to ")[1]}.`
					: "You can still enter now.",
			};
		} else if (upcoming) {
			const today = watDay(t) === watDay(+new Date(upcoming.opensAt));
			status = {
				tone: "amber",
				title: today
					? isRewrite
						? "Your rewrite exam starts later today"
						: "Your exam starts later today"
					: isRewrite
						? "Your rewrite exam is not today"
						: "Your exam is not today",
				body: today
					? `Your exam starts at ${upcoming.time.split(" to ")[0]} today. Please come back to this page then.`
					: `Your exam holds on ${upcoming.day}, ${upcoming.time}. Please come back to this page on that day.`,
			};
		} else {
			status = {
				tone: "amber",
				title: "Exam window ended",
				body: "Your exam time has passed. If you missed your exam, please contact the SkillUp Imo support team.",
			};
		}

		return (
			<div className="space-y-5">
				<div className="flex items-center justify-between gap-3 rounded-lg bg-[#f4f8f6] p-3 text-sm">
					<p>
						NIN: <strong className="tracking-widest">{fullNin(nin).slice(0, 3)}••••• {fullNin(nin).slice(-3)}</strong>
					</p>
					<button type="button" onClick={changeNin} className="font-semibold text-primary-green underline">
						Not you?
					</button>
				</div>

				{isRewrite && !congrats && details.rewriteReason !== "missed" && (
					<div
						role="status"
						className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900"
					>
						<p className="font-bold">Rewrite (make-up) exam</p>
						<p className="mt-1">
							You have been scheduled for a rewrite. This is your make-up exam — it holds on{" "}
							<strong>
								{details.sessions[0]?.day}, {details.sessions[0]?.time}
							</strong>
							. Come back to this page at that time and click <strong>Enter Exam</strong>.
						</p>
					</div>
				)}
				{isRewrite && !congrats && details.rewriteReason === "missed" && (
					<div
						role="status"
						className="rounded-lg border border-blue-300 bg-blue-50 p-4 text-sm text-blue-900"
					>
						<p className="font-bold">You missed your exam day</p>
						<p className="mt-1">
							You didn&apos;t sit your exam on your scheduled day, so you qualify for a rewrite.
							Your make-up exam holds today,{" "}
							<strong>
								{details.sessions[0]?.day}, {details.sessions[0]?.time}
							</strong>
							.
						</p>
					</div>
				)}

				<div>
					<h2 className="text-xl font-bold text-[#1e1e1e]">
						{greeting(t)}
						{details.name ? `, ${titleCase(details.name)}` : ""} 👋
					</h2>
					<p className="mt-1 text-sm text-gray-600">
						{isRewrite ? "Here are your rewrite exam details." : "Here are your exam details."}
					</p>
					<dl className="mt-3 divide-y divide-gray-200 rounded-lg border border-gray-200 text-sm">
						<div className="flex justify-between gap-4 p-3">
							<dt className="text-gray-600">Course</dt>
							<dd className="text-right font-semibold">{details.course}</dd>
						</div>
						{batchText && (
							<div className="flex justify-between gap-4 p-3">
								<dt className="text-gray-600">Batch</dt>
								<dd className="text-right font-semibold">{batchText}</dd>
							</div>
						)}
						<div className="flex justify-between gap-4 p-3">
							<dt className="text-gray-600">Exam day and time</dt>
							<dd className="space-y-1 text-right font-semibold">
								{details.sessions.map((x) => (
									<p key={x.opensAt}>
										{x.day}
										<span className="block font-normal text-gray-600">
											{x.batch ? `${x.batch}, ` : `${x.slot}, `}{x.time}
										</span>
									</p>
								))}
							</dd>
						</div>
					</dl>
				</div>

				<div
					role="status"
					className={`rounded-lg border p-4 text-sm ${status.tone === "green" ? "border-primary-green/40 bg-primary-green/10 text-gray-800" : "border-amber-300 bg-amber-50 text-amber-900"}`}
				>
					<p className={`font-bold ${status.tone === "green" ? "text-primary-green" : ""}`}>{status.title}</p>
					<p className="mt-1">{status.body}</p>
				</div>

				{congrats ? (
					<a
						href={RESULT_URL}
						target="_blank"
						rel="noopener noreferrer"
						className={`${buttonClass} block text-center`}
					>
						Check your result
					</a>
				) : (
					<button
						type="button"
						onClick={enterExam}
						disabled={!open || loading || entered}
						className={`${buttonClass} disabled:cursor-not-allowed disabled:bg-gray-300 disabled:text-gray-500 disabled:opacity-100`}
					>
						{loading ? "Checking…" : "Enter Exam"}
					</button>
				)}

				{entered && (
					<p role="status" className="rounded-lg border border-primary-green/40 bg-primary-green/10 p-4 text-sm text-gray-800">
						{examUrl ? (
							<>
								Taking you to your exam… If nothing happens,{" "}
								<a href={examUrl} className="font-semibold text-primary-green underline">
									click here to open it
								</a>
								.
							</>
						) : (
							"You are cleared to enter, but your exam link is not available yet. Please contact the SkillUp Imo support team."
						)}
					</p>
				)}
				{resultBox}
			</div>
		);
	}

	return (
		<form onSubmit={submitNin} noValidate className="space-y-5">
			<div>
				<label htmlFor="nin" className="block text-lg font-bold text-[#1e1e1e]">
					National Identification Number (NIN)
				</label>
				<p id="nin-help" className="mt-1 text-sm text-gray-600">
					Enter the <strong>11-digit NIN</strong> you used to register for SkillUp
					Imo Cohort 5.
				</p>
			</div>

			<ul className="space-y-1.5 rounded-lg bg-[#f4f8f6] p-4 text-sm text-gray-700">
				<li>
					<strong>Numbers only</strong>: no spaces, dashes or letters.
				</li>
				<li>
					<strong>10 or 11 digits</strong>, for example 12345678901.
				</li>
				<li>
					It must be <strong>your own NIN</strong>, the same one on your Cohort 5
					registration.
				</li>
				<li>
					Don&apos;t remember your NIN? Dial <strong>*346#</strong> on the phone
					number linked to it.
				</li>
			</ul>

			<div>
				<input
					id="nin"
					name="nin"
					type="text"
					inputMode="numeric"
					autoComplete="off"
					maxLength={NIN_LENGTH}
					placeholder="Enter your 11-digit NIN"
					value={nin}
					onChange={(e) => {
						setResult(null);
						setNin(e.target.value.replace(/\D/g, "").slice(0, NIN_LENGTH));
					}}
					onBlur={() => setTouched(true)}
					aria-describedby="nin-help nin-count nin-error"
					aria-invalid={!!ninError}
					className={`w-full rounded-lg border-2 bg-white px-4 py-3 text-lg tracking-widest outline-none transition focus:border-primary-green ${ninError ? "border-red-500" : "border-gray-300"}`}
				/>
				<div className="mt-1.5 flex items-start justify-between gap-3 text-sm">
					<p id="nin-error" role="alert" className="text-red-600">
						{ninError}
					</p>
					<p id="nin-count" className="shrink-0 text-gray-500">
						{nin.length}/{NIN_LENGTH}
					</p>
				</div>
			</div>

			{resultBox}

			<button
				type="submit"
				disabled={!isUsableNin(nin) || loading}
				className={`${buttonClass} disabled:cursor-not-allowed disabled:bg-gray-300 disabled:text-gray-500 disabled:opacity-100`}
			>
				{loading ? "Checking your NIN…" : "Continue"}
			</button>
		</form>
	);
}
