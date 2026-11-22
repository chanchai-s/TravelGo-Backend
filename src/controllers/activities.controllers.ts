import { Request, Response } from "express";
import prisma from "../lib/prismaClient";

const NOT_FOUND = /ไม่พบ/;
const ACTIVITY_STATUSES = ["PENDING", "PUBLISHED", "REJECTED", "DRAFT"];

function fail(res: Response, error: any, fallback = 400) {
  const message = String(error?.message ?? "เกิดข้อผิดพลาด");
  const code = NOT_FOUND.test(message) ? 404 : fallback;
  return res.status(code).json({ success: false, message });
}

function text(value: unknown) {
  return String(value ?? "").trim();
}

function parsePerks(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((item: unknown) => String(item).trim()).filter(Boolean);
}

function parseRating(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const rating = Number(value);
  if (!Number.isFinite(rating) || rating < 0 || rating > 5) {
    throw new Error("คะแนนต้องอยู่ระหว่าง 0-5");
  }
  return Math.round(rating * 10) / 10;
}

function activityInput(body: any) {
  const title = text(body.title);
  const duration = text(body.duration);
  const pricePerPerson = Number(body.pricePerPerson);
  const oldPrice =
    body.oldPrice === null || body.oldPrice === undefined || body.oldPrice === ""
      ? null
      : Number(body.oldPrice);
  const perks = parsePerks(body.perks);
  const rating = parseRating(body.rating);

  if (title.length < 2) throw new Error("กรุณาระบุชื่อกิจกรรม");
  if (duration.length < 2) throw new Error("กรุณาระบุระยะเวลา");
  if (!Number.isInteger(pricePerPerson) || pricePerPerson < 1) {
    throw new Error("ราคาต่อคนต้องมากกว่า 0");
  }
  if (oldPrice !== null && (!Number.isInteger(oldPrice) || oldPrice < pricePerPerson)) {
    throw new Error("ราคาเดิมต้องมากกว่าหรือเท่ากับราคาปัจจุบัน");
  }

  return {
    title,
    duration,
    pricePerPerson,
    oldPrice,
    perks,
    rating,
    imageUrl: body.imageUrl ? text(body.imageUrl) : null,
  };
}

/** สถานะที่แอดมินตั้งเองได้ผ่านการแก้ไข (อนุมัติ/ตีกลับมี endpoint เฉพาะ) */
function adminStatus(value: unknown) {
  const status = text(value).toUpperCase();
  if (status !== "PUBLISHED" && status !== "DRAFT") {
    throw new Error("สถานะที่แก้ไขได้มีเพียง PUBLISHED หรือ DRAFT");
  }
  return status;
}

function missingActivity(res: Response) {
  return res.status(404).json({ success: false, message: "ไม่พบกิจกรรม" });
}

export const listActivities = async (_req: Request, res: Response) => {
  try {
    const data = await prisma.activity.findMany({
      where: { status: "PUBLISHED" },
      orderBy: { createdAt: "desc" },
    });
    return res.status(200).json({ success: true, data });
  } catch (error: any) {
    return fail(res, error, 500);
  }
};

export const getActivity = async (req: Request, res: Response) => {
  try {
    const a = await prisma.activity.findFirst({
      where: { id: String(req.params.id), status: "PUBLISHED" },
    });
    if (!a) return res.status(404).json({ success: false, message: "ไม่พบกิจกรรม" });
    return res.status(200).json({ success: true, data: a });
  } catch (error: any) {
    return fail(res, error, 500);
  }
};

export const createActivityBooking = async (req: Request, res: Response) => {
  const userId = (req as any).user?.id;
  if (!userId) return res.status(401).json({ success: false, message: "ต้องเข้าสู่ระบบก่อนจอง" });

  try {
    const persons = Number(req.body.persons);
    const dateValue = req.body.date ? new Date(String(req.body.date)) : null;
    if (!Number.isInteger(persons) || persons < 1 || persons > 50) {
      return res.status(400).json({ success: false, message: "จำนวนคนต้องอยู่ระหว่าง 1-50 คน" });
    }
    if (dateValue && Number.isNaN(dateValue.getTime())) {
      return res.status(400).json({ success: false, message: "รูปแบบวันที่ไม่ถูกต้อง" });
    }

    const a = await prisma.activity.findFirst({
      where: { id: String(req.params.id), status: "PUBLISHED" },
    });
    if (!a) {
      return res.status(404).json({ success: false, message: "ไม่พบกิจกรรมหรือกิจกรรมยังไม่เผยแพร่" });
    }

    const totalPrice = a.pricePerPerson * persons;
    const booking = await prisma.booking.create({
      data: {
        ref: "ACT-" + Math.random().toString(36).slice(2, 8).toUpperCase(),
        userId,
        type: "ACTIVITY",
        status: "UPCOMING",
        totalPrice,
        activityId: a.id,
        guests: persons,
        travelDate: dateValue ?? new Date(),
      },
    });
    return res.status(201).json({ success: true, data: booking });
  } catch (error: any) {
    return fail(res, error, 500);
  }
};

