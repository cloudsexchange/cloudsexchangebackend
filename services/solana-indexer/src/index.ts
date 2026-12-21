#!/usr/bin/env node
import { createServer, type Server } from "node:http";
import { hostname } from "node:os";
import WebSocket from "ws";
import {
  decodeSolanaTransaction,
  SOLANA_SUBSCRIBE_PROGRAMS,
  SOLANA_WATCH_PROGRAMS,
  type DecodedSolanaEvent,
  type HeliusTransaction,
} from "@clouds/core/solana";
import { Redis } from "@upstash/redis";
import { MOBULA_PRIORITY } from "@clouds/core";
import { ConfigError, readConfig, type WorkerConfig } from "./config";
import { createLogger } from "./logger";
import { CandleStore } from "./candles";
import { LatencyTracker } from "./latency";
import { MobulaWorker, MOBULA_DEFAULTS } from "./mobula";
import { fetchSolPriceUsd } from "./price";
import { createHash } from "node:crypto";
import { PumpPortalFeed } from "./pumpportal";
import { RedisSink, type HealthSnapshot } from "./redis";
import { getVersion } from "./rpc";
import { TransactionQueue, type QueueJob } from "./txqueue";

/**
 * Standalone Solana indexer for Railway.
 *
 * Free-tier pipeline:
 *   logsSubscribe (program logs) -> getTransaction (jsonParsed) -> decode ->
 *   Upstash Redis (public REST) -> Vercel.
 *
 * `transactionSubscribe` is deliberately NOT used: it is a Helius enhanced
 * WebSocket method that the free plan does not expose. `logsSubscribe` is the
 * standard Solana method and works on every plan.
 *
 * This process never starts Next.js and never touches Supabase service-role
 * credentials or wallet keys.
 */

const SERVICE = "solana-indexer";
const log = createLogger(SERVICE);
const startedAt = new Date();
const workerId = process.env.WORKER_ID?.trim() || `${hostname()}:${process.pid}`;
const version = process.env.npm_package_version ?? "0.1.0";

const config = loadConfig();
const sink = config.redis ? new RedisSink(config.redis.url, config.redis.token) : null;
const candleStore = sink
  ? new CandleStore(
      (key, value, ttl) => sink.setJson(key, value, ttl),
      (keys) => sink.deleteKeys(keys),
    )
  : null;
const mobula = config.redis
  ? new MobulaWorker(
      new Redis({
        url: config.redis.url,
        token: config.redis.token,
        automaticDeserialization: false,
        retry: { retries: 1, backoff: () => 200 },
      }),
      {
        enabled: config.mobula.enabled,
        apiKey: config.mobula.apiKey,
        maxRps: config.mobula.maxRps,
        maxDailyRequests: config.mobula.maxDailyRequests,
        baseUrl: config.mobula.baseUrl,
        metaTtlSeconds: MOBULA_DEFAULTS.metaTtlSeconds,
        maxAttempts: MOBULA_DEFAULTS.maxAttempts,
        jobMaxAgeMs: MOBULA_DEFAULTS.jobMaxAgeMs,
        tickMs: MOBULA_DEFAULTS.tickMs,
      },
    )
  : null;
const latency = new LatencyTracker();

interface Counters {
  notifications: number;
  signatures: number;
  duplicates: number;
  fetchCompleted: number;
  trades: number;
  discoveries: number;
  events: number;
  ignored: number;
  decodeErrors: number;
  published: number;
  publishErrors: number;
  reconnects: number;
  queueDrops: number;
}

const counters: Counters = {
  notifications: 0,
  signatures: 0,
  duplicates: 0,
  fetchCompleted: 0,
  trades: 0,
  discoveries: 0,
  events: 0,
  ignored: 0,
  decodeErrors: 0,
  published: 0,
  publishErrors: 0,
  reconnects: 0,
  queueDrops: 0,
};

const MAX_SEEN = 50_000;
const seen = new Set<string>();
const outboxEvents: string[] = [];
const outboxTrades: string[] = [];
const timers: ReturnType<typeof setInterval>[] = [];
let publishBackoffMs = 0;
let publishBackoffUntil = 0;
/**
 * Candle interest published by the web app: `${mint}:${intervalSec}` -> epoch
 * ms of the last chart request. Only focused keys are persisted, so Redis
 * write volume follows real viewers instead of every token the feed sees.
 */
const CANDLE_FOCUS_KEY = "clouds:solana:candle-focus";
const CANDLE_FOCUS_TTL_MS = 180_000;
/**
 * Mints with an open chart or trade panel, derived from the focus hash.
 * `null` means "not read yet" and keeps the previous publish-all behaviour so a
 * Redis hiccup degrades to extra writes instead of hiding data. An empty set
 * means no viewers, so per-mint trade lists are skipped entirely.
 */
