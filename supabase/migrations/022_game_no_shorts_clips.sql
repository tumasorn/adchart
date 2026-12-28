-- "#Shorts" clips on game channels are gameplay highlights, not ads. Applies from the next scrape.
update public.categories
set match = '^(?!.*#shorts)' || substr(match, 2)
where id = 'game' and match like '^(?!%' and match not like '%#shorts%';
