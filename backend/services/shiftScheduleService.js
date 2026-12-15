import { db } from "../config/db.js";

// Tiện ích dùng chung cho lịch phân ca: tuần/tháng, ma trận lịch, gom nhóm phân ca và tự động xoay ca.
// Không phụ thuộc UI để có thể dùng lại ở controller và API JSON.

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export const WEEKDAY_LABELS = {
    1: "Thứ 2",
    2: "Thứ 3",
    3: "Thứ 4",
    4: "Thứ 5",
    5: "Thứ 6",
    6: "Thứ 7",
    7: "Chủ nhật"
};

const pad = (value) => String(value).padStart(2, "0");

export const formatDate = (date) => (
    `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`
);

export const parseDate = (value) => {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || "").trim());
    if (!match) return null;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCFullYear() !== year || date.getUTCMonth() + 1 !== month || date.getUTCDate() !== day) {
        return null;
    }
    return date;
};

export const addDays = (date, amount) => new Date(date.getTime() + amount * MS_PER_DAY);

export const todayString = () => {
    const now = new Date();
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
};

export const weekdayOf = (date) => date.getUTCDay() || 7;

export const startOfWeek = (date) => addDays(date, -(weekdayOf(date) - 1));

export const getWeekInfo = (dateString) => {
    const today = parseDate(todayString());
    const selected = parseDate(dateString) || today || startOfWeek(new Date(Date.UTC(2026, 0, 1)));
    const weekStart = startOfWeek(selected);
    const weekEnd = addDays(weekStart, 6);

    const days = Array.from({ length: 7 }, (_, index) => {
        const date = addDays(weekStart, index);
        const weekday = weekdayOf(date);
        return {
            dateStr: formatDate(date),
            weekdayLabel: WEEKDAY_LABELS[weekday],
            dayNumber: date.getUTCDate(),
            monthNumber: date.getUTCMonth() + 1,
            isToday: formatDate(date) === todayString(),
            isWeekend: weekday >= 6
        };
    });

    return {
        selectedDate: formatDate(selected),
        weekStart: formatDate(weekStart),
        weekEnd: formatDate(weekEnd),
        prevWeekDate: formatDate(addDays(weekStart, -7)),
        nextWeekDate: formatDate(addDays(weekStart, 7)),
        days
    };
};

const normalizeWorkdays = (assignment) => {
    if (Array.isArray(assignment.workdays)) return assignment.workdays.map(Number);
    if (typeof assignment.workdays === "string" && assignment.workdays) {
        return assignment.workdays.split(",").map(Number).filter(Boolean);
    }
    return [];
};

const normalizeRestWeekday = (employee) => {
    const value = Number(employee?.weeklyRestWeekday);
    return Number.isInteger(value) && value >= 1 && value <= 7 ? value : 7;
};

const buildWorkCell = (assignment, dateStr, weekday) => {
    const morningStart = assignment.morning_start || "";
    const morningEnd = assignment.morning_end || "";
    const afternoonStart = assignment.afternoon_start || "";
    const afternoonEnd = assignment.afternoon_end || "";
    const timeFormatted = [morningStart, morningEnd, afternoonStart, afternoonEnd].filter(Boolean).join(" | ");

    return {
        type: "work",
        assignmentId: assignment.id,
        shiftId: assignment.shift_id,
        shiftCode: assignment.shift_code || "",
        shiftName: assignment.shift_name || "",
        morningStart,
        morningEnd,
        afternoonStart,
        afternoonEnd,
        morningTime: [morningStart, morningEnd].filter(Boolean).join(" - "),
        afternoonTime: [afternoonStart, afternoonEnd].filter(Boolean).join(" - "),
        timeFormatted,
        adjustedMorningStart: morningStart,
        adjustedAfternoonEnd: afternoonEnd,
        earlyAdjustedEnd: afternoonEnd,
        lateMakeupMinutes: 0,
        earlyMakeupMinutes: 0,
        earlyMakeupStartMinutes: 0,
        earlyMakeupMode: "",
        earlyMakeupTargetDate: "",
        earlyMakeupSourceDate: "",
        isMakeup: false,
        startDate: assignment.start_date,
        endDate: assignment.end_date,
        note: assignment.note || "",
        weekday,
        dateStr
    };
};

// Chọn phân ca áp dụng cho 1 ngày: ưu tiên ca có cấu hình làm việc trong ngày đó.
const assignmentForDate = (assignments, dateStr, weekday) => {
    const candidates = assignments.filter((assignment) => (
        assignment.status === "active"
        && assignment.start_date <= dateStr
        && assignment.end_date >= dateStr
    ));
    if (candidates.length === 0) return null;

    return candidates.find((assignment) => {
        const workdays = normalizeWorkdays(assignment);
        return workdays.length === 0 || workdays.includes(weekday);
    }) || candidates[0];
};

