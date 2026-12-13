import prisma from "../lib/prismaClient";
import { getStripe } from "../lib/stripe";
import {
  frontUrl,
  normalizeLocale,
  type PaymentLocale,
} from "../lib/stripeEventLog";
import type Stripe from "stripe";
import { createEarningForBooking, splitMoney } from "./earning.services";
import { sendMail } from "./mailer";
import {
  paymentReceiptEmail,
  hostNewBookingEmail,
} from "../lib/emailTemplates";

export type { PaymentLocale };

export async function createStayDepositCheckout(
  userId: string,
  bookingId: string,
  localeValue: unknown = "th",
) {
  const stripe = getStripe();
  if (!stripe) {
    throw new Error("ยังไม่ได้ตั้งค่า STRIPE_SECRET_KEY");
  }

  const booking = await prisma.booking.findUnique({
    where: { id: bookingId },
    include: {
      stay: { include: { policies: true } },
      user: { select: { email: true, name: true } },
    },
  });

  if (!booking) throw new Error("ไม่พบข้อมูลการจอง");
  if (booking.userId !== userId) throw new Error("ไม่ใช่การจองของผู้ใช้คนนี้");
  if (booking.status === "CANCELLED") throw new Error("การจองถูกยกเลิกแล้ว");
  if (booking.paymentStatus === "PAID") throw new Error("ชำระเงินมัดจำแล้ว");
  if (booking.paymentStatus === "REFUNDED" || booking.paymentStatus === "REFUND_PENDING") {
    throw new Error("การชำระเงินนี้ถูกคืนเงินแล้ว");
  }

  if (booking.stripeSessionId) {
    const existing = await stripe.checkout.sessions.retrieve(booking.stripeSessionId);
    if (existing.url && existing.status === "open") {
      return { url: existing.url, depositAmount: booking.depositAmount };
    }
  }

  const configuredDeposit = booking.stay?.policies?.deposit;
  const depositAmount =
    configuredDeposit && configuredDeposit > 0
      ? Math.min(configuredDeposit, booking.totalPrice)
      : booking.totalPrice;
  const balanceAmount = Math.max(0, booking.totalPrice - depositAmount);

  // ให้ Stripe พากลับหน้า "การเดินทางของฉัน" ตามภาษาที่ผู้ใช้กำลังใช้อยู่
  const locale = normalizeLocale(localeValue);
  const myTripsUrl = `${frontUrl()}/${locale}/mytrips`;
  const integrationIdentifier = `stay-deposit-${Math.random().toString(36).slice(2, 10).padEnd(8, "x")}`;

  const session = await stripe.checkout.sessions.create({
    mode: "payment",
    integration_identifier: integrationIdentifier,
    success_url: `${myTripsUrl}?payment=success&booking=${booking.id}`,
    cancel_url: `${myTripsUrl}?payment=cancel&booking=${booking.id}`,
    customer_email: booking.user.email,
    client_reference_id: booking.id,
    metadata: {
      bookingId: booking.id,
      bookingRef: booking.ref,
      paymentType: "STAY_DEPOSIT",
    },
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: "thb",
          unit_amount: Math.round(depositAmount * 100),
          product_data: {
            name: `มัดจำที่พัก ${booking.ref}`,
            description: booking.stay?.name ?? "การจองที่พัก",
          },
        },
      },
    ],
  });

  await prisma.booking.update({
    where: { id: booking.id },
    data: {
      paymentStatus: "PENDING",
      depositAmount,
      balanceAmount,
      stripeSessionId: session.id,
    },
  });

  if (!session.url) throw new Error("ไม่สามารถสร้าง Stripe Checkout ได้");
  return { url: session.url, depositAmount, balanceAmount, locale };
}

/**
 * จัดการ event ของ Stripe ที่เกี่ยวกับการจ่ายเงินมัดจำที่พัก
 * (ผู้เรียกต้อง construct event และกัน event ซ้ำมาแล้ว)
 */
