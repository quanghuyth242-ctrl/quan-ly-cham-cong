import {
    getDiligenceEmployees,
    getDiligenceSchedules,
    getDiligenceAttendance,
    getDiligenceDayStatuses,
    getDiligenceMakeupDays
} from "../models/attendance.js";
import { getDbWeekday, getWeeklyRestWeekday } from "../utils/weeklyRestDay.js";

/**
 * Thống kê tỷ lệ đi làm theo lịch phân ca thực tế.
 *
 * Cách tính trên từng ngày công theo lịch (đã trừ ngày nghỉ hằng tuần):
 * - Đi làm: ngày có bản ghi chấm công đang có mặt hoặc ngày làm bù đã bố trí.
 * - Nghỉ có phép: ngày có trạng thái nghỉ (leave) hoặc công tác (business_trip).
 * - Vắng không phép: ngày công theo lịch không đi làm và không có nghỉ/công tác.
 *
 * Nhờ vậy ba nhóm luôn cộng lại đúng bằng số ngày công theo lịch:
 *   đi làm + nghỉ có phép + vắng không phép = ngày công theo lịch.
 *
 * Tỷ lệ đi làm = ngày đi làm thực tế / ngày công theo lịch.
 * Tỷ lệ vắng = ngày vắng không phép / ngày công theo lịch.
 * Tỷ lệ nghỉ có phép = ngày nghỉ có phép / ngày công theo lịch.
 */

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 24 * 60 * 60 * 1000;

const RATE_BANDS = [
    { key: "excellent", label: "Từ 95% trở lên", tone: "emerald", min: 95 },
    { key: "good", label: "90% – dưới 95%", tone: "green", min: 90 },
    { key: "fair", label: "80% – dưới 90%", tone: "amber", min: 80 },
    { key: "low", label: "70% – dưới 80%", tone: "orange", min: 70 },
    { key: "critical", label: "Dưới 70%", tone: "red", min: 0 }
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

const classify = (rate) => {
    if (rate === null || rate === undefined || !Number.isFinite(Number(rate))) return NO_SCHEDULE;
    const value = Number(rate);
    return RATE_BANDS.find((item) => value >= item.min) || RATE_BANDS[RATE_BANDS.length - 1];
};

const rateOf = (part, total) => (total > 0 ? Math.round((part / total) * 100) : null);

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
    const [schedules, attendance, dayStatuses, makeup] = await Promise.all([
        getDiligenceSchedules(employeeIds, fromDate, toDate),
        getDiligenceAttendance(employeeIds, fromDate, toDate),
        getDiligenceDayStatuses(employeeIds, fromDate, toDate),
        getDiligenceMakeupDays(employeeIds, fromDate, toDate)
    ]);

    return {
        schedules: groupSchedules(schedules),
        attendance: groupByEmployee(attendance),
        dayStatuses: groupByEmployee(dayStatuses),
        makeup: groupByEmployee(makeup)
    };
};

const computeEmployeeStats = (employee, data, fromDate, toDate) => {
    const employeeId = Number(employee.id);
    const scheduledDates = expandScheduledDates(data.schedules.get(employeeId) || [], employee, fromDate, toDate);

    const attendanceRows = data.attendance.get(employeeId) || [];
    const dayStatusRows = data.dayStatuses.get(employeeId) || [];
    const makeupRows = data.makeup.get(employeeId) || [];

    const presentDates = new Set();
    for (const row of attendanceRows) {
        if (isPresentStatus(row.status) || Number(row.has_check_in)) {
            presentDates.add(row.work_date);
        }
    }
    for (const row of makeupRows) presentDates.add(row.work_date);

    const leaveDates = new Set();
    const businessTripDates = new Set();

    for (const row of dayStatusRows) {
        if (row.status === "leave") leaveDates.add(row.work_date);
        else if (row.status === "business_trip") businessTripDates.add(row.work_date);
    }

    let presentDays = 0;
    let leaveDays = 0;
    let businessTripDays = 0;
    let absentDays = 0;
    const dayKinds = [];

    for (const date of scheduledDates) {
        if (presentDates.has(date)) {
            presentDays += 1;
            dayKinds.push({ date, kind: "present" });
        } else if (businessTripDates.has(date)) {
            businessTripDays += 1;
            dayKinds.push({ date, kind: "business_trip" });
        } else if (leaveDates.has(date)) {
            leaveDays += 1;
            dayKinds.push({ date, kind: "leave" });
        } else {
            absentDays += 1;
            dayKinds.push({ date, kind: "absent" });
        }
    }

    const scheduledDays = scheduledDates.size;
    const excusedDays = leaveDays + businessTripDays;
    const attendanceRate = rateOf(presentDays, scheduledDays);

    return {
        employeeId,
        employeeCode: employee.employee_code,
        fullName: employee.full_name,
        department: employee.department || "Chưa phân phòng",
        scheduledDays,
        presentDays,
        leaveDays,
        businessTripDays,
        excusedDays,
        absentDays,
        attendanceRate,
        excusedRate: rateOf(excusedDays, scheduledDays),
        absenceRate: rateOf(absentDays, scheduledDays),
        classification: classify(attendanceRate),
        dayKinds
    };
};

