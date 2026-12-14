import {
    getDiligenceEmployees,
    getAbsenceAttendance,
    getAbsenceDayStatuses
} from "../models/attendance.js";

/**
 * Thống kê vắng mặt dựa trên bản ghi chấm công và trạng thái ngày công.
 *
 * - Ngày đi làm: ngày có chấm công (present/late) và không có đơn nghỉ/công tác.
 * - Vắng không phép: ngày chấm công trạng thái vắng, không có đơn nghỉ/công tác.
 * - Vắng có phép: ngày có trạng thái nghỉ (leave) đã duyệt, kèm loại đơn.
 * - Công tác: ngày có trạng thái business_trip, không tính là vắng.
 * - Ngày có trạng thái: hợp của ngày chấm công, ngày nghỉ có đơn và ngày công tác.
 * - Tỷ lệ vắng: số ngày vắng / số ngày có trạng thái.
 * - Xếp loại theo tỷ lệ vắng không phép: 0% Không vắng, ≤5% Ít vắng,
 *   ≤10% Thỉnh thoảng, ≤20% Thường xuyên, trên 20% Vắng nhiều.
 */

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 24 * 60 * 60 * 1000;

const ABSENCE_CLASSIFICATIONS = [
    { key: "perfect", label: "Không vắng", tone: "emerald", maxRate: 0 },
    { key: "low", label: "Ít vắng", tone: "green", maxRate: 5 },
    { key: "medium", label: "Thỉnh thoảng", tone: "amber", maxRate: 10 },
    { key: "high", label: "Thường xuyên", tone: "orange", maxRate: 20 },
    { key: "very_high", label: "Vắng nhiều", tone: "red", maxRate: Infinity }
];

const NO_DATA = { key: "none", label: "Chưa có dữ liệu", tone: "slate", maxRate: null };

// Chỉ các loại vắng có phép mới xuất hiện trong biểu đồ lý do.
const REASON_META = [
    { key: "unexcused", label: "Vắng không phép", tone: "red" },
    { key: "annual", label: "Nghỉ phép năm", tone: "emerald" },
    { key: "sick", label: "Nghỉ ốm", tone: "amber" },
    { key: "personal", label: "Nghỉ việc riêng", tone: "orange" },
    { key: "unpaid", label: "Nghỉ không lương", tone: "slate" },
    { key: "other", label: "Nghỉ có phép khác", tone: "green" }
];

const REASON_LABELS = Object.fromEntries(REASON_META.map((item) => [item.key, item.label]));
const LEAVE_CATEGORY_KEYS = new Set(["annual", "sick", "personal", "unpaid"]);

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

const isAbsentStatus = (status) => {
    const value = normalizeStatus(status);
    return value.includes("absent") || value.includes("vắng");
};

const classify = (rate) => {
    if (rate === null || rate === undefined || !Number.isFinite(Number(rate))) return NO_DATA;
    const value = Number(rate);
    return ABSENCE_CLASSIFICATIONS.find((item) => value <= item.maxRate)
        || ABSENCE_CLASSIFICATIONS[ABSENCE_CLASSIFICATIONS.length - 1];
};

const rateOf = (part, total) => (total > 0 ? Math.round((part / total) * 100) : null);

