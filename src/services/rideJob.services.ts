import prisma from "../lib/prismaClient";
import {
  estimateDurationMin,
  getParcelSizeFee,
  getRideSettings,
  makeOtp,
  makeRideRef,
  quoteRideFare,
  type RideServiceType,
} from "../lib/ridePricing";
import { quoteRideService, text } from "./rideFare.services";
import { emitToAdmins, emitToJob, emitToUser } from "../lib/rideRealtime";
import { refundRidePrepayPayment } from "./ridePayment.services";

/**
 * เธงเธเธเธฃเธเธตเธงเธดเธ•เธเธญเธเธเธฒเธ ride / parcel / logistics
 * REQUESTED โ’ SEARCHING โ’ ACCEPTED โ’ ARRIVING โ’ ARRIVED โ’ IN_PROGRESS โ’ COMPLETED
 *                                  โ CANCELLED / EXPIRED
 */

export const ACTIVE_RIDE_STATUSES = ["ACCEPTED", "ARRIVING", "ARRIVED", "IN_PROGRESS"] as const;

const JOB_INCLUDE = {
  tier: true,
  rider: { select: { id: true, name: true, phone: true } },
  driver: { select: { id: true, name: true, phone: true } },
  addons: true,
  parcel: true,
  payments: { orderBy: { createdAt: "asc" as const } },
  earning: true,
  rating: true,
  statusLogs: { orderBy: { createdAt: "asc" as const } },
};

type Viewer = { userId: string; role?: string | null };

const PAYMENT_METHODS = ["CARD", "PROMPTPAY", "WALLET", "CASH", "TRANSFER"] as const;
type PaymentMethod = (typeof PAYMENT_METHODS)[number];

function parsePaymentMethod(value: unknown, fallback: PaymentMethod): PaymentMethod {
  const method = text(value).toUpperCase() as PaymentMethod;
  return PAYMENT_METHODS.includes(method) ? method : fallback;
}

function parseTiming(value: unknown): "PREPAY" | "POSTPAY" {
  const timing = text(value).toUpperCase();
  if (timing !== "PREPAY" && timing !== "POSTPAY") {
    throw new Error("เธ•เนเธญเธเน€เธฅเธทเธญเธเธงเธดเธเธตเธเธณเธฃเธฐเน€เธเธดเธ (เธเนเธฒเธขเธฅเนเธงเธเธซเธเนเธฒ / เธเนเธฒเธขเธเธฑเธเธเธเธเธฑเธ)");
  }
  return timing;
}

function isActiveStatus(status: string): boolean {
  return (ACTIVE_RIDE_STATUSES as readonly string[]).includes(status);
}

async function loadJob(jobId: string) {
  const job = await prisma.rideJob.findUnique({
    where: { id: text(jobId) },
    include: JOB_INCLUDE,
  });
  if (!job) {
    throw new Error("เนเธกเนเธเธเธเธฒเธเธเธตเน");
  }
  return job;
}

function assertCanView(job: { riderId: string; driverId: string | null }, viewer: Viewer) {
  if (viewer.role === "ADMIN") {
    return;
  }
  if (viewer.userId === "" || (job.riderId !== viewer.userId && job.driverId !== viewer.userId)) {
    throw new Error("เนเธกเนเธกเธตเธชเธดเธ—เธเธดเนเธ”เธนเธเธฒเธเธเธตเน");
  }
}

/** เธเนเธญเธเน€เธเธญเธฃเนเนเธ—เธฃเธเธญเธเธญเธตเธเธเนเธฒเธขเธเธเธเธงเนเธฒเธเธฒเธเธเธฐเธ–เธนเธเธฃเธฑเธ (เธเธฑเธเธเธฒเธฃเธ•เธดเธ”เธ•เนเธญเธเธญเธเธฃเธฐเธเธ) */
function maskPhones(job: any, viewer: Viewer) {
  const accepted = ["ACCEPTED", "ARRIVING", "ARRIVED", "IN_PROGRESS", "COMPLETED"].includes(job.status);
  if (accepted || viewer.role === "ADMIN") {
    return job;
  }
  return {
    ...job,
    rider: job.rider ? { ...job.rider, phone: null } : job.rider,
    driver: job.driver ? { ...job.driver, phone: null } : job.driver,
  };
}

/** เธเธธเนเธกเธ—เธตเนเธเธ”เนเธ”เนเธเธญเธเธเธนเนเธ”เธนเนเธ•เนเธฅเธฐเธเธ โ€” เนเธซเน front เนเธเนเธ•เธฑเธ”เธชเธดเธเนเธเนเธ”เธขเนเธกเนเธ•เนเธญเธเน€เธ”เธฒ state เน€เธญเธ */
function actionsFor(job: any, viewer: Viewer): string[] {
  const actions: string[] = [];
  if (viewer.userId === job.riderId) {
    if (!["IN_PROGRESS", "COMPLETED", "CANCELLED", "EXPIRED"].includes(job.status)) {
      actions.push("CANCEL");
    }
    if (job.paymentTiming === "PREPAY" && job.paymentStatus !== "PAID" && job.status !== "CANCELLED") {
      actions.push("PAY");
    }
    if (job.status === "COMPLETED" && !job.rating) {
      actions.push("RATE");
    }
    if (!["COMPLETED", "CANCELLED", "EXPIRED"].includes(job.status)) {
      actions.push("SOS", "CHAT");
    }
  }
  if (viewer.userId === job.driverId) {
    if (["ACCEPTED", "ARRIVING"].includes(job.status)) {
      actions.push("ARRIVE", "CANCEL", "CHAT");
    }
    if (job.status === "ARRIVED" || (job.status === "ACCEPTED" && job.serviceType === "RIDE")) {
      actions.push("START");
    }
    if (job.status === "IN_PROGRESS") {
      actions.push(job.serviceType === "RIDE" ? "COMPLETE" : "CONFIRM_DELIVERY", "CHAT");
    }
    if (job.paymentTiming === "POSTPAY" && job.paymentStatus !== "PAID" && job.status === "COMPLETED") {
      actions.push("COLLECT_PAYMENT");
    }
  }
  if (viewer.role === "ADMIN" && !["COMPLETED", "CANCELLED", "EXPIRED"].includes(job.status)) {
    actions.push("CANCEL");
  }
  return actions;
}

