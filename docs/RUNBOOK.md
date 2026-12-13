# RUNBOOK — WanderGo Production

คู่มือปฏิบัติงานจริงสำหรับ deploy, monitoring, backup และแก้เหตุขัดข้อง
อัปเดตล่าสุด: 13 ธันวาคม 2026

---

## 1) ภาพรวมระบบ

| ส่วน | เทคโนโลยี | ที่อยู่ production |
|---|---|---|
| Frontend | Next.js 16 (App Router) | `https://wandergo.com` (ตัวอย่าง) |
| Backend | Express 5 + Prisma 7 (MariaDB adapter) | `https://api.wandergo.com` |
| Database | MySQL 8 / MariaDB | managed MySQL |
| ไฟล์อัปโหลด | local disk (`back/uploads`) หรือ Cloudinary | ตามที่ตั้งค่า |
| ชำระเงิน | Stripe Checkout + Webhook | Dashboard > Developers > Webhooks |
| อีเมล | SMTP (Resend/SES/Google Workspace) | โดเมนที่ยืนยัน SPF/DKIM |
| OAuth | Google / Facebook / LINE | Console ของแต่ละเจ้า |

**Health endpoints**
- `GET /health` — process ยังมีชีวิต (ใช้กับ uptime monitor)
- `GET /health/ready` — ต่อฐานข้อมูลได้ (ใช้กับ readiness)

---

## 2) Environment variables

### Backend (`back/.env`)

| Key | จำเป็น | หมายเหตุ |
|---|---|---|
| `NODE_ENV` | ✅ | `production` |
| `PORT` | ✅ | ผู้ให้บริการมักกำหนดให้อัตโนมัติ |
| `FRONT_URL` | ✅ | โดเมน front ไม่มี `/` ท้าย |
| `CORS_ORIGINS` | ✅ | โดเมน front คั่นด้วย comma |
| `DATABASE_HOST/PORT/USER/PASSWORD/NAME` | ✅ | ข้อมูล managed MySQL |
| `JWT_SECRET` | ✅ | สุ่มยาว ≥ 32 ตัวอักษร ห้ามใช้ค่าเดิม |
| `GOOGLE_CLIENT_ID` / `GOOGLE_SECRET_ID` | ✅ | ตาม console |
| `FACEBOOK_APP_ID` / `FACEBOOK_APP_SECRET` / `FACEBOOK_REDIRECT_URI` | ตามใช้งาน | |
| `LINE_CHANNEL_ID` / `LINE_CHANNEL_SECRET` | ตามใช้งาน | ต้องขอ scope email |
| `STRIPE_SECRET_KEY` | ✅ | ใช้ `sk_live_...` ตอนเปิดจริง |
| `STRIPE_WEBHOOK_SECRET` | ✅ | `whsec_...` ของ endpoint production |
| `CLOUDINARY_*` | ถ้าใช้ Cloudinary | |
| `RAPIDAPI_KEY` / `RAPIDAPI_HOST` | ถ้าเปิด flight | หน้าปัจจุบันซ่อนอยู่ |
| `COMMISSION_RATE` | ✅ | เปอร์เซ็นต์ เช่น `15` |
| `SMTP_HOST/PORT/USER/PASS/FROM` | ✅ | `SMTP_FROM` ต้องเป็นโดเมนที่ยืนยันแล้ว |
| `SMTP_TEST_TO` | ไม่บังคับ | ใช้กับ `npm run mail:test` |

### Frontend (`front/.env`)

| Key | จำเป็น | หมายเหตุ |
|---|---|---|
| `NEXT_PUBLIC_API_BASE_URL` | ✅ | `https://api.wandergo.com` |
| `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` | ✅ | `pk_live_...` |
| `NEXT_PUBLIC_SITE_URL` | ✅ | ใช้ทำ metadata/sitemap |
| `NEXT_PUBLIC_GOOGLE_CLIENT_ID` | ✅ | |
| `NEXT_PUBLIC_FACEBOOK_APP_ID` | ตามใช้งาน | |
| `NEXT_PUBLIC_LINE_CHANNEL_ID` / `NEXT_PUBLIC_LINE_SCOPE` | ตามใช้งาน | |
| `NEXT_PUBLIC_APPLE_SERVICE_ID` | เลื่อน | ยังไม่เปิด Apple login |

> ห้าม commit `.env` จริง — repo ใช้ `.gitignore` กันไว้แล้ว

---

## 3) Pre-deploy checklist

1. `cd back && npx tsc --noEmit` → 0 error
2. `cd back && npm run build` → 0 error
3. `cd back && node dist/src/server.js` (ทดสอบ local) → `/health` และ `/health/ready` = 200
4. `cd front && npx tsc --noEmit` และ `npm run build` → 0 error
5. `npm run db:stats` → ข้อมูลพร้อม (ไม่มีข้อมูลทดสอบหลงเหลือ)
6. `npm run smoke -- --front=... --api=...` → ผ่านครบ
7. Backup ฐานข้อมูลก่อน deploy ทุกครั้ง: `scripts\backup-db.ps1 -IncludeUploads`
8. ตรวจว่า `SMTP_*`, `STRIPE_*` เป็นค่าจริง ไม่ใช่ test

