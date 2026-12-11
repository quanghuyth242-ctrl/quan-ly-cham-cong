import * as AttendanceRequestModel from "../models/AttendanceRequestModel.js";
import * as LeaveMakeupModel from "../models/LeaveMakeupModel.js";
import * as LateMakeupModel from "../models/LateMakeupModel.js";
import * as EarlyMakeupModel from "../models/EarlyMakeupModel.js";
import * as ShiftNotificationModel from "../models/ShiftNotificationModel.js";
import {
    buildAttendanceSchedule,
    getShiftSchedulesForEmployeeRange
} from "../services/shiftScheduleService.js";
import { getRequestAuditEvents, getRequestAuditLogs, writeAttendanceAuditLog } from "../services/attendanceAuditService.js";
import { notifyRequestsChanged } from "../services/realtimeService.js";
import { notifyLeaveApproved, notifyEmployeeRespondedToAdminRequest, notifyEmployeeCancelledRequest, notifyLateMakeupApproved, notifyEarlyMakeupApproved, notifyRequestAwaitingConfirmation, formatDateVN } from "../services/shiftNotificationService.js";
import { REJECT_REASON_TEMPLATES, getRejectReasonTemplates } from "../constants/rejectReasons.js";
import { MAKEUP_LEAVE_CATEGORIES, AUTO_FULL_ATTENDANCE_LEAVE_CATEGORIES, NO_ATTENDANCE_LEAVE_CATEGORIES, LEAVE_CATEGORY_LABELS } from "../constants/leaveCategories.js";
import { getAnnualLeaveQuota } from "../services/annualLeaveQuotaService.js";

const isValidDate = (value) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value || "")) return false;
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
};

const isValidTime = (value) => /^([01]\d|2[0-3]):[0-5]\d$/.test(value || "");

const redirect = (res, values) => {
    const query = new URLSearchParams(values);
    return res.redirect(`/admin/requests?${query.toString()}`);
};

const FILTER_QUERY_KEYS = ["q", "status", "type", "category", "dateField", "dateFrom", "dateTo", "page", "perPage", "sort", "order", "sla"];
const VALID_TABS = ["leave", "explanation", "business_trip_approval", "overtime_approval", "late_explanation", "early_leave_explanation", "business_trip", "overtime", "list", "tracking"];

// Giữ lại tab và các filter khi redirect sau khi tạo/duyệt đơn.
const getReturnQuery = (req) => {
    const query = { tab: VALID_TABS.includes(req.query?.tab) ? req.query.tab : "list" };
    for (const key of FILTER_QUERY_KEYS) {
        const value = req.query?.[key];
        if (typeof value === "string" && value.trim() && value.length <= 50) {
            query[key] = value.trim();
        }
    }
    return query;
};

const buildLeaveWorkingDays = (request, schedules) => {
    const workingDays = [];
    const current = new Date(`${request.from_date}T00:00:00Z`);
    const last = new Date(`${request.to_date}T00:00:00Z`);

    const employee = {
        id: request.employee_id,
        employee_code: request.employee_code,
        weekly_rest_weekday: request.weekly_rest_weekday
    };

    while (current <= last) {
        const date = current.toISOString().slice(0, 10);
        const assignment = schedules.find((schedule) => date >= schedule.start_date && date <= schedule.end_date);
        if (assignment) {
            const dailySchedule = buildAttendanceSchedule(assignment, date, employee);
            if (dailySchedule.isWorkingDay && assignment.morning_start && assignment.afternoon_end) {
                workingDays.push({ date, shift: assignment });
            }
        }
        current.setUTCDate(current.getUTCDate() + 1);
    }
    return workingDays;
};

const toWorkdays = (request, schedules) => buildLeaveWorkingDays(request, schedules).map((day) => ({
    date: day.date,
    start: day.shift.morning_start,
    end: day.shift.afternoon_end,
    shiftId: day.shift.shift_id || day.shift.id || null
}));

// Đọc lịch làm bù admin đã xem và duyệt (JSON do màn hình đề xuất gửi lên).
// Trả về mảng rỗng nếu không có/không hợp lệ để backend tự bố trí lại.
const parseSubmittedMakeupPlan = (raw) => {
    if (raw === undefined || raw === null || raw === "") return [];
    try {
        const parsed = JSON.parse(String(raw));
        if (!Array.isArray(parsed)) return [];
        return parsed
            .map((entry) => ({
                leaveDate: String(entry?.leaveDate || "").trim(),
                makeupDate: String(entry?.makeupDate || "").trim(),
                shiftId: Number(entry?.shiftId)
            }))
            .filter((entry) => /^\d{4}-\d{2}-\d{2}$/.test(entry.makeupDate)
                && Number.isSafeInteger(entry.shiftId)
                && entry.shiftId > 0);
    } catch (error) {
        return [];
    }
};

const EXPLANATION_CATEGORY_LABELS = {
    late: "Đi muộn",
    early_leave: "Về sớm",
    missing_checkin: "Quên check-in",
    missing_checkout: "Quên check-out",
    wrong_record: "Sai dữ liệu chấm công",
    other: "Khác"
};

const parseRequestDate = (value) => {
    if (!value) return null;
    if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
    const date = new Date(String(value).replace(" ", "T"));
    return Number.isNaN(date.getTime()) ? null : date;
};

const formatMinutesText = (minutes) => {
    if (!Number.isFinite(minutes) || minutes <= 0) return "";
    if (minutes < 60) return `${minutes} phút`;
    const hours = Math.floor(minutes / 60);
    const restMinutes = minutes % 60;
    if (hours < 24) return `${hours} giờ${restMinutes ? ` ${restMinutes} phút` : ""}`;
    const days = Math.floor(hours / 24);
    const restHours = hours % 24;
    return `${days} ngày${restHours ? ` ${restHours} giờ` : ""}`;
};

const computeMinutesBetween = (startVal, endVal) => {
    const start = parseRequestDate(startVal);
    const end = parseRequestDate(endVal);
    if (!start || !end || end < start) return null;
    return Math.max(1, Math.round((end - start) / 60000));
};

const buildDurationLabel = (createdAt, finishedAt) => {
    const minutes = computeMinutesBetween(createdAt, finishedAt);
    return minutes ? `Xử lý trong ${formatMinutesText(minutes)}` : "";
};

const buildSlaInfo = (item, now = new Date()) => {
    const isFinished = ["approved", "rejected"].includes(item.status);
    const todayStr = now.toISOString().slice(0, 10);
    const createdAtRef = item.created_at || item.created_date;
    const finishedAtRef = item.employee_responded_at || item.employee_responded_date || item.reviewed_at || item.reviewed_date;

    if (isFinished) {
        const processingMinutes = computeMinutesBetween(createdAtRef, finishedAtRef);
        return {
            processingMinutes,
            waitingMinutes: null,
            waitingLabel: "",
            isOverdue: false,
            slaState: "done",
            slaBadge: ""
        };
    }

    const waitingMinutes = computeMinutesBetween(createdAtRef, now) || 1;
    const waitingLabel = `Đang chờ ${formatMinutesText(waitingMinutes)}`;
    const pastEffectiveDate = Boolean(item.from_date && item.from_date <= todayStr);
    const isOverdue = waitingMinutes >= 24 * 60 || pastEffectiveDate;
    const isWarning = !isOverdue && waitingMinutes >= 12 * 60;

    return {
        processingMinutes: null,
        waitingMinutes,
        waitingLabel,
        isOverdue,
        slaState: isOverdue ? "overdue" : isWarning ? "warning" : "normal",
        slaBadge: pastEffectiveDate
            ? "Đã tới/qua ngày áp dụng"
            : waitingMinutes >= 24 * 60
            ? "Chờ quá 24 giờ"
            : isWarning ? "Chờ trên 12 giờ" : "Trong hạn"
    };
};

// Lịch sử trạng thái được suy từ các cột có sẵn + liên kết attendance_day_statuses.
// - Công tác / tăng ca: nhân viên phản hồi trước khi đơn có hiệu lực.
// - Nghỉ / giải trình: admin duyệt và áp dụng trước, sau đó nhân viên xác nhận
//   hoặc từ chối kết quả (từ chối sẽ hoàn tác hiệu lực đã ghi nhận).
const buildStatusTimeline = (item, reviewerLabel) => {
    const responseBeforeReview = ["business_trip", "overtime"].includes(item.request_type);
    const responseAfterReview = ["leave", "explanation"].includes(item.request_type)
        && (item.status === "approved" || Boolean(item.employee_response));
    const hasEmployeeStep = responseBeforeReview
        ? (item.status === "awaiting_employee" || item.status === "cancelled" || Boolean(item.employee_response))
        : responseAfterReview;
    const acceptedByEmployee = item.employee_response === "accepted";
    const rejectedByEmployee = item.employee_response === "rejected";
    const cancelledByEmployee = item.status === "cancelled";
    const syncedDaysCount = Number(item.synced_days_count || 0);
    const buildEmployeeStep = () => ({
        key: "employee",
        label: cancelledByEmployee ? "Nhân viên đã huỷ đơn" : rejectedByEmployee ? "Nhân viên đã từ chối" : acceptedByEmployee ? "Nhân viên đã xác nhận" : "Chờ nhân viên xác nhận",
        time: item.employee_responded_date || null,
        actor: item.employee_name || null,
        note: item.employee_response_note || "",
        state: (rejectedByEmployee || cancelledByEmployee) ? "error" : acceptedByEmployee ? "done" : "current",
        tone: (rejectedByEmployee || cancelledByEmployee) ? "error" : acceptedByEmployee ? "success" : "warning"
    });
    const steps = [{
        key: "submitted",
        label: "Đơn được gửi",
        time: item.created_date || null,
        actor: item.created_by || item.employee_name || "Hệ thống",
        note: item.request_type === "explanation" && item.destination ? `Tiêu đề: ${item.destination}` : "",
        state: "done",
        tone: "primary"
    }];

    if (responseBeforeReview && hasEmployeeStep) {
        steps.push(buildEmployeeStep());
    }

    const hasAdminReview = Boolean(item.reviewed_at || item.reviewed_by || item.review_note);
    if (hasAdminReview) {
        const rejectedByAdmin = item.status === "rejected" && !rejectedByEmployee;
        steps.push({
            key: "review",
            label: rejectedByAdmin ? "Admin từ chối" : "Admin phê duyệt",
            time: item.reviewed_date || null,
            actor: reviewerLabel || "Admin",
            note: item.review_note || "",
            state: rejectedByAdmin ? "error" : "done",
            tone: rejectedByAdmin ? "error" : "success"
        });
    } else if (!hasEmployeeStep) {
        steps.push({
            key: "review",
            label: "Chờ admin phê duyệt",
            time: null,
            actor: "Quản trị viên / HR",
            note: "Đơn đang nằm trong hàng đợi xét duyệt.",
            state: "current",
            tone: "warning"
        });
    }

    // Bước đồng bộ bảng chấm công / lưu kết quả đối soát.
    if (rejectedByEmployee && ["leave", "explanation"].includes(item.request_type)) {
        steps.push({
            key: "sync",
            label: "Hoàn tác hiệu lực đơn",
            time: item.employee_responded_date || item.updated_date || null,
            actor: "Hệ thống chấm công",
            note: "Nhân viên từ chối kết quả nên lịch nghỉ, công và lịch làm bù đã ghi nhận được hoàn tác.",
            state: "error",
            tone: "error"
        });
    } else if (item.status === "approved") {
        const syncLabel = item.request_type === "explanation"
            ? "Lưu kết quả đối soát giải trình"
            : item.request_type === "resignation"
            ? "Cập nhật hồ sơ nghỉ việc"
            : "Đồng bộ bảng chấm công";
        const syncNote = item.request_type === "explanation"
            ? "Quyết định phê duyệt và ghi chú đã được lưu vào hồ sơ giải trình."
            : item.request_type === "resignation"
            ? "Đơn nghỉ việc đã hoàn tất tiếp nhận."
            : syncedDaysCount > 0
            ? `Đã ghi nhận trạng thái lên bảng chấm công cho ${syncedDaysCount} ngày làm việc.`
            : "Đã hoàn tất phê duyệt đơn.";
        steps.push({
            key: "sync",
            label: syncLabel,
            time: item.reviewed_date || item.updated_date || null,
            actor: "Hệ thống chấm công",
            note: syncNote,
            state: "done",
            tone: "success"
        });
    } else if (item.status === "rejected") {
        steps.push({
            key: "sync",
            label: "Đóng đơn (Không thay đổi công)",
            time: item.reviewed_date || item.updated_date || null,
            actor: "Hệ thống chấm công",
            note: "Đơn bị từ chối nên dữ liệu chấm công được giữ nguyên.",
            state: "error",
            tone: "error"
        });
    } else if (item.status === "cancelled") {
        steps.push({
            key: "sync",
            label: "Đơn đã huỷ (Không thay đổi công)",
            time: item.employee_responded_date || item.updated_date || null,
            actor: "Hệ thống chấm công",
            note: "Nhân viên huỷ đơn trước khi xác nhận nên dữ liệu chấm công được giữ nguyên.",
            state: "done",
            tone: "muted"
        });
    } else {
        steps.push({
            key: "sync",
            label: item.request_type === "explanation" ? "Lưu đối soát giải trình" : "Đồng bộ bảng chấm công",
            time: null,
            actor: "Hệ thống chấm công",
            note: "Tự động thực hiện sau khi hoàn tất phê duyệt.",
            state: "upcoming",
            tone: "muted"
        });
    }

    if (responseAfterReview && hasEmployeeStep) {
        steps.push(buildEmployeeStep());
    }

    return steps;
};

