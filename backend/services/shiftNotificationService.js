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

    const shiftNames = [...new Set(makeups.map((day) => day.shift_name).filter(Boolean))].join(", ");
    const startDate = uniqueLeaveDates[0] || makeups[0]?.makeup_date || null;
    const endDate = makeups.length
        ? makeups[makeups.length - 1].makeup_date
        : (uniqueLeaveDates[uniqueLeaveDates.length - 1] || null);

    const created = await createNotifications([{
        employee_id: id,
        batch_key: `leave:${requestCode || id}:${Date.now()}`.slice(0, 120),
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
