import { findAll as findAllEmployees } from "../models/EmployeeModel.js";

/**
 * Thống kê số lượng nhân viên theo phòng ban, chức vụ, trạng thái và thâm niên.
 *
 * Dữ liệu hiện có của bảng employees:
 * - created_at: thời điểm tạo hồ sơ nhân viên.
 * - deactivated_at: thời điểm ngừng hoạt động (được xoá khi kích hoạt lại).
 * - is_active: trạng thái hiện tại.
 *
 * Vì chưa có cột ngày vào làm riêng, báo cáo dùng created_at làm mốc gia nhập
 * và ghi rõ trên giao diện là "ngày tạo hồ sơ".
 */

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 24 * 60 * 60 * 1000;

const TENURE_BUCKETS = [
    { key: "under3", label: "Dưới 3 tháng", tone: "sky", maxMonths: 3 },
    { key: "3to6", label: "3 – 6 tháng", tone: "emerald", maxMonths: 6 },
    { key: "6to12", label: "6 – 12 tháng", tone: "green", maxMonths: 12 },
    { key: "1to3", label: "1 – 3 năm", tone: "amber", maxMonths: 36 },
    { key: "over3", label: "Trên 3 năm", tone: "orange", maxMonths: Infinity }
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
    return Math.max(0, Math.round((to.getTime() - from.getTime()) / DAY_MS));
};

const getTodayString = () => {
    const now = new Date();
    return [
        now.getFullYear(),
        String(now.getMonth() + 1).padStart(2, "0"),
        String(now.getDate()).padStart(2, "0")
    ].join("-");
};

const monthEndOf = (dateString) => {
    const [year, month] = dateString.split("-").map(Number);
    return toDateString(new Date(Date.UTC(year, month, 0)));
};

const formatMonthLabel = (dateString) => {
    const [year, month] = dateString.split("-");
    return `T${Number(month)}/${year}`;
};

const round1 = (value) => Math.round(value * 10) / 10;

const rateOf = (part, total) => (total > 0 ? Math.round((part / total) * 100) : null);

const isInRange = (value, fromDate, toDate) => (
    Boolean(value) && value >= fromDate && value <= toDate
);

const normalizeEmployee = (row) => {
    const createdDate = row.created_date || null;
    const deactivatedDate = row.deactivated_date
        ? String(row.deactivated_date).slice(0, 10)
        : null;

    return {
        id: Number(row.id),
        employeeCode: row.employee_code || "",
        fullName: row.full_name || "",
        email: row.email || "",
        phone: row.phone || "",
        department: String(row.department || "").trim() || "Chưa phân phòng",
        position: String(row.position || "").trim() || "Chưa có chức vụ",
        active: Number(row.is_active) === 1,
        createdDate,
        deactivatedDate
    };
};

const isActiveOn = (employee, date) => Boolean(
    employee.createdDate
    && employee.createdDate <= date
    && (!employee.deactivatedDate || employee.deactivatedDate > date)
);

const isKnownOn = (employee, date) => Boolean(
    employee.createdDate && employee.createdDate <= date
);

const tenureMonthsOf = (employee, date) => {
    if (!employee.createdDate) return 0;
    const end = employee.deactivatedDate && employee.deactivatedDate <= date
        ? employee.deactivatedDate
        : date;
    return Math.max(0, round1(daysBetween(employee.createdDate, end) / 30.44));
};

const tenureBucketOf = (months) => (
    TENURE_BUCKETS.find((bucket) => months < bucket.maxMonths)
    || TENURE_BUCKETS[TENURE_BUCKETS.length - 1]
);

const groupCounts = (employees, keySelector, totalAsOf) => {
    const groups = new Map();

    for (const employee of employees) {
        const key = keySelector(employee);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(employee);
    }

    return [...groups.entries()].map(([name, members]) => ({
        name,
        total: members.length,
        share: rateOf(members.length, totalAsOf),
        active: members.filter((employee) => employee.activeAsOf).length,
        inactive: members.filter((employee) => !employee.activeAsOf).length,
        newHires: members.filter((employee) => employee.isNew).length,
        leavers: members.filter((employee) => employee.isLeft).length,
        netChange: members.filter((employee) => employee.isNew).length
            - members.filter((employee) => employee.isLeft).length
    })).sort((a, b) => (
        b.total - a.total
        || b.active - a.active
        || a.name.localeCompare(b.name, "vi")
    ));
};

