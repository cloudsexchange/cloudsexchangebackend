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
  heliusApiKey: string;
  redis: RedisConfig | null;
  allowLocalOnly: boolean;
  port: number;
  tradesKey: string;
  healthKey: string;
  publishBatchMs: number;
  heartbeatMs: number;
  solPriceRefreshMs: number;
  maxListLength: number;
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

export function readConfig(env: Env = process.env): WorkerConfig {
  const heliusApiKey = env.HELIUS_API_KEY?.trim() ?? "";
  const redisUrl = env.UPSTASH_REDIS_REST_URL?.trim() ?? "";
  const redisToken = env.UPSTASH_REDIS_REST_TOKEN?.trim() ?? "";
  const allowLocalOnly = truthy(env.SOLANA_INDEXER_ALLOW_LOCAL_ONLY);

  const missing: string[] = [];
  const problems: string[] = [];

  if (!heliusApiKey) missing.push("HELIUS_API_KEY");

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

  const port = integer(env, "PORT", 8080, 1, 65_535, problems);
  const publishBatchMs = integer(env, "SOLANA_INDEXER_PUBLISH_BATCH_MS", 250, 50, 5_000, problems);
  const heartbeatMs = integer(env, "SOLANA_INDEXER_HEARTBEAT_MS", 10_000, 1_000, 60_000, problems);
  const solPriceRefreshMs = integer(env, "SOLANA_PRICE_REFRESH_MS", 60_000, 10_000, 600_000, problems);
  const maxListLength = integer(env, "SOLANA_INDEXER_MAX_LIST", 5_000, 100, 100_000, problems);

  if (problems.length > 0) {
    throw new ConfigError(`Invalid environment configuration: ${problems.join(" ")}`, [], problems);
  }

  return {
    heliusApiKey,
    redis: redisUrl && redisToken ? { url: redisUrl, token: redisToken } : null,
    allowLocalOnly,
    port,
    tradesKey: text(env, "SOLANA_INDEXER_TRADES_KEY", "clouds:solana:trades"),
    healthKey: text(env, "SOLANA_INDEXER_HEALTH_KEY", "clouds:worker:solana:health"),
    publishBatchMs,
    heartbeatMs,
    solPriceRefreshMs,
    maxListLength,
  };
}
