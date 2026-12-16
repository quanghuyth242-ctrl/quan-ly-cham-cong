import {
    getRosterForDate,
    getDepartments,
    getAllShifts,
    findEmployeeFullById,
    normalizeAttendanceStatus
} from "../models/attendance.js";
import { getAllFaceProfiles } from "../models/FaceModel.js";
import {
    findMatchingEmployee,
    isFaceDescriptorUsable
} from "../services/FaceService.js";
import {
    recordAttendance,
    AttendanceError,
    getTodayDateString,
    getActionCooldownRemaining,
    markActionSuccess,
    getFaceFailureLimit,
    rememberFaceFailure,
    clearFaceFailures,
    isValidAction
} from "../services/attendanceService.js";
import {
    buildAttendanceSchedule,
    evaluateAttendance,
    getShiftSchedulesForEmployeesOnDate
} from "../services/shiftScheduleService.js";
import { getRecentAttendanceEvents, writeAttendanceAuditLog } from "../services/attendanceAuditService.js";
import { decideAttendanceAction } from "../services/attendanceDecisionService.js";
import { getQrSecretState, verifyQrToken } from "../services/qrAttendanceService.js";
import { findByEmployeeAndDate } from "../models/attendance.js";
import { getFaceProfileByEmployeeId } from "../models/FaceModel.js";
import { buildDiligenceReport, getEmptyDiligenceReport } from "../services/attendanceDiligenceService.js";
import { buildAttendanceRateReport, getEmptyAttendanceRateReport } from "../services/attendanceRateService.js";
import { buildLatenessReport, getEmptyLatenessReport } from "../services/attendanceLatenessService.js";
import { buildLateEarlyReport, getEmptyLateEarlyReport } from "../services/attendanceLateEarlyService.js";
import { buildAbsenceReport, getEmptyAbsenceReport } from "../services/attendanceAbsenceService.js";
import { buildLeaveReport, getEmptyLeaveReport } from "../services/attendanceLeaveService.js";
import { buildDailyReport, getEmptyDailyReport, DAILY_SORTS } from "../services/attendanceDailyService.js";
import {
    buildPeriodReport,
    getEmptyPeriodReport,
    getPeriodDefaults,
    PERIOD_GROUPS,
    PERIOD_SORTS
} from "../services/attendancePeriodService.js";
import { buildHeadcountReport, getEmptyHeadcountReport } from "../services/headcountReportService.js";
import {
    REPORT_GROUPS,
    REPORT_TYPES,
    buildAbsenceRows,
    buildAttendanceDetailRows,
    buildAttendanceRateDepartmentRows,
    buildAttendanceRateEmployeeRows,
    buildAttendanceSummaryRows,
    buildDiligenceRows,
    buildDailyRows,
    buildPeriodRows,
    buildHeadcountDepartmentRows,
    buildHeadcountEmployeeRows,
    buildLateEarlyRows,
    buildLatenessRows,
    buildLeaveRows,
    reportFilename,
    sendCsvResponse
} from "../services/reportCsvService.js";
import * as AttendanceDayStatusModel from "../models/AttendanceDayStatusModel.js";
import { getTotalsForDate as getLateMakeupTotalsForDate } from "../models/LateMakeupModel.js";
import { getLookupForDate as getEarlyMakeupLookupForDate } from "../models/EarlyMakeupModel.js";
import {
    AttendanceGpsError,
    getSettings as getAttendanceGpsSettings,
    saveSettings as saveAttendanceGpsSettings,
    validateLocation
} from "../models/attendanceGps.js";

export const renderAttendancePage = async (req, res) => {
    const gpsSettings = await getAttendanceGpsSettings();

    res.render("admin/attendance", {
        user: req.session.user,
        pageTitle: "Bảng chấm công",
        activePage: "attendance",
        gpsSettings
    });
};

export const getAttendanceEvents = async (req, res) => {
    const date = String(req.query.date || "").trim();
    if (date && !isValidDateString(date)) {
        return res.status(400).json({ success: false, message: "Ngày chấm công không hợp lệ." });
    }
    try {
        const eventDate = date || getTodayDateString();
        const [auditEvents, deviceEvents] = await Promise.all([
            getRecentAttendanceEvents({ date: eventDate, limit: req.query.limit }),
            AttendanceModel.findRecentDeviceAttendanceEvents(eventDate, req.query.limit)
        ]);
        const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 30));
        const events = [...auditEvents, ...deviceEvents]
            .sort((left, right) => new Date(right.at) - new Date(left.at))
            .slice(0, limit);
        return res.json({ success: true, events, refreshedAt: new Date().toISOString() });
    } catch (error) {
        console.error("Không tải được nhật ký chấm công:", error);
        return res.status(500).json({ success: false, message: "Không thể tải nhật ký chấm công." });
    }
};

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const isValidDateString = (value) => {
    if (!DATE_PATTERN.test(String(value))) return false;

    const date = new Date(`${value}T00:00:00Z`);

    return (
        !Number.isNaN(date.getTime()) &&
        date.toISOString().slice(0, 10) === value
    );
};

const parseEmployeeId = (value) => {
    const id = Number(value);

    return Number.isInteger(id) && id > 0 ? id : null;
};

const parseFiniteNumber = (value) => {
    if (
        (typeof value !== "number" && typeof value !== "string")
        || String(value).trim() === ""
    ) {
        return null;
    }

    const number = Number(value);
    return Number.isFinite(number) ? number : null;
};

const safeEmployee = (employee) => {
    if (!employee) return null;

    return {
        id: Number(employee.id ?? employee.employee_id),
        employee_code: employee.employee_code,
        full_name: employee.full_name,
        department: employee.department || null
    };
};

const formatTime = (value) => {
    if (!value) return null;

    const date = value instanceof Date ? value : new Date(value);

    if (Number.isNaN(date.getTime())) return null;

    return date.toLocaleTimeString("vi-VN", {
        hour: "2-digit",
        minute: "2-digit"
    });
};

const sendAttendanceError = (res, error) => {
    if (error instanceof AttendanceGpsError) {
        return res.status(error.statusCode).json({
            success: false,
            code: error.code,
            message: error.message
        });
    }

    if (error instanceof AttendanceError) {
        if (error.retryAfter) {
            res.set("Retry-After", String(error.retryAfter));
        }

        return res.status(error.statusCode).json({
            success: false,
            code: error.code,
            message: error.message
        });
    }

    console.error("Lỗi chấm công:", error);

    return res.status(500).json({
        success: false,
        code: "ATTENDANCE_SERVER_ERROR",
        message: "Không thể xử lý yêu cầu chấm công. Vui lòng thử lại."
    });
};

export const saveGpsSettings = async (req, res) => {
    try {
        const settings = await saveAttendanceGpsSettings({
            latitude: parseFiniteNumber(req.body?.latitude),
            longitude: parseFiniteNumber(req.body?.longitude),
            radiusMeters: parseFiniteNumber(req.body?.radius_m),
            updatedBy: Number(req.session.user?.id)
        });

        return res.status(200).json({
            success: true,
            settings,
            message: "Đã lưu vị trí cơ sở và bán kính chấm công GPS."
        });
    } catch (error) {
        if (error instanceof AttendanceGpsError) {
            return sendAttendanceError(res, error);
        }

        console.error("Lỗi lưu cấu hình chấm công GPS:", error);
        return res.status(500).json({
            success: false,
            code: "GPS_SETTINGS_ERROR",
            message: "Không thể lưu cấu hình GPS. Vui lòng thử lại."
        });
    }
};

export const gpsAttendance = async (req, res) => {
    const body = req.body || {};
    const action = String(body.action || "").trim();
    const workDate = getTodayDateString();
    const employeeId = parseEmployeeId(body.employee_id);
    let employee = null;
    let location = null;

    if (!isValidAction(action)) {
        return res.status(400).json({
            success: false,
            code: "INVALID_ACTION",
            message: "Hành động chấm công không hợp lệ."
        });
    }

    if (!employeeId) {
        return res.status(400).json({
            success: false,
            code: "INVALID_EMPLOYEE",
            message: "Nhân viên không hợp lệ."
        });
    }

    try {
        const employeeRecord = await findEmployeeFullById(employeeId);
        if (!employeeRecord) {
            return res.status(404).json({
                success: false,
                code: "EMPLOYEE_NOT_FOUND",
                message: "Không tìm thấy nhân viên."
            });
        }

        employee = safeEmployee(employeeRecord);
        location = await validateLocation({
            latitude: parseFiniteNumber(body.latitude),
            longitude: parseFiniteNumber(body.longitude),
            accuracy: parseFiniteNumber(body.accuracy)
        });

        const cooldown = getActionCooldownRemaining(employee.id, action);
        if (cooldown > 0) {
            res.set("Retry-After", String(cooldown));
            return res.status(429).json({
                success: false,
                code: "TOO_MANY_REQUESTS",
                message: `Vui lòng đợi ${cooldown} giây trước khi thực hiện lại.`
            });
        }

        const result = await recordAttendance({
            employeeId: employee.id,
            action,
            workDate,
            location
        });

        markActionSuccess(employee.id, action);

        await writeAttendanceAuditLog({
            action,
            method: "gps",
            result: "success",
            actor: req.session.user,
            employee,
            workDate,
            detail: {
                accuracyMeters: location.accuracy,
                distanceMeters: location.distance_m,
                radiusMeters: location.radius_m,
                status: result.evaluation.suggestedStatus
            },
            req
        });

        const time = formatTime(
            action === "check_in"
                ? result.attendance.check_in
                : result.attendance.check_out
        );

        return res.status(200).json({
            success: true,
            code: action === "check_in" ? "GPS_CHECK_IN_SUCCESS" : "GPS_CHECK_OUT_SUCCESS",
            message: `${action === "check_in" ? "Check-in" : "Check-out"} GPS thành công${time ? ` lúc ${time}` : ""}.`,
            employee,
            attendance: result.attendance,
            evaluation: result.evaluation,
            location: {
                distance_m: location.distance_m,
                accuracy_m: Math.round(location.accuracy),
                radius_m: location.radius_m
            }
        });
    } catch (error) {
        if (error instanceof AttendanceError || error instanceof AttendanceGpsError) {
            await writeAttendanceAuditLog({
                action,
                method: "gps",
                result: "rejected",
                actor: req.session.user,
                employee,
                workDate,
                detail: {
                    code: error.code,
                    message: error.message
                },
                req
            });
        }

        return sendAttendanceError(res, error);
    }
};

