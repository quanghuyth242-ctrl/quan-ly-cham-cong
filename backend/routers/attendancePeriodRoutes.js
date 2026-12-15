import express from "express";
import * as AttendancePeriodController from "../controllers/attendancePeriodController.js";
import { requireRoles } from "../middlewares/authMiddleware.js";

const router = express.Router();

router.get("/", requireRoles(["admin", "hr"]), AttendancePeriodController.index);
router.post("/close", requireRoles(["admin", "hr"]), AttendancePeriodController.close);
router.post("/reopen", requireRoles(["admin"]), AttendancePeriodController.reopen); // chỉ admin mở khóa

export default router;
