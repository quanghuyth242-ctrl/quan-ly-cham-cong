import { collectDailyFacts } from "./attendanceDailyService.js";
import { getDbWeekday } from "../utils/weeklyRestDay.js";

/**
 * Báo cáo chấm công theo tuần/tháng.
 *
 * Báo cáo lấy "sự thật" cấp ngày từ `collectDailyFacts` (mỗi nhân viên × mỗi
 * ngày công theo lịch) rồi gom lại theo tuần hoặc tháng. Nhờ vậy các con số
 * luôn khớp với báo cáo chấm công theo ngày:
 * - Đi làm: có chấm công đang có mặt hoặc ngày làm bù đã bố trí.
 * - Nghỉ có phép: ngày nghỉ phép đã duyệt.
 * - Công tác: ngày có trạng thái công tác.
 * - Vắng không phép: ngày công theo lịch còn lại.
 *
 * Một tuần bắt đầu từ Thứ 2 (quy ước 1 = Thứ 2 ... 7 = Chủ nhật).
 * Khoảng ngày luôn được giới hạn đến hết ngày hôm qua.
 */

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 24 * 60 * 60 * 1000;

export const PERIOD_GROUPS = ["week", "month"];
export const PERIOD_SORTS = ["period_desc", "period_asc", "rate", "absent", "late"];

const DEFAULT_GROUP = "week";
const DEFAULT_SORT = "period_desc";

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

const getTodayString = () => {
    const now = new Date();
    return [
        now.getFullYear(),
        String(now.getMonth() + 1).padStart(2, "0"),
        String(now.getDate()).padStart(2, "0")
    ].join("-");
};

const rateOf = (part, total) => (total > 0 ? Math.round((part / total) * 100) : null);

const normalizeGroup = (group) => (PERIOD_GROUPS.includes(group) ? group : DEFAULT_GROUP);
const normalizeSort = (sort) => (PERIOD_SORTS.includes(sort) ? sort : DEFAULT_SORT);

const formatDayMonth = (value) => `${value.slice(8, 10)}/${value.slice(5, 7)}`;

const startOfWeek = (dateString) => addDays(dateString, -(getDbWeekday(dateString) - 1));

const endOfMonth = (dateString) => {
    const [year, month] = dateString.split("-").map(Number);
    return toDateString(new Date(Date.UTC(year, month, 0)));
};

const periodKeyOf = (dateString, group) => (
    group === "month" ? dateString.slice(0, 7) : startOfWeek(dateString)
);

const periodBounds = (key, group) => (
    group === "month"
        ? { start: `${key}-01`, end: endOfMonth(`${key}-01`) }
        : { start: key, end: addDays(key, 6) }
);

const periodLabel = (group, startDate, endDate, key) => {
    if (group === "month") {
        return `Tháng ${Number(key.slice(5, 7))}/${key.slice(0, 4)}`;
    }
    return `Tuần ${formatDayMonth(startDate)} – ${formatDayMonth(endDate)}`;
};

const periodShortLabel = (group, key) => (
    group === "month" ? `T${Number(key.slice(5, 7))}` : formatDayMonth(key)
);

const aggregate = (facts) => {
    const totals = {
        scheduled: facts.length,
        present: 0,
        onTime: 0,
        late: 0,
        early: 0,
        leave: 0,
        businessTrip: 0,
        absent: 0,
        lateMinutes: 0,
        earlyMinutes: 0
    };
    const dates = new Set();
    const employees = new Set();

    for (const fact of facts) {
        dates.add(fact.date);
        employees.add(fact.employeeId);

        if (fact.kind === "present") {
            totals.present += 1;
            if (!fact.late && !fact.early) totals.onTime += 1;
            if (fact.late) totals.late += 1;
            if (fact.early) totals.early += 1;
            totals.lateMinutes += fact.lateMinutes;
            totals.earlyMinutes += fact.earlyMinutes;
        } else if (fact.kind === "leave") {
            totals.leave += 1;
        } else if (fact.kind === "business_trip") {
            totals.businessTrip += 1;
        } else {
            totals.absent += 1;
        }
    }

    return {
        ...totals,
        workingDays: dates.size,
        employeeCount: employees.size,
        attendanceRate: rateOf(totals.present, totals.scheduled),
        absenceRate: rateOf(totals.absent, totals.scheduled),
        lateRate: rateOf(totals.late, totals.present)
    };
};

const buildPeriodGroups = (facts, group, fromDate, effectiveTo) => {
    const buckets = new Map();

    for (const fact of facts) {
        const key = periodKeyOf(fact.date, group);
        if (!buckets.has(key)) buckets.set(key, []);
        buckets.get(key).push(fact);
    }

    return [...buckets.entries()]
        .map(([key, bucketFacts]) => {
            const bounds = periodBounds(key, group);
            const startDate = bounds.start > fromDate ? bounds.start : fromDate;
            const endDate = bounds.end < effectiveTo ? bounds.end : effectiveTo;

            return {
                key,
                groupBy: group,
                startDate,
                endDate,
                label: periodLabel(group, startDate, endDate, key),
                shortLabel: periodShortLabel(group, key),
                facts: bucketFacts
            };
        })
        .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
};

