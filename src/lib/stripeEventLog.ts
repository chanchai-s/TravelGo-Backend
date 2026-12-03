import prisma from "./prismaClient";

/**
 * กัน webhook ซ้ำด้วย event.id — เก็บใน PlatformSetting (ไม่ต้องเพิ่มตาราง/แก้ schema)
 * ถ้าเคยประมวลผลแล้วจะคืน true เพื่อข้ามงานที่ไม่ควรทำซ้ำ
 */
export async function alreadyProcessed(eventId: string): Promise<boolean> {
  const key = `stripe_event:${eventId}`;
  const found = await prisma.platformSetting.findUnique({ where: { key } });
  return found !== null;
}

export async function markProcessed(eventId: string, eventType: string): Promise<void> {
  const key = `stripe_event:${eventId}`;
  await prisma.platformSetting
    .create({ data: { key, value: eventType } })
    .catch(() => {
      // มีอยู่แล้ว (ส่งซ้ำพร้อมกัน) — ถือว่าจบ
    });

  // ล้าง event เก่าเป็นครั้งคราว ไม่ให้ตารางโตไม่มีที่สิ้นสุด
  if (Math.random() < 0.05) {
    await prisma.platformSetting
      .deleteMany({
        where: {
          key: { startsWith: "stripe_event:" },
          updatedAt: { lt: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) },
        },
      })
      .catch(() => {});
  }
}

/** URL ของ front (ตัด / ท้ายออก) — ใช้ทำ success/cancel URL ของ Stripe */
export function frontUrl(): string {
  return (process.env.FRONT_URL ?? "http://localhost:3000").replace(/\/+$/, "");
}

/** ภาษาที่รองรับใน URL ปลายทางหลังจ่ายเงิน */
export type PaymentLocale = "en" | "th";

export function normalizeLocale(value: unknown): PaymentLocale {
  const text = String(value ?? "").trim().toLowerCase();
  return text.startsWith("en") ? "en" : "th";
}
