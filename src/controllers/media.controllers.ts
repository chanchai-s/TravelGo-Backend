import fs from "node:fs";
import path from "node:path";
import { Request, Response } from "express";
import prisma from "../lib/prismaClient";
import cloudinary, { isCloudinaryConfigured } from "../lib/cloudinary";
import { ensureUploadDir, safeFileName } from "../lib/upload";
import { serializePost } from "./posts.controllers";

const MAX_CAPTION = 500;

function userIdOf(req: Request): string | undefined {
  return (req as Request & { user?: { id?: string } }).user?.id;
}

/**
 * อัปโหลดรูป/วิดีโอขึ้น Cloudinary แล้วบันทึกเป็น Media asset
 * Body: form-data { file: File, caption?: string }
 * คืนค่า: { mediaId, url, type, width, height, duration }
 */
export const uploadMedia = async (req: Request, res: Response) => {
  const userId = userIdOf(req);
  const file = req.file as Express.Multer.File | undefined;

  try {
    if (!userId) {
      return res.status(401).json({ success: false, message: "กรุณาเข้าสู่ระบบก่อนอัปโหลด" });
    }
    if (!file) {
      return res.status(400).json({ success: false, message: "ไม่พบไฟล์ที่อัปโหลด" });
    }

    const isVideo = file.mimetype.startsWith("video/");
    const caption = typeof req.body?.caption === "string" ? req.body.caption.trim().slice(0, MAX_CAPTION) : "";

    const cloudReady = isCloudinaryConfigured();
    const isProd = process.env.NODE_ENV === "production";

    // ยังไม่ตั้งค่า Cloudinary: dev เก็บลงดิสก์เครื่องเพื่อให้ทดสอบได้ / prod ต้องตั้งค่าให้ครบ
    if (!cloudReady && isProd) {
      return res.status(503).json({
        success: false,
        message: "ระบบอัปโหลดยังไม่พร้อมใช้งาน (ยังไม่ได้ตั้งค่า Cloudinary) กรุณาแจ้งผู้ดูแลระบบ",
      });
    }

    if (!cloudReady) {
      const localName = safeFileName(file.originalname);
      const destination = path.join(ensureUploadDir(), localName);
      await fs.promises.rename(file.path, destination);
      const media = await prisma.media.create({
        data: {
          userId,
          url: `/uploads/${localName}`,
          type: isVideo ? "video" : "image",
          caption: caption === "" ? null : caption,
          bytes: file.size ?? null,
        },
        select: { id: true, url: true, type: true, width: true, height: true, duration: true },
      });
      return res.status(200).json({
        success: true,
        message: "อัปโหลดสำเร็จ (โหมดพัฒนา: เก็บไฟล์บนเซิร์ฟเวอร์)",
        data: { mediaId: media.id, ...media },
      });
    }

    const result = await cloudinary.uploader.upload(file.path, {
      resource_type: "auto",
      folder: "wandergo/media",
      // ลบข้อมูล EXIF/GPS ออกจากรูปก่อนเผยแพร่ (ความเป็นส่วนตัวของผู้ใช้)
      ...(isVideo ? {} : { strip_metadata: true }),
      ...(isVideo
        ? {}
        : {
            transformation: [
              { width: 2000, height: 2000, crop: "limit" },
              { quality: "auto", fetch_format: "auto" },
            ],
          }),
    });

    const media = await prisma.media.create({
      data: {
        userId,
        url: result.secure_url,
        publicId: result.public_id,
        type: result.resource_type === "video" ? "video" : "image",
        caption: caption === "" ? null : caption,
        bytes: result.bytes ?? null,
        width: result.width ?? null,
        height: result.height ?? null,
        duration: result.duration ? Math.round(result.duration) : null,
      },
      select: { id: true, url: true, type: true, width: true, height: true, duration: true },
    });

    return res.status(200).json({
      success: true,
      message: "อัปโหลดสำเร็จ",
      data: { mediaId: media.id, ...media },
    });
  } catch (error: any) {
    console.error("อัปโหลดสื่อไม่สำเร็จ:", error?.message ?? error);
    const isConfigError =
      String(error?.message ?? "").includes("cloud_name") ||
      String(error?.message ?? "").toLowerCase().includes("api_key");
    return res.status(500).json({
      success: false,
      message: isConfigError
        ? "ยังไม่ได้ตั้งค่า Cloudinary บนเซิร์ฟเวอร์ กรุณาแจ้งผู้ดูแลระบบ"
        : "อัปโหลดไม่สำเร็จ กรุณาลองใหม่อีกครั้ง",
    });
  } finally {
    // ไฟล์ชั่วคราวบนดิสก์ไม่ต้องเก็บไว้ เพราะไฟล์จริงอยู่บน Cloudinary แล้ว
    if (file?.path) {
      fs.promises.unlink(file.path).catch(() => undefined);
    }
  }
};

/** feed สำหรับหน้า /media และ /posts — อ่านจาก UserPost ที่เผยแพร่จริง */
export const getMediaFeed = async (req: Request, res: Response) => {
  try {
    const viewerId = userIdOf(req);
    const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 20));
    const posts = await prisma.userPost.findMany({
      where: { status: "PUBLISHED" },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: limit,
      include: {
        user: { select: { id: true, name: true, avatarUrl: true } },
        stay: { select: { id: true, name: true, location: true, pricePerNight: true, imageUrl: true } },
        media: { select: { id: true, width: true, height: true, duration: true, type: true } },
        ...(viewerId ? { postLikes: { where: { userId: viewerId }, select: { userId: true } } } : {}),
      },
    });

    const data = posts.map((post) => {
      const item = serializePost(post, viewerId);
      return {
        ...item,
        name: item.stay?.name ?? item.user?.name ?? "WanderGo",
        location: item.stay?.location ?? "",
        pricePerNight: item.stay?.pricePerNight ?? 0,
      };
    });

    return res.status(200).json({ success: true, data });
  } catch (error: any) {
    console.error("getMediaFeed error:", error);
    return res.status(500).json({ success: false, message: "โหลดฟีดไม่สำเร็จ" });
  }
};

/** ดูโพสต์เดี่ยว (ใช้กับ /media/:id) */
export const getMediaById = async (req: Request, res: Response) => {
  try {
    const viewerId = userIdOf(req);
    const post = await prisma.userPost.findFirst({
      where: { id: String(req.params.id), status: "PUBLISHED" },
      include: {
        user: { select: { id: true, name: true, avatarUrl: true } },
        stay: { select: { id: true, name: true, location: true, pricePerNight: true, imageUrl: true } },
        media: { select: { id: true, width: true, height: true, duration: true, type: true } },
        ...(viewerId ? { postLikes: { where: { userId: viewerId }, select: { userId: true } } } : {}),
      },
    });
    if (!post) {
      return res.status(404).json({ success: false, message: "ไม่พบโพสต์" });
    }
    return res.status(200).json({ success: true, data: serializePost(post, viewerId) });
  } catch (error: any) {
    console.error("getMediaById error:", error);
    return res.status(500).json({ success: false, message: "โหลดโพสต์ไม่สำเร็จ" });
  }
};
