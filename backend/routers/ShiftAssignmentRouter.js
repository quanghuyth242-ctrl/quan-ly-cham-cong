import express from "express";
import * as ShiftAssignmentController from "../controllers/ShiftAssignmentController.js";

const router = express.Router();

router.get("/", ShiftAssignmentController.index);
router.get("/sync-state", ShiftAssignmentController.syncState);
router.get("/employee-calendar", ShiftAssignmentController.employeeCalendar);
router.post("/auto/preview", ShiftAssignmentController.autoPreview);
router.post("/auto/apply", ShiftAssignmentController.autoApply);
router.post("/create", ShiftAssignmentController.create);
router.post("/:id/update", ShiftAssignmentController.update);
router.post("/:id/cancel", ShiftAssignmentController.cancel);
router.post("/:id/adjust", ShiftAssignmentController.adjust);

export default router;
