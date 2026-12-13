# Google Maps + UGC / Media — สถานะและวิธีตั้งค่า

อัปเดต: 2026-12-13

## 1. UGC ระดับ B (ใช้งานแล้ว)

ทุกคนที่ล็อกอินสามารถอัปโหลดรูป/วิดีโอและสร้างโพสต์ได้ และแนบที่พักได้

### เส้นทางที่ใช้

| Method | Path | สิทธิ์ | หมายเหตุ |
|---|---|---|---|
| GET | `/posts?cursor=&limit=&stayId=` | ทุกคน | เฉพาะโพสต์ `PUBLISHED` + `likedByMe` |
| POST | `/posts` | ล็อกอิน | รับ `{ mediaId, caption?, stayId? }` |
| PATCH | `/posts/:id` | เจ้าของ/แอดมิน | แก้แคปชัน |
| DELETE | `/posts/:id` | เจ้าของ/แอดมิน | ลบโพสต์ + ไฟล์ |
| POST | `/posts/:id/like` | ล็อกอิน | toggle |
| GET | `/posts/:id/comments` | ทุกคน | เฉพาะที่ไม่ถูกซ่อน |
| POST | `/posts/:id/comments` | ล็อกอิน | ≤ 1000 ตัวอักษร |
| DELETE | `/posts/:id/comments/:commentId` | เจ้าของ/แอดมิน | |
| POST | `/posts/:id/report` | ล็อกอิน | reason: SPAM/ABUSE/SEXUAL/VIOLENCE/FALSE_INFO/OTHER |
| POST | `/media/upload` | ล็อกอิน | multipart `file` (rate limit 30/ชม.) |
| GET | `/media/feed` | ทุกคน | alias ของฟีดโพสต์ (เก็บไว้ให้โค้ดเดิม) |
| GET | `/media/:id` | ทุกคน | ดูโพสต์เดี่ยว |

### ข้อจำกัดไฟล์

- รูป: jpg / png / webp / avif / gif ≤ **10 MB**
- วิดีโอ: mp4 / mov / webm ≤ **100 MB**
- ตัด EXIF/GPS ของรูปก่อนเผยแพร่ (Cloudinary `strip_metadata`)
- ย่อรูปสูงสุด 2000px + `quality auto`

### ที่เก็บไฟล์

- **Production:** ต้องตั้ง `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` ให้ครบ
  - ถ้าไม่ครบ จะตอบ 503 "ระบบอัปโหลดยังไม่พร้อมใช้งาน"
- **Development:** ถ้า key ยังเป็น placeholder ระบบจะเก็บไฟล์ลง `back/uploads/`
  - ใช้ทดสอบได้ทันที แต่ไฟล์จะหายเมื่อ deploy แบบ ephemeral

### Moderation (หลังบ้าน)

- `GET /admin/reports?status=OPEN`
- `POST /admin/reports/:id/resolve` → `{ status: "RESOLVED" | "DISMISSED", hide?: boolean }`
- `GET /admin/posts?status=`
- `POST /admin/posts/:id/status` → `PUBLISHED | HIDDEN | PENDING`
- `POST /admin/comments/:id/status` → `PUBLISHED | HIDDEN`
- หน้า UI: `/admin/community` (ลิงก์จาก `/admin`)

### สิ่งที่แก้เพิ่มเพื่อความปลอดภัย

- `/upload/image` เปลี่ยนจาก `optionalAuth` → **ต้องล็อกอิน**
- `/upload/doc` (KYC) ย้ายไป `back/private_uploads/` และดาวน์โหลดได้เฉพาะแอดมินที่ `GET /upload/doc/:name`
- `uploadCleanup` ตรวจ URL ที่ใช้จริงจากทุกตาราง (stay/vehicle/driver/media/post/parcel) ไม่ลบไฟล์ที่ยังใช้งาน
- `next.config.ts` มี rewrite `/uploads/*` → backend เพื่อให้รูปที่เก็บ local แสดงได้

---

## 2. Google Maps

### สถานะปัจจุบัน

- `RideMap` ยังเป็นแผนที่ SVG (ไม่มี API key) แต่มีปุ่ม **"เปิดใน Google Maps"** แล้ว
- หน้าโรงแรม `/showcase/[id]` มีบล็อก "ที่ตั้ง" + ปุ่มเปิดแผนที่/นำทาง
- ยังไม่มีแผนที่ฝังในหน้า (interactive map) เพราะยังไม่มี key

### ขั้นตอนขอ key

1. `console.cloud.google.com` → สร้าง project `wandergo-maps`
2. เปิด Billing + ตั้ง budget alert (100/300/500 บาท)
3. เปิด API:
   - Maps JavaScript API
   - Places API (New)
   - Geocoding API
   - Directions API
4. สร้าง key 2 ใบ
   - **Browser key** → จำกัด HTTP referrer (`https://โดเมนจริง/*`, `http://localhost:3000/*`) + จำกัด API เป็น Maps JS/Places
   - **Server key** → จำกัด IP เซิร์ฟเวอร์ + จำกัด API เป็น Directions/Geocoding
5. ใส่ค่า
   ```
   # front/.env
   NEXT_PUBLIC_GOOGLE_MAPS_API_KEY=...
   # back/.env
   GOOGLE_MAPS_SERVER_KEY=...
   ```

### งานที่จะทำเมื่อได้ key

1. เปลี่ยน `RideMap` เป็น `@vis.gl/react-google-maps` + polyline จาก Directions
2. ให้ server คิดระยะทาง/ค่าโดยสารจาก Directions (แทน haversine) + fallback
3. เปลี่ยน `LocationPicker` เป็น Places Autocomplete (New)
4. ฝังแผนที่ในหน้าโรงแรม + หน้าค้นหา
5. แผนที่สดใน `/admin/rides/sos`
6. เพิ่ม CSP สำหรับ `maps.googleapis.com` / `maps.gstatic.com`

> ระหว่างรอ key ทุกอย่างยังใช้งานได้ด้วย SVG + deep link (ไม่ต้องมี key)

---

## 3. งานที่ยังค้าง

- Cloudinary key จริง (productions) — ตอนนี้ dev ใช้ local fallback
- Google Maps key + billing
- หน้า legal: คำแนะนำเนื้อหา/แจ้งลบ (UGC policy) + PDPA
- ลบข้อมูลทดสอบด้วย `npm run cleanup:test` (dry-run ก่อน)
- Prisma migration baseline (ตอนนี้ใช้ `prisma/ugc_migration.sql` + `db push` บนเครื่อง dev)