// Bảng chấm công theo ngày, bao gồm cả nhân viên chưa chấm công.
const getAttendanceCheck = (date, row, evaluation, now = new Date()) => {
    const toMinutes = (value) => {
        if (value instanceof Date) return value.getHours() * 60 + value.getMinutes();
        const match = String(value || "").match(/(\d{1,2}):(\d{2})/);
        return match ? Number(match[1]) * 60 + Number(match[2]) : null;
    };
    const expectedEndMinutes = toMinutes(evaluation?.expectedEnd);
    const checkOutMinutes = toMinutes(row.check_out);
    const overtimeMinutes = expectedEndMinutes !== null && checkOutMinutes !== null
        ? Math.max(0, checkOutMinutes - expectedEndMinutes)
        : 0;

    if (row.day_status === "leave") {
        const note = row.day_status_note || "";
        const isAnnual = note.startsWith("Nghỉ phép năm");
        const isUnpaid = note.startsWith("Nghỉ không lương");
        return {
            code: "leave",
            label: isAnnual ? "Nghỉ phép năm (tính công)" : isUnpaid ? "Nghỉ không lương (không tính công)" : "Nghỉ phép",
            detail: note || "Đã ghi nhận nghỉ phép.",
            needsReview: false,
            overtimeMinutes
        };
    }
    if (row.day_status === "business_trip") {
        return { code: "business_trip", label: "Công tác", detail: row.day_status_note || "Đã ghi nhận công tác.", needsReview: false, overtimeMinutes };
    }
    if (row.day_status === "overtime") {
        const overtimeRange = row.overtime_start_time && row.overtime_end_time
            ? `${row.overtime_start_time}–${row.overtime_end_time}`
            : null;
        return {
            code: "overtime",
            label: overtimeRange ? `Tăng ca ${overtimeRange}` : overtimeMinutes ? `Tăng ca ${overtimeMinutes} phút` : "Tăng ca",
            detail: [row.day_status_note || "Đã ghi nhận tăng ca.", overtimeRange].filter(Boolean).join(" · "),
            needsReview: false,
            overtimeMinutes
        };
    }
    // Ngày làm bù chưa chấm công: hiển thị rõ đây là ngày làm bù theo đơn nghỉ.
    if (row.day_status === "makeup" && !row.check_in) {
        return {
            code: "makeup",
            label: "Làm bù",
            detail: row.day_status_note || "Ngày làm bù theo đơn nghỉ đã duyệt.",
            needsReview: false,
            overtimeMinutes
        };
    }
    if (evaluation?.isWeeklyRestDay) {
        return {
            code: "day_off",
            label: "Nghỉ tuần",
            detail: "Ngày nghỉ hằng tuần của nhân viên.",
            needsReview: false,
            overtimeMinutes
        };
    }
    if (!evaluation?.assigned) {
        return { code: "no_schedule", label: "Chưa phân ca", detail: "Chưa có ca làm được phân cho ngày này.", needsReview: false, overtimeMinutes };
    }
    if (!evaluation.isWorkingDay) {
        return {
            code: "day_off",
            label: "Ngày nghỉ",
            detail: "Không có lịch làm việc trong ngày này.",
            needsReview: false,
            overtimeMinutes
        };
    }

    const today = getTodayDateString(now);
    const currentMinutes = now.getHours() * 60 + now.getMinutes();
    const startMinutes = toMinutes(evaluation.expectedStart);
    const endMinutes = toMinutes(evaluation.expectedEnd);
    const isPastDate = date < today;
    const isFutureDate = date > today;
    const hasStarted = isPastDate || (!isFutureDate && startMinutes !== null && currentMinutes >= startMinutes);
    const hasEnded = isPastDate || (!isFutureDate && endMinutes !== null && currentMinutes >= endMinutes);

    if (!row.check_in) {
        if (!hasStarted) return { code: "not_due", label: "Chưa đến giờ", detail: "Ca làm chưa bắt đầu.", needsReview: false, overtimeMinutes };
        if (hasEnded) return { code: "absent", label: "Vắng mặt", detail: "Đã hết ca nhưng chưa có lượt check-in.", needsReview: true, overtimeMinutes };
        return { code: "not_checked_in", label: "Chưa check-in", detail: "Ca đã bắt đầu nhưng chưa ghi nhận check-in.", needsReview: true, overtimeMinutes };
    }

    if (!row.check_out) {
        if (hasEnded) return { code: "missing_checkout", label: "Thiếu check-out", detail: "Đã hết ca nhưng chưa có lượt check-out.", needsReview: true, overtimeMinutes };
        return { code: "in_progress", label: "Đang làm", detail: "Đã check-in, đang trong ca làm.", needsReview: false, overtimeMinutes };
    }

    return { code: "complete", label: "Đã hoàn tất", detail: "Đã ghi nhận đủ check-in và check-out.", needsReview: false, overtimeMinutes };
};

export const getAttendanceData = async (req, res) => {
    try {
        const rawDate = String(req.query.date || "").trim();
        const date = rawDate || getTodayDateString();

        if (!isValidDateString(date)) {
            return res.status(400).json({
                success: false,
                code: "INVALID_DATE",
                message: "Ngày chấm công không hợp lệ. Định dạng yêu cầu: YYYY-MM-DD."
            });
        }

        const search = String(req.query.search || "").trim().slice(0, 100);
        const department = String(req.query.department || "")
            .trim()
            .slice(0, 100);
        const status = normalizeAttendanceStatus(req.query.status);
        const rawShiftId = String(req.query.shiftId || "").trim();
        const shiftId = rawShiftId ? Number(rawShiftId) : null;

        if (
            rawShiftId
            && (!/^[1-9]\d*$/.test(rawShiftId) || !Number.isSafeInteger(shiftId))
        ) {
            return res.status(400).json({
                success: false,
                code: "INVALID_SHIFT_ID",
                message: "Mã ca làm không hợp lệ."
            });
        }

        const auditStatuses = ["absent", "missing_checkout", "no_schedule", "needs_review", "overtime", "leave", "business_trip", "late", "early_leave"];
        const includeMetadata = req.query.includeMetadata === "1";
        const [rows, departments, shifts] = await Promise.all([
            getRosterForDate({ date, search, department, status: "all", shiftId }),
            includeMetadata ? getDepartments() : Promise.resolve([]),
            includeMetadata ? getAllShifts() : Promise.resolve([])
        ]);

        const shiftSchedules = await getShiftSchedulesForEmployeesOnDate(
            rows.map((row) => row.employee_id),
            date
        );
        const lateMakeupTotals = await getLateMakeupTotalsForDate(
            rows.map((row) => row.employee_id),
            date
        );
        const earlyMakeupLookup = await getEarlyMakeupLookupForDate(
            rows.map((row) => row.employee_id),
            date
        );

        const employees = await Promise.all(
            rows.map(async (row) => {
                const schedule = buildAttendanceSchedule(
                    shiftSchedules.get(row.employee_id) || null,
                    date,
                    {
                        id: row.employee_id,
                        employee_code: row.employee_code,
                        weekly_rest_weekday: row.weekly_rest_weekday
                    }
                );
                const evaluation = await evaluateAttendance({
                    employeeId: row.employee_id,
                    workDate: date,
                    checkIn: row.check_in,
                    checkOut: row.check_out,
                    schedule,
                    lateMakeupMinutes: lateMakeupTotals.get(row.employee_id) || 0,
                    earlyMakeup: earlyMakeupLookup.get(row.employee_id) || null
                });

                const toMinutes = (value) => {
                    const match = String(value || "").match(/^(\d{1,2}):(\d{2})/);
                    return match ? Number(match[1]) * 60 + Number(match[2]) : null;
                };
                const hasScheduledShift = evaluation.assigned && evaluation.isWorkingDay;
                const regularMinutes = hasScheduledShift
                    ? Number(evaluation.creditedWorkMinutes ?? evaluation.workMinutes) || 0
                    : row.check_in && row.check_out ? (Number(row.total_hours) || 0) * 60 : 0;
                const overtimeStart = row.day_status === "overtime" ? toMinutes(row.overtime_start_time) : null;
                const overtimeEnd = row.day_status === "overtime" ? toMinutes(row.overtime_end_time) : null;
                const approvedOvertimeMinutes = overtimeStart !== null && overtimeEnd !== null && overtimeEnd > overtimeStart
                    ? overtimeEnd - overtimeStart
                    : 0;

                return {
                    ...row,
                    regular_hours: Number((regularMinutes / 60).toFixed(2)),
                    overtime_hours: Number((approvedOvertimeMinutes / 60).toFixed(2)),
                    total_hours: Number(((regularMinutes + approvedOvertimeMinutes) / 60).toFixed(2)),
                    face_registered: Boolean(row.face_profile_id),
                    evaluation,
                    attendance_check: getAttendanceCheck(date, row, evaluation)
                };
            })
        );

        const filteredEmployees = employees.filter((employee) => {
            if (status === "checked_in") return Boolean(employee.check_in);
            if (status === "checked_out") return Boolean(employee.check_out);
            if (status === "not_checked_in") return !employee.check_in && !employee.day_status;
            if (status === "late") return Boolean(employee.evaluation?.isLate);
            if (status === "early_leave") return Boolean(employee.evaluation?.isEarlyLeave);
            if (auditStatuses.includes(status)) {
                if (status === "needs_review") return employee.attendance_check.needsReview;
                return employee.attendance_check.code === status;
            }
            return true;
        });

        // Thẻ tổng quan phản ánh phạm vi ngày/tìm kiếm/phòng ban/ca, không bị thu hẹp bởi bộ lọc trạng thái.
        const stats = employees.reduce((totals, row) => {
            totals.total += 1;
            if (row.check_in) totals.checkedIn += 1;
            if (row.check_out) totals.checkedOut += 1;
            if (row.check_in && row.evaluation.isLate) totals.late += 1;
            if (row.check_out && row.evaluation.isEarlyLeave) totals.earlyLeave += 1;
            if (row.record_source === "device") totals.deviceRecords += 1;
            if (!row.check_in && !["leave", "business_trip"].includes(row.attendance_check.code)) {
                totals.notCheckedIn += 1;
            }
            if (row.attendance_check.needsReview) totals.needsReview += 1;
            if (row.attendance_check.code === "overtime") totals.overtime += 1;
            if (row.attendance_check.code === "leave") totals.leave += 1;
            if (row.attendance_check.code === "business_trip") totals.businessTrip += 1;
            return totals;
        }, {
            total: 0,
            checkedIn: 0,
            checkedOut: 0,
            late: 0,
            earlyLeave: 0,
            deviceRecords: 0,
            notCheckedIn: 0,
            needsReview: 0,
            overtime: 0,
            leave: 0,
            businessTrip: 0
        });

        return res.status(200).json({
            success: true,
            date,
            employees: filteredEmployees,
            departments,
            shifts,
            stats
        });
    } catch (error) {
        console.error("Lỗi lấy bảng chấm công:", error);

        return res.status(500).json({
            success: false,
            code: "ATTENDANCE_LIST_ERROR",
            message: "Không thể tải bảng chấm công. Vui lòng thử lại."
        });
    }
};