async function logStatus(
  tx: any,
  jobId: string,
  fromStatus: string | null,
  toStatus: string,
  byUserId: string | null,
  note?: string | null,
) {
  await tx.rideStatusLog.create({
    data: {
      jobId,
      fromStatus: fromStatus as any,
      toStatus: toStatus as any,
      byUserId,
      note: note ?? null,
    },
  });
}

// ---------- เธซเธกเธ”เน€เธงเธฅเธฒเธซเธฒเธเธเธเธฑเธ ----------

/** เธเธฒเธเธ—เธตเนเธขเธฑเธ SEARCHING เน€เธเธดเธ TTL โ’ EXPIRED (เธเธทเธเน€เธเธดเธเธ–เนเธฒเธเนเธฒเธขเธฅเนเธงเธเธซเธเนเธฒเนเธฅเนเธง) */
export async function expireStaleRideJobs(): Promise<number> {
  const settings = await getRideSettings();
  const cutoff = new Date(Date.now() - settings.requestTtlMinutes * 60 * 1000);

  const stale = await prisma.rideJob.findMany({
    where: { status: "SEARCHING" as any, requestedAt: { lt: cutoff } },
    select: { id: true, paymentTiming: true, paymentStatus: true },
  });
  if (stale.length === 0) {
    return 0;
  }

  await prisma.$transaction(async (tx) => {
    for (const job of stale) {
      await tx.rideJob.update({
        where: { id: job.id },
        data: {
          status: "EXPIRED" as any,
          ...(job.paymentTiming === "PREPAY" && job.paymentStatus === "PAID"
            ? { paymentStatus: "REFUNDED" as any }
            : {}),
        },
      });
      if (job.paymentTiming === "PREPAY" && job.paymentStatus === "PAID") {
        await tx.ridePayment.updateMany({
          where: { jobId: job.id, status: "PAID" as any },
          data: { status: "REFUNDED" as any },
        });
      }
      await tx.rideStatusLog.create({
        data: {
          jobId: job.id,
          fromStatus: "SEARCHING" as any,
          toStatus: "EXPIRED" as any,
          note: "เธซเธกเธ”เน€เธงเธฅเธฒเธซเธฒเธเธเธเธฑเธ",
        },
      });
    }
  });

  for (const job of stale) {
    emitToJob(job.id, "job:status", { jobId: job.id, status: "EXPIRED" });
  }
  return stale.length;
}

// ---------- เธเธนเนเนเธ”เธขเธชเธฒเธฃเธชเธฃเนเธฒเธเธเธฒเธ ----------

