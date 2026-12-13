import prisma from "../lib/prismaClient";
import { isReadyToPublish, missingToPublish } from "./payout.services";
import { sendMail } from "./mailer";
import { frontUrl } from "../lib/stripeEventLog";
import { stayApprovedEmail, stayRejectedEmail } from "../lib/emailTemplates";

// ---------- คิวตรวจประกาศที่พัก ----------

// ลิสต์ประกาศตามสถานะ + แบ่งหน้า (คิวตรวจของแอดมิน)
export async function listStaysForReview(status: string, page: number, size: number) {
  // front ใช้ชื่อคิวว่า PENDING_REVIEW แต่ในฐานข้อมูลสถานะรอตรวจคือ PENDING
  const normalized = status === "PENDING_REVIEW" ? "PENDING" : status;
  const where = normalized === "ALL" ? {} : { status: normalized as any };
  const skip = (page - 1) * size;

  const [items, total] = await Promise.all([
    prisma.stay.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip,
      take: size,
      select: {
        id: true,
        name: true,
        propertyType: true,
        status: true,
        currentStep: true,
        location: true,
        pricePerNight: true,
        createdAt: true,
        reviewedAt: true,
        rejectedReason: true,
        host: { select: { id: true, userId: true, displayName: true, status: true, user: { select: { email: true } } } },
      },
    }),
    prisma.stay.count({ where }),
  ]);

  return { items, total, page, size, totalPages: Math.max(1, Math.ceil(total / size)) };
}

// ดูประกาศเต็มก่อนตัดสินใจ (ร่างก็อ่านได้ ไม่ต้อง PUBLISHED)
export async function getStayForReview(stayId: string) {
  const stay = await prisma.stay.findUnique({
    where: { id: stayId },
    include: {
      photos: true,
      roomTypes: { include: { beds: true } },
      amenities: true,
      policies: true,
      nearby: true,
      wholeProperty: true,
      uniqueDetails: true,
      host: { select: { id: true, userId: true, displayName: true, status: true, accountType: true, user: { select: { name: true, email: true } } } },
    },
  });
  if (!stay) {
    return null;
  }
  // front ใช้ชื่อ policy — relation ในฐานข้อมูลชื่อ policies
  const { policies, ...rest } = stay;
  return { ...rest, policy: policies };
}

// เงื่อนไขขั้นต่ำของประกาศ (ใช้ตอนอนุมัติ รวมถึงปุ่มอนุมัติทั้งหมด)
export async function stayIssue(stayId: string): Promise<string | null> {
  const stay = await prisma.stay.findUnique({
    where: { id: stayId },
    include: {
      photos: { select: { id: true } },
      roomTypes: { select: { id: true } },
    },
  });

  if (!stay) {
    return "ไม่พบประกาศ";
  }
  if (stay.photos.length < 1) {
    return "ไม่มีรูปภาพ";
  }
  if (stay.pricePerNight <= 0) {
    return "ราคาไม่ถูกต้อง";
  }

  const missing = await missingToPublish(stay.hostId);
  return missing === "" ? null : missing;
}

// อนุมัติ → PUBLISHED (คืนข้อความถ้าอนุมัติไม่ได้)
export async function approveStayService(stayId: string, actorId: string) {
  const issue = await stayIssue(stayId);
  if (issue !== null) {
    throw new Error(`อนุมัติไม่ได้: ${issue}`);
  }

  const stay = await prisma.stay.update({
    where: { id: stayId },
    data: { status: "PUBLISHED", reviewedBy: actorId, reviewedAt: new Date(), rejectedReason: null },
  });

  await prisma.moderationLog.create({
    data: { adminId: actorId, targetType: "STAY", targetId: stayId, action: "APPROVE" },
  });

  const host = await prisma.hostProfile.findUnique({
    where: { id: stay.hostId ?? "" },
    include: { user: true },
  });
  if (host) {
    const content = stayApprovedEmail({
      hostName: host.user.name || "เจ้าของที่พัก",
      stayName: stay.name,
      listingsUrl: `${frontUrl()}/th/host/listings`,
    });
    void sendMail({ to: host.user.email, ...content, tag: "stay-approved" });
  }

  return stay;
}

// ตีกลับ → REJECTED พร้อมเหตุผล (เจ้าของแก้แล้วส่งใหม่ได้)
export async function rejectStayService(stayId: string, actorId: string, reason: string) {
  const stay = await prisma.stay.update({
    where: { id: stayId },
    data: { status: "REJECTED", reviewedBy: actorId, reviewedAt: new Date(), rejectedReason: reason },
  });

  await prisma.moderationLog.create({
    data: { adminId: actorId, targetType: "STAY", targetId: stayId, action: "REJECT", reason },
  });

  const host = await prisma.hostProfile.findUnique({
    where: { id: stay.hostId ?? "" },
    include: { user: true },
  });
  if (host) {
    const content = stayRejectedEmail({
      hostName: host.user.name || "เจ้าของที่พัก",
      stayName: stay.name,
      reason,
      listingsUrl: `${frontUrl()}/th/host/listings`,
    });
    void sendMail({ to: host.user.email, ...content, tag: "stay-rejected" });
  }

  return stay;
}

