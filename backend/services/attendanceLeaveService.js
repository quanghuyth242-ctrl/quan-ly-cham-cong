import { getDiligenceEmployees, getLeaveDayStatuses } from "../models/attendance.js";

/**
 * Thống kê ngày nghỉ phép dựa trên trạng thái ngày công "leave" đã được duyệt.
 *
 * - Chỉ tính các ngày nghỉ có đơn nghỉ phép đã duyệt (hoặc trạng thái nghỉ do
 *   quản trị viên ghi nhận trực tiếp, không gắn đơn).
 * - Phân loại theo danh mục đơn: phép năm, nghỉ ốm, việc riêng, không lương và khác.
 * - Tổng ngày nghỉ là số ngày làm việc riêng biệt có trạng thái nghỉ trong khoảng lọc.
 * - Xu hướng so sánh với giai đoạn trước có cùng độ dài, tính theo số ngày nghỉ.
 */

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 24 * 60 * 60 * 1000;

const LEAVE_META = [
    { key: "annual", label: "Nghỉ phép năm", shortLabel: "Phép năm", tone: "emerald" },
    { key: "sick", label: "Nghỉ ốm", shortLabel: "Nghỉ ốm", tone: "amber" },
    { key: "personal", label: "Nghỉ việc riêng", shortLabel: "Việc riêng", tone: "orange" },
    { key: "unpaid", label: "Nghỉ không lương", shortLabel: "Không lương", tone: "slate" },
    { key: "other", label: "Nghỉ khác", shortLabel: "Khác", tone: "cyan" }
];

const LEAVE_CATEGORY_KEYS = new Set(["annual", "sick", "personal", "unpaid"]);
const LEAVE_CATEGORY_LABELS = Object.fromEntries(LEAVE_META.map((item) => [item.key, item.label]));
const VALID_CATEGORY_FILTERS = new Set(["", ...LEAVE_META.map((item) => item.key)]);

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

const leaveCategory = (category) => {
    const value = String(category || "").toLowerCase();
    return LEAVE_CATEGORY_KEYS.has(value) ? value : "other";
};

const round1 = (value) => Math.round(Number(value || 0) * 10) / 10;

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

const dedupeLeaveRows = (rows) => {
    const byDate = new Map();

    for (const row of rows || []) {
        // Mỗi ngày chỉ tính một lần, ưu tiên bản ghi có mã đơn.
        const existing = byDate.get(row.work_date);
        if (!existing || (!existing.request_id && row.request_id)) {
            byDate.set(row.work_date, row);
        }
    }

    return [...byDate.values()].sort((a, b) => (
        a.work_date < b.work_date ? -1 : a.work_date > b.work_date ? 1 : 0
    ));
};

const computeEmployeeStats = (employee, rows) => {
    const employeeId = Number(employee.id);
    const uniqueRows = dedupeLeaveRows(rows);

    const categories = Object.fromEntries(LEAVE_META.map((item) => [item.key, 0]));
    const requestIds = new Set();
    const dates = [];

    for (const row of uniqueRows) {
        dates.push(row.work_date);
        categories[leaveCategory(row.category)] += 1;
        if (row.request_id) requestIds.add(Number(row.request_id));
    }

    const leaveDays = dates.length;

    return {
        employeeId,
        employeeCode: employee.employee_code,
        fullName: employee.full_name,
        department: employee.department || "Chưa phân phòng",
        leaveDays,
        annualDays: categories.annual,
        sickDays: categories.sick,
        personalDays: categories.personal,
        unpaidDays: categories.unpaid,
        otherDays: categories.other,
        categories,
        requestCount: requestIds.size,
        maxStreakDays: computeMaxStreak(dates),
        firstLeaveDate: dates[0] || "",
        lastLeaveDate: dates[dates.length - 1] || "",
        trendDelta: 0
    };
};

const sumBy = (rows, field) => rows.reduce((total, row) => total + (Number(row[field]) || 0), 0);

