# Chains

The registry lives in `packages/core/src/chains.ts`. A chain has a status,
an optional market network, an optional EVM chain ID, native currency metadata,
and a capability list.

## Market-enabled chains

These chains appear in discovery, search, and token pages.

| Chain | ID | Market network | Native | Status |
| --- | --- | --- | --- | --- |
| Solana | `solana` | `solana` | SOL | live |
| Ethereum | `ethereum` | `eth` | ETH | live |
| Base | `base` | `base` | ETH | live |
| BNB Smart Chain | `bsc` | `bsc` | BNB | live |
| Arbitrum One | `arbitrum` | `arbitrum` | ETH | live |
| Polygon PoS | `polygon` | `polygon_pos` | POL | live |
| Optimism | `optimism` | `optimism` | ETH | live |
| Avalanche C-Chain | `avalanche` | `avax` | AVAX | live |
| Linea | `linea` | `linea` | ETH | limited |
| Mantle | `mantle` | `mantle` | MNT | limited |
| Scroll | `scroll` | `scroll` | ETH | limited |

`limited` means market data and trading quotes are available but the chain is
not promoted as a headline market. `coming_soon` chains (Unichain, Sonic,
Berachain, Tron, Bitcoin) are shown with a disabled reason and are excluded from
discovery queries.

## Capabilities

`ChainDefinition.capabilities` drives which actions render:

- `market_data` — discovery, token page, candles
- `spot_trading` — quote and swap panel
- `wallet_connect` — external wallet connection
- `embedded_wallet` — Privy embedded wallet support

A missing capability disables the control with a tooltip instead of hiding
functionality silently.

## Native currency handling

Quick-buy and sell flows pass the chain's native address to the quote provider.
Solana uses the wrapped-SOL mint where a token mint is required; EVM chains use
the canonical zero/`0xEeee...` representation expected by 0x. The UI always
labels the amount with the correct native symbol (`SOL`, `ETH`, `BNB`, `POL`,
`AVAX`, `MNT`).

## Adding a chain

1. Add an entry with a real `marketNetwork` (the provider's network slug).
2. Set `evmChainId` for EVM chains so 0x and wallet switching work.
3. Add explorer URLs and the native currency descriptor.
4. Add the chain to the discovery query list if the provider supports it.
5. Verify a real pool loads on the token page before promoting the status.
