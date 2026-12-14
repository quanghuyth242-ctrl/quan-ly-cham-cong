import {
    getDiligenceEmployees,
    getDiligenceMakeupDays,
    getDailySchedules,
    getDailyDayStatuses,
    getLatenessAttendance
} from "../models/attendance.js";
import { getDbWeekday, getWeeklyRestWeekday, WEEKDAY_LABELS } from "../utils/weeklyRestDay.js";

/**
 * Báo cáo chấm công theo ngày.
 *
 * Mỗi ngày công theo lịch phân ca được xếp vào một trong các nhóm:
 * - Đi làm: có chấm công đang có mặt (hoặc ngày làm bù đã bố trí).
 * - Nghỉ có phép: ngày nghỉ phép đã duyệt.
 * - Công tác: ngày có trạng thái công tác.
 * - Vắng không phép: ngày công theo lịch không đi làm, không nghỉ, không công tác.
 *
 * Trong nhóm đi làm, một ngày có thể vừa đi muộn vừa về sớm. Hai chỉ số này
 * được đếm độc lập để phản ánh đúng tình trạng giờ vào – giờ ra.
 */

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 24 * 60 * 60 * 1000;

const LEAVE_CATEGORY_LABELS = {
    annual: "Nghỉ phép năm",
    sick: "Nghỉ ốm",
    personal: "Nghỉ việc riêng",
    unpaid: "Nghỉ không lương",
    other: "Nghỉ khác"
};

const DEFAULT_SORT = "date_desc";

export const DAILY_SORTS = ["date_desc", "date_asc", "rate", "absent", "late"];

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

const rateOf = (part, total) => (total > 0 ? Math.round((part / total) * 100) : null);

const keyOf = (employeeId, date) => `${Number(employeeId)}|${date}`;

const isPresentStatus = (status) => {
    const value = String(status || "").toLowerCase();
    if (!value) return true;
    return !value.includes("absent") && !value.includes("vắng");
};

const normalizeSort = (sort) => (DAILY_SORTS.includes(sort) ? sort : DEFAULT_SORT);

const groupSchedules = (rows) => {
    const assignments = new Map();
    const byEmployee = new Map();

    for (const row of rows) {
        const assignmentId = Number(row.assignment_id);
        let assignment = assignments.get(assignmentId);

        if (!assignment) {
            assignment = {
                assignmentId,
                startDate: row.start_date,
                endDate: row.end_date,
                shiftCode: row.shift_code || "",
                shiftName: row.shift_name || "",
                morningStart: row.morning_start || "",
                morningEnd: row.morning_end || "",
                afternoonStart: row.afternoon_start || "",
                afternoonEnd: row.afternoon_end || "",
                workdays: new Set()
            };
            assignments.set(assignmentId, assignment);

            const employeeId = Number(row.employee_id);
            if (!byEmployee.has(employeeId)) byEmployee.set(employeeId, []);
            byEmployee.get(employeeId).push(assignment);
        }

        if (row.weekday !== null && row.weekday !== undefined) {
            assignment.workdays.add(Number(row.weekday));
        }
    }

    for (const list of byEmployee.values()) {
        for (const assignment of list) assignment.workdays = [...assignment.workdays];
    }

    return byEmployee;
};

const groupAttendance = (rows) => {
    const map = new Map();

    for (const row of rows) {
        const key = keyOf(row.employee_id, row.work_date);
        const existing = map.get(key);
        // Một ngày chỉ giữ một bản ghi; ưu tiên bản ghi có giờ vào.
        if (!existing || (!existing.check_in && row.check_in)) {
            map.set(key, row);
        }
    }

    return map;
};

const groupStatuses = (rows) => {
    const map = new Map();

    for (const row of rows) {
        const key = keyOf(row.employee_id, row.work_date);
        const existing = map.get(key);
        // Nếu vừa có nghỉ phép vừa có công tác, ưu tiên nghỉ phép đã duyệt.
        if (!existing || row.status === "leave") {
            map.set(key, row);
        }
    }

    return map;
};

