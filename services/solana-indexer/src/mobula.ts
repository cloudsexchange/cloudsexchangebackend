/**
 * Mobula.io enrichment worker.
 *
 * Architecture: producers (Vercel enrich path + this indexer's discovery feed)
 * push deduplicated jobs onto a Redis ZSET. A single loop here — the only place
 * holding MOBULA_API_KEY — drains the queue at a strict global rate limit
 * enforced by a Redis Lua slot, so the cap survives restarts and is shared by
 * every worker instance. Results land in Redis (`mobula:meta:*`) for the web
 * app; nothing here is ever on the request or trading path.
 *
 * Only `GET /api/2/token/details` is used (1 credit/token; the response embeds
 * metadata, socials, ATH/ATL and a `security` object). The dedicated
 * `/api/2/token/security` endpoint costs 10 credits and is deliberately not
 * used — RugCheck/GoPlus already cover security authoritatively.
 */

import { Redis } from "@upstash/redis";
import {
  MOBULA_QUEUE_KEY,
  MOBULA_RETRY_KEY,
  MOBULA_SLOT_KEY,
  MOBULA_STATS_KEY,
  classifyMobulaHttp,
  mobulaAddressKey,
  mobulaBackoffMs,
  mobulaBlockchain,
  mobulaDayKey,
  mobulaDoneKey,
  mobulaDoneTtlSeconds,
  mobulaLockKey,
  mobulaMetaKey,
  mobulaScore,
  mobulaSeenKey,
  normalizeMobulaTokenDetails,
  type MobulaJob,
  type MobulaJobKind,
  type MobulaTokenMeta,
} from "@clouds/core";

export interface MobulaConfig {
  enabled: boolean;
  apiKey: string | null;
  /** Global max HTTP requests/second across ALL workers (free tier = 1). */
  maxRps: number;
  /** Max Mobula HTTP requests per UTC day (credit budget guard). */
  maxDailyRequests: number;
  baseUrl: string;
  /** Meta cache TTL written to `mobula:meta:*`. */
  metaTtlSeconds: number;
  /** Max attempts before a job is dropped. */
  maxAttempts: number;
  /** Jobs older than this are expired without spending credits. */
  jobMaxAgeMs: number;
  tickMs: number;
}

export const MOBULA_DEFAULTS = {
  maxRps: 1,
  maxDailyRequests: 250,
  baseUrl: "https://api.mobula.io",
  metaTtlSeconds: 7 * 24 * 3600,
  maxAttempts: 4,
  jobMaxAgeMs: 24 * 3600 * 1000,
  tickMs: 900,
} as const;

/** Lua: atomic "next allowed slot" limiter. Returns {granted, waitMs}. */
const SLOT_LUA = `
local now = tonumber(ARGV[1])
local interval = tonumber(ARGV[2])
local next = tonumber(redis.call('GET', KEYS[1]) or '0')
if next > now then return {0, math.ceil(next - now)} end
redis.call('SET', KEYS[1], now + interval, 'PX', interval * 4)
return {1, 0}
`;

export interface MobulaStats {
  startedAt: string;
  requests: number;
  ok: number;
  missing: number;
  failed: number;
  ratelimited: number;
  retries: number;
  expired: number;
  queueDepth: number;
  dailyRequests: number;
  lastError: string | null;
  lastLatencyMs: number | null;
}

interface QueueEntry {
  member: string;
  score: number;
}

/**
 * Empty-queue poll ceiling. Polling every `tickMs` costs two billed Redis
 * commands, so an idle worker backs off to this instead of spending ~190k
 * commands a day doing nothing.
 */
const IDLE_TICK_MAX_MS = 30_000;
/**
 * Hard ceiling on queued enrichment jobs. Discoveries arrive ~17k/day while the
 * daily budget allows a few hundred fetches, so an uncapped queue would grow by
 * megabytes of never-processed members (and their seen keys) every day.
 */
const MAX_QUEUE_DEPTH = 500;

