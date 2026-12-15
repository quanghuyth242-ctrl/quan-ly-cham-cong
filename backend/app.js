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
import AttendancePeriodRouter from "./routers/attendancePeriodRoutes.js";
import { requireAdmin, requireRoles } from "./middlewares/authMiddleware.js";
import { getOverviewNotifications } from "./services/notificationService.js";
import adminDeviceRoutes from "./routers/adminDeviceRoutes.js";
import adminEmployeeRoutes from "./routers/adminEmployeeRoutes.js";
import deviceApiRoutes from "./routers/deviceApiRoutes.js";
import employeeRequestRoutes from "./routers/employeeRequestRoutes.js";
import { getEmployeeDashboardData } from "./services/employeeDashboardService.js";
const app = express();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "../frontend/views"));

// Thu vien va model nhan dien khuon mat duoc phuc vu cuc bo.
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

app.use(express.urlencoded({ extended: true }));
app.use(express.json());

app.use(express.static(path.join(__dirname, "../frontend/public")));

const isProduction = process.env.NODE_ENV === "production";
const sessionSecret = process.env.SESSION_SECRET;
if (!sessionSecret) {
    if (isProduction) {
        console.error("Missing required environment variable: SESSION_SECRET");
        process.exit(1);
    }
    console.warn("[WARN] SESSION_SECRET is not set. Using an insecure development-only secret.");
}

app.use(session({
    secret: sessionSecret || "dev-only-insecure-secret-change-me",
    resave: false,
    saveUninitialized: false,
    cookie: {
        httpOnly: true,
        sameSite: "lax",
        secure: isProduction,
        maxAge: 1000 * 60 * 60 * 24
    }
}));

app.use("/", AuthRouter);

app.use("/admin/shifts", requireAdmin, WorkShiftRouter);

app.use("/admin/shift-assignments", requireAdmin, ShiftAssignmentRouter);

// Quan ly don nghi/giai trinh: admin/manager/hr (router tu kiem tra chi tiet)
app.use("/admin/requests", requireRoles(["admin", "manager", "hr"]), LeaveRequestRouter);
app.use("/admin/faces", requireAdmin, FaceRouter);
app.use("/admin/attendance", AttendanceRouter);
app.use("/admin/attendance-periods", requireRoles(["admin", "hr"]), AttendancePeriodRouter);

// Quan ly thiet bi va nhan su
app.use("/admin/devices", requireAdmin, adminDeviceRoutes);
app.use("/admin/employees", requireAdmin, adminEmployeeRoutes);
app.use("/api/devices", deviceApiRoutes);

// Trang don danh cho nhan vien (du lieu lay theo phien dang nhap).
app.use("/requests", employeeRequestRoutes);

const renderEmployeeDashboard = async (req, res) => {
    const employeeId = req.session.user.employee_id;

    if (employeeId === null || employeeId === undefined || employeeId === "") {
        return res.render("employee/dashboard", {
            user: req.session.user,
            error: "Tài khoản chưa được gắn với nhân viên. Vui lòng liên hệ quản trị viên.",
            dashboard: null
        });
    }

    try {
        const dashboard = await getEmployeeDashboardData(employeeId);

        return res.render("employee/dashboard", {
            user: req.session.user,
            error: null,
            dashboard
        });
    } catch (error) {
        console.error("Lỗi tải tổng quan nhân viên:", error);

        return res.status(500).render("employee/dashboard", {
            user: req.session.user,
            error: "Không thể tải dữ liệu tổng quan. Vui lòng thử lại.",
            dashboard: null
        });
    }
};

const renderOverview = async (req, res) => {
    if (!req.session.user) {
        return res.redirect("/login");
    }

    if (req.session.user.role !== "admin") {
        // manager/hr tam dung dashboard nhan vien (neu co employee_id) hoac thong bao
        if (["manager", "hr"].includes(req.session.user.role) && !req.session.user.employee_id) {
            return res.render("employee/dashboard", {
                user: req.session.user,
                error: "Tài khoản quản lý chưa gắn nhân viên. Vui lòng dùng menu quản trị.",
                dashboard: null
            });
        }
        return renderEmployeeDashboard(req, res);
    }

    try {
        const overview = await getOverviewNotifications();

        res.render("home", {
            user: req.session.user,
            notifications: overview.notifications,
            leaveNotifications: overview.leaveNotifications,
            attendanceNotifications: overview.attendanceNotifications,
            unreadNotificationCount: overview.unreadCount
        });
    } catch (error) {
        console.error("Lỗi tải thông báo:", error);

        res.render("home", {
            user: req.session.user,
            notifications: [],
            leaveNotifications: [],
            attendanceNotifications: [],
            unreadNotificationCount: 0
        });
    }
};

app.get("/", renderOverview);
app.get("/home", renderOverview);

// Kiem tra MySQL truoc khi chay server
const startServer = async () => {
    try {
        const connection = await db.getConnection();

        console.log("Ket noi MySQL thanh cong!");

        connection.release();

        const PORT = Number(process.env.PORT || 3000);

        app.listen(PORT, () => {
            console.log(`Server running: http://localhost:${PORT}`);
        });

    } catch (error) {
        console.error("KHONG THE KET NOI MYSQL!");
        console.error("Ma loi:", error.code);
        console.error("Thong bao:", error.message);
        console.error("Chi tiet:", error);
    }
};

startServer();
