#!/usr/bin/env node
/**
 * Clouds Exchange worker.
 *
 * The worker is deliberately a thin, restartable poller. All state changes and
 * authorization live in the Next.js internal route, which uses the Supabase
 * service role or the local store. This process never holds wallet keys and
 * never signs a transaction.
 */

const APP_URL = (process.env.WORKER_APP_URL ?? process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000").replace(
  /\/+$/,
  "",
);
const SECRET = process.env.WORKER_SECRET ?? "";
const INTERVAL_MS = Math.max(5_000, Number(process.env.WORKER_INTERVAL_MS ?? 30_000) || 30_000);
const ENDPOINT = `${APP_URL}/api/v1/internal/worker/run`;

let stopping = false;
let timer = null;

function log(level, message, extra) {
  const line = {
    ts: new Date().toISOString(),
    level,
    message,
    ...(extra ? { detail: extra } : {}),
  };
  if (level === "error") console.error(JSON.stringify(line));
  else console.log(JSON.stringify(line));
}

async function runOnce() {
  const started = Date.now();
  try {
    const response = await fetch(ENDPOINT, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-worker-secret": SECRET,
      },
      body: "{}",
      signal: AbortSignal.timeout(55_000),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      log("error", "Worker endpoint rejected the run", { status: response.status, body });
      return;
    }
    log("info", "Worker run completed", {
      durationMs: body.durationMs ?? Date.now() - started,
      orders: body.orders,
      referrals: body.referrals,
      copy: body.copy,
    });
  } catch (error) {
    log("error", "Worker run failed", { message: error instanceof Error ? error.message : String(error) });
  }
}

function schedule() {
  if (stopping) return;
  timer = setTimeout(async () => {
    await runOnce();
    schedule();
  }, INTERVAL_MS);
}

async function main() {
  if (!SECRET) {
    log("error", "WORKER_SECRET is required. Refusing to start.");
    process.exitCode = 1;
    return;
  }

  log("info", "Worker starting", {
    endpoint: ENDPOINT,
    intervalMs: INTERVAL_MS,
    mode: "poll",
    signing: "disabled (non-custodial; no delegated wallet session configured)",
  });

  await runOnce();
  schedule();
}

function stop(signal) {
  stopping = true;
  if (timer) clearTimeout(timer);
  log("info", `Worker stopping (${signal})`);
}

process.on("SIGINT", () => {
  stop("SIGINT");
  process.exit(0);
});
process.on("SIGTERM", () => {
  stop("SIGTERM");
  process.exit(0);
});

await main();
