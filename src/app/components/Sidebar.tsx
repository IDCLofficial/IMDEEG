"use client";

import { AnimatePresence, motion } from "framer-motion";
import Image from "next/image";
import { FiX } from "react-icons/fi";
import NavLinks from "./NavLinks";

interface SidebarProps {
  open: boolean;
  onClose: () => void;
}

const linkStagger = {
  hidden: {},
  show: {
    transition: { staggerChildren: 0.045, delayChildren: 0.08 },
  },
};

const Sidebar = ({ open, onClose }: SidebarProps) => {
  return (
    <AnimatePresence>
      {open && (
        <>
          {/* Overlay */}
          <motion.div
            aria-hidden
            onClick={onClose}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.25 }}
            className="fixed inset-0 z-[9998] h-screen w-full bg-[#1c2635]/50 backdrop-blur-sm md:hidden"
          />
          {/* Menu panel, drops down from under the navbar */}
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label="Navigation menu"
            initial={{ y: "-100%", opacity: 0.6 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: "-100%", opacity: 0.6 }}
            transition={{ type: "spring", stiffness: 260, damping: 28 }}
            className="fixed inset-x-0 top-0 z-[9999] max-h-screen overflow-y-auto rounded-b-[28px] bg-white pb-8 shadow-2xl md:hidden"
          >
            <div className="h-1 w-full bg-gradient-to-r from-primary-green via-secondary-green to-tertiary-green" />
            <div className="flex items-center justify-between px-6 py-5">
              <Image src="/logo.png" alt="logo" width={42} height={42} className="object-contain" />
              <button
                type="button"
                aria-label="Close navigation menu"
                onClick={onClose}
                className="flex h-10 w-10 items-center justify-center rounded-full bg-[#f2f4f7] text-[#1c2635] transition-colors hover:bg-[#e6e9ee]"
              >
                <FiX size={20} />
              </button>
            </div>
            <motion.div
              variants={linkStagger}
              initial="hidden"
              animate="show"
              className="px-6 pt-2"
            >
              <NavLinks mobile onClickLink={onClose} />
            </motion.div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
};

export default Sidebar;
