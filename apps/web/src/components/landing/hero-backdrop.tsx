"use client";

import Image from "next/image";
import { useEffect, useRef } from "react";

/**
 * Hero backdrop: NASA Spitzer Rho Ophiuchi dust-cloud photography
 * (PIA10182, public domain), color-graded to the navy/teal
 * brand palette, with a slow
 * ken-burns drift and scroll parallax. Both effects are disabled under
 * prefers-reduced-motion.
 */
export function HeroBackdrop() {
  const imgRef = useRef<HTMLImageElement>(null);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const onScroll = () => {
      const el = imgRef.current;
      if (el) el.style.transform = `translateY(${window.scrollY * 0.12}px)`;
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <div className="absolute -top-[20%] left-0 h-[140%] w-full overflow-hidden" aria-hidden="true">
      <div className="hero-kenburns absolute inset-0">
        {/* eslint-disable-next-line @next/next/no-img-element -- fullscreen backdrop, next/image fill would fight the parallax transform */}
        <img
          ref={imgRef}
          src="/hero-space.jpg"
          alt=""
          className="h-full w-full object-cover will-change-transform"
          style={{ objectPosition: "center 35%" }}
          fetchPriority="high"
        />
      </div>
      {/* Cinematic grade: deep navy unification + readability gradients. */}
      <div className="absolute inset-0 bg-bg/35" />
      <div className="absolute inset-0 bg-gradient-to-b from-bg/80 via-bg/25 to-bg" />
      <div className="absolute inset-0 bg-[radial-gradient(80%_60%_at_50%_45%,transparent_30%,rgba(5,6,8,0.55)_100%)]" />
    </div>
  );
}