const buildPeriodRows = (groups) => groups.map((group) => ({
    key: group.key,
    groupBy: group.groupBy,
    startDate: group.startDate,
    endDate: group.endDate,
    label: group.label,
    shortLabel: group.shortLabel,
    ...aggregate(group.facts)
}));

const buildEmployeeRows = (facts) => {
    const buckets = new Map();

    for (const fact of facts) {
        if (!buckets.has(fact.employeeId)) {
            buckets.set(fact.employeeId, {
                employeeId: fact.employeeId,
                employeeCode: fact.employeeCode,
                fullName: fact.fullName,
                department: fact.department,
                facts: []
            });
        }
        buckets.get(fact.employeeId).facts.push(fact);
    }

    return [...buckets.values()]
        .map((bucket) => ({
            employeeId: bucket.employeeId,
            employeeCode: bucket.employeeCode,
            fullName: bucket.fullName,
            department: bucket.department,
            ...aggregate(bucket.facts)
        }))
        .sort((a, b) => String(b.employeeCode || "").localeCompare(String(a.employeeCode || ""), "vi"));
};

const buildDepartments = (facts) => {
    const buckets = new Map();

    for (const fact of facts) {
        const department = fact.department || "Chưa phân phòng";
        if (!buckets.has(department)) buckets.set(department, []);
        buckets.get(department).push(fact);
    }

    return [...buckets.entries()]
        .map(([department, departmentFacts]) => ({
            department,
            ...aggregate(departmentFacts)
        }))
        .sort((a, b) => {
            const rateA = a.attendanceRate === null ? -1 : a.attendanceRate;
            const rateB = b.attendanceRate === null ? -1 : b.attendanceRate;
            return rateB - rateA
                || b.scheduled - a.scheduled
                || a.department.localeCompare(b.department, "vi");
        });
};

const sumBy = (rows, field) => rows.reduce((total, row) => total + (Number(row[field]) || 0), 0);

const buildSummary = (rows, employeeCount) => {
    const withData = rows.filter((row) => row.scheduled > 0);
    const bestPeriod = withData.reduce((best, row) => {
        if (!best || row.attendanceRate > best.attendanceRate) return row;
        return best;
    }, null);
    const worstPeriod = withData.reduce((worst, row) => {
        if (!worst || row.attendanceRate < worst.attendanceRate) return row;
        return worst;
    }, null);

    const scheduledDays = sumBy(rows, "scheduled");
    const presentDays = sumBy(rows, "present");
    const absentDays = sumBy(rows, "absent");

    return {
        employeeCount,
        periodCount: rows.length,
        periodsWithData: withData.length,
        scheduledDays,
        presentDays,
        onTimeDays: sumBy(rows, "onTime"),
        lateIncidents: sumBy(rows, "late"),
        earlyIncidents: sumBy(rows, "early"),
        leaveDays: sumBy(rows, "leave"),
        businessTripDays: sumBy(rows, "businessTrip"),
        excusedDays: sumBy(rows, "leave") + sumBy(rows, "businessTrip"),
        absentDays,
        totalLateMinutes: sumBy(rows, "lateMinutes"),
        totalEarlyMinutes: sumBy(rows, "earlyMinutes"),
        attendanceRate: rateOf(presentDays, scheduledDays),
        absenceRate: rateOf(absentDays, scheduledDays),
        lateRate: rateOf(sumBy(rows, "late"), presentDays),
        averagePeriodRate: withData.length > 0
            ? Math.round(withData.reduce((total, row) => total + row.attendanceRate, 0) / withData.length)
            : null,
        bestPeriod: bestPeriod
            ? { key: bestPeriod.key, label: bestPeriod.label, rate: bestPeriod.attendanceRate }
            : null,
        worstPeriod: worstPeriod
            ? { key: worstPeriod.key, label: worstPeriod.label, rate: worstPeriod.attendanceRate }
            : null,
        previousRate: null,
        trendDelta: null
    };
};

const sortPeriods = (rows, sort) => {
    const newestFirst = (a, b) => (a.key < b.key ? 1 : a.key > b.key ? -1 : 0);
    const sorters = {
        period_desc: newestFirst,
        period_asc: (a, b) => -newestFirst(a, b),
        rate: (a, b) => {
            const rateA = a.attendanceRate === null ? 101 : a.attendanceRate;
            const rateB = b.attendanceRate === null ? 101 : b.attendanceRate;
            return rateA - rateB || b.absent - a.absent || newestFirst(a, b);
        },
        absent: (a, b) => b.absent - a.absent
            || (a.attendanceRate === null ? 101 : a.attendanceRate) - (b.attendanceRate === null ? 101 : b.attendanceRate)
            || newestFirst(a, b),
        late: (a, b) => b.late - a.late || b.absent - a.absent || newestFirst(a, b)
    };

    return [...rows].sort(sorters[sort] || sorters[DEFAULT_SORT]);
};