/**
 * Claim the seen slot, enforce the queue cap, and enqueue — atomically, in one
 * billed command. KEYS: [seenKey, queueKey]; ARGV: [maxDepth, ttlSec, score,
 * member]. Returns 1 enqueued, -1 duplicate, -2 queue full.
 */
export const ENQUEUE_LUA = `
if redis.call('EXISTS', KEYS[1]) == 1 then return -1 end
if redis.call('ZCARD', KEYS[2]) >= tonumber(ARGV[1]) then return -2 end
redis.call('SET', KEYS[1], '1', 'EX', tonumber(ARGV[2]))
redis.call('ZADD', KEYS[2], ARGV[3], ARGV[4])
return 1
`;

export class MobulaWorker {
  private readonly redis: Redis | null;
  private readonly cfg: MobulaConfig;
  private readonly stats: MobulaStats;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;
  private inFlight = false;
  /** Current idle backoff; doubles while the queue stays empty. */
  private idleDelayMs = 900;
  /** Queue depth observed by the last tick, used to pick the next delay. */
  private lastDepth = 0;
  /**
   * Set when the queue reports full. Discoveries arrive far faster than the
   * daily budget drains them, so without this every launch would still cost one
   * command to be told "full".
   */
  private queueFullUntil = 0;

  constructor(redis: Redis | null, cfg: MobulaConfig) {
    this.redis = redis;
    this.cfg = cfg;
    this.stats = {
      startedAt: new Date().toISOString(),
      requests: 0,
      ok: 0,
      missing: 0,
      failed: 0,
      ratelimited: 0,
      retries: 0,
      expired: 0,
      queueDepth: 0,
      dailyRequests: 0,
      lastError: null,
      lastLatencyMs: null,
    };
  }

  get enabled(): boolean {
    return this.cfg.enabled && Boolean(this.cfg.apiKey) && this.redis !== null;
  }

  getStats(): MobulaStats {
    return { ...this.stats };
  }

