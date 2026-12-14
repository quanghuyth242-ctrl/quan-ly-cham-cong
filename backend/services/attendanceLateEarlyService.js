import {
    getDiligenceEmployees,
    getDiligenceDayStatuses,
    getLatenessAttendance,
    getLatenessMakeupMinutes,
    getEarlyMakeupMinutes
} from "../models/attendance.js";

/**
 * Thống kê đi muộn / về sớm theo dữ liệu chấm công và lịch phân ca thực tế.
 *
 * - Lượt đi muộn: ngày có trạng thái đi muộn do hệ thống chấm công ghi nhận
 *   (bao gồm cả ngày vừa đi muộn vừa về sớm).
 * - Lượt về sớm: ngày có trạng thái về sớm do hệ thống chấm công ghi nhận.
 * - Số phút đi muộn: chênh lệch giữa giờ vào và giờ bắt đầu ca (tối thiểu 0).
 * - Số phút về sớm: chênh lệch giữa giờ ra và giờ kết thúc ca (tối thiểu 0).
 * - Ngày đi làm: ngày có chấm công (không tính vắng, nghỉ phép, công tác).
 * - Tỷ lệ vi phạm giờ giấc: số ngày có đi muộn hoặc về sớm / số ngày đi làm.
 *   Một ngày vừa muộn vừa sớm chỉ tính một lượt vi phạm.
 * - Phần đã bù: số phút đã được duyệt bù trong late_makeup_adjustments
 *   và early_makeup_adjustments.
 */

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 24 * 60 * 60 * 1000;