export const buildCell = ({ employee, assignments, dateStr, weekday }) => {
    const assignment = assignmentForDate(assignments, dateStr, weekday);
    if (assignment) {
        const workdays = normalizeWorkdays(assignment);
        if (workdays.length > 0 && !workdays.includes(weekday)) {
            return { type: "rest", dateStr, weekday, restLabel: WEEKDAY_LABELS[weekday] };
        }
        return buildWorkCell(assignment, dateStr, weekday);
    }

    if (weekday === normalizeRestWeekday(employee)) {
        return { type: "rest", dateStr, weekday, restLabel: WEEKDAY_LABELS[weekday] };
    }

    return { type: "empty", dateStr, weekday };
};

export const buildScheduleMatrix = ({ employees = [], assignments = [], days = [] }) => {
    const assignmentsByEmployee = new Map();
    assignments.forEach((assignment) => {
        const key = String(assignment.employee_id);
        if (!assignmentsByEmployee.has(key)) assignmentsByEmployee.set(key, []);
        assignmentsByEmployee.get(key).push(assignment);
    });

    const matrix = {};
    const summary = {};

    employees.forEach((employee) => {
        const employeeAssignments = assignmentsByEmployee.get(String(employee.id)) || [];
        matrix[employee.id] = {};

        days.forEach((day) => {
            const cell = buildCell({
                employee,
                assignments: employeeAssignments,
                dateStr: day.dateStr,
                weekday: weekdayOf(parseDate(day.dateStr))
            });
            matrix[employee.id][day.dateStr] = cell;

            if (cell.type === "work") {
                if (!summary[day.dateStr]) summary[day.dateStr] = { totalWorking: 0 };
                summary[day.dateStr].totalWorking += 1;
            }
        });
    });

    days.forEach((day) => {
        if (!summary[day.dateStr]) summary[day.dateStr] = { totalWorking: 0 };
    });

    const compareAssignment = (a, b) => {
        if ((a.status === "active") !== (b.status === "active")) return a.status === "active" ? -1 : 1;
        if (a.start_date !== b.start_date) return a.start_date > b.start_date ? -1 : 1;
        return Number(b.id) - Number(a.id);
    };

    const groupedAssignments = employees.map((employee) => {
        const rows = (assignmentsByEmployee.get(String(employee.id)) || []).slice().sort(compareAssignment);
        if (rows.length === 0) return null;
        return {
            employee_id: employee.id,
            employee_code: employee.employee_code,
            full_name: employee.full_name,
            department: employee.department || "",
            primaryAssignment: rows[0],
            otherAssignments: rows.slice(1),
            totalAssignments: rows.length
        };
    }).filter(Boolean);

    return {
        employees,
        days,
        matrix,
        summary,
        groupedAssignments
    };
};

export const buildMonthCalendar = ({ employee, assignments = [], month }) => {
    const parsed = parseDate(`${String(month || todayString()).slice(0, 7)}-01`) || parseDate(`${todayString().slice(0, 7)}-01`);
    const firstDay = parsed;
    const daysInMonth = new Date(Date.UTC(firstDay.getUTCFullYear(), firstDay.getUTCMonth() + 1, 0)).getUTCDate();
    const days = [];

    for (let dayNumber = 1; dayNumber <= daysInMonth; dayNumber += 1) {
        const date = new Date(Date.UTC(firstDay.getUTCFullYear(), firstDay.getUTCMonth(), dayNumber));
        const weekday = weekdayOf(date);
        const dateStr = formatDate(date);
        const cell = buildCell({ employee, assignments, dateStr, weekday });
        days.push({
            dateStr,
            dayNumber,
            weekdayLabel: WEEKDAY_LABELS[weekday],
            isToday: dateStr === todayString(),
            isWeekend: weekday >= 6,
            ...cell
        });
    }

    const activeAssignments = assignments.filter((assignment) => assignment.status === "active");
    const current = activeAssignments.find((assignment) => (
        assignment.start_date <= todayString() && assignment.end_date >= todayString()
    )) || activeAssignments[0];

    return {
        month: formatDate(firstDay).slice(0, 7),
        days,
        workCount: days.filter((day) => day.type === "work").length,
        restCount: days.filter((day) => day.type === "rest").length,
        currentShift: current ? `${current.shift_code} · ${current.shift_name}` : "Chưa có ca"
    };
};