export async function createRideJobService(riderId: string, input: any) {
  if (riderId === "") {
    throw new Error("เธ•เนเธญเธเน€เธเนเธฒเธชเธนเนเธฃเธฐเธเธเธเนเธญเธเน€เธฃเธตเธขเธเนเธเนเธเธฃเธดเธเธฒเธฃ");
  }

  const quote = await quoteRideService(input);
  const timing = parseTiming(input.paymentTiming ?? input.timing ?? "PREPAY");
  const method = parsePaymentMethod(
    input.paymentMethod,
    timing === "PREPAY" ? "PROMPTPAY" : "CASH",
  );

  if (timing === "PREPAY" && ["CASH", "TRANSFER"].includes(method)) {
    throw new Error("เธเนเธฒเธขเธฅเนเธงเธเธซเธเนเธฒเธ•เนเธญเธเนเธเนเธเธฑเธ•เธฃ / PromptPay / Wallet");
  }
  if (timing === "POSTPAY" && ["CARD", "PROMPTPAY", "WALLET"].includes(method)) {
    throw new Error("เธเนเธฒเธขเธเธฑเธเธเธเธเธฑเธเธ•เนเธญเธเนเธเนเน€เธเธดเธเธชเธ”เธซเธฃเธทเธญเนเธญเธเน€เธเธดเธ");
  }

  // เธเธฑเธเน€เธฃเธตเธขเธเธเนเธญเธเนเธเธเธฃเธดเธเธฒเธฃเน€เธ”เธตเธขเธงเธเธฑเธ
  const activeJob = await prisma.rideJob.findFirst({
    where: {
      riderId,
      serviceType: quote.serviceType,
      status: { in: ["REQUESTED", "SEARCHING", ...ACTIVE_RIDE_STATUSES] as any },
    },
    select: { id: true, ref: true },
  });
  if (activeJob) {
    throw new Error(`เธเธธเธ“เธกเธตเธเธฒเธเธ—เธตเนเธขเธฑเธเนเธกเนเธเธเธญเธขเธนเนเนเธฅเนเธง (${activeJob.ref})`);
  }

  const settings = await getRideSettings();
  const expiresAt = new Date(Date.now() + settings.requestTtlMinutes * 60 * 1000);
  const commissionRate = quote.commissionRate;

  const job = await prisma.$transaction(async (tx) => {
    const created = await tx.rideJob.create({
      data: {
        ref: makeRideRef(),
        riderId,
        serviceType: quote.serviceType as any,
        tierCode: quote.tier.code,
        status: "SEARCHING" as any,
        passengerCount: quote.passengerCount,
        pickupLat: quote.pickup.lat,
        pickupLng: quote.pickup.lng,
        pickupAddress: quote.pickup.address,
        dropoffLat: quote.dropoff.lat,
        dropoffLng: quote.dropoff.lng,
        dropoffAddress: quote.dropoff.address,
        distanceKm: quote.distanceKm,
        durationMin: quote.durationMin,
        baseFare: quote.breakdown.baseFare,
        addonTotal: quote.breakdown.addonTotal,
        vatAmount: quote.breakdown.vatAmount,
        fareEstimate: quote.breakdown.totalFare,
        commissionRate,
        commission: quote.commission,
        netToDriver: quote.netToDriver,
        paymentTiming: timing as any,
        paymentMethod: method as any,
        paymentStatus: "PENDING" as any,
      },
    });

    if (quote.addons.length > 0) {
      await tx.rideAddon.createMany({
        data: quote.addons.map((addon) => ({
          jobId: created.id,
          type: addon.type as any,
          name: addon.name,
          amount: addon.amount,
          qty: addon.qty,
        })),
      });
    }

    if (quote.parcel) {
      await tx.parcelDetail.create({
        data: {
          jobId: created.id,
          weightKg: quote.parcel.weightKg,
          sizeTier: quote.parcel.sizeTier as any,
          isFragile: Boolean(input?.parcel?.isFragile),
          receiverName: text(input?.parcel?.receiverName),
          receiverPhone: text(input?.parcel?.receiverPhone),
          note: text(input?.parcel?.note) || null,
          pickupOtp: makeOtp(),
          deliveryOtp: makeOtp(),
          codAmount: Math.max(0, Math.round(Number(input?.parcel?.codAmount) || 0)),
        },
      });
    }

    if (timing === "PREPAY") {
      await tx.ridePayment.create({
        data: {
          jobId: created.id,
          timing: "PREPAY" as any,
          method: method as any,
          status: "PENDING" as any,
          type: "FARE",
          amount: quote.breakdown.totalFare,
          baseAmount: quote.breakdown.baseAmount,
          vatAmount: quote.breakdown.vatAmount,
        },
      });
    }

    await logStatus(tx, created.id, "REQUESTED", "SEARCHING", riderId, "เธชเนเธเธเธณเธเธญเน€เธเนเธฒเธฃเธฐเธเธ");
    return created;
  });

  const full = await getRideJobService(job.id, { userId: riderId, role: "USER" });
  emitToUser(riderId, "job:created", { jobId: job.id, ref: job.ref });
  return { ...full, expiresAt: expiresAt.toISOString() };
}

// ---------- เธญเนเธฒเธเธเธฒเธ ----------

export async function getRideJobService(jobId: string, viewer: Viewer) {
  const job = await loadJob(jobId);
  assertCanView(job, viewer);

  // เธเธดเธเธฑเธ”เธฅเนเธฒเธชเธธเธ” + เธฃเธ–เธเธญเธเธเธเธเธฑเธ (เนเธซเนเธซเธเนเธฒ tracking เนเธเนเธเนเธญเธ socket เธ•เนเธญเนเธ”เน)
  let tracking: any = null;
  let vehicle: any = null;
  if (["ACCEPTED", "ARRIVING", "ARRIVED", "IN_PROGRESS"].includes(job.status)) {
    const [location, driverVehicle] = await Promise.all([
      prisma.driverLocation.findFirst({
        where: { jobId: job.id },
        orderBy: { recordedAt: "desc" },
      }),
      job.driverId
        ? prisma.driverVehicle.findFirst({
            where: { userId: job.driverId, isActive: true },
            orderBy: { createdAt: "desc" },
          })
        : Promise.resolve(null),
    ]);
    tracking = location;
    vehicle = driverVehicle;
  }

  return {
    ...maskPhones(job, viewer),
    tracking,
    vehicle,
    actions: actionsFor(job, viewer),
  };
}

type ListOptions = {
  status?: string;
  serviceType?: string;
  page?: number;
  size?: number;
};

function pagination(options: ListOptions) {
  const page = Math.max(1, Number(options.page) || 1);
  const size = Math.min(50, Math.max(1, Number(options.size) || 20));
  return { page, size, skip: (page - 1) * size };
}

export async function listRiderJobsService(riderId: string, options: ListOptions) {
  const { page, size, skip } = pagination(options);
  const status = text(options.status).toUpperCase();
  const serviceType = text(options.serviceType).toUpperCase();

  const where = {
    riderId,
    ...(status && status !== "ALL" ? { status: status as any } : {}),
    ...(serviceType && serviceType !== "ALL" ? { serviceType: serviceType as any } : {}),
  };

  const [items, total] = await Promise.all([
    prisma.rideJob.findMany({
      where,
      include: {
        tier: { select: { code: true, name: true, vehicleType: true, imageUrl: true } },
        driver: { select: { id: true, name: true, phone: true } },
        rating: true,
      },
      orderBy: { requestedAt: "desc" },
      skip,
      take: size,
    }),
    prisma.rideJob.count({ where }),
  ]);

  return { items, total, page, size };
}

