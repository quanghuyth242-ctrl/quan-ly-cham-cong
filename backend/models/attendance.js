import { db } from "../config/db.js";
import { notifyAttendanceChanged } from "../services/realtimeService.js";

const ATTENDANCE_STATUS_FILTERS = [
    "all",
    "checked_in",
    "checked_out",
    "not_checked_in",
    "late",
    "early_leave",
    "absent",
    "missing_checkout",
    "no_schedule",
    "needs_review",
    "overtime",
    "leave",
    "business_trip"
];

export const normalizeAttendanceStatus = (status) => {
    const value = String(status || "all").toLowerCase();

    return ATTENDANCE_STATUS_FILTERS.includes(value) ? value : "all";
};

const buildStatusCondition = (status) => {
    switch (status) {
        case "checked_in":
            return "a.check_in IS NOT NULL";
        case "checked_out":
            return "a.check_out IS NOT NULL";
        case "not_checked_in":
            return "a.check_in IS NULL AND ds.status IS NULL";
        case "late":
            return "a.status LIKE '%late%'";
        case "early_leave":
            return "a.status LIKE '%early_leave%'";
        case "absent":
        case "missing_checkout":
        case "no_schedule":
        case "needs_review":
        case "overtime":
        case "leave":
        case "business_trip":
            return null;
        default:
            return null;
    }
};

export const findEmployeeFullById = async (employeeId) => {
    const [rows] = await db.execute(
        `SELECT id,
                employee_code,
                full_name,
                department,
                email,
                phone,
                is_active
           FROM employees
          WHERE id = ?
          LIMIT 1`,
        [employeeId]
    );

    return rows[0] || null;
};

export const getDepartments = async () => {
    const [rows] = await db.execute(
        `SELECT DISTINCT department
           FROM employees
          WHERE department IS NOT NULL
            AND department <> ''
          ORDER BY department ASC`
    );

    return rows.map((row) => row.department);
};

export const getAllShifts = async () => {
    const [rows] = await db.execute(
        `SELECT id, shift_code, shift_name, status
           FROM work_shifts
          ORDER BY shift_code ASC`
    );

    return rows;
};

/**
 * Danh sách nhân viên kèm bản ghi chấm công của một ngày.
 * Nhân viên chưa chấm công vẫn xuất hiện để quản trị viên có thể
 * chấm công thủ công khi camera/nhận diện gặp sự cố.
 */
export const getRosterForDate = async ({
    date,
    search = "",
    department = "",
    status = "all",
    shiftId = null
} = {}) => {
    const conditions = [];
    const params = [date, date];

    const keyword = String(search || "").trim();

    if (keyword) {
        conditions.push("(e.full_name LIKE ? OR e.employee_code LIKE ?)");

        const like = `%${keyword}%`;
        params.push(like, like);
    }

    const departmentValue = String(department || "").trim();

    if (departmentValue) {
        conditions.push("e.department = ?");
        params.push(departmentValue);
    }

    const statusCondition = buildStatusCondition(
        normalizeAttendanceStatus(status)
    );

    if (statusCondition) {
        conditions.push(statusCondition);
    }

    if (shiftId !== null && shiftId !== undefined) {
        conditions.push(
            `EXISTS (
                SELECT 1
                  FROM employee_shift_assignments sa
                  INNER JOIN work_shifts ws
                    ON ws.id = sa.shift_id
                  INNER JOIN shift_workdays sw
                    ON sw.shift_id = ws.id
                   AND sw.weekday = WEEKDAY(?) + 1
                 WHERE sa.employee_id = e.id
                   AND sa.status = 'active'
                   AND ? BETWEEN sa.start_date AND sa.end_date
                   AND ws.id = ?
            )`
        );
        params.push(date, date, shiftId);
    }

    // Nhân viên đã ngừng hoạt động chỉ hiện khi có bản ghi chấm công của ngày đó
    // (để tra cứu lịch sử), không còn nằm trong danh sách chấm công hằng ngày.
    conditions.push("(e.is_active = 1 OR a.id IS NOT NULL)");

    const whereClause = conditions.length > 0
        ? `WHERE ${conditions.join(" AND ")}`
        : "";

    const sql = `
        SELECT e.id AS employee_id,
               e.employee_code,
               e.weekly_rest_weekday,
               e.full_name,
               e.department,
               e.email,
               e.phone,
               fp.id AS face_profile_id,
               a.id AS attendance_id,
               DATE_FORMAT(a.work_date, '%Y-%m-%d') AS work_date,
               a.check_in,
               a.check_out,
               a.check_in_latitude,
               a.check_in_longitude,
               a.check_in_accuracy_m,
               a.check_in_distance_m,
               a.check_out_latitude,
               a.check_out_longitude,
               a.check_out_accuracy_m,
               a.check_out_distance_m,
               a.record_source,
               ds.status AS day_status,
               ds.note AS day_status_note,
               ds.request_id AS day_status_request_id,
               TIME_FORMAT(ar.overtime_start_time, '%H:%i') AS overtime_start_time,
               TIME_FORMAT(ar.overtime_end_time, '%H:%i') AS overtime_end_time,
               COALESCE(
                   ROUND(GREATEST(0, TIMESTAMPDIFF(MINUTE, a.check_in, a.check_out)) / 60, 2),
                   0
               ) AS total_hours,
               a.status
          FROM employees e
          LEFT JOIN attendance a
            ON a.employee_id = e.id
           AND a.work_date = ?
          LEFT JOIN face_profiles fp
            ON fp.employee_id = e.id
          LEFT JOIN attendance_day_statuses ds
            ON ds.employee_id = e.id
           AND ds.work_date = ?
          LEFT JOIN attendance_requests ar
            ON ar.id = ds.request_id
          ${whereClause}
         ORDER BY e.employee_code ASC, e.id ASC
    `;

    const [rows] = await db.execute(sql, params);

    return rows;
};

export const findByEmployeeAndDateForUpdate = async (
    connection,
    employeeId,
    workDate
) => {
    const [rows] = await connection.execute(
        `SELECT id,
                employee_id,
                DATE_FORMAT(work_date, '%Y-%m-%d') AS work_date,
                check_in,
                check_out,
                check_in_latitude,
                check_in_longitude,
                check_in_accuracy_m,
                check_in_distance_m,
                check_out_latitude,
                check_out_longitude,
                check_out_accuracy_m,
                check_out_distance_m,
                status
           FROM attendance
          WHERE employee_id = ?
            AND work_date = ?
          FOR UPDATE`,
        [employeeId, workDate]
    );

    return rows[0] || null;
};

export const findByEmployeeAndDate = async (employeeId, workDate) => {
    const [rows] = await db.execute(
        `SELECT id,
                employee_id,
                DATE_FORMAT(work_date, '%Y-%m-%d') AS work_date,
                check_in,
                check_out,
                status
           FROM attendance
          WHERE employee_id = ?
            AND work_date = ?
          LIMIT 1`,
        [employeeId, workDate]
    );

    return rows[0] || null;
};

const findAttendanceById = async (connection, attendanceId) => {
    const [rows] = await connection.execute(
        `SELECT id,
                employee_id,
                DATE_FORMAT(work_date, '%Y-%m-%d') AS work_date,
                check_in,
                check_out,
                check_in_latitude,
                check_in_longitude,
                check_in_accuracy_m,
                check_in_distance_m,
                check_out_latitude,
                check_out_longitude,
                check_out_accuracy_m,
                check_out_distance_m,
                status
           FROM attendance
          WHERE id = ?
          LIMIT 1`,
        [attendanceId]
    );

    return rows[0] || null;
};