const LATE_EARLY_CLASSIFICATIONS = [
    { key: "perfect", label: "Đúng giờ", tone: "emerald", maxRate: 0 },
    { key: "low", label: "Ít vi phạm", tone: "green", maxRate: 10 },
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

const isLateStatus = (status) => normalizeStatus(status).includes("late");

const isEarlyStatus = (status) => normalizeStatus(status).includes("early");

const classify = (rate) => {
    if (rate === null || rate === undefined || !Number.isFinite(Number(rate))) return NO_DATA;
    const value = Number(rate);
    return LATE_EARLY_CLASSIFICATIONS.find((item) => value <= item.maxRate)
        || LATE_EARLY_CLASSIFICATIONS[LATE_EARLY_CLASSIFICATIONS.length - 1];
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

const fetchRangeData = async (employeeIds, fromDate, toDate) => {
    const [attendance, dayStatuses, lateMakeup, earlyMakeup] = await Promise.all([
        getLatenessAttendance(employeeIds, fromDate, toDate),
        getDiligenceDayStatuses(employeeIds, fromDate, toDate),
        getLatenessMakeupMinutes(employeeIds, fromDate, toDate),
        getEarlyMakeupMinutes(employeeIds, fromDate, toDate)
    ]);

    return {
        attendance: groupByEmployee(attendance),
        dayStatuses: groupByEmployee(dayStatuses),
        lateMakeup: groupByEmployee(lateMakeup),
        earlyMakeup: groupByEmployee(earlyMakeup)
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
    const lateMakeupByDate = new Map(
        (data.lateMakeup.get(employeeId) || []).map((row) => [row.work_date, Math.max(0, Number(row.late_minutes) || 0)])
    );
    const earlyMakeupByDate = new Map(
        (data.earlyMakeup.get(employeeId) || []).map((row) => [row.work_date, Math.max(0, Number(row.early_minutes) || 0)])
    );

    const attendedDates = new Set();
    const incidentsByDate = new Map();

    for (const row of attendanceRows) {
        if (excludedDates.has(row.work_date)) continue;

        if (!isAbsentStatus(row.status) && row.check_in) {
            attendedDates.add(row.work_date);
        }

        const late = isLateStatus(row.status);
        const early = isEarlyStatus(row.status);
        if (!late && !early) continue;

        const lateMinutes = late ? Math.max(0, Number(row.late_minutes) || 0) : 0;
        const earlyMinutes = early ? Math.max(0, Number(row.early_leave_minutes) || 0) : 0;

        const existing = incidentsByDate.get(row.work_date) || {
            date: row.work_date,
            checkIn: "",
            checkOut: "",
            scheduledStart: "",
            scheduledEnd: "",
            shiftCode: "",
            shiftName: "",
            late: false,
            early: false,
            lateMinutes: 0,
            earlyMinutes: 0,
            hasSchedule: false
        };

        if (row.check_in) existing.checkIn = row.check_in;
        if (row.check_out) existing.checkOut = row.check_out;
        if (row.scheduled_start) existing.scheduledStart = row.scheduled_start;
        if (row.scheduled_end) existing.scheduledEnd = row.scheduled_end;
        if (row.shift_code) existing.shiftCode = row.shift_code;
        if (row.shift_name) existing.shiftName = row.shift_name;
        existing.hasSchedule = existing.hasSchedule
            || Boolean(row.scheduled_start && row.scheduled_end);

        if (late) {
            existing.late = true;
            existing.lateMinutes = Math.max(existing.lateMinutes, lateMinutes);
        }
        if (early) {
            existing.early = true;
            existing.earlyMinutes = Math.max(existing.earlyMinutes, earlyMinutes);
        }

        incidentsByDate.set(row.work_date, existing);
    }

    const incidents = [...incidentsByDate.values()]
        .map((incident) => {
            const lateMakeupMinutes = Math.max(0, Number(lateMakeupByDate.get(incident.date) || 0));
            const earlyMakeupMinutes = Math.max(0, Number(earlyMakeupByDate.get(incident.date) || 0));
            const lateCoveredMinutes = Math.min(incident.lateMinutes, lateMakeupMinutes);
            const earlyCoveredMinutes = Math.min(incident.earlyMinutes, earlyMakeupMinutes);
            const coveredMinutes = lateCoveredMinutes + earlyCoveredMinutes;
            const totalMinutes = incident.lateMinutes + incident.earlyMinutes;
            const uncoveredMinutes = Math.max(0, totalMinutes - coveredMinutes);

            return {
                ...incident,
                type: incident.late && incident.early ? "both" : incident.late ? "late" : "early",
                totalMinutes,
                lateCoveredMinutes,
                earlyCoveredMinutes,
                coveredMinutes,
                uncoveredMinutes,
                fullyCovered: totalMinutes > 0 && uncoveredMinutes === 0
            };
        })
        .sort((a, b) => (a.date === b.date ? b.totalMinutes - a.totalMinutes : a.date < b.date ? -1 : 1));

    const attendedDays = attendedDates.size;
    const lateIncidents = incidents.filter((incident) => incident.late).length;
    const earlyIncidents = incidents.filter((incident) => incident.early).length;
    const bothIncidents = incidents.filter((incident) => incident.late && incident.early).length;
    const totalIncidents = incidents.length;
    const totalLateMinutes = incidents.reduce((total, incident) => total + incident.lateMinutes, 0);
    const totalEarlyMinutes = incidents.reduce((total, incident) => total + incident.earlyMinutes, 0);
    const totalMinutes = totalLateMinutes + totalEarlyMinutes;
    const coveredMinutes = incidents.reduce((total, incident) => total + incident.coveredMinutes, 0);
    const uncoveredMinutes = incidents.reduce((total, incident) => total + incident.uncoveredMinutes, 0);
    const makeupRequiredIncidents = incidents.filter((incident) => incident.totalMinutes > 0).length;
    const coveredIncidents = incidents.filter((incident) => incident.fullyCovered).length;
    const incidentRate = rateOf(totalIncidents, attendedDays);

    return {
        employeeId,
        employeeCode: employee.employee_code,
        fullName: employee.full_name,
        department: employee.department || "Chưa phân phòng",
        attendedDays,
        lateIncidents,
        earlyIncidents,
        bothIncidents,
        totalIncidents,
        lateRate: rateOf(lateIncidents, attendedDays),
        earlyRate: rateOf(earlyIncidents, attendedDays),
        incidentRate,
        totalLateMinutes,
        totalEarlyMinutes,
        totalMinutes,
        averageLateMinutes: lateIncidents > 0 ? Math.round((totalLateMinutes / lateIncidents) * 10) / 10 : null,
        averageEarlyMinutes: earlyIncidents > 0 ? Math.round((totalEarlyMinutes / earlyIncidents) * 10) / 10 : null,
        averageMinutes: totalIncidents > 0 ? Math.round((totalMinutes / totalIncidents) * 10) / 10 : null,
        maxLateMinutes: incidents.reduce((max, incident) => Math.max(max, incident.lateMinutes), 0),
        maxEarlyMinutes: incidents.reduce((max, incident) => Math.max(max, incident.earlyMinutes), 0),
        maxMinutes: incidents.reduce((max, incident) => Math.max(max, incident.totalMinutes), 0),
        coveredMinutes,
        uncoveredMinutes,
        coveredIncidents,
        uncoveredIncidents: makeupRequiredIncidents - coveredIncidents,
        classification: classify(incidentRate),
        incidents,
        attendedDateSet: attendedDates
    };
};

const sumBy = (rows, field) => rows.reduce((total, row) => total + (Number(row[field]) || 0), 0);

const buildAggregate = (rows) => {
    const attendedDays = sumBy(rows, "attendedDays");
    const lateIncidents = sumBy(rows, "lateIncidents");
    const earlyIncidents = sumBy(rows, "earlyIncidents");
    const bothIncidents = sumBy(rows, "bothIncidents");
    const totalIncidents = sumBy(rows, "totalIncidents");
    const totalLateMinutes = sumBy(rows, "totalLateMinutes");
    const totalEarlyMinutes = sumBy(rows, "totalEarlyMinutes");
    const totalMinutes = totalLateMinutes + totalEarlyMinutes;
    const coveredMinutes = sumBy(rows, "coveredMinutes");
    const incidentRate = rateOf(totalIncidents, attendedDays);

    return {
        employeeCount: rows.length,
        employeesWithIncidents: rows.filter((row) => row.totalIncidents > 0).length,
        employeesWithLate: rows.filter((row) => row.lateIncidents > 0).length,
        employeesWithEarly: rows.filter((row) => row.earlyIncidents > 0).length,
        attendedDays,
        lateIncidents,
        earlyIncidents,
        bothIncidents,
        totalIncidents,
        lateRate: rateOf(lateIncidents, attendedDays),
        earlyRate: rateOf(earlyIncidents, attendedDays),
        incidentRate,
        totalLateMinutes,
        totalEarlyMinutes,
        totalMinutes,
        averageLateMinutes: lateIncidents > 0 ? Math.round((totalLateMinutes / lateIncidents) * 10) / 10 : null,
        averageEarlyMinutes: earlyIncidents > 0 ? Math.round((totalEarlyMinutes / earlyIncidents) * 10) / 10 : null,
        averageMinutes: totalIncidents > 0 ? Math.round((totalMinutes / totalIncidents) * 10) / 10 : null,
        maxLateMinutes: rows.reduce((max, row) => Math.max(max, Number(row.maxLateMinutes) || 0), 0),
        maxEarlyMinutes: rows.reduce((max, row) => Math.max(max, Number(row.maxEarlyMinutes) || 0), 0),
        maxMinutes: rows.reduce((max, row) => Math.max(max, Number(row.maxMinutes) || 0), 0),
        coveredMinutes,
        uncoveredMinutes: Math.max(0, totalMinutes - coveredMinutes),
        coveredIncidents: sumBy(rows, "coveredIncidents"),
        uncoveredIncidents: sumBy(rows, "uncoveredIncidents"),
        classification: classify(incidentRate),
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
            const rateA = a.incidentRate === null ? -1 : a.incidentRate;
            const rateB = b.incidentRate === null ? -1 : b.incidentRate;
            return rateB - rateA
                || b.totalMinutes - a.totalMinutes
                || a.department.localeCompare(b.department, "vi");
        });
};

const buildSeverity = (records, flag) => {
    const items = records.filter((record) => record[flag]);
    const total = items.length;

    return SEVERITY_BUCKETS.map((bucket) => {
        const minutesField = flag === "late" ? "lateMinutes" : "earlyMinutes";
        const count = items.filter(
            (record) => record[minutesField] >= bucket.min && record[minutesField] <= bucket.max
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
            buckets.set(key, {
                key,
                label: labelFor(key),
                attendedDays: 0,
                lateIncidents: 0,
                earlyIncidents: 0,
                incidents: 0,
                lateMinutes: 0,
                earlyMinutes: 0,
                minutes: 0
            });
        }
        return buckets.get(key);
    };

    for (const row of computedRows) {
        for (const date of row.attendedDateSet) ensureBucket(keyFor(date)).attendedDays += 1;
        for (const incident of row.incidents) {
            const bucket = ensureBucket(keyFor(incident.date));
            bucket.incidents += 1;
            if (incident.late) bucket.lateIncidents += 1;
            if (incident.early) bucket.earlyIncidents += 1;
            bucket.lateMinutes += incident.lateMinutes;
            bucket.earlyMinutes += incident.earlyMinutes;
            bucket.minutes += incident.totalMinutes;
        }
    }

    return [...buckets.values()]
        .filter((bucket) => bucket.attendedDays > 0)
        .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
        .map((bucket) => ({
            ...bucket,
            rate: Math.round((bucket.incidents / bucket.attendedDays) * 100)
        }));
};

const sortRows = (rows, sort) => {
    const byName = (a, b) => a.fullName.localeCompare(b.fullName, "vi");
    const byCodeDesc = (a, b) => String(b.employeeCode || "").localeCompare(String(a.employeeCode || ""), "vi");
    const rateDesc = (a, b) => {
        const valueA = a.incidentRate === null ? -1 : a.incidentRate;
        const valueB = b.incidentRate === null ? -1 : b.incidentRate;
        return valueB - valueA;
    };
    const sorters = {
        code: byCodeDesc,
        minutes: (a, b) => b.totalMinutes - a.totalMinutes || b.totalIncidents - a.totalIncidents || byCodeDesc(a, b),
        count: (a, b) => b.totalIncidents - a.totalIncidents || b.totalMinutes - a.totalMinutes || byCodeDesc(a, b),
        rate: (a, b) => rateDesc(a, b) || b.totalMinutes - a.totalMinutes || byCodeDesc(a, b),
        late: (a, b) => b.totalLateMinutes - a.totalLateMinutes || b.lateIncidents - a.lateIncidents || byCodeDesc(a, b),
        early: (a, b) => b.totalEarlyMinutes - a.totalEarlyMinutes || b.earlyIncidents - a.earlyIncidents || byCodeDesc(a, b),
        name: byName
    };

    return [...rows].sort(sorters[sort] || sorters.code);
};

const buildEmptyEmployeeRow = (employee) => ({
    employeeId: Number(employee.id),
    employeeCode: employee.employee_code,
    fullName: employee.full_name,
    department: employee.department || "Chưa phân phòng",
    attendedDays: 0,
    lateIncidents: 0,
    earlyIncidents: 0,
    bothIncidents: 0,
    totalIncidents: 0,
    lateRate: null,
    earlyRate: null,
    incidentRate: null,
    totalLateMinutes: 0,
    totalEarlyMinutes: 0,
    totalMinutes: 0,
    averageLateMinutes: null,
    averageEarlyMinutes: null,
    averageMinutes: null,
    maxLateMinutes: 0,
    maxEarlyMinutes: 0,
    maxMinutes: 0,
    coveredMinutes: 0,
    uncoveredMinutes: 0,
    coveredIncidents: 0,
    uncoveredIncidents: 0,
    classification: classify(null),
    trendDelta: null
});

export const getEmptyLateEarlyReport = ({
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
    lateSeverity: buildSeverity([], "late"),
    earlySeverity: buildSeverity([], "early"),
    trend: [],
    records: []
});

export const buildLateEarlyReport = async ({
    fromDate,
    toDate,
    department = "",
    search = "",
    sort = "code"
} = {}) => {
    const filters = { fromDate, toDate, department, search, sort };
    const employees = await getDiligenceEmployees({ department, search });

    if (employees.length === 0) {
        return getEmptyLateEarlyReport(filters);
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
            lateSeverity: buildSeverity([], "late"),
            earlySeverity: buildSeverity([], "early"),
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
        previousStats.map((row) => [row.employeeId, row.incidentRate])
    );

    const rows = computed.map(({ incidents, attendedDateSet, ...publicRow }) => {
        const previousRate = previousRates.get(publicRow.employeeId);
        const trendDelta = publicRow.incidentRate !== null
            && previousRate !== null
            && previousRate !== undefined
            ? publicRow.incidentRate - previousRate
            : null;
        return { ...publicRow, trendDelta };
    });

    const summary = buildAggregate(rows);
    const previousAggregate = buildAggregate(
        previousStats.map(({ incidents, attendedDateSet, ...publicRow }) => publicRow)
    );
    summary.previousRate = previousAggregate.incidentRate;
    summary.trendDelta = summary.incidentRate !== null && previousAggregate.incidentRate !== null
        ? summary.incidentRate - previousAggregate.incidentRate
        : null;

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
            if (a.employeeCode !== b.employeeCode) return String(b.employeeCode || "").localeCompare(String(a.employeeCode || ""), "vi");
            return b.totalMinutes - a.totalMinutes;
        });

    return {
        filters,
        range,
        summary,
        employees: sortRows(rows, sort),
        departments: buildDepartments(rows),
        lateSeverity: buildSeverity(records, "late"),
        earlySeverity: buildSeverity(records, "early"),
        trend: buildTrend(computed, fromDate, effectiveTo, range.granularity),
        records
    };
};

export const LATE_EARLY_RATE_CLASSIFICATIONS = LATE_EARLY_CLASSIFICATIONS;
