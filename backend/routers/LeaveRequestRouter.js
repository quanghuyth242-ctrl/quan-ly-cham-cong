import express from "express";
import * as LeaveRequestController from "../controllers/LeaveRequestController.js";

const router = express.Router();

router.get("/", LeaveRequestController.index);
router.get("/sync-state", LeaveRequestController.requestsSyncState);
router.get("/:id/tracking", LeaveRequestController.getAdminRequestTracking);
router.get("/:id/makeup-preview", LeaveRequestController.makeupPreview);
router.get("/:id/late-makeup-preview", LeaveRequestController.lateMakeupPreview);
router.get("/:id/early-makeup-preview", LeaveRequestController.earlyMakeupPreview);
router.get("/:id", LeaveRequestController.detail);
router.post("/explanation", LeaveRequestController.createExplanation);
router.post("/business-trip", LeaveRequestController.createBusinessTrip);
router.post("/overtime", LeaveRequestController.createOvertime);
router.post("/bulk/:decision", LeaveRequestController.bulkReviewRequests);
router.post("/:id/approve", (req, res) => {
    req.params.decision = "approve";
    return LeaveRequestController.reviewRequest(req, res);
});
router.post("/:id/reject", (req, res) => {
    req.params.decision = "reject";
    return LeaveRequestController.reviewRequest(req, res);
});

export default router;
