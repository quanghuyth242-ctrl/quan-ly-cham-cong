import * as AttendanceSettingsModel from "../models/attendanceSettings.js";
import { getSettings as getGpsSettings } from "../models/attendanceGps.js";
import * as WorkShiftModel from "../models/WorkShiftModel.js";
import {
    WEEKDAY_LABELS,
    getShiftFormValues,
    validateShift
} from "./WorkShiftController.js";

const FEEDBACK_KEY = "settingsWorkHoursFeedback";

const toSuccess = (code) => {
    if (code === "updated") return "Đã lưu quy định chấm công.";
    if (code === "work-hour-created") return "Đã thêm ca làm việc. Giờ làm việc mới đã được áp dụng.";
    if (code === "work-hour-updated") return "Đã cập nhật giờ làm việc của ca.";
    return null;
};

const renderPage = async (req, res, { error = null, success = null, statusCode = 200, form = null } = {}) => {
    const feedback = req.session[FEEDBACK_KEY] || null;
    delete req.session[FEEDBACK_KEY];

    try {
        const [settings, gps, shifts] = await Promise.all([
            AttendanceSettingsModel.getAttendanceSettings(),
            getGpsSettings().catch(() => ({ configured: false, radius_m: 100, latitude: null, longitude: null })),
            WorkShiftModel.findAll().catch(() => [])
        ]);

        return res.status(statusCode).render("admin/settings", {
            user: req.session.user,
            settings: form || settings,
            gps,
            shifts,
            weekdayLabels: WEEKDAY_LABELS,
            workHourFeedback: feedback,
            success,
            error
        });
    } catch (loadError) {
        console.error("Lỗi tải cài đặt & quy định:", loadError);
        return res.status(500).render("admin/settings", {
            user: req.session.user,
            settings: form || { late_grace_minutes: 0, early_leave_grace_minutes: 0 },
            gps: { configured: false, radius_m: 100, latitude: null, longitude: null },
            shifts: [],
            weekdayLabels: WEEKDAY_LABELS,
            workHourFeedback: feedback,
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

const failWorkHours = (req, res, feedback, message) => {
    req.session[FEEDBACK_KEY] = { ...feedback, error: message };
    return res.redirect("/admin/settings#work-hours");
};

export const createWorkHour = async (req, res) => {
    let generatedCode = null;

    try {
        generatedCode = await WorkShiftModel.findNextSequentialCode("CA");
        const { data, errors } = await validateShift({
            ...req.body,
            shift_code: generatedCode
        });

        if (errors.length > 0) {
            return failWorkHours(
                req,
                res,
                { mode: "create", values: getShiftFormValues({ ...req.body, shift_code: generatedCode }) },
                errors.join(" ")
            );
        }

        await WorkShiftModel.create(data);
        return res.redirect("/admin/settings?success=work-hour-created");
    } catch (error) {
        console.error("Lỗi thêm ca làm việc từ Cài đặt & Quy định:", error);

        const message = error.code === "ER_DUP_ENTRY"
            ? "Mã ca vừa được sử dụng. Hãy thử lại."
            : "Không thể thêm ca làm việc. Vui lòng thử lại.";

        return failWorkHours(
            req,
            res,
            { mode: "create", values: getShiftFormValues({ ...req.body, shift_code: generatedCode || "" }) },
            message
        );
    }
};

export const updateWorkHour = async (req, res) => {
    let shift = null;

    try {
        shift = await WorkShiftModel.findById(req.params.id);

        if (!shift) {
            return res.redirect("/admin/settings?error=Ca làm việc không tồn tại.#work-hours");
        }

        const { data, errors } = await validateShift({
            ...req.body,
            shift_code: shift.shift_code
        }, shift.id);

        if (errors.length > 0) {
            return failWorkHours(
                req,
                res,
                {
                    mode: "update",
                    shiftId: shift.id,
                    values: getShiftFormValues({ ...req.body, shift_code: shift.shift_code })
                },
                errors.join(" ")
            );
        }

        await WorkShiftModel.update(shift.id, data);
        return res.redirect("/admin/settings?success=work-hour-updated");
    } catch (error) {
        console.error("Lỗi cập nhật giờ làm việc từ Cài đặt & Quy định:", error);

        return failWorkHours(
            req,
            res,
            {
                mode: "update",
                shiftId: shift?.id || req.params.id,
                values: getShiftFormValues({ ...req.body, shift_code: shift?.shift_code || "" })
            },
            "Không thể cập nhật giờ làm việc. Vui lòng thử lại."
        );
    }
};
