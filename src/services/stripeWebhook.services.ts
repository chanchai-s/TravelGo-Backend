import { getStripe } from "../lib/stripe";
import { alreadyProcessed, markProcessed } from "../lib/stripeEventLog";
import { handleStayPaymentEvent } from "./stayPayment.services";
import { handleRidePaymentEvent } from "./ridePayment.services";

/**
 * จุดรับ webhook ของ Stripe จุดเดียวสำหรับทุกผลิตภัณฑ์
 * - ตรวจลายเซ็น + กัน event ซ้ำก่อน
 * - แล้วส่งต่อให้ตัวจัดการของแต่ละประเภท (ที่พัก / ride)
 */
export async function handleStripeWebhook(rawBody: Buffer, signature: string) {
  const stripe = getStripe();
  if (!stripe) throw new Error("ยังไม่ได้ตั้งค่า STRIPE_SECRET_KEY");

  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!webhookSecret) throw new Error("ยังไม่ได้ตั้งค่า STRIPE_WEBHOOK_SECRET");

  const event = await stripe.webhooks.constructEventAsync(rawBody, signature, webhookSecret);

  // event เดิมที่ Stripe ส่งซ้ำ → ไม่ต้องทำอะไรอีก
  if (await alreadyProcessed(event.id)) {
    return { received: true, duplicate: true };
  }

  const paymentType = (event.data.object as { metadata?: Record<string, string> })?.metadata
    ?.paymentType;

  if (paymentType === "STAY_DEPOSIT") {
    await handleStayPaymentEvent(event);
  } else if (paymentType === "RIDE_PREPAY") {
    await handleRidePaymentEvent(event);
  } else if (event.type === "refund.updated" || event.type === "charge.refunded") {
    // event คืนเงินไม่มี metadata ของเรา — ให้แต่ละฝ่ายหารถรายการที่ตรงกับ PaymentIntent
    await handleStayPaymentEvent(event);
    await handleRidePaymentEvent(event);
  }

  await markProcessed(event.id, event.type);
  return { received: true };
}
