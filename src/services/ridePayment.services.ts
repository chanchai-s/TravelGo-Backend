import prisma from "../lib/prismaClient";
import { getStripe, stripeEnabled } from "../lib/stripe";
import {
  frontUrl,
  normalizeLocale,
  type PaymentLocale,
} from "../lib/stripeEventLog";
import type Stripe from "stripe";
import { emitToJob, emitToUser } from "../lib/rideRealtime";

// Stripe ใช้หน่วยสตางค์ — ราคาในระบบเป็นบาทเต็มจำนวน
function toSatang(amount: number): number {
  return Math.max(0, Math.round(Number(amount ?? 0) * 100));
}

function paymentIntentId(session: Stripe.Checkout.Session): string | null {
  if (typeof session.payment_intent === "string") {
    return session.payment_intent;
  }
  return session.payment_intent?.id ?? null;
}

function methodOf(session: Stripe.Checkout.Session): "CARD" | "PROMPTPAY" {
  const first = session.payment_method_types?.[0];
  return first === "promptpay" ? "PROMPTPAY" : "CARD";
}

/**
 * สร้าง Stripe Checkout สำหรับงานที่ต้องจ่ายล่วงหน้า
 * ถ้ามี session เดิมที่ยังเปิดอยู่จะคืนลิงก์เดิม (กันสร้างซ้ำ)
 */
export async function createRideCheckout(
  userId: string,
  jobId: string,
  localeValue: unknown = "th",
) {
  const stripe = getStripe();
  if (!stripe) {
    throw new Error("ยังไม่ได้ตั้งค่า STRIPE_SECRET_KEY");
  }

  const job = await prisma.rideJob.findUnique({
    where: { id: jobId },
    include: {
      rider: { select: { email: true, name: true } },
      payments: {
        where: { timing: "PREPAY" },
        orderBy: { createdAt: "desc" },
        take: 1,
      },
    },
  });

  if (!job) throw new Error("ไม่พบงานนี้");
  if (job.riderId !== userId) throw new Error("ไม่ใช่ผู้โดยสารของงานนี้");
  if (job.paymentTiming !== "PREPAY") {
    throw new Error("งานนี้ชำระกับคนขับ ไม่ต้องจ่ายล่วงหน้า");
  }
  if (job.paymentStatus === "PAID") throw new Error("ชำระเงินแล้ว");
  if (job.paymentStatus === "REFUNDED") throw new Error("งานนี้คืนเงินแล้ว");
  if (["CANCELLED", "EXPIRED"].includes(job.status)) {
    throw new Error("งานถูกยกเลิกแล้ว");
  }

  const locale: PaymentLocale = normalizeLocale(localeValue);
  const amount = job.fareEstimate;
  const pending = job.payments[0];

  // ใช้ session เดิมถ้ายังไม่หมดอายุ — ผู้ใช้กดซ้ำจะได้ไม่ต้องจ่ายซ้ำ
  if (pending?.gatewayRef) {
    try {
      const existing = await stripe.checkout.sessions.retrieve(pending.gatewayRef);
      if (existing.status === "open" && existing.url) {
        return { url: existing.url, amount, locale };
      }
    } catch {
      // session ถูกลบ/หมดอายุ — สร้างใหม่ด้านล่าง
    }
  }

  const rideUrl = `${frontUrl()}/${locale}/ride/${job.id}`;
  const integrationIdentifier = `ride-${Math.random().toString(36).slice(2, 10).padEnd(8, "x")}`;

  const session = await stripe.checkout.sessions.create({
    mode: "payment",
    integration_identifier: integrationIdentifier,
    success_url: `${rideUrl}?payment=success`,
    cancel_url: `${rideUrl}?payment=cancel`,
    customer_email: job.rider?.email ?? undefined,
    client_reference_id: job.id,
    metadata: {
      jobId: job.id,
      jobRef: job.ref,
      paymentType: "RIDE_PREPAY",
    },
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: "thb",
          unit_amount: toSatang(amount),
          product_data: {
            name: `ค่าโดยสาร ${job.ref}`,
            description: `${job.serviceType === "RIDE" ? "โดยสาร" : "พัสดุ"} · WanderGo`,
          },
        },
      },
    ],
  });

  if (!session.url) throw new Error("ไม่สามารถสร้าง Stripe Checkout ได้");

  const paymentData = {
    amount,
    baseAmount: job.baseFare + job.addonTotal,
    vatAmount: job.vatAmount,
    gatewayRef: session.id,
  };

  if (pending) {
    await prisma.ridePayment.update({ where: { id: pending.id }, data: paymentData });
  } else {
    await prisma.ridePayment.create({
      data: {
        jobId: job.id,
        timing: "PREPAY",
        method: job.paymentMethod,
        status: "PENDING",
        type: "FARE",
        ...paymentData,
      },
    });
  }

  return { url: session.url, amount, locale };
}