export async function handleStayPaymentEvent(event: Stripe.Event) {
  if (
    event.type === "checkout.session.completed" ||
    event.type === "checkout.session.async_payment_succeeded"
  ) {
    const session = event.data.object;
    if (session.payment_status !== "paid") return { received: true };

    const bookingId = session.metadata?.bookingId;
    if (!bookingId) return { received: true };

    // ห้ามทับสถานะที่ยกเลิก/คืนเงินไปแล้ว (event อาจมาถึงช้ากว่าการยกเลิก)
    const updated = await prisma.booking.updateMany({
      where: {
        id: bookingId,
        status: { not: "CANCELLED" },
        paymentStatus: { notIn: ["PAID", "REFUND_PENDING", "REFUNDED"] },
      },
      data: {
        paymentStatus: "PAID",
        stripeSessionId: session.id,
        stripePaymentIntentId:
          typeof session.payment_intent === "string" ? session.payment_intent : null,
        paidAt: new Date(),
      },
    });

    if (updated.count > 0) {
      const paidBooking = await prisma.booking.findUnique({
        where: { id: bookingId },
        include: {
          user: { select: { email: true, name: true } },
          stay: {
            select: {
              id: true,
              name: true,
              host: {
                select: { user: { select: { email: true, name: true } } },
              },
            },
          },
        },
      });

      if (paidBooking?.stayId) {
        await createEarningForBooking(
          bookingId,
          paidBooking.stayId,
          paidBooking.totalPrice,
        );
      }

      if (paidBooking) {
        const amountPaid = Math.round(
          paidBooking.depositAmount || paidBooking.totalPrice,
        );

        // ใบเสร็จ/ยืนยันการชำระเงินถึงผู้จอง
        try {
          if (paidBooking.user.email) {
            const content = paymentReceiptEmail({
              guestName: paidBooking.user.name || "ลูกค้า WanderGo",
              ref: paidBooking.ref,
              stayName: paidBooking.stay?.name ?? "การจองที่พัก",
              checkIn: paidBooking.checkIn,
              checkOut: paidBooking.checkOut,
              rooms: paidBooking.rooms,
              guests: paidBooking.guests,
              totalPrice: paidBooking.totalPrice,
              amountPaid,
              balanceAmount: Math.max(0, paidBooking.totalPrice - amountPaid),
              paidAt: paidBooking.paidAt ?? new Date(),
              myTripsUrl: `${frontUrl()}/th/mytrips`,
            });
            void sendMail({
              to: paidBooking.user.email,
              ...content,
              tag: "payment-receipt",
            });
          }
        } catch (error: any) {
          console.error("[email] ส่งใบเสร็จไม่สำเร็จ:", error?.message ?? error);
        }

        // แจ้งเจ้าของที่พักว่ามีจองใหม่ที่ชำระเงินแล้ว
        try {
          const hostUser = paidBooking.stay?.host?.user;
          if (hostUser?.email && paidBooking.stay) {
            const money = splitMoney(paidBooking.totalPrice);
            const content = hostNewBookingEmail({
              hostName: hostUser.name || "เจ้าของที่พัก",
              stayName: paidBooking.stay.name,
              ref: paidBooking.ref,
              guestName: paidBooking.user.name || "ลูกค้า WanderGo",
              checkIn: paidBooking.checkIn,
              checkOut: paidBooking.checkOut,
              rooms: paidBooking.rooms,
              guests: paidBooking.guests,
              gross: money.gross,
              commission: money.commission,
              net: money.net,
              hostUrl: `${frontUrl()}/th/host/dashboard`,
            });
            void sendMail({
              to: hostUser.email,
              ...content,
              tag: "host-new-booking",
            });
          }
        } catch (error: any) {
          console.error("[email] แจ้งเจ้าของที่พักไม่สำเร็จ:", error?.message ?? error);
        }
      }
    }
  }

  if (event.type === "checkout.session.async_payment_failed") {
    const bookingId = event.data.object.metadata?.bookingId;
    if (bookingId) {
      // ไม่ทับสถานะที่จ่ายสำเร็จ/คืนเงินแล้ว
      await prisma.booking.updateMany({
        where: {
          id: bookingId,
          status: { not: "CANCELLED" },
          paymentStatus: { notIn: ["PAID", "REFUND_PENDING", "REFUNDED"] },
        },
        data: { paymentStatus: "FAILED" },
      });
    }
  }

  if (event.type === "refund.updated" || event.type === "charge.refunded") {
    const object = event.data.object as any;
    const refund = event.type === "refund.updated" ? object : (object.refunds?.data ?? [])[0] ?? null;

    // refund.updated ยิงหลายสถานะ (pending/failed/succeeded) — รอ succeeded เท่านั้น
    if (event.type === "refund.updated" && object.status !== "succeeded") {
      return { received: true, refundStatus: object.status };
    }
    // charge.refunded ยิงแม้คืนบางส่วน — ต้องคืนเต็มจำนวนจึงถือว่า REFUNDED
    if (
      event.type === "charge.refunded" &&
      object.refunded !== true &&
      (object.amount_refunded ?? 0) < (object.amount ?? 0)
    ) {
      return { received: true, partialRefund: true };
    }

    const paymentIntentId =
      typeof object.payment_intent === "string"
        ? object.payment_intent
        : (object.payment_intent?.id ??
          (typeof refund?.payment_intent === "string" ? refund.payment_intent : null));

    // metadata มากับ refund ที่เราสร้างเองได้ แต่ charge.refunded ไม่มี metadata
    // จึงต้องหา booking จาก PaymentIntent ที่บันทึกไว้
    let bookingId: string | null = object.metadata?.bookingId ?? refund?.metadata?.bookingId ?? null;
    if (!bookingId && paymentIntentId) {
      const booking = await prisma.booking.findFirst({
        where: { stripePaymentIntentId: paymentIntentId },
        select: { id: true },
      });
      bookingId = booking?.id ?? null;
    }

    if (bookingId) {
      await prisma.booking.updateMany({
        where: { id: bookingId, paymentStatus: { not: "REFUNDED" } },
        data: {
          paymentStatus: "REFUNDED",
          refundedAt: new Date(),
          ...(refund?.id ? { stripeRefundId: refund.id } : {}),
        },
      });
    }
  }
}