export const insertCheckIn = async (
    connection,
    { employeeId, workDate, checkIn, status, location = null }
) => {
    const [result] = await connection.execute(
        `INSERT INTO attendance (
            employee_id, work_date, check_in, check_out, status,
            check_in_latitude, check_in_longitude, check_in_accuracy_m, check_in_distance_m
         )
         VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?)`,
        [
            employeeId,
            workDate,
            checkIn,
            status,
            location?.latitude ?? null,
            location?.longitude ?? null,
            location?.accuracy ?? null,
            location?.distance_m ?? null
        ]
    );

    notifyAttendanceChanged();
    return findAttendanceById(connection, result.insertId);
};

export const updateCheckOut = async (
    connection,
    { attendanceId, checkOut, status, location = null }
) => {
    await connection.execute(
        `UPDATE attendance
            SET check_out = ?,
                status = ?,
                check_out_latitude = ?,
                check_out_longitude = ?,
                check_out_accuracy_m = ?,
                check_out_distance_m = ?
          WHERE id = ?`,
        [
            checkOut,
            status,
            location?.latitude ?? null,
            location?.longitude ?? null,
            location?.accuracy ?? null,
            location?.distance_m ?? null,
            attendanceId
        ]
    );

    notifyAttendanceChanged();
    return findAttendanceById(connection, attendanceId);
};

import { createHash } from "node:crypto";

const STATUS_VALUES = {
    present: "present",
    on_time: "present",
    "đúng giờ": "present",
    late: "late",
    "đi muộn": "late",
    absent: "absent",
    "vắng mặt": "absent"
};

const STATUS_LABELS = {
    present: "Đúng giờ",
    late: "Đi muộn",
    absent: "Vắng mặt"
};

const BASE_SELECT = `
    SELECT a.id,
           a.employee_id,
           e.employee_code,
           e.full_name AS employee_name,
           DATE_FORMAT(a.work_date, '%Y-%m-%d') AS work_date,
           TIME_FORMAT(a.check_in, '%H:%i') AS check_in,
           TIME_FORMAT(a.check_out, '%H:%i') AS check_out,
           a.check_in_latitude,
           a.check_in_longitude,
           a.check_in_accuracy_m,
           a.check_in_distance_m,
           a.check_out_latitude,
           a.check_out_longitude,
           a.check_out_accuracy_m,
           a.check_out_distance_m,
           a.record_source,
           COALESCE(
               ROUND(GREATEST(0, TIMESTAMPDIFF(MINUTE, a.check_in, a.check_out)) / 60, 2),
               0
           ) AS total_hours,
           a.status,
           CASE WHEN sw.shift_id IS NOT NULL THEN 1 ELSE 0 END AS has_schedule,
           CASE WHEN sw.shift_id IS NOT NULL THEN ws.shift_name ELSE NULL END AS shift_name,
           CASE WHEN sw.shift_id IS NOT NULL THEN ws.shift_code ELSE NULL END AS shift_code,
           CASE WHEN sw.shift_id IS NOT NULL THEN TIME_FORMAT(ws.morning_start, '%H:%i') ELSE NULL END AS scheduled_start,
           CASE WHEN sw.shift_id IS NOT NULL THEN TIME_FORMAT(ws.afternoon_end, '%H:%i') ELSE NULL END AS scheduled_end,
           CASE
               WHEN sw.shift_id IS NOT NULL
                AND a.check_in IS NOT NULL
                AND LOWER(COALESCE(a.status, '')) NOT IN ('absent', 'vắng mặt')
               THEN GREATEST(
                   TIMESTAMPDIFF(MINUTE, TIMESTAMP(a.work_date, ws.morning_start), a.check_in),
                   0
               )
               ELSE NULL
           END AS late_minutes,
           CASE
               WHEN sw.shift_id IS NOT NULL
                AND a.check_out IS NOT NULL
                AND LOWER(COALESCE(a.status, '')) NOT IN ('absent', 'vắng mặt')
               THEN GREATEST(
                   TIMESTAMPDIFF(MINUTE, a.check_out, TIMESTAMP(a.work_date, ws.afternoon_end)),
                   0
               )
               ELSE NULL
           END AS early_leave_minutes
      FROM attendance a
      INNER JOIN employees e ON e.id = a.employee_id
      LEFT JOIN employee_shift_assignments sa
        ON sa.employee_id = a.employee_id
       AND sa.status = 'active'
       AND a.work_date BETWEEN sa.start_date AND sa.end_date
      LEFT JOIN work_shifts ws
        ON ws.id = sa.shift_id
       AND ws.status = 1
      LEFT JOIN shift_workdays sw
        ON sw.shift_id = ws.id
       AND sw.weekday = WEEKDAY(a.work_date) + 1
`;

const mapRecord = (row) => {
    const rawStatus = String(row.status || "");
    const normalizedStatus = STATUS_VALUES[rawStatus.trim().toLocaleLowerCase()] || rawStatus;

    return {
        ...row,
        status: normalizedStatus,
        status_label: STATUS_LABELS[normalizedStatus] || rawStatus || "Chưa xác định",
        total_hours: Number(row.total_hours || 0),
        has_schedule: Boolean(Number(row.has_schedule)),
        late_minutes: row.late_minutes === null ? null : Number(row.late_minutes),
        early_leave_minutes: row.early_leave_minutes === null
            ? null
            : Number(row.early_leave_minutes)
    };
};

export const findAll = async () => {
    const [rows] = await db.execute(
        `${BASE_SELECT} ORDER BY e.employee_code DESC, a.work_date DESC, a.id DESC`
    );
    const latestByEmployee = new Map();

    for (const row of rows) {
        if (!latestByEmployee.has(row.employee_id)) {
            latestByEmployee.set(row.employee_id, mapRecord(row));
        }
    }

    return [...latestByEmployee.values()].sort((left, right) =>
        String(right.employee_code).localeCompare(String(left.employee_code), "en", { numeric: true })
    );
};

export const findById = async (id) => {
    const [rows] = await db.execute(
        "SELECT id, employee_id, work_date FROM attendance WHERE id = ? LIMIT 1",
        [id]
    );
    return rows[0] || null;
};

export const findEmployeeDetailsById = async (id) => {
    const [rows] = await db.execute(
        "SELECT id, employee_code, full_name FROM employees WHERE id = ? LIMIT 1",
        [id]
    );
    return rows[0] || null;
};

