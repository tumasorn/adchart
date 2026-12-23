-- "มาแรง": searches that find new official ads, plus official channels no other category lists
update public.categories set
  query = 'โฆษณา; พรีเซนเตอร์ ใหม่; ใหม่! ผลิตภัณฑ์',
  brands = 'downy ?thailand|hisamitsu ?thailand|snack ?jack|ananda ?development'
where id = 'trending';
