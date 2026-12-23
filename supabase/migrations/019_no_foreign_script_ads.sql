-- A Japanese Honda ad was #1 in cars. The four Brave-sourced categories now drop ads whose title or
-- channel contains Japanese, Chinese or Korean characters (the YouTube ones already require Thai).
update public.categories
set match = '^(?!.*[ぁ-ヿ㐀-鿿가-힯])(?=.*(' || match || '))'
where source = 'brave' and match not like '^(?!%';