const buildStepperStages = (timeline) => timeline.map((step) => {
    const shortLabels = {
        submitted: "Gửi đơn",
        employee: step.state === "error" ? (String(step.label).includes("huỷ") ? "NV huỷ" : "NV từ chối") : step.state === "done" ? "NV xác nhận" : "Chờ NV",
        review: step.state === "error" ? "Từ chối" : step.state === "done" ? "Đã duyệt" : "Chờ duyệt",
        sync: step.state === "error" ? "Đóng đơn" : step.state === "done" ? "Đã đồng bộ" : "Đồng bộ công"
    };
    return {
        key: step.key,
        shortLabel: shortLabels[step.key] || step.label,
        label: step.label,
        state: step.state
    };
});

const mapRequestItem = (item) => {
    const explanationCategory = item.request_type === "explanation"
        ? EXPLANATION_CATEGORY_LABELS[item.category] || "Khác"
        : null;
    const reviewerLabel = item.reviewer_name || (item.reviewed_by ? `Người dùng #${item.reviewed_by}` : null);
    // Đơn nghỉ / giải trình: admin duyệt xong mới tới bước nhân viên xác nhận.
    const awaitingEmployeeResponse = item.status === "approved"
        && ["leave", "explanation"].includes(item.request_type)
        && !item.employee_response;
    const statusHint = item.status === "pending" ? "Chờ admin phê duyệt"
        : item.status === "awaiting_employee" ? "Chờ nhân viên xác nhận"
        : item.status === "cancelled" ? "Nhân viên đã huỷ trước khi xác nhận"
        : item.status === "approved" ? (item.employee_response === "accepted"
            ? "Nhân viên đã xác nhận · Đã cập nhật chấm công"
            : awaitingEmployeeResponse ? "Đã áp dụng · Chờ nhân viên xác nhận kết quả"
            : "Đã hoàn tất phê duyệt")
        : item.status === "rejected" ? (item.employee_response === "rejected"
            ? "Nhân viên đã từ chối · Đã hoàn tác hiệu lực đơn"
            : "Admin đã từ chối")
        : "";
    const statusLabel = item.status === "awaiting_employee" ? "Chờ nhân viên xác nhận"
        : item.status === "cancelled" ? "Nhân viên đã huỷ"
        : item.status === "approved" && item.employee_response === "accepted" ? "Nhân viên đã xác nhận"
        : item.status === "rejected" && item.employee_response === "rejected" ? "Nhân viên đã từ chối"
        : awaitingEmployeeResponse ? "Đã duyệt · Chờ xác nhận"
        : { pending: "Chờ duyệt", approved: "Đã duyệt", rejected: "Từ chối" }[item.status];
    const statusTone = awaitingEmployeeResponse ? "warning"
        : item.status === "approved" ? "success"
        : item.status === "cancelled" ? "error"
        : item.status === "rejected" ? "error" : "warning";
    const finishedAt = item.employee_responded_date || item.reviewed_date || null;
    const timeline = buildStatusTimeline(item, reviewerLabel);
    const sla = buildSlaInfo(item);
    const syncedDaysCount = Number(item.synced_days_count || 0);

    return {
        ...item,
        code: item.request_code,
        type: item.request_type,
        typeLabel: explanationCategory ? `Giải trình · ${explanationCategory}` : {
            business_trip: "Công tác",
            overtime: "Tăng ca",
            leave: {
                annual: "Nghỉ phép năm",
                sick: "Nghỉ ốm",
                unpaid: "Nghỉ không lương",
                personal: "Nghỉ việc riêng"
            }[item.category] || "Nghỉ phép",
            resignation: "Nghỉ việc",
            explanation: "Giải trình"
        }[item.request_type] || item.request_type,
        categoryLabel: explanationCategory || "",
        subject: item.request_type === "explanation" ? (item.destination || "") : "",
        employeeName: item.employee_name,
        employeeId: item.employee_code,
        fromDate: item.from_date,
        toDate: item.to_date,
        timeLabel: item.overtime_start_time && item.overtime_end_time
            ? `${item.overtime_start_time}–${item.overtime_end_time}`
            : "",
        statusLabel,
        statusHint,
        statusTone,
        durationLabel: buildDurationLabel(item.created_date, finishedAt),
        waitingLabel: sla.waitingLabel,
        waitingMinutes: sla.waitingMinutes,
        processingMinutes: sla.processingMinutes,
        isOverdue: sla.isOverdue,
        slaState: sla.slaState,
        slaBadge: sla.slaBadge,
        syncedDaysCount,
        stepperStages: buildStepperStages(timeline),
        timeline,
        createdAt: item.created_date,
        updatedAt: item.updated_date || null,
        reviewedAt: item.reviewed_date || null,
        reviewerName: reviewerLabel,
        reviewNote: item.review_note || null,
        employeeResponse: item.employee_response || null,
        employeeRespondedAt: item.employee_responded_date || null,
        employeeResponseNote: item.employee_response_note || null,
        awaitingEmployeeResponse,
        canRespondToReview: awaitingEmployeeResponse,
        leaveWorkdays: Array.isArray(item.leaveWorkdays) ? item.leaveWorkdays : [],
        makeupDays: Array.isArray(item.makeupDays) ? item.makeupDays : [],
        requiresMakeup: item.request_type === "leave"
            && MAKEUP_LEAVE_CATEGORIES.has(item.category)
            && Array.isArray(item.leaveWorkdays)
            && item.leaveWorkdays.length > 0,
        autoFullAttendance: item.request_type === "leave"
            && AUTO_FULL_ATTENDANCE_LEAVE_CATEGORIES.has(item.category),
        noAttendanceLeave: item.request_type === "leave"
            && NO_ATTENDANCE_LEAVE_CATEGORIES.has(item.category),
        canReview: item.status === "pending"
    };
};

// Mã đơn được sinh tăng dần theo thứ tự tạo, nên sắp xếp theo id cũng chính là
// sắp xếp theo mã đơn từ cũ nhất đến mới nhất (kể cả khi mã khác tiền tố).
const compareByRequestCodeAsc = (a, b) => {
    const idDiff = Number(a.id) - Number(b.id);
    if (Number.isFinite(idDiff) && idDiff !== 0) return idDiff;
    return String(a.code || "").localeCompare(String(b.code || ""), "vi", { numeric: true });
};

// Gắn danh sách ngày làm bù và (khi cần) các ngày làm việc thực tế của đơn nghỉ cần bù công.
const attachMakeupInfo = async (items, { includeWorkingDays = false } = {}) => {
    if (!Array.isArray(items) || items.length === 0) return items;

    const makeupMap = await LeaveMakeupModel.findByRequestIds(items.map((item) => item.id));
    for (const item of items) {
        item.makeupDays = makeupMap.get(Number(item.id)) || [];
    }

    if (includeWorkingDays) {
        const targets = items.filter((item) => item.type === "leave"
            && MAKEUP_LEAVE_CATEGORIES.has(item.category)
            && item.status === "pending");
        await Promise.all(targets.map(async (item) => {
            const assignments = await getShiftSchedulesForEmployeeRange(
                item.employee_id,
                item.from_date,
                item.to_date
            );
            item.leaveWorkdays = buildLeaveWorkingDays(item, assignments).map((day) => day.date);
            item.requiresMakeup = item.leaveWorkdays.length > 0;
        }));
    }

    return items;
};

// Gắn thông tin bù giờ đi muộn / về sớm cho các đơn giải trình đã duyệt để
// nhân viên biết phải ở lại hoặc đến sớm bao lâu.
const attachLateMakeupInfo = async (items) => {
    if (!Array.isArray(items) || items.length === 0) return items;
    const targets = items.filter((item) => item.type === "explanation"
        && ["late", "early_leave"].includes(item.category)
        && item.status === "approved");
    if (targets.length === 0) return items;
    await Promise.all(targets.map(async (item) => {
        if (item.category === "early_leave") {
            item.earlyMakeup = await EarlyMakeupModel.findByRequestId(item.id);
        } else {
            item.lateMakeup = await LateMakeupModel.findByRequestId(item.id);
        }
    }));
    return items;
};

// Đề xuất lịch làm bù cho đơn nghỉ đang chờ duyệt để admin xem trước khi quyết định.
const buildMakeupPreview = async (request) => {
    const empty = { requiresMakeup: false, leaveWorkdays: [], plan: [], warning: null };
    if (!request
        || request.request_type !== "leave"
        || request.status !== "pending"
        || !MAKEUP_LEAVE_CATEGORIES.has(request.category)) {
        return empty;
    }

    const assignments = await getShiftSchedulesForEmployeeRange(
        request.employee_id,
        request.from_date,
        request.to_date
    );
    const statusDays = toWorkdays(request, assignments);
    if (statusDays.length === 0) return empty;

    const result = await AttendanceRequestModel.previewMakeupPlan({ request, statusDays });
    return {
        requiresMakeup: true,
        leaveWorkdays: statusDays.map((day) => day.date),
        plan: result.plan || [],
        warning: result.error || null
    };
};