const buildAggregate = (rows) => {
    const employeeCount = rows.length;
    const employeesWithLeave = rows.filter((row) => row.leaveDays > 0).length;
    const totalLeaveDays = sumBy(rows, "leaveDays");

    return {
        employeeCount,
        employeesWithLeave,
        leaveEmployeeRate: rateOf(employeesWithLeave, employeeCount),
        totalLeaveDays,
        annualDays: sumBy(rows, "annualDays"),
        sickDays: sumBy(rows, "sickDays"),
        personalDays: sumBy(rows, "personalDays"),
        unpaidDays: sumBy(rows, "unpaidDays"),
        otherDays: sumBy(rows, "otherDays"),
        requestCount: sumBy(rows, "requestCount"),
        averageDaysPerEmployee: employeeCount > 0 ? round1(totalLeaveDays / employeeCount) : 0,
        averageDaysPerLeaveEmployee: employeesWithLeave > 0
            ? round1(totalLeaveDays / employeesWithLeave)
            : 0,
        maxStreakDays: rows.reduce((max, row) => Math.max(max, Number(row.maxStreakDays) || 0), 0),
        categories: Object.fromEntries(LEAVE_META.map((item) => [
            item.key,
            sumBy(rows.map((row) => row.categories || {}), item.key)
        ])),
        previousLeaveDays: null,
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
        .sort((a, b) => b.totalLeaveDays - a.totalLeaveDays
            || b.employeesWithLeave - a.employeesWithLeave
            || a.department.localeCompare(b.department, "vi"));
};

const buildCategories = (records) => {
    const total = records.length;

    return LEAVE_META.map((item) => {
        const count = records.filter((record) => record.categoryKey === item.key).length;
        return {
            ...item,
            count,
            percent: total > 0 ? Math.round((count / total) * 100) : 0
        };
    });
};

const buildTrend = (records, fromDate, toDate, granularity) => {
    const keyFor = (date) => (granularity === "week" ? getWeekStart(date) : date);
    const labelFor = (key) => (granularity === "week" ? `Tuần ${formatShortDate(key)}` : formatShortDate(key));
    const buckets = new Map();

    const ensureBucket = (key) => {
        if (!buckets.has(key)) {
            buckets.set(key, {
                key,
                label: labelFor(key),
                total: 0,
                annual: 0,
                sick: 0,
                personal: 0,
                unpaid: 0,
                other: 0
            });
        }
        return buckets.get(key);
    };

    let cursor = fromDate;
    while (cursor <= toDate) {
        ensureBucket(keyFor(cursor));
        cursor = addDays(cursor, 1);
    }

    for (const record of records) {
        const bucket = ensureBucket(keyFor(record.date));
        bucket.total += 1;
        bucket[record.categoryKey] += 1;
    }

    return [...buckets.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
};

const sortRows = (rows, sort) => {
    const byName = (a, b) => a.fullName.localeCompare(b.fullName, "vi");
    const byCodeDesc = (a, b) => String(b.employeeCode || "").localeCompare(String(a.employeeCode || ""), "vi");
    const sorters = {
        code: byCodeDesc,
        days: (a, b) => b.leaveDays - a.leaveDays || b.annualDays - a.annualDays || byName(a, b),
        annual: (a, b) => b.annualDays - a.annualDays || b.leaveDays - a.leaveDays || byName(a, b),
        requests: (a, b) => b.requestCount - a.requestCount || b.leaveDays - a.leaveDays || byName(a, b),
        recent: (a, b) => {
            if (a.lastLeaveDate === b.lastLeaveDate) return byName(a, b);
            if (!a.lastLeaveDate) return 1;
            if (!b.lastLeaveDate) return -1;
            return a.lastLeaveDate < b.lastLeaveDate ? 1 : -1;
        },
        name: byName
    };

    return [...rows].sort(sorters[sort] || sorters.code);
};

const buildEmptyEmployeeRow = (employee) => ({
    employeeId: Number(employee.id),
    employeeCode: employee.employee_code,
    fullName: employee.full_name,
    department: employee.department || "Chưa phân phòng",
    leaveDays: 0,
    annualDays: 0,
    sickDays: 0,
    personalDays: 0,
    unpaidDays: 0,
    otherDays: 0,
    categories: Object.fromEntries(LEAVE_META.map((item) => [item.key, 0])),
    requestCount: 0,
    maxStreakDays: 0,
    firstLeaveDate: "",
    lastLeaveDate: "",
    trendDelta: 0
});

const buildRecords = (computed, rowsByEmployee) => computed
    .flatMap((row) => dedupeLeaveRows(rowsByEmployee.get(row.employeeId)).map((entry) => ({
        date: entry.work_date,
        categoryKey: leaveCategory(entry.category),
        categoryLabel: LEAVE_CATEGORY_LABELS[leaveCategory(entry.category)],
        requestCode: entry.request_code || "",
        requestFromDate: entry.request_from_date || "",
        requestToDate: entry.request_to_date || "",
        requestStatus: entry.request_status || "",
        reason: entry.request_reason || "",
        note: entry.note || "",
        employeeId: row.employeeId,
        employeeCode: row.employeeCode,
        fullName: row.fullName,
        department: row.department
    })))
    .sort((a, b) => {
        if (a.date !== b.date) return a.date < b.date ? 1 : -1;
        return String(b.employeeCode || "").localeCompare(String(a.employeeCode || ""), "vi");
    });

export const getEmptyLeaveReport = ({
    fromDate = "",
    toDate = "",
    department = "",
    search = "",
    category = "",
    sort = "code"
} = {}) => ({
    filters: { fromDate, toDate, department, search, category, sort },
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
    categories: buildCategories([]),
    trend: [],
    records: []
});

export const buildLeaveReport = async ({
    fromDate,
    toDate,
    department = "",
    search = "",
    category = "",
    sort = "code"
} = {}) => {
    const categoryFilter = VALID_CATEGORY_FILTERS.has(category) ? category : "";
    const filters = { fromDate, toDate, department, search, category: categoryFilter, sort };
    const employees = await getDiligenceEmployees({ department, search });

    if (employees.length === 0) {
        return getEmptyLeaveReport(filters);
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
            categories: buildCategories([]),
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

    const [currentRows, previousRows] = await Promise.all([
        getLeaveDayStatuses(employeeIds, fromDate, effectiveTo),
        getLeaveDayStatuses(employeeIds, previousFrom, previousTo)
    ]);

    const applyCategoryFilter = (rows) => (categoryFilter
        ? rows.filter((row) => leaveCategory(row.category) === categoryFilter)
        : rows);

    const currentByEmployee = groupByEmployee(applyCategoryFilter(currentRows));
    const previousByEmployee = groupByEmployee(applyCategoryFilter(previousRows));

    const computed = employees.map((employee) => computeEmployeeStats(employee, currentByEmployee.get(Number(employee.id))));
    const computedPrevious = employees.map((employee) => computeEmployeeStats(employee, previousByEmployee.get(Number(employee.id))));
    const previousDays = new Map(
        computedPrevious.map((row) => [row.employeeId, row.leaveDays])
    );

    const rows = computed.map((row) => ({
        ...row,
        trendDelta: row.leaveDays - (previousDays.get(row.employeeId) || 0)
    }));

    const records = buildRecords(computed, currentByEmployee);

    const summary = buildAggregate(rows);
    const previousAggregate = buildAggregate(computedPrevious);
    summary.previousLeaveDays = previousAggregate.totalLeaveDays;
    summary.trendDelta = summary.totalLeaveDays - previousAggregate.totalLeaveDays;

    return {
        filters,
        range,
        summary,
        employees: sortRows(rows, sort),
        departments: buildDepartments(rows),
        categories: buildCategories(records),
        trend: buildTrend(records, fromDate, effectiveTo, range.granularity),
        records
    };
};

export const LEAVE_REPORT_CATEGORIES = LEAVE_META;