export const saveDayStatus = async (req, res) => {
    const employeeId = Number(req.body?.employeeId);
    const workDate = String(req.body?.date || "").trim();
    const requestedStatus = String(req.body?.status || "").trim();
    const status = requestedStatus === "clear" ? "" : requestedStatus;
    const note = String(req.body?.note || "").trim();
    const allowedStatuses = ["", "leave", "business_trip"];

    if (!Number.isSafeInteger(employeeId) || employeeId <= 0) {
        return res.status(400).json({ success: false, message: "Mã nhân viên không hợp lệ." });
    }
    if (!isValidDateString(workDate)) {
        return res.status(400).json({ success: false, message: "Ngày chấm công không hợp lệ." });
    }
    if (!allowedStatuses.includes(status)) {
        return res.status(400).json({ success: false, message: "Tăng ca cần được ghi nhận bằng đơn tăng ca; trạng thái khác không được hỗ trợ." });
    }
    if (note.length > 500) {
        return res.status(400).json({ success: false, message: "Ghi chú không vượt quá 500 ký tự." });
    }

    try {
        const employee = await findEmployeeFullById(employeeId);
        if (!employee) return res.status(404).json({ success: false, message: "Không tìm thấy nhân viên." });

        await AttendanceDayStatusModel.save({
            employeeId,
            workDate,
            status,
            note,
            updatedBy: req.session.user?.username || null
        });
        return res.json({ success: true, message: status ? "Đã cập nhật trạng thái ngày công." : "Đã xóa trạng thái bổ sung." });
    } catch (error) {
        console.error("Lỗi cập nhật trạng thái ngày công:", error);
        if (error.code === "REQUEST_LINKED_STATUS") {
            return res.status(409).json({ success: false, message: error.message });
        }
        if (error.code === "OVERTIME_REQUEST_REQUIRED") {
            return res.status(409).json({ success: false, message: error.message });
        }
        return res.status(500).json({ success: false, message: "Không thể lưu trạng thái ngày công." });
    }
};

// Chấm công bằng khuôn mặt: server tự đối chiếu descriptor với hồ sơ đã lưu.
const toPublicEmployee = (employee) => {
    if (!employee) return null;
    return {
        id: Number(employee.id ?? employee.employee_id),
        employee_code: employee.employee_code || null,
        full_name: employee.full_name || employee.employee_name || null,
        department: employee.department || null
    };
};

const resolveAttendanceEmployee = async (employeeId) => {
    const employee = await findEmployeeFullById(employeeId);
    if (!employee) {
        throw new AttendanceError("Không tìm thấy nhân viên.", 404, "EMPLOYEE_NOT_FOUND");
    }
    if (Object.prototype.hasOwnProperty.call(employee, "is_active") && Number(employee.is_active) !== 1) {
        throw new AttendanceError("Nhân viên đã ngừng hoạt động.", 409, "EMPLOYEE_INACTIVE");
    }
    return employee;
};

const getEmployeeFaceProfileOrThrow = async (employeeId) => {
    const profile = await getFaceProfileByEmployeeId(employeeId);
    if (!profile?.face_embedding) {
        throw new AttendanceError(
            "Nhân viên chưa đăng ký khuôn mặt, vui lòng đăng ký tại Quản lý khuôn mặt hoặc dùng chấm công thủ công.",
            409,
            "NO_FACE_PROFILE"
        );
    }
    return profile;
};

const buildAttendanceResponseData = ({ employee, action, attendance, evaluation, distance = null }) => {
    const attendanceTime = action === "check_in" ? attendance?.check_in : attendance?.check_out;
    return {
        employee: toPublicEmployee(employee),
        action,
        time: formatTime(attendanceTime),
        status: evaluation?.suggestedStatus || attendance?.status || null,
        lateMinutes: Number(evaluation?.lateMinutes || 0),
        earlyLeaveMinutes: Number(evaluation?.earlyLeaveMinutes || 0),
        ...(distance !== null ? { distance } : {})
    };
};

const performFaceBasedAttendance = async ({
    req,
    employee,
    action,
    workDate,
    method,
    distance = null,
    detailExtra = {}
}) => {
    const employeeData = toPublicEmployee(employee);

    const cooldown = getActionCooldownRemaining(employeeData.id, action);
    if (cooldown > 0) {
        const err = new AttendanceError(
            `Vui lòng đợi ${cooldown} giây trước khi thực hiện lại.`,
            429,
            "TOO_MANY_REQUESTS",
            cooldown
        );
        await writeAttendanceAuditLog({
            action,
            method,
            result: "rejected",
            actor: req.session.user,
            employee: employeeData,
            workDate,
            detail: { code: err.code, message: err.message, distance, ...detailExtra },
            req
        });
        err.auditLogged = true;
        throw err;
    }

    let result;
    try {
        result = await recordAttendance({
            employeeId: employeeData.id,
            action,
            workDate
        });
    } catch (recordError) {
        if (recordError instanceof AttendanceError) {
            await writeAttendanceAuditLog({
                action,
                method,
                result: "rejected",
                actor: req.session.user,
                employee: employeeData,
                workDate,
                detail: { code: recordError.code, message: recordError.message, distance, ...detailExtra },
                req
            });
            recordError.auditLogged = true;
        }
        throw recordError;
    }

    markActionSuccess(employeeData.id, action);

    const data = buildAttendanceResponseData({
        employee: employeeData,
        action,
        attendance: result.attendance,
        evaluation: result.evaluation,
        distance
    });

    await writeAttendanceAuditLog({
        action,
        method,
        result: "success",
        actor: req.session.user,
        employee: employeeData,
        workDate,
        detail: {
            status: result.evaluation.suggestedStatus,
            lateMinutes: result.evaluation.lateMinutes,
            earlyLeaveMinutes: result.evaluation.earlyLeaveMinutes,
            workMinutes: result.evaluation.workMinutes,
            distance,
            ...detailExtra
        },
        req
    });

    return { result, data };
};

export const faceQuickAttendance = async (req, res) => {
    const body = req.body || {};
    const workDate = getTodayDateString();
    let matchedEmployee = null;
    let decidedAction = null;

    if (!isFaceDescriptorUsable(body.descriptor)) {
        return res.status(400).json({
            success: false,
            code: "INVALID_DESCRIPTOR",
            message: "Dữ liệu khuôn mặt không hợp lệ. Vui lòng thử lại."
        });
    }

    const faceLimit = getFaceFailureLimit(req.ip);
    if (faceLimit.blocked) {
        res.set("Retry-After", String(faceLimit.retryAfter));
        return res.status(429).json({
            success: false,
            code: "TOO_MANY_FACE_ATTEMPTS",
            message: `Có quá nhiều lần nhận diện thất bại. Vui lòng thử lại sau ${faceLimit.retryAfter} giây.`
        });
    }

    try {
        const profiles = await getAllFaceProfiles();
        if (profiles.length === 0) {
            await writeAttendanceAuditLog({
                action: "face_quick",
                method: "face_quick",
                result: "no_profiles",
                actor: req.session.user,
                employee: null,
                workDate,
                req
            });
            return res.status(404).json({
                success: false,
                code: "NO_FACE_PROFILES",
                message: "Chưa có hồ sơ khuôn mặt nào được đăng ký. Vui lòng đăng ký khuôn mặt hoặc dùng phương thức thủ công."
            });
        }

        const match = findMatchingEmployee(body.descriptor, profiles);
        if (!match.matched || !match.employee) {
            rememberFaceFailure(req.ip);
            await writeAttendanceAuditLog({
                action: "face_quick",
                method: "face_quick",
                result: "unmatched",
                actor: req.session.user,
                employee: null,
                workDate,
                req
            });
            return res.status(404).json({
                success: false,
                code: "FACE_NOT_MATCHED",
                message: "Không nhận diện được khuôn mặt. Vui lòng thử lại hoặc dùng phương thức thủ công."
            });
        }

        clearFaceFailures(req.ip);
        matchedEmployee = await resolveAttendanceEmployee(match.employee.id ?? match.employee.employee_id);
        const current = await findByEmployeeAndDate(matchedEmployee.id, workDate);
        const decision = decideAttendanceAction(current);
        if (!decision.action) {
            await writeAttendanceAuditLog({
                action: "face_quick",
                method: "face_quick",
                result: "rejected",
                actor: req.session.user,
                employee: toPublicEmployee(matchedEmployee),
                workDate,
                detail: { code: decision.code, message: decision.message, distance: match.distance },
                req
            });
            return res.status(409).json({
                success: false,
                code: decision.code,
                message: decision.message
            });
        }

        decidedAction = decision.action;
        const { data } = await performFaceBasedAttendance({
            req,
            employee: matchedEmployee,
            action: decidedAction,
            workDate,
            method: "face_quick",
            distance: match.distance
        });

        const timeLabel = data.time;
        return res.status(200).json({
            success: true,
            code: decidedAction === "check_in" ? "CHECK_IN_SUCCESS" : "CHECK_OUT_SUCCESS",
            message: decidedAction === "check_in"
                ? `Check-in thành công${timeLabel ? ` lúc ${timeLabel}` : ""}.`
                : `Check-out thành công${timeLabel ? ` lúc ${timeLabel}` : ""}.`,
            data
        });
    } catch (error) {
        if (error instanceof AttendanceError && !error.auditLogged) {
            await writeAttendanceAuditLog({
                action: decidedAction || "face_quick",
                method: "face_quick",
                result: "rejected",
                actor: req.session.user,
                employee: matchedEmployee ? toPublicEmployee(matchedEmployee) : null,
                workDate,
                detail: { code: error.code, message: error.message },
                req
            });
        }
        return sendAttendanceError(res, error);
    }
};

