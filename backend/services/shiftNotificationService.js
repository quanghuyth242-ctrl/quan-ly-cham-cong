import { createHash } from "crypto";
import { createNotifications } from "../models/ShiftNotificationModel.js";
import { notifyShiftNotificationsChanged } from "./realtimeService.js";

const DAY_MS = 86400000;

const pad = (value) => String(value).padStart(2, "0");

export const formatDateVN = (value) => {
    if (!value) return "";
    const [year, month, day] = String(value).slice(0, 10).split("-");
    if (!year || !month || !day) return String(value);
    return `${pad(day)}/${pad(month)}/${year}`;
};

const daySpan = (assignment) => {
    if (!assignment?.start_date) return 1;
    const start = new Date(`${assignment.start_date}T00:00:00Z`);
    const end = new Date(`${(assignment.end_date || assignment.start_date)}T00:00:00Z`);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return 1;
    return Math.max(1, Math.round((end - start) / DAY_MS) + 1);
};

const rangeLabel = (assignment) => {
    const start = formatDateVN(assignment.start_date);
    const end = formatDateVN(assignment.end_date || assignment.start_date);
    if (!start) return "";
    return start === end ? `ngày ${start}` : `từ ${start} đến ${end}`;
};

const timeLabel = (assignment) => {
    if (!assignment?.morning_start && !assignment?.afternoon_end) return "";
    return `${assignment.morning_start || "?"}–${assignment.afternoon_end || "?"}`;
};

const shiftLabel = (assignment) => {
    const code = assignment.shift_code ? ` (${assignment.shift_code})` : "";
    return `ca "${assignment.shift_name || "làm việc"}"${code}`;
};

const describeSingle = (assignment, kind = "new") => {
    const range = rangeLabel(assignment);
    const time = timeLabel(assignment);

    if (kind === "cancelled") {
        return `Lịch làm việc ${shiftLabel(assignment)} ${range} đã được hủy. Vui lòng kiểm tra lại lịch.`;
    }
    if (kind === "updated") {
        return `Lịch làm việc của bạn đã được cập nhật: ${shiftLabel(assignment)} ${range}.${time ? ` Thời gian ${time}.` : ""}`;
    }
    return `Bạn có lịch làm việc mới: ${shiftLabel(assignment)} ${range}.${time ? ` Thời gian ${time}.` : ""}`;
};

const makeBatchKey = (prefix) => {
    const seed = `${prefix || "manual"}:${Date.now()}:${Math.random()}`;
    return `${prefix || "manual"}:${createHash("sha1").update(seed).digest("hex")}`.slice(0, 120);
};

/**
 * Gộp nhiều phân ca (thường do phân ca tự động tạo theo từng ngày)
 * thành một thông báo duy nhất cho mỗi nhân viên.
 */
export const notifyAssignmentsCreated = async (assignments, {
    batchKey = "",
    kind = "new",
    title = "Lịch làm việc mới",
    href = "/requests/tracking"
} = {}) => {
    if (!Array.isArray(assignments) || assignments.length === 0) return 0;

    const groups = new Map();
    for (const assignment of assignments) {
        const employeeId = Number(assignment?.employee_id || assignment?.employeeId);
        if (!Number.isSafeInteger(employeeId) || employeeId <= 0) continue;
        if (!groups.has(employeeId)) groups.set(employeeId, []);
        groups.get(employeeId).push(assignment);
    }

    const key = batchKey ? String(batchKey).slice(0, 120) : makeBatchKey("assignments");
    const items = [];

    for (const [employeeId, list] of groups) {
        const ordered = [...list].sort((a, b) => String(a.start_date || "").localeCompare(String(b.start_date || "")));
        const first = ordered[0];
        const last = ordered[ordered.length - 1];
        const totalDays = ordered.reduce((sum, item) => sum + daySpan(item), 0);
        const shiftNames = [...new Set(ordered.map((item) => item.shift_name).filter(Boolean))];

        const message = totalDays <= 1
            ? describeSingle(first, kind)
            : `Bạn được phân ${totalDays} ngày làm việc từ ${formatDateVN(first.start_date)} đến ${formatDateVN(last.end_date || last.start_date)}. Ca áp dụng: ${shiftNames.join(", ") || "ca làm việc"}.`;

        items.push({
            employee_id: employeeId,
            batch_key: key,
            kind,
            title,
            message,
            shift_names: shiftNames.join(", "),
            start_date: first.start_date || null,
            end_date: last.end_date || last.start_date || null,
            total_days: totalDays,
            href
        });
    }

    const created = await createNotifications(items);
    if (created > 0) notifyShiftNotificationsChanged();
    return created;
};