export const index = async (req, res) => {
    // Hai tab giải trình theo loại đã gộp vào tab "Duyệt giải trình" với bộ lọc loại.
    const requestedTab = ["late_explanation", "early_leave_explanation"].includes(req.query.tab)
        ? "explanation"
        : req.query.tab;
    const activeTab = VALID_TABS.includes(requestedTab) ? requestedTab : "list";
    try {
        const [requests, employees] = await Promise.all([
            AttendanceRequestModel.findAll(),
            AttendanceRequestModel.getEmployees()
        ]);
        const stats = {
            total: requests.length,
            pending: requests.filter((item) => ["pending", "awaiting_employee"].includes(item.status)).length,
            awaitingEmployee: requests.filter((item) => item.status === "awaiting_employee").length,
            approved: requests.filter((item) => item.status === "approved").length,
            rejected: requests.filter((item) => item.status === "rejected").length,
            cancelled: requests.filter((item) => item.status === "cancelled").length
        };
        const mappedRequests = requests.map(mapRequestItem);
        // Bổ sung ngày làm bù đã lưu và các ngày làm việc gợi ý cho đơn nghỉ đang chờ duyệt (có bù công).
        await attachMakeupInfo(mappedRequests, { includeWorkingDays: true });
        // Tab Đơn nghỉ và Giải trình hiển thị theo mã đơn cũ nhất → mới nhất.
        const explanationRequests = mappedRequests
            .filter((item) => item.type === "explanation")
            .sort(compareByRequestCodeAsc);
        const businessTripRequests = mappedRequests
            .filter((item) => item.type === "business_trip")
            .sort(compareByRequestCodeAsc);
        const overtimeApprovalRequests = mappedRequests
            .filter((item) => item.type === "overtime")
            .sort(compareByRequestCodeAsc);
        // Đơn nghỉ và nghỉ việc đều được nhân viên gửi từ form đăng ký nghỉ.
        const leaveRequests = mappedRequests
            .filter((item) => ["leave", "resignation"].includes(item.type))
            .sort(compareByRequestCodeAsc);
        // Tab Theo dõi trạng thái hiển thị toàn bộ đơn theo mã đơn cũ nhất → mới nhất.
        const trackingRequests = mappedRequests.slice().sort(compareByRequestCodeAsc);
        const finishedMinutes = mappedRequests
            .map((item) => item.processingMinutes)
            .filter((value) => Number.isFinite(value) && value > 0);
        const avgMinutes = finishedMinutes.length
            ? Math.round(finishedMinutes.reduce((sum, val) => sum + val, 0) / finishedMinutes.length)
            : 0;
        const trackingStats = {
            total: mappedRequests.length,
            pendingAdmin: mappedRequests.filter((item) => item.status === "pending").length,
            awaitingEmployee: mappedRequests.filter((item) => item.status === "awaiting_employee").length,
            pendingTotal: mappedRequests.filter((item) => ["pending", "awaiting_employee"].includes(item.status)).length,
            overdue: mappedRequests.filter((item) => item.isOverdue).length,
            approved: mappedRequests.filter((item) => item.status === "approved").length,
            rejected: mappedRequests.filter((item) => item.status === "rejected").length,
            cancelled: mappedRequests.filter((item) => item.status === "cancelled").length,
            syncedCount: mappedRequests.filter((item) => item.status === "approved" && (item.syncedDaysCount > 0 || item.type === "explanation")).length,
            avgProcessingLabel: avgMinutes ? formatMinutesText(avgMinutes) : "Chưa có dữ liệu",
            leaveAndExplanationCount: leaveRequests.length + explanationRequests.length,
            leavePending: leaveRequests.filter((item) => item.status === "pending").length,
            explanationPending: explanationRequests.filter((item) => item.status === "pending").length
        };

        return res.render("requests/index", {
            user: req.session.user,
            success: req.query.success || null,
            error: req.query.error || null,
            query: req.query,
            rejectReasonTemplates: REJECT_REASON_TEMPLATES,
            activeTab,
            requests: mappedRequests,
            trackingRequests,
            leaveRequests,
            leaveStats: {
                total: leaveRequests.length,
                pending: leaveRequests.filter((item) => item.status === "pending").length,
                awaitingResponse: leaveRequests.filter((item) => item.type === "leave" && item.awaitingEmployeeResponse).length,
                employeeConfirmed: leaveRequests.filter((item) => item.type === "leave" && item.status === "approved" && item.employeeResponse === "accepted").length,
                employeeRejected: leaveRequests.filter((item) => item.type === "leave" && item.status === "rejected" && item.employeeResponse === "rejected").length,
                approved: leaveRequests.filter((item) => item.status === "approved" && item.employeeResponse !== "accepted").length,
                rejected: leaveRequests.filter((item) => item.status === "rejected" && item.employeeResponse !== "rejected").length
            },
            explanationRequests,
            explanationStats: {
                total: explanationRequests.length,
                pending: explanationRequests.filter((item) => item.status === "pending").length,
                awaitingResponse: explanationRequests.filter((item) => item.awaitingEmployeeResponse).length,
                employeeConfirmed: explanationRequests.filter((item) => item.status === "approved" && item.employeeResponse === "accepted").length,
                employeeRejected: explanationRequests.filter((item) => item.status === "rejected" && item.employeeResponse === "rejected").length,
                approved: explanationRequests.filter((item) => item.status === "approved" && item.employeeResponse !== "accepted").length,
                rejected: explanationRequests.filter((item) => item.status === "rejected" && item.employeeResponse !== "rejected").length
            },
            businessTripRequests,
            businessTripStats: {
                total: businessTripRequests.length,
                pending: businessTripRequests.filter((item) => item.status === "pending").length,
                awaitingEmployee: businessTripRequests.filter((item) => item.status === "awaiting_employee").length,
                employeeConfirmed: businessTripRequests.filter((item) => item.status === "approved" && item.employeeResponse === "accepted").length,
                employeeRejected: businessTripRequests.filter((item) => item.status === "rejected" && item.employeeResponse === "rejected").length,
                approved: businessTripRequests.filter((item) => item.status === "approved" && item.employeeResponse !== "accepted").length,
                rejected: businessTripRequests.filter((item) => item.status === "rejected" && item.employeeResponse !== "rejected").length
            },
            overtimeApprovalRequests,
            overtimeApprovalStats: {
                total: overtimeApprovalRequests.length,
                pending: overtimeApprovalRequests.filter((item) => item.status === "pending").length,
                awaitingEmployee: overtimeApprovalRequests.filter((item) => item.status === "awaiting_employee").length,
                employeeConfirmed: overtimeApprovalRequests.filter((item) => item.status === "approved" && item.employeeResponse === "accepted").length,
                employeeRejected: overtimeApprovalRequests.filter((item) => item.status === "rejected" && item.employeeResponse === "rejected").length,
                approved: overtimeApprovalRequests.filter((item) => item.status === "approved" && item.employeeResponse !== "accepted").length,
                rejected: overtimeApprovalRequests.filter((item) => item.status === "rejected" && item.employeeResponse !== "rejected").length
            },
            trackingStats,
            employees,
            stats
        });
    } catch (error) {
        console.error("Lỗi tải danh sách đơn nhân sự:", error);
        return res.status(500).render("requests/index", {
            user: req.session.user,
            success: null,
            error: "Không thể tải dữ liệu đơn. Vui lòng thử lại.",
            query: req.query,
            rejectReasonTemplates: REJECT_REASON_TEMPLATES,
            activeTab,
            requests: [],
            trackingRequests: [],
            leaveRequests: [],
            leaveStats: { total: 0, pending: 0, awaitingResponse: 0, employeeConfirmed: 0, employeeRejected: 0, approved: 0, rejected: 0 },
            explanationRequests: [],
            explanationStats: { total: 0, pending: 0, awaitingResponse: 0, employeeConfirmed: 0, employeeRejected: 0, approved: 0, rejected: 0 },
            businessTripRequests: [],
            businessTripStats: { total: 0, pending: 0, awaitingEmployee: 0, employeeConfirmed: 0, employeeRejected: 0, approved: 0, rejected: 0 },
            overtimeApprovalRequests: [],
            overtimeApprovalStats: { total: 0, pending: 0, awaitingEmployee: 0, employeeConfirmed: 0, employeeRejected: 0, approved: 0, rejected: 0 },
            trackingStats: {
                total: 0, pendingAdmin: 0, awaitingEmployee: 0, pendingTotal: 0,
                overdue: 0, approved: 0, rejected: 0, syncedCount: 0, cancelled: 0,
                avgProcessingLabel: "Chưa có dữ liệu", leaveAndExplanationCount: 0,
                leavePending: 0, explanationPending: 0
            },
            employees: [],
            stats: { total: 0, pending: 0, awaitingEmployee: 0, approved: 0, rejected: 0, cancelled: 0 }
        });
    }
};

// Trang xem chi tiết một đơn: thông tin theo loại, timeline, ngày công ảnh hưởng và audit.
// Trả về chữ ký dữ liệu để trang tự phát hiện thay đổi và đồng bộ.
// Nhân viên chỉ thấy phạm vi đơn của mình; admin thấy toàn hệ thống.
export const requestsSyncState = async (req, res) => {
    res.set("Cache-Control", "no-store");
    try {
        const isEmployee = req.session.user?.role === "employee";
        let employeeId = null;
        if (isEmployee) {
            const employee = await AttendanceRequestModel.findEmployeeForUser(req.session.user);
            if (!employee) {
                return res.status(409).json({
                    success: false,
                    code: "NO_EMPLOYEE",
                    message: "Tài khoản chưa được liên kết với hồ sơ nhân viên."
                });
            }
            employeeId = employee.id;
        }
        const state = await AttendanceRequestModel.getRequestsSyncState({ employeeId });
        return res.json({ success: true, ...state, serverTime: new Date().toISOString() });
    } catch (error) {
        console.error("Lỗi kiểm tra trạng thái đồng bộ đơn:", error);
        return res.status(500).json({
            success: false,
            message: "Không thể kiểm tra trạng thái đồng bộ đơn."
        });
    }
};

export const detail = async (req, res) => {
    const id = Number(req.params.id);
    const returnQuery = getReturnQuery(req);
    const fail = (message) => redirect(res, { ...returnQuery, error: message });
    if (!Number.isSafeInteger(id) || id <= 0) return fail("Yêu cầu xem chi tiết không hợp lệ.");

    try {
        const raw = await AttendanceRequestModel.findDetailById(id);
        if (!raw) return fail("Không tìm thấy đơn cần xem.");

        const request = mapRequestItem(raw);
        await attachMakeupInfo([request], { includeWorkingDays: true });
        const makeupPreview = request.canReview ? await buildMakeupPreview(raw) : null;
        const lateMakeup = request.type === "explanation" && request.category === "late"
            ? await LateMakeupModel.findByRequestId(id)
            : null;
        const lateMakeupSuggestion = request.canReview && request.type === "explanation" && request.category === "late"
            ? await AttendanceRequestModel.previewLateMakeup(id)
            : null;
        const earlyMakeup = request.type === "explanation" && request.category === "early_leave"
            ? await EarlyMakeupModel.findByRequestId(id)
            : null;
        const earlyMakeupSuggestion = request.canReview && request.type === "explanation" && request.category === "early_leave"
            ? await AttendanceRequestModel.previewEarlyMakeup(id)
            : null;
        const needsDayStatuses = ["business_trip", "leave", "overtime"].includes(request.type);
        const [auditLogs, dayStatuses] = await Promise.all([
            getRequestAuditLogs({ requestId: id, requestCode: request.code }),
            needsDayStatuses
                ? AttendanceRequestModel.getRequestDayStatuses({
                    employeeId: raw.employee_id, fromDate: raw.from_date, toDate: raw.to_date,
                    requestId: id, requestCode: request.code
                })
                : Promise.resolve([])
        ]);

        return res.render("requests/detail", {
            user: req.session.user,
            success: req.query.success || null,
            error: req.query.error || null,
            request,
            auditLogs,
            dayStatuses,
            makeupPreview,
            lateMakeup,
            lateMakeupSuggestion,
            earlyMakeup,
            earlyMakeupSuggestion,
            rejectReasonTemplates: getRejectReasonTemplates(raw),
            returnQuery
        });
    } catch (error) {
        console.error("Lỗi xem chi tiết đơn nhân sự:", error);
        return fail("Không thể xem chi tiết đơn. Vui lòng thử lại.");
    }
};

