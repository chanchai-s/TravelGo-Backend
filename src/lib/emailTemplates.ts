/**
 * เทมเพลตอีเมลของ WanderGo (ไทยเป็นหลัก + บรรทัดอังกฤษกำกับ)
 * - ทุกฟังก์ชันคืน { subject, text, html } พร้อมส่งผ่าน sendMail
 * - HTML ใช้ inline style เพื่อให้แสดงผลได้ใน Gmail/Outlook/Apple Mail
 */

export type EmailContent = {
  subject: string;
  text: string;
  html: string;
};

const BRAND = "WanderGo";
const PRIMARY = "#0066ff";
const TEXT = "#1a1c1e";
const MUTED = "#6b7280";
const BORDER = "#e6e8ee";

const TH_DATE = new Intl.DateTimeFormat("th-TH", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "Asia/Bangkok",
});

const EN_DATE = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "Asia/Bangkok",
});

export function formatDateTH(value: Date | string | null | undefined): string {
  if (!value) return "-";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  return TH_DATE.format(date);
}

export function formatDateEN(value: Date | string | null | undefined): string {
  if (!value) return "-";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  return EN_DATE.format(date);
}

export function formatBaht(amount: number | null | undefined): string {
  const value = Number(amount ?? 0);
  return `฿${new Intl.NumberFormat("th-TH").format(Math.round(value))}`;
}

