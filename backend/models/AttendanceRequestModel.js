import { db } from "../config/db.js";
import { MAKEUP_LEAVE_CATEGORIES, AUTO_FULL_ATTENDANCE_LEAVE_CATEGORIES, NO_ATTENDANCE_LEAVE_CATEGORIES, LEAVE_CATEGORY_LABELS } from "../constants/leaveCategories.js";
import { getWeeklyRestWeekday } from "../utils/weeklyRestDay.js";

export const getEmployees = async () => {
    const [rows] = await db.execute(`
        SELECT id, employee_code, full_name, department
          FROM employees
         WHERE is_active = 1
         ORDER BY full_name ASC
    `);
    return rows;
};

export const findAll = async () => {
    const [rows] = await db.execute(`
        SELECT r.id, r.request_code, r.request_type, r.category,
               DATE_FORMAT(r.from_date, '%Y-%m-%d') AS from_date,
               DATE_FORMAT(r.to_date, '%Y-%m-%d') AS to_date,
               r.reason, r.destination,
               TIME_FORMAT(r.overtime_start_time, '%H:%i') AS overtime_start_time,
               TIME_FORMAT(r.overtime_end_time, '%H:%i') AS overtime_end_time,
               r.status, r.created_at, r.created_by, r.reviewed_by,
               DATE_FORMAT(r.reviewed_at, '%Y-%m-%d %H:%i') AS reviewed_date, r.review_note,
               r.employee_response, r.employee_responded_at,
               DATE_FORMAT(r.employee_responded_at, '%Y-%m-%d %H:%i') AS employee_responded_date,
               r.employee_response_note,
               DATE_FORMAT(r.updated_at, '%Y-%m-%d %H:%i') AS updated_date,
               e.id AS employee_id, e.employee_code, e.full_name AS employee_name,
               e.department, e.position,
               e.weekly_rest_weekday,
               DATE_FORMAT(r.created_at, '%Y-%m-%d %H:%i') AS created_date,
               u.username AS reviewer_name,
               (SELECT COUNT(*)
                  FROM attendance_day_statuses ds
                 WHERE ds.request_id = r.id) AS synced_days_count
          FROM attendance_requests r
          JOIN employees e ON e.id = r.employee_id
          LEFT JOIN users u ON u.id = r.reviewed_by
         ORDER BY FIELD(r.status, 'pending', 'awaiting_employee', 'approved', 'rejected'), r.created_at DESC
    `);
    return rows;
};

export const findByIdDetailed = async (id) => {
    const [rows] = await db.execute(`
        SELECT r.id, r.request_code, r.request_type, r.category,
               DATE_FORMAT(r.from_date, '%Y-%m-%d') AS from_date,
               DATE_FORMAT(r.to_date, '%Y-%m-%d') AS to_date,
               r.reason, r.destination,
               TIME_FORMAT(r.overtime_start_time, '%H:%i') AS overtime_start_time,
               TIME_FORMAT(r.overtime_end_time, '%H:%i') AS overtime_end_time,
               r.status, r.created_at, r.created_by, r.reviewed_by,
               DATE_FORMAT(r.reviewed_at, '%Y-%m-%d %H:%i') AS reviewed_date, r.review_note,
               r.employee_response, r.employee_responded_at,
               DATE_FORMAT(r.employee_responded_at, '%Y-%m-%d %H:%i') AS employee_responded_date,
               r.employee_response_note,
               DATE_FORMAT(r.updated_at, '%Y-%m-%d %H:%i') AS updated_date,
               e.id AS employee_id, e.employee_code, e.full_name AS employee_name,
               e.department, e.position,
               e.weekly_rest_weekday,
               DATE_FORMAT(r.created_at, '%Y-%m-%d %H:%i') AS created_date,
               u.username AS reviewer_name,
               (SELECT COUNT(*)
                  FROM attendance_day_statuses ds
                 WHERE ds.request_id = r.id) AS synced_days_count
          FROM attendance_requests r
          JOIN employees e ON e.id = r.employee_id
          LEFT JOIN users u ON u.id = r.reviewed_by
         WHERE r.id = ?
         LIMIT 1
    `, [id]);
    if (!rows[0]) return null;

    const [syncedDates] = await db.execute(`
        SELECT DATE_FORMAT(work_date, '%Y-%m-%d') AS work_date,
               status,
               note,
               DATE_FORMAT(updated_at, '%Y-%m-%d %H:%i') AS updated_date
          FROM attendance_day_statuses
         WHERE request_id = ?
         ORDER BY work_date ASC
    `, [id]);

    return {
        ...rows[0],
        syncedDates
    };
};

export const findById = async (id) => {
    const [rows] = await db.execute(
        `SELECT r.id, r.request_code, r.request_type, r.category, r.employee_id, r.reason, r.destination,
                DATE_FORMAT(r.from_date, '%Y-%m-%d') AS from_date,
                DATE_FORMAT(r.to_date, '%Y-%m-%d') AS to_date,
                TIME_FORMAT(r.overtime_start_time, '%H:%i') AS overtime_start_time,
                TIME_FORMAT(r.overtime_end_time, '%H:%i') AS overtime_end_time, r.status, r.reviewed_by, r.review_note,
                DATE_FORMAT(r.reviewed_at, '%Y-%m-%d %H:%i') AS reviewed_date,
                r.employee_response, r.employee_response_note, e.employee_code, e.weekly_rest_weekday
           FROM attendance_requests r
           JOIN employees e ON e.id = r.employee_id
          WHERE r.id = ? LIMIT 1`,
        [id]
    );
    if (!rows[0]) return null;
    return rows[0];
};

