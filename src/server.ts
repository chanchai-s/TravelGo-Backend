import express from "express";
import type { NextFunction, Request, Response } from "express";
import "dotenv/config";
import cors from "cors";
import path from "node:path";
import http from "node:http";
import { randomUUID } from "node:crypto";
import prisma from "./lib/prismaClient";
import authRoutes from "./routes/auth.routes";
import googleRoutes from "./routes/google.routes";
import rabitRoutes from "./routes/rabit.routes"; 
import fightRoutes from "./routes/flight.routes";
import hostRouter from "./routes/host.routes";
import mediaRoutes from "./routes/media.routes";
import activitiesRoutes from "./routes/activities.routes";
import vouchersRoutes from "./routes/vouchers.routes";
import attractionsRoutes from "./routes/attractions.routes";
import postRoutes from "./routes/posts.routes";
import stayRoutes from "./routes/stay.routes";
import uploadRoutes from "./routes/upload.routes";
import adminRoutes from "./routes/admin.routes";
import bookingRoutes from "./routes/booking.routes";
import partnerRoutes from "./routes/partner.routes";
import partnerVehicleRoutes from "./routes/partnerVehicle.routes";
import vehicleCatalogRoutes from "./routes/vehicleCatalog.routes";
import rideRoutes from "./routes/ride.routes";
import driverRoutes from "./routes/driver.routes";
import adminRideRoutes from "./routes/adminRide.routes";
import savedAddressRoutes from "./routes/savedAddress.routes";
import commerceRoutes from "./routes/commerce.routes";
import { initRideSocket } from "./lib/rideRealtime";
import { ensureUploadDir, ensurePrivateUploadDir } from "./lib/upload";
import { startDraftCleanup } from "./jobs/draftCleanup";
import { startUploadCleanup } from "./jobs/uploadCleanup";
import { startRideExpiry } from "./jobs/rideExpiry";
import { startBookingCleanup } from "./jobs/bookingCleanup";

const app = express();
const PORT = Number(process.env.PORT || 4000);
const isProd = process.env.NODE_ENV === "production";

// อยู่หลัง reverse proxy (Railway/Render/Nginx) ต้องเชื่อ X-Forwarded-For 1 ชั้น
// เพื่อให้ rate limit / log ได้ IP จริง และไม่เปิดช่องให้ปลอม IP
app.set("trust proxy", 1);

// origin ที่อนุญาต อ่านจาก env เพื่อใช้ได้ทั้ง dev และ production
function allowedOrigins(): string[] {
  const list = (process.env.CORS_ORIGINS ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter((value) => value !== "");

  if (process.env.FRONT_URL) {
    list.push(process.env.FRONT_URL.trim());
  }

  if (!isProd) {
    list.push("http://localhost:3000", "http://localhost:3001", "http://localhost:5173");
  }

  return Array.from(new Set(list));
}

const CORS_ORIGINS = allowedOrigins();

app.use(
  cors({
    origin(origin, callback) {
      // ไม่มี Origin = การเรียกจาก server/curl/mobile app → ปล่อยผ่าน
      if (!origin) {
        callback(null, true);
        return;
      }
      callback(null, CORS_ORIGINS.includes(origin));
    },
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
    credentials: true,
  }),
);

// health check สำหรับ load balancer / uptime monitor
app.get("/health", (_req, res) => {
  res.json({
    status: "ok",
    uptime: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
  });
});

// readiness = ต่อฐานข้อมูลได้จริง
app.get("/health/ready", async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ status: "ready", db: "up" });
  } catch {
    res.status(503).json({ status: "unavailable", db: "down" });
  }
});

app.use("/bookings/stripe/webhook", express.raw({ type: "application/json" }));
app.use(express.json());

// เสิร์ฟไฟล์ที่อัปโหลด (รูปที่พัก/UGC) — เอกสาร KYC เก็บนอกโฟลเดอร์นี้
app.use("/uploads", express.static(path.resolve(process.cwd(), "uploads")));
ensureUploadDir();
ensurePrivateUploadDir();

app.use("/auth", authRoutes);
app.use("/google", googleRoutes);
app.use("/rabit", rabitRoutes); 
app.use('/flights', fightRoutes);
app.use('/host', hostRouter);
app.use('/properties', hostRouter);
app.use('/media', mediaRoutes );
app.use('/', activitiesRoutes);
app.use('/', vouchersRoutes);
app.use('/', attractionsRoutes);
app.use('/', postRoutes);
app.use('/', vehicleCatalogRoutes);
app.use('/stays', stayRoutes);
app.use('/upload', uploadRoutes);
app.use('/admin', adminRoutes);
app.use('/bookings', bookingRoutes);
app.use('/partner', partnerRoutes);
app.use('/partner', partnerVehicleRoutes);
app.use('/', rideRoutes);
app.use('/driver', driverRoutes);
app.use('/saved-addresses', savedAddressRoutes);
app.use('/admin', adminRideRoutes);
app.use('/commerce', commerceRoutes);

// ตอบ error เป็น JSON เสมอ เพื่อให้ front อ่าน message ไปแสดงได้ (เดิม Express ตอบเป็น HTML)
app.use((err: any, req: Request, res: Response, _next: NextFunction) => {
  const status = Number(err?.status ?? err?.statusCode ?? 500);
  const requestId = randomUUID();

  res.setHeader("x-request-id", requestId);

  // 5xx = ความผิดฝั่งเรา ห้ามส่งรายละเอียดภายใน (SQL/stack) ออกไปให้ client
  if (status >= 500) {
    console.error(`[server][${requestId}]`, err);
    res.status(status).json({
      success: false,
      message: "เกิดข้อผิดพลาดภายในระบบ กรุณาลองใหม่อีกครั้ง",
      requestId,
    });
    return;
  }

  const fallback = "คำขอไม่ถูกต้อง";
  const message = String(err?.message ?? fallback) || fallback;
  res.status(status).json({ success: false, message, requestId });
});

// path ที่ไม่มีอยู่จริงให้ตอบ JSON ไม่ใช่ HTML
app.use((_req: Request, res: Response) => {
  res.status(404).json({ success: false, message: "ไม่พบเส้นทางที่ร้องขอ" });
});

startDraftCleanup();
startUploadCleanup();
startRideExpiry();
startBookingCleanup();

// ใช้ http server ตรง ๆ เพื่อให้ Socket.IO (tracking + chat + SOS) ทำงานร่วมกัน
const server = http.createServer(app);
initRideSocket(server);

server.listen(PORT, () => {
  console.log(`Server is running on port ${PORT}`);
});