const leaveReason = (category) => {
    const value = String(category || "").toLowerCase();
    return LEAVE_CATEGORY_KEYS.has(value) ? value : "other";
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

const fetchRangeData = async (employeeIds, fromDate, toDate) => {
    const [attendance, dayStatuses] = await Promise.all([
        getAbsenceAttendance(employeeIds, fromDate, toDate),
        getAbsenceDayStatuses(employeeIds, fromDate, toDate)
    ]);

    return {
        attendance: groupByEmployee(attendance),
        dayStatuses: groupByEmployee(dayStatuses)
    };
};

const computeMaxStreak = (dates) => {
    const sorted = [...new Set(dates)].sort();
    let max = 0;
    let current = 0;
    let previous = null;

    for (const date of sorted) {
        current = previous && addDays(previous, 1) === date ? current + 1 : 1;
        max = Math.max(max, current);
        previous = date;
    }

    return max;
};

const computeEmployeeStats = (employee, data) => {
    const employeeId = Number(employee.id);
    const attendanceRows = data.attendance.get(employeeId) || [];
    const dayStatusRows = data.dayStatuses.get(employeeId) || [];

    const attendanceByDate = new Map();
    for (const row of attendanceRows) {
        const existing = attendanceByDate.get(row.work_date);
        const rowAbsent = isAbsentStatus(row.status);
        const existingAbsent = existing ? isAbsentStatus(existing.status) : true;

        // Một ngày có thể có nhiều bản ghi; ưu tiên bản ghi có mặt thực tế.
        if (!existing || (existingAbsent && !rowAbsent) || (existingAbsent && rowAbsent && row.check_in)) {
            attendanceByDate.set(row.work_date, row);
        }
    }

    const leaveByDate = new Map();
    const businessTripDates = new Set();

    for (const row of dayStatusRows) {
        if (row.status === "business_trip") {
            businessTripDates.add(row.work_date);
        } else if (row.status === "leave" && !leaveByDate.has(row.work_date)) {
            leaveByDate.set(row.work_date, row);
        }
    }

    const allDates = new Set([
        ...attendanceByDate.keys(),
        ...leaveByDate.keys(),
        ...businessTripDates
    ]);

    const categories = Object.fromEntries(REASON_META.map((item) => [item.key, 0]));
    const dayFlags = [];
    const absenceEntries = [];
    const unexcusedDates = [];

    for (const date of allDates) {
        const attendance = attendanceByDate.get(date);
        const leave = leaveByDate.get(date);

        if (businessTripDates.has(date)) {
            dayFlags.push({ date, kind: "business_trip" });
            continue;
        }

        if (leave) {
            const reason = leaveReason(leave.category);
            categories[reason] += 1;
            dayFlags.push({ date, kind: "leave" });
            absenceEntries.push({
                date,
                reason,
                reasonLabel: REASON_LABELS[reason],
                requestCode: leave.request_code || "",
                requestType: leave.request_type || "",
                category: leave.category || "",
                note: leave.note || "",
                shiftCode: attendance?.shift_code || "",
                shiftName: attendance?.shift_name || "",
                scheduledStart: attendance?.scheduled_start || "",
                checkIn: attendance?.check_in || ""
            });
            continue;
        }

        if (attendance && isAbsentStatus(attendance.status)) {
            categories.unexcused += 1;
            unexcusedDates.push(date);
            dayFlags.push({ date, kind: "unexcused" });
            absenceEntries.push({
                date,
                reason: "unexcused",
                reasonLabel: REASON_LABELS.unexcused,
                requestCode: "",
                requestType: "",
                category: "",
                note: "",
                shiftCode: attendance.shift_code || "",
                shiftName: attendance.shift_name || "",
                scheduledStart: attendance.scheduled_start || "",
                checkIn: ""
            });
            continue;
        }

        if (attendance) {
            dayFlags.push({ date, kind: "attended" });
        }
    }

    const leaveDays = leaveByDate.size;
    const unexcusedDays = unexcusedDates.length;
    const absenceDays = leaveDays + unexcusedDays;
    const attendedDays = dayFlags.filter((entry) => entry.kind === "attended").length;
    const businessTripDays = businessTripDates.size;
    const baseDays = attendedDays + absenceDays + businessTripDays;

    absenceEntries.sort((a, b) => (a.date === b.date ? 0 : a.date < b.date ? -1 : 1));

    return {
        employeeId,
        employeeCode: employee.employee_code,
        fullName: employee.full_name,
        department: employee.department || "Chưa phân phòng",
        baseDays,
        attendedDays,
        leaveDays,
        businessTripDays,
        unexcusedDays,
        absenceDays,
        absenceRate: rateOf(absenceDays, baseDays),
        unexcusedRate: rateOf(unexcusedDays, baseDays),
        maxStreakDays: computeMaxStreak(unexcusedDates),
        categories,
        classification: classify(rateOf(unexcusedDays, baseDays)),
        dayFlags,
        absenceEntries
    };
};

const sumBy = (rows, field) => rows.reduce((total, row) => total + (Number(row[field]) || 0), 0);

const buildAggregate = (rows) => {
    const baseDays = sumBy(rows, "baseDays");
    const absenceDays = sumBy(rows, "absenceDays");
    const unexcusedDays = sumBy(rows, "unexcusedDays");

    return {
        employeeCount: rows.length,
        employeesWithAbsence: rows.filter((row) => row.absenceDays > 0).length,
        employeesWithUnexcused: rows.filter((row) => row.unexcusedDays > 0).length,
        baseDays,
        attendedDays: sumBy(rows, "attendedDays"),
        leaveDays: sumBy(rows, "leaveDays"),
        businessTripDays: sumBy(rows, "businessTripDays"),
        unexcusedDays,
        absenceDays,
        absenceRate: rateOf(absenceDays, baseDays),
        unexcusedRate: rateOf(unexcusedDays, baseDays),
        averageAbsenceDays: rows.length > 0
            ? Math.round((absenceDays / rows.length) * 10) / 10
            : 0,
        maxStreakDays: rows.reduce((max, row) => Math.max(max, Number(row.maxStreakDays) || 0), 0),
        categories: Object.fromEntries(REASON_META.map((item) => [
            item.key,
            sumBy(rows.map((row) => row.categories || {}), item.key)
        ])),
        classification: classify(rateOf(unexcusedDays, baseDays)),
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
            const rateA = a.unexcusedRate === null ? -1 : a.unexcusedRate;
            const rateB = b.unexcusedRate === null ? -1 : b.unexcusedRate;
            return rateB - rateA
                || b.absenceDays - a.absenceDays
                || a.department.localeCompare(b.department, "vi");
        });
};