export async function listAdminJobsService(options: ListOptions) {
  const { page, size, skip } = pagination(options);
  const status = text(options.status).toUpperCase();
  const serviceType = text(options.serviceType).toUpperCase();

  const where = {
    ...(status && status !== "ALL" ? { status: status as any } : {}),
    ...(serviceType && serviceType !== "ALL" ? { serviceType: serviceType as any } : {}),
  };

  const [items, total] = await Promise.all([
    prisma.rideJob.findMany({
      where,
      include: {
        tier: { select: { code: true, name: true } },
        rider: { select: { id: true, name: true, phone: true } },
        driver: { select: { id: true, name: true, phone: true } },
        sosEvents: { where: { status: { in: ["OPEN", "ACK"] as any } } },
      },
      orderBy: { requestedAt: "desc" },
      skip,
      take: size,
    }),
    prisma.rideJob.count({ where }),
  ]);

  return { items, total, page, size };
}

// ---------- เธขเธเน€เธฅเธดเธ ----------

export async function cancelRideJobService(jobId: string, viewer: Viewer, reasonInput?: string) {
  const job = await loadJob(jobId);
  const reason = text(reasonInput);

  if (["COMPLETED", "CANCELLED", "EXPIRED"].includes(job.status)) {
    throw new Error("เธเธฒเธเธเธตเนเธเธเนเธฅเนเธง เธขเธเน€เธฅเธดเธเนเธกเนเนเธ”เน");
  }

  const isAdmin = viewer.role === "ADMIN";
  const isRider = job.riderId === viewer.userId;
  const isDriver = job.driverId === viewer.userId;

  if (!isAdmin && !isRider && !isDriver) {
    throw new Error("เนเธกเนเธกเธตเธชเธดเธ—เธเธดเนเธขเธเน€เธฅเธดเธเธเธฒเธเธเธตเน");
  }

  if (isRider && ["IN_PROGRESS"].includes(job.status)) {
    throw new Error("เน€เธฃเธดเนเธกเน€เธ”เธดเธเธ—เธฒเธเนเธฅเนเธง เธเธฃเธธเธ“เธฒเธ•เธดเธ”เธ•เนเธญเธเนเธฒเธขเธเธฃเธดเธเธฒเธฃ");
  }
  if (isDriver) {
    if (!["ACCEPTED", "ARRIVING"].includes(job.status)) {
      throw new Error("เธขเธเน€เธฅเธดเธเนเธ”เนเธเนเธญเธเธ–เธถเธเธเธธเธ”เธฃเธฑเธเน€เธ—เนเธฒเธเธฑเนเธ");
    }
    if (reason === "") {
      throw new Error("เธเธฃเธธเธ“เธฒเธฃเธฐเธเธธเน€เธซเธ•เธธเธเธฅเธ—เธตเนเธขเธเน€เธฅเธดเธ");
    }
  }

  const cancelBy = isAdmin ? "ADMIN" : isDriver ? "DRIVER" : "RIDER";

  // เธเนเธฒเธขเธฅเนเธงเธเธซเธเนเธฒเนเธฅเนเธง = เธ•เนเธญเธเธเธทเธเน€เธเธดเธเธเธฃเธดเธเธเนเธญเธ เธ–เนเธฒเธเธทเธเนเธกเนเธชเธณเน€เธฃเนเธเธซเนเธฒเธกเธขเธเน€เธฅเธดเธ (เธเธฑเธเน€เธเธดเธเธเนเธฒเธ)
  if (job.paymentTiming === "PREPAY" && job.paymentStatus === "PAID") {
    await refundRidePrepayPayment(job.id);
  }

  const result = await prisma.$transaction(async (tx) => {
    await tx.rideJob.update({
      where: { id: job.id },
      data: {
        status: "CANCELLED" as any,
        cancelledAt: new Date(),
        cancelReason: reason || null,
        cancelBy,
      },
    });

    // เธเธทเธเน€เธเธดเธเธเธฒเธเธ—เธตเนเธเนเธฒเธขเธฅเนเธงเธเธซเธเนเธฒเนเธฅเนเธง
    if (job.paymentTiming === "PREPAY" && job.paymentStatus === "PAID") {
      await tx.ridePayment.updateMany({
        where: { jobId: job.id, status: "PAID" as any },
        data: { status: "REFUNDED" as any },
      });
      await tx.rideJob.update({
        where: { id: job.id },
        data: { paymentStatus: "REFUNDED" as any },
      });
    }

    await logStatus(tx, job.id, job.status, "CANCELLED", viewer.userId || null, reason || null);
    return tx.rideJob.findUnique({ where: { id: job.id }, include: JOB_INCLUDE });
  });

  if (job.driverId) {
    emitToUser(job.driverId, "job:cancelled", { jobId: job.id, reason, by: cancelBy });
  }
  emitToUser(job.riderId, "job:cancelled", { jobId: job.id, reason, by: cancelBy });
  emitToJob(job.id, "job:status", { jobId: job.id, status: "CANCELLED", reason });

  return result;
}

// ---------- เนเธซเนเธเธฐเนเธเธ ----------

