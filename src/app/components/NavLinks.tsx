"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import React, { useEffect, useRef, useState } from "react";

const navLinks = [
	{ label: "Home", href: "/" },
	{ label: "About Us", href: "/about-us" },
	{ label: "Departments", href: "/departments" },
	{ label: "Projects", href: "/projects" },
	{ label: "Data", href: "/data" },
	{ label: "Policy Repository", href: "/policy-repository" },
	{ label: "News", href: "/news" },
	{ label: "Events", href: "/events" },
	{ label: "Media", href: "/media" },
	{ label: "Contact Us", href: "/contact-us" },
];

const skillUpMenu = {
	label: "Skill Up",
	items: [
		{ label: "Skill Up registration", href: "/skill-up" },
		{ label: "Pre-admission exam", href: "/pre-admission-exam" },
		{ label: "Exam timetable", href: "/timetable" },
	],
};

interface NavLinksProps {
	mobile?: boolean;
	onClickLink?: () => void;
}

const NavLinks = ({ mobile = false, onClickLink }: NavLinksProps) => {
	const pathname = usePathname();
	const [open, setOpen] = useState(false);
	const menuRef = useRef<HTMLLIElement>(null);

	useEffect(() => {
		const handler = (e: MouseEvent) => {
			if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
				setOpen(false);
			}
		};
		document.addEventListener("mousedown", handler);
		return () => document.removeEventListener("mousedown", handler);
	}, []);

	const menuActive = skillUpMenu.items.some(
		(i) => pathname.split("/")[1] === i.href.split("/")[1],
	);

	return (
		<nav>
			<ul
				className={
					mobile
						? "flex flex-col gap-6 mt-8"
						: "flex items-center gap-6 list-none p-0 m-0"
				}
			>
				{navLinks.map((link) => (
					<li key={link.label}>
						<Link
							href={link.href}
							className={`hover:text-tertiary-green transition-colors duration-200 ${pathname.split("/")[1] === link.href.split("/")[1] ? "text-tertiary-green" : mobile ? "text-white text-lg font-semibold" : "text-white text-base font-medium"}`}
							onClick={onClickLink}
						>
							{link.label}
						</Link>
					</li>
				))}
				<li
					ref={menuRef}
					className="relative"
					onMouseEnter={() => !mobile && setOpen(true)}
					onMouseLeave={() => !mobile && setOpen(false)}
				>
					<button
						type="button"
						aria-haspopup="menu"
						aria-expanded={open}
						onClick={() => setOpen((o) => !o)}
						className={`flex items-center gap-1 hover:text-tertiary-green transition-colors duration-200 ${menuActive ? "text-tertiary-green" : mobile ? "text-white text-lg font-semibold" : "text-white text-base font-medium"}`}
					>
						{skillUpMenu.label}
						<span
							aria-hidden
							className={`inline-block text-xs transition-transform duration-200 ${open ? "rotate-180" : ""}`}
						>
							▼
						</span>
					</button>
					{open && (
						<ul
							role="menu"
							className={
								mobile
									? "flex flex-col gap-4 mt-4 ml-4 list-none p-0"
									: "absolute right-0 top-full z-50 mt-4 min-w-52 list-none p-2 rounded-md bg-[#232c39] shadow-lg before:content-[''] before:absolute before:-top-1.5 before:right-6 before:size-3 before:rotate-45 before:bg-[#232c39] after:content-[''] after:absolute after:-top-4 after:inset-x-0 after:h-4"
							}
						>
							{skillUpMenu.items.map((item) => (
								<li key={item.label} role="none">
									<Link
										role="menuitem"
										href={item.href}
										className={`block whitespace-nowrap hover:text-tertiary-green transition-colors duration-200 ${mobile ? "text-white text-base" : "text-white px-3 py-2"}`}
										onClick={() => {
											setOpen(false);
											onClickLink?.();
										}}
									>
										{item.label}
									</Link>
								</li>
							))}
						</ul>
					)}
				</li>
			</ul>
		</nav>
	);
};

export default NavLinks;