// Đầy đủ thông tin để hiển thị trang chi tiết (cùng cột với findAll nhưng lọc theo id).
export const findDetailById = async (id) => {
    const [rows] = await db.execute(`
        SELECT r.id, r.request_code, r.request_type, r.category,
               DATE_FORMAT(r.from_date, '%Y-%m-%d') AS from_date,
               DATE_FORMAT(r.to_date, '%Y-%m-%d') AS to_date,
               r.reason, r.destination, r.created_by,
               TIME_FORMAT(r.overtime_start_time, '%H:%i') AS overtime_start_time,
               TIME_FORMAT(r.overtime_end_time, '%H:%i') AS overtime_end_time,
               r.status, r.created_at, r.reviewed_by, DATE_FORMAT(r.reviewed_at, '%Y-%m-%d %H:%i') AS reviewed_date, r.review_note,
               r.employee_response, r.employee_responded_at,
               DATE_FORMAT(r.employee_responded_at, '%Y-%m-%d %H:%i') AS employee_responded_date,
               r.employee_response_note,
               e.id AS employee_id, e.employee_code, e.full_name AS employee_name,
               e.department, e.weekly_rest_weekday, DATE_FORMAT(r.created_at, '%Y-%m-%d %H:%i') AS created_date, u.username AS reviewer_name
          FROM attendance_requests r
          JOIN employees e ON e.id = r.employee_id
          LEFT JOIN users u ON u.id = r.reviewed_by
         WHERE r.id = ? LIMIT 1
    `, [id]);
    return rows[0] || null;
};

// Các ngày công bị ảnh hưởng bởi đơn đã duyệt (dùng cho đơn nghỉ/công tác/tăng ca).
export const getRequestDayStatuses = async ({ employeeId, fromDate, toDate, requestId, requestCode }) => {
    const [rows] = await db.execute(`
        SELECT DATE_FORMAT(work_date, '%Y-%m-%d') AS work_date, status, note, request_id
          FROM attendance_day_statuses
         WHERE employee_id = ?
           AND (
                request_id = ?
                OR (work_date BETWEEN ? AND ? AND note LIKE ?)
           )
         ORDER BY work_date ASC
    `, [employeeId, requestId, fromDate, toDate, `%${requestCode || ""}%`]);
    return rows;
};

export const findEmployeeForUser = async (user) => {
    if (!user) return null;
    const accountId = String(user.employee_id ?? "").trim();
    const username = String(user.username ?? "").trim();
    const [rows] = await db.execute(`
        SELECT id, employee_code, full_name, department
          FROM employees
         WHERE is_active = 1 AND (
            (? <> '' AND (CAST(id AS CHAR) = ? OR employee_code = ?))
            OR (? <> '' AND (employee_code = ? OR email = ?))
         )
         LIMIT 1
    `, [accountId, accountId, accountId, username, username, username]);
    return rows[0] || null;
};

export const findByEmployee = async (employeeId, requestType = "overtime") => {
    const [rows] = await db.execute(`
        SELECT r.id, r.request_code, r.request_type, r.category,
               DATE_FORMAT(r.from_date, '%Y-%m-%d') AS from_date,
               DATE_FORMAT(r.to_date, '%Y-%m-%d') AS to_date,
               r.reason, r.destination,
               TIME_FORMAT(r.overtime_start_time, '%H:%i') AS overtime_start_time,
               TIME_FORMAT(r.overtime_end_time, '%H:%i') AS overtime_end_time,
               r.status, r.created_by, r.reviewed_by, r.reviewed_at,
               r.employee_response, r.employee_responded_at,
               DATE_FORMAT(r.employee_responded_at, '%Y-%m-%d %H:%i') AS employee_responded_date,
               r.employee_response_note, r.review_note,
               DATE_FORMAT(r.reviewed_at, '%Y-%m-%d %H:%i') AS reviewed_date,
               u.username AS reviewer_name,
               DATE_FORMAT(r.created_at, '%Y-%m-%d %H:%i') AS created_date,
               DATE_FORMAT(r.updated_at, '%Y-%m-%d %H:%i') AS updated_date,
               e.employee_code, e.full_name AS employee_name, e.department, e.weekly_rest_weekday,
               (SELECT COUNT(*) FROM attendance_day_statuses ds WHERE ds.request_id = r.id) AS synced_days_count
          FROM attendance_requests r
          JOIN employees e ON e.id = r.employee_id
          LEFT JOIN users u ON u.id = r.reviewed_by
         WHERE r.employee_id = ? AND r.request_type = ?
         ORDER BY r.created_at DESC
         LIMIT 50
    `, [employeeId, requestType]);
    return rows;
};

export const findEmployeeLeaveRequests = async (employeeId) => {
    const [rows] = await db.execute(`
        SELECT r.id, r.request_code, r.request_type, r.category,
               DATE_FORMAT(r.from_date, '%Y-%m-%d') AS from_date,
               DATE_FORMAT(r.to_date, '%Y-%m-%d') AS to_date,
               r.reason, r.destination, r.status, r.created_by, r.reviewed_by, r.reviewed_at,
               r.employee_response, r.employee_responded_at,
               DATE_FORMAT(r.employee_responded_at, '%Y-%m-%d %H:%i') AS employee_responded_date,
               r.employee_response_note, r.review_note,
               DATE_FORMAT(r.reviewed_at, '%Y-%m-%d %H:%i') AS reviewed_date,
               u.username AS reviewer_name,
               DATE_FORMAT(r.created_at, '%Y-%m-%d %H:%i') AS created_date,
               DATE_FORMAT(r.updated_at, '%Y-%m-%d %H:%i') AS updated_date,
               e.employee_code, e.full_name AS employee_name, e.department, e.weekly_rest_weekday,
               (SELECT COUNT(*) FROM attendance_day_statuses ds WHERE ds.request_id = r.id) AS synced_days_count
          FROM attendance_requests r
          JOIN employees e ON e.id = r.employee_id
          LEFT JOIN users u ON u.id = r.reviewed_by
         WHERE r.employee_id = ? AND r.request_type IN ('leave', 'resignation')
         ORDER BY r.created_at DESC
         LIMIT 50
    `, [employeeId]);
    return rows;
};