// API trả đề xuất lịch làm bù để màn hình duyệt hiển thị trước khi admin xác nhận.
export const makeupPreview = async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) {
        return res.status(400).json({ success: false, message: "Yêu cầu không hợp lệ." });
    }
    try {
        const request = await AttendanceRequestModel.findById(id);
        if (!request) {
            return res.status(404).json({ success: false, message: "Không tìm thấy đơn cần duyệt." });
        }
        const preview = await buildMakeupPreview(request);
        return res.json({ success: true, ...preview });
    } catch (error) {
        console.error("Lỗi tạo đề xuất lịch làm bù:", error);
        return res.status(500).json({ success: false, message: "Không thể tạo đề xuất lịch làm bù." });
    }
};

// API trả đề xuất bù giờ đi muộn (số phút + giờ kết thúc mới) cho màn hình duyệt.
export const lateMakeupPreview = async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) {
        return res.status(400).json({ success: false, message: "Yêu cầu không hợp lệ." });
    }
    try {
        const preview = await AttendanceRequestModel.previewLateMakeup(id);
        if (!preview.found) {
            return res.status(404).json({ success: false, message: "Không tìm thấy đơn cần duyệt." });
        }
        return res.json({ success: true, ...preview });
    } catch (error) {
        console.error("Lỗi tạo đề xuất bù giờ đi muộn:", error);
        return res.status(500).json({ success: false, message: "Không thể tạo đề xuất bù giờ đi muộn." });
    }
};

// API trả đề xuất bù giờ về sớm (số phút + giờ bù cuối ca/đầu ngày kế tiếp).
export const earlyMakeupPreview = async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) {
        return res.status(400).json({ success: false, message: "Yêu cầu không hợp lệ." });
    }
    try {
        const preview = await AttendanceRequestModel.previewEarlyMakeup(id);
        if (!preview.found) {
            return res.status(404).json({ success: false, message: "Không tìm thấy đơn cần duyệt." });
        }
        return res.json({ success: true, ...preview });
    } catch (error) {
        console.error("Lỗi tạo đề xuất bù giờ về sớm:", error);
        return res.status(500).json({ success: false, message: "Không thể tạo đề xuất bù giờ về sớm." });
    }
};

export const employeeLeaveForm = async (req, res) => {
    if (req.session.user?.role !== "employee") return res.status(403).send("Chỉ nhân viên mới có thể gửi đơn nghỉ.");
    try {
        const employee = await AttendanceRequestModel.findEmployeeForUser(req.session.user);
        if (!employee) {
            return res.status(403).render("requests/employeeLeave", {
                user: req.session.user, employee: null, requests: [], annualQuota: null, error: "Tài khoản chưa được liên kết với hồ sơ nhân viên. Vui lòng liên hệ quản trị viên.", success: null
            });
        }
        const requests = await AttendanceRequestModel.findEmployeeLeaveRequests(employee.id);
        const mappedRequests = requests.map(mapRequestItem);
        await attachMakeupInfo(mappedRequests);
        const annualQuota = await getAnnualLeaveQuota(employee.id, new Date().getFullYear());
        return res.render("requests/employeeLeave", {
            user: req.session.user,
            employee,
            requests: mappedRequests,
            annualQuota,
            error: req.query.error || null,
            success: req.query.success || null
        });
    } catch (error) {
        console.error("Lỗi tải đơn nghỉ của nhân viên:", error);
        return res.status(500).send("Không thể tải trang đơn nghỉ.");
    }
};

export const createEmployeeLeave = async (req, res) => {
    if (req.session.user?.role !== "employee") return res.status(403).send("Chỉ nhân viên mới có thể gửi đơn nghỉ.");
    const category = String(req.body.category || "").trim();
    const type = category === "resignation" ? "resignation" : "leave";
    const fromDate = String(req.body.from_date || "").trim();
    const toDate = String(req.body.to_date || "").trim();
    const reason = String(req.body.reason || "").trim();
    const fail = (message) => res.redirect(`/requests/leave?error=${encodeURIComponent(message)}`);
    if (!["annual", "sick", "unpaid", "personal", "resignation"].includes(category)) return fail("Vui lòng chọn loại đơn nghỉ.");
    if (!isValidDate(fromDate) || !isValidDate(toDate) || toDate < fromDate) return fail("Khoảng ngày nghỉ không hợp lệ.");
    const spanDays = (Date.parse(`${toDate}T00:00:00Z`) - Date.parse(`${fromDate}T00:00:00Z`)) / 86400000 + 1;
    if (spanDays > 366) return fail("Mỗi đơn không vượt quá 366 ngày.");
    if (reason.length < 10 || reason.length > 5000) return fail("Lý do cần từ 10 đến 5.000 ký tự.");
    try {
        const employee = await AttendanceRequestModel.findEmployeeForUser(req.session.user);
        if (!employee) return fail("Tài khoản chưa được liên kết với hồ sơ nhân viên.");
        if (category === "annual") {
            const assignments = await getShiftSchedulesForEmployeeRange(employee.id, fromDate, toDate);
            const workingDays = toWorkdays({
                from_date: fromDate,
                to_date: toDate,
                employee_id: employee.id,
                employee_code: employee.employee_code,
                weekly_rest_weekday: employee.weekly_rest_weekday
            }, assignments).map((day) => day.date);
            const requestedByYear = new Map();
            for (const workDate of workingDays) {
                const year = Number(String(workDate).slice(0, 4));
                if (!Number.isInteger(year)) continue;
                requestedByYear.set(year, (requestedByYear.get(year) || 0) + 1);
            }
            for (const [year, requestedDays] of requestedByYear) {
                const quota = await getAnnualLeaveQuota(employee.id, year);
                if (requestedDays > quota.remainingDays) {
                    return fail(`Đơn nghỉ phép năm ${year} cần ${requestedDays} ngày làm việc nhưng chỉ còn ${quota.remainingDays} ngày (hạn mức ${quota.entitledDays}, đã dùng ${quota.usedDays}). Vui lòng chọn lại khoảng ngày hoặc liên hệ quản trị viên.`);
                }
            }
        }
        const result = await AttendanceRequestModel.createEmployeeLeave({
            employeeId: employee.id, type, category, fromDate, toDate, reason,
            createdBy: req.session.user.username
        });
        if (!result.success && result.reason === "overlap") return fail("Khoảng ngày bị trùng với đơn hoặc trạng thái chấm công đã ghi nhận.");
        notifyRequestsChanged();
        return res.redirect(`/requests/leave?success=${encodeURIComponent(`Đã gửi đơn ${result.requestCode}, đang chờ admin duyệt.`)}`);
    } catch (error) {
        console.error("Lỗi gửi đơn nghỉ của nhân viên:", error);
        return fail("Không thể gửi đơn nghỉ. Vui lòng thử lại.");
    }
};

export const createBusinessTrip = async (req, res) => {
    const employeeId = Number(req.body.employee_id);
    const fromDate = String(req.body.from_date || "").trim();
    const toDate = String(req.body.to_date || "").trim();
    const destination = String(req.body.destination || "").trim();
    const reason = String(req.body.reason || "").trim();

    if (!Number.isSafeInteger(employeeId) || employeeId <= 0) {
        return redirect(res, { tab: "business_trip", error: "Vui lòng chọn nhân viên đi công tác." });
    }
    if (!isValidDate(fromDate) || !isValidDate(toDate) || toDate < fromDate) {
        return redirect(res, { tab: "business_trip", error: "Khoảng ngày công tác không hợp lệ." });
    }
    const spanDays = (Date.parse(`${toDate}T00:00:00Z`) - Date.parse(`${fromDate}T00:00:00Z`)) / 86400000 + 1;
    if (spanDays > 366) return redirect(res, { tab: "business_trip", error: "Mỗi đơn công tác không vượt quá 366 ngày." });
    if (!destination || destination.length > 255) {
        return redirect(res, { tab: "business_trip", error: "Vui lòng nhập địa điểm công tác (không quá 255 ký tự)." });
    }
    if (reason.length < 10 || reason.length > 5000) {
        return redirect(res, { tab: "business_trip", error: "Lý do công tác cần từ 10 đến 5.000 ký tự." });
    }

    try {
        const employees = await AttendanceRequestModel.getEmployees();
        const employee = employees.find((item) => Number(item.id) === employeeId);
        if (!employee) {
            return redirect(res, { tab: "business_trip", error: "Không tìm thấy nhân viên đang hoạt động." });
        }
        const assignments = await getShiftSchedulesForEmployeeRange(employeeId, fromDate, toDate);
        const schedules = toWorkdays({
            from_date: fromDate,
            to_date: toDate,
            employee_id: employeeId,
            employee_code: employee.employee_code
        }, assignments);
        if (schedules.length === 0) {
            return redirect(res, { tab: "business_trip", error: "Nhân viên chưa có ngày làm việc được phân ca trong khoảng công tác." });
        }
        const request = await AttendanceRequestModel.createBusinessTrip({
            employeeId,
            fromDate,
            toDate,
            destination,
            reason,
            schedules,
            requireEmployeeConsent: true,
            createdBy: req.session.user?.username,
            reviewerId: req.session.user?.id
        });
        if (!request.success && request.reason === "overlap") {
            return redirect(res, { tab: "business_trip", error: "Khoảng công tác bị trùng với đơn hoặc trạng thái ngày công đã ghi nhận." });
        }
        notifyRequestsChanged();
        return redirect(res, { tab: "list", success: `Đã gửi điều động công tác ${request.requestCode}; đang chờ nhân viên xác nhận. Chấm công sẽ cập nhật sau khi nhân viên đồng ý.` });
    } catch (error) {
        console.error("Lỗi tạo đơn công tác:", error);
        return redirect(res, { tab: "business_trip", error: "Không thể tạo đơn công tác. Vui lòng thử lại." });
    }
};

export const createOvertime = async (req, res) => {
    const employeeId = Number(req.body.employee_id);
    const fromDate = String(req.body.from_date || "").trim();
    const toDate = String(req.body.to_date || "").trim();
    const startTime = String(req.body.start_time || "").trim();
    const endTime = String(req.body.end_time || "").trim();
    const reason = String(req.body.reason || "").trim();

    if (!Number.isSafeInteger(employeeId) || employeeId <= 0) {
        return redirect(res, { tab: "overtime", error: "Vui lòng chọn nhân viên tăng ca." });
    }
    if (!isValidDate(fromDate) || !isValidDate(toDate) || toDate < fromDate) {
        return redirect(res, { tab: "overtime", error: "Khoảng ngày tăng ca không hợp lệ." });
    }
    if (!isValidTime(startTime) || !isValidTime(endTime) || endTime <= startTime) {
        return redirect(res, { tab: "overtime", error: "Khung giờ tăng ca không hợp lệ; giờ kết thúc phải sau giờ bắt đầu trong cùng ngày." });
    }
    const spanDays = (Date.parse(`${toDate}T00:00:00Z`) - Date.parse(`${fromDate}T00:00:00Z`)) / 86400000 + 1;
    if (spanDays > 366) return redirect(res, { tab: "overtime", error: "Mỗi đơn tăng ca không vượt quá 366 ngày." });
    if (reason.length < 10 || reason.length > 5000) {
        return redirect(res, { tab: "overtime", error: "Nội dung tăng ca cần từ 10 đến 5.000 ký tự." });
    }

    try {
        const employees = await AttendanceRequestModel.getEmployees();
        if (!employees.some((employee) => Number(employee.id) === employeeId)) {
            return redirect(res, { tab: "overtime", error: "Không tìm thấy nhân viên đang hoạt động." });
        }
        const result = await AttendanceRequestModel.createOvertime({
            employeeId,
            fromDate,
            toDate,
            startTime,
            endTime,
            reason,
            createdBy: req.session.user?.username,
            reviewerId: req.session.user?.id,
            requireEmployeeConsent: true
        });
        if (!result.success && result.reason === "overlap") {
            return redirect(res, { tab: "overtime", error: "Không thể gửi đơn tăng ca trùng với đơn tăng ca khác, ngày nghỉ hoặc công tác đã ghi nhận." });
        }
        notifyRequestsChanged();
        return redirect(res, {
            tab: "list",
            success: `Đã gửi đơn tăng ca ${result.requestCode} (${startTime}–${endTime}); đang chờ nhân viên xác nhận. Trạng thái sẽ cập nhật sau khi nhân viên đồng ý.`
        });
    } catch (error) {
        console.error("Lỗi gửi đơn tăng ca:", error);
        return redirect(res, { tab: "overtime", error: "Không thể gửi đơn tăng ca. Vui lòng thử lại." });
    }
};

