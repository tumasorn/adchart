-- Thin categories (2026-12-23): Brave had shrunk game to 1 ad and emotion to 4, and beauty ranked
-- clips with ~2,500 views. They are now found through YouTube, with a view minimum and a brand cap.

-- "coke" also matched the gaming channel BIGCOKE, which is not a brand channel
update public.categories set brands = replace(brands, '|coke|', '|\bcoke\b|') where id = 'food';

-- game: no league broadcasts, match clips or patch notes
update public.categories set source = 'youtube', min_views = 100000, max_per_channel = 3,
  query = 'Garena Free Fire โฆษณา; Garena RoV Thailand; PUBG MOBILE Thailand',
  match = '^(?!.*(việt|vietnam|indonesia|malaysia|philippines|singapore|pakistan|\bindia|pro ?league|\bweek ?\d|\bday ?\d|รอบ|แข่ง|ชิงแชมป์|น็อค|ไฮไลท์|\blive\b|แพทช์|patch))(?=.*([ก-๙]|thai|\bth\b))(?=.*(' || match || '))'
where id = 'game' and source = 'brave';

update public.categories set source = 'youtube', min_views = 100000, max_per_channel = 2,
  query = 'วาสลีน นีเวีย โฆษณา; แชมพู โฆษณา; ครีม ผิว โฆษณา; มิสทิน เครื่องสำอาง โฆษณา',
  brands = brands || '|dove ?thailand|clear ?thailand|eucerin|\bsk-?ii\b|jula''?s ?herb|de ?leaf ?thanaka|johnson''?s ?baby',
  match = '^(?!.*(việt|vietnam|indonesia|malaysia|philippines|singapore|pakistan|\bindia))(?=.*([ก-๙]|thai|\bth\b))(?=.*(' || match || '))'
where id = 'beauty' and source = 'brave';

update public.categories set source = 'youtube', min_views = 100000, max_per_channel = 3,
  query = 'โฆษณาซึ้ง; หนังโฆษณา ไทยประกันชีวิต; หนังโฆษณา แม่ ลูก ครอบครัว; หนังสั้น โฆษณา ความรัก',
  match = '^(?!.*(việt|vietnam|indonesia|malaysia|philippines|singapore|pakistan|\bindia))(?=.*([ก-๙]|thai|\bth\b))(?=.*(' || match || '))'
where id = 'emotion' and source = 'brave';

-- shopping and apps were two brands each
update public.categories set min_views = 100000, max_per_channel = 3,
  query = 'Shopee Thailand โฆษณา; Lazada Thailand โฆษณา; Lotus''s โฆษณา; แม็คโคร โฆษณา'
where id = 'shopping';
update public.categories set min_views = 100000, max_per_channel = 3,
  query = 'Grab Thailand โฆษณา; LINE MAN โฆษณา; LINE Thailand โฆษณา'
where id = 'apps';