---

## 4) Deploy

### 4.1 ครั้งแรก (initial setup)

1. สร้าง managed MySQL (แยก user เฉพาะ app, เปิด SSL ถ้ามี)
2. ตั้ง env ฝั่ง back ให้ครบ แล้ว deploy
3. รัน schema ครั้งแรก (จากเครื่องที่มี network ถึง DB หรือ job ชั่วคราว):
   ```powershell
   cd back
   npx prisma db push
   npm run seed
   ```
4. ตั้ง env ฝั่ง front แล้ว deploy
5. ตั้ง Stripe webhook (ข้อ 5)
6. ตั้ง OAuth redirect URIs (ข้อ 6)
7. ตั้ง SMTP (ข้อ 7) แล้ว `npm run mail:test`
8. ตั้ง uptime monitor (ข้อ 8) และ backup (ข้อ 9)

### 4.2 Deploy ปกติ

- Front (Vercel): push เข้า branch production → build อัตโนมัติ
- Back (Railway/Render): push → build (`npm run build`) → start (`npm start`)
- หลัง deploy: เปิด `/health`, `/health/ready`, และรัน smoke
- ถ้า fail: rollback ทันที (ข้อ 10)

### 4.3 ค่า start ที่ถูกต้อง

```
Build command: npm install && npm run build
Start command: npm start        # = node dist/src/server.js
```

> หมายเหตุ: repo นี้ใช้ CommonJS output — **ห้ามใส่ `"type": "module"`** ใน `back/package.json`

---

## 5) Stripe webhook

- Endpoint: `https://api.wandergo.com/bookings/stripe/webhook`
- Events ที่ต้องเปิด:
  - `checkout.session.completed`
  - `checkout.session.async_payment_succeeded`
  - `checkout.session.async_payment_failed`
  - `refund.updated`
  - `charge.refunded`
- คัดลอก `whsec_...` ใส่ `STRIPE_WEBHOOK_SECRET`
- ทดสอบ: `stripe listen --forward-to localhost:4000/bookings/stripe/webhook` (dev) หรือส่ง test event จาก Dashboard
- ตรวจ log ว่า event ซ้ำถูกข้าม (idempotency เก็บใน `PlatformSetting`)

---

## 6) OAuth redirect URIs

| Provider | Authorized redirect URI |
|---|---|
| Google | `https://wandergo.com/th/auth/callback/google` (และ `/en/...`) |
| Facebook | `https://wandergo.com/auth/callback` (ตาม `FACEBOOK_REDIRECT_URI`) |
| LINE | `https://wandergo.com/th/auth/callback/line` (และ `/en/...`) |

- ต้องเพิ่มทั้ง `th` และ `en` ถ้าเปิดสองภาษา
- ตรวจ Client ID ฝั่ง front (`NEXT_PUBLIC_*`) ให้ตรงกับฝั่ง back

---

## 7) อีเมล (SMTP)

ตัวอย่าง Resend:
```
SMTP_HOST=smtp.resend.com
SMTP_PORT=465
SMTP_USER=resend
SMTP_PASS=<api-key>
SMTP_FROM=WanderGo <no-reply@wandergo.com>
```

ขั้นตอน:
1. เพิ่มโดเมนในผู้ให้บริการ แล้วตั้ง SPF + DKIM (และ DMARC ถ้ามี)
2. รอสถานะ verified
3. ตั้ง env แล้วรัน:
   ```powershell
   cd back
   npm run mail:test -- you@example.com
   ```
4. ตรวจ inbox + junk, ตรวจ header ว่า SPF/DKIM pass
5. อีเมลที่ระบบส่ง: รับจอง, ใบเสร็จ, แจ้ง host, ยกเลิก/คืนเงิน, อนุมัติ/ตีกลับประกาศ, รถเช่า 5 แบบ

> ถ้ายังไม่ตั้ง SMTP ระบบจะ log เนื้ออีเมลแทน (dry-run) — การจองยังทำงานปกติ

---

## 8) Monitoring

| Monitor | URL | ความถี่ | แจ้งเตือนเมื่อ |
|---|---|---|---|
| API alive | `/health` | 1 นาที | non-200 ติดกัน 2 ครั้ง |
| API ready | `/health/ready` | 5 นาที | non-200 |
| Frontend | `/th/homepage` | 5 นาที | non-200 หรือ keyword หาย |
| SSL | โดเมนทั้งสอง | รายวัน | หมดอายุ < 14 วัน |

- ใช้ UptimeRobot / Better Stack / Cloudflare Health Checks
- Alert ไปที่: `______________________` (อีเมล), `______________________` (LINE/Slack)
- แนะนำเพิ่ม Sentry: ตั้ง `SENTRY_DSN` ฝั่ง back/front เมื่อพร้อม

---

## 9) Backup & Restore