/**
 * Thông báo cho một thay đổi đơn lẻ (tạo tay, điều chỉnh, hủy).
 */
export const notifyAssignmentChanged = async (assignment, {
    kind = "new",
    title = "",
    href = "/requests/tracking"
} = {}) => {
    if (!assignment) return 0;

    const defaultTitles = {
        new: "Lịch làm việc mới",
        updated: "Lịch làm việc được cập nhật",
        cancelled: "Lịch làm việc đã hủy"
    };
    const resolvedTitle = title || defaultTitles[kind] || defaultTitles.new;

    return notifyAssignmentsCreated([assignment], {
        batchKey: makeBatchKey(`${kind}:${assignment.id || assignment.employee_id}`),
        kind,
        title: resolvedTitle,
        href
    });
};

/**
 * Thông báo cho admin khi nhân viên xác nhận/từ chối đơn công tác hoặc tăng ca do admin gửi.
 * Dùng chung bảng shift_notifications để admin thấy trên chuông thông báo.
 */
export const notifyEmployeeRespondedToAdminRequest = async ({
    employeeId,
    employeeName = "",
    employeeCode = "",
    requestCode = "",
    requestType = "business_trip",
    category = "",
    accepted = true,
    fromDate = "",
    toDate = "",
    responseNote = "",
    href = "/requests/tracking"
} = {}) => {
    const id = Number(employeeId);
    if (!Number.isSafeInteger(id) || id <= 0) return 0;

    const typeLabels = {
        business_trip: "đơn công tác",
        overtime: "đơn tăng ca",
        leave: "đơn nghỉ",
        explanation: "đơn giải trình",
        resignation: "đơn nghỉ việc"
    };
    const typeLabel = typeLabels[requestType] || "đơn";
    const name = [employeeName, employeeCode ? `(${employeeCode})` : ""].filter(Boolean).join(" ").trim() || "Nhân viên";
    const range = fromDate && toDate && fromDate !== toDate
        ? `từ ${formatDateVN(fromDate)} đến ${formatDateVN(toDate)}`
        : fromDate ? `ngày ${formatDateVN(fromDate)}` : "";
    const code = requestCode ? ` ${requestCode}` : "";

    const title = accepted
        ? `Nhân viên đã xác nhận ${typeLabel}`
        : `Nhân viên đã từ chối ${typeLabel}`;

    const parts = [accepted
        ? `${name} đã xác nhận${code} (${typeLabel}${range ? ` ${range}` : ""}).`
        : `${name} đã từ chối${code} (${typeLabel}${range ? ` ${range}` : ""}).`];
    if (accepted) {
        if (requestType === "overtime") {
            parts.push("Hệ thống đã cập nhật trạng thái tăng ca cho nhân viên.");
        } else if (requestType === "business_trip") {
            parts.push("Hệ thống đã cập nhật trạng thái và chấm công công tác cho nhân viên.");
        } else if (requestType === "leave") {
            parts.push("Hệ thống giữ nguyên lịch nghỉ, công và lịch làm bù đã ghi nhận.");
        } else {
            parts.push("Hệ thống giữ nguyên kết quả giải trình đã áp dụng.");
        }
    } else if (responseNote) {
        parts.push(`Lý do: ${responseNote}`);
    } else {
        parts.push("Hệ thống giữ nguyên dữ liệu chấm công.");
    }
    if (!accepted && ["leave", "explanation"].includes(requestType)) {
        parts.push("Đơn đã bị huỷ hiệu lực và hoàn tác lịch/công/bù công đã ghi nhận.");
    }

    const created = await createNotifications([{
        employee_id: id,
        batch_key: `request-response:${requestCode || id}:${accepted ? "accepted" : "rejected"}`.slice(0, 120),
        kind: "request_response",
        title,
        message: parts.join(" "),
        shift_names: null,
        start_date: fromDate || null,
        end_date: toDate || fromDate || null,
        total_days: 1,
        href
    }]);

    if (created > 0) notifyShiftNotificationsChanged();
    return created;
};

