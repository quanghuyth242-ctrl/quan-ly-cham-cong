import {
    getDiligenceEmployees,
    getDiligenceSchedules,
    getDiligenceAttendance,
    getDiligenceDayStatuses,
    getDiligenceMakeupDays,
    getDiligenceLateMakeupDays,
    getDiligenceEarlyMakeupDays
} from "../models/attendance.js";
import { getDbWeekday, getWeeklyRestWeekday } from "../utils/weeklyRestDay.js";

/**
 * Thống kê chuyên cần dựa trên lịch phân ca thực tế của từng nhân viên.
 *
 * - Ngày công theo lịch: các ngày nằm trong ca được phân và không phải ngày nghỉ hằng tuần.
 * - Ngày đi làm: ngày có bản ghi chấm công (không tính ngày nghỉ/công tác đã duyệt)
 *   hoặc ngày làm bù đã bố trí.
 * - Ngày nghỉ có phép: ngày có trạng thái nghỉ (leave) hoặc công tác (business_trip).
 * - Vắng không phép: ngày công theo lịch không có mặt và cũng không có nghỉ/công tác.
 * - Đi muộn / về sớm: đếm số ngày, trừ các ngày đã được duyệt bù tương ứng.
 * - Điểm chuyên cần: 100 - 6×vắng - 2×đi muộn - 1×về sớm (giới hạn 0..100).
 */

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 24 * 60 * 60 * 1000;

const CLASSIFICATIONS = [
    { key: "excellent", label: "Xuất sắc", tone: "emerald", min: 95 },
    { key: "good", label: "Tốt", tone: "green", min: 85 },
    { key: "fair", label: "Khá", tone: "amber", min: 70 },
    { key: "warning", label: "Cần cải thiện", tone: "orange", min: 50 },
    { key: "poor", label: "Yếu", tone: "red", min: 0 }
];

const NO_SCHEDULE = { key: "none", label: "Chưa có lịch", tone: "slate", min: null };

const parseDate = (value) => {
    if (!DATE_PATTERN.test(String(value || ""))) return null;
    const date = new Date(`${value}T00:00:00Z`);
    return Number.isNaN(date.getTime()) ? null : date;
};

const toDateString = (date) => date.toISOString().slice(0, 10);

const addDays = (value, amount) => {
    const date = parseDate(value);
    if (!date) return value;
    date.setUTCDate(date.getUTCDate() + amount);
    return toDateString(date);
};

const daysBetween = (fromDate, toDate) => {
    const from = parseDate(fromDate);
    const to = parseDate(toDate);
    if (!from || !to) return 0;
    return Math.round((to.getTime() - from.getTime()) / DAY_MS) + 1;
};

const getTodayString = () => {
    const now = new Date();
    return [
        now.getFullYear(),
        String(now.getMonth() + 1).padStart(2, "0"),
        String(now.getDate()).padStart(2, "0")
    ].join("-");
};

const getWeekStart = (dateString) => {
    const date = parseDate(dateString);
    if (!date) return dateString;
    const weekday = date.getUTCDay() === 0 ? 7 : date.getUTCDay();
    date.setUTCDate(date.getUTCDate() - (weekday - 1));
    return toDateString(date);
};

const formatShortDate = (dateString) => {
    if (!DATE_PATTERN.test(String(dateString || ""))) return dateString;
    return `${dateString.slice(8, 10)}/${dateString.slice(5, 7)}`;
};

const normalizeStatus = (value) => String(value || "").toLowerCase();

const isPresentStatus = (status) => {
    const value = normalizeStatus(status);
    if (!value) return true;
    return !value.includes("absent") && !value.includes("vắng");
};

const classify = (score) => {
    if (score === null || score === undefined || !Number.isFinite(Number(score))) return NO_SCHEDULE;
    const value = Number(score);
    return CLASSIFICATIONS.find((item) => value >= item.min) || CLASSIFICATIONS[CLASSIFICATIONS.length - 1];
};

const groupByEmployee = (rows) => {
    const map = new Map();
    for (const row of rows) {
        const employeeId = Number(row.employee_id);
        if (!map.has(employeeId)) map.set(employeeId, []);
        map.get(employeeId).push(row);
    }
    return map;
};

const groupSchedules = (rows) => {
    const map = new Map();
    const assignments = new Map();

    for (const row of rows) {
        const assignmentId = Number(row.assignment_id);
        let assignment = assignments.get(assignmentId);

        if (!assignment) {
            assignment = {
                start_date: row.start_date,
                end_date: row.end_date,
                workdays: new Set()
            };
            assignments.set(assignmentId, assignment);

            const employeeId = Number(row.employee_id);
            if (!map.has(employeeId)) map.set(employeeId, []);
            map.get(employeeId).push(assignment);
        }

        if (row.weekday !== null && row.weekday !== undefined) {
            assignment.workdays.add(Number(row.weekday));
        }
    }

    for (const list of map.values()) {
        for (const assignment of list) assignment.workdays = [...assignment.workdays];
    }

    return map;
};