export const findHistoryByEmployee = async (employeeId) => {
    const [rows] = await db.execute(
        `SELECT a.id,
                a.employee_id,
                e.employee_code,
                e.full_name AS employee_name,
                DATE_FORMAT(a.work_date, '%Y-%m-%d') AS work_date,
                TIME_FORMAT(a.check_in, '%H:%i') AS check_in,
                TIME_FORMAT(a.check_out, '%H:%i') AS check_out,
                a.check_in_latitude,
                a.check_in_longitude,
                a.check_in_accuracy_m,
                a.check_in_distance_m,
                a.check_out_latitude,
                a.check_out_longitude,
                a.check_out_accuracy_m,
                a.check_out_distance_m,
                a.record_source,
                COALESCE(
                    ROUND(GREATEST(0, TIMESTAMPDIFF(MINUTE, a.check_in, a.check_out)) / 60, 2),
                    0
                ) AS total_hours,
                a.status,
                CASE WHEN sw.shift_id IS NOT NULL THEN 1 ELSE 0 END AS has_schedule,
                CASE WHEN sw.shift_id IS NOT NULL THEN ws.shift_name ELSE NULL END AS shift_name,
                CASE WHEN sw.shift_id IS NOT NULL THEN ws.shift_code ELSE NULL END AS shift_code,
                CASE WHEN sw.shift_id IS NOT NULL THEN TIME_FORMAT(ws.morning_start, '%H:%i') ELSE NULL END AS scheduled_start,
                CASE WHEN sw.shift_id IS NOT NULL THEN TIME_FORMAT(ws.afternoon_end, '%H:%i') ELSE NULL END AS scheduled_end,
                CASE
                    WHEN sw.shift_id IS NOT NULL
                     AND a.check_in IS NOT NULL
                     AND LOWER(COALESCE(a.status, '')) NOT IN ('absent', 'vắng mặt')
                    THEN GREATEST(TIMESTAMPDIFF(MINUTE, TIMESTAMP(a.work_date, ws.morning_start), a.check_in), 0)
                    ELSE NULL
                END AS late_minutes,
                CASE
                    WHEN sw.shift_id IS NOT NULL
                     AND a.check_out IS NOT NULL
                     AND LOWER(COALESCE(a.status, '')) NOT IN ('absent', 'vắng mặt')
                    THEN GREATEST(TIMESTAMPDIFF(MINUTE, a.check_out, TIMESTAMP(a.work_date, ws.afternoon_end)), 0)
                    ELSE NULL
                END AS early_leave_minutes
           FROM attendance a
           INNER JOIN employees e ON e.id = a.employee_id
           LEFT JOIN employee_shift_assignments sa
             ON sa.employee_id = a.employee_id
            AND sa.status = 'active'
            AND a.work_date BETWEEN sa.start_date AND sa.end_date
           LEFT JOIN work_shifts ws
             ON ws.id = sa.shift_id
            AND ws.status = 1
           LEFT JOIN shift_workdays sw
             ON sw.shift_id = ws.id
            AND sw.weekday = WEEKDAY(a.work_date) + 1
          WHERE a.employee_id = ?
          ORDER BY a.work_date DESC, a.id DESC`,
        [employeeId]
    );

    return rows.map((row) => {
        const rawStatus = String(row.status || "");
        const status = STATUS_VALUES[rawStatus.trim().toLocaleLowerCase()] || rawStatus;
        return {
            ...row,
            status,
            status_label: STATUS_LABELS[status] || rawStatus || "Chưa xác định",
            total_hours: Number(row.total_hours || 0),
            has_schedule: Boolean(Number(row.has_schedule)),
            late_minutes: row.late_minutes === null ? null : Number(row.late_minutes),
            early_leave_minutes: row.early_leave_minutes === null ? null : Number(row.early_leave_minutes)
        };
    });
};

const appendEmployeeExportFilters = (conditions, params, { department = "", search = "" } = {}) => {
    const departmentValue = String(department || "").trim();
    if (departmentValue) {
        conditions.push("e.department = ?");
        params.push(departmentValue);
    }

    const keyword = String(search || "").trim();
    if (keyword) {
        conditions.push("(e.full_name LIKE ? OR e.employee_code LIKE ?)");
        const like = `%${keyword}%`;
        params.push(like, like);
    }
};

export const exportAllHistory = async (fromDate = null, toDate = null, { department = "", search = "" } = {}) => {
    const conditions = [];
    const params = [];
    if (fromDate && toDate) {
        conditions.push("a.work_date BETWEEN ? AND ?");
        params.push(fromDate, toDate);
    }

    appendEmployeeExportFilters(conditions, params, { department, search });

    const whereClause = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
    const [rows] = await db.execute(`
        SELECT e.employee_code,
               e.full_name,
               e.department,
               DATE_FORMAT(a.work_date, '%Y-%m-%d') AS work_date,
               TIME_FORMAT(a.check_in, '%H:%i') AS check_in,
               TIME_FORMAT(a.check_out, '%H:%i') AS check_out,
               a.check_in_latitude,
               a.check_in_longitude,
               a.check_in_accuracy_m,
               a.check_in_distance_m,
               a.check_out_latitude,
               a.check_out_longitude,
               a.check_out_accuracy_m,
               a.check_out_distance_m,
               LOWER(COALESCE(a.status, '')) AS status
          FROM attendance a
          INNER JOIN employees e ON e.id = a.employee_id
         ${whereClause}
         ORDER BY e.employee_code DESC, a.work_date DESC, a.id DESC
    `, params);
    return [rows];
};

export const getExportPreview = async (fromDate, toDate, { department = "", search = "" } = {}) => {
    const conditions = ["a.work_date BETWEEN ? AND ?"];
    const params = [fromDate, toDate];
    appendEmployeeExportFilters(conditions, params, { department, search });

    const [rows] = await db.execute(`
        SELECT COUNT(*) AS total_records,
               COUNT(DISTINCT a.employee_id) AS employee_count,
               COALESCE(SUM(LOWER(COALESCE(a.status, '')) IN ('present', 'on_time', 'đúng giờ', 'late', 'đi muộn')), 0) AS attended_records,
               COALESCE(SUM(LOWER(COALESCE(a.status, '')) IN ('absent', 'vắng mặt')), 0) AS absent_records,
               COALESCE(SUM(LOWER(COALESCE(a.status, '')) IN ('late', 'đi muộn')), 0) AS late_records,
               DATE_FORMAT(MIN(a.work_date), '%Y-%m-%d') AS first_date,
               DATE_FORMAT(MAX(a.work_date), '%Y-%m-%d') AS last_date
          FROM attendance a
          INNER JOIN employees e ON e.id = a.employee_id
         WHERE ${conditions.join(" AND ")}
    `, params);

    const row = rows[0] || {};
    return {
        totalRecords: Number(row.total_records) || 0,
        employeeCount: Number(row.employee_count) || 0,
        attendedRecords: Number(row.attended_records) || 0,
        absentRecords: Number(row.absent_records) || 0,
        lateRecords: Number(row.late_records) || 0,
        firstDate: row.first_date || null,
        lastDate: row.last_date || null
    };
};

export const findByEmployeeDate = async (employeeId, workDate, excludeId = null) => {
    const [rows] = await db.execute(
        `SELECT id
           FROM attendance
          WHERE employee_id = ?
            AND work_date = ?
            AND (? IS NULL OR id <> ?)
          LIMIT 1`,
        [employeeId, workDate, excludeId, excludeId]
    );
    return rows[0] || null;
};

export const findEmployeeById = async (id) => {
    const [rows] = await db.execute(
        "SELECT id FROM employees WHERE id = ? AND is_active = 1 LIMIT 1",
        [id]
    );
    return rows[0] || null;
};

export const getEmployees = async () => {
    const [rows] = await db.execute(`
        SELECT id, employee_code, full_name, department
          FROM employees
         WHERE is_active = 1
         ORDER BY full_name ASC
    `);
    return rows;
};

export const getScheduledAttendanceStatus = async (employeeId, workDate, checkIn) => {
    const [rows] = await db.execute(
        `SELECT TIME_FORMAT(ws.morning_start, '%H:%i') AS scheduled_start
           FROM employee_shift_assignments sa
           INNER JOIN work_shifts ws
             ON ws.id = sa.shift_id
            AND ws.status = 1
           INNER JOIN shift_workdays sw
             ON sw.shift_id = ws.id
            AND sw.weekday = WEEKDAY(?) + 1
          WHERE sa.employee_id = ?
            AND sa.status = 'active'
            AND ? BETWEEN sa.start_date AND sa.end_date
          ORDER BY sa.start_date DESC
          LIMIT 1`,
        [workDate, employeeId, workDate]
    );

    return rows[0] && checkIn > rows[0].scheduled_start ? "late" : "present";
};

