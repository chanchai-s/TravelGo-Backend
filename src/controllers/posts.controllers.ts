import { Request, Response } from "express";
import prisma from "../lib/prismaClient";
import cloudinary from "../lib/cloudinary";
import { removeUpload } from "../lib/upload";

const DEFAULT_LIMIT = 12;
const MAX_LIMIT = 50;
const MAX_CAPTION = 2000;
const MAX_COMMENT = 1000;

function clampInt(value: unknown, fallback: number, min: number, max: number) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(parsed)));
}

function userIdOf(req: Request): string | undefined {
  return (req as Request & { user?: { id?: string } }).user?.id;
}

/** แปลงข้อมูลโพสต์ให้ front ใช้ได้ทั้ง /posts และ /media/feed */
export function serializePost(post: any, viewerId?: string) {
  const likedByMe = Array.isArray(post.postLikes)
    ? post.postLikes.some((like: { userId: string }) => like.userId === viewerId)
    : false;

  return {
    id: post.id,
    url: post.mediaUrl ?? post.media?.url ?? "",
    mediaUrl: post.mediaUrl ?? post.media?.url ?? "",
    type: post.type ?? post.media?.type ?? "image",
    caption: post.caption ?? "",
    likes: post.likes ?? 0,
    commentCount: post.commentCount ?? 0,
    comments: post.commentCount ?? 0,
    status: post.status,
    stayId: post.stayId ?? null,
    stay: post.stay
      ? {
          id: post.stay.id,
          name: post.stay.name,
          location: post.stay.location,
          pricePerNight: Number(post.stay.pricePerNight ?? 0),
          imageUrl: post.stay.imageUrl ?? null,
        }
      : null,
    user: post.user
      ? { id: post.user.id, name: post.user.name, avatarUrl: post.user.avatarUrl ?? null }
      : null,
    media: post.media
      ? {
          id: post.media.id,
          width: post.media.width ?? null,
          height: post.media.height ?? null,
          duration: post.media.duration ?? null,
        }
      : null,
    likedByMe,
    mine: Boolean(viewerId && post.userId === viewerId),
    createdAt: post.createdAt,
  };
}

const postInclude = {
  user: { select: { id: true, name: true, avatarUrl: true } },
  stay: { select: { id: true, name: true, location: true, pricePerNight: true, imageUrl: true } },
  media: { select: { id: true, width: true, height: true, duration: true, type: true } },
} as const;

export const listUserPosts = async (req: Request, res: Response) => {
  try {
    const viewerId = userIdOf(req);
    const limit = clampInt(req.query.limit ?? req.query.size, DEFAULT_LIMIT, 1, MAX_LIMIT);
    const cursor = typeof req.query.cursor === "string" && req.query.cursor !== "" ? req.query.cursor : null;
    const page = clampInt(req.query.page, 1, 1, 10_000);
    const stayId = typeof req.query.stayId === "string" && req.query.stayId !== "" ? req.query.stayId : undefined;

    const posts = await prisma.userPost.findMany({
      where: { status: "PUBLISHED", ...(stayId ? { stayId } : {}) },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: limit + 1,
      ...(cursor
        ? { cursor: { id: cursor }, skip: 1 }
        : { skip: (page - 1) * limit }),
      include: {
        ...postInclude,
        ...(viewerId
          ? { postLikes: { where: { userId: viewerId }, select: { userId: true } } }
          : {}),
      },
    });

    const hasMore = posts.length > limit;
    const sliced = hasMore ? posts.slice(0, limit) : posts;
    const nextCursor = hasMore ? sliced[sliced.length - 1]?.id ?? null : null;

    return res.status(200).json({
      success: true,
      data: sliced.map((post) => serializePost(post, viewerId)),
      nextCursor,
      hasMore,
    });
  } catch (error: any) {
    console.error("listUserPosts error:", error);
    return res.status(500).json({ success: false, message: "โหลดโพสต์ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง" });
  }
};