const expandScheduledDates = (assignments, employee, fromDate, toDate) => {
    const dates = new Set();
    if (!assignments || assignments.length === 0 || fromDate > toDate) return dates;

    const restWeekday = getWeeklyRestWeekday(employee);

    for (const assignment of assignments) {
        const start = assignment.start_date > fromDate ? assignment.start_date : fromDate;
        const end = assignment.end_date < toDate ? assignment.end_date : toDate;
        if (start > end) continue;

        const workdays = Array.isArray(assignment.workdays) && assignment.workdays.length > 0
            ? assignment.workdays
            : [1, 2, 3, 4, 5, 6, 7];

        let current = start;
        while (current <= end) {
            const weekday = getDbWeekday(current);
            if (weekday !== restWeekday && workdays.includes(weekday)) {
                dates.add(current);
            }
            current = addDays(current, 1);
        }
    }

    return dates;
};

const fetchRangeData = async (employeeIds, fromDate, toDate) => {
    const [schedules, attendance, dayStatuses, makeup, lateMakeup, earlyMakeup] = await Promise.all([
        getDiligenceSchedules(employeeIds, fromDate, toDate),
        getDiligenceAttendance(employeeIds, fromDate, toDate),
        getDiligenceDayStatuses(employeeIds, fromDate, toDate),
        getDiligenceMakeupDays(employeeIds, fromDate, toDate),
        getDiligenceLateMakeupDays(employeeIds, fromDate, toDate),
        getDiligenceEarlyMakeupDays(employeeIds, fromDate, toDate)
    ]);

    return {
        schedules: groupSchedules(schedules),
        attendance: groupByEmployee(attendance),
        dayStatuses: groupByEmployee(dayStatuses),
        makeup: groupByEmployee(makeup),
        lateMakeup: groupByEmployee(lateMakeup),
        earlyMakeup: groupByEmployee(earlyMakeup)
    };
};

const computeEmployeeStats = (employee, data, fromDate, toDate) => {
    const employeeId = Number(employee.id);
    const scheduledDates = expandScheduledDates(data.schedules.get(employeeId) || [], employee, fromDate, toDate);

    const attendanceRows = data.attendance.get(employeeId) || [];
    const dayStatusRows = data.dayStatuses.get(employeeId) || [];
    const makeupRows = data.makeup.get(employeeId) || [];
    const lateMakeupDates = new Set((data.lateMakeup.get(employeeId) || []).map((row) => row.work_date));
    const earlyMakeupDates = new Set((data.earlyMakeup.get(employeeId) || []).map((row) => row.work_date));

    const presentDates = new Set();
    const lateDates = new Set();
    const earlyDates = new Set();

    for (const row of attendanceRows) {
        if (isPresentStatus(row.status) || Number(row.has_check_in)) {
            presentDates.add(row.work_date);
        }
        const status = normalizeStatus(row.status);
        if (status.includes("late")) lateDates.add(row.work_date);
        if (status.includes("early_leave")) earlyDates.add(row.work_date);
    }

    for (const row of makeupRows) presentDates.add(row.work_date);

    const leaveDates = new Set();
    const businessTripDates = new Set();

    for (const row of dayStatusRows) {
        if (row.status === "leave") leaveDates.add(row.work_date);
        else if (row.status === "business_trip") businessTripDates.add(row.work_date);
    }

    const excusedDates = new Set([...leaveDates, ...businessTripDates]);
    const workedDates = new Set([...presentDates].filter((date) => !excusedDates.has(date)));
    const creditedDates = new Set(
        [...scheduledDates].filter((date) => presentDates.has(date) || excusedDates.has(date))
    );

    const scheduledDays = scheduledDates.size;
    const absentDays = scheduledDays - creditedDates.size;
    const coveredLate = [...lateDates].filter((date) => lateMakeupDates.has(date)).length;
    const coveredEarly = [...earlyDates].filter((date) => earlyMakeupDates.has(date)).length;
    const lateCount = Math.max(0, lateDates.size - coveredLate);
    const earlyCount = Math.max(0, earlyDates.size - coveredEarly);
    const attendanceRate = scheduledDays > 0
        ? Math.min(100, Math.round((creditedDates.size / scheduledDays) * 100))
        : null;
    const score = scheduledDays > 0
        ? Math.max(0, Math.min(100, Math.round(100 - absentDays * 6 - lateCount * 2 - earlyCount * 1)))
        : null;

    return {
        employeeId,
        employeeCode: employee.employee_code,
        fullName: employee.full_name,
        department: employee.department || "Chưa phân phòng",
        scheduledDays,
        creditedDays: creditedDates.size,
        presentDays: workedDates.size,
        leaveDays: leaveDates.size,
        businessTripDays: businessTripDates.size,
        excusedDays: excusedDates.size,
        absentDays,
        lateRaw: lateDates.size,
        lateCovered: coveredLate,
        lateCount,
        earlyRaw: earlyDates.size,
        earlyCovered: coveredEarly,
        earlyCount,
        attendanceRate,
        score,
        classification: classify(score),
        scheduledDates,
        creditedDateSet: creditedDates
    };
};