let focusMints: Set<string> | null = null;
/** Per-mint swap window served to charts and the trades panel. */
const MINT_TRADES_MAX = 200;
const MINT_TRADES_TTL_SECONDS = 3_600;
const requestIdToProgram = new Map<number, string>();
const subscriptionToProgram = new Map<number, string>();
/** Launchpad traffic jumps the fetch queue — new-token discovery is the feed. */
const PROGRAM_KIND_BY_ID = new Map(SOLANA_WATCH_PROGRAMS.map((program) => [program.id, program.kind]));

/** Low-priority Mobula backfill for freshly discovered mints. Deduped + budgeted downstream. */
function enqueueMobulaEnrichment(mint: string | null | undefined): void {
  if (!mint || !mobula) return;
  void mobula.enqueue("solana", mint, MOBULA_PRIORITY.discovery).catch(() => undefined);
}

/**
 * Programs actually subscribed over logsSubscribe. SOLANA_INDEXER_PROGRAMS
 * narrows this to an allowlist (labels like "pumpfun" or kinds like
 * "launchpad") so the bounded getTransaction budget goes to the programs
 * that matter instead of being drowned by the busiest DEX programs.
 */
const SUBSCRIBE_PROGRAMS = (() => {
  const wanted = config.subscribePrograms;
  let base = SOLANA_SUBSCRIBE_PROGRAMS;
  if (wanted.length > 0) {
    const set = new Set(wanted);
    const filtered = SOLANA_SUBSCRIBE_PROGRAMS.filter(
      (program) => set.has(program.label) || set.has(program.kind),
    );
    if (filtered.length === 0) {
      log("warn", "SOLANA_INDEXER_PROGRAMS matched no subscribed programs; subscribing to all", {
        requested: wanted,
      });
    } else {
      base = filtered;
    }
  }
  // Cost control: programs already covered by PumpPortal's funded trade
  // stream are excluded from logsSubscribe so every notification does not
  // also cost a getTransaction fetch. Skipped when an explicit allowlist is
  // set — an operator naming programs wants exactly those.
  if (config.excludedPrograms.length > 0) {
    const excluded = new Set(config.excludedPrograms);
    const kept = base.filter(
      (program) => !excluded.has(program.label) && !excluded.has(program.id),
    );
    if (kept.length !== base.length) {
      log("info", "excluding PumpPortal-covered programs from logsSubscribe", {
        excluded: base.filter((p) => !kept.includes(p)).map((p) => p.label),
        remaining: kept.map((p) => p.label),
      });
      return kept;
    }
  }
  return base;
})();

let ws: WebSocket | null = null;
let connected = false;
let connectedAt: string | null = null;
let subscriptionsRequested = 0;
let subscriptionsAcked = 0;
let lastPongAt = 0;
let lastEventAt: string | null = null;
let lastTradeAt: string | null = null;
let lastSignature: string | null = null;
let lastTokenMint: string | null = null;
let solPriceUsd: number | null = null;
let solPriceUpdatedAt: string | null = null;
let reconnectAttempt = 0;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let pingTimer: ReturnType<typeof setInterval> | null = null;
/** Active WebSocket endpoint; rotates through config.wsEndpoints on auth rejection. */
let wsEndpointIndex = 0;
let rotateWsOnClose = false;
function currentWsUrl(): string {
  return config.wsEndpoints[wsEndpointIndex % config.wsEndpoints.length] ?? config.heliusWsUrl;
}
let healthServer: Server | null = null;
let shuttingDown = false;
let requestId = 0;
let txQueue: TransactionQueue | null = null;
let pumpPortal: PumpPortalFeed | null = null;
let pumpPortalStatus = "disabled";
/** PumpPortal is a first-class feed, so its socket counts for liveness. */
let pumpPortalOpen = false;

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "invalid";
  }
}

function loadConfig(): WorkerConfig {
  try {
    return readConfig(process.env);
  } catch (error) {
    if (error instanceof ConfigError) {
      log("error", "invalid configuration; refusing to start", {
        reason: error.message,
        missing: error.missing,
        problems: error.problems,
        hint:
          "Railway needs HELIUS_API_KEY plus UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN. " +
          "Use SOLANA_INDEXER_ALLOW_LOCAL_ONLY=true only for local diagnostics; it disables distribution to Vercel.",
      });
    } else {
      log("error", "failed to read configuration; refusing to start", {
        reason: error instanceof Error ? error.message : String(error),
      });
    }
    process.exit(1);
  }
}

function describePumpPortal(pumpPortal: PumpPortalFeed | null): string {
  if (!pumpPortal) return "disabled";
  if (!pumpPortal.configured) return "discovery-only (PUMPPORTAL_API_KEY not set on worker)";
  if (pumpPortal.blocked) return `blocked: ${pumpPortal.rejection ?? "linked wallet unfunded or key invalid"}`;
  return pumpPortal.status.startsWith("open:discovery-only") ? pumpPortal.status : "live";
}