// Ngày làm bù được tính như một ngày công bình thường trong báo cáo:
// gộp bản ghi chấm công thực tế với các ngày làm bù chưa có chấm công.
// Đồng thời gắn số phút bù về sớm đã duyệt để ngày về sớm được tính đủ công.
const WORK_RECORDS_CTE = `
    WITH early_makeup AS (
        SELECT employee_id, work_date, SUM(early_minutes) AS minutes
          FROM early_makeup_adjustments
         GROUP BY employee_id, work_date
    ),
    work_records AS (
        SELECT a.employee_id, a.work_date, a.check_in, a.check_out, a.status,
               COALESCE(em.minutes, 0) AS early_makeup_minutes
          FROM attendance a
          LEFT JOIN early_makeup em
            ON em.employee_id = a.employee_id
           AND em.work_date = a.work_date
        UNION ALL
        SELECT m.employee_id, m.makeup_date AS work_date,
               CASE WHEN s.morning_start IS NOT NULL
                    THEN TIMESTAMP(m.makeup_date, s.morning_start) END AS check_in,
               CASE WHEN s.afternoon_end IS NOT NULL
                    THEN TIMESTAMP(m.makeup_date, s.afternoon_end) END AS check_out,
               'present' AS status,
               0 AS early_makeup_minutes
          FROM leave_makeup_days m
          LEFT JOIN work_shifts s ON s.id = m.shift_id
         WHERE NOT EXISTS (
             SELECT 1 FROM attendance a
              WHERE a.employee_id = m.employee_id
                AND a.work_date = m.makeup_date
         )
    )
`;

export const getReportSummary = async (fromDate, toDate) => {
    const [rows] = await db.execute(
        `${WORK_RECORDS_CTE}
         SELECT COUNT(*) AS total_records,
                COALESCE(SUM(
                    LOWER(COALESCE(status, '')) IN ('present', 'on_time', 'đúng giờ')
                    OR (status = 'early_leave' AND early_makeup_minutes > 0)
                ), 0) AS present,
                COALESCE(SUM(LOWER(COALESCE(status, '')) IN ('late', 'đi muộn')), 0) AS late,
                COALESCE(SUM(LOWER(COALESCE(status, '')) IN ('absent', 'vắng mặt')), 0) AS absent,
                COALESCE(SUM(status = 'early_leave'), 0) AS early_leave,
                COALESCE(SUM(CASE WHEN early_makeup_minutes > 0 THEN 1 ELSE 0 END), 0) AS early_makeup,
                COALESCE(SUM(early_makeup_minutes), 0) AS early_makeup_minutes,
                COALESCE(ROUND(SUM(
                    CASE
                        WHEN check_in IS NOT NULL AND check_out IS NOT NULL
                        THEN GREATEST(0, TIMESTAMPDIFF(MINUTE, check_in, check_out)) / 60
                        ELSE 0
                    END
                ), 2), 0) AS total_hours
           FROM work_records
          WHERE work_date BETWEEN ? AND ?`,
        [fromDate, toDate]
    );

    return {
        total_records: Number(rows[0].total_records),
        present: Number(rows[0].present),
        late: Number(rows[0].late),
        absent: Number(rows[0].absent),
        early_leave: Number(rows[0].early_leave),
        early_makeup: Number(rows[0].early_makeup),
        early_makeup_minutes: Number(rows[0].early_makeup_minutes),
        total_hours: Number(rows[0].total_hours)
    };
};

export const getEmployeeReport = async (fromDate, toDate, { department = "", search = "" } = {}) => {
    const departmentValue = String(department || "").trim();
    const keyword = String(search || "").trim();
    const like = `%${keyword}%`;

    const [rows] = await db.execute(
        `${WORK_RECORDS_CTE}
         SELECT e.id,
                e.employee_code,
                e.full_name,
                e.department,
                COUNT(w.employee_id) AS total_records,
                COALESCE(SUM(
                    LOWER(COALESCE(w.status, '')) IN ('present', 'on_time', 'đúng giờ')
                    OR (w.status = 'early_leave' AND w.early_makeup_minutes > 0)
                ), 0) AS present,
                COALESCE(SUM(LOWER(COALESCE(w.status, '')) IN ('late', 'đi muộn')), 0) AS late,
                COALESCE(SUM(LOWER(COALESCE(w.status, '')) IN ('absent', 'vắng mặt')), 0) AS absent,
                COALESCE(SUM(w.status = 'early_leave'), 0) AS early_leave,
                COALESCE(SUM(CASE WHEN w.early_makeup_minutes > 0 THEN 1 ELSE 0 END), 0) AS early_makeup,
                COALESCE(SUM(w.early_makeup_minutes), 0) AS early_makeup_minutes,
                COALESCE(ROUND(SUM(
                    CASE
                        WHEN w.check_in IS NOT NULL AND w.check_out IS NOT NULL
                        THEN GREATEST(0, TIMESTAMPDIFF(MINUTE, w.check_in, w.check_out)) / 60
                        ELSE 0
                    END
                ), 2), 0) AS total_hours
           FROM employees e
           LEFT JOIN work_records w
             ON w.employee_id = e.id
            AND w.work_date BETWEEN ? AND ?
          WHERE (? = '' OR e.department = ?)
            AND (? = '' OR e.full_name LIKE ? OR e.employee_code LIKE ?)
          GROUP BY e.id, e.employee_code, e.full_name, e.department
         HAVING COUNT(w.employee_id) > 0
          ORDER BY e.employee_code DESC`,
        [fromDate, toDate, departmentValue, departmentValue, keyword, like, like]
    );

    return rows.map((row) => {
        const totalRecords = Number(row.total_records);
        const present = Number(row.present);
        const late = Number(row.late);

        return {
            ...row,
            total_records: totalRecords,
            present,
            late,
            absent: Number(row.absent),
            early_leave: Number(row.early_leave),
            early_makeup: Number(row.early_makeup),
            early_makeup_minutes: Number(row.early_makeup_minutes),
            total_hours: Number(row.total_hours),
            attendance_rate: totalRecords > 0
                ? Math.round(((present + late) / totalRecords) * 100)
                : 0
        };
    });
};

// ===== Dữ liệu cho báo cáo thống kê chuyên cần =====
const normalizeEmployeeIds = (employeeIds) => [...new Set(
    (employeeIds || [])
        .map((id) => Number(id))
        .filter((id) => Number.isSafeInteger(id) && id > 0)
)];

export const getDiligenceEmployees = async ({ department = "", search = "" } = {}) => {
    const conditions = ["is_active = 1"];
    const params = [];
    const departmentValue = String(department || "").trim();

    if (departmentValue) {
        conditions.push("department = ?");
        params.push(departmentValue);
    }

    const keyword = String(search || "").trim();

    if (keyword) {
        conditions.push("(full_name LIKE ? OR employee_code LIKE ?)");
        const like = `%${keyword}%`;
        params.push(like, like);
    }

    const [rows] = await db.execute(`
        SELECT id, employee_code, full_name, department, weekly_rest_weekday
          FROM employees
         WHERE ${conditions.join(" AND ")}
         ORDER BY full_name ASC, id ASC
    `, params);

    return rows;
};

