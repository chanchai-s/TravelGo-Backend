import fs from "node:fs";
import path from "node:path";
import { Request, Response } from "express";
import multer from "multer";
import {
  PRIVATE_UPLOAD_DIR,
  ensurePrivateUploadDir,
  ensureUploadDir,
  safeFileName,
} from "../lib/upload";

const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/avif"];
const DOC_TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf"];
const MAX_IMAGE_SIZE = 10 * 1024 * 1024; // 10 MB
const MAX_DOC_SIZE = 5 * 1024 * 1024; // 5 MB

// kind = image (รูปที่พัก/UGC) | doc (เอกสารยืนยันตัวตน → เก็บนอก public dir)
const uploadOf = (kind: "image" | "doc") =>
  multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) =>
        cb(null, kind === "image" ? ensureUploadDir() : ensurePrivateUploadDir()),
      filename: (_req, file, cb) => cb(null, safeFileName(file.originalname)),
    }),
    limits: { fileSize: kind === "image" ? MAX_IMAGE_SIZE : MAX_DOC_SIZE, files: 1 },
    fileFilter: (_req, file, cb) => {
      const allowed = kind === "image" ? IMAGE_TYPES : DOC_TYPES;
      cb(null, allowed.includes(file.mimetype));
    },
  });

export const uploadImage = uploadOf("image").single("file");
export const uploadDoc = uploadOf("doc").single("file");

// อัปโหลด 1 ไฟล์ → คืน fileUrl
export function uploadFile(req: Request, res: Response) {
  const file = req.file;
  if (!file) {
    return res.status(400).json({ success: false, message: "ไม่พบไฟล์ที่อัปโหลด" });
  }
  const isDoc = req.path.includes("/doc");
  return res.status(200).json({
    success: true,
    data: {
      fileUrl: isDoc ? `/upload/doc/${file.filename}` : `/uploads/${file.filename}`,
      fileName: file.originalname,
    },
  });
}

// ดาวน์โหลดเอกสาร KYC (เฉพาะแอดมิน — ตรวจสิทธิ์ที่ route)
export function getPrivateDoc(req: Request, res: Response) {
  const name = path.basename(String(req.params.name ?? ""));
  if (name === "" || name.includes("..")) {
    return res.status(400).json({ success: false, message: "ชื่อไฟล์ไม่ถูกต้อง" });
  }
  const full = path.join(PRIVATE_UPLOAD_DIR, name);
  if (!fs.existsSync(full)) {
    return res.status(404).json({ success: false, message: "ไม่พบไฟล์" });
  }
  return res.sendFile(full);
}
