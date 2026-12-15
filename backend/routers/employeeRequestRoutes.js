import express from "express";
import {
    index,
    createLeave,
    createExplanation
} from "../controllers/employeeRequestController.js";
import { requireAuth } from "../middlewares/authMiddleware.js";

const router = express.Router();

router.use(requireAuth);

router.get("/", index);
router.post("/leave", createLeave);
router.post("/explanation", createExplanation);

export default router;
