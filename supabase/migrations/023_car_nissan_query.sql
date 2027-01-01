-- The car ranking had no Nissan ads: the four searches were Toyota, Honda, Isuzu and MG, and MG put
-- nothing in the ranking. Swap MG for Nissan (same number of Brave calls). MG stays an allowed brand.
-- Previous query: 'Toyota Motor Thailand โฆษณา; Honda Thailand โฆษณา; Isuzu โฆษณา; MG Thailand โฆษณา'
update public.categories
set query = 'Toyota Motor Thailand โฆษณา; Honda Thailand โฆษณา; Isuzu โฆษณา; Nissan Thailand โฆษณา'
where id = 'car';
