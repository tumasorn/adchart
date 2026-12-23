-- YouTube API policy fixes (2026-12-23): no derived metrics, no data kept past 30 days.
-- 1) categories can be limited to recently published videos
alter table public.categories add column if not exists max_age_days smallint;

-- 2) "มาแรง" = official ads published in the last 90 days, by real view count (was: views gained per day)
update public.categories set source = 'youtube', max_age_days = 90, min_views = 100000, max_per_channel = 2,
  query = 'โฆษณา; ใหม่ โฆษณา TVC; หนังโฆษณา',
  match = (select match from public.categories where id = 'youtube')
where id = 'trending';

-- 3) replacing a category also removes its leftover higher ranks from older days
create or replace function public.replace_category_ads(p_category text, p_rows jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if jsonb_array_length(p_rows) = 0 then
    return;
  end if;
  insert into public.ads (category_id, rank, video_id, title, channel, thumbnail_url, url, view_count, scraped_at)
  select p_category, (r->>'rank')::smallint, r->>'video_id', r->>'title', r->>'channel',
         r->>'thumbnail_url', r->>'url', (r->>'view_count')::bigint, now()
  from jsonb_array_elements(p_rows) r
  on conflict (category_id, rank) do update set
    video_id = excluded.video_id, title = excluded.title, channel = excluded.channel,
    thumbnail_url = excluded.thumbnail_url, url = excluded.url, view_count = excluded.view_count,
    daily_gain = null, scraped_at = excluded.scraped_at;
  delete from public.ads where category_id = p_category and rank > jsonb_array_length(p_rows);
end;
$$;
revoke all on function public.replace_category_ads(text, jsonb) from public, anon, authenticated;