export const createUserPost = async (req: Request, res: Response) => {
  try {
    const userId = userIdOf(req);
    if (!userId) {
      return res.status(401).json({ success: false, message: "กรุณาเข้าสู่ระบบก่อนโพสต์" });
    }

    const { mediaId, url, caption, stayId } = req.body as {
      mediaId?: string;
      url?: string;
      caption?: string;
      stayId?: string;
      type?: string;
    };

    const text = typeof caption === "string" ? caption.trim() : "";
    if (text.length > MAX_CAPTION) {
      return res.status(400).json({ success: false, message: `แคปชันยาวเกิน ${MAX_CAPTION} ตัวอักษร` });
    }

    let media: { id: string; userId: string; url: string; type: string; status: string } | null = null;
    if (typeof mediaId === "string" && mediaId !== "") {
      media = await prisma.media.findUnique({
        where: { id: mediaId },
        select: { id: true, userId: true, url: true, type: true, status: true },
      });
      if (!media || media.userId !== userId || media.status !== "ACTIVE") {
        return res.status(400).json({ success: false, message: "ไม่พบไฟล์ที่อัปโหลด หรือไฟล์ไม่ใช่ของคุณ" });
      }
    }

    const mediaUrl = media?.url ?? (typeof url === "string" ? url.trim() : "");
    if (mediaUrl === "") {
      return res.status(400).json({ success: false, message: "ต้องแนบรูปหรือวิดีโอก่อนโพสต์" });
    }

    if (typeof stayId === "string" && stayId !== "") {
      const stay = await prisma.stay.findFirst({ where: { id: stayId, status: "PUBLISHED" }, select: { id: true } });
      if (!stay) {
        return res.status(400).json({ success: false, message: "ไม่พบที่พักที่ต้องการแนบ" });
      }
    }

    const type = media?.type === "video" ? "video" : "image";
    const post = await prisma.userPost.create({
      data: {
        userId,
        mediaUrl,
        mediaId: media?.id ?? null,
        type,
        caption: text === "" ? null : text,
        stayId: typeof stayId === "string" && stayId !== "" ? stayId : null,
      },
      include: {
        ...postInclude,
        postLikes: { where: { userId }, select: { userId: true } },
      },
    });

    return res.status(201).json({ success: true, data: serializePost(post, userId) });
  } catch (error: any) {
    if (error?.code === "P2002") {
      return res.status(409).json({ success: false, message: "ไฟล์นี้ถูกใช้ในโพสต์อื่นแล้ว" });
    }
    console.error("createUserPost error:", error);
    return res.status(500).json({ success: false, message: "สร้างโพสต์ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง" });
  }
};

export const updateUserPost = async (req: Request, res: Response) => {
  try {
    const userId = userIdOf(req);
    if (!userId) {
      return res.status(401).json({ success: false, message: "กรุณาเข้าสู่ระบบ" });
    }
    const postId = String(req.params.id);
    const post = await prisma.userPost.findUnique({ where: { id: postId }, select: { userId: true } });
    if (!post) {
      return res.status(404).json({ success: false, message: "ไม่พบโพสต์" });
    }
    const isAdmin = (req as Request & { user?: { role?: string } }).user?.role === "ADMIN";
    if (post.userId !== userId && !isAdmin) {
      return res.status(403).json({ success: false, message: "แก้ไขได้เฉพาะโพสต์ของตัวเอง" });
    }

    const text = typeof req.body?.caption === "string" ? req.body.caption.trim() : "";
    if (text.length > MAX_CAPTION) {
      return res.status(400).json({ success: false, message: `แคปชันยาวเกิน ${MAX_CAPTION} ตัวอักษร` });
    }

    const updated = await prisma.userPost.update({
      where: { id: postId },
      data: { caption: text === "" ? null : text },
      include: postInclude,
    });
    return res.status(200).json({ success: true, data: serializePost(updated, userId) });
  } catch (error: any) {
    console.error("updateUserPost error:", error);
    return res.status(500).json({ success: false, message: "แก้ไขโพสต์ไม่สำเร็จ" });
  }
};

