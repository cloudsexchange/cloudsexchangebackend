import { withApi, json } from "@/lib/api";
import { getStore } from "@/lib/db";
import { getPublicConfig } from "@/lib/env";

export const dynamic = "force-dynamic";

export const GET = withApi(async (_req, meta) => {
  const config = getPublicConfig();
  const store = await getStore();

  const components = [
    {
      id: "app",
      label: "Web application",
      status: "operational" as const,
      detail: "Next.js server responding.",
    },
    {
      id: "database",
      label: "Persistence",
      status: "operational" as const,
      detail: store.mode === "supabase" ? "Supabase configured." : "Local JSON store (development fallback). Configure Supabase for production.",
      degraded: store.mode !== "supabase",
    },
    {
      id: "auth",
      label: "Authentication",
      status: "operational" as const,
      detail: config.auth.supabaseConfigured
        ? "Supabase auth."
        : config.auth.localAuthAllowed
          ? "Local dev auth enabled (not for production)."
          : "No auth configured.",
      degraded: !config.auth.supabaseConfigured,
    },
    {
      id: "market",
      label: "Market data",
      status: "operational" as const,
      detail: "GeckoTerminal + DexScreener. Free tiers are rate limited; responses fall back to stale cache and are marked partial.",
    },
    {
      id: "rate-limit",
      label: "Rate limiting",
      status: "operational" as const,
      detail: config.providers.redis ? "Upstash Redis." : "In-memory per instance. Set UPSTASH_REDIS_REST_URL for multi-instance limits.",
      degraded: !config.providers.redis,
    },
    {
      id: "solana-execution",
      label: "Solana execution",
      status: config.trading.solana.execution ? ("operational" as const) : ("degraded" as const),
      detail: config.trading.solana.execution
        ? "Jupiter swaps with platform fee."
        : "Quotes only. Set SOLANA_FEE_ACCOUNT to enable signed swaps.",
      degraded: !config.trading.solana.execution,
    },
    {
      id: "evm-execution",
      label: "EVM execution",
      status: config.trading.evm.execution ? ("operational" as const) : ("degraded" as const),
      detail: config.trading.evm.execution
        ? "0x swaps with fee recipient."
        : config.trading.evm.zeroExConfigured
          ? "0x key present; EVM_FEE_RECIPIENT is missing."
          : "0x quotes unavailable. Set ZEROEX_API_KEY and EVM_FEE_RECIPIENT.",
      degraded: !config.trading.evm.execution,
    },
    {
      id: "worker",
      label: "Order automation",
      status: process.env.WORKER_SECRET ? ("operational" as const) : ("degraded" as const),
      detail: process.env.WORKER_SECRET
        ? "Worker secret configured."
        : "No worker configured. Advanced orders are stored but will not trigger.",
      degraded: !process.env.WORKER_SECRET,
    },
  ];

  const degraded = components.filter((component) => component.degraded);

  return json(
    {
      ok: true,
      version: process.env.npm_package_version ?? "0.1.0",
      environment: process.env.NODE_ENV ?? "development",
      components,
      degraded: degraded.map((component) => component.id),
      note: "Health describes configuration and reachability, not trading performance. Execution components are degraded until their credentials are set.",
      checkedAt: new Date().toISOString(),
    },
    meta,
  );
});