const expandScheduledDates = (assignments, employee, fromDate, toDate) => {
    const dates = new Map();
    if (!assignments || assignments.length === 0 || fromDate > toDate) return dates;

    const restWeekday = getWeeklyRestWeekday(employee);

    for (const assignment of assignments) {
        const start = assignment.startDate > fromDate ? assignment.startDate : fromDate;
        const end = assignment.endDate < toDate ? assignment.endDate : toDate;
        if (start > end) continue;

        const workdays = Array.isArray(assignment.workdays) && assignment.workdays.length > 0
            ? assignment.workdays
            : [1, 2, 3, 4, 5, 6, 7];

        let current = start;
        while (current <= end) {
            const weekday = getDbWeekday(current);
            if (weekday !== restWeekday && workdays.includes(weekday) && !dates.has(current)) {
                dates.set(current, assignment);
            }
            current = addDays(current, 1);
        }
    }

    return dates;
};

const shiftRangeLabel = (start, end) => (start && end ? `${start} – ${end}` : start || end || "");

const buildEmployeeFacts = (employee, data, fromDate, toDate) => {
    const employeeId = Number(employee.id);
    const scheduledDates = expandScheduledDates(
        data.schedules.get(employeeId) || [],
        employee,
        fromDate,
        toDate
    );
    const department = employee.department || "Chưa phân phòng";
    const facts = [];

    for (const [date, schedule] of scheduledDates) {
        const key = keyOf(employeeId, date);
        const attendance = data.attendance.get(key) || null;
        const status = data.statuses.get(key) || null;
        const isMakeup = data.makeup.has(key);
        const checkIn = attendance?.check_in || "";
        const checkOut = attendance?.check_out || "";

        const present = (Boolean(attendance) && (isPresentStatus(attendance.status) || Boolean(checkIn)))
            || (isMakeup && !attendance);

        const rawStatus = String(attendance?.status || "").toLowerCase();
        const lateMinutes = present ? Math.max(0, Number(attendance?.late_minutes) || 0) : 0;
        const earlyMinutes = present ? Math.max(0, Number(attendance?.early_leave_minutes) || 0) : 0;
        const late = present && (lateMinutes > 0 || rawStatus.includes("late") || rawStatus.includes("muộn"));
        const early = present && (earlyMinutes > 0 || rawStatus.includes("early"));

        let kind = "absent";
        let statusLabel = "Vắng không phép";
        let note = "";
        let requestCode = "";
        let categoryLabel = "";

        if (present) {
            kind = "present";
            statusLabel = late && early
                ? "Đi muộn & về sớm"
                : late
                    ? "Đi muộn"
                    : early
                        ? "Về sớm"
                        : "Đúng giờ";

            if (isMakeup && !attendance) {
                statusLabel = "Đi làm bù";
                note = "Ngày làm bù theo đơn nghỉ";
            }
        } else if (status?.status === "business_trip") {
            kind = "business_trip";
            statusLabel = "Công tác";
            note = status.note || status.reason || "";
            requestCode = status.request_code || "";
        } else if (status?.status === "leave") {
            kind = "leave";
            categoryLabel = LEAVE_CATEGORY_LABELS[status.category] || "Nghỉ có phép";
            statusLabel = categoryLabel;
            note = status.note || status.reason || "";
            requestCode = status.request_code || "";
        } else if (attendance) {
            note = "Ghi nhận vắng mặt";
        }

        const scheduledStart = attendance?.scheduled_start || schedule?.morningStart || "";
        const scheduledEnd = attendance?.scheduled_end
            || schedule?.afternoonEnd
            || schedule?.morningEnd
            || "";

        facts.push({
            date,
            weekday: getDbWeekday(date),
            weekdayLabel: WEEKDAY_LABELS[getDbWeekday(date)] || "",
            employeeId,
            employeeCode: employee.employee_code,
            fullName: employee.full_name,
            department,
            kind,
            statusLabel,
            categoryLabel,
            requestCode,
            note,
            shiftCode: attendance?.shift_code || schedule?.shiftCode || "",
            shiftName: attendance?.shift_name || schedule?.shiftName || "",
            scheduledStart,
            scheduledEnd,
            shiftRange: shiftRangeLabel(scheduledStart, scheduledEnd),
            checkIn,
            checkOut,
            late,
            early,
            lateMinutes,
            earlyMinutes,
            isMakeup
        });
    }

    return facts;
};