/**
 * Nhắc nhân viên xác nhận / từ chối kết quả đơn nghỉ hoặc giải trình
 * vừa được admin duyệt. Dùng cho các loại không có thông báo nghiệp vụ riêng,
 * hoặc làm phương án dự phòng khi thông báo nghiệp vụ không tạo được.
 */
export const notifyRequestAwaitingConfirmation = async ({
    employeeId,
    requestCode = "",
    requestType = "explanation",
    fromDate = "",
    toDate = "",
    href = "/requests/tracking"
} = {}) => {
    const id = Number(employeeId);
    if (!Number.isSafeInteger(id) || id <= 0) return 0;

    const typeLabel = requestType === "leave" ? "đơn nghỉ" : "đơn giải trình";
    const range = fromDate && toDate && fromDate !== toDate
        ? ` từ ${formatDateVN(fromDate)} đến ${formatDateVN(toDate)}`
        : fromDate ? ` ngày ${formatDateVN(fromDate)}` : "";
    const title = `Cần xác nhận kết quả ${typeLabel}`;
    const message = [
        requestCode ? `Đơn ${requestCode}${range} đã được admin duyệt và áp dụng.` : `Đơn ${typeLabel}${range} đã được admin duyệt và áp dụng.`,
        requestType === "leave"
            ? "Vui lòng vào mục Theo dõi đơn để xác nhận kết quả, hoặc từ chối nếu không đồng ý (hệ thống sẽ hoàn tác lịch nghỉ/công đã ghi nhận)."
            : "Vui lòng vào mục Theo dõi đơn để xác nhận kết quả, hoặc từ chối nếu không đồng ý (hệ thống sẽ hoàn tác thời gian bù đã ghi nhận)."
    ].join(" ");

    const created = await createNotifications([{
        employee_id: id,
        batch_key: `request-confirm:${requestCode || id}`.slice(0, 120),
        kind: "request_confirm",
        title,
        message,
        shift_names: null,
        start_date: fromDate || null,
        end_date: toDate || fromDate || null,
        total_days: 1,
        href
    }]);

    if (created > 0) notifyShiftNotificationsChanged();
    return created;
};

/**
 * Nhắc lại (lần hai) khi nhân viên chưa xác nhận kết quả đơn nghỉ / giải trình.
 * Dùng batch key riêng để không bị gộp với thông báo nhắc ban đầu.
 */
export const notifyRequestConfirmationReminder = async ({
    employeeId,
    requestCode = "",
    requestType = "explanation",
    fromDate = "",
    toDate = "",
    href = "/requests/tracking"
} = {}) => {
    const id = Number(employeeId);
    if (!Number.isSafeInteger(id) || id <= 0) return 0;

    const typeLabel = requestType === "leave" ? "đơn nghỉ" : "đơn giải trình";
    const range = fromDate && toDate && fromDate !== toDate
        ? ` từ ${formatDateVN(fromDate)} đến ${formatDateVN(toDate)}`
        : fromDate ? ` ngày ${formatDateVN(fromDate)}` : "";
    const created = await createNotifications([{
        employee_id: id,
        batch_key: `response-reminder:${requestCode || id}`.slice(0, 120),
        kind: "request_confirm",
        title: `Nhắc xác nhận kết quả ${typeLabel}`,
        message: [
            requestCode ? `Đơn ${requestCode}${range} đã được duyệt hơn 1 ngày nhưng bạn chưa xác nhận kết quả.` : `Đơn ${typeLabel}${range} đã được duyệt hơn 1 ngày nhưng bạn chưa xác nhận kết quả.`,
            "Vui lòng vào mục Theo dõi đơn để xác nhận hoặc từ chối. Nếu không phản hồi, hệ thống sẽ tự động xác nhận sau thời hạn."
        ].join(" "),
        shift_names: null,
        start_date: fromDate || null,
        end_date: toDate || fromDate || null,
        total_days: 1,
        href
    }]);

    if (created > 0) notifyShiftNotificationsChanged();
    return created;
};