export const getDiligenceSchedules = async (employeeIds, fromDate, toDate) => {
    const ids = normalizeEmployeeIds(employeeIds);
    if (ids.length === 0) return [];

    const placeholders = ids.map(() => "?").join(", ");
    const [rows] = await db.execute(`
        SELECT a.id AS assignment_id,
               a.employee_id,
               DATE_FORMAT(GREATEST(a.start_date, ?), '%Y-%m-%d') AS start_date,
               DATE_FORMAT(LEAST(a.end_date, ?), '%Y-%m-%d') AS end_date,
               sw.weekday
          FROM employee_shift_assignments a
          INNER JOIN work_shifts s
            ON s.id = a.shift_id
           AND s.status = 1
          LEFT JOIN shift_workdays sw
            ON sw.shift_id = s.id
         WHERE a.employee_id IN (${placeholders})
           AND a.status = 'active'
           AND a.start_date <= ?
           AND a.end_date >= ?
         ORDER BY a.employee_id ASC, a.start_date ASC, a.id ASC, sw.weekday ASC
    `, [fromDate, toDate, ...ids, toDate, fromDate]);

    return rows;
};

export const getDiligenceAttendance = async (employeeIds, fromDate, toDate) => {
    const ids = normalizeEmployeeIds(employeeIds);
    if (ids.length === 0) return [];

    const placeholders = ids.map(() => "?").join(", ");
    const [rows] = await db.execute(`
        SELECT employee_id,
               DATE_FORMAT(work_date, '%Y-%m-%d') AS work_date,
               status,
               (check_in IS NOT NULL) AS has_check_in
          FROM attendance
         WHERE employee_id IN (${placeholders})
           AND work_date BETWEEN ? AND ?
         ORDER BY employee_id ASC, work_date ASC
    `, [...ids, fromDate, toDate]);

    return rows;
};

export const getDiligenceDayStatuses = async (employeeIds, fromDate, toDate) => {
    const ids = normalizeEmployeeIds(employeeIds);
    if (ids.length === 0) return [];

    const placeholders = ids.map(() => "?").join(", ");
    const [rows] = await db.execute(`
        SELECT employee_id,
               DATE_FORMAT(work_date, '%Y-%m-%d') AS work_date,
               status
          FROM attendance_day_statuses
         WHERE employee_id IN (${placeholders})
           AND work_date BETWEEN ? AND ?
         ORDER BY employee_id ASC, work_date ASC
    `, [...ids, fromDate, toDate]);

    return rows;
};

export const getDiligenceMakeupDays = async (employeeIds, fromDate, toDate) => {
    const ids = normalizeEmployeeIds(employeeIds);
    if (ids.length === 0) return [];

    const placeholders = ids.map(() => "?").join(", ");
    const [rows] = await db.execute(`
        SELECT employee_id,
               DATE_FORMAT(makeup_date, '%Y-%m-%d') AS work_date
          FROM leave_makeup_days
         WHERE employee_id IN (${placeholders})
           AND makeup_date BETWEEN ? AND ?
         ORDER BY employee_id ASC, makeup_date ASC
    `, [...ids, fromDate, toDate]);

    return rows;
};

export const getDiligenceLateMakeupDays = async (employeeIds, fromDate, toDate) => {
    const ids = normalizeEmployeeIds(employeeIds);
    if (ids.length === 0) return [];

    const placeholders = ids.map(() => "?").join(", ");
    const [rows] = await db.execute(`
        SELECT employee_id,
               DATE_FORMAT(work_date, '%Y-%m-%d') AS work_date
          FROM late_makeup_adjustments
         WHERE employee_id IN (${placeholders})
           AND work_date BETWEEN ? AND ?
         ORDER BY employee_id ASC, work_date ASC
    `, [...ids, fromDate, toDate]);

    return rows;
};

export const getDiligenceEarlyMakeupDays = async (employeeIds, fromDate, toDate) => {
    const ids = normalizeEmployeeIds(employeeIds);
    if (ids.length === 0) return [];

    const placeholders = ids.map(() => "?").join(", ");
    const [rows] = await db.execute(`
        SELECT employee_id,
               DATE_FORMAT(work_date, '%Y-%m-%d') AS work_date
          FROM early_makeup_adjustments
         WHERE employee_id IN (${placeholders})
           AND work_date BETWEEN ? AND ?
         ORDER BY employee_id ASC, work_date ASC
    `, [...ids, fromDate, toDate]);

    return rows;
};

// ===== Dữ liệu cho báo cáo thống kê đi muộn / về sớm =====
export const getLatenessAttendance = async (employeeIds, fromDate, toDate) => {
    const ids = normalizeEmployeeIds(employeeIds);
    if (ids.length === 0) return [];

    const placeholders = ids.map(() => "?").join(", ");
    const [rows] = await db.execute(`
        SELECT a.employee_id,
               DATE_FORMAT(a.work_date, '%Y-%m-%d') AS work_date,
               TIME_FORMAT(a.check_in, '%H:%i') AS check_in,
               TIME_FORMAT(a.check_out, '%H:%i') AS check_out,
               LOWER(COALESCE(a.status, '')) AS status,
               ws.shift_code,
               ws.shift_name,
               CASE WHEN sw.shift_id IS NOT NULL
                    THEN TIME_FORMAT(ws.morning_start, '%H:%i')
                    ELSE NULL END AS scheduled_start,
               CASE WHEN sw.shift_id IS NOT NULL
                    THEN TIME_FORMAT(ws.afternoon_end, '%H:%i')
                    ELSE NULL END AS scheduled_end,
               CASE
                   WHEN sw.shift_id IS NOT NULL
                    AND a.check_in IS NOT NULL
                   THEN GREATEST(
                       TIMESTAMPDIFF(MINUTE, TIMESTAMP(a.work_date, ws.morning_start), a.check_in),
                       0
                   )
                   ELSE NULL
               END AS late_minutes,
               CASE
                   WHEN sw.shift_id IS NOT NULL
                    AND a.check_out IS NOT NULL
                   THEN GREATEST(
                       TIMESTAMPDIFF(MINUTE, a.check_out, TIMESTAMP(a.work_date, ws.afternoon_end)),
                       0
                   )
                   ELSE NULL
               END AS early_leave_minutes
          FROM attendance a
          LEFT JOIN employee_shift_assignments sa
            ON sa.employee_id = a.employee_id
           AND sa.status = 'active'
           AND a.work_date BETWEEN sa.start_date AND sa.end_date
          LEFT JOIN work_shifts ws
            ON ws.id = sa.shift_id
           AND ws.status = 1
          LEFT JOIN shift_workdays sw
            ON sw.shift_id = ws.id
           AND sw.weekday = WEEKDAY(a.work_date) + 1
         WHERE a.employee_id IN (${placeholders})
           AND a.work_date BETWEEN ? AND ?
         ORDER BY a.work_date ASC, a.employee_id ASC, a.id ASC
    `, [...ids, fromDate, toDate]);

    return rows;
};

export const getLatenessMakeupMinutes = async (employeeIds, fromDate, toDate) => {
    const ids = normalizeEmployeeIds(employeeIds);
    if (ids.length === 0) return [];

    const placeholders = ids.map(() => "?").join(", ");
    const [rows] = await db.execute(`
        SELECT employee_id,
               DATE_FORMAT(work_date, '%Y-%m-%d') AS work_date,
               COALESCE(SUM(late_minutes), 0) AS late_minutes
          FROM late_makeup_adjustments
         WHERE employee_id IN (${placeholders})
           AND work_date BETWEEN ? AND ?
         GROUP BY employee_id, work_date
         ORDER BY employee_id ASC, work_date ASC
    `, [...ids, fromDate, toDate]);

    return rows.map((row) => ({
        ...row,
        employee_id: Number(row.employee_id),
        late_minutes: Number(row.late_minutes)
    }));
};

