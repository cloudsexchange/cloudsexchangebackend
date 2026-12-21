/**
 * Startup configuration for the Railway Solana indexer.
 *
 * Validation is explicit and reports variable *names* only. Values are never
 * logged or included in errors.
 */

export interface RedisConfig {
  url: string;
  token: string;
}

export interface WorkerConfig {
  /**
   * Solana JSON-RPC ingestion (logsSubscribe + getTransaction). Default OFF:
   * Helius credit spend is uncontrolled at production swap volume, and
   * PumpPortal's funded per-mint trade stream already carries pump.fun /
   * PumpSwap flow. Set SOLANA_INDEXER_RPC_ENABLED=true to re-enable, or
   * MARKET_DATA_DISABLE_HELIUS=false together with an explicit enable.
   */
  rpcEnabled: boolean;
  heliusApiKey: string;
  /** HTTP(S) JSON-RPC endpoint used for getTransaction. */
  heliusRpcUrl: string;
  /** WebSocket endpoint used for logsSubscribe. */
  heliusWsUrl: string;
  /** Ordered RPC endpoints: configured primary, then key-derived/public fallbacks. */
  rpcEndpoints: string[];
  /** Ordered WS endpoints: configured primary, then key-derived/public fallbacks. */
  wsEndpoints: string[];
  /** Free PumpPortal data feed for pump.fun launch/migration discovery. */
  pumpportalEnabled: boolean;
  pumpportalWsUrl: string;
  pumpportalApiKey: string | null;
  /**
   * Ceiling on metered per-token trade subscriptions. Each watched mint costs
   * 0.01 SOL per 10k messages, so this is the main spend control on the feed.
   */
  pumpportalMaxWatchMints: number;
  redis: RedisConfig | null;
  allowLocalOnly: boolean;
  port: number;
  tradesKey: string;
  eventsKey: string;
  /**
   * Redis Stream the web app tails incrementally. Reading a stream from the
   * last seen id costs almost nothing when idle, while re-reading a list of
   * 300 events every poll burned gigabytes a day.
   */
  eventsStreamKey: string;
  /** Mirror events into bounded lists too (rollout fallback, extra bandwidth). */
  legacyListsEnabled: boolean;
  streamMaxLength: number;
  healthKey: string;
  publishBatchMs: number;
  heartbeatMs: number;
  solPriceRefreshMs: number;
  maxListLength: number;
  /** Concurrent getTransaction requests. Kept low for the free tier. */
  rpcConcurrency: number;
  /** Maximum signatures waiting for a getTransaction fetch. */
  queueMax: number;
  /** getTransaction attempts before a signature is dropped. */
  txMaxAttempts: number;
  /** Hard ceiling on getTransaction calls started per second. */
  maxRps: number;
  /**
   * Optional allowlist of programs to logsSubscribe, matched by label or kind
   * (e.g. "pumpfun,pumpfun-amm,launchpad"). Empty means subscribe to all.
   */
  subscribePrograms: string[];
  /** True when SOLANA_INDEXER_PROGRAMS was set explicitly (allowlist wins). */
  programsAllowlistSet: boolean;
  /**
   * Program labels/ids excluded from logsSubscribe. PumpPortal's metered
   * per-mint trade stream already carries pump.fun + PumpSwap flow, so when
   * a funded API key is configured those programs are excluded by default —
   * this is the main Helius credit saver. Set SOLANA_INDEXER_EXCLUDE_PROGRAMS
   * to a comma list to override, or "none" to disable exclusion entirely.
   */
  excludedPrograms: string[];
  /** Mobula secondary enrichment provider (background-only, global rate limit). */
  mobula: {
    enabled: boolean;
    apiKey: string | null;
    maxRps: number;
    maxDailyRequests: number;
    baseUrl: string;
  };
}

export class ConfigError extends Error {
  readonly missing: string[];
  readonly problems: string[];

  constructor(message: string, missing: string[] = [], problems: string[] = []) {
    super(message);
    this.name = "ConfigError";
    this.missing = missing;
    this.problems = problems;
  }
}