// อนุมัติทั้งหมดในคิว — ข้ามรายการที่ยังไม่ผ่าน แล้วสรุปให้แอดมิน
export async function approveAllService(actorId: string, status = "PENDING") {
  const queue = await prisma.stay.findMany({
    where: { status: status as any },
    orderBy: { createdAt: "asc" },
    select: { id: true, name: true },
  });

  const approved: string[] = [];
  const skipped: { name: string; reason: string }[] = [];

  for (const item of queue) {
    try {
      await approveStayService(item.id, actorId);
      approved.push(item.name);
    } catch (error: any) {
      skipped.push({ name: item.name, reason: error.message });
    }
  }

  return { total: queue.length, approved, skipped };
}

// ส่งประกาศเข้าคิวตรวจใหม่ (เจ้าของกดหลังแก้จาก REJECTED)
export async function resubmitStayService(stayId: string, userId: string) {
  const stay = await prisma.stay.findUnique({
    where: { id: stayId },
    include: { host: true },
  });

  if (!stay) {
    throw new Error("Property not found");
  }
  if (!stay.host || stay.host.userId !== userId) {
    throw new Error("Not your property");
  }
  if (stay.status !== "REJECTED" && stay.status !== "DRAFT") {
    throw new Error("Cannot resubmit");
  }

  return await prisma.stay.update({
    where: { id: stayId },
    data: { status: "PENDING", rejectedReason: null },
  });
}

// ---------- คิวตรวจเจ้าของที่พัก (Partner) ----------

export async function listHostsForReview(status: string, page: number, size: number) {
  const where = status === "ALL" ? {} : { status: status as any };
  const skip = (page - 1) * size;

  const [items, total] = await Promise.all([
    prisma.hostProfile.findMany({
      where,
      orderBy: { id: "asc" },
      skip,
      take: size,
      include: {
        user: { select: { id: true, name: true, email: true } },
        stays: { select: { id: true, name: true, status: true } },
        payoutAccount: { select: { id: true, status: true, bankName: true } },
      },
    }),
    prisma.hostProfile.count({ where }),
  ]);

  return { items, total, page, size, totalPages: Math.max(1, Math.ceil(total / size)) };
}

// ยืนยันเจ้าของ → VERIFIED + ให้สิทธิ์ OWNER
export async function verifyHostService(hostId: string, actorId: string) {
  const host = await prisma.hostProfile.update({
    where: { id: hostId },
    data: { status: "VERIFIED", verifiedAt: new Date(), rejectedReason: null },
  });

  await prisma.user.update({ where: { id: host.userId }, data: { role: "OWNER" } });
  await prisma.moderationLog.create({
    data: { adminId: actorId, targetType: "HOST", targetId: hostId, action: "VERIFY_HOST" },
  });

  return host;
}

// ตีกลับเจ้าของ พร้อมเหตุผล (schema ไม่มีสถานะ REJECTED → ใช้ SUSPENDED + เก็บเหตุผล)
export async function rejectHostService(hostId: string, actorId: string, reason: string) {
  const host = await prisma.hostProfile.update({
    where: { id: hostId },
    data: { status: "SUSPENDED", rejectedReason: reason },
  });

  await prisma.moderationLog.create({
    data: {
      adminId: actorId,
      targetType: "HOST",
      targetId: hostId,
      action: "REJECT_HOST",
      reason,
    },
  });

  return host;
}

// เอกสารยืนยันตัวตนของเจ้าของ (สำหรับหน้า admin)
export async function getHostDocuments(userId: string) {
  const host = await prisma.hostProfile.findUnique({
    where: { userId },
    select: { id: true },
  });

  return await prisma.verificationDocument.findMany({
    where: { hostId: host?.id ?? "" },
    orderBy: { createdAt: "desc" },
  });
}

// ประวัติการตรวจ (audit)
export async function listModerationLogs(page: number, size: number) {
  const skip = (page - 1) * size;
  const [items, total] = await Promise.all([
    prisma.moderationLog.findMany({ orderBy: { createdAt: "desc" }, skip, take: size }),
    prisma.moderationLog.count(),
  ]);
  return { items, total, page, size, totalPages: Math.max(1, Math.ceil(total / size)) };
}