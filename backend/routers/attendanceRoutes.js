import express from "express";

import {
    renderAttendancePage,
    getAttendanceData,
    saveDayStatus,
    faceAttendance,
    faceQuickAttendance,
    qrFaceAttendance,
    manualAttendance,
    gpsAttendance,
    saveGpsSettings
} from "../controllers/attendanceController.js";
import * as AdminAttendanceController from "../controllers/attendanceController.js";
import * as AttendanceQrController from "../controllers/attendanceQrController.js";
import { requireAdmin, requireAdminApi } from "../middlewares/authMiddleware.js";

const router = express.Router();

// Dữ liệu chấm công không nên bị lưu cache ở trình duyệt/proxy.
router.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
});

// Chuyển hướng link cũ sang báo cáo mới nhưng giữ nguyên bộ lọc trên URL.
const redirectWithQuery = (target) => (req, res) => {
    const queryIndex = req.originalUrl.indexOf("?");
    const query = queryIndex === -1 ? "" : req.originalUrl.slice(queryIndex);
    return res.redirect(`${target}${query}`);
};

// Hiển thị giao diện bảng chấm công
router.get("/", requireAdmin, renderAttendancePage);

// API bảng chấm công theo ngày
router.get("/data", requireAdminApi, getAttendanceData);
router.get("/events", requireAdminApi, AdminAttendanceController.getAttendanceEvents);
router.post("/day-status", requireAdminApi, saveDayStatus);

// API chấm công bằng khuôn mặt
router.post("/face", requireAdminApi, faceAttendance);
router.post("/face-quick", requireAdminApi, faceQuickAttendance);
router.post("/qr-face", requireAdminApi, qrFaceAttendance);
router.post("/qr-resolve", requireAdminApi, AttendanceQrController.resolveQrEmployee);

// API chấm công thủ công (phương thức dự phòng)
router.post("/manual", requireAdminApi, manualAttendance);
router.post("/gps", requireAdminApi, gpsAttendance);
router.post("/gps/settings", requireAdminApi, saveGpsSettings);

// Các tính năng quản lý chấm công từ nhánh main
router.get("/reports", requireAdmin, AdminAttendanceController.report);
router.get("/daily", requireAdmin, AdminAttendanceController.dailyReport);
router.get("/daily/export", requireAdmin, AdminAttendanceController.exportDailyCsv);
router.get("/period", requireAdmin, AdminAttendanceController.periodReport);
router.get("/period/export", requireAdmin, AdminAttendanceController.exportPeriodCsv);
router.get("/rate", requireAdmin, AdminAttendanceController.attendanceRateReport);
router.get("/rate/export", requireAdmin, AdminAttendanceController.exportAttendanceRateCsv);
router.get("/diligence", requireAdmin, AdminAttendanceController.diligenceReport);
router.get("/diligence/export", requireAdmin, AdminAttendanceController.exportDiligenceCsv);
// Tab "Thống kê đi muộn" đã gộp vào "Đi muộn / Về sớm"; giữ redirect cho link cũ.
router.get("/lateness", requireAdmin, redirectWithQuery("/admin/attendance/late-early"));
router.get("/lateness/export", requireAdmin, redirectWithQuery("/admin/attendance/late-early/export"));
router.get("/late-early", requireAdmin, AdminAttendanceController.lateEarlyReport);
router.get("/late-early/export", requireAdmin, AdminAttendanceController.exportLateEarlyCsv);
router.get("/absence", requireAdmin, AdminAttendanceController.absenceReport);
router.get("/absence/export", requireAdmin, AdminAttendanceController.exportAbsenceCsv);
router.get("/leave", requireAdmin, AdminAttendanceController.leaveReport);
router.get("/leave/export", requireAdmin, AdminAttendanceController.exportLeaveCsv);
router.get("/headcount", requireAdmin, AdminAttendanceController.headcountReport);
router.get("/headcount/export", requireAdmin, AdminAttendanceController.exportHeadcountCsv);
router.get("/export-reports", requireAdmin, AdminAttendanceController.exportReportsPage);
router.get("/export-reports/download", requireAdmin, AdminAttendanceController.downloadReportCsv);
router.get("/export-csv", requireAdmin, AdminAttendanceController.exportCsv);
router.get("/refresh", requireAdmin, AdminAttendanceController.refresh);
router.get("/employee/:employeeId/history", requireAdmin, AdminAttendanceController.history);
router.post("/create", requireAdmin, AdminAttendanceController.create);
router.post("/:id/update", requireAdmin, AdminAttendanceController.update);

export default router;