const sumBy = (rows, field) => rows.reduce((total, row) => total + (Number(row[field]) || 0), 0);

const buildAggregate = (rows) => {
    const scheduledDays = sumBy(rows, "scheduledDays");
    const creditedDays = sumBy(rows, "creditedDays");
    const presentDays = sumBy(rows, "presentDays");
    const leaveDays = sumBy(rows, "leaveDays");
    const businessTripDays = sumBy(rows, "businessTripDays");
    const excusedDays = sumBy(rows, "excusedDays");
    const absentDays = sumBy(rows, "absentDays");
    const lateRaw = sumBy(rows, "lateRaw");
    const lateCovered = sumBy(rows, "lateCovered");
    const lateCount = sumBy(rows, "lateCount");
    const earlyRaw = sumBy(rows, "earlyRaw");
    const earlyCovered = sumBy(rows, "earlyCovered");
    const earlyCount = sumBy(rows, "earlyCount");

    const attendanceRate = scheduledDays > 0
        ? Math.min(100, Math.round((creditedDays / scheduledDays) * 100))
        : null;
    const score = scheduledDays > 0
        ? Math.max(0, Math.min(100, Math.round(100 - absentDays * 6 - lateCount * 2 - earlyCount * 1)))
        : null;

    return {
        employeeCount: rows.length,
        withScheduleCount: rows.filter((row) => row.scheduledDays > 0).length,
        scheduledDays,
        creditedDays,
        presentDays,
        leaveDays,
        businessTripDays,
        excusedDays,
        absentDays,
        lateRaw,
        lateCovered,
        lateCount,
        earlyRaw,
        earlyCovered,
        earlyCount,
        attendanceRate,
        score,
        classification: classify(score)
    };
};

const buildDepartments = (rows) => {
    const groups = new Map();

    for (const row of rows) {
        const key = row.department || "Chưa phân phòng";
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(row);
    }

    return [...groups.entries()]
        .map(([department, employees]) => ({
            department,
            ...buildAggregate(employees)
        }))
        .sort((a, b) => {
            const scoreA = a.score === null ? -1 : a.score;
            const scoreB = b.score === null ? -1 : b.score;
            return scoreB - scoreA || a.department.localeCompare(b.department, "vi");
        });
};

const buildDistribution = (rows) => {
    const withSchedule = rows.filter((row) => row.score !== null);
    const total = withSchedule.length;
    const counts = new Map(CLASSIFICATIONS.map((item) => [item.key, 0]));

    for (const row of withSchedule) {
        counts.set(row.classification.key, (counts.get(row.classification.key) || 0) + 1);
    }

    return CLASSIFICATIONS.map((item) => {
        const count = counts.get(item.key) || 0;
        return {
            ...item,
            count,
            percent: total > 0 ? Math.round((count / total) * 100) : 0
        };
    });
};

const buildTrend = (rows) => {
    const weeks = new Map();

    for (const row of rows) {
        for (const date of row.scheduledDates) {
            const weekStart = getWeekStart(date);
            if (!weeks.has(weekStart)) {
                weeks.set(weekStart, { scheduled: 0, credited: 0 });
            }
            const week = weeks.get(weekStart);
            week.scheduled += 1;
            if (row.creditedDateSet.has(date)) week.credited += 1;
        }
    }

    return [...weeks.entries()]
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([weekStart, value]) => ({
            key: weekStart,
            label: `Tuần ${formatShortDate(weekStart)}`,
            scheduled: value.scheduled,
            credited: value.credited,
            rate: value.scheduled > 0 ? Math.round((value.credited / value.scheduled) * 100) : 0
        }));
};

