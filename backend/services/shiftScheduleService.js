import { db } from "../config/db.js";
import { getWeeklyRestWeekday } from "../utils/weeklyRestDay.js";
import { getTotalMinutes as getLateMakeupTotalMinutes } from "../models/LateMakeupModel.js";
import { getDayAdjustment as getEarlyMakeupDayAdjustment } from "../models/EarlyMakeupModel.js";

/**
 * Tiện ích tích hợp lịch phân ca vào chức năng chấm công.
 * Không thay đổi bảng/controller chấm công hiện tại, chỉ cung cấp
 * các hàm truy vấn để nơi khác có thể tái sử dụng.
 */

const toMinutes = (time) => {
    if (!time) return null;

    const [hour, minute] = String(time).split(":").map(Number);
    return hour * 60 + minute;
};

// Chuyển ngày dạng YYYY-MM-DD sang thứ theo chuẩn ISO (1 = Thứ 2, 7 = Chủ nhật)
const getIsoWeekday = (dateString) => {
    const date = new Date(`${dateString}T00:00:00Z`);
    const day = date.getUTCDay();
    return day === 0 ? 7 : day;
};

const toDateObject = (value) => {
    if (!value) return null;
    if (value instanceof Date) return value;

    const normalized = String(value).replace("T", " ").slice(0, 19);
    const date = new Date(normalized.replace(" ", "T"));

    return Number.isNaN(date.getTime()) ? null : date;
};

const getTimeInMinutes = (dateObject) => {
    if (!dateObject) return null;
    return dateObject.getHours() * 60 + dateObject.getMinutes();
};

const overlapMinutes = (rangeStart, rangeEnd, partStart, partEnd) => {
    const start = Math.max(rangeStart, partStart);
    const end = Math.min(rangeEnd, partEnd);
    return Math.max(0, end - start);
};

const minutesToTime = (minutes) => {
    if (minutes === null || minutes === undefined || !Number.isFinite(Number(minutes))) return null;
    const safe = Math.max(0, Math.min(Math.round(Number(minutes)), 23 * 60 + 59));
    return `${String(Math.floor(safe / 60)).padStart(2, "0")}:${String(safe % 60).padStart(2, "0")}`;
};

const normalizeRuleMinutes = (value, max = 480) => {
    const number = Math.round(Number(value) || 0);
    return Math.max(0, Math.min(number, max));
};

const normalizeRoundingMinutes = (value) => {
    const number = Number(value);
    return [0, 5, 10, 15, 30].includes(number) ? number : 0;
};

const isConfiguredGrace = (value) =>
    value !== null && value !== undefined && String(value).trim() !== "";

const resolveGrace = (value, fallback) => {
    if (!isConfiguredGrace(value)) return fallback;
    return normalizeRuleMinutes(value, 120);
};

// Quy định chấm công: làm tròn lên theo đơn vị phút đã chọn.
// roundToMinutes = 0 nghĩa là giữ nguyên số phút thực tế.
const roundUpMinutes = (value, step) => {
    if (!step || value <= 0) return Math.max(0, Number(value) || 0);
    return Math.ceil(value / step) * step;
};

/**
 * Lấy ca làm việc đang có hiệu lực của một nhân viên trong một ngày.
 */
const getEmployeeIdentity = async (employeeId) => {
    if (!employeeId) return null;
    const [rows] = await db.execute(
        "SELECT id, employee_code, weekly_rest_weekday FROM employees WHERE id = ? LIMIT 1",
        [employeeId]
    );
    return rows[0] || null;
};

