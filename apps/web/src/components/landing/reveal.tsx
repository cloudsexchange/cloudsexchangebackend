"use client";

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

/**
 * Scroll-reveal wrapper: fades + rises (+ optional blur-to-sharp) content
 * into view once. Pure CSS transition driven by an IntersectionObserver —
 * no animation library. `delay` staggers siblings; `prefers-reduced-motion`
 * and no-JS are honored in CSS.
 */
export function Reveal({
  children,
  delay = 0,
  blur = false,
  className = "",
}: {
  children: ReactNode;
  delay?: number;
  blur?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined") {
      setVisible(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setVisible(true);
          io.disconnect();
        }
      },
      { threshold: 0.12, rootMargin: "0px 0px -32px 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return (
    <div
      ref={ref}
      className={`reveal ${blur ? "reveal-blur " : ""}${visible ? "reveal-in " : ""}${className}`}
      style={{ "--reveal-delay": `${delay}ms` } as CSSProperties}
    >
      {children}
    </div>
  );
}
