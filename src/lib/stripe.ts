import Stripe from "stripe";

let stripe: Stripe | null = null;

// ยังไม่ตั้ง STRIPE_SECRET_KEY = ใช้โหมดจำลอง (ไม่ยิงเงินจริง)
export function stripeEnabled(): boolean {
  return Boolean(process.env.STRIPE_SECRET_KEY);
}

export function getStripe(): Stripe | null {
  if (!stripeEnabled()) {
    return null;
  }
  if (!stripe) {
    stripe = new Stripe(process.env.STRIPE_SECRET_KEY as string);
  }
  return stripe;
}

export type TransferResult = {
  ok: boolean;
  ref?: string;
  mock: boolean;
  message?: string;
};

/**
 * โอนเงินให้เจ้าของผ่าน Stripe Transfer (เงินจากแพลตฟอร์ม → บัญชี Connect ของเจ้าของ)
 * ถ้ายังไม่มี key หรือยังไม่ได้ผูกบัญชี Connect จะคืน ok=false พร้อมเหตุผลที่อ่านได้
 */
export async function transferToHost(
  amount: number,
  stripeAccountId: string | null | undefined,
  description: string,
): Promise<TransferResult> {
  const client = getStripe();

  // โหมดจำลอง — ใช้ตอนยังไม่ได้ตั้งค่า Stripe
  if (!client) {
    return {
      ok: true,
      mock: true,
      ref: `MOCK-${Date.now().toString(36).toUpperCase()}`,
      message: "จำลองการโอน (ยังไม่ได้ตั้ง STRIPE_SECRET_KEY)",
    };
  }

  if (!stripeAccountId) {
    return {
      ok: false,
      mock: false,
      message: "เจ้าของยังไม่ได้เชื่อมบัญชี Stripe Connect",
    };
  }

  try {
    // ต้องเช็คว่าบัญชีปลายทางเปิดรับเงิน (transfers) แล้วจริง ไม่ใช่แค่มี account id
    const account = await client.accounts.retrieve(stripeAccountId);
    if (account.capabilities?.transfers !== "active") {
      return {
        ok: false,
        mock: false,
        message:
          "บัญชี Stripe Connect ของเจ้าของยังไม่พร้อมรับเงิน (ยังไม่ยืนยันตัวตน/เปิดใช้การโอน)",
      };
    }

    const transfer = await client.transfers.create({
      amount: Math.round(amount * 100), // Stripe ใช้หน่วยเล็ก (satang)
      currency: "thb",
      destination: stripeAccountId,
      description,
    });

    return { ok: true, mock: false, ref: transfer.id };
  } catch (error: any) {
    return { ok: false, mock: false, message: error.message };
  }
}

export type ConnectOnboardingResult = {
  url: string;
  accountId: string;
};

/**
 * สร้างลิงก์ให้เจ้าของไปสมัคร/เชื่อมบัญชี Stripe Connect
 * - ถ้ามี account เดิมอยู่แล้วจะใช้ซ้ำ (ไม่สร้างบัญชีใหม่ทุกครั้ง)
 * - คืน null ถ้ายังไม่ตั้ง key
 */
export async function createConnectOnboardingLink(
  userId: string,
  existingAccountId?: string | null,
): Promise<ConnectOnboardingResult | null> {
  const client = getStripe();
  if (!client) {
    return null;
  }

  let account: Stripe.Account | null = null;

  if (existingAccountId) {
    try {
      account = await client.accounts.retrieve(existingAccountId);
    } catch {
      // account ถูกลบ/ใช้ไม่ได้แล้ว — สร้างใหม่ด้านล่าง
      account = null;
    }
  }

  if (!account) {
    account = await client.accounts.create({
      type: "express",
      capabilities: { transfers: { requested: true } },
      metadata: { userId },
    });
  }

  if (account.details_submitted && account.capabilities?.transfers === "active") {
    throw new Error("บัญชี Stripe นี้ยืนยันตัวตนและพร้อมรับเงินแล้ว");
  }

  const base = (process.env.FRONT_URL ?? "http://localhost:3000").replace(/\/+$/, "");
  const link = await client.accountLinks.create({
    account: account.id,
    refresh_url: `${base}/th/host/payouts`,
    return_url: `${base}/th/host/payouts?connected=1`,
    type: "account_onboarding",
  });

  return { url: link.url, accountId: account.id };
}
