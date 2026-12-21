import { createHash } from "node:crypto";
import WebSocket from "ws";

/**
 * Standalone PumpPortal key/feed probe.
 *
 * Connects to the data WebSocket with PUMPPORTAL_API_KEY, subscribes to the
 * free discovery streams, then subscribes to token trades (on PROBE_MINT and
 * on any newly discovered mint) and reports whether metered trades actually
 * flow. This reproduces the worker's exact request path against the real key
 * so a "blocked" health flag can be told apart from "key not configured", and
 * the raw PumpPortal frames (including the funding rejection) are visible.
 *
 * Usage (with the exact key deployed on the worker):
 *   PUMPPORTAL_API_KEY=<key> node --import tsx scripts/pumpportal-probe.ts
 *   # or on Railway:
 *   railway run --service @clouds/solana-indexer -- npm run probe
 *
 * Exit codes: 0 live, 2 key missing, 3 blocked/funding, 1 no trades/unknown.
 */
const API_KEY = (process.env.PUMPPORTAL_API_KEY ?? "").trim();
const WS_URL = process.env.PUMPPORTAL_WS_URL ?? "wss://pumpportal.fun/api/data";
const WINDOW_MS = Number(process.env.PROBE_WINDOW_MS ?? 25_000);
const PROBE_MINT = (process.env.PROBE_MINT ?? "").trim();
const fingerprint = API_KEY ? createHash("sha256").update(API_KEY).digest("hex").slice(0, 12) : null;

function finish(code: number, message: string): never {
  console.log(`\nRESULT: ${message}`);
  process.exit(code);
}

if (!API_KEY) {
  console.log("PUMPPORTAL_API_KEY is not set.");
  console.log("The connection has NO key, so metered subscribeTokenTrade is correctly unavailable.");
  finish(2, "KEY_MISSING (discovery-only) — not a wallet-funding problem");
}

const endpoint = `${WS_URL}${WS_URL.includes("?") ? "&" : "?"}api-key=${encodeURIComponent(API_KEY)}`;
console.log("PumpPortal probe");
console.log(`  url:    ${new URL(WS_URL).host}${new URL(WS_URL).pathname}`);
console.log(`  key:    configured (sha256:${fingerprint}) — full secret not printed`);
console.log(`  window: ${WINDOW_MS}ms${PROBE_MINT ? `, mint: ${PROBE_MINT}` : ""}`);

const socket = new WebSocket(endpoint, { handshakeTimeout: 15_000 });
let tradeFrames = 0;
let blocked = false;
let rejection = "";
let discoverySeen = false;
const watched = new Set<string>();
const samples: string[] = [];

function send(payload: Record<string, unknown>): void {
  if (socket.readyState !== WebSocket.OPEN) return;
  socket.send(JSON.stringify(payload));
}

function watchMint(mint: string | undefined): void {
  if (!mint || typeof mint !== "string" || watched.has(mint)) return;
  watched.add(mint);
  send({ method: "subscribeTokenTrade", keys: [mint] });
  console.log(`  subscribe: token-trade -> ${mint}`);
}

socket.on("open", () => {
  console.log("  open:    connected");
  send({ method: "subscribeNewToken" });
  send({ method: "subscribeMigration" });
  if (PROBE_MINT) watchMint(PROBE_MINT);
});

socket.on("message", (data) => {
  let raw: unknown;
  try {
    raw = JSON.parse(data.toString());
  } catch {
    return;
  }
  const frame = raw as Record<string, unknown>;
  const message = frame["message"];
  if (typeof message === "string") {
    const lower = message.toLowerCase();
    if (lower.includes("funded with at least") || lower.includes("only available when connecting with an api key")) {
      blocked = true;
      rejection = message;
      console.log(`  reject:  ${message}`);
      return;
    }
    if (samples.length < 8) samples.push(`notice: ${message.slice(0, 200)}`);
    return;
  }
  const mint = (frame["mint"] ?? frame["tokenMint"]) as string | undefined;
  if (frame["txType"] === "buy" || frame["txType"] === "sell") {
    tradeFrames += 1;
    if (samples.length < 8) samples.push(`trade:   ${frame["txType"]} mint=${mint ?? "?"} sol=${frame["solAmount"]} tokens=${frame["tokenAmount"]}`);
    watchMint(mint);
    return;
  }
  if (frame["txType"] === "migrate" || frame["txType"] === "migration" || frame["pool"]) {
    discoverySeen = true;
    watchMint(mint);
    return;
  }
  if (mint) {
    discoverySeen = true;
    watchMint(mint);
  }
});

socket.on("error", (error) => {
  console.log(`  error:   ${error.message}`);
});

socket.on("close", (code, reason) => {
  console.log(`  close:   ${code} ${reason.toString()}`.trim());
  if (!blocked && tradeFrames === 0 && !discoverySeen) {
    finish(1, "NO_DATA — socket opened but no discovery/trade frames; check connectivity and key recognition");
  }
});

const samplesTimer = setInterval(() => {
  for (const line of samples.splice(0)) console.log(`  sample:  ${line}`);
}, 2_000);

const windowTimer = setTimeout(() => {
  clearInterval(samplesTimer);
  socket.close(1000, "probe done");
  if (blocked) finish(3, `BLOCKED_FUNDING — key/key-wallet does not meet the 0.02 SOL requirement\n        raw: ${rejection || "(no raw message)"}`);
  if (tradeFrames > 0) finish(0, `TRADE_WATCH_LIVE — ${tradeFrames} trade frame(s) received`);
  if (discoverySeen) finish(1, "DISCOVERY_OK_NO_TRADES — key accepted for metered but no trades observed; try an active pump.fun mint or longer PROBE_WINDOW_MS");
  finish(1, "NO_TRADES — no metered trades observed (key may be fine but quiet, or rejected without a notice)");
}, WINDOW_MS);

setInterval(() => void 0, 1_000).unref();