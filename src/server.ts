import express from "express";
import type { NextFunction, Request, Response } from "express";
import "dotenv/config";
import cors from "cors";
import path from "node:path";
import http from "node:http";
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
import { ensureUploadDir } from "./lib/upload";
import { startDraftCleanup } from "./jobs/draftCleanup";
import { startUploadCleanup } from "./jobs/uploadCleanup";
import { startRideExpiry } from "./jobs/rideExpiry";
import { startBookingCleanup } from "./jobs/bookingCleanup";

const app = express();
const PORT = Number(process.env.PORT || 3000);

app.use(cors({
  origin: ["http://localhost:5173", "http://localhost:3000", "http://localhost:3001"],
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
  credentials: true,
}));

app.use("/bookings/stripe/webhook", express.raw({ type: "application/json" }));
app.use(express.json());

// เสิร์ฟไฟล์ที่อัปโหลด (รูปที่พัก + เอกสารยืนยัน)
app.use("/uploads", express.static(path.resolve(process.cwd(), "uploads")));
ensureUploadDir();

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
app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
  const status = Number(err?.status ?? err?.statusCode ?? 500);
  const fallback = status >= 500 ? "เกิดข้อผิดพลาดภายในระบบ" : "คำขอไม่ถูกต้อง";
  const message = String(err?.message ?? fallback) || fallback;

  if (status >= 500) {
    console.error("[server]", err);
  }

  res.status(status).json({ success: false, message });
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