# แอดชาร์ต AdChart TH — ชาร์ตโฆษณาไทยตามยอดวิว

(ชื่อเดิม AdRank — เปลี่ยนเพราะชนกับคำว่า "Ad Rank" ของ Google Ads)

🌐 **เว็บจริง:** https://tumasorn.github.io/adchart/ — push ไฟล์ใน `web/` ขึ้น `main` แล้ว GitHub Actions จะ deploy ให้อัตโนมัติ

- หน้าแรก: **3 โฆษณายอดวิวสูงสุดของทั้งเว็บ** เป็นการ์ด (รูป + ยอดวิวด้านล่าง) → กดการ์ดเปิดลิงก์โฆษณาทันที
- เลือกหมวดหมู่ → ดูฟรีสูงสุด 20 อันดับ (แสดง 10 อันดับแรก แล้วกดดูเพิ่ม) การบริจาคผ่าน **Ko-fi** หรือ **Stripe** เป็นแบบสมัครใจ
- ระบบหาโฆษณาด้วย YouTube Data API (4 หมวดยังค้นด้วย Brave Search) **ทุกวันตี 3 (เวลาไทย)** อ่านยอดวิวจาก YouTube แล้วเขียนทับของเก่า เก็บสูงสุด 20 อันดับล่าสุดต่อหมวด
- รองรับมือถือและคอมพิวเตอร์

## ฐานข้อมูลที่แนะนำ: Supabase (PostgreSQL)

| เหตุผล | รายละเอียด |
|---|---|
| ฟรีพอสำหรับเว็บนี้ | ข้อมูลมีแค่ ~60 แถว (6 หมวด × 10) + รายการบริจาค ใช้ฟรีได้สบาย |
| มีตั้งเวลาในตัว | `pg_cron` สั่งเก็บข้อมูลทุกวันได้เลย ไม่ต้องมีเซิร์ฟเวอร์แยก |
| มี Edge Functions | ใช้รับ webhook จาก Ko-fi / Stripe และเป็น API ให้หน้าเว็บ |
| ลบข้อมูลเก่าแบบปลอดภัย | ฟังก์ชัน `replace_category_ads` ลบ+ใส่ใหม่ในครั้งเดียว ถ้าดึงข้อมูลพลาด ข้อมูลเมื่อวานยังอยู่ |
| คุณใช้อยู่แล้ว | ใช้บัญชีเดียวกับโปรเจกต์อื่นได้ |

ทางเลือกอื่น: **Cloudflare D1 + Workers Cron** (ฟรีเหมือนกัน เร็วมาก แต่ต้องเขียนเองมากกว่า) — ไม่แนะนำ Firebase เพราะตั้งเวลาต้องใช้แพ็กเกจเสียเงิน

## โครงสร้าง

```
web/                      หน้าเว็บ (HTML/CSS/JS ล้วน — วางบน GitHub Pages ได้เลย)
  config.js               ← แก้ไฟล์นี้: API_URL, KOFI_URL, STRIPE_LINK
supabase/
  migrations/001_init.sql ตาราง categories, ads, donations + ฟังก์ชันลบ/ใส่ข้อมูล
  migrations/002_cron.sql ตั้งเวลาเก็บข้อมูลทุกวัน
  functions/scrape-ads    ค้นผ่าน Brave Search → เก็บไม่เกิน 20 อันดับที่ยอดวิวสูงสุด, เขียนทับของเก่า
  functions/rankings      API ให้หน้าเว็บ (ทุกอันดับ)
  functions/kofi-webhook  รับแจ้งบริจาคจาก Ko-fi
  functions/stripe-webhook รับแจ้งชำระเงินจาก Stripe
```

## ทดลองดูก่อน (โหมดตัวอย่าง)

`API_URL` ว่างไว้ = ใช้ข้อมูลจำลอง เปิดเซิร์ฟเวอร์:

```powershell
python -m http.server 5173 --directory web
```

เปิด http://localhost:5173

## สถานะปัจจุบัน (18 พ.ย. 2026)

ติดตั้งบน Supabase โปรเจกต์ **adrank** (ชื่อโปรเจกต์ใน Supabase ยังเป็นชื่อเดิม, ref `aekxigtnorhphvzqgyqv`, สิงคโปร์) แล้ว:
ตาราง + RLS, ฟังก์ชันทั้ง 4 ตัว, ตั้งเวลาดึงข้อมูลตี 3 ทุกวัน (รหัส cron สร้างสุ่มอยู่ในตาราง `app_secrets` ไม่ต้องตั้งเอง)
และ `web/config.js` ชี้ไป API จริงแล้ว

