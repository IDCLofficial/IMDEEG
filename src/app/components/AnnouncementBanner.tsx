"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { FaBullhorn } from "react-icons/fa";
import { FiX } from "react-icons/fi";

// Edit this to change what the banner announces.
const announcement = {
	tag: "Upcoming",
	title: "SkillUp Imo Cohort 5 Pre-admission Exam",
	message: "The pre-admission exam is coming up. Read these rules carefully:",
	rules: [
		"You can only write the exam if you are registered for the SkillUp Cohort 5 program.",
		"Your NIN must be verified before you are allowed to take the exam.",
		"The exam opens only on your assigned day and time. Check the timetable.",
		"Pay attention to every instruction given for the exam.",
	],
	links: [
		{ label: "View timetable", href: "/timetable", download: false },
		{ label: "Pre-admission exam", href: "/pre-admission-exam", download: false },
	],
};

type Status = "pending" | "open" | "closed";

const OPEN = { x: 0, y: 0, scale: 1, rotate: 0, opacity: 1 };

const AnnouncementBanner = () => {
	const [status, setStatus] = useState<Status>("pending");
	const [closedTarget, setClosedTarget] = useState({ x: 0, y: 0 });
	const bannerRef = useRef<HTMLDivElement>(null);
	const iconRef = useRef<HTMLButtonElement>(null);

	// Pop the banner up shortly after the page loads.
	useEffect(() => {
		const t = setTimeout(() => setStatus("open"), 900);
		return () => clearTimeout(t);
	}, []);

	const handleClose = useCallback(() => {
		const banner = bannerRef.current?.getBoundingClientRect();
		const icon = iconRef.current?.getBoundingClientRect();
		if (banner && icon) {
			setClosedTarget({
				x: icon.left + icon.width / 2 - (banner.left + banner.width / 2),
				y: icon.top + icon.height / 2 - (banner.top + banner.height / 2),
			});
		}
		setStatus("closed");
	}, []);

	const animate =
		status === "pending"
			? { x: 0, y: 160, scale: 1, rotate: 0, opacity: 0 }
			: status === "open"
				? OPEN
				: { ...closedTarget, scale: 0.05, rotate: 540, opacity: 0 };

	return (
		<>
			{/* Dim the page while the announcement is open */}
			<motion.div
				aria-hidden
				onClick={handleClose}
				initial={{ opacity: 0 }}
				animate={{ opacity: status === "open" ? 1 : 0 }}
				transition={{ duration: 0.4 }}
				style={{ pointerEvents: status === "open" ? "auto" : "none" }}
				className="fixed inset-0 z-[55] bg-black/65 backdrop-blur-[2px]"
			/>
			<motion.div
				ref={bannerRef}
				role="region"
				aria-label="Announcement"
				aria-hidden={status !== "open"}
				initial={{ x: 0, y: 160, scale: 1, rotate: 0, opacity: 0 }}
				animate={animate}
				transition={
					status === "closed"
						? { duration: 0.7, ease: [0.5, 0, 0.75, 0] }
						: { type: "spring", stiffness: 140, damping: 20 }
				}
				style={{ pointerEvents: status === "open" ? "auto" : "none" }}
				className="fixed inset-0 m-auto h-fit z-[60] w-[calc(100vw-2rem)] max-w-xl max-h-[calc(100vh-2rem)] overflow-y-auto"
			>
				<div className="relative overflow-hidden rounded-2xl bg-white text-[#1c2635] shadow-2xl ring-1 ring-black/5">
					<div className="absolute inset-y-0 left-0 w-1.5 bg-primary-green" />
					<div className="p-5 pl-7 sm:pl-8">
						{/* Icon, title and close share one compact row so the card stays readable on narrow phones. */}
						<div className="flex items-start gap-3">
							<div className="shrink-0 flex h-10 w-10 items-center justify-center rounded-full bg-amber-400 text-[#1c2635]">
								<FaBullhorn size={18} />
							</div>
							<div className="flex-1 min-w-0 pt-0.5">
								<p className="text-xs font-semibold uppercase tracking-wider text-primary-green">
									{announcement.tag}
								</p>
								<h3 className="mt-0.5 text-base sm:text-lg font-bold leading-snug">
									{announcement.title}
								</h3>
							</div>
							<button
								type="button"
								aria-label="Close announcement"
								onClick={handleClose}
								className="-mt-1 -mr-1 shrink-0 rounded-full p-1.5 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700 transition"
							>
								<FiX size={20} />
							</button>
						</div>
						<p className="mt-3 text-sm text-neutral-600">{announcement.message}</p>
						<ol className="mt-3 list-decimal space-y-2.5 pl-5 text-sm leading-relaxed text-neutral-700 marker:text-primary-green marker:font-semibold">
							{announcement.rules.map((r) => (
								<li key={r}>{r}</li>
							))}
						</ol>
						<div className="mt-5 flex flex-wrap gap-2">
							{announcement.links.map((l, i) => (
								<Link
									key={l.href}
									href={l.href}
									{...(l.download ? { download: true } : {})}
									className={
										i === 0
											? "rounded-md bg-primary-green px-4 py-2 text-sm font-medium text-white hover:brightness-110 transition"
											: "rounded-md border border-neutral-300 px-4 py-2 text-sm font-medium text-neutral-700 hover:border-primary-green hover:text-primary-green transition"
									}
								>
									{l.label}
								</Link>
							))}
						</div>
					</div>
				</div>
			</motion.div>

			{/* Announcement icon, stacked right above the chat toggle */}
			<motion.button
				ref={iconRef}
				type="button"
				aria-label="Show announcement"
				onClick={() => setStatus("open")}
				initial={{ scale: 0 }}
				animate={{ scale: status === "closed" ? 1 : 0 }}
				transition={
					status === "closed"
						? { type: "spring", stiffness: 260, damping: 14, delay: 0.55 }
						: { duration: 0.15 }
				}
				style={{ pointerEvents: status === "closed" ? "auto" : "none" }}
				className="fixed z-50 right-4 bottom-[5.25rem] md:right-6 md:bottom-[6.25rem] h-14 w-14 md:h-16 md:w-16 rounded-full bg-amber-400 text-[#232c39] shadow-xl border-2 border-white flex items-center justify-center"
			>
				<span
					aria-hidden
					className="absolute inset-0 rounded-full bg-amber-400 animate-ping opacity-60"
				/>
				<FaBullhorn size={26} className="relative" />
				<span
					aria-hidden
					className="absolute -top-0.5 -right-0.5 h-4 w-4 rounded-full bg-red-500 border-2 border-white"
				/>
			</motion.button>
		</>
	);
};

export default AnnouncementBanner;