export const findAllByEmployee = async (employeeId) => {
    const [rows] = await db.execute(`
        SELECT r.id, r.request_code, r.request_type, r.category,
               DATE_FORMAT(r.from_date, '%Y-%m-%d') AS from_date,
               DATE_FORMAT(r.to_date, '%Y-%m-%d') AS to_date,
               r.reason, r.destination,
               TIME_FORMAT(r.overtime_start_time, '%H:%i') AS overtime_start_time,
               TIME_FORMAT(r.overtime_end_time, '%H:%i') AS overtime_end_time,
               r.status, r.created_at, r.created_by, r.reviewed_by, r.reviewed_at,
               DATE_FORMAT(r.reviewed_at, '%Y-%m-%d %H:%i') AS reviewed_date, r.review_note,
               r.employee_response, r.employee_responded_at,
               DATE_FORMAT(r.employee_responded_at, '%Y-%m-%d %H:%i') AS employee_responded_date,
               r.employee_response_note,
               DATE_FORMAT(r.updated_at, '%Y-%m-%d %H:%i') AS updated_date,
               e.id AS employee_id, e.employee_code, e.full_name AS employee_name, e.department, e.weekly_rest_weekday,
               DATE_FORMAT(r.created_at, '%Y-%m-%d %H:%i') AS created_date,
               u.username AS reviewer_name,
               (SELECT COUNT(*) FROM attendance_day_statuses ds WHERE ds.request_id = r.id) AS synced_days_count
          FROM attendance_requests r
          JOIN employees e ON e.id = r.employee_id
          LEFT JOIN users u ON u.id = r.reviewed_by
         WHERE r.employee_id = ?
         ORDER BY FIELD(r.status, 'awaiting_employee', 'pending', 'approved', 'rejected'), r.created_at DESC
         LIMIT 100
    `, [employeeId]);
    return rows;
};

export const createEmployeeLeave = async (request) => {
    const connection = await db.getConnection();
    try {
        await connection.beginTransaction();
        const [overlaps] = await connection.execute(`
            SELECT id FROM attendance_requests
             WHERE employee_id = ? AND request_type IN ('leave', 'business_trip', 'overtime', 'resignation')
               AND status IN ('pending', 'awaiting_employee', 'approved')
               AND from_date <= ? AND to_date >= ?
             LIMIT 1 FOR UPDATE
        `, [request.employeeId, request.toDate, request.fromDate]);
        const [statusOverlaps] = await connection.execute(`
            SELECT id FROM attendance_day_statuses
             WHERE employee_id = ? AND status IN ('leave', 'business_trip', 'overtime', 'makeup')
               AND work_date BETWEEN ? AND ?
             LIMIT 1 FOR UPDATE
        `, [request.employeeId, request.fromDate, request.toDate]);
        if (overlaps.length || statusOverlaps.length) {
            await connection.rollback();
            return { success: false, reason: "overlap" };
        }

        const [result] = await connection.execute(`
            INSERT INTO attendance_requests
                (employee_id, request_type, category, from_date, to_date, reason, status, created_by)
            VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)
        `, [request.employeeId, request.type, request.category, request.fromDate, request.toDate,
            request.reason, request.createdBy || null]);
        const prefix = request.type === "resignation" ? "TV" : "NP";
        const requestCode = `${prefix}-${new Date().getFullYear()}-${String(result.insertId).padStart(6, "0")}`;
        await connection.execute("UPDATE attendance_requests SET request_code = ? WHERE id = ?", [requestCode, result.insertId]);
        await connection.commit();
        return { success: true, id: result.insertId, requestCode };
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }
};

export const create = async (request) => {
    const connection = await db.getConnection();
    try {
        await connection.beginTransaction();
        const [result] = await connection.execute(`
            INSERT INTO attendance_requests
                (employee_id, request_type, category, from_date, to_date, reason, destination, status, created_by)
            VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)
        `, [request.employeeId, request.type, request.category, request.fromDate, request.toDate,
            request.reason, request.destination || null, request.createdBy || null]);
        const requestCode = `YC-${new Date().getFullYear()}-${String(result.insertId).padStart(6, "0")}`;
        await connection.execute("UPDATE attendance_requests SET request_code = ? WHERE id = ?", [requestCode, result.insertId]);
        await connection.commit();
        return { id: result.insertId, requestCode };
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }
};

// Giải trình dùng các cột sẵn có nên không cần migrate database.
// subject -> destination, thời gian liên quan -> overtime_start_time/end_time.
export const createExplanation = async (request) => {
    const connection = await db.getConnection();
    try {
        await connection.beginTransaction();
        const [result] = await connection.execute(`
            INSERT INTO attendance_requests
                (employee_id, request_type, category, from_date, to_date, reason,
                 destination, overtime_start_time, overtime_end_time, status, created_by)
            VALUES (?, 'explanation', ?, ?, ?, ?, ?, ?, ?, 'pending', ?)
        `, [request.employeeId, request.category, request.incidentDate, request.incidentDate,
            request.reason, request.subject, request.startTime || null, request.endTime || null,
            request.createdBy || null]);
        const requestCode = `GT-${new Date().getFullYear()}-${String(result.insertId).padStart(6, "0")}`;
        await connection.execute("UPDATE attendance_requests SET request_code = ? WHERE id = ?", [requestCode, result.insertId]);
        await connection.commit();
        return { success: true, id: result.insertId, requestCode };
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }
};