/**
 * Báo cho admin khi hệ thống tự động xác nhận kết quả đơn nghỉ / giải trình
 * do nhân viên không phản hồi trong thời hạn.
 */
export const notifyEmployeeAutoConfirmed = async ({
    employeeId,
    employeeName = "",
    employeeCode = "",
    requestCode = "",
    requestType = "leave",
    fromDate = "",
    toDate = "",
    note = "",
    href = "/admin/requests?tab=list"
} = {}) => {
    const id = Number(employeeId);
    if (!Number.isSafeInteger(id) || id <= 0) return 0;

    const typeLabels = { leave: "đơn nghỉ", explanation: "đơn giải trình" };
    const typeLabel = typeLabels[requestType] || "đơn";
    const name = [employeeName, employeeCode ? `(${employeeCode})` : ""].filter(Boolean).join(" ").trim() || "Nhân viên";
    const range = fromDate && toDate && fromDate !== toDate
        ? ` từ ${formatDateVN(fromDate)} đến ${formatDateVN(toDate)}`
        : fromDate ? ` ngày ${formatDateVN(fromDate)}` : "";
    const created = await createNotifications([{
        employee_id: id,
        batch_key: `request-auto-confirm:${requestCode || id}`.slice(0, 120),
        kind: "request_response",
        title: `Hệ thống tự động xác nhận ${typeLabel}`,
        message: [
            `${name} không phản hồi${requestCode ? ` đơn ${requestCode}` : ""} (${typeLabel}${range ? ` ${range}` : ""}) trong thời hạn.`,
            note || "Hệ thống đã tự động xác nhận và giữ nguyên kết quả đã áp dụng."
        ].join(" "),
        shift_names: null,
        start_date: fromDate || null,
        end_date: toDate || fromDate || null,
        total_days: 1,
        href
    }]);

    if (created > 0) notifyShiftNotificationsChanged();
    return created;
};

/**
 * Báo cho admin khi nhân viên huỷ đơn công tác / tăng ca đang chờ xác nhận.
 */
export const notifyEmployeeCancelledRequest = async ({
    employeeId,
    employeeName = "",
    employeeCode = "",
    requestCode = "",
    requestType = "business_trip",
    fromDate = "",
    toDate = "",
    note = "",
    href = "/admin/requests?tab=list"
} = {}) => {
    const id = Number(employeeId);
    if (!Number.isSafeInteger(id) || id <= 0) return 0;

    const typeLabels = { business_trip: "đơn công tác", overtime: "đơn tăng ca" };
    const typeLabel = typeLabels[requestType] || "đơn";
    const name = [employeeName, employeeCode ? `(${employeeCode})` : ""].filter(Boolean).join(" ").trim() || "Nhân viên";
    const range = fromDate && toDate && fromDate !== toDate
        ? ` từ ${formatDateVN(fromDate)} đến ${formatDateVN(toDate)}`
        : fromDate ? ` ngày ${formatDateVN(fromDate)}` : "";
    const created = await createNotifications([{
        employee_id: id,
        batch_key: `request-cancel:${requestCode || id}`.slice(0, 120),
        kind: "request_response",
        title: `Nhân viên đã huỷ ${typeLabel}`,
        message: [
            `${name} đã huỷ${requestCode ? ` đơn ${requestCode}` : ` ${typeLabel}`}${range ? ` (${range.trim()})` : ""} trước khi xác nhận.`,
            note ? `Ghi chú: ${note}` : "Đơn chưa có hiệu lực nên không thay đổi dữ liệu chấm công."
        ].join(" "),
        shift_names: null,
        start_date: fromDate || null,
        end_date: toDate || fromDate || null,
        total_days: 1,
        href
    }]);

    if (created > 0) notifyShiftNotificationsChanged();
    return created;
};

/**
 * Thông báo cho nhân viên khi đơn nghỉ được duyệt:
 * cập nhật thời gian nghỉ kèm lý do và các ngày làm bù tự động.
 */