const buildTrend = (employees, fromDate, toDate) => {
    const buckets = [];
    let year = Number(fromDate.slice(0, 4));
    let month = Number(fromDate.slice(5, 7));
    const endYear = Number(toDate.slice(0, 4));
    const endMonth = Number(toDate.slice(5, 7));

    while (year < endYear || (year === endYear && month <= endMonth)) {
        const key = `${year}-${String(month).padStart(2, "0")}`;
        const keyStart = `${key}-01`;
        const bucketStart = keyStart < fromDate ? fromDate : keyStart;
        const monthEnd = monthEndOf(keyStart);
        const bucketEnd = monthEnd > toDate ? toDate : monthEnd;
        const opening = employees.filter((employee) => (
            isActiveOn(employee, addDays(bucketStart, -1))
        )).length;
        const closing = employees.filter((employee) => isActiveOn(employee, bucketEnd)).length;
        const newHires = employees.filter((employee) => (
            isInRange(employee.createdDate, bucketStart, bucketEnd)
        )).length;
        const leavers = employees.filter((employee) => (
            isInRange(employee.deactivatedDate, bucketStart, bucketEnd)
        )).length;

        buckets.push({
            key,
            label: formatMonthLabel(key),
            startDate: bucketStart,
            endDate: bucketEnd,
            opening,
            closing,
            newHires,
            leavers,
            netChange: newHires - leavers
        });

        month += 1;
        if (month > 12) {
            month = 1;
            year += 1;
        }
    }

    return buckets;
};

const sortEmployees = (employees, sort) => {
    const byName = (a, b) => a.fullName.localeCompare(b.fullName, "vi");
    const byCodeDesc = (a, b) => String(b.employeeCode || "").localeCompare(String(a.employeeCode || ""), "vi");
    const sorters = {
        code: byCodeDesc,
        name: byName,
        newest: (a, b) => (a.createdDate < b.createdDate ? 1 : a.createdDate > b.createdDate ? -1 : byName(a, b)),
        tenure: (a, b) => b.tenureDays - a.tenureDays || byName(a, b),
        department: (a, b) => a.department.localeCompare(b.department, "vi") || byName(a, b)
    };

    return [...employees].sort(sorters[sort] || sorters.code);
};

const emptyReport = ({ fromDate, toDate, department, search, sort } = {}) => ({
    filters: { fromDate, toDate, department, search, sort },
    range: {
        fromDate,
        toDate,
        effectiveTo: null,
        days: 0,
        months: 0
    },
    summary: {
        total: 0,
        active: 0,
        inactive: 0,
        newHires: 0,
        leavers: 0,
        netChange: 0,
        openingActive: 0,
        closingActive: 0,
        turnoverRate: null,
        averageTenureMonths: 0,
        departmentsWithStaff: 0,
        positionsCount: 0,
        statusBreakdown: [
            { key: "active", label: "Đang làm việc", count: 0, percent: 0, tone: "emerald" },
            { key: "inactive", label: "Đã nghỉ", count: 0, percent: 0, tone: "slate" }
        ],
        tenureBreakdown: TENURE_BUCKETS.map((bucket) => ({
            ...bucket,
            count: 0,
            percent: 0
        }))
    },
    departments: [],
    positions: [],
    trend: [],
    joiners: [],
    leavers: [],
    employees: []
});

export const getEmptyHeadcountReport = (filters = {}) => emptyReport(filters);