const buildPreviousRates = async (employees, employeeIds, fromDate, toDate) => {
    if (!employeeIds.length || !fromDate || !toDate || fromDate > toDate) return new Map();

    const data = await fetchRangeData(employeeIds, fromDate, toDate);
    const rates = new Map();

    for (const employee of employees) {
        const stats = computeEmployeeStats(employee, data, fromDate, toDate);
        rates.set(Number(employee.id), stats.attendanceRate);
    }

    return rates;
};

const sortEmployees = (rows, sort) => {
    const byName = (a, b) => a.fullName.localeCompare(b.fullName, "vi");
    const sorters = {
        score: (a, b) => (b.score === null ? -1 : b.score) - (a.score === null ? -1 : a.score) || byName(a, b),
        rate: (a, b) => (b.attendanceRate === null ? -1 : b.attendanceRate) - (a.attendanceRate === null ? -1 : a.attendanceRate) || byName(a, b),
        absent: (a, b) => b.absentDays - a.absentDays || byName(a, b),
        late: (a, b) => b.lateRaw - a.lateRaw || byName(a, b),
        name: byName
    };

    return [...rows].sort(sorters[sort] || sorters.score);
};

export const getEmptyDiligenceReport = ({
    fromDate = "",
    toDate = "",
    department = "",
    search = "",
    sort = "score"
} = {}) => ({
    filters: { fromDate, toDate, department, search, sort },
    range: {
        fromDate,
        toDate,
        effectiveTo: null,
        previousFrom: null,
        previousTo: null,
        days: 0
    },
    summary: buildAggregate([]),
    employees: [],
    departments: [],
    distribution: buildDistribution([]),
    trend: []
});

export const buildDiligenceReport = async ({
    fromDate,
    toDate,
    department = "",
    search = "",
    sort = "score"
} = {}) => {
    const filters = { fromDate, toDate, department, search, sort };
    const employees = await getDiligenceEmployees({ department, search });

    if (employees.length === 0) {
        return getEmptyDiligenceReport(filters);
    }

    const employeeIds = employees.map((employee) => Number(employee.id));
    const yesterday = addDays(getTodayString(), -1);
    const effectiveTo = toDate < yesterday ? toDate : yesterday;
    const hasCompletedRange = fromDate <= effectiveTo;

    const range = {
        fromDate,
        toDate,
        effectiveTo: hasCompletedRange ? effectiveTo : null,
        previousFrom: null,
        previousTo: null,
        days: 0
    };

    if (!hasCompletedRange) {
        const rows = employees.map((employee) => ({
            employeeId: Number(employee.id),
            employeeCode: employee.employee_code,
            fullName: employee.full_name,
            department: employee.department || "Chưa phân phòng",
            scheduledDays: 0,
            creditedDays: 0,
            presentDays: 0,
            leaveDays: 0,
            businessTripDays: 0,
            excusedDays: 0,
            absentDays: 0,
            lateRaw: 0,
            lateCovered: 0,
            lateCount: 0,
            earlyRaw: 0,
            earlyCovered: 0,
            earlyCount: 0,
            attendanceRate: null,
            score: null,
            classification: classify(null),
            trendDelta: null
        }));

        return {
            filters,
            range,
            summary: buildAggregate(rows),
            employees: sortEmployees(rows, sort),
            departments: buildDepartments(rows),
            distribution: buildDistribution(rows),
            trend: []
        };
    }

    const span = daysBetween(fromDate, effectiveTo);
    const previousTo = addDays(fromDate, -1);
    const previousFrom = addDays(previousTo, -(span - 1));
    range.previousFrom = previousFrom;
    range.previousTo = previousTo;
    range.days = span;

    const [data, previousRates] = await Promise.all([
        fetchRangeData(employeeIds, fromDate, effectiveTo),
        buildPreviousRates(employees, employeeIds, previousFrom, previousTo)
    ]);

    const computed = employees.map((employee) => computeEmployeeStats(employee, data, fromDate, effectiveTo));
    const previousMap = previousRates instanceof Map ? previousRates : new Map();

    const rows = computed.map((row) => {
        const previousRate = previousMap.get(row.employeeId);
        const trendDelta = row.attendanceRate !== null && previousRate !== null && previousRate !== undefined
            ? row.attendanceRate - previousRate
            : null;

        const { scheduledDates, creditedDateSet, ...publicRow } = row;
        return { ...publicRow, trendDelta };
    });

    return {
        filters,
        range,
        summary: buildAggregate(rows),
        employees: sortEmployees(rows, sort),
        departments: buildDepartments(rows),
        distribution: buildDistribution(rows),
        trend: buildTrend(computed)
    };
};

export const DILIGENCE_CLASSIFICATIONS = CLASSIFICATIONS;
