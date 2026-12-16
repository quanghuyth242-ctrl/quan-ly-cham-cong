import express from "express";
import * as EmployeeController from "../controllers/employeeController.js";
import * as EmployeeQrController from "../controllers/employeeQrController.js";

const router = express.Router();

router.get("/", EmployeeController.index);
router.get("/refresh", EmployeeController.refresh);
router.get("/annual-leave", EmployeeController.annualLeaveReport);
router.get("/annual-leave/export", EmployeeController.exportAnnualLeaveReport);
router.post("/annual-leave/bulk", EmployeeController.bulkUpdateAnnualLeaveQuota);
router.get("/:id/qr", EmployeeQrController.employeeQrImage);
router.get("/:id", EmployeeController.profile);
router.post("/", EmployeeController.create);
router.post("/:id/update", EmployeeController.update);
router.post("/:id/rest-day", EmployeeController.updateWeeklyRestDay);
router.post("/:id/annual-leave-quota", EmployeeController.updateAnnualLeaveQuota);
router.post("/:id/toggle-status", EmployeeController.toggleStatus);
router.post("/:id/delete", EmployeeController.remove);

export default router;