export async function rateRideJobService(jobId: string, riderId: string, input: any) {
  const job = await loadJob(jobId);
  if (job.riderId !== riderId) {
    throw new Error("เนเธซเนเธเธฐเนเธเธเนเธ”เนเน€เธเธเธฒเธฐเธเธฒเธเธเธญเธเธเธธเธ“");
  }
  if (job.status !== "COMPLETED") {
    throw new Error("เนเธซเนเธเธฐเนเธเธเนเธ”เนเธซเธฅเธฑเธเธเธเธเธฒเธเนเธฅเนเธง");
  }
  if (job.rating) {
    throw new Error("เนเธซเนเธเธฐเนเธเธเธเธฒเธเธเธตเนเนเธฅเนเธง");
  }
  if (!job.driverId) {
    throw new Error("เธเธฒเธเธเธตเนเธขเธฑเธเนเธกเนเธกเธตเธเธเธเธฑเธ");
  }

  const stars = Math.round(Number(input?.stars));
  if (!Number.isFinite(stars) || stars < 1 || stars > 5) {
    throw new Error("เธเธฐเนเธเธเธ•เนเธญเธเธญเธขเธนเนเธฃเธฐเธซเธงเนเธฒเธ 1โ€“5 เธ”เธฒเธง");
  }

  const rating = await prisma.$transaction(async (tx) => {
    const created = await tx.rideRating.create({
      data: {
        jobId: job.id,
        riderId,
        driverId: job.driverId as string,
        stars,
        text: text(input?.text) || null,
      },
    });

    const aggregate = await tx.rideRating.aggregate({
      where: { driverId: job.driverId as string },
      _avg: { stars: true },
      _count: { _all: true },
    });

    await tx.driverProfile.updateMany({
      where: { userId: job.driverId as string },
      data: { rating: Math.round((aggregate._avg.stars ?? 5) * 100) / 100 },
    });

    return created;
  });

  emitToUser(job.driverId, "job:rating", {
    jobId: job.id,
    stars,
    average: rating.stars,
  });
  return rating;
}

// ---------- เธเธฑเนเธเธเธเธเธฑเธ: เธเธฒเธเธ—เธตเนเธฃเธฑเธเนเธ”เน ----------

type DriverLike = {
  userId: string;
  status: string;
  isOnline: boolean;
  tierCodes: unknown;
  lastLat: number | null;
  lastLng: number | null;
};

async function requireVerifiedDriver(userId: string): Promise<any> {
  const driver = await prisma.driverProfile.findUnique({
    where: { userId },
    include: { user: { select: { id: true, name: true, phone: true } } },
  });
  if (!driver) {
    throw new Error("เธ•เนเธญเธเธชเธกเธฑเธเธฃเน€เธเนเธเธเธเธเธฑเธเธเนเธญเธ");
  }
  if (driver.status !== "VERIFIED") {
    throw new Error("เธเธฑเธเธเธตเธเธเธเธฑเธเธขเธฑเธเนเธกเนเธเนเธฒเธเธเธฒเธฃเธขเธทเธเธขเธฑเธ");
  }
  return driver;
}

function tierCodesOf(driver: DriverLike): string[] {
  return Array.isArray(driver.tierCodes) ? (driver.tierCodes as string[]) : [];
}

export async function listAvailableJobsService(driverId: string, serviceTypeInput?: string) {
  const driver = await requireVerifiedDriver(driverId);
  if (!driver.isOnline) {
    throw new Error("เธเธฃเธธเธ“เธฒเน€เธเธดเธ”เธฃเธฑเธเธเธฒเธเธเนเธญเธ");
  }

  const serviceType = text(serviceTypeInput).toUpperCase() as RideServiceType;
  const tierCodes = tierCodesOf(driver as unknown as DriverLike);
  const settings = await getRideSettings();

  const jobs = await prisma.rideJob.findMany({
    where: {
      status: "SEARCHING" as any,
      ...(serviceType ? { serviceType: serviceType as any } : {}),
      ...(tierCodes.length > 0 ? { tierCode: { in: tierCodes } } : {}),
      driverId: null,
      OR: [{ paymentTiming: "POSTPAY" as any }, { paymentStatus: "PAID" as any }],
    },
    include: {
      tier: true,
      rider: { select: { id: true, name: true, phone: true } },
      parcel: true,
      addons: true,
    },
    orderBy: { requestedAt: "asc" },
    take: 50,
  });

  return jobs
    .map((job) => {
      let pickupDistanceKm: number | null = null;
      if (driver.lastLat !== null && driver.lastLng !== null) {
        const dLat = (job.pickupLat - driver.lastLat) * 111;
        const dLng = (job.pickupLng - driver.lastLng) * 111 * Math.cos((driver.lastLat * Math.PI) / 180);
        pickupDistanceKm = Math.round(Math.sqrt(dLat * dLat + dLng * dLng) * 10) / 10;
      }
      return {
        ...job,
        pickupDistanceKm,
        // เนเธกเนเธชเนเธเน€เธเธญเธฃเนเธเธนเนเนเธ”เธขเธชเธฒเธฃเธเนเธญเธเธฃเธฑเธเธเธฒเธ
        rider: { ...job.rider, phone: null },
      };
    })
    .filter((job) => {
      if (job.pickupDistanceKm === null) {
        return true;
      }
      return job.pickupDistanceKm <= settings.searchRadiusKm;
    })
    .sort((a, b) => (a.pickupDistanceKm ?? 999) - (b.pickupDistanceKm ?? 999));
}

// ---------- เธเธฑเนเธเธเธเธเธฑเธ: เธฃเธฑเธเธเธฒเธ / เธ–เธถเธเธเธธเธ”เธฃเธฑเธ / เน€เธฃเธดเนเธก / เธเธ ----------

