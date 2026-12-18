import { withApi, json, enforceRateLimit, clientIp } from "@/lib/api";
import { CHAINS } from "@clouds/core";
import { getPublicConfig } from "@/lib/env";

export const dynamic = "force-dynamic";

export const GET = withApi(async (req, meta) => {
  await enforceRateLimit(`chains:${clientIp(req)}`, 240, 60, meta);
  const config = getPublicConfig();

  const chains = CHAINS.map((chain) => ({
    id: chain.id,
    name: chain.name,
    shortName: chain.shortName,
    family: chain.family,
    status: chain.status,
    marketNetwork: chain.marketNetwork,
    native: chain.native,
    explorer: chain.explorer,
    swapProvider: chain.swapProvider,
    capabilities: {
      declared: chain.capabilities,
      marketData: chain.capabilities.includes("market_data"),
      quotes:
        chain.capabilities.includes("swap_quote") &&
        (chain.family === "solana" ? config.trading.solana.quotes : config.trading.evm.quotes),
      execution:
        chain.capabilities.includes("swap_execution") &&
        (chain.family === "solana" ? config.trading.solana.execution : config.trading.evm.execution),
      security: chain.capabilities.includes("token_security"),
      balances:
        chain.capabilities.includes("native_balance") || chain.capabilities.includes("token_balances"),
    },
  }));

  return json(
    {
      chains,
      feeBps: config.trading.feeBps,
      executionGating: {
        solana: config.trading.solana.execution
          ? null
          : "SOLANA_FEE_ACCOUNT must be set to collect the 0.75% fee and build signable swaps.",
        evm: config.trading.evm.execution
          ? null
          : config.trading.evm.zeroExConfigured
            ? "EVM_FEE_RECIPIENT must be set to attach the fee to 0x quotes."
            : "ZEROEX_API_KEY and EVM_FEE_RECIPIENT must be set for EVM quotes and execution.",
      },
      fetchedAt: new Date().toISOString(),
    },
    meta,
  );
});