export const employeeOvertimeForm = async (req, res) => {
    if (req.session.user?.role !== "employee") return res.status(403).send("Chỉ nhân viên mới có thể gửi đơn tại đây.");
    try {
        const employee = await AttendanceRequestModel.findEmployeeForUser(req.session.user);
        if (!employee) {
            return res.status(403).render("requests/employeeOvertime", {
                user: req.session.user, employee: null, requests: [], error: "Tài khoản chưa được liên kết với hồ sơ nhân viên. Vui lòng liên hệ quản trị viên.", success: null
            });
        }
        const requests = await AttendanceRequestModel.findByEmployee(employee.id);
        return res.render("requests/employeeOvertime", { user: req.session.user, employee, requests: requests.map(mapRequestItem), error: req.query.error || null, success: req.query.success || null });
    } catch (error) {
        console.error("Lỗi tải đơn tăng ca cá nhân:", error);
        return res.status(500).send("Không thể tải trang đơn tăng ca.");
    }
};

export const employeeBusinessTripForm = async (req, res) => {
    if (req.session.user?.role !== "employee") return res.status(403).send("Chỉ nhân viên mới có thể gửi đơn tại đây.");
    try {
        const employee = await AttendanceRequestModel.findEmployeeForUser(req.session.user);
        if (!employee) {
            return res.status(403).render("requests/employeeBusinessTrip", {
                user: req.session.user, employee: null, requests: [], error: "Tài khoản chưa được liên kết với hồ sơ nhân viên. Vui lòng liên hệ quản trị viên.", success: null
            });
        }
        const requests = await AttendanceRequestModel.findByEmployee(employee.id, "business_trip");
        return res.render("requests/employeeBusinessTrip", { user: req.session.user, employee, requests: requests.map(mapRequestItem), error: req.query.error || null, success: req.query.success || null });
    } catch (error) {
        console.error("Lỗi tải đơn công tác cá nhân:", error);
        return res.status(500).send("Không thể tải trang đơn công tác.");
    }
};

export const createEmployeeBusinessTrip = async (req, res) => {
    if (req.session.user?.role !== "employee") return res.status(403).send("Chỉ nhân viên mới có thể gửi đơn tại đây.");
    const fromDate = String(req.body.from_date || "").trim();
    const toDate = String(req.body.to_date || "").trim();
    const destination = String(req.body.destination || "").trim();
    const reason = String(req.body.reason || "").trim();
    const fail = (message) => res.redirect(`/requests/business-trip?error=${encodeURIComponent(message)}`);
    if (!isValidDate(fromDate) || !isValidDate(toDate) || toDate < fromDate) return fail("Khoảng ngày công tác không hợp lệ.");
    const spanDays = (Date.parse(`${toDate}T00:00:00Z`) - Date.parse(`${fromDate}T00:00:00Z`)) / 86400000 + 1;
    if (spanDays > 366) return fail("Mỗi đơn công tác không vượt quá 366 ngày.");
    if (!destination || destination.length > 255) return fail("Vui lòng nhập địa điểm công tác, tối đa 255 ký tự.");
    if (reason.length < 10 || reason.length > 5000) return fail("Lý do cần từ 10 đến 5.000 ký tự.");
    try {
        const employee = await AttendanceRequestModel.findEmployeeForUser(req.session.user);
        if (!employee) return fail("Tài khoản chưa được liên kết với hồ sơ nhân viên.");
        const result = await AttendanceRequestModel.createBusinessTrip({
            employeeId: employee.id, fromDate, toDate, destination, reason,
            createdBy: req.session.user.username, approveImmediately: false
        });
        if (!result.success && result.reason === "overlap") return fail("Khoảng ngày bị trùng với đơn hoặc trạng thái ngày công đã ghi nhận.");
        notifyRequestsChanged();
        return res.redirect(`/requests/business-trip?success=${encodeURIComponent(`Đã gửi đơn ${result.requestCode}, đang chờ admin duyệt.`)}`);
    } catch (error) {
        console.error("Lỗi gửi đơn công tác của nhân viên:", error);
        return fail("Không thể gửi đơn công tác. Vui lòng thử lại.");
    }
};

export const createEmployeeOvertime = async (req, res) => {
    if (req.session.user?.role !== "employee") return res.status(403).send("Chỉ nhân viên mới có thể gửi đơn tại đây.");
    const fromDate = String(req.body.from_date || "").trim();
    const toDate = String(req.body.to_date || "").trim();
    const startTime = String(req.body.start_time || "").trim();
    const endTime = String(req.body.end_time || "").trim();
    const reason = String(req.body.reason || "").trim();
    const fail = (message) => res.redirect(`/requests/overtime?error=${encodeURIComponent(message)}`);
    if (!isValidDate(fromDate) || !isValidDate(toDate) || toDate < fromDate) return fail("Khoảng ngày tăng ca không hợp lệ.");
    if (!isValidTime(startTime) || !isValidTime(endTime) || endTime <= startTime) return fail("Khung giờ tăng ca không hợp lệ; giờ kết thúc phải sau giờ bắt đầu.");
    const spanDays = (Date.parse(`${toDate}T00:00:00Z`) - Date.parse(`${fromDate}T00:00:00Z`)) / 86400000 + 1;
    if (spanDays > 366) return fail("Mỗi đơn tăng ca không vượt quá 366 ngày.");
    if (reason.length < 10 || reason.length > 5000) return fail("Lý do cần từ 10 đến 5.000 ký tự.");
    try {
        const employee = await AttendanceRequestModel.findEmployeeForUser(req.session.user);
        if (!employee) return fail("Tài khoản chưa được liên kết với hồ sơ nhân viên.");
        const result = await AttendanceRequestModel.createOvertime({ employeeId: employee.id, fromDate, toDate, startTime, endTime, reason, createdBy: req.session.user.username });
        if (!result.success && result.reason === "overlap") return fail("Khoảng ngày bị trùng với đơn hoặc trạng thái chấm công đã ghi nhận.");
        notifyRequestsChanged();
        return res.redirect(`/requests/overtime?success=${encodeURIComponent(`Đã gửi đơn ${result.requestCode}, đang chờ admin duyệt.`)}`);
    } catch (error) {
        console.error("Lỗi gửi đơn tăng ca của nhân viên:", error);
        return fail("Không thể gửi đơn tăng ca. Vui lòng thử lại.");
    }
};

const EMPLOYEE_RESPONSE_PATHS = {
    overtime: "/requests/overtime",
    business_trip: "/requests/business-trip",
    leave: "/requests/leave",
    explanation: "/requests/explanation"
};
const ALLOWED_RESPONSE_PATHS = new Set([
    ...Object.values(EMPLOYEE_RESPONSE_PATHS),
    "/requests/tracking"
]);

export const respondToAdminRequest = async (req, res) => {
    if (req.session.user?.role !== "employee") return res.status(403).send("Chỉ nhân viên mới có thể phản hồi đơn.");
    const id = Number(req.params.id);
    const accepted = req.body.decision === "accept";
    const responseNote = String(req.body.response_note || "").trim();
    const requestedReturn = String(req.body.return_to || "").trim();
    if (!Number.isSafeInteger(id) || id <= 0 || !["accept", "reject"].includes(req.body.decision)) {
        return res.status(400).send("Yêu cầu phản hồi đơn không hợp lệ.");
    }
    let responsePath = ALLOWED_RESPONSE_PATHS.has(requestedReturn) ? requestedReturn : "/requests/tracking";
    try {
        const employee = await AttendanceRequestModel.findEmployeeForUser(req.session.user);
        if (!employee) return res.status(403).send("Tài khoản chưa được liên kết với hồ sơ nhân viên.");
        const request = await AttendanceRequestModel.findById(id);
        if (!request || Number(request.employee_id) !== Number(employee.id)) {
            return res.status(404).send("Không tìm thấy đơn được gửi cho tài khoản này.");
        }
        if (!Object.keys(EMPLOYEE_RESPONSE_PATHS).includes(request.request_type)) {
            return res.status(400).send("Loại đơn này không yêu cầu xác nhận của nhân viên.");
        }
        responsePath = ALLOWED_RESPONSE_PATHS.has(requestedReturn)
            ? requestedReturn
            : EMPLOYEE_RESPONSE_PATHS[request.request_type];
        if (!accepted && (responseNote.length < 10 || responseNote.length > 500)) {
            return res.redirect(`${responsePath}?error=${encodeURIComponent("Lý do từ chối cần từ 10 đến 500 ký tự.")}`);
        }

        // Đơn nghỉ / giải trình đã được admin duyệt và áp dụng ngay; phản hồi chỉ
        // xác nhận hoặc (khi từ chối) hoàn tác hiệu lực đã ghi nhận.
        const isReviewedFlow = ["leave", "explanation"].includes(request.request_type);
        let result;
        if (isReviewedFlow) {
            let schedules = [];
            if (!accepted && request.request_type === "leave") {
                const assignments = await getShiftSchedulesForEmployeeRange(employee.id, request.from_date, request.to_date);
                schedules = toWorkdays(request, assignments);
            }
            result = await AttendanceRequestModel.employeeRespondToReviewed({
                id,
                employeeId: employee.id,
                accepted,
                responseNote: accepted ? null : responseNote,
                schedules
            });
        } else {
            let schedules = [];
            if (accepted && request.request_type === "business_trip") {
                const assignments = await getShiftSchedulesForEmployeeRange(employee.id, request.from_date, request.to_date);
                schedules = toWorkdays(request, assignments);
            }
            result = await AttendanceRequestModel.employeeRespond({
                id,
                employeeId: employee.id,
                accepted,
                responseNote: accepted ? null : responseNote,
                schedules
            });
        }
        if (!result.success) {
            const message = result.reason === "already_responded" ? "Đơn này đã được phản hồi trước đó."
                : result.reason === "overlap" ? "Không thể xác nhận vì ngày công bị trùng với một đơn đã duyệt khác."
                : result.reason === "no_scheduled_days" ? "Không thể ghi nhận vì bạn chưa có ngày làm việc được phân ca trong khoảng công tác."
                : result.reason === "unsupported" ? "Loại đơn này không hỗ trợ xác nhận kết quả."
                : "Không thể phản hồi đơn này.";
            return res.redirect(`${responsePath}?error=${encodeURIComponent(message)}`);
        }
        notifyRequestsChanged();

        await writeAttendanceAuditLog({
            action: "request_employee_response",
            method: "employee_form",
            result: "success",
            actor: {
                id: req.session.user?.id,
                username: req.session.user?.username,
                role: req.session.user?.role
            },
            employee: { id: employee.id },
            workDate: `${request.from_date}..${request.to_date}`,
            reason: accepted ? null : responseNote,
            detail: {
                requestId: id,
                requestCode: request.request_code,
                requestType: request.request_type,
                accepted,
                reverted: Boolean(result.reverted)
            },
            req
        }).catch((auditError) => {
            console.error("Lỗi ghi audit phản hồi của nhân viên:", auditError);
        });

        try {
            const responseHref = request.request_type === "business_trip"
                ? "/admin/requests?tab=business_trip_approval"
                : request.request_type === "overtime"
                ? "/admin/requests?tab=overtime_approval"
                : request.request_type === "leave"
                ? "/admin/requests?tab=leave"
                : "/admin/requests?tab=explanation";
            await notifyEmployeeRespondedToAdminRequest({
                employeeId: employee.id,
                employeeName: employee.full_name || req.session.user?.full_name || "",
                employeeCode: employee.employee_code || "",
                requestCode: request.request_code,
                requestType: request.request_type,
                category: request.category,
                accepted,
                fromDate: request.from_date,
                toDate: request.to_date,
                responseNote: accepted ? "" : responseNote,
                href: responseHref
            });
        } catch (notifyError) {
            // Thông báo realtime chỉ là tiện ích; phản hồi của nhân viên đã được lưu.
            console.error("Lỗi gửi thông báo nhân viên phản hồi đơn:", notifyError);
        }
        const message = accepted
            ? isReviewedFlow
                ? `Bạn đã xác nhận kết quả đơn ${request.request_code}.`
                : `Bạn đã đồng ý đơn ${request.request_code}; hệ thống đã cập nhật chấm công cho ${result.appliedDays} ngày.`
            : isReviewedFlow
                ? (request.request_type === "leave"
                    ? `Bạn đã từ chối kết quả đơn ${request.request_code}; hệ thống đã hoàn tác lịch nghỉ/công/bù công đã ghi nhận.`
                    : `Bạn đã từ chối kết quả đơn ${request.request_code}; hệ thống đã hoàn tác điều chỉnh bù giờ đã ghi nhận.`)
                : `Bạn đã từ chối đơn ${request.request_code}; hệ thống không cập nhật chấm công.`;
        return res.redirect(`${responsePath}?success=${encodeURIComponent(message)}`);
    } catch (error) {
        console.error("Lỗi nhân viên phản hồi đơn:", error);
        return res.redirect(`${responsePath}?error=${encodeURIComponent("Không thể phản hồi đơn. Vui lòng thử lại.")}`);
    }
};

