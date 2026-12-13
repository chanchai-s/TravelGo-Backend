import "dotenv/config";
import prisma from "../src/lib/prismaClient";

/**
 * ลบข้อมูลทดสอบออกจากฐานข้อมูล
 *
 * ค่าเริ่มต้นเป็น dry-run (ดูรายการเฉย ๆ)
 *   npm run cleanup:test
 * ลบจริง
 *   npm run cleanup:test -- --apply
 * ลบประกาศทดสอบ (เช่น "Payment Test Stay") ด้วย
 *   npm run cleanup:test -- --apply --include-stays
 *
 * หลักความปลอดภัย
 * - ลบเฉพาะอีเมลทดสอบที่รู้จัก (@example.com, @travel.test, smoke.*)
 * - ไม่แตะบัญชีที่สมัครผ่าน LINE (@social.local) หรืออีเมลจริง
 * - บัญชีที่เป็นเจ้าของประกาศจะถูกข้าม เว้นแต่สั่ง --include-stays
 * - ตั้ง CLEANUP_KEEP_EMAILS=a@b.com,c@d.com เพื่อกันรายชื่อเพิ่ม
 */

const APPLY = process.argv.includes("--apply");
const INCLUDE_STAYS = process.argv.includes("--include-stays");

const TEST_EMAIL_PATTERNS: RegExp[] = [
  /@example\.com$/i,
  /@travel\.test$/i,
  /^smoke[.\-]/i,
];

const TEST_STAY_NAME = /(test|demo|sample|mock)/i;

function isTestEmail(email: string): boolean {
  const keep = (process.env.CLEANUP_KEEP_EMAILS ?? "")
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
  const value = email.toLowerCase();
  if (keep.includes(value)) return false;
  return TEST_EMAIL_PATTERNS.some((pattern) => pattern.test(value));
}