export const createBusinessTrip = async (request) => {
    const connection = await db.getConnection();
    try {
        await connection.beginTransaction();
        const [overlaps] = await connection.execute(`
            SELECT id FROM attendance_requests
             WHERE employee_id = ? AND request_type IN ('leave', 'business_trip', 'overtime')
               AND status IN ('pending', 'awaiting_employee', 'approved') AND from_date <= ? AND to_date >= ?
             LIMIT 1 FOR UPDATE
        `, [request.employeeId, request.toDate, request.fromDate]);
        if (overlaps.length) {
            await connection.rollback();
            return { success: false, reason: "overlap" };
        }
        const [statusOverlaps] = await connection.execute(`
            SELECT id FROM attendance_day_statuses
             WHERE employee_id = ? AND status IN ('leave', 'business_trip', 'overtime', 'makeup')
               AND work_date BETWEEN ? AND ?
             LIMIT 1 FOR UPDATE
        `, [request.employeeId, request.fromDate, request.toDate]);
        if (statusOverlaps.length) {
            await connection.rollback();
            return { success: false, reason: "overlap" };
        }
        if (request.approveImmediately && !request.schedules?.length) {
            await connection.rollback();
            return { success: false, reason: "no_scheduled_days" };
        }

        const requestStatus = request.requireEmployeeConsent
            ? "awaiting_employee"
            : request.approveImmediately ? "approved" : "pending";
        const [result] = await connection.execute(`
            INSERT INTO attendance_requests
                (employee_id, request_type, category, from_date, to_date, reason, destination,
                 status, created_by, reviewed_by, reviewed_at)
            VALUES (?, 'business_trip', 'business_trip', ?, ?, ?, ?, ?, ?, IF(? = 'approved', CURRENT_TIMESTAMP, NULL))
        `, [request.employeeId, request.fromDate, request.toDate, request.reason, request.destination,
            requestStatus, request.createdBy || null,
            request.approveImmediately ? request.reviewerId || null : null,
            requestStatus]);
        const requestCode = `CT-${new Date().getFullYear()}-${String(result.insertId).padStart(6, "0")}`;
        await connection.execute("UPDATE attendance_requests SET request_code = ? WHERE id = ?", [requestCode, result.insertId]);

        if (requestStatus !== "approved") {
            await connection.commit();
            return { success: true, requestCode, appliedDays: 0, status: requestStatus };
        }

        for (const day of request.schedules) {
            const [existingAttendance] = await connection.execute(`
                SELECT id FROM attendance
                 WHERE employee_id = ? AND work_date = ?
                 ORDER BY id DESC LIMIT 1 FOR UPDATE
            `, [request.employeeId, day.date]);
            if (existingAttendance[0]) {
                await connection.execute(`
                    UPDATE attendance
                       SET check_in = CONCAT(?, ' ', ?, ':00'),
                           check_out = CONCAT(?, ' ', ?, ':00'),
                           status = 'present', record_source = 'manual'
                     WHERE id = ?
                `, [day.date, day.start, day.date, day.end, existingAttendance[0].id]);
            } else {
                await connection.execute(`
                    INSERT INTO attendance (employee_id, work_date, check_in, check_out, status, record_source)
                    VALUES (?, ?, CONCAT(?, ' ', ?, ':00'), CONCAT(?, ' ', ?, ':00'), 'present', 'manual')
                `, [request.employeeId, day.date, day.date, day.start, day.date, day.end]);
            }
            await connection.execute(`
                INSERT INTO attendance_day_statuses
                    (employee_id, work_date, status, note, updated_by, request_id)
                VALUES (?, ?, 'business_trip', ?, ?, ?)
                ON DUPLICATE KEY UPDATE
                    status = 'business_trip', note = VALUES(note),
                    updated_by = VALUES(updated_by), request_id = VALUES(request_id),
                    updated_at = CURRENT_TIMESTAMP
            `, [request.employeeId, day.date, `Theo don ${requestCode}`,
                String(request.reviewerId || ""), result.insertId]);
        }
        await connection.commit();
        return { success: true, requestCode, appliedDays: request.schedules.length };
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }
};

export const createOvertime = async (request) => {
    const connection = await db.getConnection();
    try {
        await connection.beginTransaction();
        const [overlaps] = await connection.execute(`
            SELECT id FROM attendance_requests
             WHERE employee_id = ? AND request_type IN ('leave', 'business_trip', 'overtime')
               AND status IN ('pending', 'awaiting_employee', 'approved') AND from_date <= ? AND to_date >= ?
             LIMIT 1 FOR UPDATE
        `, [request.employeeId, request.toDate, request.fromDate]);
        if (overlaps.length) {
            await connection.rollback();
            return { success: false, reason: "overlap" };
        }
        const [dayStatusOverlaps] = await connection.execute(`
            SELECT id FROM attendance_day_statuses
             WHERE employee_id = ? AND status IN ('leave', 'business_trip', 'overtime', 'makeup')
               AND work_date BETWEEN ? AND ?
             LIMIT 1 FOR UPDATE
        `, [request.employeeId, request.fromDate, request.toDate]);
        if (dayStatusOverlaps.length) {
            await connection.rollback();
            return { success: false, reason: "overlap" };
        }

        const status = request.requireEmployeeConsent
            ? "awaiting_employee"
            : request.approveImmediately ? "approved" : "pending";
        const [result] = await connection.execute(`
            INSERT INTO attendance_requests
                (employee_id, request_type, category, from_date, to_date, reason,
                 overtime_start_time, overtime_end_time, status, created_by, reviewed_by, reviewed_at)
            VALUES (?, 'overtime', 'overtime', ?, ?, ?, ?, ?, ?, ?, ?, IF(? = 'approved', CURRENT_TIMESTAMP, NULL))
        `, [request.employeeId, request.fromDate, request.toDate, request.reason,
            request.startTime, request.endTime, status, request.createdBy || null,
            request.approveImmediately ? request.reviewerId || null : null, status]);
        const requestCode = `TC-${new Date().getFullYear()}-${String(result.insertId).padStart(6, "0")}`;
        await connection.execute("UPDATE attendance_requests SET request_code = ? WHERE id = ?", [requestCode, result.insertId]);
        let appliedDays = 0;
        if (status === "approved") {
            const current = new Date(`${request.fromDate}T00:00:00Z`);
            const last = new Date(`${request.toDate}T00:00:00Z`);
            while (current <= last) {
                const workDate = current.toISOString().slice(0, 10);
                await connection.execute(`
                    INSERT INTO attendance_day_statuses
                        (employee_id, work_date, status, note, updated_by, request_id)
                    VALUES (?, ?, 'overtime', ?, ?, ?)
                    ON DUPLICATE KEY UPDATE
                        status = 'overtime', note = VALUES(note),
                        updated_by = VALUES(updated_by), request_id = VALUES(request_id),
                        updated_at = CURRENT_TIMESTAMP
                `, [request.employeeId, workDate, `Theo don ${requestCode}`,
                    String(request.reviewerId || ""), result.insertId]);
                appliedDays += 1;
                current.setUTCDate(current.getUTCDate() + 1);
            }
        }
        await connection.commit();
        return { success: true, requestCode, id: result.insertId, appliedDays, status };
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }
};

