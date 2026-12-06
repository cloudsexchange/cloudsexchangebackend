"use client";

import { useCallback, useEffect, useState } from "react";
import { DISCOVERY_INTERVALS, INTERVAL_STORAGE_KEY, type DiscoveryInterval } from "@/lib/market/intervals";
import { cn } from "@/lib/utils";

/**
 * Shared discovery interval state, persisted in localStorage so the choice
 * stays synchronized across Discover tabs and discovery pages.
 */
export function useDiscoveryInterval(): [DiscoveryInterval, (next: DiscoveryInterval) => void] {
  const [interval, setIntervalState] = useState<DiscoveryInterval>("24h");

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(INTERVAL_STORAGE_KEY);
      if (saved && DISCOVERY_INTERVALS.some((i) => i.id === saved)) {
        setIntervalState(saved as DiscoveryInterval);
      }
    } catch {
      // storage unavailable — keep default
    }
  }, []);

  const setInterval = useCallback((next: DiscoveryInterval) => {
    setIntervalState(next);
    try {
      window.localStorage.setItem(INTERVAL_STORAGE_KEY, next);
    } catch {
      // ignore
    }
  }, []);

  return [interval, setInterval];
}

export function IntervalPicker({
  value,
  onChange,
  className,
}: {
  value: DiscoveryInterval;
  onChange: (next: DiscoveryInterval) => void;
  className?: string;
}) {
  return (
    <div
      className={cn("flex h-7 items-center rounded-md border border-line bg-elevated px-1", className)}
      role="group"
      aria-label="Metrics interval"
    >
      {DISCOVERY_INTERVALS.map((item) => (
        <button
          key={item.id}
          type="button"
          onClick={() => onChange(item.id)}
          aria-pressed={value === item.id}
          className={cn(
            "focus-ring h-5 rounded px-1.5 text-[10px] font-medium transition-colors",
            value === item.id ? "bg-brand text-white" : "text-ink-3 hover:text-ink",
          )}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}
