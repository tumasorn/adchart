-- "Vale Vale" (Alok x Free Fire) is a song, not an ad (owner's decision, 2026-12-25); its title does not
-- say "music video", so 020 lets it through.
update public.categories
set match = '^(?!.*vale\W*vale)' || substr(match, 2)
where id in ('game', 'youtube', 'trending') and match like '^(?!%' and match not like '%vale%';
