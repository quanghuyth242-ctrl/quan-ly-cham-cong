import express from "express";
import * as SettingsController from "../controllers/SettingsController.js";

const router = express.Router();

router.get("/", SettingsController.index);
router.post("/", SettingsController.update);

export default router;