export const qrFaceAttendance = async (req, res) => {
    const body = req.body || {};
    const workDate = getTodayDateString();
    let matchedEmployee = null;
    let decidedAction = null;

    const qrState = getQrSecretState();
    if (!qrState.enabled) {
        return res.status(503).json({
            success: false,
            code: "QR_DISABLED",
            message: "Tính năng QR chấm công chưa được cấu hình. Vui lòng liên hệ quản trị viên."
        });
    }

    const tokenResult = verifyQrToken(body.token, qrState.secret);
    if (!tokenResult.valid) {
        return res.status(400).json({
            success: false,
            code: "INVALID_QR",
            message: "Mã QR không hợp lệ hoặc đã bị thay đổi. Vui lòng dùng mã QR do hệ thống cấp."
        });
    }

    if (!isFaceDescriptorUsable(body.descriptor)) {
        return res.status(400).json({
            success: false,
            code: "INVALID_DESCRIPTOR",
            message: "Dữ liệu khuôn mặt không hợp lệ. Vui lòng thử lại."
        });
    }

    const faceLimit = getFaceFailureLimit(req.ip);
    if (faceLimit.blocked) {
        res.set("Retry-After", String(faceLimit.retryAfter));
        return res.status(429).json({
            success: false,
            code: "TOO_MANY_FACE_ATTEMPTS",
            message: `Có quá nhiều lần nhận diện thất bại. Vui lòng thử lại sau ${faceLimit.retryAfter} giây.`
        });
    }

    try {
        matchedEmployee = await resolveAttendanceEmployee(tokenResult.employeeId);
        const profile = await getEmployeeFaceProfileOrThrow(matchedEmployee.id);
        const match = findMatchingEmployee(body.descriptor, [profile]);

        if (!match.matched) {
            rememberFaceFailure(req.ip);
            await writeAttendanceAuditLog({
                action: "qr_face",
                method: "qr_face",
                result: "qr_face_mismatch",
                actor: req.session.user,
                employee: toPublicEmployee(matchedEmployee),
                workDate,
                detail: { code: "FACE_MISMATCH", distance: match.distance },
                req
            });
            return res.status(403).json({
                success: false,
                code: "FACE_MISMATCH",
                message: "Khuôn mặt không khớp với nhân viên trên mã QR. Không thể ghi nhận chấm công."
            });
        }

        clearFaceFailures(req.ip);
        const current = await findByEmployeeAndDate(matchedEmployee.id, workDate);
        const decision = decideAttendanceAction(current);
        if (!decision.action) {
            await writeAttendanceAuditLog({
                action: "qr_face",
                method: "qr_face",
                result: "rejected",
                actor: req.session.user,
                employee: toPublicEmployee(matchedEmployee),
                workDate,
                detail: { code: decision.code, message: decision.message, distance: match.distance },
                req
            });
            return res.status(409).json({
                success: false,
                code: decision.code,
                message: decision.message
            });
        }

        decidedAction = decision.action;
        const { data } = await performFaceBasedAttendance({
            req,
            employee: matchedEmployee,
            action: decidedAction,
            workDate,
            method: "qr_face",
            distance: match.distance,
            detailExtra: { qrEmployeeId: tokenResult.employeeId }
        });

        const timeLabel = data.time;
        return res.status(200).json({
            success: true,
            code: decidedAction === "check_in" ? "CHECK_IN_SUCCESS" : "CHECK_OUT_SUCCESS",
            message: decidedAction === "check_in"
                ? `Check-in thành công${timeLabel ? ` lúc ${timeLabel}` : ""}.`
                : `Check-out thành công${timeLabel ? ` lúc ${timeLabel}` : ""}.`,
            data
        });
    } catch (error) {
        if (error instanceof AttendanceError && !error.auditLogged) {
            await writeAttendanceAuditLog({
                action: decidedAction || "qr_face",
                method: "qr_face",
                result: "rejected",
                actor: req.session.user,
                employee: matchedEmployee ? toPublicEmployee(matchedEmployee) : null,
                workDate,
                detail: { code: error.code, message: error.message },
                req
            });
        }
        return sendAttendanceError(res, error);
    }
};

export const faceAttendance = async (req, res) => {
    const body = req.body || {};
    const action = String(body.action || "").trim();
    const workDate = getTodayDateString();

    let matchedEmployee = null;

    if (!isValidAction(action)) {
        return res.status(400).json({
            success: false,
            code: "INVALID_ACTION",
            message: "Hành động chấm công không hợp lệ."
        });
    }

    if (!isFaceDescriptorUsable(body.descriptor)) {
        return res.status(400).json({
            success: false,
            code: "INVALID_DESCRIPTOR",
            message: "Dữ liệu khuôn mặt không hợp lệ. Vui lòng thử lại."
        });
    }

    const faceLimit = getFaceFailureLimit(req.ip);

    if (faceLimit.blocked) {
        res.set("Retry-After", String(faceLimit.retryAfter));

        return res.status(429).json({
            success: false,
            code: "TOO_MANY_FACE_ATTEMPTS",
            message: `Có quá nhiều lần nhận diện thất bại. Vui lòng thử lại sau ${faceLimit.retryAfter} giây.`
        });
    }

    try {
        const profiles = await getAllFaceProfiles();

        if (profiles.length === 0) {
            await writeAttendanceAuditLog({
                action,
                method: "face",
                result: "no_profiles",
                actor: req.session.user,
                employee: null,
                workDate,
                req
            });

            return res.status(404).json({
                success: false,
                code: "NO_FACE_PROFILES",
                message: "Chưa có hồ sơ khuôn mặt nào được đăng ký. Vui lòng đăng ký khuôn mặt hoặc dùng phương thức thủ công."
            });
        }

        const match = findMatchingEmployee(body.descriptor, profiles);

        if (!match.matched || !match.employee) {
            rememberFaceFailure(req.ip);

            await writeAttendanceAuditLog({
                action,
                method: "face",
                result: "unmatched",
                actor: req.session.user,
                employee: null,
                workDate,
                req
            });

            return res.status(404).json({
                success: false,
                code: "FACE_NOT_MATCHED",
                message: "Không nhận diện được khuôn mặt. Vui lòng thử lại hoặc dùng phương thức thủ công."
            });
        }

        clearFaceFailures(req.ip);

        matchedEmployee = safeEmployee(match.employee);

        const cooldown = getActionCooldownRemaining(
            matchedEmployee.id,
            action
        );

        if (cooldown > 0) {
            res.set("Retry-After", String(cooldown));

            return res.status(429).json({
                success: false,
                code: "TOO_MANY_REQUESTS",
                message: `Vui lòng đợi ${cooldown} giây trước khi thực hiện lại.`
            });
        }

        const result = await recordAttendance({
            employeeId: matchedEmployee.id,
            action,
            workDate
        });

        markActionSuccess(matchedEmployee.id, action);

        await writeAttendanceAuditLog({
            action,
            method: "face",
            result: "success",
            actor: req.session.user,
            employee: matchedEmployee,
            workDate,
            detail: {
                status: result.evaluation.suggestedStatus,
                lateMinutes: result.evaluation.lateMinutes,
                earlyLeaveMinutes: result.evaluation.earlyLeaveMinutes,
                workMinutes: result.evaluation.workMinutes,
                distance: match.distance
            },
            req
        });

        const attendanceTime = action === "check_in"
            ? result.attendance.check_in
            : result.attendance.check_out;
        const timeLabel = formatTime(attendanceTime);

        return res.status(200).json({
            success: true,
            code: action === "check_in"
                ? "CHECK_IN_SUCCESS"
                : "CHECK_OUT_SUCCESS",
            message: action === "check_in"
                ? `Check-in thành công${timeLabel ? ` lúc ${timeLabel}` : ""}.`
                : `Check-out thành công${timeLabel ? ` lúc ${timeLabel}` : ""}.`,
            method: "face",
            employee: matchedEmployee,
            attendance: result.attendance,
            evaluation: result.evaluation
        });
    } catch (error) {
        if (error instanceof AttendanceError) {
            await writeAttendanceAuditLog({
                action,
                method: "face",
                result: "rejected",
                actor: req.session.user,
                employee: matchedEmployee,
                workDate,
                detail: {
                    code: error.code,
                    message: error.message
                },
                req
            });
        }

        return sendAttendanceError(res, error);
    }
};

// Phương thức dự phòng khi camera/nhận diện không hoạt động.
// Chỉ quản trị viên được thao tác và bắt buộc nhập lý do.
export const manualAttendance = async (req, res) => {
    const body = req.body || {};
    const action = String(body.action || "").trim();
    const workDate = getTodayDateString();
    const employeeId = parseEmployeeId(body.employee_id);
    const reason = String(body.reason || "").trim();

    let manualEmployee = null;

    if (!isValidAction(action)) {
        return res.status(400).json({
            success: false,
            code: "INVALID_ACTION",
            message: "Hành động chấm công không hợp lệ."
        });
    }

    if (!employeeId) {
        return res.status(400).json({
            success: false,
            code: "INVALID_EMPLOYEE",
            message: "Vui lòng chọn nhân viên."
        });
    }

    if (reason.length < 5 || reason.length > 255) {
        return res.status(400).json({
            success: false,
            code: "INVALID_REASON",
            message: "Vui lòng nhập lý do chấm công thủ công (từ 5 đến 255 ký tự)."
        });
    }

    try {
        const employee = await findEmployeeFullById(employeeId);

        if (!employee) {
            return res.status(404).json({
                success: false,
                code: "EMPLOYEE_NOT_FOUND",
                message: "Không tìm thấy nhân viên."
            });
        }

        manualEmployee = safeEmployee(employee);

        const cooldown = getActionCooldownRemaining(
            manualEmployee.id,
            action
        );

        if (cooldown > 0) {
            res.set("Retry-After", String(cooldown));

            return res.status(429).json({
                success: false,
                code: "TOO_MANY_REQUESTS",
                message: `Vui lòng đợi ${cooldown} giây trước khi thực hiện lại.`
            });
        }

        const result = await recordAttendance({
            employeeId: manualEmployee.id,
            action,
            workDate
        });

        markActionSuccess(manualEmployee.id, action);

        await writeAttendanceAuditLog({
            action,
            method: "manual",
            result: "success",
            actor: req.session.user,
            employee: manualEmployee,
            workDate,
            reason,
            detail: {
                status: result.evaluation.suggestedStatus,
                lateMinutes: result.evaluation.lateMinutes,
                earlyLeaveMinutes: result.evaluation.earlyLeaveMinutes,
                workMinutes: result.evaluation.workMinutes
            },
            req
        });

        return res.status(200).json({
            success: true,
            code: action === "check_in"
                ? "MANUAL_CHECK_IN_SUCCESS"
                : "MANUAL_CHECK_OUT_SUCCESS",
            message: action === "check_in"
                ? `Đã ghi nhận check-in thủ công cho ${manualEmployee.full_name}.`
                : `Đã ghi nhận check-out thủ công cho ${manualEmployee.full_name}.`,
            method: "manual",
            employee: manualEmployee,
            attendance: result.attendance,
            evaluation: result.evaluation
        });
    } catch (error) {
        if (error instanceof AttendanceError) {
            await writeAttendanceAuditLog({
                action,
                method: "manual",
                result: "rejected",
                actor: req.session.user,
                employee: manualEmployee,
                workDate,
                reason,
                detail: {
                    code: error.code,
                    message: error.message
                },
                req
            });
        }

        return sendAttendanceError(res, error);
    }
};

import * as AttendanceModel from "../models/attendance.js";

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const VALID_STATUSES = new Set(["present", "late", "absent"]);

const parseId = (value) => {
    const id = Number(value);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
};

const isValidDate = (value) => {
    if (!DATE_PATTERN.test(value)) return false;
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
};

const getToday = () => {
    const date = new Date();
    return [
        date.getFullYear(),
        String(date.getMonth() + 1).padStart(2, "0"),
        String(date.getDate()).padStart(2, "0")
    ].join("-");
};

const getEmptyReportStats = () => ({
    total_records: 0,
    present: 0,
    late: 0,
    absent: 0,
    early_leave: 0,
    early_makeup: 0,
    early_makeup_minutes: 0,
    total_hours: 0
});

const redirectWith = (res, { success = null, error = null } = {}) => {
    const params = new URLSearchParams();
    if (success) params.set("success", success);
    if (error) params.set("error", error);
    const query = params.toString();
    res.redirect(query ? `/admin/attendance?${query}` : "/admin/attendance");
};

