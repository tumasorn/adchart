-- Up to 20 ranks per category (was 10). Categories with fewer good ads show what they have, so every
-- category now has the 100,000-view minimum instead of filling up with clips almost nobody watched.
alter table public.ads drop constraint if exists ads_rank_check;
alter table public.ads add constraint ads_rank_check check (rank between 1 and 20);
update public.categories set min_views = 100000 where min_views < 100000;
