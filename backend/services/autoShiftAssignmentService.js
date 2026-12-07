import { db } from "../config/db.js";
import { getWeeklyRestWeekday } from "../utils/weeklyRestDay.js";

const dateList = (startDate, endDate) => {
    const [sy, sm, sd] = startDate.split("-").map(Number);
    const [ey, em, ed] = endDate.split("-").map(Number);
    const current = new Date(Date.UTC(sy, sm - 1, sd, 12, 0, 0));
    const end = new Date(Date.UTC(ey, em - 1, ed, 12, 0, 0));
    const dates = [];

    while (current <= end) {
        dates.push(current.toISOString().slice(0, 10));
        current.setUTCDate(current.getUTCDate() + 1);
    }

    return dates;
};

const dbWeekday = (dateStr) => {
    const [year, month, day] = dateStr.split("-").map(Number);
    const jsDay = new Date(Date.UTC(year, month - 1, day, 12, 0, 0)).getUTCDay();
    return jsDay === 0 ? 7 : jsDay;
};

/**
 * Lập kế hoạch xoay ca theo từng ngày.
 * - Chỉ xét nhân viên đang hoạt động (và phòng ban nếu có lọc).
 * - Mỗi nhân viên nhận tối đa 1 ca/ngày; ngày đã có lịch được giữ nguyên.
 * - Ca được xoay đều theo thứ tự ngày để tránh dồn ca cho một nhóm người.
 * - Mọi ca đang hoạt động đều có thể áp dụng cho mọi ngày trong tuần.
 * - Mỗi nhân viên có 1 ngày nghỉ/tuần, xoay theo mã nhân viên.
 * Không ghi dữ liệu.
 */
export const buildAutoPlan = async ({
    startDate,
    endDate,
    department = "",
    mode = "rotate",
    shiftIds = []
}) => {
    const empConditions = ["is_active = 1"];
    const empParams = [];

    if (department) {
        empConditions.push("department = ?");
        empParams.push(department);
    }

    const [employees] = await db.execute(
        `SELECT id, employee_code, full_name, department, weekly_rest_weekday
           FROM employees
          WHERE ${empConditions.join(" AND ")}
          ORDER BY department ASC, LENGTH(employee_code) ASC, employee_code ASC, id ASC`,
        empParams
    );

    const [shiftRows] = await db.execute(
        `SELECT s.id,
                s.shift_code,
                s.shift_name,
                TIME_FORMAT(s.morning_start, '%H:%i') AS morning_start,
                TIME_FORMAT(s.afternoon_end, '%H:%i') AS afternoon_end
           FROM work_shifts s
          WHERE s.status = 1
          ORDER BY s.shift_code ASC, s.id ASC`
    );

    const shifts = shiftRows;

    const allowedIds = new Set(shiftIds.map(Number));
    const selectedShifts = allowedIds.size === 0
        ? shifts
        : shifts.filter((shift) => allowedIds.has(Number(shift.id)));

    const [overlaps] = await db.execute(
        `SELECT a.employee_id,
                a.shift_id,
                s.shift_name,
                DATE_FORMAT(a.start_date, '%Y-%m-%d') AS start_date,
                DATE_FORMAT(a.end_date, '%Y-%m-%d') AS end_date
           FROM employee_shift_assignments a
          INNER JOIN work_shifts s ON s.id = a.shift_id
          WHERE a.status = 'active'
            AND a.start_date <= ?
            AND a.end_date >= ?`,
        [endDate, startDate]
    );

    const existingByEmployee = new Map();
    for (const row of overlaps) {
        if (!existingByEmployee.has(row.employee_id)) {
            existingByEmployee.set(row.employee_id, []);
        }
        existingByEmployee.get(row.employee_id).push(row);
    }

    const days = dateList(startDate, endDate);
    const planned = [];
    const skipped = [];
    const restDays = [];
    const summaryMap = new Map();
    const employeesWithPlan = new Set();

    for (const [dayIndex, date] of days.entries()) {
        const weekday = dbWeekday(date);

        // Không có ca đang hoạt động nào thì bỏ qua ngày.
        if (selectedShifts.length === 0) continue;

        const freeEmployees = [];

        for (const employee of employees) {
            const existing = (existingByEmployee.get(employee.id) || []).find(
                (item) => item.start_date <= date && item.end_date >= date
            );

            if (existing) {
                skipped.push({
                    date,
                    employeeId: employee.id,
                    employeeCode: employee.employee_code,
                    fullName: employee.full_name,
                    department: employee.department || "",
                    reason: `Đã có ca "${existing.shift_name}" (${existing.start_date} – ${existing.end_date})`
                });
                continue;
            }

            if (weekday === getWeeklyRestWeekday(employee)) {
                restDays.push({
                    date,
                    weekday,
                    employeeId: employee.id,
                    employeeCode: employee.employee_code,
                    fullName: employee.full_name,
                    department: employee.department || ""
                });
                continue;
            }

            freeEmployees.push(employee);
        }

        for (const [employeeIndex, employee] of freeEmployees.entries()) {
            const shiftIndex = mode === "same"
                ? 0
                : (employeeIndex + dayIndex) % selectedShifts.length;
            const shift = selectedShifts[shiftIndex];
            const item = toPlanned(employee, shift, date);

            planned.push(item);
            employeesWithPlan.add(employee.id);

            const current = summaryMap.get(item.shiftId) || {
                shiftId: item.shiftId,
                shiftCode: item.shiftCode,
                shiftName: item.shiftName,
                count: 0
            };
            current.count += 1;
            summaryMap.set(item.shiftId, current);
        }
    }

    return {
        startDate,
        endDate,
        mode,
        department,
        daily: true,
        considered: employees.length,
        dayCount: days.length,
        employeeCount: employeesWithPlan.size,
        planned,
        skipped,
        restDays,
        restCount: restDays.length,
        summary: [...summaryMap.values()]
    };
};

const toPlanned = (employee, shift, date) => ({
    date,
    employeeId: employee.id,
    employeeCode: employee.employee_code,
    fullName: employee.full_name,
    department: employee.department || "",
    shiftId: shift.id,
    shiftCode: shift.shift_code,
    shiftName: shift.shift_name,
    timeLabel: `${shift.morning_start}–${shift.afternoon_end}`
});
