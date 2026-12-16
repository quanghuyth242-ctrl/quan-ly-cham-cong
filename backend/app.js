import "dotenv/config";
import express from "express";
import path from "path";
import session from "express-session";
import { fileURLToPath } from "url";

import { db } from "./config/db.js";
import AuthRouter from "./routers/AuthRouter.js";
import WorkShiftRouter from "./routers/WorkShiftRouter.js";
import ShiftAssignmentRouter from "./routers/ShiftAssignmentRouter.js";
import FaceRouter from "./routers/FaceRouter.js";
import AttendanceRouter from "./routers/attendanceRoutes.js";
import LeaveRequestRouter from "./routers/LeaveRequestRouter.js";
import * as LeaveRequestController from "./controllers/LeaveRequestController.js";
import * as ShiftAssignmentController from "./controllers/ShiftAssignmentController.js";
import { requireAdmin, requireAdminApi, requireAuth } from "./middlewares/authMiddleware.js";
import * as AccountRequestController from "./controllers/AccountRequestController.js";
import { getOverviewData, getOverviewNotifications } from "./services/notificationService.js";
import { getQrSecretState } from "./services/qrAttendanceService.js";
import adminDeviceRoutes from "./routers/adminDeviceRoutes.js";
import adminEmployeeRoutes from "./routers/adminEmployeeRoutes.js";
import adminDepartmentRoutes from "./routers/adminDepartmentRoutes.js";
import adminPositionRoutes from "./routers/adminPositionRoutes.js";
import adminSettingsRoutes from "./routers/adminSettingsRoutes.js";
import adminAccountRequestRoutes from "./routers/adminAccountRequestRoutes.js";
import { addClient } from "./services/realtimeService.js";
import { startAutoShiftScheduler } from "./services/autoShiftSchedulerService.js";
import { startRequestResponseScheduler } from "./services/requestResponseSchedulerService.js";
import { ensureAnnualLeaveQuotaTable } from "./services/annualLeaveQuotaService.js";
import * as ShiftNotificationModel from "./models/ShiftNotificationModel.js";
import * as LateMakeupModel from "./models/LateMakeupModel.js";
import * as EarlyMakeupModel from "./models/EarlyMakeupModel.js";
import * as EmployeeModel from "./models/EmployeeModel.js";
import * as AttendanceRequestModel from "./models/AttendanceRequestModel.js";
import * as AccountRequestModel from "./models/AccountRequestModel.js";
import deviceApiRoutes from "./routers/deviceApiRoutes.js";
const app = express();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "../frontend/views"));

// Thư viện và model nhận diện khuôn mặt được phục vụ cục bộ.
app.use(
    "/vendor/face-api/models",
    express.static(
        path.join(__dirname, "../node_modules/@vladmandic/face-api/model"),
        { maxAge: "7d" }
    )
);
app.use(
    "/vendor/face-api",
    express.static(
        path.join(__dirname, "../node_modules/@vladmandic/face-api/dist"),
        { maxAge: "1d" }
    )
);
// Thư viện đọc QR (jsQR) phục vụ cục bộ cho luồng quét QR + khuôn mặt.
app.use(
    "/vendor/jsqr",
    express.static(
        path.join(__dirname, "../node_modules/jsqr/dist"),
        { maxAge: "1d" }
    )
);

app.use(express.urlencoded({ extended: true }));
app.use(express.json());

app.use(express.static(path.join(__dirname, "../frontend/public")));

const isProduction = process.env.NODE_ENV === "production";
// COOKIE_SECURE=1 khi chạy HTTPS, =0 khi chạy HTTP nội bộ; bỏ trống thì theo NODE_ENV.
const cookieSecure = process.env.COOKIE_SECURE
    ? process.env.COOKIE_SECURE === "1"
    : isProduction;
const sessionSecret = process.env.SESSION_SECRET;
if (!sessionSecret) {
    if (isProduction) {
        console.error("Missing required environment variable: SESSION_SECRET");
        process.exit(1);
    }
    console.warn("[WARN] SESSION_SECRET is not set. Using an insecure development-only secret.");
}

// Khi chạy production phía sau reverse proxy, đặt TRUST_PROXY=1 để Express
// tin header X-Forwarded-* (cần cho cookie secure và IP rate limit đúng).
if (process.env.TRUST_PROXY === "1") {
    app.set("trust proxy", 1);
}

