"use client";

import Image from "next/image";
import { useEffect, useRef } from "react";

/**
 * Hero backdrop: the site's key art (header.png, optimized to JPEG).
 * A slow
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
          src="/header-banner.jpg"
          alt=""
          className="h-full w-full object-cover will-change-transform"
          style={{ objectPosition: "center 42%" }}
          fetchPriority="high"
        />
      </div>
      {/* Cinematic grade: keep the photograph present — light unifying
          wash, readability gradients only where text/nav sit. */}
      <div className="absolute inset-0 bg-bg/15" />
      <div className="absolute inset-0 bg-gradient-to-b from-bg/70 via-bg/15 to-bg/80" />
      <div className="absolute inset-0 bg-[radial-gradient(90%_70%_at_65%_40%,transparent_35%,rgba(5,6,8,0.4)_100%)]" />
    </div>
  );
}
