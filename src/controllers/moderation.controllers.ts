import { Request, Response } from "express";
import prisma from "../lib/prismaClient";

const POST_STATUSES = new Set(["PUBLISHED", "HIDDEN", "PENDING"]);
const REPORT_STATUSES = new Set(["OPEN", "RESOLVED", "DISMISSED"]);

function adminIdOf(req: Request): string {
  return (req as Request & { user?: { id?: string } }).user?.id ?? "unknown";
}

export const listReports = async (req: Request, res: Response) => {
  try {
    const status = typeof req.query.status === "string" ? req.query.status.toUpperCase() : "OPEN";
    const reports = await prisma.report.findMany({
      where: REPORT_STATUSES.has(status) ? { status } : {},
      orderBy: { createdAt: "desc" },
      take: 100,
      include: { reporter: { select: { id: true, name: true, email: true } } },
    });

    // แนบข้อมูลเป้าหมายเพื่อให้แอดมินตัดสินใจได้ในหน้าเดียว
    const postIds = reports.filter((r) => r.targetType === "POST").map((r) => r.targetId);
    const commentIds = reports.filter((r) => r.targetType === "COMMENT").map((r) => r.targetId);
    const [posts, comments] = await Promise.all([
      postIds.length
        ? prisma.userPost.findMany({
            where: { id: { in: postIds } },
            select: {
              id: true,
              caption: true,
              mediaUrl: true,
              type: true,
              status: true,
              user: { select: { id: true, name: true } },
            },
          })
        : Promise.resolve([]),
      commentIds.length
        ? prisma.mediaComment.findMany({
            where: { id: { in: commentIds } },
            select: { id: true, text: true, status: true, user: { select: { id: true, name: true } } },
          })
        : Promise.resolve([]),
    ]);

    const postMap = new Map(posts.map((p) => [p.id, p]));
    const commentMap = new Map(comments.map((c) => [c.id, c]));

    const data = reports.map((report) => ({
      ...report,
      target:
        report.targetType === "POST"
          ? postMap.get(report.targetId) ?? null
          : commentMap.get(report.targetId) ?? null,
    }));

    return res.status(200).json({ success: true, data });
  } catch (error: any) {
    console.error("listReports error:", error);
    return res.status(500).json({ success: false, message: "โหลดรายงานไม่สำเร็จ" });
  }
};

export const resolveReport = async (req: Request, res: Response) => {
  try {
    const reportId = String(req.params.id);
    const status = typeof req.body?.status === "string" ? req.body.status.toUpperCase() : "";
    const hide = req.body?.hide === true;
    const note = typeof req.body?.note === "string" ? req.body.note.trim().slice(0, 500) : null;

    if (!REPORT_STATUSES.has(status) || status === "OPEN") {
      return res.status(400).json({ success: false, message: "สถานะไม่ถูกต้อง" });
    }

    const report = await prisma.report.findUnique({ where: { id: reportId } });
    if (!report) {
      return res.status(404).json({ success: false, message: "ไม่พบรายงาน" });
    }

    await prisma.$transaction(async (tx) => {
      await tx.report.update({
        where: { id: reportId },
        data: { status, handledBy: adminIdOf(req), handledAt: new Date() },
      });

      if (hide) {
        if (report.targetType === "POST") {
          await tx.userPost.update({ where: { id: report.targetId }, data: { status: "HIDDEN" } });
        } else if (report.targetType === "COMMENT") {
          await tx.mediaComment.update({ where: { id: report.targetId }, data: { status: "HIDDEN" } });
        }
      }

      await tx.moderationLog.create({
        data: {
          adminId: adminIdOf(req),
          targetType: report.targetType,
          targetId: report.targetId,
          action: hide ? "HIDE" : status,
          reason: note,
        },
      });
    });

    return res.status(200).json({ success: true, data: { id: reportId, status } });
  } catch (error: any) {
    console.error("resolveReport error:", error);
    return res.status(500).json({ success: false, message: "อัปเดตรายงานไม่สำเร็จ" });
  }
};

export const listPostsForModeration = async (req: Request, res: Response) => {
  try {
    const status = typeof req.query.status === "string" ? req.query.status.toUpperCase() : "";
    const posts = await prisma.userPost.findMany({
      where: POST_STATUSES.has(status) ? { status } : {},
      orderBy: { createdAt: "desc" },
      take: 50,
      include: {
        user: { select: { id: true, name: true, email: true } },
        stay: { select: { id: true, name: true } },
      },
    });
    return res.status(200).json({ success: true, data: posts });
  } catch (error: any) {
    console.error("listPostsForModeration error:", error);
    return res.status(500).json({ success: false, message: "โหลดโพสต์ไม่สำเร็จ" });
  }
};

export const setPostStatus = async (req: Request, res: Response) => {
  try {
    const postId = String(req.params.id);
    const status = typeof req.body?.status === "string" ? req.body.status.toUpperCase() : "";
    if (!POST_STATUSES.has(status)) {
      return res.status(400).json({ success: false, message: "สถานะไม่ถูกต้อง" });
    }
    const post = await prisma.userPost.findUnique({ where: { id: postId }, select: { id: true } });
    if (!post) {
      return res.status(404).json({ success: false, message: "ไม่พบโพสต์" });
    }

    await prisma.$transaction([
      prisma.userPost.update({ where: { id: postId }, data: { status } }),
      prisma.moderationLog.create({
        data: {
          adminId: adminIdOf(req),
          targetType: "POST",
          targetId: postId,
          action: status,
          reason: typeof req.body?.reason === "string" ? req.body.reason.slice(0, 500) : null,
        },
      }),
    ]);

    return res.status(200).json({ success: true, data: { id: postId, status } });
  } catch (error: any) {
    console.error("setPostStatus error:", error);
    return res.status(500).json({ success: false, message: "อัปเดตโพสต์ไม่สำเร็จ" });
  }
};

export const setCommentStatus = async (req: Request, res: Response) => {
  try {
    const commentId = String(req.params.id);
    const status = req.body?.status === "HIDDEN" ? "HIDDEN" : "PUBLISHED";
    const comment = await prisma.mediaComment.findUnique({ where: { id: commentId }, select: { id: true } });
    if (!comment) {
      return res.status(404).json({ success: false, message: "ไม่พบความคิดเห็น" });
    }

    await prisma.$transaction([
      prisma.mediaComment.update({ where: { id: commentId }, data: { status } }),
      prisma.moderationLog.create({
        data: {
          adminId: adminIdOf(req),
          targetType: "COMMENT",
          targetId: commentId,
          action: status,
          reason: typeof req.body?.reason === "string" ? req.body.reason.slice(0, 500) : null,
        },
      }),
    ]);

    return res.status(200).json({ success: true, data: { id: commentId, status } });
  } catch (error: any) {
    console.error("setCommentStatus error:", error);
    return res.status(500).json({ success: false, message: "อัปเดตความคิดเห็นไม่สำเร็จ" });
  }
};