export async function acceptRideJobService(driverId: string, jobId: string) {
  const driver = await requireVerifiedDriver(driverId);
  if (!driver.isOnline) {
    throw new Error("เธเธฃเธธเธ“เธฒเน€เธเธดเธ”เธฃเธฑเธเธเธฒเธเธเนเธญเธ");
  }

  const job = await loadJob(jobId);
  if (job.status !== "SEARCHING") {
    throw new Error("เธเธฒเธเธเธตเนเธ–เธนเธเธฃเธฑเธเนเธเนเธฅเนเธงเธซเธฃเธทเธญเธเธดเธ”เธฃเธฑเธ");
  }
  if (job.paymentTiming === "PREPAY" && job.paymentStatus !== "PAID") {
    throw new Error("เธเธนเนเนเธ”เธขเธชเธฒเธฃเธขเธฑเธเนเธกเนเนเธ”เนเธเธณเธฃเธฐเน€เธเธดเธเธฅเนเธงเธเธซเธเนเธฒ");
  }
  if (job.riderId === driverId) {
    throw new Error("เธฃเธฑเธเธเธฒเธเธเธญเธเธ•เธฑเธงเน€เธญเธเนเธกเนเนเธ”เน");
  }

  const tierCodes = tierCodesOf(driver as unknown as DriverLike);
  if (tierCodes.length > 0 && !tierCodes.includes(job.tierCode)) {
    throw new Error("เธเธฑเนเธเธฃเธฒเธเธฒเธเธตเนเธขเธฑเธเนเธกเนเนเธ”เนเธฃเธฑเธเธญเธเธธเธกเธฑเธ•เธดเนเธซเนเธเธฑเธ");
  }

  const activeJob = await prisma.rideJob.findFirst({
    where: { driverId, status: { in: [...ACTIVE_RIDE_STATUSES] as any } },
    select: { id: true, ref: true },
  });
  if (activeJob) {
    throw new Error(`เธเธธเธ“เธกเธตเธเธฒเธเธ—เธตเนเธขเธฑเธเนเธกเนเธเธเธญเธขเธนเนเนเธฅเนเธง (${activeJob.ref})`);
  }

  // update เนเธเธเธกเธตเน€เธเธทเนเธญเธเนเธ status เน€เธ”เธดเธก เน€เธเธทเนเธญเธเธฑเธเธชเธญเธเธเธเธฃเธฑเธเธเธฒเธเน€เธ”เธตเธขเธงเธเธฑเธเธเธฃเนเธญเธกเธเธฑเธ
  const updated = await prisma.$transaction(async (tx) => {
    const result = await tx.rideJob.updateMany({
      where: { id: job.id, status: "SEARCHING" as any, driverId: null },
      data: {
        driverId,
        status: "ACCEPTED" as any,
        acceptedAt: new Date(),
      },
    });
    if (result.count === 0) {
      throw new Error("เธเธฒเธเธเธตเนเธ–เธนเธเธฃเธฑเธเนเธเนเธฅเนเธง");
    }
    await logStatus(tx, job.id, "SEARCHING", "ACCEPTED", driverId, null);
    return tx.rideJob.findUnique({ where: { id: job.id }, include: JOB_INCLUDE });
  });

  emitToUser(job.riderId, "job:accepted", {
    jobId: job.id,
    driver: { id: driverId, name: driver.user?.name ?? null, phone: driver.user?.phone ?? null },
  });
  emitToJob(job.id, "job:status", { jobId: job.id, status: "ACCEPTED" });
  return updated;
}

export async function arriveRideJobService(driverId: string, jobId: string) {
  const job = await loadJob(jobId);
  if (job.driverId !== driverId) {
    throw new Error("เนเธกเนเนเธเนเธเธเธเธฑเธเธเธญเธเธเธฒเธเธเธตเน");
  }
  if (!["ACCEPTED", "ARRIVING"].includes(job.status)) {
    throw new Error("เธชเธ–เธฒเธเธฐเธเธฒเธเนเธกเนเธญเธขเธนเนเนเธเธเธฑเนเธเธ•เธญเธเน€เธ”เธดเธเธ—เธฒเธเนเธเธฃเธฑเธ");
  }

  const updated = await prisma.$transaction(async (tx) => {
    await tx.rideJob.update({
      where: { id: job.id },
      data: { status: "ARRIVED" as any, arrivedAt: new Date() },
    });
    await logStatus(tx, job.id, job.status, "ARRIVED", driverId, null);
    return tx.rideJob.findUnique({ where: { id: job.id }, include: JOB_INCLUDE });
  });

  emitToUser(job.riderId, "job:arrived", { jobId: job.id, at: new Date().toISOString() });
  emitToJob(job.id, "job:status", { jobId: job.id, status: "ARRIVED" });
  return updated;
}

export async function startRideJobService(driverId: string, jobId: string) {
  const job = await loadJob(jobId);
  if (job.driverId !== driverId) {
    throw new Error("เนเธกเนเนเธเนเธเธเธเธฑเธเธเธญเธเธเธฒเธเธเธตเน");
  }
  if (!["ARRIVED", "ACCEPTED"].includes(job.status)) {
    throw new Error("เน€เธฃเธดเนเธกเธเธฒเธเนเธ”เนเธซเธฅเธฑเธเธ–เธถเธเธเธธเธ”เธฃเธฑเธเนเธฅเนเธง");
  }
  if (job.serviceType === "PARCEL" && job.paymentTiming === "PREPAY" && job.paymentStatus !== "PAID") {
    throw new Error("เธเธนเนเนเธ”เธขเธชเธฒเธฃเธขเธฑเธเนเธกเนเนเธ”เนเธเธณเธฃเธฐเน€เธเธดเธเธฅเนเธงเธเธซเธเนเธฒ");
  }

  const updated = await prisma.$transaction(async (tx) => {
    await tx.rideJob.update({
      where: { id: job.id },
      data: { status: "IN_PROGRESS" as any, startedAt: new Date() },
    });
    await logStatus(tx, job.id, job.status, "IN_PROGRESS", driverId, null);
    return tx.rideJob.findUnique({ where: { id: job.id }, include: JOB_INCLUDE });
  });

  emitToUser(job.riderId, "job:started", { jobId: job.id, at: new Date().toISOString() });
  emitToJob(job.id, "job:status", { jobId: job.id, status: "IN_PROGRESS" });
  return updated;
}

