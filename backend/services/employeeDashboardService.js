import { db } from "../config/db.js";
import { getShiftForDate } from "./shiftScheduleService.js";
import { getTodayDateString } from "./attendanceService.js";

const pad = (value) => String(value).padStart(2, "0");

const toDateString = (date) =>
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

const formatTime = (value) => {
    if (!value) return "Chưa có dữ liệu";

    const date = value instanceof Date ? value : new Date(String(value).replace(" ", "T"));

    if (Number.isNaN(date.getTime())) return "Chưa có dữ liệu";

    return date.toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" });
};

const formatDate = (value) => {
    if (!value) return "Chưa có dữ liệu";

    const date = value instanceof Date ? value : new Date(`${String(value).slice(0, 10)}T00:00:00`);

    if (Number.isNaN(date.getTime())) return "Chưa có dữ liệu";

    return date.toLocaleDateString("vi-VN", {
        weekday: "long",
        day: "2-digit",
        month: "2-digit",
        year: "numeric"
    });
};

const STATUS_LABELS = {
    present: "Đúng giờ",
    on_time: "Đúng giờ",
    late: "Đi muộn",
    absent: "Vắng mặt"
};

const statusLabel = (status) => {
    const value = String(status || "").trim().toLowerCase();
    return STATUS_LABELS[value] || (status ? String(status) : "Chưa xác định");
};

const weekdayNames = ["Chủ nhật", "Thứ hai", "Thứ ba", "Thứ tư", "Thứ năm", "Thứ sáu", "Thứ bảy"];

const buildShift = (shift, workDate) => {
    if (!shift) return null;

    const isoWeekday = new Date(`${workDate}T00:00:00Z`).getUTCDay() || 7;
    const isWorkingDay = Array.isArray(shift.workdays) && shift.workdays.includes(isoWeekday);

    return {
        ...shift,
        weekdayLabel: weekdayNames[isoWeekday - 1] || "",
        isWorkingDay,
        timeRange: `${shift.morning_start} - ${shift.afternoon_end}`
    };
};

/**
 * Lấy toàn bộ dữ liệu cho trang tổng quan của nhân viên.
 * Mọi truy vấn đều nhận employeeId từ phiên đăng nhập; hàm không đọc
 * query/params/body để xác định nhân viên.
 */
export const getEmployeeDashboardData = async (employeeId) => {
    const today = getTodayDateString();
    const [year, month] = today.split("-");
    const monthStart = `${year}-${month}-01`;
    const nextMonth = new Date(Number(year), Number(month), 1);
    const monthEnd = toDateString(new Date(nextMonth.getTime() - 86400000));

    const [employeeRows, attendanceRows, monthRows, assignmentRows, deviceEventRows] =
        await Promise.all([
            db.execute(
                `SELECT id,
                        employee_code,
                        full_name,
                        email,
                        phone,
                        department
                   FROM employees
                  WHERE id = ?
                  LIMIT 1`,
                [employeeId]
            ),
            db.execute(
                `SELECT a.id,
                        a.work_date,
                        TIME_FORMAT(a.check_in, '%H:%i') AS check_in,
                        TIME_FORMAT(a.check_out, '%H:%i') AS check_out,
                        a.status
                   FROM attendance a
                  WHERE a.employee_id = ?
                    AND a.work_date = ?
                  LIMIT 1`,
                [employeeId, today]
            ),
            db.execute(
                `SELECT a.id,
                        a.work_date,
                        TIME_FORMAT(a.check_in, '%H:%i') AS check_in,
                        TIME_FORMAT(a.check_out, '%H:%i') AS check_out,
                        COALESCE(
                            ROUND(GREATEST(0, TIMESTAMPDIFF(MINUTE, a.check_in, a.check_out)) / 60, 2),
                            0
                        ) AS total_hours,
                        a.status
                   FROM attendance a
                  WHERE a.employee_id = ?
                    AND a.work_date BETWEEN ? AND ?
                  ORDER BY a.work_date DESC, a.id DESC`,
                [employeeId, monthStart, monthEnd]
            ),
            db.execute(
                `SELECT a.id,
                        a.start_date,
                        a.end_date,
                        a.status,
                        a.note,
                        s.shift_name,
                        s.shift_code,
                        TIME_FORMAT(s.morning_start, '%H:%i') AS morning_start,
                        TIME_FORMAT(s.afternoon_end, '%H:%i') AS afternoon_end
                   FROM employee_shift_assignments a
                  INNER JOIN work_shifts s ON s.id = a.shift_id
                  WHERE a.employee_id = ?
                  ORDER BY a.start_date DESC, a.id DESC
                  LIMIT 5`,
                [employeeId]
            ),
            db.execute(
                `SELECT d.work_date,
                        TIME_FORMAT(MIN(CASE WHEN d.direction = 'in' THEN d.punched_at END), '%H:%i') AS check_in,
                        TIME_FORMAT(MAX(CASE WHEN d.direction = 'out' THEN d.punched_at END), '%H:%i') AS check_out
                   FROM attendance_device_events d
                  WHERE d.employee_id = ?
                    AND d.work_date = ?
                  GROUP BY d.work_date
                  LIMIT 1`,
                [employeeId, today]
            )
        ]);

    const employee = employeeRows[0][0] || null;
    const shift = buildShift(await getShiftForDate(employeeId, today), today);
    const todayAttendance = attendanceRows[0][0] || null;
    const deviceEvents = deviceEventRows[0][0] || null;

    const checkIn = todayAttendance?.check_in
        ? formatTime(todayAttendance.check_in)
        : deviceEvents?.check_in
            ? formatTime(deviceEvents.check_in)
            : "Chưa có dữ liệu";
    const checkOut = todayAttendance?.check_out
        ? formatTime(todayAttendance.check_out)
        : deviceEvents?.check_out
            ? formatTime(deviceEvents.check_out)
            : "Chưa có dữ liệu";

    const monthRecords = monthRows[0].map((row) => ({
        ...row,
        workDateLabel: formatDate(row.work_date),
        statusLabel: statusLabel(row.status),
        totalHours: Number(row.total_hours || 0)
    }));

    const monthStats = monthRecords.reduce((totals, row) => {
        const status = String(row.status || "").trim().toLowerCase();

        if (status === "present" || status === "on_time") totals.present += 1;
        if (status === "late") totals.late += 1;
        if (status === "absent") totals.absent += 1;
        totals.hours += Number(row.total_hours || 0);
        return totals;
    }, { present: 0, late: 0, absent: 0, hours: 0 });
    monthStats.hours = Math.round(monthStats.hours * 100) / 100;

    const assignments = assignmentRows[0].map((row) => ({
        ...row,
        startDateLabel: formatDate(row.start_date),
        endDateLabel: formatDate(row.end_date),
        statusLabel: String(row.status) === "active" ? "Đang áp dụng" : "Đã hủy"
    }));

    return {
        employee: employee
            ? {
                id: employee.id,
                employeeCode: employee.employee_code,
                fullName: employee.full_name,
                email: employee.email,
                phone: employee.phone,
                department: employee.department
            }
            : null,
        today: today,
        todayLabel: formatDate(today),
        shift,
        checkIn,
        checkOut,
        monthRecords,
        monthStats,
        recentRequests: [],
        assignments,
        monthLabel: new Intl.DateTimeFormat("vi-VN", { month: "long", year: "numeric" })
            .format(new Date(Number(year), Number(month) - 1, 1))
    };
};
