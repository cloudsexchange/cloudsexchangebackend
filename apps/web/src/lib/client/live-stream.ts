"use client";

import type { LiveToken, LiveTrade } from "@/lib/market/live";

/**
 * One shared EventSource per browser tab.
 *
 * Every discovery surface (Top/Trending/Callouts/Trenches/New Pools/New Pairs/
 * New Tokens) and the token terminal subscribe through this module, so the tab
 * holds a single SSE connection instead of one per component. Frames are
 * parsed once and fanned out to subscribers; the connection is closed when the
 * last subscriber unsubscribes.
 */

export interface LiveFrame {
  type: string;
  token?: LiveToken;
  trade?: LiveTrade;
  stats?: {
    tokens: number;
    providers: Record<string, string>;
    listeners?: number;
    counters?: {
      chainEvents: number;
      tradesEmitted: number;
      indexerErrors: number;
      lastChainEventAt: string | null;
      avgIngestMs: number | null;
    };
  };
}

type FrameListener = (frame: LiveFrame) => void;
type StatusListener = (connected: boolean) => void;

let source: EventSource | null = null;
let connected = false;
const frameListeners = new Set<FrameListener>();
const statusListeners = new Set<StatusListener>();

function ensureSource(): void {
  if (source || typeof window === "undefined") return;
  source = new EventSource("/api/v1/market/live/stream");
  source.onopen = () => {
    connected = true;
    for (const listener of statusListeners) {
      try { listener(true); } catch { /* ignore */ }
    }
  };
  source.onerror = () => {
    connected = false;
    for (const listener of statusListeners) {
      try { listener(false); } catch { /* ignore */ }
    }
  };
  source.onmessage = (message) => {
    let frame: LiveFrame;
    try {
      frame = JSON.parse(message.data) as LiveFrame;
    } catch {
      return;
    }
    for (const listener of frameListeners) {
      try { listener(frame); } catch { /* one subscriber must not break the rest */ }
    }
  };
}

function releaseIfIdle(): void {
  if (frameListeners.size > 0 || statusListeners.size > 0) return;
  source?.close();
  source = null;
  connected = false;
}

export function subscribeLiveStream(
  onFrame: FrameListener,
  onStatus?: StatusListener,
): () => void {
  ensureSource();
  frameListeners.add(onFrame);
  if (onStatus) {
    statusListeners.add(onStatus);
    onStatus(connected);
  }
  return () => {
    frameListeners.delete(onFrame);
    if (onStatus) statusListeners.delete(onStatus);
    releaseIfIdle();
  };
}

/** Current connection state, for components that render on mount. */
export function liveStreamConnected(): boolean {
  return connected;
}
