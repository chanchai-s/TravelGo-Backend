import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  bookingReceivedEmail,
  paymentReceiptEmail,
  hostNewBookingEmail,
  bookingCancelledEmail,
  stayApprovedEmail,
  stayRejectedEmail,
  testEmail,
  rentalReceivedEmail,
  rentalDecisionEmail,
  rentalCancelledEmail,
  rentalPaidEmail,
  partnerNewRentalEmail,
} from "../src/lib/emailTemplates";

/**
 * สร้างไฟล์ HTML ของอีเมลทุกแบบเพื่อตรวจหน้าตา
 * ใช้งาน: npm run email:preview
 * ไฟล์จะถูกเขียนไว้ในโฟลเดอร์ชั่วคราว (ไม่ปนกับ repo)
 */
function main() {
  const dir = join(tmpdir(), "wandergo-email-previews");
  mkdirSync(dir, { recursive: true });

  const checkIn = new Date("2026-12-20T14:00:00+07:00");
  const checkOut = new Date("2026-12-23T12:00:00+07:00");

  const emails: Array<{ name: string; subject: string; html: string }> = [
    {
      name: "01-booking-received",
      ...bookingReceivedEmail({
        guestName: "สมชาย ใจดี",
        ref: "WG-8KQ4M2",
        stayName: "บ้านสวนริมคลอง เชียงใหม่",
        location: "เชียงใหม่",
        checkIn,
        checkOut,
        rooms: 1,
        guests: 2,
        totalPrice: 7500,
        discountAmount: 500,
        voucherCode: "ESCAPE500",
        myTripsUrl: "https://example.com/th/mytrips",
      }),
    },
    {
      name: "02-payment-receipt",
      ...paymentReceiptEmail({
        guestName: "สมชาย ใจดี",
        ref: "WG-8KQ4M2",
        stayName: "บ้านสวนริมคลอง เชียงใหม่",
        checkIn,
        checkOut,
        rooms: 1,
        guests: 2,
        totalPrice: 7500,
        amountPaid: 3000,
        balanceAmount: 4500,
        paidAt: new Date(),
        myTripsUrl: "https://example.com/th/mytrips",
      }),
    },
    {
      name: "03-host-new-booking",
      ...hostNewBookingEmail({
        hostName: "คุณมาลี",
        stayName: "บ้านสวนริมคลอง เชียงใหม่",
        ref: "WG-8KQ4M2",
        guestName: "สมชาย ใจดี",
        checkIn,
        checkOut,
        rooms: 1,
        guests: 2,
        gross: 7500,
        commission: 1125,
        net: 6375,
        hostUrl: "https://example.com/th/host/dashboard",
      }),
    },
    {
      name: "04-booking-cancelled",
      ...bookingCancelledEmail({
        guestName: "สมชาย ใจดี",
        ref: "WG-8KQ4M2",
        stayName: "บ้านสวนริมคลอง เชียงใหม่",
        refundState: "REFUNDED",
        refundAmount: 3000,
        myTripsUrl: "https://example.com/th/mytrips",
      }),
    },
    {
      name: "05-stay-approved",
      ...stayApprovedEmail({
        hostName: "คุณมาลี",
        stayName: "บ้านสวนริมคลอง เชียงใหม่",
        listingsUrl: "https://example.com/th/host/listings",
      }),
    },
    {
      name: "06-stay-rejected",
      ...stayRejectedEmail({
        hostName: "คุณมาลี",
        stayName: "บ้านสวนริมคลอง เชียงใหม่",
        reason: "รูปภาพไม่ชัดเจน กรุณาถ่ายใหม่ให้เห็นห้องพักและห้องน้ำชัดเจน",
        listingsUrl: "https://example.com/th/host/listings",
      }),
    },
    {
      name: "07-smtp-test",
      ...testEmail(),
    },
    {
      name: "08-rental-received",
      ...rentalReceivedEmail({
        guestName: "สมชาย ใจดี",
        ref: "RT-4KQ9M2",
        vehicleName: "Toyota Yaris 2023",
        branchName: "สาขาสุวรรณภูมิ",
        pickupAt: checkIn,
        dropoffAt: checkOut,
        days: 3,
        totalPrice: 3600,
        depositAmount: 3000,
        status: "PENDING_PARTNER",
        myTripsUrl: "https://example.com/th/mytrips",
      }),
    },
    {
      name: "09-rental-approved",
      ...rentalDecisionEmail({
        guestName: "สมชาย ใจดี",
        ref: "RT-4KQ9M2",
        vehicleName: "Toyota Yaris 2023",
        approved: true,
        myTripsUrl: "https://example.com/th/mytrips",
      }),
    },
    {
      name: "10-rental-cancelled",
      ...rentalCancelledEmail({
        guestName: "สมชาย ใจดี",
        ref: "RT-4KQ9M2",
        vehicleName: "Toyota Yaris 2023",
        depositRefunded: true,
        depositAmount: 3000,
        myTripsUrl: "https://example.com/th/mytrips",
      }),
    },
    {
      name: "11-rental-paid",
      ...rentalPaidEmail({
        guestName: "สมชาย ใจดี",
        ref: "RT-4KQ9M2",
        vehicleName: "Toyota Yaris 2023",
        branchName: "สาขาสุวรรณภูมิ",
        rentalTotal: 3600,
        vatAmount: 235,
        depositAmount: 3000,
        paidAt: new Date(),
        myTripsUrl: "https://example.com/th/mytrips",
      }),
    },
    {
      name: "12-partner-new-rental",
      ...partnerNewRentalEmail({
        partnerName: "WanderDrive Co., Ltd.",
        ref: "RT-4KQ9M2",
        vehicleName: "Toyota Yaris 2023",
        guestName: "สมชาย ใจดี",
        guestPhone: "081-234-5678",
        pickupAt: checkIn,
        dropoffAt: checkOut,
        days: 3,
        totalPrice: 3600,
        partnerUrl: "https://example.com/th/partner/rentals",
      }),
    },
  ];

  for (const email of emails) {
    const file = join(dir, `${email.name}.html`);
    writeFileSync(file, email.html, "utf8");
    console.log(`${email.subject}\n  → ${file}`);
  }

  console.log(`\nเปิดดูได้ที่โฟลเดอร์: ${dir}`);
}

main();