const buildReasons = (records) => {
    const total = records.length;

    return REASON_META.map((item) => {
        const count = records.filter((record) => record.reason === item.key).length;
        return {
            ...item,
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
                absence: 0,
                unexcused: 0,
                excused: 0,
                businessTrip: 0
            });
        }
        return buckets.get(key);
    };

    let cursor = fromDate;
    while (cursor <= toDate) {
        ensureBucket(keyFor(cursor));
        cursor = addDays(cursor, 1);
    }

    for (const row of computedRows) {
        for (const entry of row.dayFlags) {
            const bucket = ensureBucket(keyFor(entry.date));
            if (entry.kind === "attended") continue;
            if (entry.kind === "business_trip") {
                bucket.businessTrip += 1;
            } else {
                bucket.absence += 1;
                if (entry.kind === "unexcused") bucket.unexcused += 1;
                else bucket.excused += 1;
            }
        }
    }

    return [...buckets.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
};

const sortRows = (rows, sort) => {
    const byName = (a, b) => a.fullName.localeCompare(b.fullName, "vi");
    const byCodeDesc = (a, b) => String(b.employeeCode || "").localeCompare(String(a.employeeCode || ""), "vi");
    const sorters = {
        code: byCodeDesc,
        days: (a, b) => b.absenceDays - a.absenceDays || b.unexcusedDays - a.unexcusedDays || byName(a, b),
        unexcused: (a, b) => b.unexcusedDays - a.unexcusedDays || b.absenceDays - a.absenceDays || byName(a, b),
        rate: (a, b) => (b.unexcusedRate === null ? -1 : b.unexcusedRate) - (a.unexcusedRate === null ? -1 : a.unexcusedRate)
            || b.absenceDays - a.absenceDays
            || byName(a, b),
        name: byName
    };

    return [...rows].sort(sorters[sort] || sorters.code);
};

