import {
  NetworkArbitrumOne,
  NetworkAvalanche,
  NetworkBase,
  NetworkBinanceSmartChain,
  NetworkEthereum,
  NetworkLinea,
  NetworkMantle,
  NetworkOptimism,
  NetworkPolygon,
  NetworkScroll,
  NetworkSolana,
} from "@web3icons/react";

const NETWORK_ICONS = {
  solana: NetworkSolana,
  ethereum: NetworkEthereum,
  base: NetworkBase,
  bsc: NetworkBinanceSmartChain,
  arbitrum: NetworkArbitrumOne,
  polygon: NetworkPolygon,
  optimism: NetworkOptimism,
  avalanche: NetworkAvalanche,
  linea: NetworkLinea,
  mantle: NetworkMantle,
  scroll: NetworkScroll,
} as const;

export function ChainIcon({
  chain,
  size = 16,
  className,
}: {
  chain: string;
  size?: number;
  className?: string;
}) {
  const Icon = NETWORK_ICONS[chain as keyof typeof NETWORK_ICONS];
  if (!Icon) return null;
  return <Icon size={size} variant="branded" className={className} aria-hidden="true" />;
}