### สำรองรายวัน (แนะนำ)
```powershell
cd D:\Travel\back
powershell -ExecutionPolicy Bypass -File scripts\backup-db.ps1 -IncludeUploads -KeepDays 30
```
- ไฟล์: `D:\Travel\backups\wandergo-<db>-<timestamp>.sql` + `uploads-*.zip`
- ตั้ง Task Scheduler รายวัน 02:00
- **คัดลอกไฟล์สำรองออกนอกเครื่อง** (Google Drive/S3/อีกเซิร์ฟเวอร์) ทุกวัน
- เก็บอย่างน้อย 30 วัน, เก็บรายเดือน 6 เดือน

### กู้คืน
```powershell
# dry-run ก่อน
powershell -ExecutionPolicy Bypass -File scripts\restore-db.ps1 -BackupFile "D:\Travel\backups\wandergo-Travel-....sql"

# กู้คืนจริง (ระวัง: เขียนทับ)
powershell -ExecutionPolicy Bypass -File scripts\restore-db.ps1 -BackupFile "..." -Confirm
```

### ทดสอบ restore รายเดือน
```powershell
powershell -ExecutionPolicy Bypass -File scripts\restore-db.ps1 `
  -BackupFile "D:\Travel\backups\wandergo-....sql" `
  -TargetDatabase Travel_restore_test -CreateIfMissing -Confirm
# ตรวจจำนวนตาราง/ข้อมูล แล้ว DROP DATABASE Travel_restore_test
```
ผลทดสอบล่าสุด (13 ธ.ค. 2026): 68 ตาราง, users/stays/bookings/vouchers ตรงกับต้นฉบับ

---

## 10) Rollback

### Front (Vercel)
- Deployments → เลือก deployment ที่ผ่าน → **Promote to Production** (มีผลทันที)
- หรือ revert commit แล้ว push ใหม่

### Back (Railway/Render)
- เลือก deployment ก่อนหน้า → Redeploy
- ถ้า schema เปลี่ยน: กู้ DB จาก backup ก่อน แล้วค่อย rollback โค้ด

### Rollback ฐานข้อมูล
- หยุด write ชั่วคราว (ปิด maintenance หรือ stop back)
- restore จาก backup ล่าสุด
- เปิด back แล้วรัน smoke

---

## 11) Incident runbook

| อาการ | ตรวจสอบ | การแก้ไข |
|---|---|---|
| เว็บเปิดไม่ได้ | Vercel status, DNS, SSL | rollback front / ต่อ DNS / ต่อ SSL |
| หน้าเว็บโหลดแต่ข้อมูลไม่มา | `/health`, CORS, `NEXT_PUBLIC_API_BASE_URL` | แก้ env/โดเมน แล้ว redeploy |
| API 500 ทั้งระบบ | log back, `/health/ready` | ตรวจ DB connection / restart service |
| `/health/ready` = 503 | MySQL down / connection limit / credential | ตรวจ managed DB, ต่อ connection, rotate password |
| จ่ายเงินแล้วสถานะไม่เปลี่ยน | Stripe webhook deliveries, `STRIPE_WEBHOOK_SECRET` | replay event, ตรวจ signature, ตรวจ log |
| คืนเงินไม่สำเร็จ | Stripe refund status, PaymentIntent | ตรวจใน Stripe Dashboard แล้ว replay |
| อีเมลไม่ออก | `npm run mail:test`, SMTP quota, SPF/DKIM | เปลี่ยน key/quota, ตรวจ junk, retry |
| ข้อมูลหาย/พัง | backup ล่าสุด | restore ตามข้อ 9 |
| ถูก spam/ยิง API | rate limit, log IP | เพิ่ม rate limit / block IP / WAF |

### ขั้นตอนรับเหตุ
1. ยืนยันขอบเขต (ทั้งระบบ / บางหน้า / บางผู้ใช้)
2. ประกาศสถานะภายใน (LINE/Slack) ทุก 30 นาที
3. หา root cause จาก log + `/health`
4. แก้แบบเร็วที่สุด (rollback ได้ก่อน)
5. บันทึก timeline + สาเหตุ + มาตรการป้องกัน

---

## 12) งานประจำ

| รอบ | งาน |
|---|---|
| ทุกวัน | ตรวจ uptime alerts, ตรวจ backup ถูกสร้าง, ตรวจ Stripe webhook failures |
| ทุกสัปดาห์ | ตรวจ log error, ตรวจ disk uploads, ตรวจ email bounce |
| ทุกเดือน | ทดสอบ restore, ต่ออายุ SSL, ตรวจ dependency update (security) |
| ทุกไตรมาส | ตรวจสิทธิ์ admin/host, rotate secret, ทบทวน backup retention |

---

## 13) ผู้ติดต่อ (เติมก่อนเปิด)

| บทบาท | ชื่อ | ช่องทาง |
|---|---|---|
| เจ้าของระบบ | | |
| ผู้ดูแลเซิร์ฟเวอร์ | | |
| การเงิน/Stripe | | |
| ฝ่ายบริการลูกค้า | | |
| ทนาย/ที่ปรึกษากฎหมาย | | |