const buildDays = (facts) => {
    const map = new Map();

    for (const fact of facts) {
        if (!map.has(fact.date)) {
            map.set(fact.date, {
                date: fact.date,
                weekday: fact.weekday,
                weekdayLabel: fact.weekdayLabel,
                scheduled: 0,
                present: 0,
                onTime: 0,
                late: 0,
                early: 0,
                leave: 0,
                businessTrip: 0,
                absent: 0,
                lateMinutes: 0,
                earlyMinutes: 0
            });
        }

        const bucket = map.get(fact.date);
        bucket.scheduled += 1;

        if (fact.kind === "present") {
            bucket.present += 1;
            if (!fact.late && !fact.early) bucket.onTime += 1;
            if (fact.late) bucket.late += 1;
            if (fact.early) bucket.early += 1;
            bucket.lateMinutes += fact.lateMinutes;
            bucket.earlyMinutes += fact.earlyMinutes;
        } else if (fact.kind === "leave") {
            bucket.leave += 1;
        } else if (fact.kind === "business_trip") {
            bucket.businessTrip += 1;
        } else {
            bucket.absent += 1;
        }
    }

    return [...map.values()]
        .map((bucket) => ({
            ...bucket,
            attendanceRate: rateOf(bucket.present, bucket.scheduled),
            lateRate: rateOf(bucket.late, bucket.present),
            absenceRate: rateOf(bucket.absent, bucket.scheduled)
        }))
        .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
};

const sumBy = (rows, field) => rows.reduce((total, row) => total + (Number(row[field]) || 0), 0);

const buildSummary = (days, employeeCount) => {
    const scheduledDays = sumBy(days, "scheduled");
    const presentDays = sumBy(days, "present");
    const absentDays = sumBy(days, "absent");
    const withData = days.filter((day) => day.scheduled > 0);
    const bestDay = withData.reduce((best, day) => {
        if (!best || day.attendanceRate > best.attendanceRate) return day;
        return best;
    }, null);
    const worstDay = withData.reduce((worst, day) => {
        if (!worst || day.attendanceRate < worst.attendanceRate) return day;
        return worst;
    }, null);

    return {
        employeeCount,
        daysWithData: withData.length,
        scheduledDays,
        presentDays,
        onTimeDays: sumBy(days, "onTime"),
        lateIncidents: sumBy(days, "late"),
        earlyIncidents: sumBy(days, "early"),
        leaveDays: sumBy(days, "leave"),
        businessTripDays: sumBy(days, "businessTrip"),
        excusedDays: sumBy(days, "leave") + sumBy(days, "businessTrip"),
        absentDays,
        totalLateMinutes: sumBy(days, "lateMinutes"),
        totalEarlyMinutes: sumBy(days, "earlyMinutes"),
        attendanceRate: rateOf(presentDays, scheduledDays),
        absenceRate: rateOf(absentDays, scheduledDays),
        lateRate: rateOf(sumBy(days, "late"), presentDays),
        averageDailyRate: withData.length > 0
            ? Math.round(withData.reduce((total, day) => total + day.attendanceRate, 0) / withData.length)
            : null,
        bestDay: bestDay
            ? { date: bestDay.date, weekdayLabel: bestDay.weekdayLabel, rate: bestDay.attendanceRate }
            : null,
        worstDay: worstDay
            ? { date: worstDay.date, weekdayLabel: worstDay.weekdayLabel, rate: worstDay.attendanceRate }
            : null,
        previousRate: null,
        trendDelta: null
    };
};

