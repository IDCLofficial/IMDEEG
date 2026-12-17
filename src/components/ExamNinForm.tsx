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
	| { code: "nin_found" | "details" | "entered"; message?: string; details?: Details; serverNow?: string }
	| {
			code:
				| "not_registered"
				| "not_verified"
				| "phone_mismatch"
				| "not_open"
				| "unknown_course"
				| "unavailable"
				| "rate_limited"
				| "invalid";
			message?: string;
	  };

const ERRORS: Record<string, { title: string; body: string }> = {
	not_registered: {
		title: "Not on the Cohort 5 list",
		body: "Your NIN is not on the skill up cohort 5 registration list, you are not eligible for this exam.",
	},
	phone_mismatch: {
		title: "Phone number does not match",
		body: "The last 4 digits do not match the phone number on this registration. Check the number you registered with and try again.",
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
	const [step, setStep] = useState<1 | 2 | 3>(1);
	const [details, setDetails] = useState<Details | null>(null);
	const [skew, setSkew] = useState(0);
	const [now, setNow] = useState(() => Date.now());
	const [entered, setEntered] = useState(false);
	const [ninStatus, setNinStatus] = useState<"idle" | "checking" | "verified">("idle");
	const [nin, setNin] = useState("");
	const [phone4, setPhone4] = useState("");
	const [touched, setTouched] = useState(false);
	const [loading, setLoading] = useState(false);
	const [result, setResult] = useState<Result>(null);

	useEffect(() => {
		if (step !== 3) return;
		const t = setInterval(() => setNow(Date.now()), 1000);
		return () => clearInterval(t);
	}, [step]);

	// Check the NIN automatically as soon as all 11 digits are typed.
	useEffect(() => {
		setNinStatus("idle");
		if (step !== 1 || nin.length !== NIN_LENGTH) return;
		let cancelled = false;
		setNinStatus("checking");
		setResult(null);
		call({ nin }).then((r) => {
			if (cancelled) return;
			if (r?.code === "nin_found") setNinStatus("verified");
			else {
				setNinStatus("idle");
				setResult(r);
			}
		});
		return () => {
			cancelled = true;
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [nin, step]);

	const ninError = !touched
		? ""
		: nin.length === 0
			? "Enter your NIN to continue."
			: nin.length !== NIN_LENGTH
				? `Your NIN must be exactly ${NIN_LENGTH} digits. You have entered ${nin.length}.`
				: "";
	const phoneError =
		touched && phone4.length !== 4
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
			};
		} catch {
			return { code: "unavailable", message: "Unable to connect. Check your network and try again." };
		}
	};

	const submitNin = (e: React.FormEvent<HTMLFormElement>) => {
		e.preventDefault();
		if (ninStatus !== "verified") return;
		setTouched(false);
		setResult(null);
		setStep(2);
	};

	const submitPhone = async (e: React.FormEvent<HTMLFormElement>) => {
		e.preventDefault();
		setTouched(true);
		if (phone4.length !== 4 || loading) return;

		setLoading(true);
		setResult(null);
		const r = await call({ nin, phoneLast4: phone4 });
		setLoading(false);
		if (r?.code === "details" && r.details) {
			setDetails(r.details);
			setSkew(r.serverNow ? new Date(r.serverNow).getTime() - Date.now() : 0);
			setNow(Date.now());
			setEntered(false);
			setStep(3);
		} else {
			setResult(r);
		}
	};

	const enterExam = async () => {
		if (loading) return;
		setLoading(true);
		setResult(null);
		const r = await call({ nin, phoneLast4: phone4, action: "enter" });
		setLoading(false);
		if (r?.code === "entered") setEntered(true);
		else setResult(r);
	};

	const changeNin = () => {
		setStep(1);
		setDetails(null);
		setPhone4("");
		setTouched(false);
		setResult(null);
	};

	const resultBox =
		result && result.code !== "nin_found" && result.code !== "details" && result.code !== "entered" ? (
			<div role="alert" className="rounded-lg border border-red-300 bg-red-50 p-4 text-sm text-red-800">
				<p className="font-bold">{ERRORS[result.code]?.title ?? "Something went wrong"}</p>
				<p className="mt-1">{ERRORS[result.code]?.body ?? result.message ?? "Please try again."}</p>
			</div>
		) : null;

	const buttonClass =
		"w-full rounded-lg bg-primary-green px-6 py-3 text-base font-semibold text-white transition hover:brightness-110 disabled:opacity-60";

	if (step === 3 && details) {
		const t = now + skew;
		const open = details.sessions.find((x) => t >= +new Date(x.opensAt) && t < +new Date(x.closesAt));
		const upcoming = details.sessions
			.filter((x) => t < +new Date(x.opensAt))
			.sort((a, b) => +new Date(a.opensAt) - +new Date(b.opensAt))[0];
		const groupText = details.group
			? `Group ${details.group}`
			: details.sessions.some((x) => x.group)
				? "Not yet assigned"
				: "No group for this course";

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
							<dt className="text-gray-600">Group</dt>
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
											{x.group ? ` (Group ${x.group})` : ""}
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
					disabled={!open || loading || entered}
					className={`${buttonClass} disabled:cursor-not-allowed disabled:bg-gray-300 disabled:text-gray-500 disabled:opacity-100`}
				>
					{loading ? "Checking…" : "Enter Exam"}
				</button>

				{entered && (
					<p role="status" className="rounded-lg border border-primary-green/40 bg-primary-green/10 p-4 text-sm text-gray-800">
						You have been cleared to enter. The exam room is not available on this page yet.
					</p>
				)}
				{resultBox}
			</div>
		);
	}

	if (step === 2) {
		return (
			<form onSubmit={submitPhone} noValidate className="space-y-5">
				<div className="flex items-center justify-between gap-3 rounded-lg bg-[#f4f8f6] p-3 text-sm">
					<p>
						NIN: <strong className="tracking-widest">{nin.slice(0, 3)}••••• {nin.slice(-3)}</strong>
					</p>
					<button type="button" onClick={changeNin} className="font-semibold text-primary-green underline">
						Change NIN
					</button>
				</div>

				<div>
					<label htmlFor="phone4" className="block text-lg font-bold text-[#1e1e1e]">
						Last 4 digits of your phone number
					</label>
					<p id="phone4-help" className="mt-1 text-sm text-gray-600">
						Enter the <strong>last 4 digits</strong> of the phone number you used when
						you registered for SkillUp Imo Cohort 5. For example, if it is 0803 123
						4567, enter <strong>4567</strong>.
					</p>
					<input
						id="phone4"
						name="phone4"
						type="text"
						inputMode="numeric"
						autoComplete="off"
						autoFocus
						maxLength={4}
						placeholder="Last 4 digits"
						value={phone4}
						onChange={(e) => {
							setResult(null);
							setPhone4(e.target.value.replace(/\D/g, "").slice(0, 4));
						}}
						onBlur={() => setTouched(true)}
						aria-describedby="phone4-help phone4-error"
						aria-invalid={!!phoneError}
						className={`mt-3 w-full rounded-lg border-2 bg-white px-4 py-3 text-lg tracking-widest outline-none transition focus:border-primary-green ${phoneError ? "border-red-500" : "border-gray-300"}`}
					/>
					<p id="phone4-error" role="alert" className="mt-1.5 min-h-5 text-sm text-red-600">
						{phoneError}
					</p>
				</div>

				<button type="submit" disabled={loading} className={buttonClass}>
					{loading ? "Checking your details…" : "View My Exam Details"}
				</button>

				{resultBox}
			</form>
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

			{ninStatus === "checking" && (
				<p role="status" className="text-sm text-gray-600">
					Checking your NIN…
				</p>
			)}

			{ninStatus === "verified" && (
				<div
					role="status"
					className="rounded-lg border border-primary-green/40 bg-primary-green/10 p-4 text-sm text-gray-800"
				>
					<p className="font-bold text-primary-green">NIN verified</p>
					<p className="mt-1">
						Your NIN is on the SkillUp Imo Cohort 5 list and is verified. Click Continue.
					</p>
				</div>
			)}

			{resultBox}

			<button
				type="submit"
				disabled={ninStatus !== "verified"}
				className={`${buttonClass} disabled:cursor-not-allowed disabled:bg-gray-300 disabled:text-gray-500 disabled:opacity-100`}
			>
				Continue
			</button>
		</form>
	);
}