const validateRecord = async (body, excludeId = null) => {
    const data = {
        employee_id: parseId(body.employee_id),
        work_date: String(body.work_date || "").trim(),
        check_in: String(body.check_in || "").trim(),
        check_out: String(body.check_out || "").trim(),
        status: String(body.status || "").trim().toLowerCase()
    };
    const errors = [];

    if (!data.employee_id) {
        errors.push("Vui lòng chọn nhân viên.");
    }

    if (!isValidDate(data.work_date)) {
        errors.push("Ngày chấm công không hợp lệ.");
    }

    for (const [field, label] of [["check_in", "giờ vào"], ["check_out", "giờ ra"]]) {
        if (data[field] && !TIME_PATTERN.test(data[field])) {
            errors.push(`Định dạng ${label} không hợp lệ.`);
        }
    }

    const automaticStatus = data.status === "auto";
    if (!automaticStatus && !VALID_STATUSES.has(data.status)) {
        errors.push("Vui lòng chọn trạng thái chấm công hợp lệ.");
    }

    if (data.status === "absent" && (data.check_in || data.check_out)) {
        errors.push("Bản ghi vắng mặt không được có giờ vào hoặc giờ ra.");
    } else if (data.status !== "absent" && !data.check_in) {
        errors.push("Vui lòng nhập giờ vào cho bản ghi có mặt.");
    }

    if (data.check_out && !data.check_in) {
        errors.push("Cần có giờ vào trước khi nhập giờ ra.");
    } else if (data.check_in && data.check_out && data.check_out <= data.check_in) {
        errors.push("Giờ ra phải sau giờ vào.");
    }

    if (errors.length === 0 && !excludeId) {
        const employee = await AttendanceModel.findEmployeeById(data.employee_id);
        if (!employee) {
            errors.push("Nhân viên được chọn không tồn tại.");
        }
    }

    if (errors.length === 0) {
        const duplicate = await AttendanceModel.findByEmployeeDate(
            data.employee_id,
            data.work_date,
            excludeId
        );
        if (duplicate) {
            errors.push("Nhân viên đã có dữ liệu chấm công trong ngày này.");
        }
    }

    if (errors.length === 0 && automaticStatus) {
        data.status = await AttendanceModel.getScheduledAttendanceStatus(
            data.employee_id,
            data.work_date,
            data.check_in
        );
    }

    return { data, errors };
};

const getAttendancePageData = async () => {
    const [records, employees] = await Promise.all([
        AttendanceModel.findAll(),
        AttendanceModel.getEmployees()
    ]);
    const stats = {
        total_employees: employees.length,
        present: 0,
        late: 0,
        absent: 0
    };
    const overview = {
        late: 0,
        early: 0,
        unassigned: 0,
        absent: 0,
        absenceRate: 0,
        attended: 0,
        attendanceRate: 0
    };

    for (const record of records) {
        if (record.status === "present") {
            stats.present += 1;
            overview.attended += 1;
        } else if (record.status === "late") {
            stats.late += 1;
            overview.attended += 1;
        } else if (record.status === "absent") {
            stats.absent += 1;
            overview.absent += 1;
        }

        if (record.status === "late" || record.late_minutes > 0) overview.late += 1;
        if (record.early_leave_minutes > 0) overview.early += 1;
        if (record.status !== "absent" && !record.has_schedule) overview.unassigned += 1;
    }

    if (records.length > 0) {
        overview.absenceRate = Math.round((overview.absent / records.length) * 100);
        overview.attendanceRate = Math.round((overview.attended / records.length) * 100);
    }

    return { records, employees, stats, overview };
};

export const index = async (req, res) => {
    try {
        const { records, employees, stats, overview } = await getAttendancePageData();

        res.render("admin/attendance", {
            user: req.session.user,
            records,
            employees,
            stats,
            overview,
            success: req.query.success || null,
            error: req.query.error || null
        });
    } catch (error) {
        console.error("Lỗi tải bảng chấm công:", error);
        res.status(500).render("admin/attendance", {
            user: req.session.user,
            records: [],
            employees: [],
            stats: { total_employees: 0, present: 0, late: 0, absent: 0 },
            overview: {
                late: 0,
                early: 0,
                unassigned: 0,
                absent: 0,
                absenceRate: 0,
                attended: 0,
                attendanceRate: 0
            },
            success: null,
            error: "Không thể tải dữ liệu chấm công. Vui lòng thử lại."
        });
    }
};

export const refresh = async (_req, res) => {
    try {
        const { records, employees, stats } = await getAttendancePageData();

        return res.render("admin/attendanceRows", { records }, (renderError, rowsHtml) => {
            if (renderError) {
                console.error("Lỗi tạo nội dung làm mới bảng chấm công:", renderError);
                return res.status(500).json({
                    error: "Không thể cập nhật bảng chấm công. Vui lòng thử lại."
                });
            }

            return res.json({
                rowsHtml,
                employees,
                stats,
                refreshedAt: new Date().toISOString()
            });
        });
    } catch (error) {
        console.error("Lỗi đồng bộ bảng chấm công:", error);
        return res.status(500).json({
            error: "Không thể đồng bộ dữ liệu chấm công. Vui lòng thử lại."
        });
    }
};

export const history = async (req, res) => {
    const employeeId = parseId(req.params.employeeId);
    if (!employeeId) {
        return res.status(400).json({ error: "Mã nhân viên không hợp lệ." });
    }

    try {
        const [records, employee] = await Promise.all([
            AttendanceModel.findHistoryByEmployee(employeeId),
            AttendanceModel.findEmployeeDetailsById(employeeId)
        ]);

        if (!employee) {
            return res.status(404).json({ error: "Không tìm thấy nhân viên." });
        }
        return res.json({ employeeId, records });
    } catch (error) {
        console.error("Lỗi tải lịch sử chấm công:", error);
        return res.status(500).json({ error: "Không thể tải lịch sử chấm công." });
    }
};

export const exportCsv = async (req, res) => {
    const fromDate = String(req.query.from_date || "").trim() || null;
    const toDate = String(req.query.to_date || "").trim() || null;
    const department = String(req.query.department || "").trim();
    const search = String(req.query.search || "").trim();

    if ((fromDate && !isValidDate(fromDate)) || (toDate && !isValidDate(toDate))) {
        return res.status(400).send("Khoảng ngày báo cáo không hợp lệ.");
    }

    try {
        const [rows] = await AttendanceModel.exportAllHistory(fromDate, toDate, { department, search });
        return sendCsvResponse(res, {
            filename: "lich-su-cham-cong.csv",
            rows: buildAttendanceDetailRows(rows)
        });
    } catch (error) {
        console.error("Lỗi xuất CSV lịch sử chấm công:", error);
        return res.status(500).json({ error: "Không thể xuất CSV lịch sử chấm công." });
    }
};

export const report = async (req, res) => {
    const today = getToday();
    const defaultFromDate = `${today.slice(0, 7)}-01`;
    const fromDate = String(req.query.from_date || defaultFromDate).trim();
    const toDate = String(req.query.to_date || today).trim();
    const rangeValid = isValidDate(fromDate)
        && isValidDate(toDate)
        && fromDate <= toDate;

    if (!rangeValid) {
        return res.status(400).render("admin/attendance-report", {
            user: req.session.user,
            filters: { fromDate, toDate },
            stats: getEmptyReportStats(),
            employees: [],
            attendanceRate: 0,
            success: null,
            error: "Khoảng ngày báo cáo không hợp lệ."
        });
    }

    try {
        const [stats, employees] = await Promise.all([
            AttendanceModel.getReportSummary(fromDate, toDate),
            AttendanceModel.getEmployeeReport(fromDate, toDate)
        ]);
        const attendanceRate = stats.total_records > 0
            ? Math.round(((stats.present + stats.late) / stats.total_records) * 100)
            : 0;

        return res.render("admin/attendance-report", {
            user: req.session.user,
            filters: { fromDate, toDate },
            stats,
            employees,
            attendanceRate,
            success: null,
            error: null
        });
    } catch (error) {
        console.error("Lỗi tải báo cáo chấm công:", error);
        return res.status(500).render("admin/attendance-report", {
            user: req.session.user,
            filters: { fromDate, toDate },
            stats: getEmptyReportStats(),
            employees: [],
            attendanceRate: 0,
            success: null,
            error: "Không thể tải báo cáo chấm công. Vui lòng thử lại."
        });
    }
};

const DILIGENCE_SORTS = new Set(["score", "rate", "absent", "late", "name"]);

const parseDiligenceFilters = (req) => {
    const today = getToday();
    const defaultFromDate = `${today.slice(0, 7)}-01`;
    const fromDate = String(req.query.from_date || defaultFromDate).trim();
    const toDate = String(req.query.to_date || today).trim();
    const department = String(req.query.department || "").trim();
    const search = String(req.query.search || "").trim().replace(/\s+/g, " ").slice(0, 80);
    const requestedSort = String(req.query.sort || "score").trim();
    const sort = DILIGENCE_SORTS.has(requestedSort) ? requestedSort : "score";
    const rangeValid = isValidDate(fromDate) && isValidDate(toDate) && fromDate <= toDate;

    return { fromDate, toDate, department, search, sort, rangeValid };
};

export const diligenceReport = async (req, res) => {
    const parsed = parseDiligenceFilters(req);
    const filters = {
        fromDate: parsed.fromDate,
        toDate: parsed.toDate,
        department: parsed.department,
        search: parsed.search,
        sort: parsed.sort
    };
    const departments = await getDepartments().catch(() => []);

    if (!parsed.rangeValid) {
        return res.status(400).render("admin/attendance-diligence", {
            user: req.session.user,
            filters,
            departments,
            report: getEmptyDiligenceReport(filters),
            success: null,
            error: "Khoảng ngày thống kê không hợp lệ."
        });
    }

    try {
        const report = await buildDiligenceReport(filters);
        return res.render("admin/attendance-diligence", {
            user: req.session.user,
            filters,
            departments,
            report,
            success: null,
            error: null
        });
    } catch (error) {
        console.error("Lỗi tải thống kê chuyên cần:", error);
        return res.status(500).render("admin/attendance-diligence", {
            user: req.session.user,
            filters,
            departments,
            report: getEmptyDiligenceReport(filters),
            success: null,
            error: "Không thể tải thống kê chuyên cần. Vui lòng thử lại."
        });
    }
};

export const exportDiligenceCsv = async (req, res) => {
    const parsed = parseDiligenceFilters(req);

    if (!parsed.rangeValid) {
        return res.status(400).send("Khoảng ngày thống kê không hợp lệ.");
    }

    const filters = {
        fromDate: parsed.fromDate,
        toDate: parsed.toDate,
        department: parsed.department,
        search: parsed.search,
        sort: parsed.sort
    };

    try {
        const report = await buildDiligenceReport(filters);
        return sendCsvResponse(res, {
            filename: `chuyen-can-${parsed.fromDate}-${parsed.toDate}.csv`,
            rows: buildDiligenceRows(report)
        });
    } catch (error) {
        console.error("Lỗi xuất CSV thống kê chuyên cần:", error);
        return res.status(500).json({ error: "Không thể xuất CSV thống kê chuyên cần." });
    }
};