// Nhân viên huỷ đơn công tác / tăng ca đang chờ họ xác nhận (chưa có hiệu lực).
const CANCEL_RETURN_PATHS = new Set([
    "/requests/overtime",
    "/requests/business-trip",
    "/requests/tracking"
]);

export const cancelEmployeeRequest = async (req, res) => {
    if (req.session.user?.role !== "employee") {
        return res.status(403).send("Chỉ nhân viên mới có thể huỷ đơn của mình.");
    }
    const id = Number(req.params.id);
    const requestedReturn = String(req.body.return_to || "").trim();
    const reason = String(req.body.cancel_reason || "").trim();
    let returnPath = CANCEL_RETURN_PATHS.has(requestedReturn) ? requestedReturn : "/requests/tracking";
    if (!Number.isSafeInteger(id) || id <= 0) {
        return res.redirect(`${returnPath}?error=${encodeURIComponent("Yêu cầu huỷ đơn không hợp lệ.")}`);
    }

    try {
        const employee = await AttendanceRequestModel.findEmployeeForUser(req.session.user);
        if (!employee) {
            return res.status(403).send("Tài khoản chưa được liên kết với hồ sơ nhân viên.");
        }
        const request = await AttendanceRequestModel.findById(id);
        if (!request || Number(request.employee_id) !== Number(employee.id)) {
            return res.status(404).send("Không tìm thấy đơn của tài khoản này.");
        }
        if (request.request_type === "business_trip") returnPath = "/requests/business-trip";
        else if (request.request_type === "overtime") returnPath = "/requests/overtime";
        if (CANCEL_RETURN_PATHS.has(requestedReturn)) returnPath = requestedReturn;

        const result = await AttendanceRequestModel.cancelByEmployee({
            id,
            employeeId: employee.id,
            note: reason
        });
        if (!result.success) {
            const message = result.reason === "not_found" ? "Không tìm thấy đơn cần huỷ."
                : result.reason === "unsupported" ? "Chỉ có thể huỷ đơn công tác hoặc tăng ca."
                : result.reason === "already_cancelled" ? "Đơn này đã được huỷ trước đó."
                : result.reason === "cannot_cancel" ? "Chỉ có thể huỷ đơn đang chờ bạn xác nhận."
                : "Không thể huỷ đơn này.";
            return res.redirect(`${returnPath}?error=${encodeURIComponent(message)}`);
        }
        notifyRequestsChanged();

        await writeAttendanceAuditLog({
            action: "request_employee_cancel",
            method: "employee_form",
            result: "success",
            actor: {
                id: req.session.user?.id,
                username: req.session.user?.username,
                role: req.session.user?.role
            },
            employee: { id: employee.id },
            workDate: `${request.from_date}..${request.to_date}`,
            reason: reason || null,
            detail: {
                requestId: id,
                requestCode: request.request_code,
                requestType: request.request_type
            },
            req
        }).catch((auditError) => {
            console.error("Lỗi ghi audit huỷ đơn của nhân viên:", auditError);
        });

        try {
            const href = request.request_type === "business_trip"
                ? "/admin/requests?tab=business_trip_approval"
                : "/admin/requests?tab=overtime_approval";
            await notifyEmployeeCancelledRequest({
                employeeId: employee.id,
                employeeName: employee.full_name || req.session.user?.full_name || "",
                employeeCode: employee.employee_code || "",
                requestCode: request.request_code,
                requestType: request.request_type,
                fromDate: request.from_date,
                toDate: request.to_date,
                note: reason,
                href
            });
        } catch (notifyError) {
            console.error("Lỗi gửi thông báo nhân viên huỷ đơn:", notifyError);
        }

        return res.redirect(`${returnPath}?success=${encodeURIComponent(`Đã huỷ đơn ${request.request_code}.`)}`);
    } catch (error) {
        console.error("Lỗi nhân viên huỷ đơn:", error);
        return res.redirect(`${returnPath}?error=${encodeURIComponent("Không thể huỷ đơn. Vui lòng thử lại.")}`);
    }
};

// Hủy các phiên đăng nhập đang mở của nhân viên vừa nghỉ việc (nếu có),
// để việc ngừng hoạt động có hiệu lực ngay cả khi họ đang đăng nhập sẵn.
const invalidateEmployeeSessions = (req, employee) => {
    const store = req.sessionStore;
    if (!store || typeof store.all !== "function" || typeof store.destroy !== "function") return;
    const employeeId = String(employee?.employee_id ?? "").trim();
    const employeeCode = String(employee?.employee_code ?? "").trim();
    store.all((error, sessions) => {
        if (error || !sessions) return;
        for (const [sid, session] of Object.entries(sessions)) {
            const user = session?.user;
            if (!user || user.role !== "employee") continue;
            const linked = String(user.employee_id ?? "").trim();
            if (linked && (linked === employeeId || linked === employeeCode)) {
                store.destroy(sid, () => {});
            }
        }
    });
};