export const getEarlyMakeupMinutes = async (employeeIds, fromDate, toDate) => {
    const ids = normalizeEmployeeIds(employeeIds);
    if (ids.length === 0) return [];

    const placeholders = ids.map(() => "?").join(", ");
    const [rows] = await db.execute(`
        SELECT employee_id,
               DATE_FORMAT(work_date, '%Y-%m-%d') AS work_date,
               COALESCE(SUM(early_minutes), 0) AS early_minutes
          FROM early_makeup_adjustments
         WHERE employee_id IN (${placeholders})
           AND work_date BETWEEN ? AND ?
         GROUP BY employee_id, work_date
         ORDER BY employee_id ASC, work_date ASC
    `, [...ids, fromDate, toDate]);

    return rows.map((row) => ({
        ...row,
        employee_id: Number(row.employee_id),
        early_minutes: Number(row.early_minutes)
    }));
};

// ===== Dữ liệu cho báo cáo thống kê vắng mặt =====
export const getAbsenceAttendance = async (employeeIds, fromDate, toDate) => {
    const ids = normalizeEmployeeIds(employeeIds);
    if (ids.length === 0) return [];

    const placeholders = ids.map(() => "?").join(", ");
    const [rows] = await db.execute(`
        SELECT a.employee_id,
               DATE_FORMAT(a.work_date, '%Y-%m-%d') AS work_date,
               LOWER(COALESCE(a.status, '')) AS status,
               TIME_FORMAT(a.check_in, '%H:%i') AS check_in,
               TIME_FORMAT(a.check_out, '%H:%i') AS check_out,
               ws.shift_code,
               ws.shift_name,
               CASE WHEN sw.shift_id IS NOT NULL
                    THEN TIME_FORMAT(ws.morning_start, '%H:%i')
                    ELSE NULL END AS scheduled_start
          FROM attendance a
          LEFT JOIN employee_shift_assignments sa
            ON sa.employee_id = a.employee_id
           AND sa.status = 'active'
           AND a.work_date BETWEEN sa.start_date AND sa.end_date
          LEFT JOIN work_shifts ws
            ON ws.id = sa.shift_id
           AND ws.status = 1
          LEFT JOIN shift_workdays sw
            ON sw.shift_id = ws.id
           AND sw.weekday = WEEKDAY(a.work_date) + 1
         WHERE a.employee_id IN (${placeholders})
           AND a.work_date BETWEEN ? AND ?
         ORDER BY a.work_date ASC, a.employee_id ASC, a.id ASC
    `, [...ids, fromDate, toDate]);

    return rows;
};

export const getAbsenceDayStatuses = async (employeeIds, fromDate, toDate) => {
    const ids = normalizeEmployeeIds(employeeIds);
    if (ids.length === 0) return [];

    const placeholders = ids.map(() => "?").join(", ");
    const [rows] = await db.execute(`
        SELECT ds.employee_id,
               DATE_FORMAT(ds.work_date, '%Y-%m-%d') AS work_date,
               LOWER(COALESCE(ds.status, '')) AS status,
               ds.note,
               r.id AS request_id,
               r.request_code,
               r.request_type,
               r.category
          FROM attendance_day_statuses ds
          LEFT JOIN attendance_requests r
            ON r.id = ds.request_id
         WHERE ds.employee_id IN (${placeholders})
           AND ds.work_date BETWEEN ? AND ?
         ORDER BY ds.employee_id ASC, ds.work_date ASC
    `, [...ids, fromDate, toDate]);

    return rows;
};

// ===== Dữ liệu cho báo cáo chấm công theo ngày =====
export const getDailySchedules = async (employeeIds, fromDate, toDate) => {
    const ids = normalizeEmployeeIds(employeeIds);
    if (ids.length === 0) return [];

    const placeholders = ids.map(() => "?").join(", ");
    const [rows] = await db.execute(`
        SELECT a.id AS assignment_id,
               a.employee_id,
               DATE_FORMAT(GREATEST(a.start_date, ?), '%Y-%m-%d') AS start_date,
               DATE_FORMAT(LEAST(a.end_date, ?), '%Y-%m-%d') AS end_date,
               s.shift_code,
               s.shift_name,
               TIME_FORMAT(s.morning_start, '%H:%i') AS morning_start,
               TIME_FORMAT(s.morning_end, '%H:%i') AS morning_end,
               TIME_FORMAT(s.afternoon_start, '%H:%i') AS afternoon_start,
               TIME_FORMAT(s.afternoon_end, '%H:%i') AS afternoon_end,
               sw.weekday
          FROM employee_shift_assignments a
          INNER JOIN work_shifts s
            ON s.id = a.shift_id
           AND s.status = 1
          LEFT JOIN shift_workdays sw
            ON sw.shift_id = s.id
         WHERE a.employee_id IN (${placeholders})
           AND a.status = 'active'
           AND a.start_date <= ?
           AND a.end_date >= ?
         ORDER BY a.employee_id ASC, a.start_date ASC, a.id ASC, sw.weekday ASC
    `, [fromDate, toDate, ...ids, toDate, fromDate]);

    return rows;
};

export const getDailyDayStatuses = async (employeeIds, fromDate, toDate) => {
    const ids = normalizeEmployeeIds(employeeIds);
    if (ids.length === 0) return [];

    const placeholders = ids.map(() => "?").join(", ");
    const [rows] = await db.execute(`
        SELECT ds.employee_id,
               DATE_FORMAT(ds.work_date, '%Y-%m-%d') AS work_date,
               LOWER(COALESCE(ds.status, '')) AS status,
               ds.note,
               r.id AS request_id,
               r.request_code,
               r.category,
               r.reason
          FROM attendance_day_statuses ds
          LEFT JOIN attendance_requests r
            ON r.id = ds.request_id
         WHERE ds.employee_id IN (${placeholders})
           AND ds.work_date BETWEEN ? AND ?
           AND (
                ds.status = 'business_trip'
                OR (
                    ds.status = 'leave'
                    AND (ds.request_id IS NULL OR (r.request_type = 'leave' AND r.status = 'approved'))
                )
           )
         ORDER BY ds.employee_id ASC, ds.work_date ASC, ds.id ASC
    `, [...ids, fromDate, toDate]);

    return rows;
};

// ===== Dữ liệu cho báo cáo thống kê ngày nghỉ phép =====
export const getLeaveDayStatuses = async (employeeIds, fromDate, toDate) => {
    const ids = normalizeEmployeeIds(employeeIds);
    if (ids.length === 0) return [];

    const placeholders = ids.map(() => "?").join(", ");
    const [rows] = await db.execute(`
        SELECT ds.employee_id,
               DATE_FORMAT(ds.work_date, '%Y-%m-%d') AS work_date,
               ds.note,
               r.id AS request_id,
               r.request_code,
               r.request_type,
               r.category,
               DATE_FORMAT(r.from_date, '%Y-%m-%d') AS request_from_date,
               DATE_FORMAT(r.to_date, '%Y-%m-%d') AS request_to_date,
               r.status AS request_status,
               r.reason AS request_reason,
               r.review_note
          FROM attendance_day_statuses ds
          LEFT JOIN attendance_requests r
            ON r.id = ds.request_id
         WHERE ds.employee_id IN (${placeholders})
           AND ds.work_date BETWEEN ? AND ?
           AND ds.status = 'leave'
           AND (ds.request_id IS NULL OR (r.request_type = 'leave' AND r.status = 'approved'))
         ORDER BY ds.work_date ASC, ds.employee_id ASC, ds.id ASC
    `, [...ids, fromDate, toDate]);

    return rows;
};