const buildEmptyEmployeeRow = (employee) => ({
    employeeId: Number(employee.id),
    employeeCode: employee.employee_code,
    fullName: employee.full_name,
    department: employee.department || "Chưa phân phòng",
    baseDays: 0,
    attendedDays: 0,
    leaveDays: 0,
    businessTripDays: 0,
    unexcusedDays: 0,
    absenceDays: 0,
    absenceRate: null,
    unexcusedRate: null,
    maxStreakDays: 0,
    categories: Object.fromEntries(REASON_META.map((item) => [item.key, 0])),
    classification: classify(null),
    trendDelta: null
});

export const getEmptyAbsenceReport = ({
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
    reasons: buildReasons([]),
    trend: [],
    records: []
});

export const buildAbsenceReport = async ({
    fromDate,
    toDate,
    department = "",
    search = "",
    sort = "code"
} = {}) => {
    const filters = { fromDate, toDate, department, search, sort };
    const employees = await getDiligenceEmployees({ department, search });

    if (employees.length === 0) {
        return getEmptyAbsenceReport(filters);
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
        const rows = employees.map(buildEmptyEmployeeRow);
        return {
            filters,
            range,
            summary: buildAggregate(rows),
            employees: sortRows(rows, sort),
            departments: buildDepartments(rows),
            reasons: buildReasons([]),
            trend: [],
            records: []
        };
    }

    const span = daysBetween(fromDate, effectiveTo);
    const previousTo = addDays(fromDate, -1);
    const previousFrom = addDays(previousTo, -(span - 1));
    range.effectiveTo = effectiveTo;
    range.previousFrom = previousFrom;
    range.previousTo = previousTo;
    range.days = span;
    range.granularity = span <= 45 ? "day" : "week";

    const [data, previousData] = await Promise.all([
        fetchRangeData(employeeIds, fromDate, effectiveTo),
        fetchRangeData(employeeIds, previousFrom, previousTo)
    ]);

    const computed = employees.map((employee) => computeEmployeeStats(employee, data));
    const previousStats = employees.map((employee) => computeEmployeeStats(employee, previousData));
    const previousRates = new Map(
        previousStats.map((row) => [row.employeeId, row.unexcusedRate])
    );

    const rows = computed.map(({ dayFlags, absenceEntries, ...publicRow }) => {
        const previousRate = previousRates.get(publicRow.employeeId);
        const trendDelta = publicRow.unexcusedRate !== null
            && previousRate !== null
            && previousRate !== undefined
            ? publicRow.unexcusedRate - previousRate
            : null;
        return { ...publicRow, trendDelta };
    });

    const records = computed
        .flatMap((row) => row.absenceEntries.map((entry) => ({
            ...entry,
            employeeId: row.employeeId,
            employeeCode: row.employeeCode,
            fullName: row.fullName,
            department: row.department
        })))
        .sort((a, b) => {
            if (a.date !== b.date) return a.date < b.date ? 1 : -1;
            return String(b.employeeCode || "").localeCompare(String(a.employeeCode || ""), "vi");
        });

    const summary = buildAggregate(rows);
    const previousAggregate = buildAggregate(
        previousStats.map(({ dayFlags, absenceEntries, ...publicRow }) => publicRow)
    );
    summary.previousRate = previousAggregate.absenceRate;
    summary.trendDelta = summary.absenceRate !== null && previousAggregate.absenceRate !== null
        ? summary.absenceRate - previousAggregate.absenceRate
        : null;

    return {
        filters,
        range,
        summary,
        employees: sortRows(rows, sort),
        departments: buildDepartments(rows),
        reasons: buildReasons(records),
        trend: buildTrend(computed, fromDate, effectiveTo, range.granularity),
        records
    };
};
