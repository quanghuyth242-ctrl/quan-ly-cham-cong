import express from "express";
import * as LeaveRequestController from "../controllers/LeaveRequestController.js";
import { requireRoles } from "../middlewares/authMiddleware.js";

const router = express.Router();

// Admin/manager/hr xem và xử lý; nhân viên tạo đơn qua /requests (hoặc form này nếu có quyền)
router.get("/", requireRoles(["admin", "manager", "hr"]), LeaveRequestController.index);
router.post("/leave", requireRoles(["admin", "manager", "hr", "employee"]), LeaveRequestController.createLeave);
router.post("/explanation", requireRoles(["admin", "manager", "hr", "employee"]), LeaveRequestController.createExplanation);
router.post("/:id/approve", requireRoles(["admin", "manager", "hr"]), LeaveRequestController.approve);
router.post("/:id/reject", requireRoles(["admin", "manager", "hr"]), LeaveRequestController.reject);

export default router;