const toDateTime = (workDate, time) => time ? `${workDate} ${time}:00` : null;

export const create = async (data) => {
    const [result] = await db.execute(
        `INSERT INTO attendance (employee_id, work_date, check_in, check_out, status, record_source)
         VALUES (?, ?, ?, ?, ?, 'manual')`,
        [
            data.employee_id,
            data.work_date,
            toDateTime(data.work_date, data.check_in),
            toDateTime(data.work_date, data.check_out),
            data.status
        ]
    );
    notifyAttendanceChanged();
    return result.insertId;
};

export const update = async (id, data) => {
    await db.execute(
        `UPDATE attendance
            SET work_date = ?,
                check_in = ?,
                check_out = ?,
                status = ?,
                record_source = 'manual'
          WHERE id = ?`,
        [
            data.work_date,
            toDateTime(data.work_date, data.check_in),
            toDateTime(data.work_date, data.check_out),
            data.status,
            id
        ]
    );
    notifyAttendanceChanged();
};

export const syncDeviceRecords = async (deviceId, records) => {
    const connection = await db.getConnection();

    try {
        await connection.beginTransaction();

        const employeeCodes = [...new Set(records.map((record) => record.employee_code))];
        const placeholders = employeeCodes.map(() => "?").join(", ");
        const [employeeRows] = await connection.execute(
            `SELECT id, employee_code
               FROM employees
              WHERE employee_code IN (${placeholders})
                AND is_active = 1`,
            employeeCodes
        );
        const employeeIds = new Map(
            employeeRows.map((employee) => [String(employee.employee_code).toUpperCase(), employee.id])
        );
        const unknownEmployeeCodes = employeeCodes.filter(
            (code) => !employeeIds.has(code.toUpperCase())
        );

        if (unknownEmployeeCodes.length > 0) {
            const error = new Error("Một hoặc nhiều mã nhân viên không tồn tại.");
            error.code = "UNKNOWN_EMPLOYEES";
            error.employeeCodes = unknownEmployeeCodes;
            throw error;
        }

        const mappedRecords = records
            .map((record) => ({
                ...record,
                employee_id: employeeIds.get(record.employee_code.toUpperCase())
            }))
            .sort((left, right) => left.employee_id - right.employee_id
                || left.work_date.localeCompare(right.work_date));
        const result = {
            received: records.length,
            inserted: 0,
            updated: 0,
            unchanged: 0,
            preserved_manual: 0
        };
        const recordPlaceholders = mappedRecords.map(() => "(?, ?)").join(", ");
        const recordParams = mappedRecords.flatMap((record) => [
            record.employee_id,
            record.work_date
        ]);
        const [existingRows] = await connection.execute(
            `SELECT id,
                    employee_id,
                    DATE_FORMAT(work_date, '%Y-%m-%d') AS work_date,
                    TIME_FORMAT(check_in, '%H:%i') AS check_in,
                    TIME_FORMAT(check_out, '%H:%i') AS check_out,
                    status,
                    record_source
               FROM attendance
              WHERE (employee_id, work_date) IN (${recordPlaceholders})
              ORDER BY employee_id, work_date
              FOR UPDATE`,
            recordParams
        );
        const existingByKey = new Map(
            existingRows.map((row) => [`${row.employee_id}:${row.work_date}`, row])
        );
        const pendingInserts = [];
        const pendingUpdates = [];

        for (const record of mappedRecords) {
            const existing = existingByKey.get(`${record.employee_id}:${record.work_date}`);
            const checkIn = record.check_in
                ? `${record.work_date} ${record.check_in}:00`
                : null;
            const checkOut = record.check_out
                ? `${record.work_date} ${record.check_out}:00`
                : null;

            if (!existing) {
                pendingInserts.push({
                    employee_id: record.employee_id,
                    work_date: record.work_date,
                    check_in: checkIn,
                    check_out: checkOut,
                    status: record.status
                });
                result.inserted += 1;
                continue;
            }

            if (existing.record_source !== "device") {
                result.preserved_manual += 1;
                continue;
            }

            const unchanged = existing.check_in === (record.check_in || null)
                && existing.check_out === (record.check_out || null)
                && String(existing.status || "").toLowerCase() === record.status;

            if (unchanged) {
                result.unchanged += 1;
                continue;
            }

            pendingUpdates.push({
                id: existing.id,
                check_in: checkIn,
                check_out: checkOut,
                status: record.status
            });
            result.updated += 1;
        }

        if (pendingInserts.length > 0) {
            const insertPlaceholders = pendingInserts
                .map(() => "(?, ?, ?, ?, ?, 'device')")
                .join(", ");
            const insertParams = pendingInserts.flatMap((record) => [
                record.employee_id,
                record.work_date,
                record.check_in,
                record.check_out,
                record.status
            ]);
            await connection.execute(
                `INSERT INTO attendance
                    (employee_id, work_date, check_in, check_out, status, record_source)
                 VALUES ${insertPlaceholders}`,
                insertParams
            );
        }

        if (pendingUpdates.length > 0) {
            const updateCases = (column) =>
                `${column} = CASE id ${pendingUpdates.map(() => "WHEN ? THEN ?").join(" ")} ELSE ${column} END`;
            const updateParams = ["check_in", "check_out", "status"].flatMap((field) =>
                pendingUpdates.flatMap((record) => [record.id, record[field]])
            );
            updateParams.push(...pendingUpdates.map((record) => record.id));
            await connection.execute(
                `UPDATE attendance
                    SET ${updateCases("check_in")},
                        ${updateCases("check_out")},
                        ${updateCases("status")}
                  WHERE id IN (${pendingUpdates.map(() => "?").join(", ")})`,
                updateParams
            );
        }

        await connection.execute(
            `UPDATE attendance_devices
                SET last_seen_at = NOW(6),
                    last_sync_at = NOW(6),
                    last_sync_count = ?
              WHERE id = ? AND is_active = 1`,
            [records.length, deviceId]
        );

        await connection.commit();
        notifyAttendanceChanged();
        return result;
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }
};

