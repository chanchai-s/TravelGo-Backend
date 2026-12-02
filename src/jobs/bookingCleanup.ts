import prisma from "../lib/prismaClient";

const CHECK_EVERY = 15 * 60 * 1000;
const PAYMENT_TTL_MS = 30 * 60 * 1000;

export async function cleanupExpiredPendingBookings() {
  const deadline = new Date(Date.now() - PAYMENT_TTL_MS);

  const stale = await prisma.booking.updateMany({
    where: {
      type: "STAY",
      status: "UPCOMING",
      paymentStatus: "PENDING",
      createdAt: { lt: deadline },
    },
    data: {
      status: "CANCELLED",
    },
  });

  if (stale.count > 0) {
    console.log(`[bookingCleanup] ยกเลิก booking ค้างชำระ ${stale.count} รายการ`);
  }

  return stale.count;
}

export function startBookingCleanup() {
  setInterval(() => {
    cleanupExpiredPendingBookings().catch((error) => {
      console.error("[bookingCleanup] ล้าง booking ค้างชำระไม่สำเร็จ:", error.message);
    });
  }, CHECK_EVERY);

  cleanupExpiredPendingBookings().catch(() => {});
  console.log("[bookingCleanup] เริ่มล้าง booking ค้างชำระเกิน 30 นาที");
}