type FinishOptions = {
  distanceKm?: unknown;
  durationMin?: unknown;
  proofPhotoUrl?: unknown;
  signatureUrl?: unknown;
  deliveryOtp?: unknown;
  codCollected?: unknown;
};

/** เธเธดเธ”เธฃเธฒเธเธฒเธชเธธเธ”เธ—เนเธฒเธข + เธเธดเธ”เธเธฒเธ + เธญเธญเธ earning (เนเธเนเธ—เธฑเนเธ RIDE เนเธฅเธฐ PARCEL/LOGISTICS) */
async function finishJob(driverId: string, jobId: string, options: FinishOptions) {
  const job = await loadJob(jobId);
  if (job.driverId !== driverId) {
    throw new Error("เนเธกเนเนเธเนเธเธเธเธฑเธเธเธญเธเธเธฒเธเธเธตเน");
  }
  if (job.status !== "IN_PROGRESS") {
    throw new Error("เธเธดเธ”เธเธฒเธเนเธ”เนเธซเธฅเธฑเธเน€เธฃเธดเนเธกเน€เธ”เธดเธเธ—เธฒเธเนเธฅเนเธง");
  }

  // PARCEL / LOGISTICS เธ•เนเธญเธเธขเธทเธเธขเธฑเธ OTP เธเนเธญเธเธเธดเธ”เธเธฒเธ
  if (job.serviceType !== "RIDE") {
    if (!job.parcel) {
      throw new Error("เนเธกเนเธเธเธเนเธญเธกเธนเธฅเธเธฑเธชเธ”เธธ");
    }
    const otp = text(options.deliveryOtp);
    if (otp === "" || otp !== job.parcel.deliveryOtp) {
      throw new Error("OTP เธขเธทเธเธขเธฑเธเธเธฒเธฃเธชเนเธเนเธกเนเธ–เธนเธเธ•เนเธญเธ");
    }
  }

  const extraDistance = Number(options.distanceKm);
  const distanceKm =
    Number.isFinite(extraDistance) && extraDistance > 0 ? extraDistance : job.distanceKm;
  const durationMin =
    Number.isFinite(Number(options.durationMin)) && Number(options.durationMin) > 0
      ? Math.round(Number(options.durationMin))
      : job.durationMin || estimateDurationMin(distanceKm, job.serviceType as RideServiceType);

  const [settings, parcelSizeFee] = await Promise.all([getRideSettings(), getParcelSizeFee()]);
  const quote = quoteRideFare({
    tier: {
      code: job.tier.code,
      serviceType: job.tier.serviceType,
      baseFare: job.tier.baseFare,
      perKm: job.tier.perKm,
      perMin: job.tier.perMin,
      minFare: job.tier.minFare,
      flatFare: job.tier.flatFare,
      includedKm: job.tier.includedKm,
    },
    distanceKm,
    durationMin,
    serviceType: job.serviceType as RideServiceType,
    addons: job.addons.map((addon) => ({ type: addon.type, qty: addon.qty })),
    parcel: job.parcel
      ? { weightKg: job.parcel.weightKg, sizeTier: job.parcel.sizeTier as "S" | "M" | "L" | "XL" }
      : null,
    settings,
    parcelSizeFee,
    commissionRate: job.commissionRate,
  });

  const codAmount = job.parcel?.codAmount ?? 0;
  const codCollected = Boolean(options.codCollected) || codAmount === 0;
  if (codAmount > 0 && !codCollected) {
    throw new Error("เธ•เนเธญเธเน€เธเนเธเน€เธเธดเธเธเธฅเธฒเธขเธ—เธฒเธ (COD) เนเธซเนเธเธฃเธเธเนเธญเธเธเธดเธ”เธเธฒเธ");
  }

  const now = new Date();
  // POSTPAY ปกติต้องให้คนขับกดยืนยันรับเงินแยกอีกขั้น (collect-payment)
  // ยกเว้นงานเก็บเงินปลายทาง (COD) ที่ยืนยันตอนส่งมอบแล้วว่าได้รับเงินจริง
  const driverAlreadyHasCash = job.paymentTiming === "POSTPAY" && codAmount > 0 && codCollected;

  const updated = await prisma.$transaction(async (tx) => {
    if (job.parcel) {
      await tx.parcelDetail.update({
        where: { jobId: job.id },
        data: {
          proofPhotoUrl: text(options.proofPhotoUrl) || job.parcel.proofPhotoUrl,
          signatureUrl: text(options.signatureUrl) || job.parcel.signatureUrl,
        },
      });
    }

    const result = await tx.rideJob.update({
      where: { id: job.id },
      data: {
        status: "COMPLETED" as any,
        completedAt: now,
        distanceKm,
        durationMin,
        baseFare: quote.fare,
        addonTotal: quote.addonTotal,
        vatAmount: quote.vatAmount,
        fareFinal: quote.totalFare,
        commissionRate: quote.commissionRate,
        commission: quote.commission,
        netToDriver: quote.netToDriver,
      },
    });

    // POSTPAY: เน€เธเนเธเน€เธเธดเธเธเธฑเธเธเธเธเธฑเธ
    if (job.paymentTiming === "POSTPAY") {
      await tx.ridePayment.create({
        data: {
          jobId: job.id,
          timing: "POSTPAY" as any,
          method: job.paymentMethod,
          status: driverAlreadyHasCash ? ("PAID" as any) : ("PENDING" as any),
          type: "FARE",
          amount: quote.totalFare + codAmount,
          baseAmount: quote.baseAmount,
          vatAmount: quote.vatAmount,
          paidAt: driverAlreadyHasCash ? now : null,
        },
      });
      if (driverAlreadyHasCash) {
        await tx.rideJob.update({
          where: { id: job.id },
          data: { paymentStatus: "PAID" as any },
        });
      }
    }

    await tx.driverEarning.upsert({
      where: { jobId: job.id },
      create: {
        jobId: job.id,
        driverId,
        gross: quote.fare,
        commission: quote.commission,
        net: quote.netToDriver,
        status: driverAlreadyHasCash ? "SETTLED" : "PENDING",
        paidAt: driverAlreadyHasCash ? now : null,
      },
      update: {
        gross: quote.fare,
        commission: quote.commission,
        net: quote.netToDriver,
        status: driverAlreadyHasCash ? "SETTLED" : "PENDING",
        paidAt: driverAlreadyHasCash ? now : null,
      },
    });

    await tx.driverProfile.updateMany({
      where: { userId: driverId },
      data: { totalTrips: { increment: 1 } },
    });

    await logStatus(tx, job.id, "IN_PROGRESS", "COMPLETED", driverId, null);
    return result;
  });

  emitToUser(job.riderId, "job:completed", {
    jobId: job.id,
    fareFinal: quote.totalFare,
    paymentStatus: driverAlreadyHasCash ? "PAID" : job.paymentTiming === "PREPAY" ? "PAID" : "PENDING",
  });
  emitToJob(job.id, "job:status", { jobId: job.id, status: "COMPLETED" });
  return updated;
}

