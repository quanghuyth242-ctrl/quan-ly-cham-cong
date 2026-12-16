import * as AttendanceSettingsModel from "../models/attendanceSettings.js";
import { getSettings as getGpsSettings } from "../models/attendanceGps.js";

const toSuccess = (code) => {
    if (code === "updated") return "Đã lưu quy định chấm công.";
    return null;
};

const renderPage = async (req, res, { error = null, success = null, statusCode = 200, form = null } = {}) => {
    try {
        const [settings, gps] = await Promise.all([
            AttendanceSettingsModel.getAttendanceSettings(),
            getGpsSettings().catch(() => ({ configured: false, radius_m: 100, latitude: null, longitude: null }))
        ]);

        return res.status(statusCode).render("admin/settings", {
            user: req.session.user,
            settings: form || settings,
            gps,
            success,
            error
        });
    } catch (loadError) {
        console.error("Lỗi tải cài đặt & quy định:", loadError);
        return res.status(500).render("admin/settings", {
            user: req.session.user,
            settings: form || { late_grace_minutes: 0, early_leave_grace_minutes: 0 },
            gps: { configured: false, radius_m: 100, latitude: null, longitude: null },
            success: null,
            error: "Không thể tải cài đặt & quy định. Vui lòng thử lại."
        });
    }
};

export const index = async (req, res) => {
    const success = toSuccess(String(req.query.success || ""));
    return renderPage(req, res, { success });
};

export const update = async (req, res) => {
    const form = {
        late_grace_minutes: req.body.late_grace_minutes,
        early_leave_grace_minutes: req.body.early_leave_grace_minutes
    };

    try {
        await AttendanceSettingsModel.saveAttendanceSettings({
            lateGraceMinutes: Number(req.body.late_grace_minutes),
            earlyLeaveGraceMinutes: Number(req.body.early_leave_grace_minutes),
            updatedBy: Number(req.session.user?.id)
        });

        return res.redirect("/admin/settings?success=updated");
    } catch (saveError) {
        if (saveError?.statusCode === 400) {
            return renderPage(req, res, {
                error: saveError.message,
                statusCode: 400,
                form: {
                    late_grace_minutes: form.late_grace_minutes,
                    early_leave_grace_minutes: form.early_leave_grace_minutes
                }
            });
        }

        console.error("Lỗi lưu cài đặt & quy định:", saveError);
        return renderPage(req, res, {
            error: "Không thể lưu quy định. Vui lòng thử lại.",
            statusCode: 500,
            form
        });
    }
};
