-- Brand music videos are not ads (owner's decision, 2026-12-25). Every category's match pattern gets a
-- look-ahead that rejects them, so the next ads in line take their places at the next scrape.
update public.categories
set match = '^(?!.*(\bmv\b|music\s*video|มิวสิ[กค]\s*วิ?ดีโอ|เอ็มวี))' || substr(match, 2)
where match like '^(?!%' and match not like '%music\\s*video%';