async function main() {
  const allUsers = await prisma.user.findMany({
    select: {
      id: true,
      email: true,
      name: true,
      role: true,
      createdAt: true,
      hostProfile: {
        select: {
          id: true,
          stays: { select: { id: true, name: true, status: true } },
        },
      },
    },
    orderBy: { createdAt: "asc" },
  });

  const candidates = allUsers.filter((user) => isTestEmail(user.email));

  const protectedUsers = candidates.filter(
    (user) => (user.hostProfile?.stays?.length ?? 0) > 0,
  );
  const deletingUsers = INCLUDE_STAYS
    ? candidates
    : candidates.filter((user) => (user.hostProfile?.stays?.length ?? 0) === 0);
  const deletingUserIds = deletingUsers.map((user) => user.id);

  const testStays = INCLUDE_STAYS
    ? (
        await prisma.stay.findMany({
          where: {
            hostId: {
              in: candidates
                .map((user) => user.hostProfile?.id)
                .filter((id): id is string => Boolean(id)),
            },
          },
          select: { id: true, name: true, status: true, hostId: true },
        })
      ).filter((stay) => TEST_STAY_NAME.test(stay.name))
    : [];
  const testStayIds = testStays.map((stay) => stay.id);

  const [bookingCount, rideJobCount, reviewCount] = await Promise.all([
    prisma.booking.count({ where: { userId: { in: deletingUserIds } } }),
    prisma.rideJob.count({
      where: {
        OR: [{ riderId: { in: deletingUserIds } }, { driverId: { in: deletingUserIds } }],
      },
    }),
    prisma.review.count({ where: { userId: { in: deletingUserIds } } }),
  ]);

  console.log("=== WanderGo cleanup test data ===");
  console.log(`mode: ${APPLY ? "APPLY (ลบจริง)" : "DRY-RUN (ยังไม่ลบ)"}${INCLUDE_STAYS ? " + include-stays" : ""}`);
  console.log(`\nบัญชีทดสอบที่พบ: ${candidates.length}`);
  for (const user of candidates) {
    const stays = user.hostProfile?.stays?.length ?? 0;
    console.log(
      `  - ${user.email} (${user.name}, ${user.role})${stays > 0 ? `  [เจ้าของประกาศ ${stays} รายการ]` : ""}`,
    );
  }

  if (protectedUsers.length > 0 && !INCLUDE_STAYS) {
    console.log(`\nข้ามบัญชีเจ้าของประกาศ (ใช้ --include-stays เพื่อลบพร้อมประกาศ): ${protectedUsers.length}`);
    for (const user of protectedUsers) {
      console.log(`  - ${user.email}`);
    }
  }

  if (INCLUDE_STAYS) {
    console.log(`\nประกาศทดสอบที่จะลบ: ${testStays.length}`);
    for (const stay of testStays) {
      console.log(`  - ${stay.name} (${stay.status}) ${stay.id}`);
    }
  }

  console.log(`\nข้อมูลที่จะลบ:`);
  console.log(`  bookings: ${bookingCount}`);
  console.log(`  ride jobs: ${rideJobCount}`);
  console.log(`  reviews: ${reviewCount}`);
  console.log(`  users: ${deletingUsers.length}`);

  if (!APPLY) {
    console.log("\nยังไม่มีการลบข้อมูล — ตรวจรายการแล้วรันซ้ำด้วย --apply");
    await prisma.$disconnect();
    return;
  }

  if (deletingUsers.length === 0 && testStayIds.length === 0) {
    console.log("\nไม่มีข้อมูลให้ลบ");
    await prisma.$disconnect();
    return;
  }

  // 1) ลบประกาศทดสอบ (ต้องลบการจองที่อ้างถึงก่อน)
  if (testStayIds.length > 0) {
    await prisma.booking.deleteMany({ where: { stayId: { in: testStayIds } } });
    await prisma.review.deleteMany({ where: { stayId: { in: testStayIds } } });
    await prisma.stay.deleteMany({ where: { id: { in: testStayIds } } });
    console.log(`ลบประกาศทดสอบ ${testStayIds.length} รายการ`);
  }

  // 2) ลบข้อมูลลูกของบัญชีทดสอบตามลำดับ FK
  await prisma.rideJob.deleteMany({
    where: {
      OR: [{ riderId: { in: deletingUserIds } }, { driverId: { in: deletingUserIds } }],
    },
  });
  await prisma.review.deleteMany({ where: { userId: { in: deletingUserIds } } });
  await prisma.comment.deleteMany({ where: { userId: { in: deletingUserIds } } });
  await prisma.like.deleteMany({ where: { userId: { in: deletingUserIds } } });
  await prisma.follow.deleteMany({
    where: {
      OR: [
        { followerId: { in: deletingUserIds } },
        { creatorId: { in: deletingUserIds } },
      ],
    },
  });
  await prisma.savedItem.deleteMany({ where: { userId: { in: deletingUserIds } } });
  await prisma.tripPlan.deleteMany({ where: { userId: { in: deletingUserIds } } });
  await prisma.userPostLike.deleteMany({
    where: {
      OR: [
        { userId: { in: deletingUserIds } },
        { post: { userId: { in: deletingUserIds } } },
      ],
    },
  });
  await prisma.mediaLike.deleteMany({
    where: {
      OR: [
        { userId: { in: deletingUserIds } },
        { post: { userId: { in: deletingUserIds } } },
      ],
    },
  });
  await prisma.mediaComment.deleteMany({
    where: {
      OR: [
        { userId: { in: deletingUserIds } },
        { post: { userId: { in: deletingUserIds } } },
      ],
    },
  });
  await prisma.userPost.deleteMany({ where: { userId: { in: deletingUserIds } } });
  await prisma.media.deleteMany({ where: { userId: { in: deletingUserIds } } });
  await prisma.driverProfile.deleteMany({ where: { userId: { in: deletingUserIds } } });
  await prisma.hostStaff.deleteMany({ where: { userId: { in: deletingUserIds } } });
  await prisma.booking.deleteMany({ where: { userId: { in: deletingUserIds } } });

  // 3) ลบบัญชี (ลบทีละคนเพื่อให้เห็นว่าคนไหนติด FK)
  let deleted = 0;
  for (const user of deletingUsers) {
    try {
      await prisma.user.delete({ where: { id: user.id } });
      deleted += 1;
    } catch (error: any) {
      console.error(`ลบ ${user.email} ไม่สำเร็จ: ${error?.message ?? error}`);
    }
  }

  console.log(`\nลบบัญชีสำเร็จ ${deleted}/${deletingUsers.length}`);
  await prisma.$disconnect();
}

void main();
