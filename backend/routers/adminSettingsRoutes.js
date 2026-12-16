import express from "express";
import * as SettingsController from "../controllers/SettingsController.js";

const router = express.Router();

router.get("/", SettingsController.index);
router.post("/", SettingsController.update);
router.post("/work-hours/create", SettingsController.createWorkHour);
router.post("/work-hours/:id/update", SettingsController.updateWorkHour);
router.post("/users/:id/permissions", SettingsController.updateUserPermission);

export default router;
