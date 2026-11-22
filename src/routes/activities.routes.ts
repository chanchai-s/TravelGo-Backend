import express from "express";
import authCheck, { requireAdmin } from "../middleware/error.middleware";
import { listActivities, getActivity, createActivityBooking, adminListActivities, adminCreateActivity, adminUpdateActivity, adminDeleteActivity, adminApproveActivity, adminRejectActivity, hostSubmitActivity, hostListActivities } from "../controllers/activities.controllers";

const router = express.Router();

router.get("/activities", listActivities);
router.get("/activities/:id", getActivity);
router.post("/activities/:id/book", authCheck, createActivityBooking);

router.get("/admin/activities", authCheck, requireAdmin, adminListActivities);
router.post("/admin/activities", authCheck, requireAdmin, adminCreateActivity);
router.patch("/admin/activities/:id", authCheck, requireAdmin, adminUpdateActivity);
router.delete("/admin/activities/:id", authCheck, requireAdmin, adminDeleteActivity);
router.post("/admin/activities/:id/approve", authCheck, requireAdmin, adminApproveActivity);
router.post("/admin/activities/:id/reject", authCheck, requireAdmin, adminRejectActivity);

router.post("/host/activities", authCheck, hostSubmitActivity);
router.get("/host/activities", authCheck, hostListActivities);

export default router;
