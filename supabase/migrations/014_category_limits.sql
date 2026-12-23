-- Per-category quality limits, used by YouTube-sourced categories (2026-12-23).
-- min_views: drop clips below this many views. max_per_channel: at most this many ads per channel,
-- unless there aren't enough other ads to fill the 10 places. NULL = no cap.
alter table public.categories
  add column if not exists min_views bigint not null default 0,
  add column if not exists max_per_channel smallint;
