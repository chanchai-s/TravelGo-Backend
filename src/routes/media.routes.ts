import express from "express";
import { uploadMedia, getMediaFeed, getMediaById } from "../controllers/media.controllers";
import { togglePostLike, listPostComments, addPostComment } from "../controllers/posts.controllers";
import { upload } from "../middleware/multer.middleware";
import authCheck, { optionalAuth } from "../middleware/error.middleware";
import { rateLimitFor } from "../middleware/rateLimit.middleware";

const mediaRoutes = express.Router();

// อัปโหลดรูป/วิดีโอ (ต้องล็อกอิน + จำกัดความถี่)
mediaRoutes.post("/upload", authCheck, rateLimitFor("upload"), upload.single("file"), uploadMedia);

// ฟีดรวม (โพสต์ที่เผยแพร่เท่านั้น)
mediaRoutes.get("/feed", optionalAuth, getMediaFeed);

// like/comment ใช้ UserPost เป็นเจ้าของ — path เดิมยังคงใช้ได้
mediaRoutes.post("/:id/like", authCheck, rateLimitFor("submit"), togglePostLike);
mediaRoutes.get("/:id/comments", optionalAuth, listPostComments);
mediaRoutes.post("/:id/comments", authCheck, rateLimitFor("submit"), addPostComment);

// ดูโพสต์เดี่ยว
mediaRoutes.get("/:id", optionalAuth, getMediaById);

export default mediaRoutes;
