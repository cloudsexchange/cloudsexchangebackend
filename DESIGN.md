# Clouds.exchange Design System

## 1. Visual Direction
Clouds.exchange is a high-density, non-custodial multi-chain crypto trading terminal.
The visual language is strictly **Black & White** with **Ocean Blue** primary actions and **Medium-Light Green / Red** semantic market signals.

- **Mode:** Operate (scanability, precision, restraint, tabular data).
- **No AI-slop:** No purple gradients, no glassmorphic blur cards, no glowing halos, no decorative kickers/eyebrows above headings, no nested cards inside cards, no emoji icons.

## 2. Color Tokens
Defined in `apps/web/src/app/globals.css`:

| Token | Hex / Value | Role |
|---|---|---|
| `--bg` | `#050608` | Main terminal canvas (near-pure black) |
| `--surface` | `#090b0e` | Sidebar, bottom bar, secondary chrome |
| `--panel` | `#0e1014` | Primary container surface |
| `--elevated` | `#14171d` | Inputs, popovers, elevated controls |
| `--hover` | `#191d25` | Hover & active list item background |
| `--line` | `#1e222b` | 1px structural dividers & borders |
| `--line-strong` | `#2c323f` | Input borders & interactive hover borders |
| `--ink` | `#ffffff` | Primary text, token symbols, key figures |
| `--ink-2` | `#a8b0bd` | Secondary labels, table metadata |
| `--ink-3` | `#6b7280` | Muted timestamps, table headers, hints |
| `--brand` | `#1d6ff2` | Ocean Blue — primary CTA buttons, active focus |
| `--brand-bright` | `#3b82f6` | Ocean Blue Bright — active links, icons, badges |
| `--brand-dim` | `rgba(29, 111, 242, 0.14)` | Ocean Blue tint for selected chips/pills |
| `--up` | `#4ade80` | Medium-Light Green — positive PnL, buys, live/safe |
| `--down` | `#ef4444` | Clear Red — negative PnL, sells, risk/error |
| `--warn` | `#f59e0b` | Amber — limited support, warnings |
| `--info` | `#38bdf8` | Sky — informational highlights |

## 3. Typography
- **Primary Sans:** `Geist Sans` (`--font-geist-sans`)
- **Monospace:** `Geist Mono` (`--font-geist-mono`) — reserved for addresses, hashes, and code.
- **Numerals:** All prices, percentages, market caps, volumes, and balances MUST use `.num` (`font-variant-numeric: tabular-nums; font-feature-settings: "tnum"`).
- **Headings:** Crisp `font-semibold`, `tracking-[-0.015em]`, no eyebrow/kicker labels above headings.

## 4. Layout & Density
- **Desktop:** Persistent top terminal bar + compact left navigation/chain rail + dense data tables + compact bottom status bar.
- **Mobile:** Dedicated bottom navigation bar + responsive sheets/drawers; no horizontal page overflow.
- **Radii:** Sharp-to-subtle (`4px`–`8px` max).
- **Borders:** 1px solid `--line` separators instead of heavy shadows.