const coveredDatesForEmployee = (assignments = []) => {
    const covered = new Set();
    assignments.filter((assignment) => assignment.status === "active").forEach((assignment) => {
        const start = parseDate(assignment.start_date);
        const end = parseDate(assignment.end_date);
        if (!start || !end || end < start) return;
        let cursor = start;
        while (cursor <= end) {
            covered.add(formatDate(cursor));
            cursor = addDays(cursor, 1);
        }
    });
    return covered;
};

export const buildAutoPlan = ({
    employees = [],
    shifts = [],
    assignments = [],
    startDate,
    endDate,
    department = "",
    shiftIds = [],
    mode = "rotate"
} = {}) => {
    const start = parseDate(startDate);
    let end = parseDate(endDate);
    if (!start) return { error: "Ngày bắt đầu không hợp lệ." };
    if (!end) end = start;
    if (end < start) return { error: "Ngày kết thúc phải lớn hơn hoặc bằng ngày bắt đầu." };

    const allowedShifts = shifts.filter((shift) => (
        shiftIds.length === 0 || shiftIds.includes(String(shift.id))
    ));
    if (allowedShifts.length === 0) return { error: "Vui lòng chọn ít nhất một ca làm việc đang hoạt động." };

    const selectedEmployees = employees.filter((employee) => (
        !department || (employee.department || "") === department
    ));
    if (selectedEmployees.length === 0) return { error: "Không có nhân viên nào trong phòng ban đã chọn." };

    const assignmentsByEmployee = new Map();
    assignments.forEach((assignment) => {
        const key = String(assignment.employee_id);
        if (!assignmentsByEmployee.has(key)) assignmentsByEmployee.set(key, []);
        assignmentsByEmployee.get(key).push(assignment);
    });

    const items = [];
    let skippedCovered = 0;
    let skippedRest = 0;

    let cursor = start;
    let dayIndex = 0;
    while (cursor <= end) {
        const dateStr = formatDate(cursor);
        const weekday = weekdayOf(cursor);

        selectedEmployees.forEach((employee, employeeIndex) => {
            const employeeAssignments = assignmentsByEmployee.get(String(employee.id)) || [];
            if (coveredDatesForEmployee(employeeAssignments).has(dateStr)) {
                skippedCovered += 1;
                return;
            }
            if (weekday === normalizeRestWeekday(employee)) {
                skippedRest += 1;
                return;
            }

            const shift = mode === "same"
                ? allowedShifts[0]
                : allowedShifts[(dayIndex + employeeIndex) % allowedShifts.length];

            items.push({
                employee_id: employee.id,
                employee_code: employee.employee_code,
                employee_name: employee.full_name,
                department: employee.department || "",
                date: dateStr,
                shift_id: shift.id,
                shift_code: shift.shift_code,
                shift_name: shift.shift_name
            });
        });

        cursor = addDays(cursor, 1);
        dayIndex += 1;
    }

    return {
        startDate: formatDate(start),
        endDate: formatDate(end),
        employeeCount: selectedEmployees.length,
        shiftCount: allowedShifts.length,
        skippedCovered,
        skippedRest,
        items
    };
};

// Gom các ngày liên tiếp của cùng nhân viên/ca thành từng lịch phân ca hợp lệ.
export const groupPlanForCreate = (items = []) => {
    const sorted = items.slice().sort((a, b) => (
        Number(a.employee_id) - Number(b.employee_id)
        || a.date.localeCompare(b.date)
    ));
    const groups = [];

    sorted.forEach((item) => {
        const last = groups[groups.length - 1];
        const expectedNext = last ? formatDate(addDays(parseDate(last.end_date), 1)) : null;
        if (last
            && Number(last.employee_id) === Number(item.employee_id)
            && Number(last.shift_id) === Number(item.shift_id)
            && expectedNext === item.date) {
            last.end_date = item.date;
            return;
        }

        groups.push({
            employee_id: item.employee_id,
            shift_id: item.shift_id,
            start_date: item.date,
            end_date: item.date,
            note: "Phân ca tự động",
            employee_name: item.employee_name,
            shift_name: item.shift_name
        });
    });

    return groups;
};

// --- Restored from HEAD (attendance evaluation) ---
// Used by: attendanceController.js, attendanceService.js, employeeDashboardService.js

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

/**
 * Lấy ca làm việc đang có hiệu lực của một nhân viên trong một ngày.
 */