export const employeeRespond = async ({ id, employeeId, accepted, responseNote = null, schedules = [] }) => {
    const connection = await db.getConnection();
    try {
        await connection.beginTransaction();
        const [rows] = await connection.execute(`
            SELECT id, request_code, employee_id, request_type, from_date, to_date,
                   overtime_start_time, overtime_end_time, status
              FROM attendance_requests WHERE id = ? FOR UPDATE
        `, [id]);
        const request = rows[0];
        if (!request) {
            await connection.rollback();
            return { success: false, reason: "not_found" };
        }
        if (Number(request.employee_id) !== Number(employeeId)) {
            await connection.rollback();
            return { success: false, reason: "forbidden" };
        }
        if (request.status !== "awaiting_employee") {
            await connection.rollback();
            return { success: false, reason: "already_responded" };
        }

        let appliedDays = 0;
        if (accepted) {
            if (request.request_type === "business_trip" && schedules.length === 0) {
                await connection.rollback();
                return { success: false, reason: "no_scheduled_days" };
            }
            const [requestOverlaps] = await connection.execute(`
                SELECT id FROM attendance_requests
                 WHERE employee_id = ? AND id <> ?
                   AND request_type IN ('leave', 'business_trip', 'overtime')
                   AND status IN ('approved', 'awaiting_employee') AND from_date <= ? AND to_date >= ?
                 LIMIT 1 FOR UPDATE
            `, [employeeId, id, request.to_date, request.from_date]);
            const [statusOverlaps] = await connection.execute(`
                SELECT id FROM attendance_day_statuses
                 WHERE employee_id = ? AND status IN ('leave', 'business_trip', 'overtime', 'makeup')
                   AND work_date BETWEEN ? AND ?
                   AND (request_id IS NULL OR request_id <> ?)
                 LIMIT 1 FOR UPDATE
            `, [employeeId, request.from_date, request.to_date, id]);
            if (requestOverlaps.length || statusOverlaps.length) {
                await connection.rollback();
                return { success: false, reason: "overlap" };
            }

            let days = schedules;
            if (request.request_type === "overtime") {
                days = [];
                const current = new Date(`${request.from_date}T00:00:00Z`);
                const last = new Date(`${request.to_date}T00:00:00Z`);
                while (current <= last) {
                    days.push({ date: current.toISOString().slice(0, 10) });
                    current.setUTCDate(current.getUTCDate() + 1);
                }
            }

            for (const day of days) {
                if (request.request_type === "business_trip") {
                    const [attendanceRows] = await connection.execute(`
                        SELECT id FROM attendance
                         WHERE employee_id = ? AND work_date = ?
                         ORDER BY id DESC LIMIT 1 FOR UPDATE
                    `, [employeeId, day.date]);
                    if (attendanceRows[0]) {
                        await connection.execute(`
                            UPDATE attendance
                               SET check_in = CONCAT(?, ' ', ?, ':00'), check_out = CONCAT(?, ' ', ?, ':00'),
                                   status = 'present', record_source = 'manual'
                             WHERE id = ?
                        `, [day.date, day.start, day.date, day.end, attendanceRows[0].id]);
                    } else {
                        await connection.execute(`
                            INSERT INTO attendance (employee_id, work_date, check_in, check_out, status, record_source)
                            VALUES (?, ?, CONCAT(?, ' ', ?, ':00'), CONCAT(?, ' ', ?, ':00'), 'present', 'manual')
                        `, [employeeId, day.date, day.date, day.start, day.date, day.end]);
                    }
                }

                const note = `Theo don ${request.request_code}`;
                await connection.execute(`
                    INSERT INTO attendance_day_statuses
                        (employee_id, work_date, status, note, updated_by, request_id)
                    VALUES (?, ?, ?, ?, ?, ?)
                    ON DUPLICATE KEY UPDATE
                        status = VALUES(status), note = VALUES(note),
                        updated_by = VALUES(updated_by), request_id = VALUES(request_id),
                        updated_at = CURRENT_TIMESTAMP
                `, [employeeId, day.date, request.request_type, note, String(employeeId), id]);
                appliedDays += 1;
            }
        }

        await connection.execute(`
            UPDATE attendance_requests
               SET status = ?, employee_response = ?, employee_responded_at = CURRENT_TIMESTAMP,
                   employee_response_note = ?
             WHERE id = ?
        `, [accepted ? "approved" : "rejected", accepted ? "accepted" : "rejected", responseNote, id]);
        await connection.commit();
        return { success: true, appliedDays };
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }
};

const truncateNote = (value, max = 500) => {
    const text = String(value || "").trim();
    return text.length > max ? text.slice(0, max - 1) + "…" : text;
};

