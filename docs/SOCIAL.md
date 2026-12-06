# Social layer

The social product is built around **callouts** — a trader's public thesis on a
token — plus following, reactions, comments, bookmarks, moderation, and a
leaderboard.

## Callouts

A callout stores:

- author, token chain/address, symbol, direction, optional target and timeframe,
- thesis text, optional chart image,
- source (`user` or `dexscreener` for the external feed),
- moderation state,
- engagement counters derived from likes, comments, and bookmarks.

Visibility is governed by the author's `public_profile` flag and moderation
state. The API validates the token against the market layer so a callout cannot
reference an arbitrary string as if it were a live market.

## External signals

`lib/market/callouts.ts` aggregates public DexScreener events:

- paid boosts (`token_boosted`),
- newly published profiles (`token_profile_created`),
- profile updates (`token_profile_updated`),
- likely community takeovers (`community_takeover`).

Every entry carries its source label and a link to the source. The UI never
presents a paid boost as an organic social mention.

## Follows and feeds

`follows` links traders. The Social feed merges:

1. callouts from followed traders,
2. recent public callouts,
3. engagement-ranked items,
4. external signals when the user has no follows yet.

Leaderboard ranking uses realized performance and callout accuracy where data
exists; missing data reduces confidence rather than being treated as success.

## Moderation

- `social_reports` stores reporter, target, reason, and status.
- Admin endpoints list and resolve reports.
- Moderators can hide content without deleting the audit record.
- Rate limits and Zod validation apply to every write.

## Identity

A public profile exposes username, display name, avatar, bio, and optional
wallet visibility. Email, balances, and private wallets are never public.
Usernames are case-insensitive unique.

## Privacy flags

Users control:

- `public_profile` — profile and callouts discoverable,
- `public_wallets` — show linked wallet addresses on the profile,
- `public_activity` — show trades/positions,
- notification preferences.

Flags are enforced server-side, not only in the UI.