/**
 * คืนเงินงานที่จ่ายล่วงหน้าแล้วผ่าน Stripe
 * - งานที่จ่ายด้วย mock เดิม (MOCK-...) ไม่มีเงินจริงให้คืน → ข้ามได้
 * - ถ้า Stripe คืนเงินไม่สำเร็จ จะ throw เพื่อไม่ให้ยกเลิกงานทั้งที่ยังไม่คืนเงิน
 */
export async function refundRidePrepayPayment(jobId: string): Promise<string | null> {
  const payments = await prisma.ridePayment.findMany({
    where: { jobId, status: "PAID" },
  });
  if (payments.length === 0) {
    return null;
  }

  if (!stripeEnabled()) {
    return null;
  }

  const stripe = getStripe();
  if (!stripe) {
    return null;
  }

  let refundId: string | null = null;

  for (const payment of payments) {
    let intent = payment.gatewayRef ?? "";
    if (intent.startsWith("sess_")) {
      const session = await stripe.checkout.sessions.retrieve(intent);
      intent = paymentIntentId(session) ?? "";
    }
    // ข้อมูล mock รุ่นเก่าไม่มีการชำระจริง — ไม่ต้องเรียก Stripe
    if (!intent.startsWith("pi_")) {
      continue;
    }

    const refund = await stripe.refunds.create(
      { payment_intent: intent, reason: "requested_by_customer" },
      { idempotencyKey: `ride-refund-${payment.id}` },
    );
    refundId = refund.id;
  }

  return refundId;
}

/**
 * จัดการ event ของ Stripe ที่เกี่ยวกับการจ่ายเงินล่วงหน้าของ ride
 * (ผู้เรียกต้อง construct event และกัน event ซ้ำมาแล้ว)
 */
export async function handleRidePaymentEvent(event: Stripe.Event) {
  if (
    event.type === "checkout.session.completed" ||
    event.type === "checkout.session.async_payment_succeeded"
  ) {
    const session = event.data.object as Stripe.Checkout.Session;
    if (session.metadata?.paymentType !== "RIDE_PREPAY") return;
    if (session.payment_status !== "paid") return;

    const jobId = session.metadata?.jobId;
    if (!jobId) return;

    const intent = paymentIntentId(session);
    const method = methodOf(session);

    await prisma.ridePayment.updateMany({
      where: { jobId, timing: "PREPAY", status: { in: ["PENDING", "FAILED"] } },
      data: {
        status: "PAID",
        method,
        gatewayRef: intent ?? session.id,
        paidAt: new Date(),
      },
    });

    // ห้ามทับงานที่ถูกยกเลิก/คืนเงินไปแล้ว
    const updated = await prisma.rideJob.updateMany({
      where: {
        id: jobId,
        status: { notIn: ["CANCELLED", "EXPIRED"] },
        paymentStatus: { notIn: ["PAID", "REFUNDED"] },
      },
      data: { paymentStatus: "PAID", paymentMethod: method },
    });

    if (updated.count > 0) {
      const job = await prisma.rideJob.findUnique({
        where: { id: jobId },
        select: { riderId: true },
      });
      if (job?.riderId) {
        emitToUser(job.riderId, "job:payment", { jobId, status: "PAID" });
      }
      emitToJob(jobId, "job:payment", { jobId, status: "PAID" });
    }
  }

  if (event.type === "checkout.session.async_payment_failed") {
    const session = event.data.object as Stripe.Checkout.Session;
    if (session.metadata?.paymentType !== "RIDE_PREPAY") return;

    const jobId = session.metadata?.jobId;
    if (!jobId) return;

    await prisma.ridePayment.updateMany({
      where: { jobId, timing: "PREPAY", status: "PENDING" },
      data: { status: "FAILED" },
    });
    await prisma.rideJob.updateMany({
      where: {
        id: jobId,
        paymentStatus: { notIn: ["PAID", "REFUNDED"] },
        status: { notIn: ["CANCELLED", "EXPIRED"] },
      },
      data: { paymentStatus: "FAILED" },
    });
  }

  if (event.type === "refund.updated" || event.type === "charge.refunded") {
    const object = event.data.object as any;
    const refund = event.type === "refund.updated" ? object : (object.refunds?.data ?? [])[0] ?? null;

    if (event.type === "refund.updated" && object.status !== "succeeded") return;
    if (
      event.type === "charge.refunded" &&
      object.refunded !== true &&
      (object.amount_refunded ?? 0) < (object.amount ?? 0)
    ) {
      return;
    }

    const intent =
      typeof object.payment_intent === "string"
        ? object.payment_intent
        : (object.payment_intent?.id ??
          (typeof refund?.payment_intent === "string" ? refund.payment_intent : null));
    if (!intent) return;

    const payment = await prisma.ridePayment.findFirst({
      where: { gatewayRef: intent, timing: "PREPAY" },
      select: { jobId: true },
    });
    if (!payment) return;

    await prisma.ridePayment.updateMany({
      where: { jobId: payment.jobId, timing: "PREPAY", status: "PAID" },
      data: { status: "REFUNDED" },
    });
    await prisma.rideJob.updateMany({
      where: { id: payment.jobId, paymentStatus: { not: "REFUNDED" } },
      data: { paymentStatus: "REFUNDED" },
    });
  }
}
