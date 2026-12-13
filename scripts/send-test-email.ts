import "dotenv/config";
import { isMailConfigured, sendMail } from "../src/services/mailer";
import { testEmail } from "../src/lib/emailTemplates";

/**
 * ทดสอบการตั้งค่า SMTP จริง
 * ใช้งาน: npm run mail:test -- you@example.com
 * หรือตั้ง SMTP_TEST_TO ใน .env แล้วรัน npm run mail:test
 */
async function main() {
  const to = (process.argv[2] ?? process.env.SMTP_TEST_TO ?? process.env.SMTP_USER ?? "").trim();

  if (!to) {
    console.error("ต้องระบุอีเมลปลายทาง: npm run mail:test -- you@example.com");
    process.exit(1);
  }

  if (!isMailConfigured()) {
    console.error("ยังไม่ได้ตั้งค่า SMTP — ต้องมี SMTP_HOST, SMTP_USER, SMTP_PASS ใน .env");
    console.error("ตัวอย่าง (Resend): SMTP_HOST=smtp.resend.com, SMTP_PORT=465, SMTP_USER=resend, SMTP_PASS=<api-key>");
    process.exit(1);
  }

  console.log(`SMTP host: ${process.env.SMTP_HOST} port ${process.env.SMTP_PORT ?? 587}`);
  console.log(`From: ${process.env.SMTP_FROM ?? "(default)"}`);
  console.log(`ส่งทดสอบไปที่: ${to}`);

  const content = testEmail(new Date());
  const result = await sendMail({ to, ...content, tag: "smtp-test" });

  if (result.ok) {
    console.log(`ส่งสำเร็จ (attempts=${result.attempts}) — ตรวจกล่องจดหมายและ junk mail`);
    process.exit(0);
  }

  console.error(`ส่งไม่สำเร็จ: ${result.error ?? "unknown error"}`);
  process.exit(1);
}

void main();