const formatDisplayDate = (dateString) => {
    const match = String(dateString || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return match ? `${match[3]}/${match[2]}/${match[1]}` : String(dateString || "");
};

const addDays = (dateString, days) => {
    const date = new Date(`${dateString}T00:00:00Z`);
    if (Number.isNaN(date.getTime())) return dateString;
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
};

const getIsoWeekday = (dateString) => {
    const date = new Date(`${dateString}T00:00:00Z`);
    if (Number.isNaN(date.getTime())) return null;
    return date.getUTCDay() === 0 ? 7 : date.getUTCDay();
};

const localToday = () => {
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, "0");
    const day = String(now.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
};

const laterDate = (left, right) => (String(left) >= String(right) ? left : right);

/**
 * Tự động chọn ngày làm bù cho từng ngày nghỉ.
 *
 * Mỗi ngày nghỉ được bù đúng một ngày, ưu tiên rơi vào ngày nghỉ hằng tuần
 * gần nhất sau kỳ nghỉ để nhân viên thực sự làm thêm và được tính công.
 * Ngày đã có chấm công/trạng thái/ngày bù khác sẽ bị bỏ qua.
 */
const buildAutoMakeupPlan = async (connection, { request, employee, statusDays, requestId, lock = true }) => {
    if (!Array.isArray(statusDays) || statusDays.length === 0) return { plan: [], error: null };

    const restWeekday = getWeeklyRestWeekday(employee || {});
    const [shiftRows] = await connection.execute(`
        SELECT id, shift_code, shift_name, status,
               TIME_FORMAT(morning_start, '%H:%i') AS morning_start,
               TIME_FORMAT(afternoon_end, '%H:%i') AS afternoon_end
          FROM work_shifts
         ORDER BY id ASC
    `);
    const shiftMap = new Map(shiftRows.map((row) => [Number(row.id), row]));
    const defaultShiftId = shiftRows.find((row) => Number(row.status) === 1)?.id || null;
    const lockClause = lock ? " FOR UPDATE" : "";

    const usedDates = new Set();
    let cursor = laterDate(addDays(request.to_date, 1), localToday());
    const plan = [];

    const isAvailable = async (date) => {
        if (usedDates.has(date)) return false;

        const [requestConflict] = await connection.execute(`
            SELECT id FROM attendance_requests
             WHERE employee_id = ? AND id <> ?
               AND request_type IN ('leave', 'business_trip', 'overtime', 'resignation')
               AND status IN ('pending', 'awaiting_employee', 'approved')
               AND from_date <= ? AND to_date >= ?
             LIMIT 1${lockClause}
        `, [request.employee_id, requestId, date, date]);
        if (requestConflict.length) return false;

        const [statusConflict] = await connection.execute(`
            SELECT id FROM attendance_day_statuses
             WHERE employee_id = ? AND work_date = ?
               AND (request_id IS NULL OR request_id <> ?)
             LIMIT 1${lockClause}
        `, [request.employee_id, date, requestId]);
        if (statusConflict.length) return false;

        const [attendanceConflict] = await connection.execute(`
            SELECT id FROM attendance
             WHERE employee_id = ? AND work_date = ?
             LIMIT 1${lockClause}
        `, [request.employee_id, date]);
        if (attendanceConflict.length) return false;

        const [makeupConflict] = await connection.execute(`
            SELECT id FROM leave_makeup_days
             WHERE employee_id = ? AND makeup_date = ?
             LIMIT 1${lockClause}
        `, [request.employee_id, date]);
        if (makeupConflict.length) return false;

        return true;
    };

    for (const day of statusDays) {
        let candidate = null;
        for (let guard = 0; guard < 4000; guard += 1) {
            if (getIsoWeekday(cursor) === restWeekday && await isAvailable(cursor)) {
                candidate = cursor;
                break;
            }
            cursor = addDays(cursor, 1);
        }
        if (!candidate) {
            return { plan: [], error: "makeup_unavailable" };
        }

        // Nếu ngày bù đã có phân ca thì giữ ca hiện tại, ngược lại dùng ca của ngày nghỉ.
        const [existingAssignment] = await connection.execute(`
            SELECT shift_id FROM employee_shift_assignments
             WHERE employee_id = ? AND status = 'active'
               AND ? BETWEEN start_date AND end_date
             ORDER BY start_date DESC, id DESC
             LIMIT 1${lockClause}
        `, [request.employee_id, candidate]);
        const effectiveShiftId = existingAssignment[0]?.shift_id
            ? Number(existingAssignment[0].shift_id)
            : (day.shiftId || defaultShiftId);
        const shift = shiftMap.get(Number(effectiveShiftId)) || null;

        plan.push({
            leaveDate: day.date,
            makeupDate: candidate,
            shiftId: effectiveShiftId,
            shiftCode: shift?.shift_code || "",
            shiftName: shift?.shift_name || "",
            timeLabel: shift?.morning_start && shift?.afternoon_end
                ? `${shift.morning_start}–${shift.afternoon_end}`
                : ""
        });
        usedDates.add(candidate);
        cursor = addDays(candidate, 1);
    }

    return { plan, error: null };
};

/**
 * Đề xuất lịch làm bù để admin xem trước khi duyệt (chỉ đọc, không khóa dữ liệu).
 */
export const previewMakeupPlan = async ({ request, statusDays }) => {
    if (!request || !Array.isArray(statusDays) || statusDays.length === 0) {
        return { plan: [], error: null };
    }
    return buildAutoMakeupPlan(db, {
        request,
        employee: request,
        statusDays,
        requestId: request.id,
        lock: false
    });
};

export const review = async ({ id, decision, reviewerId, reviewNote = null, schedules = [], makeupPlan = [] }) => {
    const connection = await db.getConnection();
    try {
        await connection.beginTransaction();
        const [requests] = await connection.execute(
            `SELECT r.id, r.request_code, r.employee_id, r.request_type, r.category, r.reason,
                    DATE_FORMAT(r.from_date, '%Y-%m-%d') AS from_date,
                    DATE_FORMAT(r.to_date, '%Y-%m-%d') AS to_date,
                    r.overtime_start_time, r.overtime_end_time, r.status,
                    e.employee_code, e.weekly_rest_weekday
               FROM attendance_requests r
               INNER JOIN employees e ON e.id = r.employee_id
              WHERE r.id = ? FOR UPDATE`,
            [id]
        );
        const request = requests[0];
        if (!request) {
            await connection.rollback();
            return { success: false, reason: "not_found" };
        }
        if (request.status !== "pending") {
            await connection.rollback();
            return { success: false, reason: "already_reviewed" };
        }

        let autoAttendanceDays = 0;
        let makeupDaysApplied = 0;
        if (decision === "approved" && ["business_trip", "leave", "overtime"].includes(request.request_type)) {
            const [overlaps] = await connection.execute(`
                SELECT id FROM attendance_requests
                 WHERE employee_id = ? AND id <> ? AND request_type IN ('business_trip', 'leave', 'overtime')
                   AND status IN ('approved', 'awaiting_employee') AND from_date <= ? AND to_date >= ?
                 LIMIT 1 FOR UPDATE
            `, [request.employee_id, id, request.to_date, request.from_date]);
            if (overlaps.length) {
                await connection.rollback();
                return { success: false, reason: "overlap" };
            }

            const statusDates = request.request_type === "overtime"
                ? [request.from_date, request.to_date]
                : [request.from_date, request.to_date];
            const [statusOverlaps] = await connection.execute(`
                SELECT id FROM attendance_day_statuses
                 WHERE employee_id = ? AND status IN ('leave', 'business_trip', 'overtime', 'makeup')
                   AND work_date BETWEEN ? AND ?
                   AND (request_id IS NULL OR request_id <> ?)
                 LIMIT 1 FOR UPDATE
            `, [request.employee_id, statusDates[0], statusDates[1], id]);
            if (statusOverlaps.length) {
                await connection.rollback();
                return { success: false, reason: "overlap" };
            }

            if (request.request_type === "business_trip" && schedules.length === 0) {
                await connection.rollback();
                return { success: false, reason: "no_scheduled_days" };
            }

            const statusDays = request.request_type === "overtime" ? (() => {
                const days = [];
                const current = new Date(`${request.from_date}T00:00:00Z`);
                const last = new Date(`${request.to_date}T00:00:00Z`);
                while (current <= last) {
                    days.push({ date: current.toISOString().slice(0, 10) });
                    current.setUTCDate(current.getUTCDate() + 1);
                }
                return days;
            })() : schedules;

            const leaveCategoryLabel = request.request_type === "leave"
                ? (LEAVE_CATEGORY_LABELS[request.category] || "Nghỉ phép")
                : null;
            const statusNote = request.request_type === "leave"
                ? truncateNote(`${leaveCategoryLabel} · ${request.reason || "Theo đơn nghỉ"}`)
                : `Theo đơn ${request.request_code}`;

            const isAutoFullAttendanceLeave = request.request_type === "leave"
                && AUTO_FULL_ATTENDANCE_LEAVE_CATEGORIES.has(request.category);
            const isNoAttendanceLeave = request.request_type === "leave"
                && NO_ATTENDANCE_LEAVE_CATEGORIES.has(request.category);

            if (isNoAttendanceLeave) {
                // Nghỉ không lương: xóa lượt chấm công trong cả khoảng nghỉ để không tính công.
                await connection.execute(
                    "DELETE FROM attendance WHERE employee_id = ? AND work_date BETWEEN ? AND ?",
                    [request.employee_id, request.from_date, request.to_date]
                );
            }

            for (const day of statusDays) {
                if (request.request_type === "business_trip" || isAutoFullAttendanceLeave) {
                    // Công tác / phép năm đã duyệt: tự ghi nhận đủ giờ theo ca, không cần nhân viên chấm công hay làm bù.
                    // Ca qua đêm (giờ kết thúc <= giờ bắt đầu) được tính check-out sang ngày kế tiếp.
                    const checkOutDate = day.end && day.start && day.end <= day.start
                        ? addDays(day.date, 1)
                        : day.date;
                    const [existingAttendance] = await connection.execute(`
                        SELECT id FROM attendance
                         WHERE employee_id = ? AND work_date = ?
                         ORDER BY id DESC LIMIT 1 FOR UPDATE
                    `, [request.employee_id, day.date]);
                    if (existingAttendance[0]) {
                        await connection.execute(`
                            UPDATE attendance
                               SET check_in = CONCAT(?, ' ', ?, ':00'),
                                   check_out = CONCAT(?, ' ', ?, ':00'),
                                   status = 'present', record_source = 'manual'
                             WHERE id = ?
                        `, [day.date, day.start, checkOutDate, day.end, existingAttendance[0].id]);
                    } else {
                        await connection.execute(`
                            INSERT INTO attendance
                                (employee_id, work_date, check_in, check_out, status, record_source)
                            VALUES (?, ?, CONCAT(?, ' ', ?, ':00'), CONCAT(?, ' ', ?, ':00'), 'present', 'manual')
                        `, [request.employee_id, day.date, day.date, day.start, checkOutDate, day.end]);
                    }
                    autoAttendanceDays += 1;
                }

                await connection.execute(`
                    INSERT INTO attendance_day_statuses
                        (employee_id, work_date, status, note, updated_by, request_id)
                    VALUES (?, ?, ?, ?, ?, ?)
                    ON DUPLICATE KEY UPDATE
                        status = VALUES(status), note = VALUES(note),
                        updated_by = VALUES(updated_by), request_id = VALUES(request_id),
                        updated_at = CURRENT_TIMESTAMP
                `, [request.employee_id, day.date, request.request_type, statusNote,
                    String(reviewerId || ""), id]);
            }
            if (request.request_type === "overtime") autoAttendanceDays = statusDays.length;
            if (request.request_type === "leave" && !isAutoFullAttendanceLeave) {
                autoAttendanceDays = statusDays.length;
            }

            // Đơn nghỉ thuộc diện bù công (phép năm, nghỉ ốm, việc riêng):
            // hệ thống tự động bố trí ngày làm bù, mỗi ngày nghỉ bù đúng một ngày.
            // Chỉ ngày làm bù được tính công, ngày nghỉ vẫn hiển thị trạng thái nghỉ kèm lý do.
            if (request.request_type === "leave"
                && MAKEUP_LEAVE_CATEGORIES.has(request.category)
                && statusDays.length > 0) {
                let plan = Array.isArray(makeupPlan) ? makeupPlan.filter((entry) => entry && entry.makeupDate) : [];
                if (plan.length !== statusDays.length) {
                    const autoPlan = await buildAutoMakeupPlan(connection, {
                        request,
                        employee: request,
                        statusDays,
                        requestId: id
                    });
                    if (autoPlan.error) {
                        await connection.rollback();
                        return { success: false, reason: autoPlan.error };
                    }
                    plan = autoPlan.plan;
                }

                const seenDates = new Set();
                for (let index = 0; index < plan.length; index += 1) {
                    const entry = plan[index] || {};
                    const leaveDate = String(entry.leaveDate || statusDays[index]?.date || "").trim();
                    const makeupDate = String(entry.makeupDate || "").trim();
                    const shiftId = Number(entry.shiftId);

                    if (!/^\d{4}-\d{2}-\d{2}$/.test(makeupDate) || !Number.isSafeInteger(shiftId) || shiftId <= 0) {
                        await connection.rollback();
                        return { success: false, reason: "makeup_invalid" };
                    }
                    if (makeupDate >= request.from_date && makeupDate <= request.to_date) {
                        await connection.rollback();
                        return { success: false, reason: "makeup_invalid" };
                    }
                    if (seenDates.has(makeupDate)) {
                        await connection.rollback();
                        return { success: false, reason: "makeup_duplicate" };
                    }
                    seenDates.add(makeupDate);

                    const [statusConflict] = await connection.execute(`
                        SELECT id FROM attendance_day_statuses
                         WHERE employee_id = ? AND work_date = ?
                           AND (request_id IS NULL OR request_id <> ?)
                         LIMIT 1 FOR UPDATE
                    `, [request.employee_id, makeupDate, id]);
                    if (statusConflict.length) {
                        await connection.rollback();
                        return { success: false, reason: "makeup_conflict", makeupDate };
                    }

                    const [attendanceConflict] = await connection.execute(`
                        SELECT id FROM attendance
                         WHERE employee_id = ? AND work_date = ?
                         LIMIT 1 FOR UPDATE
                    `, [request.employee_id, makeupDate]);
                    if (attendanceConflict.length) {
                        await connection.rollback();
                        return { success: false, reason: "makeup_conflict", makeupDate };
                    }

                    const [makeupConflict] = await connection.execute(`
                        SELECT id FROM leave_makeup_days
                         WHERE employee_id = ? AND makeup_date = ?
                         LIMIT 1 FOR UPDATE
                    `, [request.employee_id, makeupDate]);
                    if (makeupConflict.length) {
                        await connection.rollback();
                        return { success: false, reason: "makeup_conflict", makeupDate };
                    }

                    const [existingAssignment] = await connection.execute(`
                        SELECT id, shift_id FROM employee_shift_assignments
                         WHERE employee_id = ? AND status = 'active'
                           AND ? BETWEEN start_date AND end_date
                         ORDER BY start_date DESC, id DESC
                         LIMIT 1 FOR UPDATE
                    `, [request.employee_id, makeupDate]);

                    let effectiveShiftId = existingAssignment[0]?.shift_id
                        ? Number(existingAssignment[0].shift_id)
                        : null;
                    if (!effectiveShiftId) {
                        await connection.execute(`
                            INSERT INTO employee_shift_assignments
                                (employee_id, shift_id, start_date, end_date, status, note)
                            VALUES (?, ?, ?, ?, 'active', ?)
                        `, [request.employee_id, shiftId, makeupDate, makeupDate,
                            truncateNote(`Làm bù cho đơn ${request.request_code}`, 255)]);
                        effectiveShiftId = shiftId;
                    }

                    const makeupNote = truncateNote(
                        `Làm bù cho ngày ${formatDisplayDate(leaveDate)} (${leaveCategoryLabel} · ${request.reason || "Theo đơn nghỉ"})`
                    );

                    await connection.execute(`
                        INSERT INTO leave_makeup_days
                            (request_id, employee_id, leave_date, makeup_date, shift_id, note, created_by)
                        VALUES (?, ?, ?, ?, ?, ?, ?)
                    `, [id, request.employee_id, leaveDate || null, makeupDate,
                        effectiveShiftId, makeupNote, String(reviewerId || "")]);

                    await connection.execute(`
                        INSERT INTO attendance_day_statuses
                            (employee_id, work_date, status, note, updated_by, request_id)
                        VALUES (?, ?, 'makeup', ?, ?, ?)
                    `, [request.employee_id, makeupDate, makeupNote, String(reviewerId || ""), id]);

                    makeupDaysApplied += 1;
                }
            }
        }

        await connection.execute(`
            UPDATE attendance_requests
               SET status = ?, reviewed_by = ?, reviewed_at = CURRENT_TIMESTAMP, review_note = ?
             WHERE id = ?
        `, [decision, reviewerId || null, reviewNote, id]);

        // Nghỉ việc được duyệt: ngừng toàn bộ hoạt động của nhân viên nhưng KHÔNG xóa lịch sử.
        // - Khóa tài khoản liên kết để không đăng nhập được.
        // - Ngừng phân ca từ hôm nay trở đi, giữ nguyên phân ca quá khứ để đối soát/bàn giao.
        // - Dữ liệu chấm công, đơn từ, thông báo... vẫn còn nguyên để khôi phục khi cần.
        let employeeDeactivated = false;
        if (decision === "approved" && request.request_type === "resignation") {
            await connection.execute(`
                UPDATE employees
                   SET is_active = 0, deactivated_at = NOW()
                 WHERE id = ?
            `, [request.employee_id]);
            await connection.execute(`
                UPDATE users
                   SET status = 'locked'
                 WHERE employee_id = ? AND status = 'active'
            `, [request.employee_id]);
            await connection.execute(`
                UPDATE employee_shift_assignments
                   SET status = 'cancelled'
                 WHERE employee_id = ? AND status = 'active' AND end_date >= CURDATE()
            `, [request.employee_id]);
            employeeDeactivated = true;
        }

        await connection.commit();
        return {
            success: true,
            autoAttendanceDays,
            scheduledDays: schedules.length,
            appliedDays: autoAttendanceDays,
            makeupDays: makeupDaysApplied,
            noAttendanceDays: request.request_type === "leave"
                && NO_ATTENDANCE_LEAVE_CATEGORIES.has(request.category)
                ? autoAttendanceDays
                : 0,
            employeeDeactivated
        };
    } catch (error) {
        await connection.rollback();
        // Hai đơn duyệt cùng lúc có thể va nhau ở UNIQUE(employee_id, work_date).
        if (["ER_DUP_ENTRY", "ER_LOCK_DEADLOCK", "ER_LOCK_WAIT_TIMEOUT"].includes(error.code)) {
            return { success: false, reason: "overlap" };
        }
        throw error;
    } finally {
        connection.release();
    }
};