const buildDepartments = (facts) => {
    const groups = new Map();

    for (const fact of facts) {
        const key = fact.department || "Chưa phân phòng";
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(fact);
    }

    return [...groups.entries()]
        .map(([department, departmentFacts]) => {
            const employeeIds = new Set(departmentFacts.map((fact) => fact.employeeId));
            const days = buildDays(departmentFacts);
            const summary = buildSummary(days, employeeIds.size);

            return {
                department,
                employeeCount: employeeIds.size,
                daysWithData: summary.daysWithData,
                scheduledDays: summary.scheduledDays,
                presentDays: summary.presentDays,
                leaveDays: summary.leaveDays,
                businessTripDays: summary.businessTripDays,
                absentDays: summary.absentDays,
                lateIncidents: summary.lateIncidents,
                earlyIncidents: summary.earlyIncidents,
                attendanceRate: summary.attendanceRate,
                absenceRate: summary.absenceRate,
                averageDailyRate: summary.averageDailyRate
            };
        })
        .filter((row) => row.employeeCount > 0)
        .sort((a, b) => {
            const rateA = a.attendanceRate === null ? -1 : a.attendanceRate;
            const rateB = b.attendanceRate === null ? -1 : b.attendanceRate;
            return rateB - rateA
                || b.scheduledDays - a.scheduledDays
                || a.department.localeCompare(b.department, "vi");
        });
};

const sortDays = (days, sort) => {
    const newestFirst = (a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0);
    const sorters = {
        date_desc: newestFirst,
        date_asc: (a, b) => -newestFirst(a, b),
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

    return [...days].sort(sorters[sort] || sorters[DEFAULT_SORT]);
};

const sortRecords = (records) => [...records].sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    return String(b.employeeCode || "").localeCompare(String(a.employeeCode || ""), "vi");
});

const fetchDailyData = async (employeeIds, fromDate, toDate) => {
    const [schedules, attendance, statuses, makeup] = await Promise.all([
        getDailySchedules(employeeIds, fromDate, toDate),
        getLatenessAttendance(employeeIds, fromDate, toDate),
        getDailyDayStatuses(employeeIds, fromDate, toDate),
        getDiligenceMakeupDays(employeeIds, fromDate, toDate)
    ]);

    return {
        schedules: groupSchedules(schedules),
        attendance: groupAttendance(attendance),
        statuses: groupStatuses(statuses),
        makeup: new Set(makeup.map((row) => keyOf(row.employee_id, row.work_date)))
    };
};

const computeFacts = (employees, data, fromDate, toDate) => employees.flatMap(
    (employee) => buildEmployeeFacts(employee, data, fromDate, toDate)
);

/**
 * Gom dữ liệu chấm công theo ngày cho một khoảng ngày.
 *
 * Hàm này là lớp dùng chung cho các báo cáo cần "sự thật" cấp ngày
 * (mỗi nhân viên × mỗi ngày công theo lịch). Báo cáo theo tuần/tháng
 * gọi lại hàm này rồi tự nhóm theo kỳ.
 *
 * @param {{ fromDate: string, toDate: string, department?: string, search?: string }} options
 * @returns {Promise<{ employees: Array, facts: Array, effectiveTo: string|null, span: number }>}
 */
export const collectDailyFacts = async ({
    fromDate,
    toDate,
    department = "",
    search = ""
} = {}) => {
    const employees = await getDiligenceEmployees({ department, search });

    if (employees.length === 0) {
        return { employees: [], facts: [], effectiveTo: null, span: 0 };
    }

    const yesterday = addDays(getTodayString(), -1);
    const effectiveTo = toDate < yesterday ? toDate : yesterday;

    if (fromDate > effectiveTo) {
        return { employees, facts: [], effectiveTo: null, span: 0 };
    }

    const employeeIds = employees.map((employee) => Number(employee.id));
    const data = await fetchDailyData(employeeIds, fromDate, effectiveTo);
    const facts = computeFacts(employees, data, fromDate, effectiveTo);

    return {
        employees,
        facts,
        effectiveTo,
        span: daysBetween(fromDate, effectiveTo)
    };
};

