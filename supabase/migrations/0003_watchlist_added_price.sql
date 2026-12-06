-- Record the market price at the moment a token is added to a watchlist so
-- the UI can show performance since the user starred it. Existing rows keep
-- NULL (added price unknown) rather than being backfilled with today's price.
alter table public.token_watchlists
  add column if not exists added_price_usd numeric;
