"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { Menu, X } from "lucide-react";

const LINKS = [
  { href: "#features", label: "Features" },
  { href: "#ecosystem", label: "Ecosystem" },
  { href: "#terminal", label: "Terminal Preview" },
  { href: "#faq", label: "FAQ" },
];

export function LandingNav() {
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <header
      className={`landing-nav-in sticky top-0 z-50 border-b transition-[background-color,border-color,box-shadow] duration-200 ${
        scrolled
          ? "border-line bg-bg/90 shadow-[0_10px_36px_-14px_rgba(0,0,0,0.9)] backdrop-blur-md"
          : "border-transparent bg-transparent"
      }`}
    >
      <nav className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-8">
        <Link href="/" className="flex min-h-11 items-center gap-2.5" aria-label="Clouds.exchange home">
          <Image src="/clouds-exchange-nobg.png" alt="" width={32} height={32} className="h-8 w-8 object-contain" />
          <span className="text-[16px] font-semibold tracking-tight text-ink">
            Clouds<span className="text-ink-2">.exchange</span>
          </span>
        </Link>
        <div className="hidden items-center gap-9 md:flex">
          {LINKS.map((link) => (
            <a
              key={link.href}
              href={link.href}
              className="text-[13.5px] text-ink-2 underline-offset-4 transition-colors hover:text-ink hover:underline hover:decoration-white/30"
            >
              {link.label}
            </a>
          ))}
        </div>

        <div className="hidden items-center gap-4 md:flex">
          <Link
            href="/login"
            className="text-[13.5px] text-ink-2 underline-offset-4 transition-colors hover:text-ink hover:underline hover:decoration-white/30"
          >
            Sign in
          </Link>
          <a
            href="#waitlist"
            className="btn-3d rounded-lg px-4 py-2 text-[13px] font-semibold text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-bright"
          >
            Join waitlist
          </a>
        </div>

        <button
          type="button"
          className="flex h-11 w-11 items-center justify-center rounded-md text-ink-2 hover:bg-hover hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand md:hidden"
          aria-expanded={open}
          aria-label={open ? "Close menu" : "Open menu"}
          onClick={() => setOpen((v) => !v)}
        >
          {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      </nav>

      {open ? (
        <div className="border-t border-line bg-bg px-4 pb-4 pt-2 md:hidden">
          <div className="flex flex-col gap-1">
            {LINKS.map((link) => (
              <a
                key={link.href}
                href={link.href}
                onClick={() => setOpen(false)}
                className="rounded-lg px-3 py-3 text-[14px] text-ink-2 transition-colors hover:bg-hover hover:text-ink"
              >
                {link.label}
              </a>
            ))}
            <Link
              href="/login"
              onClick={() => setOpen(false)}
              className="rounded-lg px-3 py-3 text-[14px] text-ink-2 transition-colors hover:bg-hover hover:text-ink"
            >
              Sign in
            </Link>
            <a
              href="#waitlist"
              onClick={() => setOpen(false)}
              className="btn-3d mt-1 rounded-lg px-3.5 py-3 text-center text-[14px] font-semibold text-white"
            >
              Join waitlist
            </a>
          </div>
        </div>
      ) : null}
    </header>
  );
}
