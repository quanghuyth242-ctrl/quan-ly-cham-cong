import {
    getDiligenceEmployees,
    getDiligenceDayStatuses,
    getLatenessAttendance,
    getLatenessMakeupMinutes
} from "../models/attendance.js";

/**
 * Thống kê đi muộn dựa trên dữ liệu chấm công và lịch phân ca thực tế.
 *
 * - Lượt đi muộn: ngày có trạng thái đi muộn do hệ thống chấm công ghi nhận
 *   (giữ khớp với trang Báo cáo chấm công). Những lượt này có thể ra 0 phút
 *   nếu lịch ca hiện tại đã thay đổi so với lúc chấm công; chúng được giữ lại
 *   trong nhóm "0 phút" để không che giấu sai lệch dữ liệu.
 * - Số phút đi muộn: chênh lệch giữa giờ vào và giờ bắt đầu ca (tối thiểu 0).
 * - Ngày đi làm: ngày có chấm công (không tính vắng, nghỉ phép, công tác).
 * - Tỷ lệ đi muộn: số lượt đi muộn / số ngày đi làm có chấm công.
 * - Phần đã bù: số phút đã được duyệt bù trong bảng late_makeup_adjustments.
 * - Xếp loại theo tỷ lệ: 0% Đúng giờ, ≤10% Ít đi muộn, ≤25% Thỉnh thoảng,
 *   ≤50% Thường xuyên, trên 50% Rất thường xuyên.
 */

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 24 * 60 * 60 * 1000;

const LATE_CLASSIFICATIONS = [
    { key: "perfect", label: "Đúng giờ", tone: "emerald", maxRate: 0 },
    { key: "low", label: "Ít đi muộn", tone: "green", maxRate: 10 },
    { key: "medium", label: "Thỉnh thoảng", tone: "amber", maxRate: 25 },
    { key: "high", label: "Thường xuyên", tone: "orange", maxRate: 50 },
    { key: "very_high", label: "Rất thường xuyên", tone: "red", maxRate: Infinity }
];

const NO_DATA = { key: "none", label: "Chưa có dữ liệu", tone: "slate", maxRate: null };

const SEVERITY_BUCKETS = [
    { key: "zero", label: "0 phút", tone: "slate", min: 0, max: 0 },
    { key: "1-5", label: "1–5 phút", tone: "emerald", min: 1, max: 5 },
    { key: "6-15", label: "6–15 phút", tone: "green", min: 6, max: 15 },
    { key: "16-30", label: "16–30 phút", tone: "amber", min: 16, max: 30 },
    { key: "31-60", label: "31–60 phút", tone: "orange", min: 31, max: 60 },
    { key: "over-60", label: "Trên 60 phút", tone: "red", min: 61, max: Infinity }
];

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

const isLateStatus = (status) => {
    const value = normalizeStatus(status);
    return value.includes("late") || value.includes("muộn");
};

const classify = (rate) => {
    if (rate === null || rate === undefined || !Number.isFinite(Number(rate))) return NO_DATA;
    const value = Number(rate);
    return LATE_CLASSIFICATIONS.find((item) => value <= item.maxRate) || LATE_CLASSIFICATIONS[LATE_CLASSIFICATIONS.length - 1];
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
    const [attendance, dayStatuses, makeup] = await Promise.all([
        getLatenessAttendance(employeeIds, fromDate, toDate),
        getDiligenceDayStatuses(employeeIds, fromDate, toDate),
        getLatenessMakeupMinutes(employeeIds, fromDate, toDate)
    ]);

    return {
        attendance: groupByEmployee(attendance),
        dayStatuses: groupByEmployee(dayStatuses),
        makeup: groupByEmployee(makeup)
    };
};

