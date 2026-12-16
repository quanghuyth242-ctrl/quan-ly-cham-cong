import * as AttendanceSettingsModel from "../models/attendanceSettings.js";
import { getSettings as getGpsSettings } from "../models/attendanceGps.js";
import * as WorkShiftModel from "../models/WorkShiftModel.js";
import * as UserPermissionModel from "../models/userPermissions.js";
import {
    WEEKDAY_LABELS,
    getShiftFormValues,
    validateShift
} from "./WorkShiftController.js";

const FEEDBACK_KEY = "settingsWorkHoursFeedback";
const USER_FEEDBACK_KEY = "settingsUserRolesFeedback";

const toSuccess = (code) => {
    if (code === "updated") return "Đã lưu quy định chấm công.";
    if (code === "work-hour-created") return "Đã thêm ca làm việc. Giờ làm việc mới đã được áp dụng.";
    if (code === "work-hour-updated") return "Đã cập nhật giờ làm việc của ca.";
    if (code === "role-updated") return "Đã cập nhật phân quyền người dùng.";
    if (code === "role-unchanged") return "Quyền của tài khoản không có thay đổi.";
    return null;
};

const readKeyword = (value) => String(value || "").trim().slice(0, 100);

const settingsUrl = (params = {}, hash = "") => {
    const query = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => {
        if (value !== undefined && value !== null && value !== "") {
            query.set(key, String(value));
        }
    });
    const suffix = query.toString();
    return `/admin/settings${suffix ? `?${suffix}` : ""}${hash}`;
};

const renderPage = async (req, res, { error = null, success = null, statusCode = 200, form = null } = {}) => {
    const feedback = req.session[FEEDBACK_KEY] || null;
    const userRoleFeedback = req.session[USER_FEEDBACK_KEY] || null;
    delete req.session[FEEDBACK_KEY];
    delete req.session[USER_FEEDBACK_KEY];

    const keyword = readKeyword(req.query.keyword);

    try {
        const [settings, gps, shifts, accounts] = await Promise.all([
            AttendanceSettingsModel.getAttendanceSettings(),
            getGpsSettings().catch(() => ({ configured: false, radius_m: 100, latitude: null, longitude: null })),
            WorkShiftModel.findAll().catch(() => []),
            UserPermissionModel.listAccounts({ keyword }).catch(() => [])
        ]);

        return res.status(statusCode).render("admin/settings", {
            user: req.session.user,
            settings: form || settings,
            gps,
            shifts,
            weekdayLabels: WEEKDAY_LABELS,
            workHourFeedback: feedback,
            accounts,
            userKeyword: keyword,
            userRoleFeedback,
            userRoleLabels: UserPermissionModel.USER_ROLE_LABELS,
            userStatusLabels: UserPermissionModel.USER_STATUS_LABELS,
            currentUserId: req.session.user?.id,
            success,
            error
        });
    } catch (loadError) {
        console.error("Lỗi tải cài đặt & quy định:", loadError);
        return res.status(500).render("admin/settings", {
            user: req.session.user,
            settings: form || {
                late_grace_minutes: 0,
                early_leave_grace_minutes: 0,
                absent_after_late_minutes: 0,
                minimum_work_minutes: 0,
                round_to_minutes: 0,
                morning_late_grace_minutes: null,
                afternoon_late_grace_minutes: null
            },
            gps: { configured: false, radius_m: 100, latitude: null, longitude: null },
            shifts: [],
            weekdayLabels: WEEKDAY_LABELS,
            workHourFeedback: feedback,
            accounts: [],
            userKeyword: keyword,
            userRoleFeedback,
            userRoleLabels: UserPermissionModel.USER_ROLE_LABELS,
            userStatusLabels: UserPermissionModel.USER_STATUS_LABELS,
            currentUserId: req.session.user?.id,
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
        early_leave_grace_minutes: req.body.early_leave_grace_minutes,
        absent_after_late_minutes: req.body.absent_after_late_minutes,
        minimum_work_minutes: req.body.minimum_work_minutes,
        round_to_minutes: req.body.round_to_minutes,
        morning_late_grace_minutes: req.body.morning_late_grace_minutes,
        afternoon_late_grace_minutes: req.body.afternoon_late_grace_minutes
    };

    try {
        await AttendanceSettingsModel.saveAttendanceSettings({
            lateGraceMinutes: Number(req.body.late_grace_minutes),
            earlyLeaveGraceMinutes: Number(req.body.early_leave_grace_minutes),
            absentAfterLateMinutes: Number(req.body.absent_after_late_minutes),
            minimumWorkMinutes: Number(req.body.minimum_work_minutes),
            roundToMinutes: Number(req.body.round_to_minutes),
            morningLateGraceMinutes: req.body.morning_late_grace_minutes,
            afternoonLateGraceMinutes: req.body.afternoon_late_grace_minutes,
            updatedBy: Number(req.session.user?.id)
        });

        return res.redirect("/admin/settings?success=updated");
    } catch (saveError) {
        if (saveError?.statusCode === 400) {
            return renderPage(req, res, {
                error: saveError.message,
                statusCode: 400,
                form: { ...form }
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

const failUserRoles = (req, res, values, message) => {
    const keyword = readKeyword(req.body.keyword || req.query.keyword);
    req.session[USER_FEEDBACK_KEY] = { userId: req.params.id, values, error: message };
    return res.redirect(settingsUrl({ keyword }, "#user-roles"));
};

export const updateUserPermission = async (req, res) => {
    const keyword = readKeyword(req.body.keyword || req.query.keyword);
    const values = {
        role: req.body.role,
        status: req.body.status
    };

    try {
        const result = await UserPermissionModel.updateUserPermission({
            id: req.params.id,
            role: values.role,
            status: values.status,
            updatedBy: req.session.user?.id
        });

        const successCode = result.changed ? "role-updated" : "role-unchanged";
        return res.redirect(settingsUrl({ keyword, success: successCode }, "#user-roles"));
    } catch (error) {
        const knownCodes = new Set(["INVALID", "NOT_FOUND", "SELF_CHANGE", "LAST_ADMIN"]);
        if (!knownCodes.has(error.code)) {
            console.error("Lỗi cập nhật phân quyền người dùng:", error);
        }

        return failUserRoles(
            req,
            res,
            values,
            knownCodes.has(error.code)
                ? error.message
                : "Không thể cập nhật phân quyền. Vui lòng thử lại."
        );
    }
};
