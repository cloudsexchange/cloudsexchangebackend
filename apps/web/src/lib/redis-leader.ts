import { Redis } from "@upstash/redis";

/**
 * Single-leader election over Upstash.
 *
 * Every warm Vercel instance runs ensureLiveFeed(), and the expensive
 * upstream sockets (Birdeye WS per chain, Alchemy EVM indexer) would
 * otherwise multiply by instance count. Only the leader opens them; every
 * instance still ingests the shared worker feed and serves cached provider
 * data, so clients see the same market state either way.
 *
 * Leadership is a SET NX EX key refreshed well inside its TTL. If Redis is
 * unavailable or the write fails, the instance acts as leader — degrading
 * to the previous behaviour rather than losing the feed entirely.
 */

const LEADER_KEY = "clouds:feed-leader";
const LEADER_TTL_SECONDS = 90;
const RENEW_MS = 45_000;

let redis: Redis | null | undefined;
function client(): Redis | null {
  if (redis !== undefined) return redis;
  const url = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
  redis = url && token ? new Redis({ url, token, automaticDeserialization: false }) : null;
  return redis;
}

const instanceId =
  process.env.VERCEL_DEPLOYMENT_ID ??
  `${process.pid}:${Math.random().toString(36).slice(2, 10)}`;

let isLeader = false;
let timer: ReturnType<typeof setInterval> | null = null;
const listeners = new Set<(leader: boolean) => void>();

async function claim(): Promise<void> {
  const r = client();
  if (!r) {
    setLeader(true);
    return;
  }
  try {
    // Renew-if-owner, otherwise contend. SET XX would fail for a new leader,
    // so compare-and-set semantics come from GET + SET NX fallback.
    const current = await r.get<string>(LEADER_KEY);
    if (current === instanceId) {
      await r.set(LEADER_KEY, instanceId, { ex: LEADER_TTL_SECONDS });
      setLeader(true);
      return;
    }
    const claimed = await r.set(LEADER_KEY, instanceId, { nx: true, ex: LEADER_TTL_SECONDS });
    setLeader(Boolean(claimed));
  } catch {
    // Redis down: keep serving as leader rather than going dark.
    setLeader(true);
  }
}

function setLeader(next: boolean): void {
  if (next === isLeader) return;
  isLeader = next;
  for (const listener of listeners) {
    try { listener(next); } catch { /* ignore */ }
  }
}

/**
 * Start participating in leader election. Returns true when this instance
 * currently holds (or just acquired) leadership. The callback fires on
 * leadership changes so callers can start/stop expensive connections.
 */
export function feedLeadership(onChange?: (leader: boolean) => void): { isLeader: () => boolean; stop: () => void } {
  if (onChange) listeners.add(onChange);
  // Defer the first claim past the current synchronous tick so callers can
  // finish wiring their start/stop callbacks before leadership fires.
  setTimeout(() => void claim(), 0);
  if (!timer) {
    timer = setInterval(() => void claim(), RENEW_MS);
    timer.unref?.();
  }
  return {
    isLeader: () => isLeader,
    stop: () => {
      listeners.delete(onChange!);
      if (listeners.size === 0 && timer) {
        clearInterval(timer);
        timer = null;
      }
    },
  };
}
