#!/usr/bin/env node
import { createServer, type Server } from "node:http";
import { hostname } from "node:os";
import WebSocket from "ws";
import { parseHeliusSwap, SOLANA_DEX_PROGRAMS } from "@clouds/core/solana";
import { ConfigError, readConfig, type WorkerConfig } from "./config";
import { createLogger } from "./logger";
import { fetchSolPriceUsd } from "./price";
import { RedisSink, type HealthSnapshot } from "./redis";

/**
 * Standalone Solana indexer for Railway.
 *
 * Connects to Helius' enhanced WebSocket, decodes real DEX swaps with the same
 * pure parser the web app uses, publishes them to Upstash Redis (readable from
 * Vercel over the public REST endpoint), and reports health over HTTP + Redis.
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

interface Counters {
  messages: number;
  transactions: number;
  trades: number;
  ignored: number;
  decodeErrors: number;
  published: number;
  publishErrors: number;
  reconnects: number;
}

const counters: Counters = {
  messages: 0,
  transactions: 0,
  trades: 0,
  ignored: 0,
  decodeErrors: 0,
  published: 0,
  publishErrors: 0,
  reconnects: 0,
};

const MAX_SEEN = 20_000;
const seen = new Set<string>();
const outbox: string[] = [];
const timers: ReturnType<typeof setInterval>[] = [];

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
let healthServer: Server | null = null;
let shuttingDown = false;
let requestId = 0;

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
    subscriptions: { requested: subscriptionsRequested, acknowledged: subscriptionsAcked },
    solPriceUsd,
    solPriceUpdatedAt,
    counters: { ...counters },
    lastEventAt,
    lastTradeAt,
    lastSignature,
    lastTokenMint,
    redis: sink ? "configured" : "disabled",
    mode: sink ? "distributed" : "local-only",
    tradesKey: sink ? config.tradesKey : null,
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
      message: error instanceof Error ? error.message : String(error),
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
  log("info", "connecting to Helius WebSocket", {
    attempt: reconnectAttempt,
    host: "mainnet.helius-rpc.com",
    programs: SOLANA_DEX_PROGRAMS.length,
  });

  let socket: WebSocket;
  try {
    socket = new WebSocket(
      `wss://mainnet.helius-rpc.com/?api-key=${encodeURIComponent(config.heliusApiKey)}`,
      { handshakeTimeout: 15_000 },
    );
  } catch (error) {
    log("error", "could not construct Helius WebSocket", {
      message: error instanceof Error ? error.message : String(error),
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
    subscriptionsAcked = 0;
    subscriptionsRequested = SOLANA_DEX_PROGRAMS.length;
    log("info", "Helius WebSocket open", {
      subscriptions: subscriptionsRequested,
      programs: SOLANA_DEX_PROGRAMS.map((program) => program.label),
    });

    for (const program of SOLANA_DEX_PROGRAMS) {
      requestId += 1;
      try {
        socket.send(JSON.stringify({
          jsonrpc: "2.0",
          id: requestId,
          method: "transactionSubscribe",
          params: [{
            accountInclude: [program.id],
            failed: false,
            transactionDetails: "full",
            commitment: "confirmed",
            encoding: "jsonParsed",
          }],
        }));
      } catch (error) {
        log("error", "failed to send subscription", {
          program: program.label,
          message: error instanceof Error ? error.message : String(error),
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
    log("error", "Helius WebSocket error", { message: error.message });
  });
  socket.on("unexpected-response", (_request, response) => {
    log("error", "Helius rejected the WebSocket upgrade", {
      statusCode: response.statusCode,
      hint: response.statusCode === 401 || response.statusCode === 403
        ? "Check HELIUS_API_KEY and plan access to enhanced WebSockets."
        : undefined,
    });
  });
  socket.on("close", (code, reason) => {
    connected = false;
    connectedAt = null;
    subscriptionsAcked = 0;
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

function handleMessage(data: unknown): void {
  counters.messages += 1;
  let message: {
    id?: number;
    method?: string;
    error?: unknown;
    params?: {
      result?: {
        signature?: string;
        transaction?: unknown;
        blockTime?: number;
      };
    };
  };
  try {
    message = JSON.parse(String(data));
  } catch {
    counters.decodeErrors += 1;
    return;
  }

  // Subscription acknowledgements have an id and no method.
  if (message.method === undefined && typeof message.id === "number") {
    if (message.error) {
      log("error", "Helius subscription rejected", { id: message.id, error: message.error });
    } else {
      subscriptionsAcked += 1;
      if (subscriptionsAcked === subscriptionsRequested) {
        log("info", "all Helius subscriptions acknowledged", {
          acknowledged: subscriptionsAcked,
        });
      }
    }
    return;
  }

  if (message.method !== "transactionNotification") return;
  counters.transactions += 1;
  lastEventAt = new Date().toISOString();

  const result = message.params?.result;
  const signature = result?.signature;
  const transaction = result?.transaction;
  if (!signature || !transaction) {
    counters.ignored += 1;
    return;
  }
  if (seen.has(signature)) {
    counters.ignored += 1;
    return;
  }
  remember(signature);

  const decoded = parseHeliusSwap(
    {
      signature,
      blockTime: result?.blockTime,
      transaction: (transaction as { transaction?: unknown }).transaction ?? transaction,
      meta: (transaction as { meta?: unknown }).meta,
    },
    solPriceUsd,
  );
  if (!decoded) {
    counters.ignored += 1;
    return;
  }

  const timestamp = result?.blockTime
    ? new Date(result.blockTime * 1_000).toISOString()
    : new Date().toISOString();
  const trade = {
    chain: "solana",
    tokenAddress: decoded.tokenMint,
    poolAddress: null,
    txHash: signature,
    side: decoded.side,
    priceUsd: decoded.tokenUi > 0 ? decoded.quoteUi / decoded.tokenUi : null,
    volumeUsd: decoded.quoteUi,
    baseAmount: decoded.tokenUi,
    quoteAmount: decoded.quoteUi,
    wallet: decoded.wallet,
    timestamp,
    ingestedAt: new Date().toISOString(),
  };

  counters.trades += 1;
  lastTradeAt = timestamp;
  lastSignature = signature;
  lastTokenMint = decoded.tokenMint;

  outbox.push(JSON.stringify({
    v: 1,
    workerId,
    publishedAt: new Date().toISOString(),
    trade,
  }));
  if (outbox.length > config.maxListLength) {
    outbox.splice(0, outbox.length - config.maxListLength);
  }

  if (counters.trades <= 3 || counters.trades % 100 === 0) {
    log("info", "Solana swap processed", {
      trades: counters.trades,
      signature,
      tokenMint: decoded.tokenMint,
      side: decoded.side,
      volumeUsd: trade.volumeUsd,
      priceUsd: trade.priceUsd,
      blockTime: timestamp,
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
  const base = Math.min(30_000, 1_000 * 2 ** Math.min(reconnectAttempt - 1, 5));
  const delay = base + Math.floor(Math.random() * 500);
  log("warn", "scheduling Helius reconnect", {
    reason,
    attempt: reconnectAttempt,
    delayMs: delay,
  });
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connect();
  }, delay);
}

async function flushOutbox(): Promise<void> {
  if (outbox.length === 0) return;
  if (!sink) {
    // Local-only mode: keep memory bounded, events stay in the logs.
    outbox.length = 0;
    return;
  }
  const batch = outbox.splice(0, outbox.length);
  try {
    await sink.publishTrades(config.tradesKey, config.maxListLength, batch);
    counters.published += batch.length;
  } catch (error) {
    counters.publishErrors += batch.length;
    log("error", "failed to publish trades to Redis", {
      count: batch.length,
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

async function flushHealth(status: "running" | "stopped" = "running"): Promise<void> {
  if (!sink) return;
  try {
    await sink.writeHealth(config.healthKey, snapshot(status), 45);
  } catch (error) {
    log("warn", "failed to write worker health heartbeat", {
      message: error instanceof Error ? error.message : String(error),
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
    const ready = connected && subscriptionsAcked > 0;
    const status = path === "/ready" ? (ready ? 200 : 503) : 200;
    response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
    response.end(JSON.stringify({ ...snapshot(), ready }, null, 2));
  });

  healthServer.on("error", (error) => {
    log("error", "health server failed", {
      message: error.message,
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
  timers.push(setInterval(() => {
    log("info", "indexer summary", {
      connected,
      subscriptions: { requested: subscriptionsRequested, acknowledged: subscriptionsAcked },
      counters: { ...counters },
      lastEventAt,
      lastTradeAt,
      solPriceUsd,
      outbox: outbox.length,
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

  try {
    ws?.close(1000, "shutdown");
  } catch {
    // ignore
  }

  // Hard stop if flushing health or closing sockets stalls, so Railway's
  // SIGTERM window always completes.
  setTimeout(() => process.exit(exitCode), 8_000);

  void flushHealth("stopped").finally(() => {
    healthServer?.close();
    setTimeout(() => process.exit(exitCode), 250);
  });
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("uncaughtException", (error) => {
  log("error", "uncaught exception", { message: error.message, stack: error.stack });
  shutdown("uncaughtException", 1);
});
process.on("unhandledRejection", (reason) => {
  log("error", "unhandled rejection", {
    message: reason instanceof Error ? reason.message : String(reason),
  });
});

async function main(): Promise<void> {
  log("info", "starting Solana indexer worker", {
    workerId,
    version,
    pid: process.pid,
    node: process.version,
    mode: sink ? "distributed" : "local-only",
    helius: "configured",
    redis: sink ? "configured" : "disabled",
    port: config.port,
    programs: SOLANA_DEX_PROGRAMS.length,
    tradesKey: config.tradesKey,
    healthKey: config.healthKey,
  });

  if (!sink) {
    log("warn", "Redis is not configured; events will only appear in worker logs", {
      impact: "The Vercel app cannot consume these trades until Upstash is configured.",
    });
  }

  startHealthServer();
  startTimers();
  void refreshSolPrice();
  connect();
}

void main();