/** เธเธเธเธฒเธ RIDE โ€” เธฃเธฒเธเธฒ fixed เน€เธงเนเธเนเธ•เนเธกเธตเธเธฒเธฃเน€เธเธฅเธตเนเธขเธเน€เธชเนเธเธ—เธฒเธ (เธชเนเธ distanceKm เธกเธฒ) */
export async function completeRideJobService(driverId: string, jobId: string, options: FinishOptions) {
  const job = await loadJob(jobId);
  if (job.serviceType !== "RIDE") {
    throw new Error("เธเธฒเธเธเธตเนเธ•เนเธญเธเธขเธทเธเธขเธฑเธเธเธฒเธฃเธชเนเธเธ”เนเธงเธข OTP");
  }
  return finishJob(driverId, jobId, options);
}

/** เธขเธทเธเธขเธฑเธเธชเนเธเธเธฑเธชเธ”เธธ โ€” OTP + เธฃเธนเธเธซเธฅเธฑเธเธเธฒเธ + COD */
export async function confirmDeliveryService(driverId: string, jobId: string, options: FinishOptions) {
  const job = await loadJob(jobId);
  if (job.serviceType === "RIDE") {
    throw new Error("เธเธฒเธเธเธตเนเน€เธเนเธเธเธฒเธเนเธ”เธขเธชเธฒเธฃ เนเธเนเธเธธเนเธกเธเธเธเธฒเธเธเธเธ•เธด");
  }
  return finishJob(driverId, jobId, options);
}

/** เก็บเงินปลายทาง/POSTPAY — คนขับยืนยันว่าได้รับเงินแล้ว */
export async function collectPaymentService(driverId: string, jobId: string, input: any) {
  const job = await loadJob(jobId);
  if (job.driverId !== driverId) {
    throw new Error("ไม่ใช่คนขับของงานนี้");
  }
  if (job.paymentTiming !== "POSTPAY") {
    throw new Error("งานนี้จ่ายล่วงหน้าแล้ว");
  }
  if (job.paymentStatus === "PAID") {
    throw new Error("บันทึกการรับเงินแล้ว");
  }
  if (job.status !== "COMPLETED") {
    throw new Error("ต้องจบงานก่อนจึงจะยืนยันรับเงินได้");
  }

  const method = parsePaymentMethod(input?.method, job.paymentMethod as PaymentMethod);
  if (!["CASH", "TRANSFER"].includes(method)) {
    throw new Error("งานเก็บเงินปลายทางรับได้เฉพาะเงินสดหรือโอนเงิน");
  }
  const now = new Date();

  const updated = await prisma.$transaction(async (tx) => {
    await tx.ridePayment.updateMany({
      where: { jobId: job.id, timing: "POSTPAY" as any, status: "PENDING" as any },
      data: { status: "PAID" as any, method: method as any, paidAt: now },
    });
    await tx.rideJob.update({
      where: { id: job.id },
      data: { paymentStatus: "PAID" as any, paymentMethod: method as any },
    });
    await tx.driverEarning.updateMany({
      where: { jobId: job.id, status: "PENDING" },
      data: { status: "SETTLED", paidAt: now },
    });
    return tx.rideJob.findUnique({ where: { id: job.id }, include: JOB_INCLUDE });
  });

  emitToUser(job.riderId, "job:payment", { jobId: job.id, status: "PAID", method });
  emitToAdmins("job:payment", { jobId: job.id, status: "PAID", method });
  return updated;
}