export const getShiftForDate = async (employeeId, workDate) => {
    const [rows] = await db.execute(
        `SELECT a.id AS assignment_id,
                a.start_date,
                a.end_date,
                s.id AS shift_id,
                s.shift_code,
                s.shift_name,
                TIME_FORMAT(s.morning_start, '%H:%i') AS morning_start,
                TIME_FORMAT(s.morning_end, '%H:%i') AS morning_end,
                TIME_FORMAT(s.afternoon_start, '%H:%i') AS afternoon_start,
                TIME_FORMAT(s.afternoon_end, '%H:%i') AS afternoon_end,
                (SELECT GROUP_CONCAT(sw.weekday ORDER BY sw.weekday)
                   FROM shift_workdays sw
                  WHERE sw.shift_id = s.id) AS workdays
           FROM employee_shift_assignments a
           INNER JOIN work_shifts s ON s.id = a.shift_id
          WHERE a.employee_id = ?
            AND a.status = 'active'
            AND ? BETWEEN a.start_date AND a.end_date
          ORDER BY a.start_date DESC, a.id DESC
          LIMIT 1`,
        [employeeId, workDate]
    );

    if (rows.length === 0) return null;

    const row = rows[0];

    return {
        ...row,
        workdays: row.workdays
            ? String(row.workdays).split(",").map(Number)
            : []
    };
};

/**
 * Kiểm tra một ngày có phải ngày làm việc theo lịch phân ca hay không.
 */
export const isWorkingDay = async (employeeId, workDate) => {
    const shift = await getShiftForDate(employeeId, workDate);
    const weekday = getIsoWeekday(workDate);

    if (!shift) {
        return {
            assigned: false,
            isWorkingDay: false,
            weekday,
            shift: null
        };
    }

    return {
        assigned: true,
        isWorkingDay: shift.workdays.includes(weekday),
        weekday,
        shift
    };
};

/**
 * Đánh giá một bản ghi chấm công dựa trên ca được phân.
 * Trả về giờ vào/ra dự kiến, số phút đi muộn, về sớm và thời gian làm việc thực tế.
 */
export const evaluateAttendance = async ({
    employeeId,
    workDate,
    checkIn = null,
    checkOut = null
}) => {
    const schedule = await isWorkingDay(employeeId, workDate);
    const shift = schedule.shift;

    if (!shift) {
        return {
            ...schedule,
            expectedStart: null,
            expectedEnd: null,
            isLate: false,
            lateMinutes: 0,
            isEarlyLeave: false,
            earlyLeaveMinutes: 0,
            workMinutes: 0,
            suggestedStatus: "no_shift"
        };
    }

    const expectedStart = shift.morning_start;
    const expectedEnd = shift.afternoon_end;

    if (!schedule.isWorkingDay) {
        return {
            ...schedule,
            expectedStart,
            expectedEnd,
            isLate: false,
            lateMinutes: 0,
            isEarlyLeave: false,
            earlyLeaveMinutes: 0,
            workMinutes: 0,
            suggestedStatus: "day_off"
        };
    }

    const checkInDate = toDateObject(checkIn);
    const checkOutDate = toDateObject(checkOut);

    if (!checkInDate) {
        return {
            ...schedule,
            expectedStart,
            expectedEnd,
            isLate: false,
            lateMinutes: 0,
            isEarlyLeave: false,
            earlyLeaveMinutes: 0,
            workMinutes: 0,
            suggestedStatus: "absent"
        };
    }

    const checkInMinutes = getTimeInMinutes(checkInDate);
    const checkOutMinutes = checkOutDate ? getTimeInMinutes(checkOutDate) : null;

    const startMinutes = toMinutes(expectedStart);
    const morningEndMinutes = toMinutes(shift.morning_end);
    const afternoonStartMinutes = toMinutes(shift.afternoon_start);
    const endMinutes = toMinutes(expectedEnd);

    const lateMinutes = Math.max(0, checkInMinutes - startMinutes);
    const earlyLeaveMinutes = checkOutMinutes === null
        ? 0
        : Math.max(0, endMinutes - checkOutMinutes);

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

    let suggestedStatus = "present";

    if (lateMinutes > 0 && earlyLeaveMinutes > 0) {
        suggestedStatus = "late_and_early_leave";
    } else if (lateMinutes > 0) {
        suggestedStatus = "late";
    } else if (earlyLeaveMinutes > 0) {
        suggestedStatus = "early_leave";
    }

    return {
        ...schedule,
        expectedStart,
        expectedEnd,
        isLate: lateMinutes > 0,
        lateMinutes,
        isEarlyLeave: earlyLeaveMinutes > 0,
        earlyLeaveMinutes,
        workMinutes,
        suggestedStatus
    };
};