function snapshot(status: "running" | "stopped" = "running"): HealthSnapshot {
  return {
    ok: status === "running",
    service: SERVICE,
    heartbeatAt: new Date().toISOString(),
    version,
    workerId,
    pid: process.pid,
    status,
    startedAt: startedAt.toISOString(),
    uptimeSec: Math.round((Date.now() - startedAt.getTime()) / 1_000),
    connected,
    connectedAt,
    /** Per-feed liveness: either socket alone is enough to carry live data. */
    feeds: { helius: connected, pumpportal: pumpPortalOpen },
    subscriptions: { requested: subscriptionsRequested, acknowledged: subscriptionsAcked },
    solPriceUsd,
    solPriceUpdatedAt,
    counters: { ...counters },
    queue: txQueue ? { ...txQueue.stats() } : undefined,
    latency: latency.snapshot(),
    mobula: mobula?.getStats(),
    pumpportal: pumpPortalStatus,
    lastEventAt,
    lastTradeAt,
    lastSignature,
    lastTokenMint,
    wsHost: hostOf(currentWsUrl()),
    wsEndpoints: config.wsEndpoints.length,
    redis: sink ? "configured" : "disabled",
    mode: sink ? "distributed" : "local-only",
    tradesKey: sink ? config.tradesKey : null,
    eventsKey: sink ? config.eventsKey : null,
  };
}

async function refreshSolPrice(): Promise<void> {
  try {
    const price = await fetchSolPriceUsd();
    if (price == null) throw new Error("DexScreener returned no SOL pair");
    const changed = solPriceUsd == null || Math.abs(price - solPriceUsd) / price > 0.005;
    solPriceUsd = price;
    solPriceUpdatedAt = new Date().toISOString();
    if (changed) {
      log("info", "SOL reference price updated", { solPriceUsd: price, source: "dexscreener" });
    }
  } catch (error) {
    log("warn", "SOL price refresh failed", {
      error: error instanceof Error ? error.message : String(error),
      impact: "WSOL-quoted swaps are skipped until a price is available",
    });
  }
}

function remember(signature: string): void {
  seen.add(signature);
  if (seen.size <= MAX_SEEN) return;
  const oldest = seen.values().next().value;
  if (oldest) seen.delete(oldest);
}

