"use client";

import { useEffect, useState } from "react";

const NIN_LENGTH = 11;

type Session = {
	day: string;
	slot: string;
	time: string;
	group: "A" | "B" | null;
	opensAt: string;
	closesAt: string;
};

type Details = { name: string; course: string; group: "A" | "B" | null; sessions: Session[] };

type Result =
	| null
	| { code: "nin_found" | "details" | "entered"; message?: string; details?: Details; serverNow?: string; url?: string | null }
	| {
			code:
				| "not_registered"
				| "not_verified"
				| "phone_mismatch"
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
	phone_mismatch: {
		title: "Phone number does not match",
		body: "The last four digits do not match the phone number on your registration. Please check and try again.",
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
	const [phoneLast4, setPhoneLast4] = useState("");
	const [phoneStep, setPhoneStep] = useState(false);
	const [phoneTouched, setPhoneTouched] = useState(false);
	const [touched, setTouched] = useState(false);
	const [loading, setLoading] = useState(false);
	const [result, setResult] = useState<Result>(null);

	useEffect(() => {
		if (step !== 2) return;
		const t = setInterval(() => setNow(Date.now()), 1000);
		return () => clearInterval(t);
	}, [step]);

	const ninError = !touched
		? ""
		: nin.length === 0
			? "Enter your NIN to continue."
			: nin.length !== NIN_LENGTH
				? `Your NIN must be exactly ${NIN_LENGTH} digits. You have entered ${nin.length}.`
				: "";
	const phoneError = !phoneTouched
		? ""
		: phoneLast4.length !== 4
			? "Enter the last 4 digits of your registered phone number."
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
		if (nin.length !== NIN_LENGTH || loading) return;

		setLoading(true);
		setResult(null);
		// Retry with a short random delay if the portal is busy (many candidates at once).
		let r: Result = null;
		for (let attempt = 0; attempt < 5; attempt++) {
			r = await call({ nin });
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
		} else if (r?.code === "nin_found") {
			setPhoneStep(true);
			setPhoneTouched(false);
			setPhoneLast4("");
		} else {
			setResult(r);
		}
	};

	const submitPhoneLast4 = async (e: React.FormEvent<HTMLFormElement>) => {
		e.preventDefault();
		setPhoneTouched(true);
		if (phoneLast4.length !== 4 || loading) return;

		setLoading(true);
		setResult(null);
		let r: Result = null;
		for (let attempt = 0; attempt < 5; attempt++) {
			r = await call({ nin, phoneLast4 });
			if (r?.code !== "busy" && r?.code !== "unavailable") break;
			await new Promise((res) => setTimeout(res, 800 + Math.random() * 2200));
		}
		setLoading(false);

		if (r?.code === "details" && r.details) {
			setDetails(r.details);
			setSkew(r.serverNow ? new Date(r.serverNow).getTime() - Date.now() : 0);
			setNow(Date.now());
			setEntered(false);
			setPhoneStep(false);
			setPhoneTouched(false);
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
			r = await call({ nin, phoneLast4, action: "enter" });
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
		setPhoneStep(false);
		setPhoneLast4("");
		setPhoneTouched(false);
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

	if (phoneStep) {
		return (
			<form onSubmit={submitPhoneLast4} noValidate className="space-y-5">
				<div>
					<label htmlFor="phone-last4" className="block text-lg font-bold text-[#1e1e1e]">
						Confirm your registered phone number
					</label>
					<p id="phone-last4-help" className="mt-1 text-sm text-gray-600">
						Enter the last 4 digits of the phone number on your SkillUp Imo Cohort 5 registration.
					</p>
				</div>

				<div>
					<input
						id="phone-last4"
						name="phone-last4"
						type="text"
						inputMode="numeric"
						autoComplete="off"
						maxLength={4}
						placeholder="Last 4 digits"
						value={phoneLast4}
						onChange={(e) => {
							setResult(null);
							setPhoneLast4(e.target.value.replace(/\D/g, "").slice(0, 4));
						}}
						onBlur={() => setPhoneTouched(true)}
						aria-describedby="phone-last4-help phone-last4-error"
						aria-invalid={!!phoneError}
						className={`w-full rounded-lg border-2 bg-white px-4 py-3 text-lg tracking-widest outline-none transition focus:border-primary-green ${phoneError ? "border-red-500" : "border-gray-300"}`}
					/>
					<p id="phone-last4-error" role="alert" className="mt-1.5 text-sm text-red-600">
						{phoneError}
					</p>
				</div>

				{resultBox}

				<button
					type="submit"
					disabled={phoneLast4.length !== 4 || loading}
					className={`${buttonClass} disabled:cursor-not-allowed disabled:bg-gray-300 disabled:text-gray-500 disabled:opacity-100`}
				>
					{loading ? "Verifying your phone number…" : "Continue"}
				</button>
				<button type="button" onClick={changeNin} className="w-full text-sm font-semibold text-primary-green underline">
					Use a different NIN
				</button>
			</form>
		);
	}

	if (step === 2 && details) {
		const t = now + skew;
		const open = details.sessions.find((x) => t >= +new Date(x.opensAt) && t < +new Date(x.closesAt));
		const upcoming = details.sessions
			.filter((x) => t < +new Date(x.opensAt))
			.sort((a, b) => +new Date(a.opensAt) - +new Date(b.opensAt))[0];
		const groupText = details.group
			? details.group === "A"
				? "Morning Batch"
				: "Afternoon Batch"
			: details.sessions.some((x) => x.group)
				? "Not yet assigned"
				: "No batch for this course";

		let status: { tone: "green" | "amber"; title: string; body: string };
		if (open) {
			status = {
				tone: "green",
				title: "Your exam is open",
				body: `You can enter now. The exam closes at ${open.time.split(" to ")[1]}.`,
			};
		} else if (upcoming) {
			const watDay = (ms: number) => new Date(ms + 3600000).toISOString().slice(0, 10);
			const today = watDay(t) === watDay(+new Date(upcoming.opensAt));
			status = {
				tone: "amber",
				title: today ? "Your exam starts later today" : "Your exam is not today",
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
						NIN: <strong className="tracking-widest">{nin.slice(0, 3)}••••• {nin.slice(-3)}</strong>
					</p>
					<button type="button" onClick={changeNin} className="font-semibold text-primary-green underline">
						Not you?
					</button>
				</div>

				<div>
					<h2 className="text-xl font-bold text-[#1e1e1e]">
						{greeting(t)}
						{details.name ? `, ${titleCase(details.name)}` : ""} 👋
					</h2>
					<p className="mt-1 text-sm text-gray-600">Here are your exam details.</p>
					<dl className="mt-3 divide-y divide-gray-200 rounded-lg border border-gray-200 text-sm">
						<div className="flex justify-between gap-4 p-3">
							<dt className="text-gray-600">Course</dt>
							<dd className="text-right font-semibold">{details.course}</dd>
						</div>
						<div className="flex justify-between gap-4 p-3">
							<dt className="text-gray-600">Batch</dt>
							<dd className="text-right font-semibold">{groupText}</dd>
						</div>
						<div className="flex justify-between gap-4 p-3">
							<dt className="text-gray-600">Exam day and time</dt>
							<dd className="space-y-1 text-right font-semibold">
								{details.sessions.map((x) => (
									<p key={x.opensAt}>
										{x.day}
										<span className="block font-normal text-gray-600">
											{x.slot}, {x.time}
											{x.group ? ` (${x.group === "A" ? "Morning Batch" : "Afternoon Batch"})` : ""}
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

				<button
					type="button"
					onClick={enterExam}
					disabled
					className={`${buttonClass} disabled:cursor-not-allowed disabled:bg-gray-300 disabled:text-gray-500 disabled:opacity-100`}
				>
					Enter Exam
				</button>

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
					<strong>Exactly 11 digits</strong>, for example 12345678901.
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
				disabled={nin.length !== NIN_LENGTH || loading}
				className={`${buttonClass} disabled:cursor-not-allowed disabled:bg-gray-300 disabled:text-gray-500 disabled:opacity-100`}
			>
				{loading ? "Checking your NIN…" : "Continue"}
			</button>
		</form>
	);
}