app.use(session({
    secret: sessionSecret || "dev-only-insecure-secret-change-me",
    resave: false,
    saveUninitialized: false,
    cookie: {
        httpOnly: true,
        sameSite: "lax",
        secure: cookieSecure,
        maxAge: 1000 * 60 * 60 * 24
    }
}));

// Không cache các trang động: sau khi đăng xuất, nút Back của trình duyệt
// cũng không thể hiển thị lại nội dung cũ khi chưa đăng nhập.
app.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
});

// Chặn tập trung mọi truy cập chưa đăng nhập. Chỉ các đường dẫn thật sự
// công khai mới được đi tiếp; mọi URL khác đều bị đưa về trang đăng nhập.
// Nhờ vậy các route thêm sau này cũng được bảo vệ mặc định.
const PUBLIC_PATHS = new Set(["/", "/login", "/logout", "/favicon.ico"]);
const PUBLIC_PREFIXES = ["/api/devices/"];

app.use((req, res, next) => {
    if (req.session.user) return next();

    const requestPath = req.path || "/";
    const isPublic = PUBLIC_PATHS.has(requestPath)
        || PUBLIC_PREFIXES.some((prefix) => requestPath.startsWith(prefix));

    if (isPublic) return next();

    // API trả JSON để phía client chủ động xử lý phiên hết hạn.
    if (requestPath.startsWith("/api/")
        || requestPath.startsWith("/admin/account-requests/api/")
        || requestPath === "/admin/account-requests/count") {
        return res.status(401).json({
            success: false,
            code: "UNAUTHENTICATED",
            message: "Vui lòng đăng nhập để tiếp tục."
        });
    }

    // Trang web: bắt buộc đăng nhập trước khi vào bất kỳ URL nào.
    return res.redirect("/login");
});

app.use("/", AuthRouter);

app.use("/admin/shifts", requireAdmin, WorkShiftRouter);

app.use("/admin/shift-assignments", requireAdmin, ShiftAssignmentRouter);

// Quản lý đơn nghỉ phép, khuôn mặt và chấm công
app.use("/admin/requests", requireAdmin, LeaveRequestRouter);
app.get("/requests/sync-state", requireAuth, LeaveRequestController.requestsSyncState);
app.get("/requests/tracking", requireAuth, LeaveRequestController.employeeTrackingPage);
app.post("/requests/tracking/notifications/read", requireAuth, LeaveRequestController.markShiftNotificationsRead);
app.get("/requests/leave", requireAuth, LeaveRequestController.employeeLeaveForm);
app.post("/requests/leave", requireAuth, LeaveRequestController.createEmployeeLeave);
app.get("/requests/explanation", requireAuth, LeaveRequestController.employeeExplanationForm);
app.post("/requests/explanation", requireAuth, LeaveRequestController.createEmployeeExplanation);
app.get("/requests/overtime", requireAuth, LeaveRequestController.employeeOvertimeForm);
app.post("/requests/overtime", requireAuth, LeaveRequestController.createEmployeeOvertime);
app.get("/requests/business-trip", requireAuth, LeaveRequestController.employeeBusinessTripForm);
app.post("/requests/business-trip", requireAuth, LeaveRequestController.createEmployeeBusinessTrip);
app.get("/requests/:id/tracking", requireAuth, LeaveRequestController.getEmployeeRequestTracking);
app.post("/requests/:id/respond", requireAuth, LeaveRequestController.respondToAdminRequest);
app.post("/requests/:id/cancel", requireAuth, LeaveRequestController.cancelEmployeeRequest);
app.use("/admin/faces", requireAdmin, FaceRouter);
app.use("/admin/attendance", AttendanceRouter);

// Quản lý thiết bị và nhân sự
app.use("/admin/devices", requireAdmin, adminDeviceRoutes);
app.use("/admin/employees", requireAdmin, adminEmployeeRoutes);
app.use("/admin/departments", requireAdmin, adminDepartmentRoutes);
app.use("/admin/positions", requireAdmin, adminPositionRoutes);
app.use("/admin/settings", requireAdmin, adminSettingsRoutes);
app.get("/admin/account-requests/api/employees", requireAdminApi, AccountRequestController.employees);
app.get("/admin/account-requests/count", requireAdminApi, AccountRequestController.count);
app.use("/admin/account-requests", requireAdmin, adminAccountRequestRoutes);
app.use("/api/devices", deviceApiRoutes);

// Dữ liệu tổng quan dạng JSON + kênh realtime cho trang Tổng quan
app.get("/api/overview", requireAdminApi, async (req, res) => {
    res.set("Cache-Control", "no-store");
    res.json({ success: true, data: await getOverviewData() });
});
app.get("/api/overview/stream", requireAdminApi, addClient);