**ที่เหลือต้องทำเอง** — Supabase Dashboard → Edge Functions → Secrets ใส่ (`BRAVE_API_KEY` ใส่แล้ว ✓):
`KOFI_VERIFICATION_TOKEN`, `STRIPE_WEBHOOK_SECRET` (ไม่ต้องใช้ Stripe secret key `sk_...`)
แล้วทำข้อ 5–7 ด้านล่าง (Ko-fi, Stripe, ใส่ลิงก์ใน config.js)

ดึงข้อมูลรอบแรกทันทีโดยไม่ต้องรอตี 3 — รันใน SQL Editor:
```sql
select net.http_post(
  url := 'https://aekxigtnorhphvzqgyqv.supabase.co/functions/v1/scrape-ads',
  headers := jsonb_build_object('Content-Type','application/json',
    'x-cron-secret',(select value from public.app_secrets where name='cron')),
  body := '{}'::jsonb, timeout_milliseconds := 120000);
```

> หมายเหตุ: การแทนที่ข้อมูลรายวันใช้วิธีเขียนทับอันดับ (upsert) แล้วลบอันดับที่เกิน — ตารางมีไม่เกิน 20 แถวต่อหมวดเสมอ ข้อมูลเก่าหายไปเหมือนกัน

## ติดตั้งจริง (ขั้นตอนเต็ม — ข้อ 2–4 ทำไปแล้ว)

1. **Brave Search API key** — https://api-dashboard.search.brave.com → สมัคร (ต้องใส่บัตร แต่ได้เครดิตฟรี $5/เดือน ≈ 1,000 ครั้ง)
   เว็บนี้ใช้ 1 ครั้ง/หมวด/วัน = ~180 ครั้ง/เดือน สำหรับ 6 หมวด → อยู่ในเครดิตฟรี
   ทำไมไม่ใช่ Google: Google ปิด Custom Search API ให้ผู้ใช้ใหม่แล้ว (ปิดถาวร 1 ม.ค. 2027) และการกวาดหน้าผลค้นหา Google ตรงๆ ผิดข้อตกลงและโดนบล็อก/CAPTCHA
2. **Supabase** — สร้างโปรเจกต์ → SQL Editor → รัน `001_init.sql`
3. **Deploy functions และตั้ง secret**
   ```powershell
   supabase link --project-ref <PROJECT_REF>
   ```
   ```powershell
   supabase secrets set BRAVE_API_KEY=... CRON_SECRET=<สุ่มยาวๆ> KOFI_VERIFICATION_TOKEN=... STRIPE_WEBHOOK_SECRET=whsec_...
   ```
   ```powershell
   supabase functions deploy rankings scrape-ads kofi-webhook stripe-webhook
   ```
4. **ตั้งเวลา** — แก้ `<PROJECT_REF>` และ `<CRON_SECRET>` ใน `002_cron.sql` แล้วรันใน SQL Editor
   ดึงข้อมูลรอบแรกทันที (ไม่ต้องรอพรุ่งนี้):
   ```powershell
   curl.exe -X POST https://<PROJECT_REF>.supabase.co/functions/v1/scrape-ads -H "x-cron-secret: <CRON_SECRET>"
   ```
5. **Ko-fi** — ใช้หน้า Ko-fi ร่วมกับเกม Wood Gate (`ko-fi.com/woodgatesupport`). Ko-fi ตั้ง webhook ได้ที่เดียว
   จึง **ไม่ต้องเปลี่ยน** webhook ใน Ko-fi: ฟังก์ชัน `kofi-webhook` ของเกม (โปรเจกต์ hnkqzebtrozfhsjbsqie)
   ตรวจ token แล้วส่งต่อมาที่ AdChart ให้อัตโนมัติ (ถ้า AdChart ล่ม เกมยังเติมหัวใจได้ปกติ)
   แค่ใส่ secret `KOFI_VERIFICATION_TOKEN` ใน AdChart ด้วย **ค่าเดียวกับของเกม**
   หมายเหตุ: การบริจาคให้เกมจะถูกบันทึกใน AdChart ด้วย (หน้า Ko-fi เดียวกัน แยกไม่ได้)
   (ถ้าในอนาคตแยกบัญชี Ko-fi: ตั้ง Webhook URL ใหม่เป็น:
   `https://<PROJECT_REF>.supabase.co/functions/v1/kofi-webhook` แล้วคัดลอก *Verification Token* ไปใส่ secret)