export const notifyLeaveApproved = async ({
    employeeId,
    requestCode = "",
    categoryLabel = "Nghỉ phép",
    reason = "",
    leaveDates = [],
    makeupDays = [],
    autoFullAttendance = false,
    noAttendance = false,
    href = "/requests/tracking"
} = {}) => {
    const id = Number(employeeId);
    if (!Number.isSafeInteger(id) || id <= 0) return 0;

    const uniqueLeaveDates = [...new Set((leaveDates || []).filter(Boolean))].sort();
    const makeups = (makeupDays || [])
        .filter((day) => day && day.makeup_date)
        .sort((left, right) => String(left.makeup_date).localeCompare(String(right.makeup_date)));

    const leaveLabel = uniqueLeaveDates.map(formatDateVN).join(", ");
    const makeupLabel = makeups.map((day) => {
        const shift = day.shift_name ? ` (${day.shift_name})` : "";
        return `${formatDateVN(day.makeup_date)}${shift}`;
    }).join(", ");

    const parts = [];
    parts.push(requestCode ? `Đơn ${requestCode} đã được duyệt.` : "Đơn nghỉ của bạn đã được duyệt.");
    if (uniqueLeaveDates.length) {
        const reasonText = reason ? `: ${reason}` : "";
        parts.push(`Bạn nghỉ ${uniqueLeaveDates.length} ngày (${leaveLabel}) - ${categoryLabel}${reasonText}.`);
    }
    if (makeups.length) {
        parts.push(`Lịch làm bù ${makeups.length} ngày: ${makeupLabel}.`);
    } else if (noAttendance) {
        parts.push(`Lịch nghỉ đã cập nhật vào bảng công; ${uniqueLeaveDates.length || ""} ngày nghỉ không lương không được chấm công và không tính công.`.trim());
    } else if (autoFullAttendance) {
        parts.push(`Lịch nghỉ đã cập nhật vào bảng công; ${uniqueLeaveDates.length || ""} ngày nghỉ được tính công đầy đủ, không cần làm bù.`.trim());
    } else {
        parts.push("Đơn nghỉ không cần bố trí ngày làm bù.");
    }
    parts.push("Vui lòng vào mục Đơn nghỉ để xác nhận kết quả, hoặc từ chối nếu không đồng ý (hệ thống sẽ hoàn tác lịch nghỉ/công đã ghi nhận).");

    const shiftNames = [...new Set(makeups.map((day) => day.shift_name).filter(Boolean))].join(", ");
    const startDate = uniqueLeaveDates[0] || makeups[0]?.makeup_date || null;
    const endDate = makeups.length
        ? makeups[makeups.length - 1].makeup_date
        : (uniqueLeaveDates[uniqueLeaveDates.length - 1] || null);

    const created = await createNotifications([{
        employee_id: id,
        batch_key: `leave:${requestCode || id}`.slice(0, 120),
        kind: "leave",
        title: makeups.length ? "Lịch nghỉ & làm bù đã cập nhật" : "Lịch nghỉ đã cập nhật",
        message: parts.join(" "),
        shift_names: shiftNames,
        start_date: startDate,
        end_date: endDate,
        total_days: makeups.length || uniqueLeaveDates.length || 1,
        href
    }]);

    if (created > 0) notifyShiftNotificationsChanged();
    return created;
};

/**
 * Thông báo cho nhân viên khi đơn giải trình đi muộn được duyệt:
 * phải ở lại thêm N phút so với giờ kết thúc ca cũ.
 * Chấm công vẫn ghi nhận đi muộn, nhưng nếu ở lại đủ thì ngày công được tính đủ.
 */