type Env = Record<string, string | undefined>;

function truthy(value: string | undefined): boolean {
  return value === "true" || value === "1";
}

/** Explicit opt-out; anything else keeps the default-on behavior. */
function falsy(value: string | undefined): boolean {
  const normalized = value?.trim().toLowerCase();
  return normalized === "false" || normalized === "0" || normalized === "off";
}

function integer(
  env: Env,
  name: string,
  fallback: number,
  min: number,
  max: number,
  problems: string[],
): number {
  const raw = env[name]?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    problems.push(`${name} must be an integer between ${min} and ${max}.`);
    return fallback;
  }
  return value;
}

function text(env: Env, name: string, fallback: string): string {
  return env[name]?.trim() || fallback;
}

function defaultUrl(scheme: "https" | "wss", apiKey: string): string {
  return `${scheme}://mainnet.helius-rpc.com/?api-key=${encodeURIComponent(apiKey)}`;
}

export function readConfig(env: Env = process.env): WorkerConfig {
  const heliusApiKey = env.HELIUS_API_KEY?.trim() ?? "";
  // RPC ingestion is opt-in: every logsSubscribe notification costs a
  // getTransaction fetch, which is what exhausted ~1M Helius credits in a
  // day. PumpPortal + Mobula carry market data without it.
  const rpcEnabled =
    truthy(env.SOLANA_INDEXER_RPC_ENABLED) && !truthy(env.MARKET_DATA_DISABLE_HELIUS);
  const redisUrl = env.UPSTASH_REDIS_REST_URL?.trim() ?? "";
  const redisToken = env.UPSTASH_REDIS_REST_TOKEN?.trim() ?? "";
  const allowLocalOnly = truthy(env.SOLANA_INDEXER_ALLOW_LOCAL_ONLY);
  // Public mainnet RPC is rate-limited and must never be the silent production
  // ingestion path — it produced thousands of failed getTransaction calls.
  // Operators opt in explicitly for local diagnostics.
  const allowPublicRpc = truthy(env.SOLANA_INDEXER_ALLOW_PUBLIC_RPC);
  // $0 mode: when both endpoints are set explicitly (e.g. the public Solana
  // RPC), no provider API key is needed — logsSubscribe/getTransaction are
  // standard JSON-RPC methods.
  const explicitEndpoints = Boolean(env.HELIUS_RPC_URL?.trim() && env.HELIUS_WS_URL?.trim());
  const PUBLIC_RPC_HOST = "api.mainnet.solana.com";
  const endpointsUsePublicRpc = [env.HELIUS_RPC_URL, env.HELIUS_WS_URL].some(
    (value) => value != null && value.includes(PUBLIC_RPC_HOST),
  );

  const missing: string[] = [];
  const problems: string[] = [];

  if (rpcEnabled) {
    if (!heliusApiKey && !explicitEndpoints) missing.push("HELIUS_API_KEY");
    if (!heliusApiKey && endpointsUsePublicRpc && !allowPublicRpc) {
      problems.push(
        "HELIUS_RPC_URL/HELIUS_WS_URL point at the public Solana RPC, which is rate-limited and unsuitable for production ingestion. Set HELIUS_API_KEY, or set SOLANA_INDEXER_ALLOW_PUBLIC_RPC=true to opt in explicitly.",
      );
    }
  }

  // The worker's job is to feed the Vercel app. Without a public Redis REST
  // endpoint the events are stranded inside Railway, so both Upstash variables
  // are required unless an operator explicitly opts into local-only mode.
  if (!allowLocalOnly) {
    if (!redisUrl) missing.push("UPSTASH_REDIS_REST_URL");
    if (!redisToken) missing.push("UPSTASH_REDIS_REST_TOKEN");
  } else if (Boolean(redisUrl) !== Boolean(redisToken)) {
    missing.push(redisUrl ? "UPSTASH_REDIS_REST_TOKEN" : "UPSTASH_REDIS_REST_URL");
    problems.push(
      "Upstash Redis requires both UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN, or neither in local-only mode.",
    );
  }

  if (missing.length > 0) {
    throw new ConfigError(
      `Missing required environment variable${missing.length === 1 ? "" : "s"}: ${missing.join(", ")}`,
      missing,
      problems,
    );
  }

  if (redisUrl && !/^https:\/\//i.test(redisUrl)) {
    throw new ConfigError(
      "UPSTASH_REDIS_REST_URL must be the public https:// Upstash REST endpoint. Railway private networking is not reachable from Vercel.",
      [],
      ["UPSTASH_REDIS_REST_URL is not an https:// URL."],
    );
  }

  const rpcUrl = text(
    env,
    "HELIUS_RPC_URL",
    heliusApiKey ? defaultUrl("https", heliusApiKey) : "https://api.mainnet.solana.com",
  );
  const wsUrl = text(
    env,
    "HELIUS_WS_URL",
    heliusApiKey ? defaultUrl("wss", heliusApiKey) : "wss://api.mainnet.solana.com",
  );
  const allowNonMainnet = truthy(env.SOLANA_ALLOW_NON_MAINNET);

  if (!/^https?:\/\//i.test(rpcUrl)) {
    problems.push("HELIUS_RPC_URL must be an http(s):// JSON-RPC endpoint.");
  }
  if (!/^wss?:\/\//i.test(wsUrl)) {
    problems.push("HELIUS_WS_URL must be a ws(s):// WebSocket endpoint.");
  }
  if (!allowNonMainnet && rpcEnabled) {
    for (const [name, value] of [["HELIUS_RPC_URL", rpcUrl], ["HELIUS_WS_URL", wsUrl]] as const) {
      if (/devnet|testnet/i.test(value)) {
        problems.push(`${name} points at a non-mainnet cluster; set SOLANA_ALLOW_NON_MAINNET=true to override.`);
      }
    }
  }

  // Ordered fallback chain. A configured endpoint (e.g. a third-party RPC)
  // can reject WS upgrades with 401/403 while a valid HELIUS_API_KEY is
  // present, so the worker must be able to rotate to the key-derived endpoint
  // and finally the public mainnet cluster instead of retrying one dead host
  // every 30 seconds forever. Only on mainnet (non-devnet) configs.
  const fallbackAllowed = !allowNonMainnet;
  const publicFallback = allowPublicRpc ? ["https://api.mainnet.solana.com"] : [];
  const publicWsFallback = allowPublicRpc ? ["wss://api.mainnet.solana.com"] : [];
  const dedupe = (primary: string, extra: Array<string | null>): string[] => {
    const out = [primary];
    for (const url of extra) if (url && !out.includes(url)) out.push(url);
    return out;
  };
  const rpcEndpoints = dedupe(
    rpcUrl,
    fallbackAllowed ? [heliusApiKey ? defaultUrl("https", heliusApiKey) : null, ...publicFallback] : [],
  );
  const wsEndpoints = dedupe(
    wsUrl,
    fallbackAllowed ? [heliusApiKey ? defaultUrl("wss", heliusApiKey) : null, ...publicWsFallback] : [],
  );

  const port = integer(env, "PORT", 8080, 1, 65_535, problems);
  const publishBatchMs = integer(env, "SOLANA_INDEXER_PUBLISH_BATCH_MS", 1_000, 50, 5_000, problems);
  const heartbeatMs = integer(env, "SOLANA_INDEXER_HEARTBEAT_MS", 10_000, 1_000, 60_000, problems);
  const solPriceRefreshMs = integer(env, "SOLANA_PRICE_REFRESH_MS", 20_000, 10_000, 600_000, problems);
  const maxListLength = integer(env, "SOLANA_INDEXER_MAX_LIST", 5_000, 100, 100_000, problems);
  const rpcConcurrency = integer(env, "SOLANA_INDEXER_RPC_CONCURRENCY", 4, 1, 32, problems);
  const queueMax = integer(env, "SOLANA_INDEXER_QUEUE_MAX", 2_000, 50, 20_000, problems);
  const txMaxAttempts = integer(env, "SOLANA_INDEXER_TX_ATTEMPTS", 3, 1, 10, problems);
  const maxRps = integer(env, "SOLANA_INDEXER_MAX_RPS", 5, 1, 100, problems);
  const subscribePrograms = (env.SOLANA_INDEXER_PROGRAMS ?? "")
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
  const programsAllowlistSet = subscribePrograms.length > 0;
  // Helius credit control: every logsSubscribe notification costs a
  // getTransaction fetch. When a funded PumpPortal key is present its
  // per-mint trade stream already covers pump.fun bonding-curve AND PumpSwap
  // flow, so those two programs are excluded from RPC ingestion by default.
  // Exclusions never apply to an explicit SOLANA_INDEXER_PROGRAMS allowlist.
  const excludeRaw = env.SOLANA_INDEXER_EXCLUDE_PROGRAMS;
  const excludedPrograms = programsAllowlistSet
    ? []
    : excludeRaw == null
      ? env.PUMPPORTAL_API_KEY?.trim()
        ? ["pumpfun", "pumpfun-amm"]
        : []
      : excludeRaw.trim().toLowerCase() === "none"
        ? []
        : excludeRaw
            .split(",")
            .map((entry) => entry.trim().toLowerCase())
            .filter(Boolean);
  const mobulaMaxRps = integer(env, "MOBULA_MAX_RPS", 1, 1, 10, problems);
  const mobulaMaxDaily = integer(env, "MOBULA_MAX_DAILY_REQUESTS", 250, 1, 100_000, problems);

  if (problems.length > 0) {
    throw new ConfigError(`Invalid environment configuration: ${problems.join(" ")}`, [], problems);
  }

  return {
    rpcEnabled,
    heliusApiKey,
    heliusRpcUrl: rpcUrl,
    heliusWsUrl: wsUrl,
    rpcEndpoints,
    wsEndpoints,
    pumpportalEnabled: env.PUMPPORTAL_ENABLED !== "false",
    pumpportalWsUrl: text(env, "PUMPPORTAL_WS_URL", "wss://pumpportal.fun/api/data"),
    pumpportalApiKey: env.PUMPPORTAL_API_KEY?.trim() || null,
    pumpportalMaxWatchMints: integer(
      env,
      "PUMPPORTAL_MAX_WATCH_MINTS",
      300,
      20,
      2_000,
      problems,
    ),
    redis: redisUrl && redisToken ? { url: redisUrl, token: redisToken } : null,
    allowLocalOnly,
    port,
    tradesKey: text(env, "SOLANA_INDEXER_TRADES_KEY", "clouds:solana:trades"),
    eventsKey: text(env, "SOLANA_INDEXER_EVENTS_KEY", "clouds:solana:events"),
    eventsStreamKey: text(env, "SOLANA_INDEXER_EVENTS_STREAM_KEY", "clouds:solana:events:stream"),
    // Default on so a web deploy that still reads the lists keeps working
    // during rollout. Turn off (SOLANA_INDEXER_LEGACY_LISTS=false) once the
    // stream + per-mint consumers are live: the lists duplicate every payload.
    legacyListsEnabled: !falsy(env.SOLANA_INDEXER_LEGACY_LISTS),
    streamMaxLength: integer(env, "SOLANA_INDEXER_STREAM_MAX", 4_000, 100, 100_000, problems),
    healthKey: text(env, "SOLANA_INDEXER_HEALTH_KEY", "clouds:worker:solana:health"),
    publishBatchMs,
    heartbeatMs,
    solPriceRefreshMs,
    maxListLength,
    rpcConcurrency,
    queueMax,
    txMaxAttempts,
    maxRps,
    subscribePrograms,
    programsAllowlistSet,
    excludedPrograms,
    mobula: {
      enabled: truthy(env.MOBULA_ENABLED),
      apiKey: env.MOBULA_API_KEY?.trim() || null,
      maxRps: mobulaMaxRps,
      maxDailyRequests: mobulaMaxDaily,
      baseUrl: text(env, "MOBULA_BASE_URL", "https://api.mobula.io"),
    },
  };
}