6. **Stripe** — สร้าง *Payment Link* (เลือก "ลูกค้ากำหนดจำนวนเงินเอง") →
   Developers → Webhooks → เพิ่ม endpoint `.../functions/v1/stripe-webhook` เลือกอีเวนต์ `checkout.session.completed`
   แล้วคัดลอก Signing secret (`whsec_...`) ไปใส่ secret — ทดสอบด้วยโหมด Test ก่อน
7. **หน้าเว็บ** — แก้ `web/config.js` ใส่ `API_URL`, `KOFI_URL`, `STRIPE_LINK` แล้วอัปโหลดโฟลเดอร์ `web/` ขึ้น GitHub Pages

## กฎของ YouTube API (แก้ 2026-12-23, migration 016)

[Developer Policies](https://developers.google.com/youtube/terms/developer-policies) — **อย่าเพิ่มฟีเจอร์ที่ขัดกับข้อเหล่านี้:**
- ห้ามตั้งเงื่อนไขก่อนให้ดูวิดีโอ → ทุกอันดับดูฟรี บริจาคแล้วไม่ได้อะไรเพิ่ม
- ห้ามคำนวณตัวเลขใหม่จากข้อมูล API → ไม่มี "ยอดวิวเพิ่มต่อวัน"
- ห้ามแทนยอดจาก API ด้วยตัวเลขอื่น → คลิป YouTube แสดงยอดจาก API เท่านั้น ไม่ใช้ยอด Brave
- ห้ามเก็บเกิน 30 วันโดยไม่อัปเดต → `scrape-ads` ลบแถวที่เก่ากว่า 28 วัน และ `view_snapshots` (เลิกเขียนแล้ว) ที่เก่ากว่า 14 วัน
- ต้องมีลิงก์ข้อกำหนด YouTube และนโยบายความเป็นส่วนตัว → ท้ายเว็บ และ `web/privacy.html`

## หมวด 🔥 มาแรง

โฆษณาจากช่องทางการที่ **เผยแพร่ใน 90 วันล่าสุด** (`max_age_days`) เรียงตามยอดวิวจริง (migration 016–017)
เดิมเรียงตามยอดวิวที่เพิ่มต่อวัน แต่ขัดกฎ YouTube API — `brands` ของหมวดนี้คือช่องทางการที่หมวดอื่นไม่มี

## หมวด ▶️ โฆษณาบน YouTube

หมวดนี้ **ค้นหาและนับยอดวิวจาก YouTube Data API ล้วน** ไม่ใช้ Brave (`categories.source = 'youtube'`, migration 010)
- ค้นด้วย `search.list` เรียงตามยอดวิว ภูมิภาคไทย (`categories.query` สูงสุด 4 คำค้น คั่นด้วย `;`) แล้วอ่านยอดด้วย `videos.list`
- โควตา: 100 หน่วยต่อคำค้น × 4 = ~400 หน่วย/วัน จาก 10,000
- กรองเหมือนหมวดอื่น: ช่องทางการของแบรนด์ (`brands` ทุกหมวดรวมกัน), ตัดคลิปที่ไม่ใช่โฆษณา, ต้องเป็นโฆษณาไทย (`match` = มีอักษรไทย / thai / th)
- เป็นมุมมองอีกแบบของโฆษณาทั้งหมด จึง **ซ้ำกับหมวดอื่นได้** และไม่ทำให้หมวดโฆษณาซึ้งเสียคลิปไป
- ทดสอบคำค้น: `POST scrape-ads {"only":"youtube","dry":true,"query":"…"}`

## หมวดที่ค้นจาก YouTube (เพิ่ม 2026-11-21)

🛒 ช้อปปิ้งและค้าปลีก · 🛵 แอปและเดลิเวอรี่ · ✈️ ท่องเที่ยวและสายการบิน · 🏠 บ้านและอสังหา · 💊 สุขภาพ
(migration 011–012) และตั้งแต่ 2026-12-23: 🎮 เกม · 💄 ความงาม · 🥹 โฆษณาซึ้ง (migration 015)
ใช้ `source = 'youtube'` เหมือนหมวด ▶️ เพื่อไม่กินเครดิต Brave (ตอนนี้ใช้ ~450 จาก ~1,000/เดือน: อาหาร มือถือ รถ การเงิน)
- คำค้นเป็นชื่อแบรนด์ 4 คำต่อหมวด (~400 หน่วย/วัน/หมวด → รวมหมวดมาแรง ~3,700 จาก 10,000)
- `min_views` = ตัดคลิปที่ยอดวิวต่ำกว่านี้, `max_per_channel` = จำนวนสูงสุดต่อช่อง (เกินได้เฉพาะเมื่อยังไม่ครบ 10)
  ใช้กับหมวดที่ค้นจาก YouTube เท่านั้น ถ้าแก้ `max_per_channel` ให้แก้ `MAX_PER_BRAND` ใน `web/app.js` ด้วย
- `match` = เป็นโฆษณาไทย **และ** มีชื่อแบรนด์ของหมวดนั้นในชื่อคลิปหรือชื่อช่อง และไม่มีชื่อประเทศอื่น (เช่น Lazada Việt Nam)
- ไม่ซ้ำกับหมวดโฆษณาซึ้ง: หมวดซึ้งเลือกก่อน แล้วหมวดแบรนด์ข้ามคลิปนั้น (เฉพาะหมวด ▶️ และ 🔥 ที่ซ้ำได้)

## เพิ่ม/แก้หมวดหมู่

```sql
insert into categories (id, name_th, name_en, emoji, query, match, sort_order)
values ('game', 'เกม', 'Games', '🎮',
        'โฆษณา เกม; โฆษณา เกมมือถือ; TVC เกม',      -- ค้นได้สูงสุด 3 คำค้น คั่นด้วย ;
        'เกม|game|rov|free fire|pubg|genshin',       -- ชื่อ/ช่องต้องมีคำใดคำหนึ่ง (null = ไม่กรอง)
        7);
```
- `query` — คำค้นสั้นๆ หลายคำค้นได้ผลดีกว่าคำค้นยาวคำเดียว (ตอนนี้ 15 คำค้น/วัน ≈ 450 ครั้ง/เดือน อยู่ในเครดิตฟรีของ Brave ≈ 1,000)
- `match` — กันโฆษณาหมวดอื่นหลุดเข้ามา (search engine ชอบเติมผลที่ไม่ตรงหมวด)
- ถ้าผลยังมีคลิปที่ไม่ใช่โฆษณา (สอนวิธี, รีแอคชัน) เพิ่มคำใน `NOT_AD` ใน scrape-ads
- **เฉพาะคลิป official:** เก็บเฉพาะคลิปที่ *ชื่อช่อง* มีชื่อแบรนด์อยู่ในคอลัมน์ `brands` (ทุกหมวดรวมเป็นรายการเดียว)
  และไม่ใช่ช่องแฟน/รีอัปโหลด/ข่าว (buzz, club, fan, tvc, รวม, news ฯลฯ — `NOT_OFFICIAL` ใน scrape-ads)
  ถ้าแบรนด์ไหนมีช่องทางการแต่ไม่ขึ้น → เพิ่มชื่อแบรนด์ (ตามที่เขียนในชื่อช่อง) ลงใน `brands` ของหมวดนั้น
  คำค้นที่ใส่ชื่อแบรนด์ เช่น `Toyota Motor Thailand โฆษณา` เจอช่องทางการได้ดีกว่าคำค้นทั่วไป (สูงสุด 4 คำค้น/หมวด)

รอบเก็บข้อมูลถัดไปจะดึงหมวดใหม่ให้อัตโนมัติ — แก้ใน Supabase Table Editor ได้เลยไม่ต้อง deploy ใหม่

## ข้อควรรู้

- ตาราง `ads`/`donations` เปิด RLS ไม่มี policy สาธารณะ — anon key อ่านตรงไม่ได้
- ข้อมูลมาจาก Brave Search API (search engine อิสระ ถูกกฎ) — ผลค้นหาอาจมีคลิปที่ไม่ใช่โฆษณาปนบ้าง ปรับคำค้นใน `categories.query` ได้
- จะเปลี่ยน search engine (เช่น Serper ที่ให้ผล Google) แก้แค่ฟังก์ชัน `topTen` ใน scrape-ads — แต่ต้องได้ยอดวิวมาด้วย ซึ่ง Brave ให้มาในผลค้นหาเลย
