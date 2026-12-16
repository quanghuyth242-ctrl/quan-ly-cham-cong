import { Router } from "express";
import * as AccountRequestController from "../controllers/AccountRequestController.js";
import { requireSameOrigin } from "../middlewares/authMiddleware.js";

const router = Router();

router.get("/", AccountRequestController.index);
router.post("/:id/approve", requireSameOrigin, AccountRequestController.approve);
router.post("/:id/reject", requireSameOrigin, AccountRequestController.reject);

export default router;