// Thông báo lịch làm việc dùng chung cho quản trị viên và nhân viên.
app.get("/api/shift-notifications", requireAuth, ShiftAssignmentController.notificationsFeed);
app.get("/api/shift-notifications/stream", requireAuth, addClient);
app.post("/api/shift-notifications/read", requireAuth, ShiftAssignmentController.markNotificationsRead);

// Trang entry: luôn yêu cầu đăng nhập trước khi vào website.
app.get("/", (req, res) => {
    res.render("auth", {
        error: null,
        message: req.query.loggedOut ? "Bạn đã đăng xuất khỏi hệ thống." : null
    });
});

// Trang chủ sau khi đăng nhập.
app.get("/home", requireAuth, async (req, res) => {
    try {
        const [overview, overviewData, shiftNotifications, shiftUnreadCount] = await Promise.all([
            getOverviewNotifications(),
            getOverviewData(),
            ShiftNotificationModel.findRecentForAdmin(8),
            ShiftNotificationModel.countUnreadForAdmin()
        ]);

        res.render("home", {
            user: req.session.user,
            notifications: overview.notifications,
            leaveNotifications: overview.leaveNotifications,
            attendanceNotifications: overview.attendanceNotifications,
            unreadNotificationCount: overview.unreadCount,
            shiftNotifications,
            shiftUnreadCount,
            overviewData
        });
    } catch (error) {
        console.error("Lỗi tải thông báo:", error);

        res.render("home", {
            user: req.session.user,
            notifications: [],
            leaveNotifications: [],
            attendanceNotifications: [],
            unreadNotificationCount: 0,
            shiftNotifications: [],
            shiftUnreadCount: 0,
            overviewData: await getOverviewData()
        });
    }
});

// Kiểm tra MySQL trước khi chạy server
const startServer = async () => {
    try {
        const qrState = getQrSecretState();
        if (qrState.warning) {
            console.warn(`[QR] ${qrState.warning}`);
        }
        const connection = await db.getConnection();

        console.log("Kết nối MySQL thành công!");

        connection.release();

        // Tạo bảng thông báo lịch làm việc nếu chưa có (không chặn server nếu lỗi).
        await ShiftNotificationModel.ensureShiftNotificationTable().catch((error) => {
            console.error("Không thể khởi tạo bảng thông báo lịch làm việc:", error.message);
        });

        // Bổ sung cột ngày nghỉ hằng tuần cho database đang chạy.
        await EmployeeModel.ensureWeeklyRestDayColumn().catch((error) => {
            console.error("Không thể khởi tạo cột ngày nghỉ hằng tuần:", error.message);
        });

        // Bảng điều chỉnh bù giờ đi muộn (tạo sẵn để không phải DDL lúc đang chạy).
        await LateMakeupModel.ensureLateMakeupTable().catch((error) => {
            console.error("Không thể khởi tạo bảng bù giờ đi muộn:", error.message);
        });

        // Bảng điều chỉnh bù giờ về sớm.
        await EarlyMakeupModel.ensureEarlyMakeupTable().catch((error) => {
            console.error("Không thể khởi tạo bảng bù giờ về sớm:", error.message);
        });

        // Bổ sung trạng thái "cancelled" cho đơn nhân viên huỷ trước khi xác nhận.
        await AttendanceRequestModel.ensureAttendanceRequestStatusEnum().catch((error) => {
            console.error("Không thể khởi tạo trạng thái huỷ đơn:", error.message);
        });

        await AccountRequestModel.ensureAccountApprovalSchema().catch((error) => {
            console.error("Không thể cập nhật schema duyệt tài khoản:", error.message);
        });

        // Bảng hạn mức phép năm theo từng nhân viên/năm.
        await ensureAnnualLeaveQuotaTable().catch((error) => {
            console.error("Không thể khởi tạo bảng hạn mức phép năm:", error.message);
        });

        const PORT = Number(process.env.PORT || 3000);

        app.listen(PORT, () => {
            console.log(`Server running: http://localhost:${PORT}`);
            startAutoShiftScheduler();
            startRequestResponseScheduler();
        });

    } catch (error) {
        console.error("KHÔNG THỂ KẾT NỐI MYSQL!");
        console.error("Mã lỗi:", error.code);
        console.error("Thông báo:", error.message);
        console.error("Chi tiết:", error);
    }
};

startServer();
