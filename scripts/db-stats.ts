import "dotenv/config";
import prisma from "../src/lib/prismaClient";

/**
 * สรุปข้อมูลในฐานข้อมูลสำหรับงาน ops/UAT
 * ใช้งาน: npm run db:stats
 */
async function main() {
  const [
    users,
    admins,
    hosts,
    stays,
    publishedStays,
    activities,
    vehicles,
    bookings,
    paidBookings,
    reviews,
    vouchers,
    products,
  ] = await Promise.all([
    prisma.user.count(),
    prisma.user.count({ where: { role: "ADMIN" } }),
    prisma.hostProfile.count(),
    prisma.stay.count(),
    prisma.stay.count({ where: { status: "PUBLISHED" } }),
    prisma.activity.count(),
    prisma.vehicle.count(),
    prisma.booking.count(),
    prisma.booking.count({ where: { paymentStatus: "PAID" } }),
    prisma.review.count(),
    prisma.voucher.count(),
    prisma.product.count(),
  ]);

  console.log("=== WanderGo DB stats ===");
  console.log({
    users,
    admins,
    hosts,
    stays,
    publishedStays,
    activities,
    vehicles,
    bookings,
    paidBookings,
    reviews,
    vouchers,
    products,
  });

  const recentUsers = await prisma.user.findMany({
    orderBy: { createdAt: "asc" },
    take: 40,
    select: { email: true, name: true, role: true, createdAt: true },
  });
  console.log("\n=== users (first 40) ===");
  for (const user of recentUsers) {
    console.log(
      `${user.createdAt.toISOString().slice(0, 10)}  ${user.role.padEnd(5)}  ${user.email}  (${user.name})`,
    );
  }

  const staysList = await prisma.stay.findMany({
    orderBy: { createdAt: "asc" },
    select: { id: true, name: true, status: true, pricePerNight: true, location: true },
  });
  console.log("\n=== stays ===");
  for (const stay of staysList) {
    console.log(`${stay.status.padEnd(10)} ${stay.pricePerNight} THB  ${stay.name} — ${stay.location} (${stay.id})`);
  }

  const bookingList = await prisma.booking.findMany({
    orderBy: { createdAt: "asc" },
    take: 50,
    select: {
      ref: true,
      type: true,
      status: true,
      paymentStatus: true,
      totalPrice: true,
      createdAt: true,
      user: { select: { email: true } },
      stay: { select: { name: true } },
    },
  });
  console.log("\n=== bookings (first 50) ===");
  for (const booking of bookingList) {
    console.log(
      `${booking.createdAt.toISOString().slice(0, 10)}  ${booking.ref}  ${booking.type}  ${booking.status}/${booking.paymentStatus}  ${booking.totalPrice} THB  ${booking.user.email}  ${booking.stay?.name ?? ""}`,
    );
  }

  await prisma.$disconnect();
}

void main();
