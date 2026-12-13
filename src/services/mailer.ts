import nodemailer from "nodemailer";
import type { Transporter } from "nodemailer";

/**
 * Mailer กลางของ WanderGo
 * - อ่านค่า SMTP จาก .env (SMTP_HOST / SMTP_PORT / SMTP_USER / SMTP_PASS / SMTP_FROM)
 * - ถ้ายังไม่ตั้งค่า จะพิมพ์ตัวอย่างอีเมลลง console แทน (dev) และไม่ทำให้ flow พัง
 * - retry 3 ครั้งแบบ backoff และไม่ throw ออกไปข้างนอกเด็ดขาด
 */

let transporter: Transporter | null = null;
let transporterConfigKey = "";

export type MailResult = {
  ok: boolean;
  skipped: boolean;
  attempts: number;
  error?: string;
};

export type MailInput = {
  to: string;
  subject: string;
  text: string;
  html?: string;
  replyTo?: string;
  /** ใช้ใน log เพื่อบอกว่าอีเมลชนิดไหน */
  tag?: string;
};

const MAX_ATTEMPTS = 3;
const RETRY_DELAYS_MS = [500, 1500];

function smtpConfig() {
  const host = process.env.SMTP_HOST?.trim();
  const user = process.env.SMTP_USER?.trim();
  const pass = process.env.SMTP_PASS;
  if (!host || !user || !pass) {
    return null;
  }
  const port = Number(process.env.SMTP_PORT ?? 587) || 587;
  return { host, port, secure: port === 465, user, pass };
}

function getTransporter(): Transporter | null {
  const config = smtpConfig();
  if (!config) {
    return null;
  }
  const key = `${config.host}:${config.port}:${config.user}:${config.secure}`;
  if (transporter && transporterConfigKey === key) {
    return transporter;
  }
  transporter = nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    auth: { user: config.user, pass: config.pass },
    // รอไม่เกิน 15 วิต่อครั้ง เพื่อไม่ให้ request ค้างนาน
    connectionTimeout: 15_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
  transporterConfigKey = key;
  return transporter;
}

export function isMailConfigured(): boolean {
  return smtpConfig() !== null;
}

function fromAddress(): string {
  return process.env.SMTP_FROM?.trim() || "WanderGo <no-reply@wandergo.local>";
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function preview({ to, subject, text, tag }: MailInput) {
  const body = text.length > 1200 ? `${text.slice(0, 1200)}\n…` : text;
  console.log(
    `[mailer:dry-run${tag ? `:${tag}` : ""}] → ${to}\n  subject: ${subject}\n  ${body.replace(/\n/g, "\n  ")}`,
  );
}

/**
 * ส่งอีเมลแบบไม่ throw
 * คืนค่า ok=true เมื่อส่งสำเร็จ (หรือ skipped=true เมื่อไม่มี SMTP config ใน dev)
 */
export async function sendMail(input: MailInput): Promise<MailResult> {
  const to = String(input.to ?? "").trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
    console.warn(`[mailer] ข้ามอีเมล: ที่อยู่อีเมลไม่ถูกต้อง (${input.tag ?? "-"})`);
    return { ok: false, skipped: true, attempts: 0, error: "invalid-recipient" };
  }

  const mailer = getTransporter();
  if (!mailer) {
    preview({ ...input, to });
    return { ok: true, skipped: true, attempts: 0 };
  }

  const message = {
    from: fromAddress(),
    to,
    subject: input.subject,
    text: input.text,
    ...(input.html ? { html: input.html } : {}),
    ...(input.replyTo ? { replyTo: input.replyTo } : {}),
  };

  let lastError = "";
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    try {
      await mailer.sendMail(message);
      if (attempt > 1) {
        console.log(`[mailer] ส่งสำเร็จในครั้งที่ ${attempt} (${input.tag ?? "-"})`);
      }
      return { ok: true, skipped: false, attempts: attempt };
    } catch (error: any) {
      lastError = String(error?.message ?? error);
      console.error(
        `[mailer] ส่งไม่สำเร็จครั้งที่ ${attempt}/${MAX_ATTEMPTS} (${input.tag ?? "-"} → ${to}): ${lastError}`,
      );
      if (attempt < MAX_ATTEMPTS) {
        await sleep(RETRY_DELAYS_MS[attempt - 1] ?? 1500);
      }
    }
  }

  return { ok: false, skipped: false, attempts: MAX_ATTEMPTS, error: lastError };
}

/**
 * เก็บไว้เพื่อความเข้ากันได้กับโค้ดเดิม (แจ้งเจ้าของที่พัก)
 * @deprecated ใช้ sendMail พร้อม template แทน
 */
export async function notifyHost(email: string, subject: string, text: string) {
  await sendMail({ to: email, subject, text, tag: "host" });
}