export const deleteUserPost = async (req: Request, res: Response) => {
  try {
    const userId = userIdOf(req);
    if (!userId) {
      return res.status(401).json({ success: false, message: "กรุณาเข้าสู่ระบบ" });
    }
    const postId = String(req.params.id);
    const post = await prisma.userPost.findUnique({
      where: { id: postId },
      select: {
        id: true,
        userId: true,
        mediaId: true,
        media: { select: { id: true, publicId: true, type: true, url: true } },
      },
    });
    if (!post) {
      return res.status(404).json({ success: false, message: "ไม่พบโพสต์" });
    }
    const isAdmin = (req as Request & { user?: { role?: string } }).user?.role === "ADMIN";
    if (post.userId !== userId && !isAdmin) {
      return res.status(403).json({ success: false, message: "ลบได้เฉพาะโพสต์ของตัวเอง" });
    }

    await prisma.userPost.delete({ where: { id: postId } });

    if (post.media) {
      if (post.media.publicId) {
        try {
          await cloudinary.uploader.destroy(post.media.publicId, {
            resource_type: post.media.type === "video" ? "video" : "image",
          });
        } catch (error) {
          console.error("ลบไฟล์บน Cloudinary ไม่สำเร็จ:", error);
        }
      } else if (post.media.url.includes("/uploads/")) {
        removeUpload(post.media.url);
      }
      await prisma.media.delete({ where: { id: post.media.id } }).catch(() => undefined);
    }

    return res.status(200).json({ success: true, data: { id: postId } });
  } catch (error: any) {
    console.error("deleteUserPost error:", error);
    return res.status(500).json({ success: false, message: "ลบโพสต์ไม่สำเร็จ" });
  }
};

export const togglePostLike = async (req: Request, res: Response) => {
  try {
    const userId = userIdOf(req);
    if (!userId) {
      return res.status(401).json({ success: false, message: "กรุณาเข้าสู่ระบบก่อนกดถูกใจ" });
    }
    const postId = String(req.params.id);
    const post = await prisma.userPost.findUnique({ where: { id: postId }, select: { id: true, status: true } });
    if (!post || post.status !== "PUBLISHED") {
      return res.status(404).json({ success: false, message: "ไม่พบโพสต์" });
    }

    const existing = await prisma.userPostLike.findUnique({
      where: { postId_userId: { postId, userId } },
      select: { id: true },
    });

    let liked: boolean;
    if (existing) {
      await prisma.userPostLike.delete({ where: { postId_userId: { postId, userId } } });
      liked = false;
    } else {
      try {
        await prisma.userPostLike.create({ data: { postId, userId } });
      } catch (error: any) {
        if (error?.code !== "P2002") throw error;
      }
      liked = true;
    }

    const count = await prisma.userPostLike.count({ where: { postId } });
    await prisma.userPost.update({ where: { id: postId }, data: { likes: count } });

    return res.status(200).json({ success: true, data: { liked, likes: count } });
  } catch (error: any) {
    console.error("togglePostLike error:", error);
    return res.status(500).json({ success: false, message: "กดถูกใจไม่สำเร็จ" });
  }
};

export const listPostComments = async (req: Request, res: Response) => {
  try {
    const postId = String(req.params.id);
    const limit = clampInt(req.query.limit, 20, 1, 50);
    const comments = await prisma.mediaComment.findMany({
      where: { postId, status: "PUBLISHED" },
      orderBy: { createdAt: "desc" },
      take: limit,
      include: { user: { select: { id: true, name: true, avatarUrl: true } } },
    });
    return res.status(200).json({ success: true, data: comments });
  } catch (error: any) {
    console.error("listPostComments error:", error);
    return res.status(500).json({ success: false, message: "โหลดความคิดเห็นไม่สำเร็จ" });
  }
};

