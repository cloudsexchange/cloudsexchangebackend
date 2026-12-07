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
const latencySamples: number[] = [];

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
    const receivedAt = Date.now();
    let frame: LiveFrame;
    try {
      frame = JSON.parse(message.data) as LiveFrame;
    } catch {
      return;
    }
    // Browser-receipt latency: frame arrival minus the trade's own timestamp.
    // Samples feed the P50/P95/P99 readout on the token terminal.
    const ts = frame.trade?.timestamp;
    if (typeof ts === "string") {
      const eventMs = Date.parse(ts);
      if (Number.isFinite(eventMs)) {
        const latency = receivedAt - eventMs;
        if (latency >= 0 && latency < 300_000) {
          latencySamples.push(latency);
          if (latencySamples.length > 500) latencySamples.splice(0, latencySamples.length - 500);
        }
      }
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

/**
 * Batched variant of subscribeLiveStream. The server emits one SSE frame per
 * event, so a busy flush can deliver hundreds of frames back-to-back. Consumers
 * that rebuild a Map/array per frame would do O(frames × size) work per batch;
 * this collects frames and delivers them as one array every `flushMs` instead.
 */
export function subscribeLiveBatched(
  onBatch: (frames: LiveFrame[]) => void,
  onStatus?: StatusListener,
  flushMs = 200,
): () => void {
  let pending: LiveFrame[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;
  const flush = () => {
    timer = null;
    if (pending.length === 0) return;
    const batch = pending;
    pending = [];
    try {
      onBatch(batch);
    } catch {
      // subscriber errors must not break the stream
    }
  };
  const unsubscribe = subscribeLiveStream((frame) => {
    pending.push(frame);
    if (!timer) timer = setTimeout(flush, flushMs);
  }, onStatus);
  return () => {
    unsubscribe();
    if (timer) clearTimeout(timer);
    pending = [];
  };
}

/** Current connection state, for components that render on mount. */
export function liveStreamConnected(): boolean {
  return connected;
}

export interface LiveLatencyStats {
  samples: number;
  p50Ms: number | null;
  p95Ms: number | null;
  p99Ms: number | null;
}

function percentile(sorted: number[], p: number): number | null {
  if (sorted.length === 0) return null;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, idx)];
}

/** Rolling browser-receipt latency percentiles for live trade frames. */
export function liveLatencyStats(): LiveLatencyStats {
  const sorted = [...latencySamples].sort((a, b) => a - b);
  return {
    samples: sorted.length,
    p50Ms: percentile(sorted, 50),
    p95Ms: percentile(sorted, 95),
    p99Ms: percentile(sorted, 99),
  };
}