const ATTENDANCE_RATE_SORTS = new Set(["code", "rate", "low", "absent", "name"]);

const parseAttendanceRateFilters = (req) => {
    const today = getToday();
    const defaultFromDate = `${today.slice(0, 7)}-01`;
    const fromDate = String(req.query.from_date || defaultFromDate).trim();
    const toDate = String(req.query.to_date || today).trim();
    const department = String(req.query.department || "").trim();
    const search = String(req.query.search || "").trim().replace(/\s+/g, " ").slice(0, 80);
    const requestedSort = String(req.query.sort || "code").trim();
    const sort = ATTENDANCE_RATE_SORTS.has(requestedSort) ? requestedSort : "code";
    const rangeValid = isValidDate(fromDate) && isValidDate(toDate) && fromDate <= toDate;

    return { fromDate, toDate, department, search, sort, rangeValid };
};

export const attendanceRateReport = async (req, res) => {
    const parsed = parseAttendanceRateFilters(req);
    const filters = {
        fromDate: parsed.fromDate,
        toDate: parsed.toDate,
        department: parsed.department,
        search: parsed.search,
        sort: parsed.sort
    };
    const departments = await getDepartments().catch(() => []);

    if (!parsed.rangeValid) {
        return res.status(400).render("admin/attendance-rate", {
            user: req.session.user,
            filters,
            departments,
            report: getEmptyAttendanceRateReport(filters),
            success: null,
            error: "Khoảng ngày thống kê không hợp lệ."
        });
    }

    try {
        const report = await buildAttendanceRateReport(filters);
        return res.render("admin/attendance-rate", {
            user: req.session.user,
            filters,
            departments,
            report,
            success: null,
            error: null
        });
    } catch (error) {
        console.error("Lỗi tải thống kê tỷ lệ đi làm:", error);
        return res.status(500).render("admin/attendance-rate", {
            user: req.session.user,
            filters,
            departments,
            report: getEmptyAttendanceRateReport(filters),
            success: null,
            error: "Không thể tải thống kê tỷ lệ đi làm. Vui lòng thử lại."
        });
    }
};

export const exportAttendanceRateCsv = async (req, res) => {
    const parsed = parseAttendanceRateFilters(req);

    if (!parsed.rangeValid) {
        return res.status(400).send("Khoảng ngày thống kê không hợp lệ.");
    }

    const detail = String(req.query.type || "").trim() === "employee";
    const type = detail ? "rate-employee" : "rate-department";
    const filters = {
        fromDate: parsed.fromDate,
        toDate: parsed.toDate,
        department: parsed.department,
        search: parsed.search,
        sort: parsed.sort
    };

    try {
        const report = await buildAttendanceRateReport(filters);
        return sendCsvResponse(res, {
            filename: reportFilename(type, parsed.fromDate, parsed.toDate),
            rows: detail
                ? buildAttendanceRateEmployeeRows(report)
                : buildAttendanceRateDepartmentRows(report)
        });
    } catch (error) {
        console.error("Lỗi xuất CSV thống kê tỷ lệ đi làm:", error);
        return res.status(500).json({ error: "Không thể xuất CSV thống kê tỷ lệ đi làm." });
    }
};

const LATENESS_SORTS = new Set(["minutes", "count", "rate", "avg", "name"]);

const parseLatenessFilters = (req) => {
    const today = getToday();
    const defaultFromDate = `${today.slice(0, 7)}-01`;
    const fromDate = String(req.query.from_date || defaultFromDate).trim();
    const toDate = String(req.query.to_date || today).trim();
    const department = String(req.query.department || "").trim();
    const search = String(req.query.search || "").trim().replace(/\s+/g, " ").slice(0, 80);
    const requestedSort = String(req.query.sort || "minutes").trim();
    const sort = LATENESS_SORTS.has(requestedSort) ? requestedSort : "minutes";
    const rangeValid = isValidDate(fromDate) && isValidDate(toDate) && fromDate <= toDate;

    return { fromDate, toDate, department, search, sort, rangeValid };
};

export const latenessReport = async (req, res) => {
    const parsed = parseLatenessFilters(req);
    const filters = {
        fromDate: parsed.fromDate,
        toDate: parsed.toDate,
        department: parsed.department,
        search: parsed.search,
        sort: parsed.sort
    };
    const departments = await getDepartments().catch(() => []);

    if (!parsed.rangeValid) {
        return res.status(400).render("admin/attendance-lateness", {
            user: req.session.user,
            filters,
            departments,
            report: getEmptyLatenessReport(filters),
            success: null,
            error: "Khoảng ngày thống kê không hợp lệ."
        });
    }

    try {
        const report = await buildLatenessReport(filters);
        return res.render("admin/attendance-lateness", {
            user: req.session.user,
            filters,
            departments,
            report,
            success: null,
            error: null
        });
    } catch (error) {
        console.error("Lỗi tải thống kê đi muộn:", error);
        return res.status(500).render("admin/attendance-lateness", {
            user: req.session.user,
            filters,
            departments,
            report: getEmptyLatenessReport(filters),
            success: null,
            error: "Không thể tải thống kê đi muộn. Vui lòng thử lại."
        });
    }
};

export const exportLatenessCsv = async (req, res) => {
    const parsed = parseLatenessFilters(req);

    if (!parsed.rangeValid) {
        return res.status(400).send("Khoảng ngày thống kê không hợp lệ.");
    }

    const filters = {
        fromDate: parsed.fromDate,
        toDate: parsed.toDate,
        department: parsed.department,
        search: parsed.search,
        sort: parsed.sort
    };
    const detail = String(req.query.type || "").trim() === "detail";

    try {
        const report = await buildLatenessReport(filters);
        return sendCsvResponse(res, {
            filename: reportFilename(detail ? "lateness-detail" : "lateness-summary", parsed.fromDate, parsed.toDate),
            rows: buildLatenessRows(report, detail)
        });
    } catch (error) {
        console.error("Lỗi xuất CSV thống kê đi muộn:", error);
        return res.status(500).json({ error: "Không thể xuất CSV thống kê đi muộn." });
    }
};

const LATE_EARLY_SORTS = new Set(["code", "minutes", "count", "rate", "late", "early", "name"]);

const parseLateEarlyFilters = (req) => {
    const today = getToday();
    const defaultFromDate = `${today.slice(0, 7)}-01`;
    const fromDate = String(req.query.from_date || defaultFromDate).trim();
    const toDate = String(req.query.to_date || today).trim();
    const department = String(req.query.department || "").trim();
    const search = String(req.query.search || "").trim().replace(/\s+/g, " ").slice(0, 80);
    const requestedSort = String(req.query.sort || "code").trim();
    const sort = LATE_EARLY_SORTS.has(requestedSort) ? requestedSort : "code";
    const rangeValid = isValidDate(fromDate) && isValidDate(toDate) && fromDate <= toDate;

    return { fromDate, toDate, department, search, sort, rangeValid };
};

export const lateEarlyReport = async (req, res) => {
    const parsed = parseLateEarlyFilters(req);
    const filters = {
        fromDate: parsed.fromDate,
        toDate: parsed.toDate,
        department: parsed.department,
        search: parsed.search,
        sort: parsed.sort
    };
    const departments = await getDepartments().catch(() => []);

    if (!parsed.rangeValid) {
        return res.status(400).render("admin/attendance-late-early", {
            user: req.session.user,
            filters,
            departments,
            report: getEmptyLateEarlyReport(filters),
            success: null,
            error: "Khoảng ngày thống kê không hợp lệ."
        });
    }

    try {
        const report = await buildLateEarlyReport(filters);
        return res.render("admin/attendance-late-early", {
            user: req.session.user,
            filters,
            departments,
            report,
            success: null,
            error: null
        });
    } catch (error) {
        console.error("Lỗi tải thống kê đi muộn / về sớm:", error);
        return res.status(500).render("admin/attendance-late-early", {
            user: req.session.user,
            filters,
            departments,
            report: getEmptyLateEarlyReport(filters),
            success: null,
            error: "Không thể tải thống kê đi muộn / về sớm. Vui lòng thử lại."
        });
    }
};

export const exportLateEarlyCsv = async (req, res) => {
    const parsed = parseLateEarlyFilters(req);

    if (!parsed.rangeValid) {
        return res.status(400).send("Khoảng ngày thống kê không hợp lệ.");
    }

    const filters = {
        fromDate: parsed.fromDate,
        toDate: parsed.toDate,
        department: parsed.department,
        search: parsed.search,
        sort: parsed.sort
    };
    const detail = String(req.query.type || "").trim() === "detail";

    try {
        const report = await buildLateEarlyReport(filters);
        return sendCsvResponse(res, {
            filename: reportFilename(detail ? "late-early-detail" : "late-early-summary", parsed.fromDate, parsed.toDate),
            rows: buildLateEarlyRows(report, detail)
        });
    } catch (error) {
        console.error("Lỗi xuất CSV thống kê đi muộn / về sớm:", error);
        return res.status(500).json({ error: "Không thể xuất CSV thống kê đi muộn / về sớm." });
    }
};

const ABSENCE_SORTS = new Set(["code", "days", "unexcused", "rate", "name"]);

const parseAbsenceFilters = (req) => {
    const today = getToday();
    const defaultFromDate = `${today.slice(0, 7)}-01`;
    const fromDate = String(req.query.from_date || defaultFromDate).trim();
    const toDate = String(req.query.to_date || today).trim();
    const department = String(req.query.department || "").trim();
    const search = String(req.query.search || "").trim().replace(/\s+/g, " ").slice(0, 80);
    const requestedSort = String(req.query.sort || "code").trim();
    const sort = ABSENCE_SORTS.has(requestedSort) ? requestedSort : "code";
    const rangeValid = isValidDate(fromDate) && isValidDate(toDate) && fromDate <= toDate;

    return { fromDate, toDate, department, search, sort, rangeValid };
};

export const absenceReport = async (req, res) => {
    const parsed = parseAbsenceFilters(req);
    const filters = {
        fromDate: parsed.fromDate,
        toDate: parsed.toDate,
        department: parsed.department,
        search: parsed.search,
        sort: parsed.sort
    };
    const departments = await getDepartments().catch(() => []);

    if (!parsed.rangeValid) {
        return res.status(400).render("admin/attendance-absence", {
            user: req.session.user,
            filters,
            departments,
            report: getEmptyAbsenceReport(filters),
            success: null,
            error: "Khoảng ngày thống kê không hợp lệ."
        });
    }

    try {
        const report = await buildAbsenceReport(filters);
        return res.render("admin/attendance-absence", {
            user: req.session.user,
            filters,
            departments,
            report,
            success: null,
            error: null
        });
    } catch (error) {
        console.error("Lỗi tải thống kê vắng mặt:", error);
        return res.status(500).render("admin/attendance-absence", {
            user: req.session.user,
            filters,
            departments,
            report: getEmptyAbsenceReport(filters),
            success: null,
            error: "Không thể tải thống kê vắng mặt. Vui lòng thử lại."
        });
    }
};