export const getShiftForDate = async (employeeId, workDate) => {
    const [rows] = await db.execute(
        `SELECT a.id AS assignment_id,
                DATE_FORMAT(a.start_date, '%Y-%m-%d') AS start_date,
                DATE_FORMAT(a.end_date, '%Y-%m-%d') AS end_date,
                s.id AS shift_id,
                s.shift_code,
                s.shift_name,
                TIME_FORMAT(s.morning_start, '%H:%i') AS morning_start,
                TIME_FORMAT(s.morning_end, '%H:%i') AS morning_end,
                TIME_FORMAT(s.afternoon_start, '%H:%i') AS afternoon_start,
                TIME_FORMAT(s.afternoon_end, '%H:%i') AS afternoon_end,
                (SELECT GROUP_CONCAT(sw.weekday ORDER BY sw.weekday)
                   FROM shift_workdays sw
                  WHERE sw.shift_id = s.id) AS workdays,
                EXISTS (
                    SELECT 1 FROM leave_makeup_days m
                     WHERE m.employee_id = a.employee_id
                       AND m.makeup_date = ?
                ) AS is_makeup
           FROM employee_shift_assignments a
           INNER JOIN work_shifts s ON s.id = a.shift_id AND s.status = 1
          WHERE a.employee_id = ?
            AND a.status = 'active'
            AND ? BETWEEN a.start_date AND a.end_date
          ORDER BY a.start_date DESC, a.id DESC
          LIMIT 1`,
        [workDate, employeeId, workDate]
    );

    if (rows.length === 0) return null;

    const row = rows[0];

    return {
        ...row,
        is_makeup: Boolean(row.is_makeup),
        workdays: row.workdays
            ? String(row.workdays).split(",").map(Number)
            : []
    };
};

export const getShiftSchedulesForEmployeesOnDate = async (employeeIds, workDate) => {
    const uniqueEmployeeIds = [...new Set(employeeIds)];
    if (uniqueEmployeeIds.length === 0) return new Map();

    const placeholders = uniqueEmployeeIds.map(() => "?").join(", ");
    const [rows] = await db.execute(
        `SELECT a.employee_id,
                a.id AS assignment_id,
                a.start_date,
                a.end_date,
                s.id AS shift_id,
                s.shift_code,
                s.shift_name,
                TIME_FORMAT(s.morning_start, '%H:%i') AS morning_start,
                TIME_FORMAT(s.morning_end, '%H:%i') AS morning_end,
                TIME_FORMAT(s.afternoon_start, '%H:%i') AS afternoon_start,
                TIME_FORMAT(s.afternoon_end, '%H:%i') AS afternoon_end,
                sw.weekday,
                EXISTS (
                    SELECT 1 FROM leave_makeup_days m
                     WHERE m.employee_id = a.employee_id
                       AND m.makeup_date = ?
                ) AS is_makeup
           FROM employee_shift_assignments a
           INNER JOIN work_shifts s ON s.id = a.shift_id AND s.status = 1
           LEFT JOIN shift_workdays sw ON sw.shift_id = s.id
          WHERE a.employee_id IN (${placeholders})
            AND a.status = 'active'
            AND ? BETWEEN a.start_date AND a.end_date
          ORDER BY a.employee_id ASC, a.start_date DESC, a.id DESC, sw.weekday ASC`,
        [workDate, ...uniqueEmployeeIds, workDate]
    );

    const shiftsByEmployee = new Map();

    for (const row of rows) {
        let shift = shiftsByEmployee.get(row.employee_id);

        if (!shift) {
            shift = {
                assignment_id: row.assignment_id,
                start_date: row.start_date,
                end_date: row.end_date,
                shift_id: row.shift_id,
                shift_code: row.shift_code,
                shift_name: row.shift_name,
                morning_start: row.morning_start,
                morning_end: row.morning_end,
                afternoon_start: row.afternoon_start,
                afternoon_end: row.afternoon_end,
                is_makeup: Boolean(row.is_makeup),
                workdays: []
            };
            shiftsByEmployee.set(row.employee_id, shift);
        }

        if (shift.assignment_id === row.assignment_id && row.weekday !== null) {
            shift.workdays.push(Number(row.weekday));
        }
    }

    return shiftsByEmployee;
};