const computeEmployeeStats = (employee, data) => {
    const employeeId = Number(employee.id);
    const attendanceRows = data.attendance.get(employeeId) || [];
    const excludedDates = new Set(
        (data.dayStatuses.get(employeeId) || [])
            .filter((row) => row.status === "leave" || row.status === "business_trip")
            .map((row) => row.work_date)
    );
    const makeupByDate = new Map(
        (data.makeup.get(employeeId) || []).map((row) => [row.work_date, Math.max(0, Number(row.late_minutes) || 0)])
    );

    const attendedDates = new Set();
    const incidentsByDate = new Map();

    for (const row of attendanceRows) {
        if (excludedDates.has(row.work_date)) continue;

        const hasCheckIn = Boolean(row.check_in);
        const minutes = row.late_minutes === null || row.late_minutes === undefined
            ? null
            : Number(row.late_minutes);

        if (!isAbsentStatus(row.status) && hasCheckIn) {
            attendedDates.add(row.work_date);
        }

        if (isAbsentStatus(row.status)) continue;

        // Trạng thái đi muộn do hệ thống chấm công ghi nhận là nguồn chuẩn,
        // tránh lệch số liệu với trang Báo cáo chấm công khi lịch ca thay đổi.
        if (!isLateStatus(row.status)) continue;

        const normalizedMinutes = Math.max(0, minutes || 0);
        const existing = incidentsByDate.get(row.work_date);
        if (!existing || normalizedMinutes > existing.minutes) {
            incidentsByDate.set(row.work_date, {
                date: row.work_date,
                checkIn: row.check_in || "",
                scheduledStart: row.scheduled_start || "",
                shiftCode: row.shift_code || "",
                shiftName: row.shift_name || "",
                minutes: normalizedMinutes,
                hasSchedule: Boolean(row.scheduled_start)
            });
        }
    }

    const incidents = [...incidentsByDate.values()]
        .map((incident) => {
            const makeupMinutes = Math.max(0, Number(makeupByDate.get(incident.date) || 0));
            const coveredMinutes = Math.min(incident.minutes, makeupMinutes);
            return {
                ...incident,
                makeupMinutes,
                coveredMinutes,
                uncoveredMinutes: Math.max(0, incident.minutes - coveredMinutes),
                fullyCovered: incident.minutes > 0 && makeupMinutes >= incident.minutes
            };
        })
        .sort((a, b) => (a.date === b.date ? b.minutes - a.minutes : a.date < b.date ? -1 : 1));

    const attendedDays = attendedDates.size;
    const lateIncidents = incidents.length;
    const totalLateMinutes = incidents.reduce((total, incident) => total + incident.minutes, 0);
    const coveredMinutes = incidents.reduce((total, incident) => total + incident.coveredMinutes, 0);
    const makeupRequiredIncidents = incidents.filter((incident) => incident.minutes > 0).length;
    const fullyCoveredIncidents = incidents.filter((incident) => incident.fullyCovered).length;
    const lateRate = attendedDays > 0 ? Math.round((lateIncidents / attendedDays) * 100) : null;

    return {
        employeeId,
        employeeCode: employee.employee_code,
        fullName: employee.full_name,
        department: employee.department || "Chưa phân phòng",
        attendedDays,
        lateIncidents,
        lateRate,
        totalLateMinutes,
        averageMinutes: lateIncidents > 0 ? Math.round((totalLateMinutes / lateIncidents) * 10) / 10 : null,
        maxMinutes: incidents.reduce((max, incident) => Math.max(max, incident.minutes), 0),
        coveredMinutes,
        uncoveredMinutes: Math.max(0, totalLateMinutes - coveredMinutes),
        coveredIncidents: fullyCoveredIncidents,
        uncoveredIncidents: makeupRequiredIncidents - fullyCoveredIncidents,
        classification: classify(lateRate),
        incidents,
        attendedDateSet: attendedDates
    };
};

const sumBy = (rows, field) => rows.reduce((total, row) => total + (Number(row[field]) || 0), 0);

const buildAggregate = (rows) => {
    const attendedDays = sumBy(rows, "attendedDays");
    const lateIncidents = sumBy(rows, "lateIncidents");
    const totalLateMinutes = sumBy(rows, "totalLateMinutes");
    const coveredMinutes = sumBy(rows, "coveredMinutes");
    const lateRate = attendedDays > 0 ? Math.round((lateIncidents / attendedDays) * 100) : null;

    return {
        employeeCount: rows.length,
        employeesWithLate: rows.filter((row) => row.lateIncidents > 0).length,
        attendedDays,
        lateIncidents,
        lateRate,
        totalLateMinutes,
        averageMinutes: lateIncidents > 0 ? Math.round((totalLateMinutes / lateIncidents) * 10) / 10 : null,
        maxMinutes: rows.reduce((max, row) => Math.max(max, Number(row.maxMinutes) || 0), 0),
        coveredMinutes,
        uncoveredMinutes: Math.max(0, totalLateMinutes - coveredMinutes),
        coveredIncidents: sumBy(rows, "coveredIncidents"),
        uncoveredIncidents: sumBy(rows, "uncoveredIncidents"),
        classification: classify(lateRate)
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
            const rateA = a.lateRate === null ? -1 : a.lateRate;
            const rateB = b.lateRate === null ? -1 : b.lateRate;
            return rateB - rateA
                || b.totalLateMinutes - a.totalLateMinutes
                || a.department.localeCompare(b.department, "vi");
        });
};

