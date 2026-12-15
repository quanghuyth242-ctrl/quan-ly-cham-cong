import express from "express";
import * as EmployeeController from "../controllers/employeeController.js";

const router = express.Router();

router.get("/", EmployeeController.index);
router.get("/refresh", EmployeeController.refresh);
router.post("/", EmployeeController.create);
router.post("/:id/update", EmployeeController.update);
router.post("/:id/toggle-status", EmployeeController.toggleStatus);

export default router;