export const getShiftSchedulesForEmployeeRange = async (employeeId, fromDate, toDate) => {
    const [rows] = await db.execute(
        `SELECT a.id AS assignment_id,
                DATE_FORMAT(a.start_date, '%Y-%m-%d') AS start_date,
                DATE_FORMAT(a.end_date, '%Y-%m-%d') AS end_date,
                s.id AS shift_id,
                s.shift_code,
                s.shift_name,
                TIME_FORMAT(s.morning_start, '%H:%i') AS morning_start,
                TIME_FORMAT(s.morning_end, '%H:%i') AS morning_end,
                TIME_FORMAT(s.afternoon_start, '%H:%i') AS afternoon_start,
                TIME_FORMAT(s.afternoon_end, '%H:%i') AS afternoon_end,
                sw.weekday
           FROM employee_shift_assignments a
           INNER JOIN work_shifts s ON s.id = a.shift_id AND s.status = 1
           LEFT JOIN shift_workdays sw ON sw.shift_id = s.id
          WHERE a.employee_id = ?
            AND a.status = 'active'
            AND a.start_date <= ?
            AND a.end_date >= ?
          ORDER BY a.start_date DESC, a.id DESC, sw.weekday ASC`,
        [employeeId, toDate, fromDate]
    );
    const schedules = new Map();
    for (const row of rows) {
        let schedule = schedules.get(row.assignment_id);
        if (!schedule) {
            schedule = {
                assignment_id: row.assignment_id,
                start_date: row.start_date,
                end_date: row.end_date,
                shift_id: row.shift_id,
                shift_code: row.shift_code,
                shift_name: row.shift_name,
                morning_start: row.morning_start,
                morning_end: row.morning_end,
                afternoon_start: row.afternoon_start,
                afternoon_end: row.afternoon_end,
                workdays: []
            };
            schedules.set(row.assignment_id, schedule);
        }
        if (row.weekday !== null) schedule.workdays.push(Number(row.weekday));
    }
    return [...schedules.values()];
};

export const buildAttendanceSchedule = (shift, workDate, employee = null) => {
    const weekday = getIsoWeekday(workDate);
    // Ngày làm bù được coi là ngày làm việc, kể cả khi rơi vào ngày nghỉ hằng tuần.
    const isMakeup = Boolean(shift && shift.is_makeup);
    const isWeeklyRestDay = employee && !isMakeup
        ? weekday === getWeeklyRestWeekday(employee)
        : false;

    if (!shift) {
        return {
            assigned: false,
            isWorkingDay: !isWeeklyRestDay,
            isWeeklyRestDay,
            isMakeup: false,
            weekday,
            shift: null
        };
    }

    // Có phân ca thì coi là ngày làm việc, trừ ngày nghỉ hằng tuần của nhân viên.
    return {
        assigned: true,
        isWorkingDay: !isWeeklyRestDay,
        isWeeklyRestDay,
        isMakeup,
        weekday,
        shift
    };
};

/**
 * Kiểm tra một ngày có phải ngày làm việc theo lịch phân ca hay không.
 */
export const isWorkingDay = async (employeeId, workDate) => {
    const [shift, employee] = await Promise.all([
        getShiftForDate(employeeId, workDate),
        getEmployeeIdentity(employeeId)
    ]);
    return buildAttendanceSchedule(shift, workDate, employee);
};

/**
 * Đánh giá một bản ghi chấm công dựa trên ca được phân.
 * Trả về giờ vào/ra dự kiến, số phút đi muộn, về sớm và thời gian làm việc thực tế.
 */
