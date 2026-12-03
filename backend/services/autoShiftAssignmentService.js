import { db } from "../config/db.js";

const departmentKey = (value) => String(value || "").trim() || "Chưa phân phòng";

/**
 * Lập kế hoạch phân ca cho nhân viên chưa có lịch giao với khoảng ngày.
 * Không ghi dữ liệu. Nhân viên đã có lịch (dù chỉ trùng một phần) được bỏ qua.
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
        `SELECT id, employee_code, full_name, department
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

    const allowedIds = new Set(shiftIds.map(Number));
    const shifts = shiftRows.filter((shift) => allowedIds.has(Number(shift.id)));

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

    const covered = new Map();
    for (const row of overlaps) {
        if (!covered.has(row.employee_id)) covered.set(row.employee_id, row);
    }

    const planned = [];
    const skipped = [];
    const counts = new Map();

    for (const employee of employees) {
        const existing = covered.get(employee.id);
        if (!existing) continue;

        skipped.push({
            employeeId: employee.id,
            employeeCode: employee.employee_code,
            fullName: employee.full_name,
            department: employee.department || "",
            reason: `Đã có ca "${existing.shift_name}" (${existing.start_date} – ${existing.end_date})`
        });

        const key = `${departmentKey(employee.department)}:${existing.shift_id}`;
        counts.set(key, (counts.get(key) || 0) + 1);
    }

    const free = employees.filter((employee) => !covered.has(employee.id));

    if (mode === "same") {
        const shift = shifts[0];
        for (const employee of free) {
            planned.push(toPlanned(employee, shift));
        }
    } else {
        for (const employee of free) {
            const dept = departmentKey(employee.department);
            let chosen = shifts[0];
            let lowest = Infinity;

            for (const shift of shifts) {
                const current = counts.get(`${dept}:${shift.id}`) || 0;
                if (current < lowest) {
                    lowest = current;
                    chosen = shift;
                }
            }

            counts.set(`${dept}:${chosen.id}`, lowest + 1);
            planned.push(toPlanned(employee, chosen));
        }
    }

    const summaryMap = new Map();
    for (const item of planned) {
        const current = summaryMap.get(item.shiftId) || {
            shiftId: item.shiftId,
            shiftCode: item.shiftCode,
            shiftName: item.shiftName,
            count: 0
        };
        current.count += 1;
        summaryMap.set(item.shiftId, current);
    }

    return {
        startDate,
        endDate,
        mode,
        department,
        considered: employees.length,
        planned,
        skipped,
        summary: [...summaryMap.values()]
    };
};

const toPlanned = (employee, shift) => ({
    employeeId: employee.id,
    employeeCode: employee.employee_code,
    fullName: employee.full_name,
    department: employee.department || "",
    shiftId: shift.id,
    shiftCode: shift.shift_code,
    shiftName: shift.shift_name,
    timeLabel: `${shift.morning_start}–${shift.afternoon_end}`
});