export const notifyLateMakeupApproved = async ({
    employeeId,
    requestCode = "",
    workDate = "",
    minutes = 0,
    shiftName = "",
    shiftCode = "",
    originalEnd = "",
    adjustedEnd = "",
    href = "/requests/tracking"
} = {}) => {
    const id = Number(employeeId);
    const lateMinutes = Math.max(0, Math.round(Number(minutes) || 0));
    if (!Number.isSafeInteger(id) || id <= 0 || lateMinutes <= 0 || !workDate) return 0;

    const shiftLabel = [shiftName, shiftCode ? `(${shiftCode})` : ""].filter(Boolean).join(" ").trim();
    const parts = [
        requestCode ? `Đơn giải trình ${requestCode} đã được duyệt.` : "Đơn giải trình đi muộn của bạn đã được duyệt.",
        `Bạn đi muộn ${lateMinutes} phút ngày ${formatDateVN(workDate)}${shiftLabel ? ` (${shiftLabel})` : ""}.`,
        `Vui lòng ở lại thêm ${lateMinutes} phút để bù giờ. Giờ kết thúc ca mới: ${adjustedEnd}${originalEnd ? ` (thay vì ${originalEnd})` : ""}.`,
        "Chấm công vẫn ghi nhận đi muộn, nhưng nếu bạn ở lại bù đủ thì ngày công được tính đầy đủ.",
        "Vui lòng vào mục Giải trình để xác nhận kết quả, hoặc từ chối nếu không đồng ý (hệ thống sẽ hoàn tác thời gian bù đã ghi nhận)."
    ];

    const created = await createNotifications([{
        employee_id: id,
        batch_key: `late-makeup:${requestCode || id}:${workDate}`.slice(0, 120),
        kind: "late_makeup",
        title: "Cập nhật giờ làm bù đi muộn",
        message: parts.join(" "),
        shift_names: shiftLabel || null,
        start_date: workDate,
        end_date: workDate,
        total_days: 1,
        href
    }]);

    if (created > 0) notifyShiftNotificationsChanged();
    return created;
};

/**
 * Thông báo cho nhân viên khi đơn giải trình về sớm được duyệt.
 * Nhân viên phải ở lại cuối ca hoặc đến sớm ngày làm kế tiếp để bù N phút.
 * Ngày về sớm vẫn được tính đủ công.
 */
export const notifyEarlyMakeupApproved = async ({
    employeeId,
    requestCode = "",
    workDate = "",
    minutes = 0,
    mode = "next_day_start",
    makeupDate = "",
    shiftName = "",
    shiftCode = "",
    originalEnd = "",
    adjustedEnd = "",
    nextShiftName = "",
    nextShiftCode = "",
    originalStart = "",
    adjustedStart = "",
    href = "/requests/tracking"
} = {}) => {
    const id = Number(employeeId);
    const earlyMinutes = Math.max(0, Math.round(Number(minutes) || 0));
    if (!Number.isSafeInteger(id) || id <= 0 || earlyMinutes <= 0 || !workDate) return 0;

    const shiftLabel = [shiftName, shiftCode ? `(${shiftCode})` : ""].filter(Boolean).join(" ").trim();
    const isEndOfDay = mode === "end_of_day";
    const parts = [
        requestCode ? `Đơn giải trình ${requestCode} đã được duyệt.` : "Đơn giải trình về sớm của bạn đã được duyệt.",
        `Bạn về sớm ${earlyMinutes} phút ngày ${formatDateVN(workDate)}${shiftLabel ? ` (${shiftLabel})` : ""}.`
    ];

    if (isEndOfDay) {
        parts.push(`Vui lòng ở lại thêm ${earlyMinutes} phút để bù giờ. Giờ kết thúc ca mới: ${adjustedEnd}${originalEnd ? ` (thay vì ${originalEnd})` : ""}.`);
    } else {
        const targetLabel = [nextShiftName, nextShiftCode ? `(${nextShiftCode})` : ""].filter(Boolean).join(" ").trim();
        parts.push(`Vui lòng đến sớm ${earlyMinutes} phút vào ngày làm kế tiếp ${formatDateVN(makeupDate)}${targetLabel ? ` (${targetLabel})` : ""} để bù giờ. Giờ bắt đầu mới: ${adjustedStart}${originalStart ? ` (thay vì ${originalStart})` : ""}.`);
    }
    parts.push("Chấm công vẫn ghi nhận về sớm, nhưng ngày về sớm được tính đủ công khi bạn hoàn thành thời gian bù.");
    parts.push("Vui lòng vào mục Giải trình để xác nhận kết quả, hoặc từ chối nếu không đồng ý (hệ thống sẽ hoàn tác thời gian bù đã ghi nhận).");

    const created = await createNotifications([{
        employee_id: id,
        batch_key: `early-makeup:${requestCode || id}:${workDate}`.slice(0, 120),
        kind: "early_makeup",
        title: "Cập nhật giờ làm bù về sớm",
        message: parts.join(" "),
        shift_names: shiftLabel || null,
        start_date: workDate,
        end_date: makeupDate || workDate,
        total_days: 1,
        href
    }]);

    if (created > 0) notifyShiftNotificationsChanged();
    return created;
};