const sumBy = (rows, field) => rows.reduce((total, row) => total + (Number(row[field]) || 0), 0);

const buildAggregate = (rows) => {
    const scheduledDays = sumBy(rows, "scheduledDays");
    const presentDays = sumBy(rows, "presentDays");
    const leaveDays = sumBy(rows, "leaveDays");
    const businessTripDays = sumBy(rows, "businessTripDays");
    const excusedDays = sumBy(rows, "excusedDays");
    const absentDays = sumBy(rows, "absentDays");
    const withSchedule = rows.filter((row) => row.scheduledDays > 0);

    return {
        employeeCount: rows.length,
        withScheduleCount: withSchedule.length,
        noScheduleCount: rows.length - withSchedule.length,
        scheduledDays,
        presentDays,
        leaveDays,
        businessTripDays,
        excusedDays,
        absentDays,
        attendanceRate: rateOf(presentDays, scheduledDays),
        excusedRate: rateOf(excusedDays, scheduledDays),
        absenceRate: rateOf(absentDays, scheduledDays),
        averageRate: withSchedule.length > 0
            ? Math.round(withSchedule.reduce((total, row) => total + row.attendanceRate, 0) / withSchedule.length)
            : null,
        highRateCount: rows.filter((row) => row.attendanceRate !== null && row.attendanceRate >= 95).length,
        previousRate: null,
        trendDelta: null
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
            const rateA = a.attendanceRate === null ? -1 : a.attendanceRate;
            const rateB = b.attendanceRate === null ? -1 : b.attendanceRate;
            return rateB - rateA
                || b.scheduledDays - a.scheduledDays
                || a.department.localeCompare(b.department, "vi");
        });
};

const buildDistribution = (rows) => {
    const withSchedule = rows.filter((row) => row.attendanceRate !== null);
    const total = withSchedule.length;

    return RATE_BANDS.map((band) => {
        const count = withSchedule.filter((row) => row.classification.key === band.key).length;
        return {
            ...band,
            count,
            percent: total > 0 ? Math.round((count / total) * 100) : 0
        };
    });
};

const buildTrend = (computedRows, fromDate, toDate, granularity) => {
    const keyFor = (date) => (granularity === "week" ? getWeekStart(date) : date);
    const labelFor = (key) => (granularity === "week" ? `Tuần ${formatShortDate(key)}` : formatShortDate(key));
    const buckets = new Map();

    const ensureBucket = (key) => {
        if (!buckets.has(key)) {
            buckets.set(key, {
                key,
                label: labelFor(key),
                scheduled: 0,
                present: 0,
                excused: 0,
                absent: 0
            });
        }
        return buckets.get(key);
    };

    for (const row of computedRows) {
        for (const entry of row.dayKinds) {
            const bucket = ensureBucket(keyFor(entry.date));
            bucket.scheduled += 1;
            if (entry.kind === "present") bucket.present += 1;
            else if (entry.kind === "absent") bucket.absent += 1;
            else bucket.excused += 1;
        }
    }

    return [...buckets.values()]
        .filter((bucket) => bucket.scheduled > 0)
        .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
        .map((bucket) => ({
            ...bucket,
            rate: Math.round((bucket.present / bucket.scheduled) * 100)
        }));
};