const baseReport = ({
    filters,
    range,
    summary,
    days = [],
    records = [],
    departments = [],
    selectedDate = ""
}) => {
    const chronologicalDays = [...days].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    const fallbackDate = chronologicalDays.length > 0
        ? chronologicalDays[chronologicalDays.length - 1].date
        : "";
    const requestedDate = DATE_PATTERN.test(String(selectedDate || "")) ? selectedDate : "";
    const selectedDay = chronologicalDays.find((day) => day.date === requestedDate)
        || chronologicalDays.find((day) => day.date === fallbackDate)
        || null;
    const sortedRecords = sortRecords(records);

    return {
        filters: { ...filters, date: selectedDay?.date || "" },
        range,
        summary,
        days: sortDays(days, filters.sort),
        trend: chronologicalDays,
        records: sortedRecords,
        selectedDate: selectedDay?.date || "",
        selectedDay,
        dayRecords: selectedDay
            ? sortedRecords.filter((record) => record.date === selectedDay.date)
            : [],
        departments
    };
};

export const getEmptyDailyReport = ({
    fromDate = "",
    toDate = "",
    department = "",
    search = "",
    sort = DEFAULT_SORT,
    date = ""
} = {}) => baseReport({
    filters: { fromDate, toDate, department, search, sort: normalizeSort(sort) },
    range: {
        fromDate,
        toDate,
        effectiveTo: null,
        previousFrom: null,
        previousTo: null,
        days: 0
    },
    summary: buildSummary([], 0),
    selectedDate: date
});

export const buildDailyReport = async ({
    fromDate,
    toDate,
    department = "",
    search = "",
    sort = DEFAULT_SORT,
    date = ""
} = {}) => {
    const filters = { fromDate, toDate, department, search, sort: normalizeSort(sort) };
    const employees = await getDiligenceEmployees({ department, search });

    if (employees.length === 0) {
        return baseReport({
            filters,
            range: {
                fromDate,
                toDate,
                effectiveTo: null,
                previousFrom: null,
                previousTo: null,
                days: 0
            },
            summary: buildSummary([], 0),
            selectedDate: date
        });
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
        days: 0
    };

    if (fromDate > effectiveTo) {
        return baseReport({
            filters,
            range,
            summary: buildSummary([], employees.length),
            selectedDate: date
        });
    }

    const span = daysBetween(fromDate, effectiveTo);
    const previousTo = addDays(fromDate, -1);
    const previousFrom = addDays(previousTo, -(span - 1));
    range.effectiveTo = effectiveTo;
    range.previousFrom = previousFrom;
    range.previousTo = previousTo;
    range.days = span;

    const [data, previousData] = await Promise.all([
        fetchDailyData(employeeIds, fromDate, effectiveTo),
        fetchDailyData(employeeIds, previousFrom, previousTo)
    ]);

    const facts = computeFacts(employees, data, fromDate, effectiveTo);
    const previousFacts = computeFacts(employees, previousData, previousFrom, previousTo);

    const days = buildDays(facts);
    const previousDays = buildDays(previousFacts);
    const summary = buildSummary(days, employees.length);
    const previousSummary = buildSummary(previousDays, employees.length);

    summary.previousRate = previousSummary.attendanceRate;
    summary.trendDelta = summary.attendanceRate !== null && previousSummary.attendanceRate !== null
        ? summary.attendanceRate - previousSummary.attendanceRate
        : null;

    const records = facts
        .map((fact) => ({
            date: fact.date,
            weekdayLabel: fact.weekdayLabel,
            employeeId: fact.employeeId,
            employeeCode: fact.employeeCode,
            fullName: fact.fullName,
            department: fact.department,
            kind: fact.kind,
            statusLabel: fact.statusLabel,
            categoryLabel: fact.categoryLabel,
            requestCode: fact.requestCode,
            shiftCode: fact.shiftCode,
            shiftName: fact.shiftName,
            scheduledStart: fact.scheduledStart,
            scheduledEnd: fact.scheduledEnd,
            shiftRange: fact.shiftRange,
            checkIn: fact.checkIn,
            checkOut: fact.checkOut,
            late: fact.late,
            early: fact.early,
            lateMinutes: fact.lateMinutes,
            earlyMinutes: fact.earlyMinutes,
            note: fact.note
        }));

    return baseReport({
        filters,
        range,
        summary,
        days,
        records,
        departments: buildDepartments(facts),
        selectedDate: date
    });
};
