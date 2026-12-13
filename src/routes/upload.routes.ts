import { Router } from "express";
import authCheck, { requireAdmin } from "../middleware/error.middleware";
import { rateLimitFor } from "../middleware/rateLimit.middleware";
import { getPrivateDoc, uploadDoc, uploadFile, uploadImage } from "../controllers/upload.controllers";

const uploadRouter = Router();

// รูปที่พัก/UGC: ต้องล็อกอิน (กันการอัปโหลดไม่จำกัดและตรวจเจ้าของได้)
uploadRouter.post("/image", authCheck, rateLimitFor("upload"), uploadImage, uploadFile);
// เอกสารยืนยันตัวตน: ต้องล็อกอิน และเก็บนอก public dir
uploadRouter.post("/doc", authCheck, rateLimitFor("upload"), uploadDoc, uploadFile);
// ดาวน์โหลดเอกสาร: เฉพาะแอดมิน
uploadRouter.get("/doc/:name", authCheck, requireAdmin, getPrivateDoc);

export default uploadRouter;