export const adminListActivities = async (req: Request, res: Response) => {
  try {
    const status = text(req.query.status).toUpperCase();
    const q = text(req.query.q);

    const where: Record<string, unknown> = {};
    if (status !== "" && status !== "ALL") {
      if (!ACTIVITY_STATUSES.includes(status)) throw new Error("สถานะไม่ถูกต้อง");
      where.status = status;
    }
    if (q !== "") {
      where.title = { contains: q };
    }

    const data = await prisma.activity.findMany({
      where,
      orderBy: { createdAt: "desc" },
    });
    return res.status(200).json({ success: true, data });
  } catch (error: any) {
    return fail(res, error);
  }
};

export const adminCreateActivity = async (req: Request, res: Response) => {
  try {
    const input = activityInput(req.body);
    const status = req.body.status ? adminStatus(req.body.status) : "PUBLISHED";
    const a = await prisma.activity.create({
      data: { ...input, status, createdBy: "ADMIN" },
    });
    return res.status(201).json({ success: true, data: a });
  } catch (error: any) {
    return fail(res, error);
  }
};

export const adminUpdateActivity = async (req: Request, res: Response) => {
  try {
    const existing = await prisma.activity.findUnique({
      where: { id: String(req.params.id) },
    });
    if (!existing) return missingActivity(res);

    const body = req.body ?? {};
    // รวมค่าที่ส่งมากับค่าเดิม แล้วตรวจทั้งหมดรอบเดียว รองรับการแก้ทีละฟิลด์
    const input = activityInput({
      title: "title" in body ? body.title : existing.title,
      duration: "duration" in body ? body.duration : existing.duration,
      pricePerPerson: "pricePerPerson" in body ? body.pricePerPerson : existing.pricePerPerson,
      oldPrice: "oldPrice" in body ? body.oldPrice : existing.oldPrice,
      perks: "perks" in body ? body.perks : existing.perks,
      rating: "rating" in body ? body.rating : existing.rating,
      imageUrl: "imageUrl" in body ? body.imageUrl : existing.imageUrl,
    });

    const data: Record<string, unknown> = { ...input };
    if ("status" in body) {
      data.status = adminStatus(body.status);
      if (data.status === "PUBLISHED") data.rejectedReason = null;
    }

    const a = await prisma.activity.update({ where: { id: existing.id }, data });
    return res.status(200).json({ success: true, data: a });
  } catch (error: any) {
    return fail(res, error);
  }
};

export const adminDeleteActivity = async (req: Request, res: Response) => {
  const id = String(req.params.id);
  try {
    const existing = await prisma.activity.findUnique({ where: { id } });
    if (!existing) return missingActivity(res);

    await prisma.activity.delete({ where: { id } });
    return res.status(200).json({ success: true });
  } catch (error: any) {
    if (error?.code === "P2003") {
      return res.status(409).json({
        success: false,
        message: "ลบไม่ได้เพราะมีผู้จองกิจกรรมนี้แล้ว",
      });
    }
    return fail(res, error, 500);
  }
};

export const hostSubmitActivity = async (req: Request, res: Response) => {
  const userId = (req as any).user?.id;
  if (!userId) return res.status(401).json({ success: false, message: "ต้องเข้าสู่ระบบก่อน" });

  try {
    const host = await prisma.hostProfile.findUnique({ where: { userId } });
    if (!host) return res.status(403).json({ success: false, message: "กรุณาสมัครเป็น Host ก่อนส่งกิจกรรม" });
    if (host.status !== "VERIFIED") {
      return res.status(403).json({ success: false, message: "Host ยังไม่ได้รับการยืนยัน" });
    }

    const input = activityInput(req.body);
    const a = await prisma.activity.create({
      data: { ...input, status: "PENDING", createdBy: "HOST", hostId: host.id },
    });
    return res.status(201).json({ success: true, data: a });
  } catch (error: any) {
    return fail(res, error);
  }
};

export const hostListActivities = async (req: Request, res: Response) => {
  const userId = (req as any).user?.id;
  if (!userId) return res.status(401).json({ success: false, message: "ต้องเข้าสู่ระบบก่อน" });

  try {
    const host = await prisma.hostProfile.findUnique({ where: { userId } });
    if (!host) return res.status(200).json({ success: true, data: [] });
    const data = await prisma.activity.findMany({
      where: { hostId: host.id },
      orderBy: { createdAt: "desc" },
    });
    return res.status(200).json({ success: true, data });
  } catch (error: any) {
    return fail(res, error, 500);
  }
};

export const adminApproveActivity = async (req: Request, res: Response) => {
  try {
    const existing = await prisma.activity.findUnique({
      where: { id: String(req.params.id) },
    });
    if (!existing) return missingActivity(res);

    const a = await prisma.activity.update({
      where: { id: existing.id },
      data: { status: "PUBLISHED", rejectedReason: null },
    });
    return res.status(200).json({ success: true, data: a });
  } catch (error: any) {
    return fail(res, error, 500);
  }
};

export const adminRejectActivity = async (req: Request, res: Response) => {
  const reason = text(req.body.reason);
  if (!reason) {
    return res.status(400).json({ success: false, message: "กรุณาระบุเหตุผลที่ตีกลับ" });
  }

  try {
    const existing = await prisma.activity.findUnique({
      where: { id: String(req.params.id) },
    });
    if (!existing) return missingActivity(res);

    const a = await prisma.activity.update({
      where: { id: existing.id },
      data: { status: "REJECTED", rejectedReason: reason },
    });
    return res.status(200).json({ success: true, data: a });
  } catch (error: any) {
    return fail(res, error, 500);
  }
};