  start(): void {
    if (!this.enabled) {
      console.log(
        `[mobula] disabled (enabled=${this.cfg.enabled} key=${this.cfg.apiKey ? "set" : "unset"} redis=${this.redis ? "ok" : "none"})`,
      );
      return;
    }
    console.log(
      `[mobula] worker started rps=${this.cfg.maxRps} dailyBudget=${this.cfg.maxDailyRequests} base=${this.cfg.baseUrl}`,
    );
    this.idleDelayMs = this.cfg.tickMs;
    void this.pruneBacklog().finally(() => this.schedule(0));
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private schedule(delayMs: number): void {
    if (this.stopped) return;
    this.timer = setTimeout(() => void this.loop(), Math.max(0, delayMs));
    this.timer.unref?.();
  }

  /**
   * Self-scheduling loop. A backlog keeps the configured tick (responsive
   * enrichment); an empty queue backs off exponentially to one poll per 30s.
   */
  private async loop(): Promise<void> {
    if (this.stopped) return;
    await this.tick();
    if (this.stopped) return;
    if (this.lastDepth > 0) {
      this.idleDelayMs = this.cfg.tickMs;
    } else {
      this.idleDelayMs = Math.min(
        IDLE_TICK_MAX_MS,
        Math.max(this.cfg.tickMs, this.idleDelayMs * 2),
      );
    }
    this.schedule(this.idleDelayMs);
  }

  /** Producer side: also usable by tests/other services sharing this Redis. */
  async enqueue(chain: string, address: string, priority: number): Promise<boolean> {
    if (!this.redis) return false;
    // Local circuit breaker: the queue is capped, so once it reports full stop
    // paying a command per launch to hear the same answer.
    if (Date.now() < this.queueFullUntil) return false;
    const blockchain = mobulaBlockchain(chain);
    if (!blockchain) return false;
    const job: MobulaJob = {
      v: 1,
      kind: "meta",
      chain,
      address,
      priority,
      enqueuedAt: Date.now(),
      attempts: 0,
    };
    const seen = mobulaSeenKey(job.kind, chain, address);
    // One command does claim + cap + enqueue. Without the cap the queue grows
    // ~17k members/day while the daily budget drains a few hundred.
    const result = await this.redis.eval(
      ENQUEUE_LUA,
      [seen, MOBULA_QUEUE_KEY],
      [
        String(MAX_QUEUE_DEPTH),
        String(6 * 3600),
        String(mobulaScore(priority, job.enqueuedAt)),
        JSON.stringify(job),
      ],
    );
    const code = Array.isArray(result) ? Number(result[0]) : Number(result);
    if (code === -2) this.queueFullUntil = Date.now() + 60_000;
    return code === 1;
  }

  /** Test/admin hook: run exactly one drain iteration. */
  async runOnce(): Promise<void> {
    await this.tick();
  }

  private async tick(): Promise<void> {
    if (this.inFlight || !this.enabled || !this.redis) return;
    this.inFlight = true;
    try {
      // Promote due retries first — the main queue can be empty while retry
      // jobs are waiting for their backoff window.
      await this.promoteRetries();
      // Cheap gate: only touch the limiter when work exists.
      const depth = await this.redis.zcard(MOBULA_QUEUE_KEY);
      this.stats.queueDepth = depth;
      this.lastDepth = depth;
      if (depth === 0) return;
      // Read-only budget gate. The counter is incremented only when a request is
      // actually issued (see consumeBudget), so denied ticks cost one GET.
      if ((await this.budgetRemaining()) <= 0) return;

      // Acquire the global slot BEFORE popping so a denied worker never holds a job.
      const granted = await this.acquireSlot();
      if (!granted) return; // another worker owns the slot this second
      // Charge the credit before the request; a lost race for the last credit
      // aborts without popping, so no job is dropped unprocessed.
      if (!(await this.consumeBudget())) return;

      const popped = await this.redis.zpopmax<QueueEntry | string>(MOBULA_QUEUE_KEY, 1);
      const raw = Array.isArray(popped) ? popped[0] : popped;
      const member = typeof raw === "string" ? raw : raw && typeof raw === "object" ? (raw as { member?: string }).member : null;
      const score = typeof raw === "object" && raw ? Number((raw as { score?: number }).score ?? 0) : 0;
      if (!member) return;

      let job: MobulaJob;
      try {
        job = JSON.parse(member) as MobulaJob;
      } catch {
        return; // malformed member: dropped
      }
      if (job.v !== 1 || !job.chain || !job.address || !mobulaBlockchain(job.chain)) return;

      // Expire stale jobs without spending credits.
      if (Date.now() - job.enqueuedAt > this.cfg.jobMaxAgeMs) {
        this.stats.expired += 1;
        await this.finish(job, "missing");
        return;
      }

      // In-flight dedupe across worker instances.
      const lock = mobulaLockKey(job.kind, job.chain, job.address);
      const locked = await this.redis.set(lock, "1", { nx: true, ex: 120 });
      if (!locked) {
        // Another worker holds the in-flight lock — restore our copy at the same score.
        await this.redis.zadd(MOBULA_QUEUE_KEY, { score: score || mobulaScore(job.priority, job.enqueuedAt), member });
        return;
      }

      // Already done recently? Skip without an API call.
      if (await this.redis.exists(mobulaDoneKey(job.kind, job.chain, job.address))) {
        await this.redis.del(mobulaSeenKey(job.kind, job.chain, job.address));
        return;
      }

      await this.process(job);
    } catch (error) {
      this.stats.lastError = error instanceof Error ? error.message.slice(0, 160) : "unknown";
    } finally {
      this.inFlight = false;
    }
  }

  private async acquireSlot(): Promise<boolean> {
    if (!this.redis) return false;
    const intervalMs = Math.max(50, Math.round(1000 / Math.max(0.1, this.cfg.maxRps)));
    const res = await this.redis.eval(SLOT_LUA, [MOBULA_SLOT_KEY], [String(Date.now()), String(intervalMs)]);
    const arr = Array.isArray(res) ? res : [res];
    return Number(arr[0]) === 1;
  }

  /**
   * Credits left today, read-only. The v1 counter was incremented on every
   * scheduler tick, so it exhausted the budget without issuing a single
   * request; the versioned key plus request-time increments fix that.
   */
  private async budgetRemaining(): Promise<number> {
    if (!this.redis) return 0;
    const used = Number((await this.redis.get(mobulaDayKey())) ?? 0);
    return this.cfg.maxDailyRequests - (Number.isFinite(used) ? used : 0);
  }

  /** Charge one credit. Called immediately before an HTTP request. */
  private async consumeBudget(): Promise<boolean> {
    if (!this.redis) return false;
    const key = mobulaDayKey();
    const count = await this.redis.incr(key);
    if (count === 1) await this.redis.expire(key, 2 * 24 * 3600);
    this.stats.dailyRequests = count;
    return count <= this.cfg.maxDailyRequests;
  }

  /**
   * Drop a backlog that predates the current scoring scheme. Members queued
   * under the old oldest-first score sort above every fresh job, so leaving
   * them would spend the whole daily budget on launches nobody can see. They
   * are also past `jobMaxAgeMs`, so nothing of value is lost.
   */
  private async pruneBacklog(): Promise<void> {
    if (!this.redis) return;
    try {
      const depth = await this.redis.zcard(MOBULA_QUEUE_KEY);
      if (depth <= MAX_QUEUE_DEPTH) return;
      await this.redis.del(MOBULA_QUEUE_KEY);
      console.log(`[mobula] cleared ${depth} stale queued jobs (cap ${MAX_QUEUE_DEPTH})`);
    } catch (error) {
      this.stats.lastError = error instanceof Error ? error.message.slice(0, 160) : "prune failed";
    }
  }

  /** Move retry jobs whose notBefore has passed back to the main queue. */
  private async promoteRetries(): Promise<void> {
    if (!this.redis) return;
    const now = Date.now();
    // Bounded scan: at most a handful of retries exist at 1 RPS.
    const due = (await this.redis.zrange(MOBULA_RETRY_KEY, 0, 9)) as unknown[];
    for (const raw of due) {
      const member = typeof raw === "string" ? raw : JSON.stringify(raw);
      let job: MobulaJob | null = null;
      try {
        job = JSON.parse(member) as MobulaJob;
      } catch {
        /* skip */
      }
      if (!job) {
        await this.redis.zrem(MOBULA_RETRY_KEY, member);
        continue;
      }
      const score = Number(await this.redis.zscore(MOBULA_RETRY_KEY, member) ?? now);
      if (score <= now) {
        await this.redis.zadd(MOBULA_QUEUE_KEY, { score: mobulaScore(job.priority, job.enqueuedAt), member });
        await this.redis.zrem(MOBULA_RETRY_KEY, member);
      }
    }
  }

  private async process(job: MobulaJob): Promise<void> {
    if (!this.redis || !this.cfg.apiKey) return;
    const started = Date.now();
    const blockchain = mobulaBlockchain(job.chain);
    if (!blockchain) return;
    const url = `${this.cfg.baseUrl}/api/2/token/details?blockchain=${encodeURIComponent(blockchain)}&address=${encodeURIComponent(job.address)}`;

    this.stats.requests += 1;
    let res: Response;
    try {
      res = await fetch(url, {
        headers: { Authorization: this.cfg.apiKey, Accept: "application/json" },
        signal: AbortSignal.timeout(15_000),
      });
    } catch (error) {
      this.stats.lastError = error instanceof Error ? error.message.slice(0, 160) : "network error";
      await this.requeueOrDrop(job, "network");
      return;
    }

    this.stats.lastLatencyMs = Date.now() - started;

    if (res.status === 429) {
      this.stats.ratelimited += 1;
      const retryAfter = Number(res.headers.get("retry-after") ?? "0");
      await this.requeueOrDrop(job, "ratelimit", Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : undefined);
      return;
    }
    if (!res.ok) {
      const kind = classifyMobulaHttp(res.status);
      if (kind === "client") {
        // 4xx (except 429): token unsupported/invalid — mark done-missing, don't retry.
        this.stats.missing += 1;
        await this.finish(job, "missing");
        return;
      }
      this.stats.lastError = `HTTP ${res.status}`;
      await this.requeueOrDrop(job, "server");
      return;
    }

    let payload: unknown;
    try {
      payload = await res.json();
    } catch {
      this.stats.lastError = "invalid JSON";
      await this.requeueOrDrop(job, "invalid");
      return;
    }

    const meta = normalizeMobulaTokenDetails(job.chain, job.address, payload);
    if (!meta) {
      // Mobula hasn't indexed this token yet — short done TTL, retry later via re-enqueue.
      this.stats.missing += 1;
      await this.finish(job, "missing");
      return;
    }

    this.stats.ok += 1;
    await this.persist(meta);
    await this.finish(job, "ok");
    console.log(`[mobula] enriched ${job.chain}:${job.address.slice(0, 8)}… "${meta.symbol ?? meta.name ?? "?"}"`);
  }

  /** Write normalized meta + a `enrichmeta`-compatible alias for the web fallback. */
  private async persist(meta: MobulaTokenMeta): Promise<void> {
    if (!this.redis) return;
    const key = mobulaMetaKey(meta.chain, meta.address);
    await this.redis.set(key, JSON.stringify(meta), { ex: this.cfg.metaTtlSeconds });
    // Stats mirror used by the web enrichmeta loader as a last-resort fallback.
    await this.redis.set(
      `mobula:statsmeta:${meta.chain}:${mobulaAddressKey(meta.chain, meta.address)}`,
      JSON.stringify({
        name: meta.name,
        symbol: meta.symbol,
        imageUrl: meta.logo,
        poolAddress: meta.poolAddress,
        dex: "mobula",
        createdAt: meta.createdAt,
        launchpad: meta.launchpad,
        holders: meta.holdersCount,
        marketCapUsd: meta.marketCapUsd,
        fdvUsd: meta.fdvUsd,
        liquidityUsd: meta.liquidityUsd,
      }),
      { ex: this.cfg.metaTtlSeconds },
    );
  }

  private async finish(job: MobulaJob, outcome: "ok" | "missing"): Promise<void> {
    if (!this.redis) return;
    await this.redis.set(
      mobulaDoneKey(job.kind, job.chain, job.address),
      outcome,
      { ex: mobulaDoneTtlSeconds(outcome) },
    );
    // Release the dedupe marker so a genuinely-new enrichment cycle can re-enqueue later.
    await this.redis.del(mobulaSeenKey(job.kind, job.chain, job.address));
    await this.redis.hincrby(MOBULA_STATS_KEY, outcome === "ok" ? "completed" : outcome === "missing" ? "missing" : "failed", 1);
  }

  private async requeueOrDrop(job: MobulaJob, kind: "network" | "server" | "ratelimit" | "invalid", retryAfterMs?: number): Promise<void> {
    if (!this.redis) return;
    const attempts = job.attempts + 1;
    if (attempts >= this.cfg.maxAttempts) {
      this.stats.failed += 1;
      await this.finish(job, "missing");
      return;
    }
    this.stats.retries += 1;
    const delay = kind === "ratelimit" ? (retryAfterMs ?? mobulaBackoffMs(attempts)) : mobulaBackoffMs(attempts);
    const next: MobulaJob = { ...job, attempts, notBefore: Date.now() + delay };
    // Retry queue is scored by notBefore so earliest-due pops first via zpopmin.
    await this.redis.zadd(MOBULA_RETRY_KEY, { score: next.notBefore ?? Date.now(), member: JSON.stringify(next) });
    await this.redis.del(mobulaLockKey(job.kind, job.chain, job.address));
  }
}