export const buildHeadcountReport = async ({
    fromDate,
    toDate,
    department = "",
    search = "",
    sort = "code"
} = {}) => {
    const today = getTodayString();
    const effectiveTo = toDate < today ? toDate : today;
    const range = {
        fromDate,
        toDate,
        effectiveTo,
        days: 0,
        months: 0
    };

    if (fromDate > effectiveTo) {
        return emptyReport({ fromDate, toDate, department, search, sort });
    }

    const rows = await findAllEmployees({ department, search });
    const normalized = rows.map(normalizeEmployee);

    range.days = daysBetween(fromDate, effectiveTo) + 1;
    range.months = (Number(effectiveTo.slice(0, 4)) - Number(fromDate.slice(0, 4))) * 12
        + (Number(effectiveTo.slice(5, 7)) - Number(fromDate.slice(5, 7)))
        + 1;

    const scoped = normalized.map((employee) => {
        const activeAsOf = isActiveOn(employee, effectiveTo);
        const createdWithinPeriod = isInRange(employee.createdDate, fromDate, effectiveTo);
        const leftWithinPeriod = isInRange(employee.deactivatedDate, fromDate, effectiveTo);
        const tenureEnd = employee.deactivatedDate && employee.deactivatedDate <= effectiveTo
            ? employee.deactivatedDate
            : effectiveTo;

        return {
            ...employee,
            activeAsOf,
            isNew: createdWithinPeriod,
            isLeft: leftWithinPeriod,
            tenureDays: daysBetween(employee.createdDate || effectiveTo, tenureEnd),
            tenureMonths: tenureMonthsOf(employee, effectiveTo)
        };
    }).filter((employee) => isKnownOn(employee, effectiveTo));

    const activeEmployees = scoped.filter((employee) => employee.activeAsOf);
    const newHires = scoped.filter((employee) => employee.isNew);
    const leavers = scoped.filter((employee) => employee.isLeft);
    const openingActive = normalized.filter((employee) => (
        isActiveOn(employee, addDays(fromDate, -1))
    )).length;
    const averageHeadcount = (openingActive + activeEmployees.length) / 2;
    const averageTenureMonths = activeEmployees.length > 0
        ? round1(activeEmployees.reduce((total, employee) => total + employee.tenureMonths, 0) / activeEmployees.length)
        : 0;

    const tenureBreakdown = TENURE_BUCKETS.map((bucket) => {
        const count = activeEmployees.filter((employee) => (
            tenureBucketOf(employee.tenureMonths).key === bucket.key
        )).length;
        return {
            ...bucket,
            count,
            percent: rateOf(count, activeEmployees.length) || 0
        };
    });

    const departments = groupCounts(
        scoped,
        (employee) => employee.department,
        scoped.length
    );
    const positions = groupCounts(
        scoped,
        (employee) => employee.position,
        scoped.length
    );

    return {
        filters: { fromDate, toDate, department, search, sort },
        range,
        summary: {
            total: scoped.length,
            active: activeEmployees.length,
            inactive: scoped.length - activeEmployees.length,
            newHires: newHires.length,
            leavers: leavers.length,
            netChange: newHires.length - leavers.length,
            openingActive,
            closingActive: activeEmployees.length,
            turnoverRate: averageHeadcount > 0
                ? Math.round((leavers.length / averageHeadcount) * 100)
                : null,
            averageTenureMonths,
            departmentsWithStaff: departments.length,
            positionsCount: positions.length,
            statusBreakdown: [
                {
                    key: "active",
                    label: "Đang làm việc",
                    count: activeEmployees.length,
                    percent: rateOf(activeEmployees.length, scoped.length) || 0,
                    tone: "emerald"
                },
                {
                    key: "inactive",
                    label: "Đã nghỉ",
                    count: scoped.length - activeEmployees.length,
                    percent: rateOf(scoped.length - activeEmployees.length, scoped.length) || 0,
                    tone: "slate"
                }
            ],
            tenureBreakdown
        },
        departments,
        positions,
        trend: buildTrend(normalized, fromDate, effectiveTo),
        joiners: [...newHires]
            .sort((a, b) => (a.createdDate < b.createdDate ? 1 : a.createdDate > b.createdDate ? -1 : 0))
            .slice(0, 12),
        leavers: [...leavers]
            .sort((a, b) => (a.deactivatedDate < b.deactivatedDate ? 1 : a.deactivatedDate > b.deactivatedDate ? -1 : 0))
            .slice(0, 12),
        employees: sortEmployees(scoped, sort)
    };
};