const sortEmployees = (rows, sort) => {
    const byName = (a, b) => a.fullName.localeCompare(b.fullName, "vi");
    const byCodeDesc = (a, b) => String(b.employeeCode || "").localeCompare(String(a.employeeCode || ""), "vi");
    const rateDesc = (a, b) => {
        const valueA = a.attendanceRate === null ? -1 : a.attendanceRate;
        const valueB = b.attendanceRate === null ? -1 : b.attendanceRate;
        return valueB - valueA;
    };
    const rateAsc = (a, b) => {
        const valueA = a.attendanceRate === null ? 101 : a.attendanceRate;
        const valueB = b.attendanceRate === null ? 101 : b.attendanceRate;
        return valueA - valueB;
    };
    const sorters = {
        code: byCodeDesc,
        rate: (a, b) => rateDesc(a, b) || b.absentDays - a.absentDays || byCodeDesc(a, b),
        low: (a, b) => rateAsc(a, b) || b.absentDays - a.absentDays || byCodeDesc(a, b),
        absent: (a, b) => b.absentDays - a.absentDays || rateAsc(a, b) || byCodeDesc(a, b),
        name: byName
    };

    return [...rows].sort(sorters[sort] || sorters.code);
};

const emptyRow = (employee) => ({
    employeeId: Number(employee.id),
    employeeCode: employee.employee_code,
    fullName: employee.full_name,
    department: employee.department || "Chưa phân phòng",
    scheduledDays: 0,
    presentDays: 0,
    leaveDays: 0,
    businessTripDays: 0,
    excusedDays: 0,
    absentDays: 0,
    attendanceRate: null,
    excusedRate: null,
    absenceRate: null,
    classification: classify(null),
    trendDelta: null
});

const buildPreviousRates = async (employees, employeeIds, fromDate, toDate) => {
    if (!employeeIds.length || !fromDate || !toDate || fromDate > toDate) {
        return { perEmployee: new Map(), aggregate: null };
    }

    const data = await fetchRangeData(employeeIds, fromDate, toDate);
    const computed = employees.map((employee) => computeEmployeeStats(employee, data, fromDate, toDate));
    const perEmployee = new Map(computed.map((row) => [row.employeeId, row.attendanceRate]));

    return {
        perEmployee,
        aggregate: buildAggregate(computed).attendanceRate
    };
};

export const getEmptyAttendanceRateReport = ({
    fromDate = "",
    toDate = "",
    department = "",
    search = "",
    sort = "code"
} = {}) => ({
    filters: { fromDate, toDate, department, search, sort },
    range: {
        fromDate,
        toDate,
        effectiveTo: null,
        previousFrom: null,
        previousTo: null,
        days: 0,
        granularity: "day"
    },
    summary: buildAggregate([]),
    employees: [],
    departments: [],
    distribution: buildDistribution([]),
    trend: []
});

export const buildAttendanceRateReport = async ({
    fromDate,
    toDate,
    department = "",
    search = "",
    sort = "code"
} = {}) => {
    const filters = { fromDate, toDate, department, search, sort };
    const employees = await getDiligenceEmployees({ department, search });

    if (employees.length === 0) {
        return getEmptyAttendanceRateReport(filters);
    }

    const employeeIds = employees.map((employee) => Number(employee.id));
    const yesterday = addDays(getTodayString(), -1);
    const effectiveTo = toDate < yesterday ? toDate : yesterday;
    const range = {
        fromDate,
        toDate,
        effectiveTo: null,
        previousFrom: null,
        previousTo: null,
        days: 0,
        granularity: "day"
    };

    if (fromDate > effectiveTo) {
        const rows = employees.map(emptyRow);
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
    range.effectiveTo = effectiveTo;
    range.previousFrom = previousFrom;
    range.previousTo = previousTo;
    range.days = span;
    range.granularity = span <= 31 ? "day" : "week";

    const [data, previous] = await Promise.all([
        fetchRangeData(employeeIds, fromDate, effectiveTo),
        buildPreviousRates(employees, employeeIds, previousFrom, previousTo)
    ]);

    const computed = employees.map((employee) => computeEmployeeStats(employee, data, fromDate, effectiveTo));

    const rows = computed.map((row) => {
        const previousRate = previous.perEmployee.get(row.employeeId);
        const trendDelta = row.attendanceRate !== null
            && previousRate !== null
            && previousRate !== undefined
            ? row.attendanceRate - previousRate
            : null;

        const { dayKinds, ...publicRow } = row;
        return { ...publicRow, trendDelta };
    });

    const summary = buildAggregate(rows);
    summary.previousRate = previous.aggregate;
    summary.trendDelta = summary.attendanceRate !== null && previous.aggregate !== null
        ? summary.attendanceRate - previous.aggregate
        : null;

    return {
        filters,
        range,
        summary,
        employees: sortEmployees(rows, sort),
        departments: buildDepartments(rows),
        distribution: buildDistribution(rows),
        trend: buildTrend(computed, fromDate, effectiveTo, range.granularity)
    };
};

export const ATTENDANCE_RATE_BANDS = RATE_BANDS;