export const reviewRequest = async (req, res) => {
    const id = Number(req.params.id);
    const decision = req.params.decision === "approve" ? "approved" : req.params.decision === "reject" ? "rejected" : null;
    const reviewNote = String(req.body.review_note || "").trim();
    const returnQuery = getReturnQuery(req);
    const fail = (message) => redirect(res, { ...returnQuery, error: message });
    if (!Number.isSafeInteger(id) || id <= 0 || !decision) {
        return fail("Yêu cầu duyệt đơn không hợp lệ.");
    }
    if (reviewNote.length > 500) {
        return fail(decision === "rejected"
            ? "Lý do từ chối không được quá 500 ký tự."
            : "Ghi chú phê duyệt không được quá 500 ký tự.");
    }
    if (decision === "rejected" && reviewNote.length < 10) {
        return fail("Lý do từ chối cần từ 10 đến 500 ký tự.");
    }

    try {
        const request = await AttendanceRequestModel.findById(id);
        if (!request) return fail("Không tìm thấy đơn cần duyệt.");
        if (request.status !== "pending") return fail("Đơn này đã được xử lý trước đó.");

        let schedules = [];
        if (decision === "approved" && ["business_trip", "leave"].includes(request.request_type)) {
            const assignments = await getShiftSchedulesForEmployeeRange(request.employee_id, request.from_date, request.to_date);
            schedules = toWorkdays(request, assignments);
        }
        // Lịch làm bù admin đã xem ở bước đề xuất; nếu trống/không hợp lệ backend tự bố trí lại.
        const makeupPlan = decision === "approved" && request.request_type === "leave"
            ? parseSubmittedMakeupPlan(req.body.makeup_plan)
            : [];

        // Số phút bù đi muộn admin chọn ở bước đề xuất. Bỏ trống = dùng số phút hệ thống tính.
        let lateMakeupMinutes = null;
        if (decision === "approved" && request.request_type === "explanation" && request.category === "late") {
            const rawMinutes = req.body.late_makeup_minutes;
            if (rawMinutes !== undefined && String(rawMinutes).trim() !== "") {
                const parsedMinutes = Number(rawMinutes);
                if (!Number.isFinite(parsedMinutes) || parsedMinutes < 0 || parsedMinutes > 240) {
                    return fail("Số phút bù đi muộn phải nằm trong khoảng 0 đến 240 phút.");
                }
                lateMakeupMinutes = Math.round(parsedMinutes);
            }
        }

        // Số phút + hình thức bù về sớm admin chọn ở bước đề xuất.
        // Bỏ trống số phút = dùng số phút hệ thống tính.
        let earlyMakeupMinutes = null;
        let earlyMakeupMode = null;
        if (decision === "approved" && request.request_type === "explanation" && request.category === "early_leave") {
            const rawMinutes = req.body.early_makeup_minutes;
            if (rawMinutes !== undefined && String(rawMinutes).trim() !== "") {
                const parsedMinutes = Number(rawMinutes);
                if (!Number.isFinite(parsedMinutes) || parsedMinutes < 0 || parsedMinutes > 240) {
                    return fail("Số phút bù về sớm phải nằm trong khoảng 0 đến 240 phút.");
                }
                earlyMakeupMinutes = Math.round(parsedMinutes);
            }
            const rawMode = String(req.body.early_makeup_mode || "").trim();
            earlyMakeupMode = ["end_of_day", "next_day_start"].includes(rawMode) ? rawMode : "next_day_start";
        }

        const result = await AttendanceRequestModel.review({
            id,
            decision,
            reviewerId: req.session.user?.id,
            reviewNote: reviewNote || null,
            schedules,
            makeupPlan,
            lateMakeupMinutes,
            earlyMakeupMinutes,
            earlyMakeupMode
        });
        if (!result.success) {
            const error = result.reason === "not_found" ? "Không tìm thấy đơn cần duyệt."
                : result.reason === "already_reviewed" ? "Đơn này đã được xử lý trước đó."
                : result.reason === "overlap" ? "Đơn bị trùng với một trạng thái ngày công đã được ghi nhận trong khoảng ngày này."
                : result.reason === "no_scheduled_days" ? "Không thể duyệt tự động: nhân viên chưa có ngày làm việc được phân ca trong khoảng công tác."
                : result.reason === "quota_exceeded" ? `Không thể duyệt: đơn vượt hạn mức phép năm ${result.year} (cần ${result.requestedDays} ngày, còn ${result.remainingDays} ngày).`
                : result.reason === "makeup_required" ? `Đơn nghỉ cần chọn đủ ${result.requiredDays || ""} ngày làm bù trước khi duyệt.`.trim()
                : result.reason === "makeup_invalid" ? "Lịch làm bù đề xuất không còn hợp lệ. Vui lòng mở lại đơn để hệ thống đề xuất lại."
                : result.reason === "makeup_duplicate" ? "Lịch làm bù đề xuất bị trùng ngày. Vui lòng mở lại đơn để hệ thống đề xuất lại."
                : result.reason === "makeup_conflict" ? `Ngày làm bù ${result.makeupDate || ""} vừa bị trùng dữ liệu chấm công hoặc trạng thái khác. Vui lòng mở lại đơn để hệ thống đề xuất lịch bù mới.`.trim()
                : result.reason === "makeup_unavailable" ? "Không tìm được ngày làm bù phù hợp cho đơn nghỉ này. Vui lòng kiểm tra lại lịch phân ca."
                : "Không thể xử lý đơn.";
            return fail(error);
        }

        try {
            await writeAttendanceAuditLog({
                action: "request_review",
                method: "admin_form",
                result: "success",
                actor: {
                    id: req.session.user?.id,
                    username: req.session.user?.username,
                    role: req.session.user?.role
                },
                employee: { id: request.employee_id },
                workDate: `${request.from_date}..${request.to_date}`,
                reason: reviewNote || null,
                detail: {
                    requestId: id,
                    requestCode: request.request_code,
                    requestType: request.request_type,
                    decision,
                    appliedDays: result.appliedDays || 0
                },
                req
            });
        } catch (auditError) {
            // Đơn đã được duyệt và commit; lỗi ghi audit không được biến thao tác
            // thành công thành thông báo thất bại cho admin.
            console.error("Lỗi ghi audit duyệt đơn:", auditError);
        }
        notifyRequestsChanged();

        if (decision === "approved" && result.employeeDeactivated) {
            invalidateEmployeeSessions(req, request);
        }

        // Mỗi lần duyệt chỉ gửi một thông báo cho nhân viên: thông báo nghiệp vụ
        // (nghỉ phép / bù giờ) đã kèm lời nhắc xác nhận. Chỉ gửi thông báo nhắc
        // riêng khi thông báo nghiệp vụ không tạo được (ví dụ giải trình khác loại).
        let approvalNoticeCreated = 0;

        if (decision === "approved" && request.request_type === "leave") {
            try {
                const makeupDays = await LeaveMakeupModel.findByRequestId(id);
                approvalNoticeCreated = await notifyLeaveApproved({
                    employeeId: request.employee_id,
                    requestCode: request.request_code,
                    categoryLabel: LEAVE_CATEGORY_LABELS[request.category] || "Nghỉ phép",
                    reason: request.reason,
                    leaveDates: schedules.map((day) => day.date),
                    makeupDays,
                    autoFullAttendance: AUTO_FULL_ATTENDANCE_LEAVE_CATEGORIES.has(request.category),
                    noAttendance: NO_ATTENDANCE_LEAVE_CATEGORIES.has(request.category),
                    href: "/requests/leave"
                });
            } catch (notifyError) {
                // Lỗi gửi thông báo không được làm hỏng thao tác duyệt đã lưu thành công.
                console.error("Lỗi gửi thông báo nghỉ phép cho nhân viên:", notifyError);
            }
        }

        if (decision === "approved" && request.request_type === "explanation" && result.lateMakeup) {
            try {
                approvalNoticeCreated = await notifyLateMakeupApproved({
                    employeeId: request.employee_id,
                    requestCode: request.request_code,
                    workDate: result.lateMakeup.workDate,
                    minutes: result.lateMakeup.minutes,
                    shiftName: result.lateMakeup.shiftName,
                    shiftCode: result.lateMakeup.shiftCode,
                    originalEnd: result.lateMakeup.originalEnd,
                    adjustedEnd: result.lateMakeup.adjustedEnd,
                    href: "/requests/explanation"
                });
            } catch (notifyError) {
                // Lỗi thông báo không được làm hỏng thao tác duyệt đã lưu thành công.
                console.error("Lỗi gửi thông báo bù giờ đi muộn:", notifyError);
            }
        }

        if (decision === "approved" && request.request_type === "explanation" && result.earlyMakeup) {
            try {
                approvalNoticeCreated = await notifyEarlyMakeupApproved({
                    employeeId: request.employee_id,
                    requestCode: request.request_code,
                    workDate: result.earlyMakeup.workDate,
                    minutes: result.earlyMakeup.minutes,
                    mode: result.earlyMakeup.mode,
                    makeupDate: result.earlyMakeup.makeupDate,
                    shiftName: result.earlyMakeup.shiftName,
                    shiftCode: result.earlyMakeup.shiftCode,
                    originalEnd: result.earlyMakeup.originalEnd,
                    adjustedEnd: result.earlyMakeup.adjustedEnd,
                    nextShiftName: result.earlyMakeup.nextShiftName,
                    nextShiftCode: result.earlyMakeup.nextShiftCode,
                    originalStart: result.earlyMakeup.originalStart,
                    adjustedStart: result.earlyMakeup.adjustedStart,
                    href: "/requests/explanation"
                });
            } catch (notifyError) {
                // Lỗi thông báo không được làm hỏng thao tác duyệt đã lưu thành công.
                console.error("Lỗi gửi thông báo bù giờ về sớm:", notifyError);
            }
        }

        if (decision === "approved"
            && ["leave", "explanation"].includes(request.request_type)
            && !approvalNoticeCreated) {
            try {
                await notifyRequestAwaitingConfirmation({
                    employeeId: request.employee_id,
                    requestCode: request.request_code,
                    requestType: request.request_type,
                    fromDate: request.from_date,
                    toDate: request.to_date,
                    href: request.request_type === "leave" ? "/requests/leave" : "/requests/explanation"
                });
            } catch (notifyError) {
                // Lỗi nhắc xác nhận không được làm hỏng thao tác duyệt đã lưu thành công.
                console.error("Lỗi gửi thông báo chờ nhân viên xác nhận:", notifyError);
            }
        }

        const message = decision === "approved" && request.request_type === "overtime"
            ? `Đã duyệt đơn tăng ca; trạng thái tăng ca đã được cập nhật cho ${result.appliedDays} ngày.`
            : decision === "approved" && request.request_type === "business_trip"
            ? `Đã duyệt công tác và cập nhật đủ giờ theo ca cho ${result.autoAttendanceDays} ngày làm việc.`
            : decision === "approved" && request.request_type === "leave"
            ? (result.makeupDays
                ? `Đã duyệt đơn nghỉ; ghi nhận nghỉ ${result.appliedDays} ngày và ${result.makeupDays} ngày làm bù.`
                : NO_ATTENDANCE_LEAVE_CATEGORIES.has(request.category) && result.noAttendanceDays
                    ? `Đã duyệt nghỉ không lương; đã cập nhật lịch nghỉ và không chấm công/tính công ${result.noAttendanceDays} ngày.`
                    : AUTO_FULL_ATTENDANCE_LEAVE_CATEGORIES.has(request.category) && result.autoAttendanceDays
                        ? `Đã duyệt đơn nghỉ phép năm; hệ thống đã cập nhật lịch nghỉ và tự chấm công đủ ${result.autoAttendanceDays} ngày.`
                        : `Đã duyệt đơn nghỉ; trạng thái nghỉ đã được ghi nhận cho ${result.appliedDays} ngày làm việc trong khoảng đơn.`)
            : decision === "approved" && request.request_type === "resignation"
            ? "Đã duyệt đơn nghỉ việc; nhân viên đã ngừng hoạt động và tài khoản đăng nhập đã bị khóa. Toàn bộ lịch sử được giữ lại để bàn giao hoặc khôi phục."
            : decision === "approved" && request.request_type === "explanation"
            ? (result.earlyMakeup
                ? (result.earlyMakeup.mode === "end_of_day"
                    ? `Đã phê duyệt giải trình ${request.request_code}; ghi nhận bù ${result.earlyMakeup.minutes} phút bằng cách ở lại đến ${result.earlyMakeup.adjustedEnd} ngày ${formatDateVN(result.earlyMakeup.workDate)} và tính đủ công cho ngày về sớm.`
                    : `Đã phê duyệt giải trình ${request.request_code}; ghi nhận bù ${result.earlyMakeup.minutes} phút bằng cách đến sớm lúc ${result.earlyMakeup.adjustedStart} ngày ${formatDateVN(result.earlyMakeup.makeupDate)} và tính đủ công cho ngày về sớm.`)
                : result.lateMakeup
                ? `Đã phê duyệt giải trình ${request.request_code}; cộng ${result.lateMakeup.minutes} phút bù vào cuối ca ngày ${formatDateVN(result.lateMakeup.workDate)} (giờ kết thúc mới ${result.lateMakeup.adjustedEnd}).`
                : `Đã phê duyệt giải trình ${request.request_code}; quyết định và ghi chú đã được lưu.`)
            : decision === "approved" ? "Đã duyệt đơn."
            : request.request_type === "explanation" ? `Đã từ chối giải trình ${request.request_code}.` : "Đã từ chối đơn.";
        return redirect(res, { ...returnQuery, success: message });
    } catch (error) {
        console.error("Lỗi duyệt đơn nhân sự:", error);
        return fail("Không thể xử lý đơn. Vui lòng thử lại.");
    }
};

// Tên cũ giữ lại để tương thích với import cũ.
export const reviewBusinessTrip = reviewRequest;

/**
 * Duyệt / từ chối nhiều đơn đang chờ xử lý trong một lần.
 * Tái sử dụng nguyên quy trình của reviewRequest (tính lịch, bù giờ, thông báo,
 * audit) bằng cách gọi lại với request/response giả để không lặp logic.
 */
export const bulkReviewRequests = async (req, res) => {
    const decision = req.params.decision === "approve" ? "approved" : req.params.decision === "reject" ? "rejected" : null;
    const returnQuery = getReturnQuery(req);
    const fail = (message) => redirect(res, { ...returnQuery, error: message });
    if (!decision) return fail("Thao tác duyệt hàng loạt không hợp lệ.");

    const rawIds = req.body.request_ids;
    const idList = Array.isArray(rawIds) ? rawIds : String(rawIds || "").split(",");
    const ids = [...new Set(idList
        .map((value) => Number(String(value).trim()))
        .filter((value) => Number.isSafeInteger(value) && value > 0))];
    if (!ids.length) return fail("Vui lòng chọn ít nhất một đơn.");
    if (ids.length > 50) return fail("Chỉ có thể xử lý tối đa 50 đơn mỗi lần.");

    const reviewNote = String(req.body.review_note || "").trim();
    if (reviewNote.length > 500) {
        return fail(decision === "rejected"
            ? "Lý do từ chối không được quá 500 ký tự."
            : "Ghi chú phê duyệt không được quá 500 ký tự.");
    }
    if (decision === "rejected" && reviewNote.length < 10) {
        return fail("Lý do từ chối cần từ 10 đến 500 ký tự.");
    }

    let succeeded = 0;
    const failures = [];
    for (const id of ids) {
        try {
            const request = await AttendanceRequestModel.findById(id);
            if (!request) {
                failures.push("một đơn không còn tồn tại");
                continue;
            }
            if (request.status !== "pending") {
                failures.push(`${request.request_code} đã được xử lý`);
                continue;
            }
            // Đơn nghỉ việc luôn cần admin xem kỹ vì sẽ khoá tài khoản nhân viên.
            if (decision === "approved" && request.request_type === "resignation") {
                failures.push(`${request.request_code} là đơn nghỉ việc, cần duyệt riêng`);
                continue;
            }

            let redirectUrl = "";
            const fakeReq = {
                params: { id: String(id), decision: decision === "approved" ? "approve" : "reject" },
                body: { review_note: reviewNote },
                query: req.query,
                session: req.session,
                ip: req.ip,
                headers: req.headers,
                method: req.method,
                originalUrl: req.originalUrl,
                get: typeof req.get === "function" ? req.get.bind(req) : undefined
            };
            const fakeRes = {
                redirect(url) {
                    redirectUrl = String(url || "");
                    return redirectUrl;
                },
                status() { return this; },
                send() { return this; }
            };
            await reviewRequest(fakeReq, fakeRes);

            const parsed = new URL(redirectUrl || "/admin/requests", "http://localhost");
            if (parsed.searchParams.get("success")) {
                succeeded += 1;
            } else {
                const message = parsed.searchParams.get("error") || "không thể xử lý";
                failures.push(`${request.request_code}: ${message}`);
            }
        } catch (error) {
            console.error(`Lỗi duyệt hàng loạt đơn #${id}:`, error);
            failures.push(`đơn #${id} gặp lỗi`);
        }
    }

    if (!succeeded) {
        return fail(failures.length ? `Không thể xử lý đơn nào. ${failures.slice(0, 3).join("; ")}` : "Không thể xử lý đơn nào.");
    }
    const actionLabel = decision === "approved" ? "duyệt" : "từ chối";
    const summary = `Đã ${actionLabel} ${succeeded}/${ids.length} đơn.`;
    if (failures.length) {
        return redirect(res, {
            ...returnQuery,
            success: summary,
            error: `Bỏ qua ${failures.length} đơn: ${failures.slice(0, 3).join("; ")}${failures.length > 3 ? "…" : ""}`
        });
    }
    return redirect(res, { ...returnQuery, success: summary });
};

