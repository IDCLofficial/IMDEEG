'use client';
import Link from "next/link";
import { usePathname } from "next/navigation";
import NavLinks from "./NavLinks";
import { FiMenu, FiX } from "react-icons/fi";
import Image from "next/image";
import OfficeHours from "./OfficeHours";
import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import Sidebar from "./Sidebar";

export const Navbar = () => {
    const pathname = usePathname();
    const hideOfficeHours = pathname.startsWith("/pre-admission-exam");
    const [sidebarOpen, setSidebarOpen] = useState(false);
    
    const toggleSidebar = () => setSidebarOpen(!sidebarOpen);

    return(
        <header className={`fixed top-0 left-0 right-0 z-50 transition-all duration-300 bg-[#232c39]/20 backdrop-blur-sm`}>
            <nav className=" px-4 md:px-[3rem] py-[1.3rem] flex items-center justify-between w-full">
                <div className="w-[50px] h-[50px]">
                    {/* <Image src="/logo.png" alt="logo" width={100} height={100} /> */}
                    <Link href="/">
                        <Image src="/logo.png" alt="logo" width={50} height={50} className="object-contain"/>
                    </Link>
                </div>
                {/* Desktop NavLinks */}
                <div className="hidden md:block">
                    <NavLinks />
                </div>
                {/* Hamburger for Mobile */}
                <button
                    className="md:hidden relative z-[10000] flex h-10 w-10 items-center justify-center rounded-full text-white text-2xl transition-colors hover:bg-white/10 focus:outline-none"
                    aria-label={sidebarOpen ? "Close navigation menu" : "Open navigation menu"}
                    aria-expanded={sidebarOpen}
                    onClick={toggleSidebar}
                    >
                    <AnimatePresence mode="wait" initial={false}>
                        <motion.span
                            key={sidebarOpen ? "close" : "open"}
                            initial={{ rotate: -90, opacity: 0 }}
                            animate={{ rotate: 0, opacity: 1 }}
                            exit={{ rotate: 90, opacity: 0 }}
                            transition={{ duration: 0.18 }}
                            className="flex items-center justify-center"
                        >
                            {sidebarOpen ? <FiX className="text-black"/> : <FiMenu />}
                        </motion.span>
                    </AnimatePresence>
                </button>
            </nav>
            {!hideOfficeHours && <OfficeHours />}
            <Sidebar open={sidebarOpen} onClose={() => setSidebarOpen(false)} />
        </header>
    )
}