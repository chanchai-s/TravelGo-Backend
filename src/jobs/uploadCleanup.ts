import fs from "node:fs";
import path from "node:path";
import prisma from "../lib/prismaClient";
import { UPLOAD_DIR } from "../lib/upload";

const HOUR = 60 * 60 * 1000;

/**
 * เก็บ URL ของไฟล์ local ที่ยังถูกอ้างอิงในฐานข้อมูล
 * เดิมตรวจแค่ StayPhoto → ไฟล์ของรถ/คนขับ/เอกสาร/โพสต์ ถูกลบทั้งที่ยังใช้อยู่
 */
async function collectUsedUrls(): Promise<Set<string>> {
  const [
    stayPhotos,
    stays,
    verificationDocs,
    vehiclePhotos,
    vehicles,
    partnerDocs,
    vehicleDocs,
    driverDocs,
    driverVehicles,
    users,
    media,
    posts,
    parcels,
    rideMessages,
  ] = await Promise.all([
    prisma.stayPhoto.findMany({ select: { url: true } }),
    prisma.stay.findMany({ where: { imageUrl: { not: null } }, select: { imageUrl: true } }),
    prisma.verificationDocument.findMany({ select: { url: true } }),
    prisma.vehiclePhoto.findMany({ select: { url: true } }),
    prisma.vehicle.findMany({ where: { imageUrl: { not: null } }, select: { imageUrl: true } }),
    prisma.vehiclePartnerDocument.findMany({ select: { url: true } }),
    prisma.vehicleDocument.findMany({ select: { url: true } }),
    prisma.driverDocument.findMany({ select: { url: true } }),
    prisma.driverVehicle.findMany({ where: { photoUrl: { not: null } }, select: { photoUrl: true } }),
    prisma.user.findMany({ where: { avatarUrl: { not: null } }, select: { avatarUrl: true } }),
    prisma.media.findMany({ select: { url: true } }),
    prisma.userPost.findMany({ where: { mediaUrl: { not: null } }, select: { mediaUrl: true } }),
    prisma.parcelDetail.findMany({ select: { proofPhotoUrl: true, signatureUrl: true } }),
    prisma.rideMessage.findMany({ where: { attachmentUrl: { not: null } }, select: { attachmentUrl: true } }),
  ]);

  const urls = new Set<string>();
  const add = (value?: string | null) => {
    if (typeof value === "string" && value.includes("/uploads/")) {
      urls.add(value);
    }
  };

  stayPhotos.forEach((row) => add(row.url));
  stays.forEach((row) => add(row.imageUrl));
  verificationDocs.forEach((row) => add(row.url));
  vehiclePhotos.forEach((row) => add(row.url));
  vehicles.forEach((row) => add(row.imageUrl));
  partnerDocs.forEach((row) => add(row.url));
  vehicleDocs.forEach((row) => add(row.url));
  driverDocs.forEach((row) => add(row.url));
  driverVehicles.forEach((row) => add(row.photoUrl));
  users.forEach((row) => add(row.avatarUrl));
  media.forEach((row) => add(row.url));
  posts.forEach((row) => add(row.mediaUrl));
  parcels.forEach((row) => {
    add(row.proofPhotoUrl);
    add(row.signatureUrl);
  });
  rideMessages.forEach((row) => add(row.attachmentUrl));

  return urls;
}

// ไฟล์ที่อัปโหลดแล้วยังไม่ถูกใช้ที่ไหนในระบบ และเก่ากว่า TTL ชั่วโมง = ขยะ
export async function cleanupOrphanUploads(): Promise<number> {
  const ttlHours = Number(process.env.UPLOAD_TTL_HOURS);
  const ttl = (Number.isFinite(ttlHours) && ttlHours > 0 ? ttlHours : 24) * HOUR;
  const deadline = new Date(Date.now() - ttl);

  const used = await collectUsedUrls();

  const files = fs.existsSync(UPLOAD_DIR) ? fs.readdirSync(UPLOAD_DIR) : [];
  let removed = 0;

  for (const name of files) {
    const full = path.join(UPLOAD_DIR, name);
    const stat = fs.statSync(full);
    if (!stat.isFile() || stat.mtime.getTime() > deadline.getTime()) {
      continue;
    }
    if (used.has(`/uploads/${name}`)) {
      continue;
    }
    fs.unlinkSync(full);
    removed += 1;
  }

  return removed;
}

/** ล้างไฟล์กำพร้าทุกชั่วโมง (เรียกจาก server) */
export function startUploadCleanup() {
  setInterval(() => {
    cleanupOrphanUploads().catch((error) => {
      console.error("[uploadCleanup] ล้างไฟล์กำพร้าไม่สำเร็จ:", error.message);
    });
  }, HOUR);

  console.log(`[uploadCleanup] ล้างไฟล์ที่ไม่ได้ใช้เกิน ${process.env.UPLOAD_TTL_HOURS ?? 24} ชั่วโมง`);
}