export const addPostComment = async (req: Request, res: Response) => {
  try {
    const userId = userIdOf(req);
    if (!userId) {
      return res.status(401).json({ success: false, message: "กรุณาเข้าสู่ระบบก่อนแสดงความคิดเห็น" });
    }
    const postId = String(req.params.id);
    const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
    if (text === "") {
      return res.status(400).json({ success: false, message: "พิมพ์ข้อความก่อนส่ง" });
    }
    if (text.length > MAX_COMMENT) {
      return res.status(400).json({ success: false, message: `ความคิดเห็นยาวเกิน ${MAX_COMMENT} ตัวอักษร` });
    }

    const post = await prisma.userPost.findUnique({ where: { id: postId }, select: { id: true, status: true } });
    if (!post || post.status !== "PUBLISHED") {
      return res.status(404).json({ success: false, message: "ไม่พบโพสต์" });
    }

    const [comment] = await prisma.$transaction([
      prisma.mediaComment.create({
        data: { postId, userId, text },
        include: { user: { select: { id: true, name: true, avatarUrl: true } } },
      }),
      prisma.userPost.update({ where: { id: postId }, data: { commentCount: { increment: 1 } } }),
    ]);

    return res.status(201).json({ success: true, data: comment });
  } catch (error: any) {
    console.error("addPostComment error:", error);
    return res.status(500).json({ success: false, message: "ส่งความคิดเห็นไม่สำเร็จ" });
  }
};

export const deletePostComment = async (req: Request, res: Response) => {
  try {
    const userId = userIdOf(req);
    if (!userId) {
      return res.status(401).json({ success: false, message: "กรุณาเข้าสู่ระบบ" });
    }
    const commentId = String(req.params.commentId);
    const comment = await prisma.mediaComment.findUnique({
      where: { id: commentId },
      select: { id: true, userId: true, postId: true },
    });
    if (!comment) {
      return res.status(404).json({ success: false, message: "ไม่พบความคิดเห็น" });
    }
    const isAdmin = (req as Request & { user?: { role?: string } }).user?.role === "ADMIN";
    if (comment.userId !== userId && !isAdmin) {
      return res.status(403).json({ success: false, message: "ลบได้เฉพาะความคิดเห็นของตัวเอง" });
    }

    await prisma.$transaction([
      prisma.mediaComment.delete({ where: { id: commentId } }),
      prisma.userPost.update({
        where: { id: comment.postId },
        data: { commentCount: { decrement: 1 } },
      }),
    ]);

    return res.status(200).json({ success: true, data: { id: commentId } });
  } catch (error: any) {
    console.error("deletePostComment error:", error);
    return res.status(500).json({ success: false, message: "ลบความคิดเห็นไม่สำเร็จ" });
  }
};

const REPORT_REASONS = new Set(["SPAM", "ABUSE", "SEXUAL", "VIOLENCE", "FALSE_INFO", "OTHER"]);

export const reportPost = async (req: Request, res: Response) => {
  try {
    const userId = userIdOf(req);
    if (!userId) {
      return res.status(401).json({ success: false, message: "กรุณาเข้าสู่ระบบก่อนรายงาน" });
    }
    const postId = String(req.params.id);
    const reason = typeof req.body?.reason === "string" ? req.body.reason.toUpperCase() : "";
    const detail = typeof req.body?.detail === "string" ? req.body.detail.trim().slice(0, 1000) : null;
    if (!REPORT_REASONS.has(reason)) {
      return res.status(400).json({ success: false, message: "เหตุผลการรายงานไม่ถูกต้อง" });
    }

    const post = await prisma.userPost.findUnique({ where: { id: postId }, select: { id: true } });
    if (!post) {
      return res.status(404).json({ success: false, message: "ไม่พบโพสต์" });
    }

    await prisma.report.create({
      data: { targetType: "POST", targetId: postId, reporterId: userId, reason, detail },
    });
    return res.status(201).json({ success: true, message: "ได้รับรายงานแล้ว ทีมงานจะตรวจสอบ" });
  } catch (error: any) {
    if (error?.code === "P2002") {
      return res.status(409).json({ success: false, message: "คุณรายงานโพสต์นี้ไปแล้ว" });
    }
    console.error("reportPost error:", error);
    return res.status(500).json({ success: false, message: "ส่งรายงานไม่สำเร็จ" });
  }
};