function connect(): void {
  if (shuttingDown) return;
  reconnectAttempt += 1;
  const endpoint = currentWsUrl();
  log("info", "connecting to Solana WebSocket", {
    attempt: reconnectAttempt,
    host: hostOf(endpoint),
    endpoint: (wsEndpointIndex % config.wsEndpoints.length) + 1,
    endpoints: config.wsEndpoints.length,
    method: "logsSubscribe",
    programs: SUBSCRIBE_PROGRAMS.length,
  });

  let socket: WebSocket;
  try {
    socket = new WebSocket(endpoint, { handshakeTimeout: 15_000 });
  } catch (error) {
    log("error", "could not construct Helius WebSocket", {
      error: error instanceof Error ? error.message : String(error),
    });
    scheduleReconnect("constructor failed");
    return;
  }
  ws = socket;

  socket.on("open", () => {
    connected = true;
    connectedAt = new Date().toISOString();
    lastPongAt = Date.now();
    reconnectAttempt = 0;
    rotateWsOnClose = false;
    subscriptionsAcked = 0;
    requestIdToProgram.clear();
    subscriptionToProgram.clear();
    subscriptionsRequested = SUBSCRIBE_PROGRAMS.length;
    log("info", "Helius WebSocket open", {
      subscriptions: subscriptionsRequested,
      programs: SUBSCRIBE_PROGRAMS.map((program) => program.label),
    });

    for (const program of SUBSCRIBE_PROGRAMS) {
      requestId += 1;
      requestIdToProgram.set(requestId, program.id);
      try {
        socket.send(JSON.stringify({
          jsonrpc: "2.0",
          id: requestId,
          method: "logsSubscribe",
          params: [
            { mentions: [program.id] },
            { commitment: "confirmed" },
          ],
        }));
      } catch (error) {
        log("error", "failed to send logsSubscribe", {
          program: program.label,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    startPing(socket);
    void flushHealth();
  });

  socket.on("message", (data) => handleMessage(data));
  socket.on("pong", () => {
    lastPongAt = Date.now();
  });
  socket.on("error", (error) => {
    log("error", "Helius WebSocket error", { error: error.message });
  });
  socket.on("unexpected-response", (request, response) => {
    const status = response.statusCode;
    log("error", "Solana WebSocket rejected the upgrade", {
      statusCode: status,
      host: hostOf(endpoint),
      hint: status === 401 || status === 403
        ? "Endpoint rejected the connection (bad key or blocked host). Rotating to the next configured endpoint; public mainnet RPC is the final fallback."
        : status === 429
          ? "Rate limited — reconnect backoff will retry."
          : undefined,
    });
    // A rejected handshake is not fixed by retrying the same host. Rotate to
    // the key-derived official endpoint / public mainnet and reconnect quickly.
    if ((status === 401 || status === 403 || status === 404) && config.wsEndpoints.length > 1) {
      wsEndpointIndex = (wsEndpointIndex + 1) % config.wsEndpoints.length;
      rotateWsOnClose = true;
      reconnectAttempt = 0;
      log("warn", "rotating Solana WebSocket endpoint", {
        rejectedHost: hostOf(endpoint),
        nextHost: hostOf(currentWsUrl()),
        endpoints: config.wsEndpoints.length,
      });
    }
    // ws leaves the HTTP request dangling when this event has a listener;
    // destroy it so 'close' fires and the reconnect scheduler engages.
    try {
      request.destroy();
    } catch {
      // close handler schedules the reconnect
    }
    try {
      socket.terminate();
    } catch {
      // close handler schedules the reconnect
    }
  });
  socket.on("close", (code, reason) => {
    connected = false;
    connectedAt = null;
    subscriptionsAcked = 0;
    subscriptionToProgram.clear();
    if (pingTimer) {
      clearInterval(pingTimer);
      pingTimer = null;
    }
    ws = null;
    if (!shuttingDown) {
      log("warn", "Helius WebSocket closed", {
        code,
        reason: reason.toString().slice(0, 200) || undefined,
        counters: { ...counters },
      });
      void flushHealth();
      scheduleReconnect(`close ${code}`);
    }
  });
}

interface RpcMessage {
  id?: number;
  method?: string;
  result?: unknown;
  error?: unknown;
  params?: {
    subscription?: number;
    result?: {
      context?: { slot?: number };
      value?: { signature?: string; err?: unknown; logs?: string[] };
    };
  };
}

function handleMessage(data: unknown): void {
  let message: RpcMessage;
  try {
    message = JSON.parse(String(data)) as RpcMessage;
  } catch {
    counters.decodeErrors += 1;
    return;
  }

  // Subscription acknowledgements carry an id and no method.
  if (message.method === undefined && typeof message.id === "number") {
    if (message.error) {
      log("error", "Helius subscription rejected", { id: message.id, error: message.error });
    } else {
      const programId = requestIdToProgram.get(message.id);
      if (typeof message.result === "number" && programId) {
        subscriptionToProgram.set(message.result, programId);
      }
      subscriptionsAcked += 1;
      if (subscriptionsAcked === subscriptionsRequested) {
        log("info", "all Helius subscriptions acknowledged", {
          acknowledged: subscriptionsAcked,
          programs: SUBSCRIBE_PROGRAMS.map((program) => program.label),
        });
      }
    }
    return;
  }

  if (message.method !== "logsNotification") return;
  counters.notifications += 1;
  const value = message.params?.result?.value;
  const signature = value?.signature;
  const slot = message.params?.result?.context?.slot ?? null;
  if (!signature) {
    counters.ignored += 1;
    return;
  }
  if (value?.err) {
    counters.ignored += 1;
    return;
  }
  if (seen.has(signature)) {
    counters.duplicates += 1;
    return;
  }
  remember(signature);
  counters.signatures += 1;
  lastEventAt = new Date().toISOString();
  const subscriptionId = message.params?.subscription;
  const programId = typeof subscriptionId === "number" ? subscriptionToProgram.get(subscriptionId) : undefined;
  const priority = programId != null && PROGRAM_KIND_BY_ID.get(programId) === "launchpad" ? 1 : 0;
  txQueue?.enqueue({ signature, slot, receivedAt: Date.now(), priority });
}

async function handleTransaction(tx: HeliusTransaction, job: QueueJob): Promise<void> {
  const fetchedAt = Date.now();
  counters.fetchCompleted += 1;
  latency.record("receiveToFetch", fetchedAt - job.receivedAt);

  const withSignature: HeliusTransaction = { ...tx, signature: job.signature };
  const blockTimeMs = typeof tx.blockTime === "number" ? tx.blockTime * 1_000 : null;
  if (blockTimeMs != null) latency.record("blockToReceive", job.receivedAt - blockTimeMs);

  let events;
  try {
    events = decodeSolanaTransaction(withSignature, solPriceUsd, new Date(job.receivedAt).toISOString());
  } catch (error) {
    counters.decodeErrors += 1;
    log("warn", "failed to decode transaction", {
      signature: job.signature,
      error: error instanceof Error ? error.message : String(error),
    });
    return;
  }
  const decodedAt = Date.now();
  latency.record("fetchToDecode", decodedAt - fetchedAt);

  if (events.length === 0) {
    counters.ignored += 1;
    return;
  }

  const publishedAt = new Date().toISOString();
  const timestamp = blockTimeMs != null
    ? new Date(blockTimeMs).toISOString()
    : new Date(job.receivedAt).toISOString();

  for (const event of events) {
    counters.events += 1;
    if (event.category === "swap") counters.trades += 1;
    if (event.category === "discovery") {
      counters.discoveries += 1;
      // Launches found through the RPC decode path get the same metered
      // PumpPortal trade coverage as feed-discovered mints.
      if (event.tokenMint) {
        pumpPortal?.watchMint(event.tokenMint);
        enqueueMobulaEnrichment(event.tokenMint);
      }
    }

    const record = {
      v: 2,
      workerId,
      publishedAt,
      receivedAt: event.observedAt,
      enqueuedAt: decodedAt,
      event: {
        ...event,
        volumeUsd: event.category === "swap" ? event.quoteUi : null,
        baseAmount: event.tokenUi,
        quoteAmount: event.quoteUi,
      },
    };
    outboxEvents.push(JSON.stringify(record));

    if (event.category === "swap" && event.tokenMint && event.side) {
      lastTradeAt = timestamp;
      lastSignature = event.signature;
      lastTokenMint = event.tokenMint;
      outboxTrades.push(JSON.stringify({
        v: 1,
        workerId,
        publishedAt,
        trade: {
          chain: "solana",
          tokenAddress: event.tokenMint,
          poolAddress: event.poolAddress,
          txHash: event.signature,
          side: event.side,
          priceUsd: event.priceUsd,
          volumeUsd: event.quoteUi,
          baseAmount: event.tokenUi,
          quoteAmount: event.quoteUi,
          wallet: event.wallet,
          timestamp,
          ingestedAt: publishedAt,
        },
      }));
      candleStore?.onSwap({
        mint: event.tokenMint,
        priceUsd: event.priceUsd,
        quoteUsd: event.quoteUi,
        blockTime: event.blockTime,
      });
    }
  }

  if (outboxEvents.length > config.maxListLength) {
    outboxEvents.splice(0, outboxEvents.length - config.maxListLength);
  }
  if (outboxTrades.length > config.maxListLength) {
    outboxTrades.splice(0, outboxTrades.length - config.maxListLength);
  }

  if (counters.events <= 5 || counters.events % 100 === 0) {
    log("info", "Solana transaction decoded", {
      signature: job.signature,
      events: events.map((event) => event.type),
      tokenMint: events.find((event) => event.tokenMint)?.tokenMint ?? null,
      program: events[0]?.programLabel ?? null,
      blockTime: tx.blockTime ?? null,
      counters: { trades: counters.trades, discoveries: counters.discoveries },
    });
  }
}

/** PumpPortal events take the same outbox path as decoded txs — swaps also
 * land on the trades key so candles/trade tapes see them immediately. */
function publishPumpPortalEvent(event: DecodedSolanaEvent): void {
  counters.events += 1;
  const isSwap = event.category === "swap";
  if (isSwap) counters.trades += 1;
  else {
    counters.discoveries += 1;
    if (event.tokenMint) enqueueMobulaEnrichment(event.tokenMint);
  }
  if ((isSwap ? counters.trades : counters.discoveries) <= 10 || counters.events % 100 === 0) {
    log("info", "PumpPortal event", {
      type: event.type,
      tokenMint: event.tokenMint,
      signature: event.signature,
    });
  }

  const publishedAt = new Date().toISOString();
  const record = {
    v: 2,
    workerId,
    publishedAt,
    receivedAt: event.observedAt,
    enqueuedAt: Date.now(),
    event: {
      ...event,
      volumeUsd: isSwap ? event.quoteUi : null,
      baseAmount: isSwap ? event.tokenUi : null,
      quoteAmount: isSwap ? event.quoteUi : null,
    },
  };
  outboxEvents.push(JSON.stringify(record));
  if (outboxEvents.length > config.maxListLength) {
    outboxEvents.splice(0, outboxEvents.length - config.maxListLength);
  }

  if (isSwap && event.tokenMint && event.side) {
    const timestamp = event.blockTime != null
      ? new Date(event.blockTime * 1000).toISOString()
      : publishedAt;
    outboxTrades.push(JSON.stringify({
      v: 1,
      workerId,
      publishedAt,
      trade: {
        chain: "solana",
        tokenAddress: event.tokenMint,
        poolAddress: event.poolAddress,
        txHash: event.signature,
        side: event.side,
        priceUsd: event.priceUsd,
        volumeUsd: event.quoteUi,
        baseAmount: event.tokenUi,
        quoteAmount: event.quoteUi,
        wallet: event.wallet,
        timestamp,
        ingestedAt: publishedAt,
      },
    }));
    if (outboxTrades.length > config.maxListLength) {
      outboxTrades.splice(0, outboxTrades.length - config.maxListLength);
    }
    candleStore?.onSwap({
      mint: event.tokenMint,
      priceUsd: event.priceUsd,
      quoteUsd: event.quoteUi,
      blockTime: event.blockTime,
    });
  }
}

function startPing(socket: WebSocket): void {
  if (pingTimer) clearInterval(pingTimer);
  pingTimer = setInterval(() => {
    if (socket.readyState !== WebSocket.OPEN) return;
    if (Date.now() - lastPongAt > 90_000) {
      log("warn", "Helius WebSocket unresponsive; reconnecting", {
        silentMs: Date.now() - lastPongAt,
      });
      try {
        socket.terminate();
      } catch {
        // close handler schedules the reconnect
      }
      return;
    }
    try {
      socket.ping();
    } catch {
      // close handler schedules the reconnect
    }
  }, 25_000);
}

function scheduleReconnect(reason: string): void {
  if (shuttingDown || reconnectTimer) return;
  counters.reconnects += 1;
  const rotating = rotateWsOnClose;
  rotateWsOnClose = false;
  // Rotation reconnects in ~1s; a single dead endpoint backs off to 5 min so
  // an unreachable host cannot generate thousands of log lines per day.
  const base = rotating
    ? 1_000
    : Math.min(300_000, 1_000 * 2 ** Math.min(reconnectAttempt - 1, 8));
  const delay = base + Math.floor(Math.random() * Math.min(1_000, base));
  log("warn", "scheduling Solana WebSocket reconnect", {
    reason,
    attempt: reconnectAttempt,
    host: hostOf(currentWsUrl()),
    delayMs: delay,
  });
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connect();
  }, delay);
}

function recordPublishLatency(records: string[], publishAt: number): void {
  for (const raw of records) {
    try {
      const record = JSON.parse(raw) as {
        enqueuedAt?: number;
        receivedAt?: string | null;
        event?: { blockTime?: number | null };
      };
      if (typeof record.enqueuedAt === "number") {
        latency.record("decodeToPublish", publishAt - record.enqueuedAt);
      }
      const receivedMs = record.receivedAt ? new Date(record.receivedAt).getTime() : NaN;
      if (Number.isFinite(receivedMs)) latency.record("receiveToPublish", publishAt - receivedMs);
      const blockTime = record.event?.blockTime;
      if (typeof blockTime === "number") {
        latency.record("blockToPublish", publishAt - blockTime * 1_000);
      }
    } catch {
      // ignore malformed record
    }
  }
}

async function flushOutbox(): Promise<void> {
  if (outboxEvents.length === 0 && outboxTrades.length === 0) return;
  if (!sink) {
    // Local-only mode: keep memory bounded, events stay in the logs.
    outboxEvents.length = 0;
    outboxTrades.length = 0;
    return;
  }
  // When Redis is unavailable (quota, outage), retrying every batch interval
  // hammers the endpoint and floods the logs. Back off up to a minute; the
  // outbox already holds the events, so nothing is lost.
  if (Date.now() < publishBackoffUntil) return;
  const events = outboxEvents.splice(0, outboxEvents.length);
  const trades = outboxTrades.splice(0, outboxTrades.length);
  const publishAt = Date.now();
  try {
    const writes: Promise<void>[] = [
      sink.publishEventsStream(config.eventsStreamKey, config.streamMaxLength, events),
      // Only mints with an open chart/trade panel get a per-mint list; the SSE
      // stream still carries every swap to the live tape.
      sink.publishTradesByMint(
        `${config.tradesKey}:mint`,
        MINT_TRADES_MAX,
        MINT_TRADES_TTL_SECONDS,
        trades,
        focusMints,
      ),
    ];
    if (config.legacyListsEnabled) {
      writes.push(
        sink.publishTrades(config.tradesKey, config.maxListLength, trades),
        sink.publishEvents(config.eventsKey, config.maxListLength, events),
      );
    }
    await Promise.all(writes);
    counters.published += events.length;
    publishBackoffMs = 0;
    publishBackoffUntil = 0;
    recordPublishLatency(events, publishAt);
  } catch (error) {
    counters.publishErrors += events.length;
    publishBackoffMs = publishBackoffMs === 0 ? 1_000 : Math.min(60_000, publishBackoffMs * 2);
    publishBackoffUntil = Date.now() + publishBackoffMs;
    // Put the batch back so a transient Redis outage does not lose events.
    outboxEvents.unshift(...events.slice(0, config.maxListLength));
    outboxTrades.unshift(...trades.slice(0, config.maxListLength));
    log("error", "failed to publish events to Redis", {
      count: events.length,
      retryInMs: publishBackoffMs,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

/**
 * Persist candles only for (mint, interval) pairs the web app is charting.
 * The interest hash is refreshed by each candles request and expires on its
 * own; stale members are pruned here so it cannot grow forever.
 */
async function flushCandles(): Promise<void> {
  if (!sink) return;
  let focus: Record<string, number>;
  try {
    focus = await sink.readFocus(CANDLE_FOCUS_KEY);
  } catch (error) {
    log("warn", "failed to read candle focus", {
      error: error instanceof Error ? error.message : String(error),
    });
    return;
  }
  const now = Date.now();
  const live = new Set<string>();
  const mints = new Set<string>();
  const stale: string[] = [];
  for (const [member, at] of Object.entries(focus)) {
    if (now - at <= CANDLE_FOCUS_TTL_MS) {
      live.add(member);
      const sep = member.lastIndexOf(":");
      mints.add(sep > 0 ? member.slice(0, sep) : member);
    } else {
      stale.push(member);
    }
  }
  focusMints = mints;
  if (stale.length > 0) {
    void sink.pruneFocus(CANDLE_FOCUS_KEY, stale).catch(() => undefined);
  }
  if (live.size === 0 || !candleStore) return;
  await candleStore.flush(live);
}

async function flushHealth(status: "running" | "stopped" = "running"): Promise<void> {
  if (!sink) return;
  try {
    await sink.writeHealth(config.healthKey, snapshot(status), 45);
  } catch (error) {
    log("warn", "failed to write worker health heartbeat", {
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

function startHealthServer(): void {
  healthServer = createServer((request, response) => {
    const path = (request.url ?? "/").split("?")[0];
    if (path !== "/health" && path !== "/ready") {
      response.writeHead(404, { "content-type": "application/json", "cache-control": "no-store" });
      response.end(JSON.stringify({ error: "not_found" }));
      return;
    }
    const ready = connected && subscriptionsRequested > 0 && subscriptionsAcked >= subscriptionsRequested;
    const status = path === "/ready" ? (ready ? 200 : 503) : 200;
    response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
    response.end(JSON.stringify({ ...snapshot(), ready }, null, 2));
  });

  healthServer.on("error", (error) => {
    log("error", "health server failed", {
      error: error.message,
      port: config.port,
      hint: "Railway injects PORT. Make sure only one process binds it.",
    });
    process.exit(1);
  });

  healthServer.listen(config.port, "0.0.0.0", () => {
    log("info", "health server listening", {
      port: config.port,
      paths: ["/health", "/ready"],
    });
  });
}

function startTimers(): void {
  timers.push(setInterval(() => void refreshSolPrice(), config.solPriceRefreshMs));
  timers.push(setInterval(() => void flushOutbox(), config.publishBatchMs));
  timers.push(setInterval(() => void flushHealth(), config.heartbeatMs));
  // 3s flush keeps sub-minute charts live; only focus-registered
  // (mint, interval) keys are written, so the cadence stays cheap.
  timers.push(setInterval(() => void flushCandles().catch(() => undefined), 3_000));
  // Read viewer interest immediately so trade writes are gated from the start
  // rather than publishing everything until the first tick.
  void flushCandles().catch(() => undefined);
  timers.push(setInterval(() => {
    log("info", "indexer summary", {
      connected,
      subscriptions: { requested: subscriptionsRequested, acknowledged: subscriptionsAcked },
      counters: { ...counters },
      queue: txQueue?.stats(),
      lastEventAt,
      lastTradeAt,
      solPriceUsd,
pumpportal: describePumpPortal(pumpPortal),
    pumpportalKeyConfigured: pumpPortal?.configured ?? false,
    pumppointerTradeBlocked: pumpPortal?.blocked ?? false,
    pumpportalKeyFingerprint: pumpPortal?.fingerprint ?? null,
    pumpportalLastReject: pumpPortal?.rejection ?? null,
      outbox: { events: outboxEvents.length, trades: outboxTrades.length },
      focus: { mints: focusMints?.size ?? null, trackedMints: candleStore?.trackedMints ?? 0 },
      mobula: mobula?.getStats() ?? "disabled",
    });
  }, 60_000));
}

function shutdown(signal: string, exitCode = 0): void {
  if (shuttingDown) return;
  shuttingDown = true;
  log("info", "shutting down", {
    signal,
    connected,
    counters: { ...counters },
  });

  for (const timer of timers) clearInterval(timer);
  if (pingTimer) clearInterval(pingTimer);
  if (reconnectTimer) clearTimeout(reconnectTimer);
  txQueue?.stop();
  pumpPortal?.stop();
  mobula?.stop();

  try {
    ws?.close(1000, "shutdown");
  } catch {
    // ignore
  }

  // Hard stop if flushing stalls, so Railway's SIGTERM window always completes.
  setTimeout(() => process.exit(exitCode), 8_000);

  void (async () => {
    await flushOutbox();
    await flushHealth("stopped");
    healthServer?.close();
    setTimeout(() => process.exit(exitCode), 250);
  })();
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("uncaughtException", (error) => {
  log("error", "uncaught exception", { error: error.message, stack: error.stack });
  shutdown("uncaughtException", 1);
});
process.on("unhandledRejection", (reason) => {
  log("error", "unhandled rejection", {
    error: reason instanceof Error ? reason.message : String(reason),
  });
});

async function main(): Promise<void> {
  txQueue = new TransactionQueue({
    url: config.heliusRpcUrl,
    urls: config.rpcEndpoints,
    concurrency: config.rpcConcurrency,
    maxSize: config.queueMax,
    maxAttempts: config.txMaxAttempts,
    maxPerSecond: config.maxRps,
    log: (level, message, fields) => log(level, message, fields),
    onDrop: (job, reason) => {
      counters.queueDrops += 1;
      if (counters.queueDrops <= 5 || counters.queueDrops % 100 === 0) {
        log("warn", "signature dropped before decoding", {
          signature: job.signature,
          reason,
          dropped: counters.queueDrops,
        });
      }
    },
    onTransaction: (tx, job) => handleTransaction(tx, job),
  });

  log("info", "starting Solana indexer worker", {
    workerId,
    version,
    pid: process.pid,
    node: process.version,
    mode: sink ? "distributed" : "local-only",
    helius: config.rpcEnabled ? (config.heliusApiKey ? "configured" : "public-rpc") : "disabled",
    rpcHost: hostOf(config.heliusRpcUrl),
    wsHost: hostOf(config.heliusWsUrl),
    subscriptionMethod: "logsSubscribe",
    redis: sink ? "configured" : "disabled",
    port: config.port,
    programs: SUBSCRIBE_PROGRAMS.map((program) => program.label),
    rpcConcurrency: config.rpcConcurrency,
    queueMax: config.queueMax,
    maxRps: config.maxRps,
    tradesKey: config.tradesKey,
    eventsKey: config.eventsKey,
    healthKey: config.healthKey,
  });

  if (!sink) {
    log("warn", "Redis is not configured; events will only appear in worker logs", {
      impact: "The Vercel app cannot consume these events until Upstash is configured.",
    });
  }

  startHealthServer();
  startTimers();
  mobula?.start();
  void refreshSolPrice();

  if (config.pumpportalEnabled) {
    log("info", "PumpPortal feed starting", {
      apiKey: config.pumpportalApiKey
        ? `configured (fingerprint ${createHash("sha256").update(config.pumpportalApiKey).digest("hex").slice(0, 12)})`
        : "missing",
      hint: config.pumpportalApiKey
        ? "Metered subscribeTokenTrade/subscribeAccountTrade require this key's linked wallet to hold >=0.02 SOL; rejections surface as 'notice' logs with the raw PumpPortal message."
        : "No PUMPPORTAL_API_KEY: discovery-only (subscribeNewToken/subscribeMigration). Metered subscribes are not sent, so there will be no false 'blocked' notice.",
    });
    pumpPortal = new PumpPortalFeed(
      {
        url: config.pumpportalWsUrl,
        apiKey: config.pumpportalApiKey,
        enabled: true,
        solPriceUsd: () => solPriceUsd,
        maxWatchMints: config.pumpportalMaxWatchMints,
      },
      {
        onEvent: publishPumpPortalEvent,
        onStatus: (status, detail) => {
          pumpPortalStatus = detail ? `${status}:${detail}` : status;
          if (status === "open") pumpPortalOpen = true;
          else if (status === "closed" || status === "error") pumpPortalOpen = false;
          if (status !== "open") {
            log("warn", "PumpPortal feed status", { status, detail: detail ?? null });
          }
        },
      },
    );
    pumpPortal.start();
  }

  if (config.rpcEnabled) {
    // Startup probe: prove the RPC endpoint and key work before the socket
    // does all the work. A failure here is loud in the logs but not fatal —
    // the WebSocket feed and reconnect logic are independent of this check.
    void Promise.all(
    config.rpcEndpoints.map((url) => getVersion(url).then((version) => ({ url, version })).catch(() => ({ url, version: null }))),
  ).then((results) => {
    const working = results.find((result) => result.version);
    if (working) {
      log("info", "Solana RPC probe succeeded", {
        solanaCore: working.version,
        host: hostOf(working.url),
        endpointsProbed: results.length,
      });
    } else {
      log("error", "Solana RPC probe failed on every endpoint", {
        hosts: results.map((result) => hostOf(result.url)),
        hint: "getTransaction calls will fail until an endpoint recovers. Check HELIUS_API_KEY and HELIUS_RPC_URL.",
      });
    }
    });

    connect();
  } else {
    log("info", "Solana RPC ingestion disabled (SOLANA_INDEXER_RPC_ENABLED)", {
      impact: "No logsSubscribe/getTransaction calls — zero RPC credit spend. PumpPortal and Mobula feeds continue.",
    });
  }
}

void main();