const buildSeverity = (records) => {
    const total = records.length;
    return SEVERITY_BUCKETS.map((bucket) => {
        const count = records.filter(
            (record) => record.minutes >= bucket.min && record.minutes <= bucket.max
        ).length;
        return {
            ...bucket,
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
            buckets.set(key, { key, label: labelFor(key), incidents: 0, minutes: 0, attendedDays: 0 });
        }
        return buckets.get(key);
    };

    let cursor = fromDate;
    while (cursor <= toDate) {
        ensureBucket(keyFor(cursor));
        cursor = addDays(cursor, 1);
    }

    for (const row of computedRows) {
        for (const date of row.attendedDateSet) ensureBucket(keyFor(date)).attendedDays += 1;
        for (const incident of row.incidents) {
            const bucket = ensureBucket(keyFor(incident.date));
            bucket.incidents += 1;
            bucket.minutes += incident.minutes;
        }
    }

    return [...buckets.values()]
        .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
        .map((bucket) => ({
            ...bucket,
            rate: bucket.attendedDays > 0 ? Math.round((bucket.incidents / bucket.attendedDays) * 100) : 0,
            averageMinutes: bucket.incidents > 0
                ? Math.round((bucket.minutes / bucket.incidents) * 10) / 10
                : null
        }));
};

const sortRows = (rows, sort) => {
    const byName = (a, b) => a.fullName.localeCompare(b.fullName, "vi");
    const sorters = {
        minutes: (a, b) => b.totalLateMinutes - a.totalLateMinutes || b.lateIncidents - a.lateIncidents || byName(a, b),
        count: (a, b) => b.lateIncidents - a.lateIncidents || b.totalLateMinutes - a.totalLateMinutes || byName(a, b),
        rate: (a, b) => (b.lateRate === null ? -1 : b.lateRate) - (a.lateRate === null ? -1 : a.lateRate) || b.lateIncidents - a.lateIncidents || byName(a, b),
        avg: (a, b) => (b.averageMinutes === null ? -1 : b.averageMinutes) - (a.averageMinutes === null ? -1 : a.averageMinutes) || byName(a, b),
        name: byName
    };

    return [...rows].sort(sorters[sort] || sorters.minutes);
};

const buildEmptyEmployeeRow = (employee) => ({
    employeeId: Number(employee.id),
    employeeCode: employee.employee_code,
    fullName: employee.full_name,
    department: employee.department || "Chưa phân phòng",
    attendedDays: 0,
    lateIncidents: 0,
    lateRate: null,
    totalLateMinutes: 0,
    averageMinutes: null,
    maxMinutes: 0,
    coveredMinutes: 0,
    uncoveredMinutes: 0,
    coveredIncidents: 0,
    uncoveredIncidents: 0,
    classification: classify(null),
    trendDelta: null
});

export const getEmptyLatenessReport = ({
    fromDate = "",
    toDate = "",
    department = "",
    search = "",
    sort = "minutes"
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
    severity: buildSeverity([]),
    trend: [],
    records: []
});

export const buildLatenessReport = async ({
    fromDate,
    toDate,
    department = "",
    search = "",
    sort = "minutes"
} = {}) => {
    const filters = { fromDate, toDate, department, search, sort };
    const employees = await getDiligenceEmployees({ department, search });

    if (employees.length === 0) {
        return getEmptyLatenessReport(filters);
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
            severity: buildSeverity([]),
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
    const previousRates = new Map(
        employees.map((employee) => [
            Number(employee.id),
            computeEmployeeStats(employee, previousData).lateRate
        ])
    );

    const rows = computed.map(({ incidents, attendedDateSet, ...publicRow }) => {
        const previousRate = previousRates.get(publicRow.employeeId);
        const trendDelta = publicRow.lateRate !== null && previousRate !== null && previousRate !== undefined
            ? publicRow.lateRate - previousRate
            : null;
        return { ...publicRow, trendDelta };
    });

    const records = computed
        .flatMap((row) => row.incidents.map((incident) => ({
            ...incident,
            employeeId: row.employeeId,
            employeeCode: row.employeeCode,
            fullName: row.fullName,
            department: row.department
        })))
        .sort((a, b) => {
            if (a.date !== b.date) return a.date < b.date ? 1 : -1;
            return b.minutes - a.minutes || a.fullName.localeCompare(b.fullName, "vi");
        });

    return {
        filters,
        range,
        summary: buildAggregate(rows),
        employees: sortRows(rows, sort),
        departments: buildDepartments(rows),
        severity: buildSeverity(records),
        trend: buildTrend(computed, fromDate, effectiveTo, range.granularity),
        records
    };
};

export const LATENESS_CLASSIFICATIONS = LATE_CLASSIFICATIONS;