function esc(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function layout(title: string, bodyHtml: string): string {
  return `<!doctype html>
<html lang="th">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${esc(title)}</title>
</head>
<body style="margin:0;padding:0;background:#f3f5f9;font-family:'Segoe UI',Tahoma,'Helvetica Neue',Arial,sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f5f9;padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border:1px solid ${BORDER};border-radius:16px;overflow:hidden;">
          <tr>
            <td style="background:${PRIMARY};padding:18px 24px;">
              <span style="color:#ffffff;font-size:20px;font-weight:700;letter-spacing:.3px;">${BRAND}</span>
              <span style="color:#dbe8ff;font-size:12px;padding-left:8px;">จองที่พัก · กิจกรรม · รถเช่า · เรียกรถ</span>
            </td>
          </tr>
          <tr>
            <td style="padding:24px;color:${TEXT};font-size:15px;line-height:1.7;">
              ${bodyHtml}
            </td>
          </tr>
          <tr>
            <td style="padding:16px 24px;background:#f7f8fa;border-top:1px solid ${BORDER};color:${MUTED};font-size:12px;line-height:1.7;">
              อีเมลนี้ส่งโดยอัตโนมัติจาก ${BRAND} กรุณาอย่าตอบกลับ<br />
              This is an automated message from ${BRAND}. Please do not reply.<br />
              ต้องการความช่วยเหลือ? ตอบกลับอีเมลนี้หรือติดต่อฝ่ายบริการลูกค้า
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function paragraph(html: string): string {
  return `<p style="margin:0 0 12px 0;">${html}</p>`;
}

function heading(th: string, en: string): string {
  return `<h1 style="margin:0 0 4px 0;font-size:20px;line-height:1.4;color:${TEXT};">${esc(th)}</h1>
  <p style="margin:0 0 18px 0;font-size:13px;color:${MUTED};">${esc(en)}</p>`;
}

function infoBox(html: string, tone: "info" | "success" | "warn" = "info"): string {
  const palette = {
    info: { bg: "#eef4ff", border: "#cfe0ff", color: "#123a75" },
    success: { bg: "#ecfdf3", border: "#bbf3d0", color: "#115c33" },
    warn: { bg: "#fff8e6", border: "#f5e0a3", color: "#6b4c00" },
  }[tone];
  return `<div style="margin:0 0 16px 0;padding:12px 14px;background:${palette.bg};border:1px solid ${palette.border};border-radius:12px;color:${palette.color};font-size:14px;line-height:1.6;">${html}</div>`;
}

function detailTable(rows: Array<[string, string]>): string {
  const body = rows
    .map(
      ([label, value]) => `<tr>
        <td style="padding:7px 0;color:${MUTED};font-size:13px;vertical-align:top;">${esc(label)}</td>
        <td style="padding:7px 0;color:${TEXT};font-size:14px;text-align:right;vertical-align:top;">${esc(value)}</td>
      </tr>`,
    )
    .join("");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 16px 0;border-top:1px solid ${BORDER};border-bottom:1px solid ${BORDER};">${body}</table>`;
}

function button(url: string, label: string): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:4px 0 8px 0;">
    <tr>
      <td style="background:${PRIMARY};border-radius:10px;">
        <a href="${esc(url)}" style="display:inline-block;padding:12px 22px;color:#ffffff;font-size:14px;font-weight:600;text-decoration:none;">${esc(label)}</a>
      </td>
    </tr>
  </table>`;
}

function nightsBetween(checkIn: Date | string | null, checkOut: Date | string | null): number {
  if (!checkIn || !checkOut) return 0;
  const from = new Date(checkIn).getTime();
  const to = new Date(checkOut).getTime();
  if (Number.isNaN(from) || Number.isNaN(to) || to <= from) return 0;
  return Math.max(1, Math.round((to - from) / 86_400_000));
}

// ---------- 1) สร้างการจองแล้ว รอชำระเงิน ----------

export type BookingReceivedInput = {
  guestName: string;
  ref: string;
  stayName: string;
  location?: string | null;
  checkIn: Date | string | null;
  checkOut: Date | string | null;
  rooms: number;
  guests: number;
  totalPrice: number;
  discountAmount?: number;
  voucherCode?: string | null;
  myTripsUrl: string;
};

export function bookingReceivedEmail(input: BookingReceivedInput): EmailContent {
  const nights = nightsBetween(input.checkIn, input.checkOut);
  const rows: Array<[string, string]> = [
    ["เลขอ้างอิง / Reference", input.ref],
    ["ที่พัก / Stay", input.stayName],
    ...(input.location ? ([["ทำเล / Location", input.location]] as Array<[string, string]>) : []),
    ["เช็คอิน / Check-in", formatDateTH(input.checkIn)],
    ["เช็คเอาท์ / Check-out", formatDateTH(input.checkOut)],
    ["จำนวน", `${input.rooms} ห้อง · ${input.guests} ท่าน${nights > 0 ? ` · ${nights} คืน` : ""}`],
    ["ยอดรวม / Total", formatBaht(input.totalPrice)],
  ];
  if (input.discountAmount && input.discountAmount > 0) {
    rows.push([
      `ส่วนลด${input.voucherCode ? ` (${input.voucherCode})` : ""}`,
      `-${formatBaht(input.discountAmount)}`,
    ]);
  }

  const subject = `ได้รับการจอง ${input.ref} — กรุณาชำระเงินเพื่อยืนยัน`;
  const text = `สวัสดี ${input.guestName},

เราได้รับการจองที่พักของคุณแล้ว เลขอ้างอิง ${input.ref}

ที่พัก: ${input.stayName}${input.location ? ` (${input.location})` : ""}
เช็คอิน: ${formatDateTH(input.checkIn)}
เช็คเอาท์: ${formatDateTH(input.checkOut)}
จำนวน: ${input.rooms} ห้อง · ${input.guests} ท่าน
ยอดรวม: ${formatBaht(input.totalPrice)}

การจองจะได้รับการยืนยันเมื่อชำระเงินสำเร็จ
ชำระเงินหรือดูรายละเอียด: ${input.myTripsUrl}

WanderGo`;

  const html = layout(
    subject,
    [
      heading("ได้รับการจองของคุณแล้ว", "We have received your booking"),
      paragraph(`สวัสดี <strong>${esc(input.guestName)}</strong>,`),
      paragraph("กรุณาชำระเงินเพื่อยืนยันการจองของคุณ"),
      infoBox("สถานะ: <strong>รอชำระเงิน</strong> · Pending payment", "warn"),
      detailTable(rows),
      button(input.myTripsUrl, "ชำระเงิน / ดูการจอง"),
      paragraph(
        `<span style="font-size:13px;color:${MUTED};">การจองจะสมบูรณ์เมื่อระบบได้รับการยืนยันการชำระเงินแล้วเท่านั้น</span>`,
      ),
    ].join(""),
  );

  return { subject, text, html };
}

// ---------- 2) ชำระเงินสำเร็จ / ใบเสร็จ ----------

export type PaymentReceiptInput = {
  guestName: string;
  ref: string;
  stayName: string;
  checkIn: Date | string | null;
  checkOut: Date | string | null;
  rooms: number;
  guests: number;
  totalPrice: number;
  amountPaid: number;
  balanceAmount: number;
  paidAt?: Date | string | null;
  myTripsUrl: string;
};

export function paymentReceiptEmail(input: PaymentReceiptInput): EmailContent {
  const subject = `ชำระเงินสำเร็จ ${input.ref} — การจองยืนยันแล้ว`;
  const paidLabel = formatDateTH(input.paidAt ?? new Date());

  const rows: Array<[string, string]> = [
    ["เลขอ้างอิง / Reference", input.ref],
    ["ที่พัก / Stay", input.stayName],
    ["เช็คอิน / Check-in", formatDateTH(input.checkIn)],
    ["เช็คเอาท์ / Check-out", formatDateTH(input.checkOut)],
    ["จำนวน", `${input.rooms} ห้อง · ${input.guests} ท่าน`],
    ["ยอดรวม / Total", formatBaht(input.totalPrice)],
    ["ชำระแล้ว / Paid", formatBaht(input.amountPaid)],
    ["ชำระเมื่อ / Paid on", paidLabel],
  ];
  if (input.balanceAmount > 0) {
    rows.push(["ยอดคงเหลือ / Balance", formatBaht(input.balanceAmount)]);
  }

  const text = `สวัสดี ${input.guestName},

เราได้รับการชำระเงินสำหรับการจอง ${input.ref} แล้ว

ที่พัก: ${input.stayName}
เช็คอิน: ${formatDateTH(input.checkIn)}
เช็คเอาท์: ${formatDateTH(input.checkOut)}
ชำระแล้ว: ${formatBaht(input.amountPaid)} (จากยอดรวม ${formatBaht(input.totalPrice)})
${input.balanceAmount > 0 ? `ยอดคงเหลือ: ${formatBaht(input.balanceAmount)}\n` : ""}ชำระเมื่อ: ${paidLabel}

ดูรายละเอียดการจอง: ${input.myTripsUrl}

WanderGo`;

  const html = layout(
    subject,
    [
      heading("ชำระเงินสำเร็จ", "Payment confirmed"),
      paragraph(`สวัสดี <strong>${esc(input.guestName)}</strong>, การจองของคุณได้รับการยืนยันแล้ว`),
      infoBox(
        `ได้รับชำระ <strong>${esc(formatBaht(input.amountPaid))}</strong> สำหรับการจอง <strong>${esc(input.ref)}</strong>`,
        "success",
      ),
      detailTable(rows),
      button(input.myTripsUrl, "ดูรายละเอียดการจอง"),
      paragraph(
        `<span style="font-size:13px;color:${MUTED};">ราคาที่แสดงเป็นสกุลเงินบาทและรวมภาษีมูลค่าเพิ่มตามที่กฎหมายกำหนด (ถ้ามี) · ใบเสร็จตัวจริงออกโดยผู้ให้บริการที่พัก</span>`,
      ),
    ].join(""),
  );

  return { subject, text, html };
}

// ---------- 3) แจ้งเจ้าของที่พักว่ามีจองใหม่ ----------

export type HostNewBookingInput = {
  hostName: string;
  stayName: string;
  ref: string;
  guestName: string;
  checkIn: Date | string | null;
  checkOut: Date | string | null;
  rooms: number;
  guests: number;
  gross: number;
  commission: number;
  net: number;
  hostUrl: string;
};

export function hostNewBookingEmail(input: HostNewBookingInput): EmailContent {
  const subject = `จองใหม่ที่ ${input.stayName} (${input.ref})`;

  const text = `สวัสดี ${input.hostName},

มีผู้เข้าพักทำการจองและชำระเงินแล้วที่ "${input.stayName}"

เลขอ้างอิง: ${input.ref}
ผู้เข้าพัก: ${input.guestName}
เช็คอิน: ${formatDateTH(input.checkIn)}
เช็คเอาท์: ${formatDateTH(input.checkOut)}
จำนวน: ${input.rooms} ห้อง · ${input.guests} ท่าน

ยอดขาย: ${formatBaht(input.gross)}
ค่าคอมมิชชัน: ${formatBaht(input.commission)}
สุทธิที่คุณได้รับ: ${formatBaht(input.net)}

ดูรายละเอียด: ${input.hostUrl}

WanderGo`;

  const html = layout(
    subject,
    [
      heading("คุณมีการจองใหม่", "You have a new booking"),
      paragraph(`สวัสดี <strong>${esc(input.hostName)}</strong>,`),
      infoBox(
        `มีผู้เข้าพักชำระเงินแล้วที่ <strong>${esc(input.stayName)}</strong>`,
        "success",
      ),
      detailTable([
        ["เลขอ้างอิง / Reference", input.ref],
        ["ผู้เข้าพัก / Guest", input.guestName],
        ["เช็คอิน / Check-in", formatDateTH(input.checkIn)],
        ["เช็คเอาท์ / Check-out", formatDateTH(input.checkOut)],
        ["จำนวน", `${input.rooms} ห้อง · ${input.guests} ท่าน`],
        ["ยอดขาย / Gross", formatBaht(input.gross)],
        ["ค่าคอมมิชชัน / Commission", formatBaht(input.commission)],
        ["สุทธิ / Net payout", formatBaht(input.net)],
      ]),
      button(input.hostUrl, "เปิดแดชบอร์ดเจ้าของที่พัก"),
      paragraph(
        `<span style="font-size:13px;color:${MUTED};">กรุณาเตรียมห้องและติดต่อผู้เข้าพักตามข้อมูลในแดชบอร์ด</span>`,
      ),
    ].join(""),
  );

  return { subject, text, html };
}

// ---------- 4) ยกเลิกการจอง / คืนเงิน ----------

export type BookingCancelledInput = {
  guestName: string;
  ref: string;
  stayName: string;
  refundState: "REFUNDED" | "REFUND_PENDING" | "NOT_PAID";
  refundAmount: number;
  myTripsUrl: string;
};

export function bookingCancelledEmail(input: BookingCancelledInput): EmailContent {
  const subject = `ยกเลิกการจอง ${input.ref} แล้ว`;

  let statusText = "ไม่มีการชำระเงินสำหรับการจองนี้ จึงไม่มีรายการคืนเงิน";
  let statusHtml = "ไม่มีการชำระเงินสำหรับการจองนี้ จึงไม่มีรายการคืนเงิน";
  let tone: "info" | "success" | "warn" = "info";

  if (input.refundState === "REFUNDED") {
    statusText = `คืนเงิน ${formatBaht(input.refundAmount)} เรียบร้อยแล้ว (จะปรากฏในบัญชีภายใน 5–10 วันทำการ ขึ้นอยู่กับธนาคาร)`;
    statusHtml = `คืนเงิน <strong>${esc(formatBaht(input.refundAmount))}</strong> เรียบร้อยแล้ว — จะปรากฏในบัญชีภายใน 5–10 วันทำการ`;
    tone = "success";
  } else if (input.refundState === "REFUND_PENDING") {
    statusText = `กำลังดำเนินการคืนเงิน ${formatBaht(input.refundAmount)} (รอการยืนยันจากผู้ให้บริการชำระเงิน)`;
    statusHtml = `กำลังดำเนินการคืนเงิน <strong>${esc(formatBaht(input.refundAmount))}</strong> — จะแจ้งอีกครั้งเมื่อสำเร็จ`;
    tone = "warn";
  }

  const text = `สวัสดี ${input.guestName},

การจอง ${input.ref} ที่ "${input.stayName}" ถูกยกเลิกแล้ว

สถานะการคืนเงิน: ${statusText}

ดูการจองของคุณ: ${input.myTripsUrl}

WanderGo`;

  const html = layout(
    subject,
    [
      heading("ยกเลิกการจองแล้ว", "Booking cancelled"),
      paragraph(`สวัสดี <strong>${esc(input.guestName)}</strong>,`),
      paragraph(
        `การจอง <strong>${esc(input.ref)}</strong> ที่ <strong>${esc(input.stayName)}</strong> ถูกยกเลิกแล้ว`,
      ),
      infoBox(statusHtml, tone),
      button(input.myTripsUrl, "ดูการจองของฉัน"),
    ].join(""),
  );

  return { subject, text, html };
}

// ---------- 5) ประกาศได้รับอนุมัติ / ถูกตีกลับ ----------

export type StayReviewInput = {
  hostName: string;
  stayName: string;
  reason?: string | null;
  listingsUrl: string;
};

export function stayApprovedEmail(input: StayReviewInput): EmailContent {
  const subject = `ประกาศ "${input.stayName}" ได้รับอนุมัติแล้ว`;
  const text = `สวัสดี ${input.hostName},

ประกาศที่พัก "${input.stayName}" ของคุณได้รับการอนุมัติและเผยแพร่บน WanderGo แล้ว

ดูประกาศ: ${input.listingsUrl}

WanderGo`;

  const html = layout(
    subject,
    [
      heading("ประกาศของคุณเผยแพร่แล้ว", "Your listing is live"),
      paragraph(`สวัสดี <strong>${esc(input.hostName)}</strong>,`),
      infoBox(
        `<strong>${esc(input.stayName)}</strong> ผ่านการตรวจสอบและเปิดให้จองแล้ว`,
        "success",
      ),
      button(input.listingsUrl, "ดูประกาศของฉัน"),
    ].join(""),
  );

  return { subject, text, html };
}

export function stayRejectedEmail(input: StayReviewInput): EmailContent {
  const reason = input.reason?.trim() || "ข้อมูลยังไม่ครบตามเงื่อนไข";
  const subject = `ประกาศ "${input.stayName}" ถูกตีกลับ`;
  const text = `สวัสดี ${input.hostName},

ประกาศที่พัก "${input.stayName}" ถูกตีกลับด้วยเหตุผล:
${reason}

แก้ไขข้อมูลแล้วส่งตรวจใหม่ได้ที่: ${input.listingsUrl}

WanderGo`;

  const html = layout(
    subject,
    [
      heading("ประกาศถูกตีกลับ", "Listing needs changes"),
      paragraph(`สวัสดี <strong>${esc(input.hostName)}</strong>,`),
      infoBox(`เหตุผล: <strong>${esc(reason)}</strong>`, "warn"),
      paragraph("แก้ไขข้อมูลให้ครบแล้วกดส่งตรวจใหม่ได้ทันที"),
      button(input.listingsUrl, "แก้ไขประกาศ"),
    ].join(""),
  );

  return { subject, text, html };
}

// ---------- 6) รถเช่า: รับคำขอ / อนุมัติ / ยกเลิก / ใบเสร็จ ----------

export type RentalReceivedInput = {
  guestName: string;
  ref: string;
  vehicleName: string;
  branchName: string;
  pickupAt: Date | string | null;
  dropoffAt: Date | string | null;
  days: number;
  totalPrice: number;
  depositAmount: number;
  status: "RESERVED" | "PENDING_PARTNER";
  myTripsUrl: string;
};

export function rentalReceivedEmail(input: RentalReceivedInput): EmailContent {
  const waiting = input.status === "PENDING_PARTNER";
  const subject = waiting
    ? `ได้รับคำขอเช่ารถ ${input.ref} — รอผู้ให้บริการยืนยัน`
    : `ยืนยันการจองรถเช่า ${input.ref} แล้ว`;

  const statusText = waiting
    ? "รอผู้ให้บริการรถเช่ายืนยัน (โดยปกติภายใน 24 ชั่วโมง)"
    : "ผู้ให้บริการยืนยันการจองแล้ว — กรุณาชำระเงินและรับรถที่สาขาตามนัด";

  const text = `สวัสดี ${input.guestName},

${waiting ? "เราได้รับคำขอเช่ารถของคุณแล้ว" : "การจองรถเช่าของคุณได้รับการยืนยันแล้ว"}

เลขอ้างอิง: ${input.ref}
รถ: ${input.vehicleName}
สาขา: ${input.branchName}
รับรถ: ${formatDateTH(input.pickupAt)}
คืนรถ: ${formatDateTH(input.dropoffAt)} (${input.days} วัน)
ค่าเช่ารวม: ${formatBaht(input.totalPrice)}
มัดจำ: ${formatBaht(input.depositAmount)}

สถานะ: ${statusText}

ดูการจอง: ${input.myTripsUrl}

WanderGo`;

  const html = layout(
    subject,
    [
      heading(
        waiting ? "ได้รับคำขอเช่ารถแล้ว" : "ยืนยันการจองรถเช่าแล้ว",
        waiting ? "Rental request received" : "Rental confirmed",
      ),
      paragraph(`สวัสดี <strong>${esc(input.guestName)}</strong>,`),
      infoBox(statusText, waiting ? "warn" : "success"),
      detailTable([
        ["เลขอ้างอิง / Reference", input.ref],
        ["รถ / Vehicle", input.vehicleName],
        ["สาขา / Branch", input.branchName],
        ["รับรถ / Pick-up", formatDateTH(input.pickupAt)],
        ["คืนรถ / Drop-off", formatDateTH(input.dropoffAt)],
        ["ระยะเวลา", `${input.days} วัน`],
        ["ค่าเช่ารวม / Rental total", formatBaht(input.totalPrice)],
        ["มัดจำ / Deposit", formatBaht(input.depositAmount)],
      ]),
      button(input.myTripsUrl, "ดูการจองของฉัน"),
      paragraph(
        `<span style="font-size:13px;color:${MUTED};">กรุณานำใบขับขี่และบัตรประชาชน/พาสปอร์ตตัวจริงไปแสดงที่สาขา</span>`,
      ),
    ].join(""),
  );

  return { subject, text, html };
}

export type RentalDecisionInput = {
  guestName: string;
  ref: string;
  vehicleName: string;
  approved: boolean;
  reason?: string | null;
  myTripsUrl: string;
};

export function rentalDecisionEmail(input: RentalDecisionInput): EmailContent {
  const subject = input.approved
    ? `ผู้ให้บริการยืนยันการจองรถเช่า ${input.ref}`
    : `คำขอเช่ารถ ${input.ref} ไม่ได้รับการอนุมัติ`;

  if (input.approved) {
    const text = `สวัสดี ${input.guestName},

ผู้ให้บริการยืนยันการจองรถเช่า ${input.ref} (${input.vehicleName}) แล้ว
กรุณาชำระเงินและรับรถที่สาขาตามนัด

ดูการจอง: ${input.myTripsUrl}

WanderGo`;

    const html = layout(
      subject,
      [
        heading("ผู้ให้บริการยืนยันการจองแล้ว", "Rental approved"),
        paragraph(`สวัสดี <strong>${esc(input.guestName)}</strong>,`),
        infoBox(
          `การจอง <strong>${esc(input.ref)}</strong> (${esc(input.vehicleName)}) ได้รับการยืนยันแล้ว`,
          "success",
        ),
        paragraph("กรุณาชำระเงินและรับรถที่สาขาตามวันและเวลาที่จองไว้"),
        button(input.myTripsUrl, "ดูรายละเอียดการจอง"),
      ].join(""),
    );
    return { subject, text, html };
  }

  const reason = input.reason?.trim() || "รถไม่ว่างในช่วงเวลาที่เลือก";
  const text = `สวัสดี ${input.guestName},

ขออภัย คำขอเช่ารถ ${input.ref} (${input.vehicleName}) ไม่ได้รับการอนุมัติ
เหตุผล: ${reason}

คุณสามารถเลือกวันหรือรถคันอื่นได้ที่: ${input.myTripsUrl}

WanderGo`;

  const html = layout(
    subject,
    [
      heading("คำขอไม่ได้รับการอนุมัติ", "Rental request declined"),
      paragraph(`สวัสดี <strong>${esc(input.guestName)}</strong>,`),
      infoBox(`เหตุผล: <strong>${esc(reason)}</strong>`, "warn"),
      paragraph("คุณสามารถเลือกวันหรือรถคันอื่นได้ทันที"),
      button(input.myTripsUrl, "เลือกวัน/รถใหม่"),
    ].join(""),
  );

  return { subject, text, html };
}

export type RentalCancelledInput = {
  guestName: string;
  ref: string;
  vehicleName: string;
  depositRefunded: boolean;
  depositAmount: number;
  myTripsUrl: string;
};

export function rentalCancelledEmail(input: RentalCancelledInput): EmailContent {
  const subject = `ยกเลิกการจองรถเช่า ${input.ref} แล้ว`;
  const refundText = input.depositRefunded
    ? `คืนมัดจำ ${formatBaht(input.depositAmount)} แล้ว (จะปรากฏในบัญชีภายใน 5–10 วันทำการ)`
    : "ไม่มีการชำระเงิน จึงไม่มีรายการคืนเงิน";

  const text = `สวัสดี ${input.guestName},

การจองรถเช่า ${input.ref} (${input.vehicleName}) ถูกยกเลิกแล้ว
สถานะมัดจำ: ${refundText}

ดูการจอง: ${input.myTripsUrl}

WanderGo`;

  const html = layout(
    subject,
    [
      heading("ยกเลิกการจองรถเช่าแล้ว", "Rental cancelled"),
      paragraph(`สวัสดี <strong>${esc(input.guestName)}</strong>,`),
      paragraph(
        `การจอง <strong>${esc(input.ref)}</strong> (${esc(input.vehicleName)}) ถูกยกเลิกแล้ว`,
      ),
      infoBox(refundText, input.depositRefunded ? "success" : "info"),
      button(input.myTripsUrl, "ดูการจองของฉัน"),
    ].join(""),
  );

  return { subject, text, html };
}

export type RentalPaidInput = {
  guestName: string;
  ref: string;
  vehicleName: string;
  branchName: string;
  rentalTotal: number;
  vatAmount: number;
  depositAmount: number;
  paidAt: Date | string | null;
  myTripsUrl: string;
};

export function rentalPaidEmail(input: RentalPaidInput): EmailContent {
  const subject = `ใบเสร็จค่าเช่ารถ ${input.ref}`;
  const text = `สวัสดี ${input.guestName},

ได้รับชำระค่าเช่ารถสำหรับการจอง ${input.ref} แล้ว

รถ: ${input.vehicleName}
สาขา: ${input.branchName}
ค่าเช่ารวม VAT: ${formatBaht(input.rentalTotal)}
มัดจำ (คืนเมื่อคืนรถ): ${formatBaht(input.depositAmount)}
ชำระเมื่อ: ${formatDateTH(input.paidAt)}

ดูการจอง: ${input.myTripsUrl}

WanderGo`;

  const html = layout(
    subject,
    [
      heading("ได้รับชำระค่าเช่ารถแล้ว", "Rental payment received"),
      paragraph(`สวัสดี <strong>${esc(input.guestName)}</strong>,`),
      infoBox(
        `ชำระ <strong>${esc(formatBaht(input.rentalTotal))}</strong> สำหรับการจอง <strong>${esc(input.ref)}</strong>`,
        "success",
      ),
      detailTable([
        ["รถ / Vehicle", input.vehicleName],
        ["สาขา / Branch", input.branchName],
        ["ค่าเช่ารวม VAT / Total incl. VAT", formatBaht(input.rentalTotal)],
        ["VAT / VAT amount", formatBaht(input.vatAmount)],
        ["มัดจำ / Deposit", formatBaht(input.depositAmount)],
        ["ชำระเมื่อ / Paid on", formatDateTH(input.paidAt)],
      ]),
      button(input.myTripsUrl, "ดูรายละเอียดการจอง"),
      paragraph(
        `<span style="font-size:13px;color:${MUTED};">มัดจำจะได้รับคืนเมื่อคืนรถในสภาพเรียบร้อย ตามเงื่อนไขของสาขา</span>`,
      ),
    ].join(""),
  );

  return { subject, text, html };
}

export type PartnerNewRentalInput = {
  partnerName: string;
  ref: string;
  vehicleName: string;
  guestName: string;
  guestPhone?: string | null;
  pickupAt: Date | string | null;
  dropoffAt: Date | string | null;
  days: number;
  totalPrice: number;
  partnerUrl: string;
};

export function partnerNewRentalEmail(input: PartnerNewRentalInput): EmailContent {
  const subject = `คำขอเช่ารถใหม่ ${input.ref} (${input.vehicleName})`;
  const text = `สวัสดี ${input.partnerName},

มีคำขอเช่ารถใหม่ที่ "${input.vehicleName}"

เลขอ้างอิง: ${input.ref}
ผู้เช่า: ${input.guestName}${input.guestPhone ? ` (${input.guestPhone})` : ""}
รับรถ: ${formatDateTH(input.pickupAt)}
คืนรถ: ${formatDateTH(input.dropoffAt)} (${input.days} วัน)
ค่าเช่า: ${formatBaht(input.totalPrice)}

กรุณาอนุมัติหรือตีกลับภายใน 24 ชั่วโมง: ${input.partnerUrl}

WanderGo`;

  const html = layout(
    subject,
    [
      heading("มีคำขอเช่ารถใหม่", "New rental request"),
      paragraph(`สวัสดี <strong>${esc(input.partnerName)}</strong>,`),
      infoBox("กรุณาตรวจสอบและอนุมัติ/ตีกลับภายใน 24 ชั่วโมง", "warn"),
      detailTable([
        ["เลขอ้างอิง / Reference", input.ref],
        ["รถ / Vehicle", input.vehicleName],
        ["ผู้เช่า / Guest", input.guestName],
        ...(input.guestPhone ? ([["โทร / Phone", input.guestPhone]] as Array<[string, string]>) : []),
        ["รับรถ / Pick-up", formatDateTH(input.pickupAt)],
        ["คืนรถ / Drop-off", formatDateTH(input.dropoffAt)],
        ["ระยะเวลา", `${input.days} วัน`],
        ["ค่าเช่า / Total", formatBaht(input.totalPrice)],
      ]),
      button(input.partnerUrl, "เปิดรายการจองของพาร์ตเนอร์"),
    ].join(""),
  );

  return { subject, text, html };
}

// ---------- 7) อีเมลทดสอบระบบ SMTP ----------

export function testEmail(sentAt = new Date()): EmailContent {
  const subject = "ทดสอบระบบอีเมล WanderGo";
  const stamp = formatDateTH(sentAt);
  const text = `อีเมลทดสอบจาก WanderGo

หากคุณได้รับอีเมลนี้ แสดงว่าการตั้งค่า SMTP ทำงานถูกต้อง
เวลา: ${stamp}

WanderGo`;

  const html = layout(
    subject,
    [
      heading("ระบบอีเมลทำงานปกติ", "SMTP test successful"),
      paragraph("หากคุณได้รับอีเมลนี้ แสดงว่าการตั้งค่า SMTP ของ WanderGo ทำงานถูกต้อง"),
      infoBox(`เวลาที่ส่ง: <strong>${esc(stamp)}</strong>`, "success"),
    ].join(""),
  );

  return { subject, text, html };
}
