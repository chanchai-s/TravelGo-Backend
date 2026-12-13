import multer from "multer";

/**
 * อัปโหลดสื่อ UGC — เก็บไฟล์ชั่วคราวใน uploads/ แล้วส่งต่อไป Cloudinary
 * ตรวจชนิดไฟล์แบบ whitelist และจำกัดขนาด 100 MB (ตรวจซ้ำใน controller)
 */
const ALLOWED = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/avif",
  "image/gif",
  "video/mp4",
  "video/quicktime",
  "video/webm",
]);

export const upload = multer({
  dest: "uploads/",
  limits: { fileSize: 100 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED.has(file.mimetype)) {
      cb(null, true);
      return;
    }
    cb(new Error("รองรับเฉพาะรูป jpg/png/webp/avif/gif และวิดีโอ mp4/mov/webm"));
  },
});
