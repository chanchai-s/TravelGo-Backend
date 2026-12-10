import express from "express";
import authCheck, { requireAdmin } from "../middleware/error.middleware";
import { adminListVouchers, adminCreateVoucher, adminDeleteVoucher, adminApproveVoucher, adminRejectVoucher, listMyVouchers, listPublicVouchers, validateVoucher, claimVoucher, hostCreateVoucher, hostListVouchers } from "../controllers/vouchers.controllers";

const router = express.Router();

router.get("/vouchers", listPublicVouchers);
router.get("/vouchers/me", authCheck, listMyVouchers);
router.post("/vouchers/validate", validateVoucher);
router.post("/vouchers/claim", authCheck, claimVoucher);
router.post("/host/vouchers", authCheck, hostCreateVoucher);
router.get("/host/vouchers", authCheck, hostListVouchers);

router.get("/admin/vouchers", authCheck, requireAdmin, adminListVouchers);
router.post("/admin/vouchers", authCheck, requireAdmin, adminCreateVoucher);
router.delete("/admin/vouchers/:id", authCheck, requireAdmin, adminDeleteVoucher);
router.post("/admin/vouchers/:id/approve", authCheck, requireAdmin, adminApproveVoucher);
router.post("/admin/vouchers/:id/reject", authCheck, requireAdmin, adminRejectVoucher);

export default router;