export const exportAbsenceCsv = async (req, res) => {
    const parsed = parseAbsenceFilters(req);

    if (!parsed.rangeValid) {
        return res.status(400).send("Khoảng ngày thống kê không hợp lệ.");
    }

    const filters = {
        fromDate: parsed.fromDate,
        toDate: parsed.toDate,
        department: parsed.department,
        search: parsed.search,
        sort: parsed.sort
    };
    const detail = String(req.query.type || "").trim() === "detail";

    try {
        const report = await buildAbsenceReport(filters);
        return sendCsvResponse(res, {
            filename: reportFilename(detail ? "absence-detail" : "absence-summary", parsed.fromDate, parsed.toDate),
            rows: buildAbsenceRows(report, detail)
        });
    } catch (error) {
        console.error("Lỗi xuất CSV thống kê vắng mặt:", error);
        return res.status(500).json({ error: "Không thể xuất CSV thống kê vắng mặt." });
    }
};

const LEAVE_SORTS = new Set(["code", "days", "annual", "requests", "recent", "name"]);
const LEAVE_CATEGORY_FILTERS = new Set(["", "annual", "sick", "personal", "unpaid", "other"]);

const parseLeaveFilters = (req) => {
    const today = getToday();
    const defaultFromDate = `${today.slice(0, 7)}-01`;
    const fromDate = String(req.query.from_date || defaultFromDate).trim();
    const toDate = String(req.query.to_date || today).trim();
    const department = String(req.query.department || "").trim();
    const search = String(req.query.search || "").trim().replace(/\s+/g, " ").slice(0, 80);
    const requestedCategory = String(req.query.category || "").trim();
    const category = LEAVE_CATEGORY_FILTERS.has(requestedCategory) ? requestedCategory : "";
    const requestedSort = String(req.query.sort || "code").trim();
    const sort = LEAVE_SORTS.has(requestedSort) ? requestedSort : "code";
    const rangeValid = isValidDate(fromDate) && isValidDate(toDate) && fromDate <= toDate;

    return { fromDate, toDate, department, search, category, sort, rangeValid };
};

export const leaveReport = async (req, res) => {
    const parsed = parseLeaveFilters(req);
    const filters = {
        fromDate: parsed.fromDate,
        toDate: parsed.toDate,
        department: parsed.department,
        search: parsed.search,
        category: parsed.category,
        sort: parsed.sort
    };
    const departments = await getDepartments().catch(() => []);

    if (!parsed.rangeValid) {
        return res.status(400).render("admin/attendance-leave", {
            user: req.session.user,
            filters,
            departments,
            report: getEmptyLeaveReport(filters),
            success: null,
            error: "Khoảng ngày thống kê không hợp lệ."
        });
    }

    try {
        const report = await buildLeaveReport(filters);
        return res.render("admin/attendance-leave", {
            user: req.session.user,
            filters,
            departments,
            report,
            success: null,
            error: null
        });
    } catch (error) {
        console.error("Lỗi tải thống kê ngày nghỉ phép:", error);
        return res.status(500).render("admin/attendance-leave", {
            user: req.session.user,
            filters,
            departments,
            report: getEmptyLeaveReport(filters),
            success: null,
            error: "Không thể tải thống kê ngày nghỉ phép. Vui lòng thử lại."
        });
    }
};

export const exportLeaveCsv = async (req, res) => {
    const parsed = parseLeaveFilters(req);

    if (!parsed.rangeValid) {
        return res.status(400).send("Khoảng ngày thống kê không hợp lệ.");
    }

    const filters = {
        fromDate: parsed.fromDate,
        toDate: parsed.toDate,
        department: parsed.department,
        search: parsed.search,
        category: parsed.category,
        sort: parsed.sort
    };
    const detail = String(req.query.type || "").trim() === "detail";

    try {
        const report = await buildLeaveReport(filters);
        return sendCsvResponse(res, {
            filename: reportFilename(detail ? "leave-detail" : "leave-summary", parsed.fromDate, parsed.toDate),
            rows: buildLeaveRows(report, detail)
        });
    } catch (error) {
        console.error("Lỗi xuất CSV thống kê ngày nghỉ phép:", error);
        return res.status(500).json({ error: "Không thể xuất CSV thống kê ngày nghỉ phép." });
    }
};

const DAILY_SORT_FILTERS = new Set(DAILY_SORTS);

const parseDailyFilters = (req) => {
    const today = getToday();
    const defaultFromDate = `${today.slice(0, 7)}-01`;
    const fromDate = String(req.query.from_date || defaultFromDate).trim();
    const toDate = String(req.query.to_date || today).trim();
    const department = String(req.query.department || "").trim();
    const search = String(req.query.search || "").trim().replace(/\s+/g, " ").slice(0, 80);
    const requestedSort = String(req.query.sort || "date_desc").trim();
    const sort = DAILY_SORT_FILTERS.has(requestedSort) ? requestedSort : "date_desc";
    const requestedDate = String(req.query.date || "").trim();
    const date = isValidDateString(requestedDate) ? requestedDate : "";
    const rangeValid = isValidDate(fromDate) && isValidDate(toDate) && fromDate <= toDate;

    return { fromDate, toDate, department, search, sort, date, rangeValid };
};

export const dailyReport = async (req, res) => {
    const parsed = parseDailyFilters(req);
    const filters = {
        fromDate: parsed.fromDate,
        toDate: parsed.toDate,
        department: parsed.department,
        search: parsed.search,
        sort: parsed.sort,
        date: parsed.date
    };
    const departments = await getDepartments().catch(() => []);

    if (!parsed.rangeValid) {
        return res.status(400).render("admin/attendance-daily", {
            user: req.session.user,
            filters,
            departments,
            report: getEmptyDailyReport(filters),
            success: null,
            error: "Khoảng ngày báo cáo không hợp lệ."
        });
    }

    try {
        const report = await buildDailyReport(filters);
        return res.render("admin/attendance-daily", {
            user: req.session.user,
            filters: report.filters,
            departments,
            report,
            success: null,
            error: null
        });
    } catch (error) {
        console.error("Lỗi tải báo cáo chấm công theo ngày:", error);
        return res.status(500).render("admin/attendance-daily", {
            user: req.session.user,
            filters,
            departments,
            report: getEmptyDailyReport(filters),
            success: null,
            error: "Không thể tải báo cáo chấm công theo ngày. Vui lòng thử lại."
        });
    }
};

export const exportDailyCsv = async (req, res) => {
    const parsed = parseDailyFilters(req);

    if (!parsed.rangeValid) {
        return res.status(400).send("Khoảng ngày báo cáo không hợp lệ.");
    }

    const filters = {
        fromDate: parsed.fromDate,
        toDate: parsed.toDate,
        department: parsed.department,
        search: parsed.search,
        sort: parsed.sort,
        date: parsed.date
    };
    const detail = String(req.query.type || "").trim() === "detail";

    try {
        const report = await buildDailyReport(filters);
        return sendCsvResponse(res, {
            filename: reportFilename(detail ? "daily-detail" : "daily-summary", parsed.fromDate, parsed.toDate),
            rows: buildDailyRows(report, detail)
        });
    } catch (error) {
        console.error("Lỗi xuất CSV báo cáo chấm công theo ngày:", error);
        return res.status(500).json({ error: "Không thể xuất CSV báo cáo chấm công theo ngày." });
    }
};

const PERIOD_GROUP_FILTERS = new Set(PERIOD_GROUPS);
const PERIOD_SORT_FILTERS = new Set(PERIOD_SORTS);

const parsePeriodFilters = (req) => {
    const requestedGroup = String(req.query.group_by || "week").trim();
    const groupBy = PERIOD_GROUP_FILTERS.has(requestedGroup) ? requestedGroup : "week";
    const defaults = getPeriodDefaults(groupBy);
    const fromDate = String(req.query.from_date || defaults.fromDate).trim();
    const toDate = String(req.query.to_date || defaults.toDate).trim();
    const department = String(req.query.department || "").trim();
    const search = String(req.query.search || "").trim().replace(/\s+/g, " ").slice(0, 80);
    const requestedSort = String(req.query.sort || "period_desc").trim();
    const sort = PERIOD_SORT_FILTERS.has(requestedSort) ? requestedSort : "period_desc";
    const period = String(req.query.period || "").trim().slice(0, 32);
    const rangeValid = isValidDate(fromDate) && isValidDate(toDate) && fromDate <= toDate;

    return { fromDate, toDate, groupBy, department, search, sort, period, rangeValid };
};

export const periodReport = async (req, res) => {
    const parsed = parsePeriodFilters(req);
    const filters = {
        fromDate: parsed.fromDate,
        toDate: parsed.toDate,
        groupBy: parsed.groupBy,
        department: parsed.department,
        search: parsed.search,
        sort: parsed.sort,
        period: parsed.period
    };
    const departments = await getDepartments().catch(() => []);

    if (!parsed.rangeValid) {
        return res.status(400).render("admin/attendance-period", {
            user: req.session.user,
            filters,
            departments,
            report: getEmptyPeriodReport(filters),
            success: null,
            error: "Khoảng thời gian báo cáo không hợp lệ."
        });
    }

    try {
        const report = await buildPeriodReport(filters);
        return res.render("admin/attendance-period", {
            user: req.session.user,
            filters: report.filters,
            departments,
            report,
            success: null,
            error: null
        });
    } catch (error) {
        console.error("Lỗi tải báo cáo chấm công theo tuần/tháng:", error);
        return res.status(500).render("admin/attendance-period", {
            user: req.session.user,
            filters,
            departments,
            report: getEmptyPeriodReport(filters),
            success: null,
            error: "Không thể tải báo cáo chấm công theo tuần/tháng. Vui lòng thử lại."
        });
    }
};

export const exportPeriodCsv = async (req, res) => {
    const parsed = parsePeriodFilters(req);

    if (!parsed.rangeValid) {
        return res.status(400).send("Khoảng thời gian báo cáo không hợp lệ.");
    }

    const filters = {
        fromDate: parsed.fromDate,
        toDate: parsed.toDate,
        groupBy: parsed.groupBy,
        department: parsed.department,
        search: parsed.search,
        sort: parsed.sort,
        period: parsed.period
    };
    const detail = String(req.query.type || "").trim() === "detail";
    const type = `period-${parsed.groupBy}-${detail ? "detail" : "summary"}`;

    try {
        const report = await buildPeriodReport(filters);
        return sendCsvResponse(res, {
            filename: reportFilename(type, parsed.fromDate, parsed.toDate),
            rows: buildPeriodRows(report, detail)
        });
    } catch (error) {
        console.error("Lỗi xuất CSV báo cáo chấm công theo tuần/tháng:", error);
        return res.status(500).json({ error: "Không thể xuất CSV báo cáo chấm công theo tuần/tháng." });
    }
};

