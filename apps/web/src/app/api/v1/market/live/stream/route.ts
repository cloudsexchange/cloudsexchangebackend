import { withApi, enforceRateLimit, clientIp } from "@/lib/api";
import {
  ensureLiveFeedReady,
  liveIntervalStats,
  liveSnapshot,
  liveStats,
  subscribeLive,
  type LiveEvent,
} from "@/lib/market/live";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
// Vercel kills functions at the plan maxDuration; without this the SSE stream
// dies early and clients only see bursts around reconnects. vercel.json pins
// this route to 300s on Pro; the in-code value is the fallback ceiling —
// EventSource auto-reconnects and the route resends a full snapshot on each
// (re)connect either way.
export const maxDuration = 300;

/**
 * Server-Sent Events stream of normalized market events.
 * The ingestion engine batches store updates every ~300ms; each LiveEvent is
 * sent as one SSE frame. Clients merge `upsert` payloads by chain:address.
 */
export const GET = withApi(async (req, meta) => {
  await enforceRateLimit(`market:stream:${clientIp(req)}`, 30, 60, meta);
  await ensureLiveFeedReady();

  const encoder = new TextEncoder();
  let unsubscribe: (() => void) | null = null;
  let heartbeat: ReturnType<typeof setInterval> | null = null;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (payload: unknown) => {
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));
        } catch {
          // client gone
        }
      };

      send({ type: "stats", stats: liveStats() } satisfies LiveEvent);

      // Resync backstop: every (re)connect receives the current snapshot, so a
      // browser that was backgrounded or lost the stream catches up without a
      // manual refresh. Subsequent updates arrive through the live subscription.
      for (const token of liveSnapshot("all", 300)) {
        send({
          type: "upsert",
          token: { ...token, intervals: liveIntervalStats(token.chain, token.tokenAddress) },
        } satisfies LiveEvent);
      }

      unsubscribe = subscribeLive((events) => {
        // Send every event — truncating a busy flush silently drops live
        // trades and upserts, which shows up as frozen prices/tables.
        for (const event of events) send(event);
      });

      heartbeat = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(`: ping ${Date.now()}\n\n`));
        } catch {
          // ignore
        }
      }, 25_000);
    },
    cancel() {
      unsubscribe?.();
      if (heartbeat) clearInterval(heartbeat);
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    },
  });
});
