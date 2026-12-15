import * as PeriodModel from "../models/attendancePeriodModel.js";
import * as RequestModel from "../models/requestModel.js";

const monthNow = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};

export const index = async (req, res) => {
    try {
        const periodMonth = PeriodModel.normalizePeriodMonth(req.query.month) || monthNow();
        const period = await PeriodModel.getPeriod(periodMonth);
        const logs = await PeriodModel.listEditLogs({ periodMonth, limit: 100 }).catch(() => []);
        const pendingRequests = await RequestModel.hasPendingRequestsInMonth(periodMonth).catch(() => false);
        const recentPeriods = await PeriodModel.listPeriods(12).catch(() => []);
        return res.render("admin/attendance-periods", {
            user: req.session.user,
            periodMonth,
            period,
            logs,
            recentPeriods,
            pendingRequests,
            success: req.query.success || null,
            error: req.query.error || null
        });
    } catch (error) {
        console.error("Lỗi tải kỳ công:", error);
        return res.status(500).render("admin/attendance-periods", {
            user: req.session.user,
            periodMonth: monthNow(),
            period: { period_month: monthNow(), status: "open" },
            logs: [],
            recentPeriods: [],
            pendingRequests: false,
            success: null,
            error: "Không thể tải trang kỳ công. Nếu chưa chạy script migration, hãy chạy script trước."
        });
    }
};

export const close = async (req, res) => {
    const periodMonth = PeriodModel.normalizePeriodMonth(req.body.period_month);
    if (!periodMonth) return res.redirect("/admin/attendance-periods?error=Tháng kỳ công không hợp lệ.");
    try {
        const pending = await RequestModel.hasPendingRequestsInMonth(periodMonth);
        if (pending) {
            return res.redirect(`/admin/attendance-periods?month=${periodMonth}&error=Không thể chốt kỳ: còn đơn chờ duyệt trong kỳ.`);
        }
        await PeriodModel.closePeriod({ periodMonth, actorUserId: req.session.user.id, note: String(req.body.note || "").trim() || null });
        await PeriodModel.insertEditLog({
            entityType: "attendance_period",
            entityId: periodMonth,
            action: "close",
            actor: req.session.user,
            periodMonth,
            beforeData: { status: "open" },
            afterData: { status: "closed" },
            reason: String(req.body.note || "").trim() || null
        });
        return res.redirect(`/admin/attendance-periods?month=${periodMonth}&success=Đã chốt kỳ công ${periodMonth}.`);
    } catch (error) {
        console.error("Lỗi chốt kỳ công:", error);
        return res.redirect(`/admin/attendance-periods?month=${periodMonth}&error=Không thể chốt kỳ công.`);
    }
};

export const reopen = async (req, res) => {
    const periodMonth = PeriodModel.normalizePeriodMonth(req.body.period_month);
    const reason = String(req.body.reason || "").trim();
    if (!periodMonth) return res.redirect("/admin/attendance-periods?error=Tháng kỳ công không hợp lệ.");
    if (reason.length < 5) return res.redirect(`/admin/attendance-periods?month=${periodMonth}&error=Bắt buộc nhập lý do mở khóa (tối thiểu 5 ký tự).`);
    try {
        await PeriodModel.reopenPeriod({ periodMonth, actorUserId: req.session.user.id, reason });
        await PeriodModel.insertEditLog({
            entityType: "attendance_period",
            entityId: periodMonth,
            action: "reopen",
            actor: req.session.user,
            periodMonth,
            beforeData: { status: "closed" },
            afterData: { status: "open" },
            reason
        });
        return res.redirect(`/admin/attendance-periods?month=${periodMonth}&success=Đã mở khóa kỳ công ${periodMonth}.`);
    } catch (error) {
        console.error("Lỗi mở khóa kỳ công:", error);
        return res.redirect(`/admin/attendance-periods?month=${periodMonth}&error=Không thể mở khóa kỳ công.`);
    }
};