export const syncDeviceEvents = async (deviceId, events) => {
    const connection = await db.getConnection();

    try {
        await connection.beginTransaction();

        const employeeCodes = [...new Set(events.map((event) => event.employee_code))];
        const employeePlaceholders = employeeCodes.map(() => "?").join(", ");
        const [employeeRows] = await connection.execute(
            `SELECT id, employee_code
               FROM employees
              WHERE employee_code IN (${employeePlaceholders})
                AND is_active = 1`,
            employeeCodes
        );
        const employeeIds = new Map(
            employeeRows.map((employee) => [String(employee.employee_code).toUpperCase(), employee.id])
        );
        const unknownEmployeeCodes = employeeCodes.filter(
            (code) => !employeeIds.has(code.toUpperCase())
        );

        if (unknownEmployeeCodes.length > 0) {
            const error = new Error("Một hoặc nhiều mã nhân viên không tồn tại.");
            error.code = "UNKNOWN_EMPLOYEES";
            error.employeeCodes = unknownEmployeeCodes;
            throw error;
        }

        const mappedEvents = events
            .map((event) => {
                const employeeId = employeeIds.get(event.employee_code.toUpperCase());
                const fingerprintSource = event.event_id
                    ? `event:${event.event_id}`
                    : `punch:${employeeId}:${event.occurred_at}:${event.direction}`;

                return {
                    ...event,
                    employee_id: employeeId,
                    work_date: event.occurred_at.slice(0, 10),
                    event_fingerprint: createHash("sha256")
                        .update(`${deviceId}:${fingerprintSource}`)
                        .digest("hex")
                };
            })
            .sort((left, right) => left.employee_id - right.employee_id
                || left.work_date.localeCompare(right.work_date)
                || left.occurred_at.localeCompare(right.occurred_at));
        const eventPlaceholders = mappedEvents.map(() => "(?, ?, ?, ?, ?, ?)").join(", ");
        const eventParams = mappedEvents.flatMap((event) => [
            deviceId,
            event.employee_id,
            event.work_date,
            event.occurred_at,
            event.direction,
            event.event_fingerprint
        ]);
        const [insertResult] = await connection.execute(
            `INSERT IGNORE INTO attendance_device_events
                (device_id, employee_id, work_date, punched_at, direction, event_fingerprint)
             VALUES ${eventPlaceholders}`,
            eventParams
        );
        const affectedDays = [...new Map(mappedEvents.map((event) => [
            `${event.employee_id}:${event.work_date}`,
            { employee_id: event.employee_id, work_date: event.work_date }
        ])).values()];
        const dayPlaceholders = affectedDays.map(() => "(?, ?)").join(", ");
        const dayParams = affectedDays.flatMap((day) => [day.employee_id, day.work_date]);
        const [dailyRows] = await connection.execute(
            `SELECT daily.employee_id,
                    DATE_FORMAT(daily.work_date, '%Y-%m-%d') AS work_date,
                    DATE_FORMAT(daily.check_in, '%Y-%m-%d %H:%i:%s') AS check_in,
                    DATE_FORMAT(daily.check_out, '%Y-%m-%d %H:%i:%s') AS check_out,
                    CASE
                        WHEN daily.check_in > (
                            SELECT TIMESTAMP(daily.work_date, ws.morning_start)
                              FROM employee_shift_assignments sa
                              INNER JOIN work_shifts ws
                                ON ws.id = sa.shift_id
                               AND ws.status = 1
                              INNER JOIN shift_workdays sw
                                ON sw.shift_id = ws.id
                               AND sw.weekday = WEEKDAY(daily.work_date) + 1
                             WHERE sa.employee_id = daily.employee_id
                               AND sa.status = 'active'
                               AND daily.work_date BETWEEN sa.start_date AND sa.end_date
                             ORDER BY sa.start_date DESC
                             LIMIT 1
                        ) THEN 'late'
                        ELSE 'present'
                    END AS status
               FROM (
                    SELECT employee_id,
                           work_date,
                           MIN(CASE WHEN direction = 'in' THEN punched_at END) AS check_in,
                           MAX(CASE WHEN direction = 'out' THEN punched_at END) AS check_out
                      FROM attendance_device_events
                     WHERE (employee_id, work_date) IN (${dayPlaceholders})
                     GROUP BY employee_id, work_date
               ) daily
              ORDER BY daily.employee_id, daily.work_date`,
            dayParams
        );
        const [existingRows] = await connection.execute(
            `SELECT id,
                    employee_id,
                    DATE_FORMAT(work_date, '%Y-%m-%d') AS work_date,
                    DATE_FORMAT(check_in, '%Y-%m-%d %H:%i:%s') AS check_in,
                    DATE_FORMAT(check_out, '%Y-%m-%d %H:%i:%s') AS check_out,
                    status,
                    record_source
               FROM attendance
              WHERE (employee_id, work_date) IN (${dayPlaceholders})
              ORDER BY employee_id, work_date
              FOR UPDATE`,
            dayParams
        );
        const existingByKey = new Map(
            existingRows.map((row) => [`${row.employee_id}:${row.work_date}`, row])
        );
        const pendingInserts = [];
        const pendingUpdates = [];
        const result = {
            received_events: events.length,
            inserted_events: Number(insertResult.affectedRows),
            duplicate_events: events.length - Number(insertResult.affectedRows),
            created_records: 0,
            updated_records: 0,
            unchanged_records: 0,
            preserved_manual_records: 0
        };

        for (const dailyRecord of dailyRows) {
            const existing = existingByKey.get(`${dailyRecord.employee_id}:${dailyRecord.work_date}`);
            if (!existing) {
                pendingInserts.push(dailyRecord);
                result.created_records += 1;
                continue;
            }

            if (existing.record_source !== "device") {
                result.preserved_manual_records += 1;
                continue;
            }

            if (existing.check_in === dailyRecord.check_in
                && existing.check_out === dailyRecord.check_out
                && String(existing.status || "").toLowerCase() === dailyRecord.status) {
                result.unchanged_records += 1;
                continue;
            }

            pendingUpdates.push({ ...dailyRecord, id: existing.id });
            result.updated_records += 1;
        }

        if (pendingInserts.length > 0) {
            const insertPlaceholders = pendingInserts.map(() => "(?, ?, ?, ?, ?, 'device')").join(", ");
            const insertParams = pendingInserts.flatMap((record) => [
                record.employee_id,
                record.work_date,
                record.check_in,
                record.check_out,
                record.status
            ]);
            await connection.execute(
                `INSERT INTO attendance
                    (employee_id, work_date, check_in, check_out, status, record_source)
                 VALUES ${insertPlaceholders}`,
                insertParams
            );
        }

        if (pendingUpdates.length > 0) {
            const updateCases = (column) =>
                `${column} = CASE id ${pendingUpdates.map(() => "WHEN ? THEN ?").join(" ")} ELSE ${column} END`;
            const updateParams = ["check_in", "check_out", "status"].flatMap((field) =>
                pendingUpdates.flatMap((record) => [record.id, record[field]])
            );
            updateParams.push(...pendingUpdates.map((record) => record.id));
            await connection.execute(
                `UPDATE attendance
                    SET ${updateCases("check_in")},
                        ${updateCases("check_out")},
                        ${updateCases("status")}
                  WHERE id IN (${pendingUpdates.map(() => "?").join(", ")})`,
                updateParams
            );
        }

        await connection.execute(
            `UPDATE attendance_devices
                SET last_seen_at = NOW(6),
                    last_sync_at = NOW(6),
                    last_sync_count = ?
              WHERE id = ? AND is_active = 1`,
            [events.length, deviceId]
        );

        await connection.commit();
        notifyAttendanceChanged();
        return result;
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }
};

export const findRecentDeviceAttendanceEvents = async (workDate, limit = 30) => {
    const safeLimit = Math.min(100, Math.max(1, Number(limit) || 30));
    const [rows] = await db.execute(
        `SELECT DATE_FORMAT(ev.punched_at, '%Y-%m-%dT%H:%i:%s') AS at,
                ev.direction,
                e.id AS employee_id,
                e.employee_code,
                e.full_name,
                d.device_code
           FROM attendance_device_events ev
           INNER JOIN employees e ON e.id = ev.employee_id
           INNER JOIN attendance_devices d ON d.id = ev.device_id
          WHERE ev.work_date = ?
          ORDER BY ev.punched_at DESC, ev.id DESC
          LIMIT ${safeLimit}`,
        [workDate]
    );
    return rows.map((row) => ({
        at: row.at,
        action: row.direction === "in" ? "check_in" : "check_out",
        method: "device",
        workDate,
        employee: { id: Number(row.employee_id), employee_code: row.employee_code, full_name: row.full_name },
        detail: { deviceCode: row.device_code }
    }));
};