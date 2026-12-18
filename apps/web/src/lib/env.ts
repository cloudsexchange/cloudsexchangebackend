/**
 * Server-side configuration. Only values explicitly marked public are returned
 * by getPublicConfig(); secrets never cross to the browser.
 */

const bool = (v: string | undefined) => v === "true" || v === "1";

/**
 * Resolve the Privy app ID from environment. PRIVY_APP_ID may be set to a
 * base64-encoded JSON config object instead of a plain app ID string. In that
 * case, extract the `appId` / `privyAppId` field from the decoded object.
 */
function resolvePrivyAppId(): string | null {
  const raw = process.env.PRIVY_APP_ID ?? process.env.NEXT_PUBLIC_PRIVY_APP_ID;
  if (!raw) return null;
  if (raw.startsWith("eyJ") || raw.startsWith("{")) {
    try {
      const decoded = raw.startsWith("eyJ")
        ? JSON.parse(Buffer.from(raw, "base64url").toString("utf8"))
        : JSON.parse(raw);
      return (decoded.appId ?? decoded.privyAppId ?? null) as string | null;
    } catch {
      return raw;
    }
  }
  return raw;
}

export interface PublicConfig {
  appUrl: string;
  auth: {
    supabaseConfigured: boolean;
    supabaseUrl: string | null;
    supabaseAnonKey: string | null;
    localAuthAllowed: boolean;
    privyJwtConfigured: boolean;
  };
  wallets: {
    walletConnectProjectId: string | null;
    embeddedProvider: "privy" | "turnkey" | null;
    privyAppId: string | null;
  };
  trading: {
    feeBps: number;
    solana: {
      quotes: boolean;
      execution: boolean;
      feeAccountConfigured: boolean;
      jitoConfigured: boolean;
    };
    evm: {
      quotes: boolean;
      execution: boolean;
      zeroExConfigured: boolean;
      feeRecipientConfigured: boolean;
    };
  };
  providers: {
    market: string;
    redis: boolean;
    ai: boolean;
    helius: boolean;
    birdeye: boolean;
    alchemy: boolean;
    jupiter: boolean;
    sentry: boolean;
  };
  onramp: {
    /** MoonPay publishable API key — safe to expose to the browser. */
    moonpayApiKey: string | null;
  };
  /** Pre-launch mode: logged-out visitors get the landing page + waitlist. */
  waitlist: {
    enabled: boolean;
  };
}

export function isSupabaseConfigured(): boolean {
  return Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
}

export function isLocalAuthAllowed(): boolean {
  if (isSupabaseConfigured()) return false;
  if (bool(process.env.ALLOW_LOCAL_AUTH)) return true;
  return process.env.NODE_ENV !== "production";
}

export function getPublicConfig(): PublicConfig {
  const zeroExConfigured = Boolean(process.env.ZEROEX_API_KEY);
  const solanaFeeAccount = Boolean(process.env.SOLANA_FEE_ACCOUNT);
  return {
    appUrl: process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000",
  auth: {
    supabaseConfigured: isSupabaseConfigured(),
    supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL ?? null,
    supabaseAnonKey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? null,
    localAuthAllowed: isLocalAuthAllowed(),
    privyJwtConfigured: Boolean(process.env.PRIVY_JWT_PRIVATE_KEY),
  },
    wallets: {
      walletConnectProjectId: process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID ?? null,
      embeddedProvider: resolvePrivyAppId() ? "privy" : process.env.TURNKEY_ORGANIZATION_ID ? "turnkey" : null,
      privyAppId: resolvePrivyAppId(),
    },
    trading: {
      feeBps: 75,
      solana: {
        quotes: true,
        execution: solanaFeeAccount,
        feeAccountConfigured: solanaFeeAccount,
        jitoConfigured: Boolean(process.env.JITO_UUID || process.env.JITO_AUTH_KEY),
      },
      evm: {
        quotes: zeroExConfigured,
        execution: zeroExConfigured && Boolean(process.env.EVM_FEE_RECIPIENT),
        zeroExConfigured,
        feeRecipientConfigured: Boolean(process.env.EVM_FEE_RECIPIENT),
      },
    },
    providers: {
      market: "GeckoTerminal + DexScreener",
      redis: Boolean(process.env.UPSTASH_REDIS_REST_URL),
      ai: Boolean(process.env.OPENAI_API_KEY),
      helius: Boolean(process.env.HELIUS_API_KEY),
      birdeye: Boolean(process.env.BIRDEYE_API_KEY),
      alchemy: Boolean(process.env.ALCHEMY_API_KEY),
      jupiter: Boolean(process.env.JUPITER_API_KEY),
      sentry: Boolean(process.env.SENTRY_DSN),
    },
    onramp: {
      moonpayApiKey: process.env.NEXT_PUBLIC_MOONPAY_API_KEY ?? process.env.MOONPAY_API_KEY ?? null,
    },
    waitlist: {
      // ON by default while the product is in pre-launch; set
      // WAITLIST_MODE=false to open the terminal to everyone.
      enabled: process.env.WAITLIST_MODE !== "false",
    },
  };
}

export function sessionSecret(): string {
  const secret = process.env.SESSION_SECRET;
  if (secret && secret.length >= 32) return secret;
  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "SESSION_SECRET must be set to a random value of at least 32 characters in production. " +
        "Without it, session tokens cannot be forged safely.",
    );
  }
  return "dev-only-insecure-session-secret-change-me";
}

export function adminEmails(): string[] {
  return (process.env.ADMIN_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

export function workerSecret(): string | null {
  return process.env.WORKER_SECRET ?? null;
}

export function solanaRpcUrl(): string {
  const key = process.env.HELIUS_API_KEY?.trim();
  if (key) {
    return `https://mainnet.helius-rpc.com/?api-key=${encodeURIComponent(key)}`;
  }
  return process.env.SOLANA_RPC_URL ?? "https://api.mainnet-beta.solana.com";
}

/** Public mainnet endpoint used as a last-resort fallback for read-only calls. */
export function solanaPublicRpcUrl(): string {
  return "https://api.mainnet-beta.solana.com";
}

export function evmRpcUrl(chain: string): string | null {
  const map: Record<string, string | undefined> = {
    ethereum: process.env.ETHEREUM_RPC_URL,
    base: process.env.BASE_RPC_URL,
    bsc: process.env.BSC_RPC_URL,
    arbitrum: process.env.ARBITRUM_RPC_URL,
    polygon: process.env.POLYGON_RPC_URL,
    optimism: process.env.OPTIMISM_RPC_URL,
    avalanche: process.env.AVALANCHE_RPC_URL,
    linea: process.env.LINEA_RPC_URL,
    mantle: process.env.MANTLE_RPC_URL,
    scroll: process.env.SCROLL_RPC_URL,
  };
  return map[chain] ?? null;
}