export const createExplanation = async (req, res) => {
    const returnQuery = { ...getReturnQuery(req), tab: "explanation" };
    const fail = (message) => redirect(res, { ...returnQuery, error: message });
    const employeeId = Number(req.body.employee_id);
    const category = String(req.body.explanation_type || "").trim();
    const incidentDate = String(req.body.incident_date || "").trim();
    const startTime = String(req.body.from_time || "").trim();
    const endTime = String(req.body.to_time || "").trim();
    const subject = String(req.body.subject || "").trim();
    const reason = String(req.body.reason || "").trim();

    const allowedTypes = ["late", "early_leave", "missing_checkin", "missing_checkout", "wrong_record", "other"];
    if (!Number.isSafeInteger(employeeId) || employeeId <= 0) return fail("Vui lòng chọn nhân viên giải trình.");
    if (!allowedTypes.includes(category)) return fail("Vui lòng chọn loại giải trình.");
    if (!isValidDate(incidentDate)) return fail("Ngày phát sinh không hợp lệ.");
    if (startTime && !isValidTime(startTime)) return fail("Thời gian bắt đầu không hợp lệ.");
    if (endTime && !isValidTime(endTime)) return fail("Thời gian kết thúc không hợp lệ.");
    if (startTime && endTime && endTime <= startTime) return fail("Thời gian kết thúc phải sau thời gian bắt đầu.");
    if (subject.length < 5 || subject.length > 120) return fail("Tiêu đề giải trình cần từ 5 đến 120 ký tự.");
    if (reason.length < 20 || reason.length > 5000) return fail("Nội dung giải trình cần từ 20 đến 5.000 ký tự.");

    try {
        const employees = await AttendanceRequestModel.getEmployees();
        if (!employees.some((employee) => Number(employee.id) === employeeId)) {
            return fail("Không tìm thấy nhân viên đang hoạt động.");
        }
        const result = await AttendanceRequestModel.createExplanation({
            employeeId,
            category,
            incidentDate,
            startTime,
            endTime,
            subject,
            reason,
            createdBy: req.session.user?.username
        });
        if (!result.success && result.reason === "duplicate") {
            return fail("Nhân viên đã có đơn giải trình cho ngày phát sinh này đang chờ duyệt hoặc đã duyệt.");
        }
        notifyRequestsChanged();
        return redirect(res, {
            ...returnQuery,
            success: `Đã gửi đơn giải trình ${result.requestCode}, đang chờ phê duyệt.`
        });
    } catch (error) {
        console.error("Lỗi tạo đơn giải trình:", error);
        return fail("Không thể gửi giải trình. Vui lòng thử lại.");
    }
};

export const getAdminRequestTracking = async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) {
        return res.status(400).json({ success: false, error: "Mã đơn không hợp lệ." });
    }
    try {
        const [detail, auditLogs] = await Promise.all([
            AttendanceRequestModel.findByIdDetailed(id),
            getRequestAuditEvents(id)
        ]);
        if (!detail) {
            return res.status(404).json({ success: false, error: "Không tìm thấy đơn yêu cầu." });
        }
        const mapped = mapRequestItem(detail);
        return res.json({
            success: true,
            tracking: {
                ...mapped,
                syncedDates: detail.syncedDates || [],
                auditLogs
            }
        });
    } catch (error) {
        console.error("Lỗi lấy chi tiết theo dõi đơn:", error);
        return res.status(500).json({ success: false, error: "Không thể tải thông tin theo dõi đơn." });
    }
};

export const getEmployeeRequestTracking = async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) {
        return res.status(400).json({ success: false, error: "Mã đơn không hợp lệ." });
    }
    try {
        const employee = await AttendanceRequestModel.findEmployeeForUser(req.session.user);
        if (!employee) {
            return res.status(403).json({ success: false, error: "Tài khoản chưa được liên kết với hồ sơ nhân viên." });
        }
        const detail = await AttendanceRequestModel.findByIdDetailed(id);
        if (!detail || Number(detail.employee_id) !== Number(employee.id)) {
            return res.status(404).json({ success: false, error: "Không tìm thấy đơn của bạn." });
        }
        const mapped = mapRequestItem(detail);
        return res.json({
            success: true,
            tracking: {
                ...mapped,
                syncedDates: detail.syncedDates || []
            }
        });
    } catch (error) {
        console.error("Lỗi tải chi tiết theo dõi đơn cá nhân:", error);
        return res.status(500).json({ success: false, error: "Không thể tải trạng thái đơn." });
    }
};

export const employeeTrackingPage = async (req, res) => {
    if (req.session.user?.role !== "employee") {
        return res.status(403).send("Trang này dành cho tài khoản nhân viên.");
    }
    try {
        const employee = await AttendanceRequestModel.findEmployeeForUser(req.session.user);
        if (!employee) {
            return res.status(403).render("requests/employeeTracking", {
                user: req.session.user,
                employee: null,
                requests: [],
                stats: { total: 0, pending: 0, awaitingEmployee: 0, approved: 0, rejected: 0, cancelled: 0 },
                shiftNotifications: [],
                shiftUnreadCount: 0,
                error: "Tài khoản chưa được liên kết với hồ sơ nhân viên. Vui lòng liên hệ quản trị viên.",
                success: null
            });
        }
        const rawRequests = await AttendanceRequestModel.findAllByEmployee(employee.id);
        const requests = rawRequests.map(mapRequestItem);
        await attachMakeupInfo(requests);
        await attachLateMakeupInfo(requests);
        const [shiftNotifications, shiftUnreadCount] = await Promise.all([
            ShiftNotificationModel.findRecentForEmployee(employee.id, 10),
            ShiftNotificationModel.countUnreadForEmployee(employee.id)
        ]);
        const stats = {
            total: requests.length,
            pending: requests.filter((item) => item.status === "pending").length,
            awaitingEmployee: requests.filter((item) => item.status === "awaiting_employee").length,
            approved: requests.filter((item) => item.status === "approved").length,
            rejected: requests.filter((item) => item.status === "rejected").length,
            cancelled: requests.filter((item) => item.status === "cancelled").length
        };
        return res.render("requests/employeeTracking", {
            user: req.session.user,
            employee,
            requests,
            stats,
            shiftNotifications,
            shiftUnreadCount,
            error: req.query.error || null,
            success: req.query.success || null
        });
    } catch (error) {
        console.error("Lỗi tải trang theo dõi đơn cá nhân:", error);
        return res.status(500).send("Không thể tải trang theo dõi trạng thái đơn.");
    }
};

export const markShiftNotificationsRead = async (req, res) => {
    if (req.session.user?.role !== "employee") {
        return res.status(403).send("Chỉ nhân viên mới có thông báo lịch làm việc.");
    }
    try {
        const employee = await AttendanceRequestModel.findEmployeeForUser(req.session.user);
        if (employee) {
            await ShiftNotificationModel.markAllReadForEmployee(employee.id);
        }
        return res.redirect("/requests/tracking?success=" + encodeURIComponent("Đã đánh dấu tất cả thông báo lịch làm việc là đã đọc."));
    } catch (error) {
        console.error("Lỗi đánh dấu thông báo lịch làm việc:", error);
        return res.redirect("/requests/tracking?error=" + encodeURIComponent("Không thể cập nhật trạng thái thông báo lịch làm việc."));
    }
};

export const employeeExplanationForm = async (req, res) => {
    if (req.session.user?.role !== "employee") {
        return res.status(403).send("Chỉ nhân viên mới có thể gửi giải trình tại đây.");
    }
    try {
        const employee = await AttendanceRequestModel.findEmployeeForUser(req.session.user);
        if (!employee) {
            return res.status(403).render("requests/employeeExplanation", {
                user: req.session.user,
                employee: null,
                requests: [],
                error: "Tài khoản chưa được liên kết với hồ sơ nhân viên. Vui lòng liên hệ quản trị viên.",
                success: null
            });
        }
        const rawRequests = await AttendanceRequestModel.findByEmployee(employee.id, "explanation");
        return res.render("requests/employeeExplanation", {
            user: req.session.user,
            employee,
            requests: rawRequests.map(mapRequestItem),
            error: req.query.error || null,
            success: req.query.success || null
        });
    } catch (error) {
        console.error("Lỗi tải trang giải trình của nhân viên:", error);
        return res.status(500).send("Không thể tải trang đơn giải trình.");
    }
};

export const createEmployeeExplanation = async (req, res) => {
    if (req.session.user?.role !== "employee") {
        return res.status(403).send("Chỉ nhân viên mới có thể gửi giải trình tại đây.");
    }
    const category = String(req.body.explanation_type || "").trim();
    const incidentDate = String(req.body.incident_date || "").trim();
    const startTime = String(req.body.from_time || "").trim();
    const endTime = String(req.body.to_time || "").trim();
    const subject = String(req.body.subject || "").trim();
    const reason = String(req.body.reason || "").trim();
    const fail = (message) => res.redirect(`/requests/explanation?error=${encodeURIComponent(message)}`);

    const allowedTypes = ["late", "early_leave", "missing_checkin", "missing_checkout", "wrong_record", "other"];
    if (!allowedTypes.includes(category)) return fail("Vui lòng chọn loại giải trình.");
    if (!isValidDate(incidentDate)) return fail("Ngày phát sinh không hợp lệ.");
    if (startTime && !isValidTime(startTime)) return fail("Thời gian bắt đầu không hợp lệ.");
    if (endTime && !isValidTime(endTime)) return fail("Thời gian kết thúc không hợp lệ.");
    if (startTime && endTime && endTime <= startTime) return fail("Thời gian kết thúc phải sau thời gian bắt đầu.");
    if (subject.length < 5 || subject.length > 120) return fail("Tiêu đề giải trình cần từ 5 đến 120 ký tự.");
    if (reason.length < 20 || reason.length > 5000) return fail("Nội dung giải trình cần từ 20 đến 5.000 ký tự.");

    try {
        const employee = await AttendanceRequestModel.findEmployeeForUser(req.session.user);
        if (!employee) return fail("Tài khoản chưa được liên kết với hồ sơ nhân viên.");
        const result = await AttendanceRequestModel.createExplanation({
            employeeId: employee.id,
            category,
            incidentDate,
            startTime,
            endTime,
            subject,
            reason,
            createdBy: req.session.user.username
        });
        if (!result.success && result.reason === "duplicate") {
            return fail("Bạn đã có đơn giải trình cho ngày phát sinh này đang chờ duyệt hoặc đã duyệt.");
        }
        notifyRequestsChanged();
        return res.redirect(`/requests/explanation?success=${encodeURIComponent(`Đã gửi đơn giải trình ${result.requestCode}, đang chờ admin duyệt.`)}`);
    } catch (error) {
        console.error("Lỗi gửi đơn giải trình của nhân viên:", error);
        return fail("Không thể gửi giải trình. Vui lòng thử lại.");
    }
};
