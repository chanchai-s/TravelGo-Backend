import express from "express";
import {
  listUserPosts,
  createUserPost,
  updateUserPost,
  deleteUserPost,
  togglePostLike,
  listPostComments,
  addPostComment,
  deletePostComment,
  reportPost,
} from "../controllers/posts.controllers";
import authCheck, { optionalAuth } from "../middleware/error.middleware";
import { rateLimitFor } from "../middleware/rateLimit.middleware";

const postRoutes = express.Router();

postRoutes.get("/posts", optionalAuth, listUserPosts);
postRoutes.post("/posts", authCheck, rateLimitFor("submit"), createUserPost);
postRoutes.patch("/posts/:id", authCheck, updateUserPost);
postRoutes.delete("/posts/:id", authCheck, deleteUserPost);
postRoutes.post("/posts/:id/like", authCheck, rateLimitFor("submit"), togglePostLike);
postRoutes.get("/posts/:id/comments", optionalAuth, listPostComments);
postRoutes.post("/posts/:id/comments", authCheck, rateLimitFor("submit"), addPostComment);
postRoutes.delete("/posts/:id/comments/:commentId", authCheck, deletePostComment);
postRoutes.post("/posts/:id/report", authCheck, rateLimitFor("submit"), reportPost);

export default postRoutes;