const baseReport = ({
    filters,
    range,
    rows = [],
    previousRows = [],
    groups = [],
    departments = [],
    employeeCount = 0
}) => {
    const chronological = [...rows].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    const fallbackKey = chronological.length > 0 ? chronological[chronological.length - 1].key : "";
    const requestedKey = String(filters.period || "");
    const selectedPeriod = chronological.find((row) => row.key === requestedKey)
        || chronological.find((row) => row.key === fallbackKey)
        || null;
    const selectedKey = selectedPeriod?.key || "";
    const selectedGroup = groups.find((group) => group.key === selectedKey) || null;

    const summary = buildSummary(rows, employeeCount);
    const previousSummary = buildSummary(previousRows, employeeCount);
    summary.previousRate = previousSummary.attendanceRate;
    summary.trendDelta = summary.attendanceRate !== null && previousSummary.attendanceRate !== null
        ? summary.attendanceRate - previousSummary.attendanceRate
        : null;

    const detailRows = groups.flatMap((group) => buildEmployeeRows(group.facts).map((employee) => ({
        periodKey: group.key,
        periodLabel: group.label,
        groupBy: group.groupBy,
        startDate: group.startDate,
        endDate: group.endDate,
        ...employee
    })));

    return {
        filters: { ...filters, period: selectedKey },
        range,
        summary,
        periods: sortPeriods(rows, filters.sort),
        trend: chronological,
        selectedPeriod,
        selectedKey,
        employees: selectedGroup ? buildEmployeeRows(selectedGroup.facts) : [],
        detailRows,
        departments
    };
};

const emptyRange = (fromDate, toDate) => ({
    fromDate,
    toDate,
    effectiveTo: null,
    previousFrom: null,
    previousTo: null,
    days: 0
});

export const getEmptyPeriodReport = ({
    fromDate = "",
    toDate = "",
    groupBy = DEFAULT_GROUP,
    department = "",
    search = "",
    sort = DEFAULT_SORT,
    period = ""
} = {}) => baseReport({
    filters: { fromDate, toDate, groupBy: normalizeGroup(groupBy), department, search, sort: normalizeSort(sort), period },
    range: emptyRange(fromDate, toDate)
});

export const buildPeriodReport = async ({
    fromDate,
    toDate,
    groupBy = DEFAULT_GROUP,
    department = "",
    search = "",
    sort = DEFAULT_SORT,
    period = ""
} = {}) => {
    const group = normalizeGroup(groupBy);
    const filters = { fromDate, toDate, groupBy: group, department, search, sort: normalizeSort(sort), period };
    const current = await collectDailyFacts({ fromDate, toDate, department, search });
    const range = emptyRange(fromDate, toDate);

    if (current.employees.length === 0 || !current.effectiveTo) {
        return baseReport({
            filters,
            range,
            employeeCount: current.employees.length
        });
    }

    const span = current.span > 0 ? current.span : 1;
    const previousTo = addDays(fromDate, -1);
    const previousFrom = addDays(previousTo, -(span - 1));

    range.effectiveTo = current.effectiveTo;
    range.previousFrom = previousFrom;
    range.previousTo = previousTo;
    range.days = current.span;

    const previous = await collectDailyFacts({ fromDate: previousFrom, toDate: previousTo, department, search });
    const previousFacts = previous.effectiveTo ? previous.facts : [];

    const groups = buildPeriodGroups(current.facts, group, fromDate, current.effectiveTo);
    const rows = buildPeriodRows(groups);

    const previousGroups = buildPeriodGroups(previousFacts, group, previousFrom, previousTo);
    const previousRows = buildPeriodRows(previousGroups);

    return baseReport({
        filters,
        range,
        rows,
        previousRows,
        groups,
        departments: buildDepartments(current.facts),
        employeeCount: current.employees.length
    });
};

export const getPeriodDefaults = (group) => {
    const today = getTodayString();
    const normalized = normalizeGroup(group);

    if (normalized === "month") {
        const [year, month] = today.split("-").map(Number);
        const start = new Date(Date.UTC(year, month - 1 - 5, 1));
        return {
            fromDate: start.toISOString().slice(0, 10),
            toDate: today,
            days: Math.round((parseDate(today) - start) / DAY_MS) + 1
        };
    }

    const fromDate = startOfWeek(addDays(today, -49));
    return {
        fromDate,
        toDate: today,
        days: Math.round((parseDate(today) - parseDate(fromDate)) / DAY_MS) + 1
    };
};