const parseExportFilters = (req) => {
    const today = getToday();
    const defaultFromDate = `${today.slice(0, 7)}-01`;
    const fromDate = String(req.query.from_date || defaultFromDate).trim();
    const toDate = String(req.query.to_date || today).trim();
    const department = String(req.query.department || "").trim();
    const search = String(req.query.search || "").trim().replace(/\s+/g, " ").slice(0, 80);
    const rangeValid = isValidDate(fromDate) && isValidDate(toDate) && fromDate <= toDate;

    return { fromDate, toDate, department, search, rangeValid };
};

// Loại báo cáo cũ đã gộp vào "Đi muộn / Về sớm" nhưng vẫn giữ tương thích cho link tải cũ.
const LEGACY_REPORT_TYPES = {
    "lateness-summary": "late-early-summary",
    "lateness-detail": "late-early-detail"
};

export const exportReportsPage = async (req, res) => {
    const parsed = parseExportFilters(req);
    const filters = {
        fromDate: parsed.fromDate,
        toDate: parsed.toDate,
        department: parsed.department,
        search: parsed.search
    };
    const departments = await getDepartments().catch(() => []);

    if (!parsed.rangeValid) {
        return res.status(400).render("admin/attendance-export", {
            user: req.session.user,
            filters,
            departments,
            reportGroups: REPORT_GROUPS,
            preview: null,
            success: null,
            error: "Khoảng ngày xuất báo cáo không hợp lệ."
        });
    }

    try {
        const preview = await AttendanceModel.getExportPreview(
            parsed.fromDate,
            parsed.toDate,
            { department: parsed.department, search: parsed.search }
        );
        return res.render("admin/attendance-export", {
            user: req.session.user,
            filters,
            departments,
            reportGroups: REPORT_GROUPS,
            preview,
            success: null,
            error: null
        });
    } catch (error) {
        console.error("Lỗi tải trang xuất báo cáo:", error);
        return res.status(500).render("admin/attendance-export", {
            user: req.session.user,
            filters,
            departments,
            reportGroups: REPORT_GROUPS,
            preview: null,
            success: null,
            error: "Không thể tải dữ liệu xuất báo cáo. Vui lòng thử lại."
        });
    }
};

export const downloadReportCsv = async (req, res) => {
    const parsed = parseExportFilters(req);
    const requestedType = String(req.query.type || "").trim();
    const type = LEGACY_REPORT_TYPES[requestedType] || requestedType;

    if (!parsed.rangeValid) {
        return res.status(400).send("Khoảng ngày xuất báo cáo không hợp lệ.");
    }
    if (!REPORT_TYPES.has(type)) {
        return res.status(400).send("Loại báo cáo không hợp lệ.");
    }

    const filters = {
        fromDate: parsed.fromDate,
        toDate: parsed.toDate,
        department: parsed.department,
        search: parsed.search
    };
    const filename = reportFilename(type, parsed.fromDate, parsed.toDate);

    try {
        if (type === "attendance-detail") {
            const [rows] = await AttendanceModel.exportAllHistory(
                parsed.fromDate,
                parsed.toDate,
                { department: parsed.department, search: parsed.search }
            );
            return sendCsvResponse(res, { filename, rows: buildAttendanceDetailRows(rows) });
        }

        if (type === "attendance-summary") {
            const rows = await AttendanceModel.getEmployeeReport(
                parsed.fromDate,
                parsed.toDate,
                { department: parsed.department, search: parsed.search }
            );
            return sendCsvResponse(res, { filename, rows: buildAttendanceSummaryRows(rows) });
        }

        if (type === "rate-department" || type === "rate-employee") {
            const report = await buildAttendanceRateReport({ ...filters, sort: "code" });
            return sendCsvResponse(res, {
                filename,
                rows: type === "rate-employee"
                    ? buildAttendanceRateEmployeeRows(report)
                    : buildAttendanceRateDepartmentRows(report)
            });
        }

        if (type === "diligence") {
            const report = await buildDiligenceReport({ ...filters, sort: "score" });
            return sendCsvResponse(res, { filename, rows: buildDiligenceRows(report) });
        }

        if (type === "late-early-summary" || type === "late-early-detail") {
            const report = await buildLateEarlyReport({ ...filters, sort: "code" });
            return sendCsvResponse(res, {
                filename,
                rows: buildLateEarlyRows(report, type === "late-early-detail")
            });
        }

        if (type === "headcount-department" || type === "headcount-employee") {
            const report = await buildHeadcountReport({ ...filters, sort: "code" });
            return sendCsvResponse(res, {
                filename,
                rows: type === "headcount-employee"
                    ? buildHeadcountEmployeeRows(report)
                    : buildHeadcountDepartmentRows(report)
            });
        }

        if (type === "leave-summary" || type === "leave-detail") {
            const report = await buildLeaveReport({ ...filters, category: "", sort: "code" });
            return sendCsvResponse(res, {
                filename,
                rows: buildLeaveRows(report, type === "leave-detail")
            });
        }

        if (type === "daily-summary" || type === "daily-detail") {
            const report = await buildDailyReport({ ...filters, sort: "date_desc" });
            return sendCsvResponse(res, {
                filename,
                rows: buildDailyRows(report, type === "daily-detail")
            });
        }

        if (type === "period-week-summary" || type === "period-week-detail"
            || type === "period-month-summary" || type === "period-month-detail") {
            const segments = type.split("-");
            const report = await buildPeriodReport({ ...filters, groupBy: segments[1], sort: "period_desc" });
            return sendCsvResponse(res, {
                filename,
                rows: buildPeriodRows(report, segments[2] === "detail")
            });
        }

        const report = await buildAbsenceReport({ ...filters, sort: "code" });
        return sendCsvResponse(res, {
            filename,
            rows: buildAbsenceRows(report, type === "absence-detail")
        });
    } catch (error) {
        console.error("Lỗi xuất báo cáo CSV:", error);
        return res.status(500).json({ error: "Không thể xuất báo cáo CSV. Vui lòng thử lại." });
    }
};

const HEADCOUNT_SORTS = new Set(["code", "name", "newest", "tenure", "department"]);

const shiftMonth = (dateString, offset) => {
    const [year, month] = dateString.split("-").map(Number);
    return new Date(Date.UTC(year, month - 1 + offset, 1)).toISOString().slice(0, 10);
};

const parseHeadcountFilters = (req) => {
    const today = getToday();
    const defaultFromDate = shiftMonth(today, -5);
    const fromDate = String(req.query.from_date || defaultFromDate).trim();
    const toDate = String(req.query.to_date || today).trim();
    const department = String(req.query.department || "").trim();
    const search = String(req.query.search || "").trim().replace(/\s+/g, " ").slice(0, 80);
    const requestedSort = String(req.query.sort || "code").trim();
    const sort = HEADCOUNT_SORTS.has(requestedSort) ? requestedSort : "code";
    const rangeValid = isValidDate(fromDate) && isValidDate(toDate) && fromDate <= toDate;

    return { fromDate, toDate, department, search, sort, rangeValid };
};

export const headcountReport = async (req, res) => {
    const parsed = parseHeadcountFilters(req);
    const filters = {
        fromDate: parsed.fromDate,
        toDate: parsed.toDate,
        department: parsed.department,
        search: parsed.search,
        sort: parsed.sort
    };
    const departments = await getDepartments().catch(() => []);

    if (!parsed.rangeValid) {
        return res.status(400).render("admin/attendance-headcount", {
            user: req.session.user,
            filters,
            departments,
            report: getEmptyHeadcountReport(filters),
            success: null,
            error: "Khoảng thời gian thống kê không hợp lệ."
        });
    }

    try {
        const report = await buildHeadcountReport(filters);
        return res.render("admin/attendance-headcount", {
            user: req.session.user,
            filters,
            departments,
            report,
            success: null,
            error: null
        });
    } catch (error) {
        console.error("Lỗi tải thống kê số lượng nhân viên:", error);
        return res.status(500).render("admin/attendance-headcount", {
            user: req.session.user,
            filters,
            departments,
            report: getEmptyHeadcountReport(filters),
            success: null,
            error: "Không thể tải thống kê số lượng nhân viên. Vui lòng thử lại."
        });
    }
};

export const exportHeadcountCsv = async (req, res) => {
    const parsed = parseHeadcountFilters(req);

    if (!parsed.rangeValid) {
        return res.status(400).send("Khoảng thời gian thống kê không hợp lệ.");
    }

    const filters = {
        fromDate: parsed.fromDate,
        toDate: parsed.toDate,
        department: parsed.department,
        search: parsed.search,
        sort: parsed.sort
    };
    const employeeDetail = String(req.query.type || "").trim() === "employee";
    const type = employeeDetail ? "headcount-employee" : "headcount-department";

    try {
        const report = await buildHeadcountReport(filters);
        return sendCsvResponse(res, {
            filename: reportFilename(type, parsed.fromDate, parsed.toDate),
            rows: employeeDetail
                ? buildHeadcountEmployeeRows(report)
                : buildHeadcountDepartmentRows(report)
        });
    } catch (error) {
        console.error("Lỗi xuất CSV thống kê số lượng nhân viên:", error);
        return res.status(500).json({ error: "Không thể xuất CSV thống kê số lượng nhân viên." });
    }
};

export const create = async (req, res) => {
    try {
        const { data, errors } = await validateRecord(req.body);
        if (errors.length > 0) {
            return redirectWith(res, { error: errors.join(" ") });
        }

        await AttendanceModel.create(data);
        return redirectWith(res, { success: "Đã thêm dữ liệu chấm công." });
    } catch (error) {
        console.error("Lỗi thêm dữ liệu chấm công:", error);
        const message = error.code === "ER_DUP_ENTRY"
            ? "Nhân viên đã có dữ liệu chấm công trong ngày này."
            : "Không thể lưu dữ liệu chấm công. Vui lòng thử lại.";
        return redirectWith(res, { error: message });
    }
};

export const update = async (req, res) => {
    try {
        const id = parseId(req.params.id);
        if (!id) {
            return redirectWith(res, { error: "Mã bản ghi chấm công không hợp lệ." });
        }

        const record = await AttendanceModel.findById(id);
        if (!record) {
            return redirectWith(res, { error: "Bản ghi chấm công không tồn tại." });
        }

        const { data, errors } = await validateRecord({
            ...req.body,
            employee_id: record.employee_id
        }, id);
        if (errors.length > 0) {
            return redirectWith(res, { error: errors.join(" ") });
        }

        await AttendanceModel.update(id, data);
        return redirectWith(res, { success: "Đã cập nhật dữ liệu chấm công." });
    } catch (error) {
        console.error("Lỗi cập nhật dữ liệu chấm công:", error);
        const message = error.code === "ER_DUP_ENTRY"
            ? "Nhân viên đã có dữ liệu chấm công trong ngày này."
            : "Không thể cập nhật dữ liệu chấm công. Vui lòng thử lại.";
        return redirectWith(res, { error: message });
    }
};