export const evaluateAttendance = async ({
    employeeId,
    workDate,
    checkIn = null,
    checkOut = null,
    schedule: suppliedSchedule = null,
    lateMakeupMinutes = null,
    earlyMakeup = null,
    lateGraceMinutes = 0,
    earlyLeaveGraceMinutes = 0,
    absentAfterLateMinutes = 0,
    minimumWorkMinutes = 0,
    roundToMinutes = 0,
    morningLateGraceMinutes = null,
    afternoonLateGraceMinutes = null
}) => {
    const normalizedLateGrace = normalizeRuleMinutes(lateGraceMinutes, 120);
    const normalizedEarlyGrace = normalizeRuleMinutes(earlyLeaveGraceMinutes, 120);
    const normalizedAbsentAfterLate = normalizeRuleMinutes(absentAfterLateMinutes);
    const normalizedMinimumWork = normalizeRuleMinutes(minimumWorkMinutes);
    const normalizedRounding = normalizeRoundingMinutes(roundToMinutes);
    const schedule = suppliedSchedule || await isWorkingDay(employeeId, workDate);
    const shift = schedule.shift;

    if (!shift) {
        return {
            ...schedule,
            expectedStart: null,
            baseExpectedStart: null,
            expectedEnd: null,
            baseExpectedEnd: null,
            lateMakeupMinutes: 0,
            earlyMakeupMinutes: 0,
            earlyMakeupStartMinutes: 0,
            earlyMakeupMode: null,
            earlyMakeupCovered: false,
            earlyMakeupTargetDate: null,
            earlyMakeupSourceDate: null,
            isLate: false,
            lateMinutes: 0,
            isEarlyLeave: false,
            earlyLeaveMinutes: 0,
            workMinutes: 0,
            creditedWorkMinutes: 0,
            suggestedStatus: "no_shift"
        };
    }

    const baseExpectedStart = shift.morning_start;
    const baseExpectedEnd = shift.afternoon_end;

    // Điều chỉnh bù về sớm đã được duyệt cho ngày này (khi đang duyệt đơn) hoặc
    // tra sẵn theo lô (khi tải bảng chấm công) hoặc tự tra trong DB.
    const resolvedEarly = earlyMakeup || await getEarlyMakeupDayAdjustment(employeeId, workDate);
    const earlyEndMinutes = Math.max(0, Number(resolvedEarly?.endMinutes) || 0);
    const earlyCreditMinutes = Math.max(0, Number(resolvedEarly?.creditMinutes) || 0);
    const earlyAdjustedStart = resolvedEarly?.adjustedStart || null;
    const earlyAdjustedEnd = resolvedEarly?.adjustedEnd || null;
    const earlyTargetDate = resolvedEarly?.makeupDate || null;
    const earlySourceDate = resolvedEarly?.sourceDate || null;
    // Ngày phát sinh về sớm (được bù) — dù bù cuối ngày hay đầu ngày kế tiếp.
    const isEarlyMakeupDay = earlyEndMinutes > 0 || earlyCreditMinutes > 0;
    const earlyMakeupMode = earlyCreditMinutes > 0
        ? "next_day_start"
        : earlyEndMinutes > 0
            ? "end_of_day"
            : null;

    const earlyBase = {
        baseExpectedStart,
        baseExpectedEnd,
        earlyMakeupMode,
        earlyMakeupCovered: isEarlyMakeupDay,
        earlyMakeupTargetDate: earlyTargetDate,
        earlyMakeupSourceDate: earlySourceDate,
        earlyMakeupAdjustedStart: earlyAdjustedStart,
        earlyMakeupAdjustedEnd: earlyAdjustedEnd,
        earlyMakeupMinutes: earlyEndMinutes + earlyCreditMinutes
    };

    if (!schedule.isWorkingDay) {
        return {
            ...schedule,
            ...earlyBase,
            expectedStart: earlyAdjustedStart || baseExpectedStart,
            expectedEnd: baseExpectedEnd,
            lateMakeupMinutes: 0,
            earlyMakeupStartMinutes: 0,
            isLate: false,
            lateMinutes: 0,
            isEarlyLeave: false,
            earlyLeaveMinutes: 0,
            workMinutes: 0,
            creditedWorkMinutes: 0,
            suggestedStatus: "day_off"
        };
    }

    // Bù giờ đi muộn: ca của ngày được kéo dài thêm số phút admin đã duyệt.
    // Nhờ vậy phần thời gian ở lại bù vẫn được tính công và không bị coi là về sớm.
    const resolvedMakeup = lateMakeupMinutes === null || lateMakeupMinutes === undefined
        ? await getLateMakeupTotalMinutes(employeeId, workDate)
        : Number(lateMakeupMinutes);
    const baseEndMinutes = toMinutes(baseExpectedEnd);
    let appliedMakeupMinutes = 0;
    let effectiveEndMinutes = baseEndMinutes;
    if (baseEndMinutes !== null && Number.isFinite(resolvedMakeup) && resolvedMakeup > 0) {
        appliedMakeupMinutes = Math.max(0, Math.min(resolvedMakeup, 23 * 60 + 59 - baseEndMinutes));
        effectiveEndMinutes = baseEndMinutes + appliedMakeupMinutes;
    }

    // Bù về sớm dạng ở lại cuối ca: cộng thêm vào giờ kết thúc ca.
    let appliedEarlyEndMinutes = 0;
    if (baseEndMinutes !== null && earlyEndMinutes > 0) {
        const remaining = Math.max(0, 23 * 60 + 59 - (effectiveEndMinutes ?? baseEndMinutes));
        appliedEarlyEndMinutes = Math.min(earlyEndMinutes, remaining);
        effectiveEndMinutes = (effectiveEndMinutes ?? baseEndMinutes) + appliedEarlyEndMinutes;
    }
    const effectiveExpectedEnd = effectiveEndMinutes === null
        ? baseExpectedEnd
        : minutesToTime(effectiveEndMinutes);

    // Bù về sớm dạng đến sớm ngày làm kế tiếp: đẩy giờ bắt đầu của ngày được bù sớm hơn.
    const nominalStartMinutes = toMinutes(baseExpectedStart);
    const appliedStartMinutes = toMinutes(earlyAdjustedStart);
    let appliedEarlyStartMinutes = 0;
    let effectiveStartMinutes = nominalStartMinutes;
    if (nominalStartMinutes !== null && appliedStartMinutes !== null && appliedStartMinutes < nominalStartMinutes) {
        appliedEarlyStartMinutes = nominalStartMinutes - appliedStartMinutes;
        effectiveStartMinutes = appliedStartMinutes;
    }
    const effectiveExpectedStart = effectiveStartMinutes === null
        ? baseExpectedStart
        : minutesToTime(effectiveStartMinutes);

    const checkInDate = toDateObject(checkIn);
    const checkOutDate = toDateObject(checkOut);

    if (!checkInDate) {
        return {
            ...schedule,
            ...earlyBase,
            expectedStart: effectiveExpectedStart,
            expectedEnd: effectiveExpectedEnd,
            lateMakeupMinutes: appliedMakeupMinutes,
            earlyMakeupMinutes: appliedEarlyEndMinutes + earlyCreditMinutes,
            earlyMakeupStartMinutes: appliedEarlyStartMinutes,
            isLate: false,
            lateMinutes: 0,
            isEarlyLeave: false,
            earlyLeaveMinutes: 0,
            workMinutes: 0,
            creditedWorkMinutes: 0,
            suggestedStatus: "absent"
        };
    }

    const checkInMinutes = getTimeInMinutes(checkInDate);
    const checkOutMinutes = checkOutDate ? getTimeInMinutes(checkOutDate) : null;

    const startMinutes = effectiveStartMinutes;
    const morningEndMinutes = toMinutes(shift.morning_end);
    const afternoonStartMinutes = toMinutes(shift.afternoon_start);
    const endMinutes = effectiveEndMinutes;

    // Thiết lập thời gian đi muộn riêng cho từng buổi.
    // - Có cấu hình chiều + check-in sau khi tan ca sáng: tính muộn từ giờ vào chiều.
    // - Các trường hợp còn lại giữ nguyên cách tính từ giờ vào ca sáng.
    const morningGraceConfigured = isConfiguredGrace(morningLateGraceMinutes);
    const afternoonGraceConfigured = isConfiguredGrace(afternoonLateGraceMinutes);
    const morningGrace = resolveGrace(morningLateGraceMinutes, normalizedLateGrace);
    const afternoonGrace = resolveGrace(afternoonLateGraceMinutes, normalizedLateGrace);

    let lateBasisStartMinutes = startMinutes;
    let effectiveLateGrace = morningGrace;
    let lateGraceScope = "morning";

    if (
        afternoonGraceConfigured
        && afternoonStartMinutes !== null
        && morningEndMinutes !== null
        && checkInMinutes > morningEndMinutes
    ) {
        lateBasisStartMinutes = afternoonStartMinutes;
        effectiveLateGrace = afternoonGrace;
        lateGraceScope = "afternoon";
    }

    const rawLateMinutes = Math.max(0, checkInMinutes - lateBasisStartMinutes);
    const lateMinutes = roundUpMinutes(
        Math.max(0, rawLateMinutes - effectiveLateGrace),
        normalizedRounding
    );
    // Ghi nhận về sớm theo giờ kết thúc gốc của ca để vẫn phản ánh đúng thực tế.
    const rawEarlyLeaveMinutes = checkOutMinutes === null || baseEndMinutes === null
        ? 0
        : Math.max(0, baseEndMinutes - checkOutMinutes);
    const earlyLeaveMinutes = roundUpMinutes(
        Math.max(0, rawEarlyLeaveMinutes - normalizedEarlyGrace),
        normalizedRounding
    );

    let workMinutes = 0;

    if (checkOutMinutes !== null && checkOutMinutes > checkInMinutes) {
        workMinutes += overlapMinutes(
            checkInMinutes,
            checkOutMinutes,
            startMinutes,
            morningEndMinutes
        );
        workMinutes += overlapMinutes(
            checkInMinutes,
            checkOutMinutes,
            afternoonStartMinutes,
            endMinutes
        );
    }

    // Ngày về sớm đã duyệt bù vẫn được tính đủ công dù giờ ra thực tế ngắn hơn ca.
    const fullShiftMinutes = (() => {
        if (nominalStartMinutes === null || baseEndMinutes === null) return 0;
        let total = 0;
        if (morningEndMinutes !== null) {
            total += overlapMinutes(nominalStartMinutes, baseEndMinutes, nominalStartMinutes, morningEndMinutes);
        }
        if (afternoonStartMinutes !== null) {
            total += overlapMinutes(nominalStartMinutes, baseEndMinutes, afternoonStartMinutes, baseEndMinutes);
        }
        return total;
    })();
    const creditedWorkMinutes = isEarlyMakeupDay
        ? Math.max(workMinutes, fullShiftMinutes)
        : workMinutes;

    let suggestedStatus = "present";

    if (lateMinutes > 0 && earlyLeaveMinutes > 0) {
        suggestedStatus = "late_and_early_leave";
    } else if (lateMinutes > 0) {
        suggestedStatus = "late";
    } else if (earlyLeaveMinutes > 0) {
        suggestedStatus = "early_leave";
    }

    let absenceReason = null;
    if (normalizedAbsentAfterLate > 0 && rawLateMinutes > normalizedAbsentAfterLate) {
        suggestedStatus = "absent";
        absenceReason = "late_threshold";
    } else if (normalizedMinimumWork > 0 && creditedWorkMinutes < normalizedMinimumWork) {
        suggestedStatus = "absent";
        absenceReason = "minimum_work";
    }

    return {
        ...schedule,
        ...earlyBase,
        expectedStart: effectiveExpectedStart,
        expectedEnd: effectiveExpectedEnd,
        lateMakeupMinutes: appliedMakeupMinutes,
        earlyMakeupMinutes: appliedEarlyEndMinutes + earlyCreditMinutes,
        earlyMakeupStartMinutes: appliedEarlyStartMinutes,
        isLate: lateMinutes > 0,
        lateMinutes,
        rawLateMinutes,
        lateGraceMinutes: effectiveLateGrace,
        globalLateGraceMinutes: normalizedLateGrace,
        morningLateGraceMinutes: morningGrace,
        afternoonLateGraceMinutes: afternoonGrace,
        lateGraceScope,
        lateBasisStartMinutes,
        isEarlyLeave: earlyLeaveMinutes > 0,
        earlyLeaveMinutes,
        rawEarlyLeaveMinutes,
        earlyLeaveGraceMinutes: normalizedEarlyGrace,
        absentAfterLateMinutes: normalizedAbsentAfterLate,
        minimumWorkMinutes: normalizedMinimumWork,
        roundToMinutes: normalizedRounding,
        absenceReason,
        workMinutes,
        creditedWorkMinutes,
        suggestedStatus
    };
};
