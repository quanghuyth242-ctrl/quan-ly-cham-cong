import { db } from "../config/db.js";
import { MAKEUP_LEAVE_CATEGORIES, AUTO_FULL_ATTENDANCE_LEAVE_CATEGORIES, NO_ATTENDANCE_LEAVE_CATEGORIES, LEAVE_CATEGORY_LABELS } from "../constants/leaveCategories.js";
import { getWeeklyRestWeekday } from "../utils/weeklyRestDay.js";
import * as LateMakeupModel from "./LateMakeupModel.js";
import * as EarlyMakeupModel from "./EarlyMakeupModel.js";
import { getAnnualLeaveEntitlement, getAnnualLeaveUsedDays } from "../services/annualLeaveQuotaService.js";

// Bổ sung trạng thái "cancelled" cho database đang chạy mà không cần chạy tay
// script khởi tạo. Chỉ ALTER khi cột chưa chứa giá trị này.
export const ensureAttendanceRequestStatusEnum = async () => {
    const [columns] = await db.execute("SHOW COLUMNS FROM attendance_requests LIKE 'status'");
    const type = String(columns[0]?.Type || "");
    if (!type || type.includes("'cancelled'")) return false;
    await db.execute(`
        ALTER TABLE attendance_requests
        MODIFY COLUMN status ENUM('pending', 'awaiting_employee', 'approved', 'rejected', 'cancelled')
        NOT NULL DEFAULT 'pending'
    `);
    return true;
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
         ORDER BY FIELD(r.status, 'pending', 'awaiting_employee', 'approved', 'rejected', 'cancelled'), r.created_at DESC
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
        SELECT id, employee_code, full_name, department, weekly_rest_weekday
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
         ORDER BY FIELD(r.status, 'awaiting_employee', 'pending', 'approved', 'rejected', 'cancelled'), r.created_at DESC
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
        // Chặn hẳn giải trình trùng: cùng nhân viên, cùng ngày phát sinh và đang
        // chờ duyệt/đã duyệt. Đơn đã bị từ chối/huỷ vẫn cho phép gửi lại.
        const [duplicates] = await connection.execute(`
            SELECT id FROM attendance_requests
             WHERE employee_id = ? AND request_type = 'explanation'
               AND category = ? AND from_date = ?
               AND status IN ('pending', 'awaiting_employee', 'approved')
             LIMIT 1 FOR UPDATE
        `, [request.employeeId, request.category, request.incidentDate]);
        if (duplicates.length) {
            await connection.rollback();
            return { success: false, reason: "duplicate" };
        }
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

/**
 * Nhân viên phản hồi kết quả đơn nghỉ / giải trình mà admin đã duyệt.
 * - Xác nhận: giữ nguyên hiệu lực đã áp dụng.
 * - Từ chối: hoàn tác lịch nghỉ, công và bù công đã ghi nhận rồi đóng đơn.
 * Đơn nghỉ việc (resignation) không dùng luồng này vì việc khôi phục tài khoản
 * và phân ca phức tạp hơn phạm vi xác nhận kết quả.
 */
export const employeeRespondToReviewed = async ({
    id,
    employeeId,
    accepted,
    responseNote = null,
    schedules = []
}) => {
    // Bảng bù giờ có thể chưa tồn tại ở database mới; đảm bảo trước khi xóa.
    await Promise.all([
        LateMakeupModel.ensureLateMakeupTable(),
        EarlyMakeupModel.ensureEarlyMakeupTable()
    ]).catch(() => {});

    const connection = await db.getConnection();
    try {
        await connection.beginTransaction();
        const [rows] = await connection.execute(`
            SELECT r.id, r.request_code, r.employee_id, r.request_type, r.category, r.status,
                   r.employee_response,
                   DATE_FORMAT(r.from_date, '%Y-%m-%d') AS from_date,
                   DATE_FORMAT(r.to_date, '%Y-%m-%d') AS to_date,
                   e.employee_code, e.weekly_rest_weekday
              FROM attendance_requests r
              INNER JOIN employees e ON e.id = r.employee_id
             WHERE r.id = ? FOR UPDATE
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
        if (!["leave", "explanation"].includes(request.request_type)) {
            await connection.rollback();
            return { success: false, reason: "unsupported" };
        }
        if (request.status !== "approved" || request.employee_response) {
            await connection.rollback();
            return { success: false, reason: "already_responded" };
        }

        let reverted = false;
        if (!accepted) {
            if (request.request_type === "leave") {
                // Nghỉ phép năm: bỏ các lượt chấm công hệ thống đã tự ghi đủ giờ theo ca.
                if (AUTO_FULL_ATTENDANCE_LEAVE_CATEGORIES.has(request.category)) {
                    for (const day of schedules) {
                        if (!day?.date || !day?.start || !day?.end) continue;
                        await connection.execute(`
                            DELETE FROM attendance
                             WHERE employee_id = ? AND work_date = ?
                               AND record_source = 'manual'
                               AND LOWER(COALESCE(status, '')) IN ('present', 'on_time', 'đúng giờ')
                               AND TIME(check_in) = ? AND TIME(check_out) = ?
                        `, [request.employee_id, day.date, day.start, day.end]);
                    }
                }

                // Xóa phân ca làm bù do chính đơn này tạo (chỉ ca một ngày có ghi chú tương ứng).
                const [makeups] = await connection.execute(`
                    SELECT DATE_FORMAT(makeup_date, '%Y-%m-%d') AS makeup_date
                      FROM leave_makeup_days
                     WHERE request_id = ?
                `, [id]);
                for (const makeup of makeups) {
                    await connection.execute(`
                        DELETE FROM employee_shift_assignments
                         WHERE employee_id = ? AND start_date = ? AND end_date = ?
                           AND status = 'active' AND note LIKE ?
                    `, [
                        request.employee_id,
                        makeup.makeup_date,
                        makeup.makeup_date,
                        `Làm bù cho đơn ${request.request_code}%`
                    ]);
                }

                await connection.execute("DELETE FROM leave_makeup_days WHERE request_id = ?", [id]);
                await connection.execute("DELETE FROM attendance_day_statuses WHERE request_id = ?", [id]);
            } else {
                // Giải trình: bỏ điều chỉnh bù đi muộn / về sớm đã ghi nhận.
                await connection.execute("DELETE FROM late_makeup_adjustments WHERE request_id = ?", [id]);
                await connection.execute("DELETE FROM early_makeup_adjustments WHERE request_id = ?", [id]);
            }
            reverted = true;
        }

        await connection.execute(`
            UPDATE attendance_requests
               SET status = ?, employee_response = ?, employee_responded_at = CURRENT_TIMESTAMP,
                   employee_response_note = ?
             WHERE id = ?
        `, [
            accepted ? "approved" : "rejected",
            accepted ? "accepted" : "rejected",
            truncateNote(responseNote),
            id
        ]);
        await connection.commit();
        return {
            success: true,
            reverted,
            requestType: request.request_type,
            category: request.category
        };
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }
};

/**
 * Nhân viên huỷ đơn đang chờ chính họ xác nhận (công tác / tăng ca).
 * Chỉ cho phép khi đơn chưa có hiệu lực nên không cần hoàn tác chấm công.
 */
export const cancelByEmployee = async ({ id, employeeId, note = null }) => {
    const connection = await db.getConnection();
    try {
        await connection.beginTransaction();
        const [rows] = await connection.execute(`
            SELECT r.id, r.request_code, r.employee_id, r.request_type, r.status,
                   DATE_FORMAT(r.from_date, '%Y-%m-%d') AS from_date,
                   DATE_FORMAT(r.to_date, '%Y-%m-%d') AS to_date
              FROM attendance_requests r
             WHERE r.id = ? FOR UPDATE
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
        if (!["business_trip", "overtime"].includes(request.request_type)) {
            await connection.rollback();
            return { success: false, reason: "unsupported" };
        }
        if (request.status === "cancelled") {
            await connection.rollback();
            return { success: false, reason: "already_cancelled" };
        }
        if (request.status !== "awaiting_employee") {
            await connection.rollback();
            return { success: false, reason: "cannot_cancel" };
        }

        await connection.execute(`
            UPDATE attendance_requests
               SET status = 'cancelled', employee_responded_at = CURRENT_TIMESTAMP,
                   employee_response_note = ?
             WHERE id = ?
        `, [truncateNote(note || "Nhân viên huỷ đơn trước khi xác nhận."), id]);
        await connection.commit();
        return { success: true, request };
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }
};

/**
 * Danh sách đơn nghỉ / giải trình đã duyệt nhưng nhân viên chưa xác nhận,
 * đã quá số giờ quy định. Dùng cho nhắc nhở và tự động xác nhận.
 */
export const findUnrespondedReviewed = async ({ minHours = 24 } = {}) => {
    const hours = Math.max(0, Math.floor(Number(minHours) || 0));
    const [rows] = await db.execute(`
        SELECT r.id, r.request_code, r.employee_id, r.request_type, r.category,
               DATE_FORMAT(r.from_date, '%Y-%m-%d') AS from_date,
               DATE_FORMAT(r.to_date, '%Y-%m-%d') AS to_date,
               DATE_FORMAT(r.reviewed_at, '%Y-%m-%d %H:%i') AS reviewed_date,
               e.employee_code, e.full_name AS employee_name
          FROM attendance_requests r
          INNER JOIN employees e ON e.id = r.employee_id
         WHERE r.request_type IN ('leave', 'explanation')
           AND r.status = 'approved'
           AND r.employee_response IS NULL
           AND r.reviewed_at IS NOT NULL
           AND r.reviewed_at <= DATE_SUB(NOW(), INTERVAL ${hours} HOUR)
         ORDER BY r.reviewed_at ASC, r.id ASC
    `);
    return rows;
};

/**
 * Tự động xác nhận kết quả đơn nghỉ / giải trình khi nhân viên không phản hồi
 * trong thời hạn. Giữ nguyên hiệu lực đã áp dụng, chỉ đóng bước xác nhận.
 */
export const autoConfirmReviewed = async ({ id, note = null }) => {
    const connection = await db.getConnection();
    try {
        await connection.beginTransaction();
        const [rows] = await connection.execute(`
            SELECT r.id, r.request_code, r.employee_id, r.request_type, r.category, r.status,
                   r.employee_response,
                   DATE_FORMAT(r.from_date, '%Y-%m-%d') AS from_date,
                   DATE_FORMAT(r.to_date, '%Y-%m-%d') AS to_date,
                   e.employee_code, e.full_name AS employee_name
              FROM attendance_requests r
              INNER JOIN employees e ON e.id = r.employee_id
             WHERE r.id = ? FOR UPDATE
        `, [id]);
        const request = rows[0];
        if (!request) {
            await connection.rollback();
            return { success: false, reason: "not_found" };
        }
        if (!["leave", "explanation"].includes(request.request_type)) {
            await connection.rollback();
            return { success: false, reason: "unsupported" };
        }
        if (request.status !== "approved" || request.employee_response) {
            await connection.rollback();
            return { success: false, reason: "already_responded" };
        }

        await connection.execute(`
            UPDATE attendance_requests
               SET employee_response = 'accepted', employee_responded_at = CURRENT_TIMESTAMP,
                   employee_response_note = ?
             WHERE id = ?
        `, [truncateNote(note || "Hệ thống tự động xác nhận do nhân viên không phản hồi trong thời hạn."), id]);
        await connection.commit();
        return { success: true, request };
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

// Thu thập dữ liệu ca + giờ vào thực tế để tính bù giờ đi muộn.
// Dùng chung cho cả bước đề xuất (admin xem trước) và bước áp dụng khi duyệt.
const loadLateMakeupContext = async (executor, request, { forUpdate = false } = {}) => {
    const lockClause = forUpdate ? " FOR UPDATE" : "";
    const [shiftRows] = await executor.execute(`
        SELECT a.shift_id,
               s.shift_code, s.shift_name,
               TIME_FORMAT(s.morning_start, '%H:%i') AS morning_start,
               TIME_FORMAT(s.afternoon_end, '%H:%i') AS afternoon_end
          FROM employee_shift_assignments a
          INNER JOIN work_shifts s ON s.id = a.shift_id AND s.status = 1
         WHERE a.employee_id = ? AND a.status = 'active'
           AND ? BETWEEN a.start_date AND a.end_date
         ORDER BY a.start_date DESC, a.id DESC
         LIMIT 1${lockClause}
    `, [request.employee_id, request.from_date]);
    const shift = shiftRows[0];
    if (!shift) return null;

    const [attendanceRows] = await executor.execute(`
        SELECT TIME_FORMAT(check_in, '%H:%i') AS check_in
          FROM attendance
         WHERE employee_id = ? AND work_date = ?
         ORDER BY id DESC
         LIMIT 1${lockClause}
    `, [request.employee_id, request.from_date]);

    // Ưu tiên giờ vào thực tế đã chấm công; nếu chưa có thì dùng giờ nhân viên
    // khai trong đơn giải trình (thời gian liên quan "từ").
    const actualArrival = attendanceRows[0]?.check_in || request.overtime_start_time || null;
    const detectedMinutes = LateMakeupModel.computeLateMinutes(shift.morning_start, actualArrival);
    return { shift, actualArrival, detectedMinutes };
};

// Đề xuất bù giờ đi muộn cho màn hình admin xem trước khi duyệt.
// Không ghi dữ liệu, chỉ trả về số phút và giờ kết thúc mới.
export const previewLateMakeup = async (requestId) => {
    const [rows] = await db.execute(
        `SELECT id, request_code, employee_id, request_type, category,
                DATE_FORMAT(from_date, '%Y-%m-%d') AS from_date,
                DATE_FORMAT(to_date, '%Y-%m-%d') AS to_date,
                TIME_FORMAT(overtime_start_time, '%H:%i') AS overtime_start_time,
                TIME_FORMAT(overtime_end_time, '%H:%i') AS overtime_end_time
           FROM attendance_requests
          WHERE id = ?
          LIMIT 1`,
        [requestId]
    );
    const request = rows[0];
    if (!request) return { found: false };
    if (request.request_type !== "explanation" || request.category !== "late") {
        return { found: true, applicable: false };
    }

    const context = await loadLateMakeupContext(db, request);
    if (!context) {
        return {
            found: true,
            applicable: true,
            hasShift: false,
            workDate: request.from_date,
            actualArrival: request.overtime_start_time || null,
            detectedMinutes: 0,
            suggestedMinutes: 0,
            maxMinutes: 0
        };
    }

    const { shift, actualArrival, detectedMinutes } = context;
    const suggestedMinutes = LateMakeupModel.capMakeupMinutes(shift.afternoon_end, detectedMinutes);
    return {
        found: true,
        applicable: true,
        hasShift: true,
        workDate: request.from_date,
        employeeId: request.employee_id,
        shiftCode: shift.shift_code,
        shiftName: shift.shift_name,
        shiftStart: shift.morning_start,
        originalEnd: shift.afternoon_end,
        actualArrival,
        detectedMinutes,
        suggestedMinutes,
        adjustedEnd: suggestedMinutes > 0
            ? LateMakeupModel.addMinutesToTime(shift.afternoon_end, suggestedMinutes)
            : shift.afternoon_end,
        maxMinutes: LateMakeupModel.capMakeupMinutes(shift.afternoon_end, 4 * 60)
    };
};

// Bù giờ đi muộn: xác định số phút đi muộn thực tế của ngày phát sinh rồi
// kéo dài giờ kết thúc ca để nhân viên ở lại bù. Dữ liệu chấm công gốc
// (giờ vào/ra thực tế, trạng thái đi muộn) được giữ nguyên.
// overrideMinutes: số phút admin chọn ở bước đề xuất (null = dùng số phút hệ thống tính).
const applyLateMakeupForApprovedExplanation = async (connection, { request, reviewerId, overrideMinutes = null }) => {
    const context = await loadLateMakeupContext(connection, request, { forUpdate: true });
    if (!context) return null;

    const { shift, actualArrival, detectedMinutes } = context;
    const hasOverride = overrideMinutes !== null
        && overrideMinutes !== undefined
        && String(overrideMinutes).trim() !== "";
    const requestedMinutes = hasOverride ? Number(overrideMinutes) : detectedMinutes;
    if (!Number.isFinite(requestedMinutes)) return null;

    const cappedMinutes = LateMakeupModel.capMakeupMinutes(shift.afternoon_end, requestedMinutes);
    if (cappedMinutes <= 0) return null;
    const adjustedEnd = LateMakeupModel.addMinutesToTime(shift.afternoon_end, cappedMinutes);

    await LateMakeupModel.create(connection, {
        requestId: request.id,
        employeeId: request.employee_id,
        workDate: request.from_date,
        shiftId: shift.shift_id,
        lateMinutes: cappedMinutes,
        originalEnd: shift.afternoon_end,
        adjustedEnd,
        note: truncateNote(`Bù ${cappedMinutes} phút đi muộn theo đơn ${request.request_code}`, 255),
        createdBy: String(reviewerId || "")
    });

    return {
        minutes: cappedMinutes,
        detectedMinutes,
        overridden: hasOverride && cappedMinutes !== detectedMinutes,
        workDate: request.from_date,
        shiftId: shift.shift_id,
        shiftCode: shift.shift_code,
        shiftName: shift.shift_name,
        originalEnd: shift.afternoon_end,
        adjustedEnd,
        actualArrival
    };
};

// ---------------------------------------------------------------------------
// Bù giờ về sớm
// ---------------------------------------------------------------------------

const isoWeekday = (dateString) => {
    const date = new Date(`${dateString}T00:00:00Z`);
    const day = date.getUTCDay();
    return day === 0 ? 7 : day;
};

const addDaysToDateString = (dateString, days) => {
    const date = new Date(`${dateString}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + Number(days || 0));
    return date.toISOString().slice(0, 10);
};

// Tìm ngày làm việc kế tiếp có phân ca, bỏ qua ngày nghỉ hằng tuần và ngày
// đã được ghi nhận nghỉ/công tác. Dùng cho phương án "đến sớm ngày kế tiếp".
const findNextWorkingDay = async (executor, { employeeId, afterDate, weeklyRestWeekday, maxDays = 14 }) => {
    const rangeStart = addDaysToDateString(afterDate, 1);
    const rangeEnd = addDaysToDateString(afterDate, maxDays);
    const [assignments] = await executor.execute(`
        SELECT a.shift_id,
               DATE_FORMAT(a.start_date, '%Y-%m-%d') AS start_date,
               DATE_FORMAT(a.end_date, '%Y-%m-%d') AS end_date,
               s.shift_code, s.shift_name, s.status,
               TIME_FORMAT(s.morning_start, '%H:%i') AS morning_start,
               TIME_FORMAT(s.afternoon_end, '%H:%i') AS afternoon_end
          FROM employee_shift_assignments a
          INNER JOIN work_shifts s ON s.id = a.shift_id
         WHERE a.employee_id = ? AND a.status = 'active'
           AND a.end_date >= ? AND a.start_date <= ?
         ORDER BY a.start_date ASC, a.id ASC
    `, [employeeId, rangeStart, rangeEnd]);
    const usable = assignments.filter((row) => Number(row.status) === 1);
    if (!usable.length) return null;

    const [statusRows] = await executor.execute(`
        SELECT DATE_FORMAT(work_date, '%Y-%m-%d') AS work_date, status
          FROM attendance_day_statuses
         WHERE employee_id = ? AND work_date BETWEEN ? AND ?
    `, [employeeId, rangeStart, rangeEnd]);
    const blocked = new Set(statusRows
        .filter((row) => ["leave", "business_trip"].includes(row.status))
        .map((row) => row.work_date));

    const restWeekday = Number(weeklyRestWeekday) || null;
    for (let offset = 1; offset <= maxDays; offset += 1) {
        const date = addDaysToDateString(afterDate, offset);
        if (restWeekday && isoWeekday(date) === restWeekday) continue;
        if (blocked.has(date)) continue;
        const assignment = usable.find((row) => row.start_date <= date && row.end_date >= date);
        if (assignment) {
            return {
                date,
                shiftId: assignment.shift_id,
                shiftCode: assignment.shift_code,
                shiftName: assignment.shift_name,
                morningStart: assignment.morning_start,
                afternoonEnd: assignment.afternoon_end
            };
        }
    }
    return null;
};

const loadEarlyLeaveContext = async (executor, request, { forUpdate = false } = {}) => {
    const lockClause = forUpdate ? " FOR UPDATE" : "";
    const [shiftRows] = await executor.execute(`
        SELECT a.shift_id,
               s.shift_code, s.shift_name,
               TIME_FORMAT(s.morning_start, '%H:%i') AS morning_start,
               TIME_FORMAT(s.afternoon_end, '%H:%i') AS afternoon_end
          FROM employee_shift_assignments a
          INNER JOIN work_shifts s ON s.id = a.shift_id AND s.status = 1
         WHERE a.employee_id = ? AND a.status = 'active'
           AND ? BETWEEN a.start_date AND a.end_date
         ORDER BY a.start_date DESC, a.id DESC
         LIMIT 1${lockClause}
    `, [request.employee_id, request.from_date]);
    const shift = shiftRows[0];
    if (!shift) return null;

    const [attendanceRows] = await executor.execute(`
        SELECT TIME_FORMAT(check_out, '%H:%i') AS check_out
          FROM attendance
         WHERE employee_id = ? AND work_date = ?
         ORDER BY id DESC
         LIMIT 1${lockClause}
    `, [request.employee_id, request.from_date]);

    // Ưu tiên giờ ra thực tế; nếu chưa có thì dùng giờ nhân viên khai trong đơn.
    const actualDeparture = attendanceRows[0]?.check_out || request.overtime_start_time || null;
    const detectedMinutes = EarlyMakeupModel.computeEarlyLeaveMinutes(shift.afternoon_end, actualDeparture);
    return { shift, actualDeparture, detectedMinutes };
};

// Đề xuất bù giờ về sớm cho màn hình admin xem trước khi duyệt.
export const previewEarlyMakeup = async (requestId) => {
    const [rows] = await db.execute(
        `SELECT r.id, r.request_code, r.employee_id, r.request_type, r.category,
                DATE_FORMAT(r.from_date, '%Y-%m-%d') AS from_date,
                DATE_FORMAT(r.to_date, '%Y-%m-%d') AS to_date,
                TIME_FORMAT(r.overtime_start_time, '%H:%i') AS overtime_start_time,
                TIME_FORMAT(r.overtime_end_time, '%H:%i') AS overtime_end_time,
                e.weekly_rest_weekday
           FROM attendance_requests r
           INNER JOIN employees e ON e.id = r.employee_id
          WHERE r.id = ?
          LIMIT 1`,
        [requestId]
    );
    const request = rows[0];
    if (!request) return { found: false };
    if (request.request_type !== "explanation" || request.category !== "early_leave") {
        return { found: true, applicable: false };
    }

    const context = await loadEarlyLeaveContext(db, request);
    if (!context) {
        return {
            found: true,
            applicable: true,
            hasShift: false,
            workDate: request.from_date,
            actualDeparture: request.overtime_start_time || null,
            detectedMinutes: 0,
            suggestedMinutes: 0,
            defaultMode: "end_of_day",
            endOfDay: null,
            nextDay: null
        };
    }

    const { shift, actualDeparture, detectedMinutes } = context;
    const baseMinutes = Math.min(detectedMinutes, EarlyMakeupModel.MAX_EARLY_MAKEUP_MINUTES);
    const endOfDayMinutes = EarlyMakeupModel.capEndOfDayMinutes(shift.afternoon_end, baseMinutes);
    const endOfDay = {
        originalEnd: shift.afternoon_end,
        adjustedEnd: endOfDayMinutes > 0
            ? EarlyMakeupModel.addMinutesToTime(shift.afternoon_end, endOfDayMinutes)
            : shift.afternoon_end,
        maxMinutes: EarlyMakeupModel.capEndOfDayMinutes(shift.afternoon_end, EarlyMakeupModel.MAX_EARLY_MAKEUP_MINUTES)
    };

    const nextDayRaw = await findNextWorkingDay(db, {
        employeeId: request.employee_id,
        afterDate: request.from_date,
        weeklyRestWeekday: request.weekly_rest_weekday
    });
    let nextDay = null;
    if (nextDayRaw) {
        const startMinutes = EarlyMakeupModel.capStartOfDayMinutes(nextDayRaw.morningStart, baseMinutes);
        nextDay = {
            date: nextDayRaw.date,
            shiftId: nextDayRaw.shiftId,
            shiftCode: nextDayRaw.shiftCode,
            shiftName: nextDayRaw.shiftName,
            originalStart: nextDayRaw.morningStart,
            adjustedStart: startMinutes > 0
                ? EarlyMakeupModel.subtractMinutesFromTime(nextDayRaw.morningStart, startMinutes)
                : nextDayRaw.morningStart,
            maxMinutes: EarlyMakeupModel.capStartOfDayMinutes(nextDayRaw.morningStart, EarlyMakeupModel.MAX_EARLY_MAKEUP_MINUTES)
        };
    }

    return {
        found: true,
        applicable: true,
        hasShift: true,
        workDate: request.from_date,
        employeeId: request.employee_id,
        shiftCode: shift.shift_code,
        shiftName: shift.shift_name,
        shiftStart: shift.morning_start,
        originalEnd: shift.afternoon_end,
        actualDeparture,
        detectedMinutes,
        suggestedMinutes: baseMinutes,
        defaultMode: nextDay && nextDay.maxMinutes > 0 ? "next_day_start" : "end_of_day",
        endOfDay,
        nextDay
    };
};

// Ghi nhận bù giờ về sớm khi duyệt đơn giải trình.
// mode: 'end_of_day' (ở lại cuối ca) hoặc 'next_day_start' (đến sớm ngày kế tiếp).
const applyEarlyMakeupForApprovedExplanation = async (connection, {
    request,
    reviewerId,
    overrideMinutes = null,
    mode = "next_day_start"
}) => {
    const context = await loadEarlyLeaveContext(connection, request, { forUpdate: true });
    if (!context) return null;

    const { shift, actualDeparture, detectedMinutes } = context;
    const hasOverride = overrideMinutes !== null
        && overrideMinutes !== undefined
        && String(overrideMinutes).trim() !== "";
    const requestedMinutes = hasOverride ? Number(overrideMinutes) : detectedMinutes;
    if (!Number.isFinite(requestedMinutes)) return null;

    const nextDay = await findNextWorkingDay(connection, {
        employeeId: request.employee_id,
        afterDate: request.from_date,
        weeklyRestWeekday: request.weekly_rest_weekday
    });

    let appliedMode = mode === "end_of_day" ? "end_of_day" : "next_day_start";
    if (appliedMode === "next_day_start" && !nextDay) appliedMode = "end_of_day";

    const persistEndOfDay = async (minutes) => {
        const adjustedEnd = EarlyMakeupModel.addMinutesToTime(shift.afternoon_end, minutes);
        await EarlyMakeupModel.create(connection, {
            requestId: request.id,
            employeeId: request.employee_id,
            workDate: request.from_date,
            shiftId: shift.shift_id,
            earlyMinutes: minutes,
            mode: "end_of_day",
            originalEnd: shift.afternoon_end,
            adjustedEnd,
            note: truncateNote(`Bù ${minutes} phút về sớm theo đơn ${request.request_code} (ở lại cuối ca)`, 255),
            createdBy: String(reviewerId || "")
        });
        return {
            minutes,
            mode: "end_of_day",
            detectedMinutes,
            overridden: hasOverride && minutes !== detectedMinutes,
            workDate: request.from_date,
            shiftId: shift.shift_id,
            shiftCode: shift.shift_code,
            shiftName: shift.shift_name,
            originalEnd: shift.afternoon_end,
            adjustedEnd,
            actualDeparture
        };
    };

    if (appliedMode === "end_of_day") {
        const minutes = EarlyMakeupModel.capEndOfDayMinutes(shift.afternoon_end, requestedMinutes);
        if (minutes <= 0) return null;
        return persistEndOfDay(minutes);
    }

    const startMinutes = EarlyMakeupModel.capStartOfDayMinutes(nextDay.morningStart, requestedMinutes);
    if (startMinutes <= 0) {
        // Ca kế tiếp bắt đầu quá sớm (0h) nên không thể đẩy sớm; chuyển sang ở lại cuối ca.
        const fallbackMinutes = EarlyMakeupModel.capEndOfDayMinutes(shift.afternoon_end, requestedMinutes);
        if (fallbackMinutes <= 0) return null;
        return persistEndOfDay(fallbackMinutes);
    }

    const adjustedStart = EarlyMakeupModel.subtractMinutesFromTime(nextDay.morningStart, startMinutes);
    await EarlyMakeupModel.create(connection, {
        requestId: request.id,
        employeeId: request.employee_id,
        workDate: request.from_date,
        shiftId: shift.shift_id,
        earlyMinutes: startMinutes,
        mode: "next_day_start",
        makeupDate: nextDay.date,
        nextShiftId: nextDay.shiftId,
        originalStart: nextDay.morningStart,
        adjustedStart,
        note: truncateNote(
            `Bù ${startMinutes} phút về sớm theo đơn ${request.request_code} (đến sớm ngày ${nextDay.date})`,
            255
        ),
        createdBy: String(reviewerId || "")
    });

    return {
        minutes: startMinutes,
        mode: "next_day_start",
        detectedMinutes,
        overridden: hasOverride && startMinutes !== detectedMinutes,
        workDate: request.from_date,
        makeupDate: nextDay.date,
        shiftId: shift.shift_id,
        shiftCode: shift.shift_code,
        shiftName: shift.shift_name,
        nextShiftId: nextDay.shiftId,
        nextShiftCode: nextDay.shiftCode,
        nextShiftName: nextDay.shiftName,
        originalStart: nextDay.morningStart,
        adjustedStart,
        actualDeparture
    };
};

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

export const review = async ({ id, decision, reviewerId, reviewNote = null, schedules = [], makeupPlan = [], lateMakeupMinutes = null, earlyMakeupMinutes = null, earlyMakeupMode = null }) => {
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

            // Kiểm tra hạn mức phép năm trước khi ghi nhận hiệu lực. Đơn đang
            // xét duyệt chưa có trạng thái ngày công nên chưa bị tính vào số đã dùng.
            if (request.request_type === "leave" && request.category === "annual" && statusDays.length > 0) {
                const requestedByYear = new Map();
                for (const day of statusDays) {
                    const year = Number(String(day.date || "").slice(0, 4));
                    if (!Number.isInteger(year)) continue;
                    requestedByYear.set(year, (requestedByYear.get(year) || 0) + 1);
                }
                for (const [year, requestedDays] of requestedByYear) {
                    const entitlement = await getAnnualLeaveEntitlement(request.employee_id, year, connection);
                    const usedDays = await getAnnualLeaveUsedDays(request.employee_id, year, connection);
                    if (usedDays + requestedDays > entitlement) {
                        await connection.rollback();
                        return {
                            success: false,
                            reason: "quota_exceeded",
                            year,
                            requestedDays,
                            remainingDays: Math.max(0, Math.round((entitlement - usedDays) * 10) / 10)
                        };
                    }
                }
            }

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

        let lateMakeup = null;
        if (decision === "approved" && request.request_type === "explanation" && request.category === "late") {
            // Đơn giải trình đi muộn được duyệt: kéo dài ca tương ứng để nhân viên ở lại bù.
            lateMakeup = await applyLateMakeupForApprovedExplanation(connection, { request, reviewerId, overrideMinutes: lateMakeupMinutes });
        }

        let earlyMakeup = null;
        if (decision === "approved" && request.request_type === "explanation" && request.category === "early_leave") {
            // Đơn giải trình về sớm được duyệt: ghi nhận thời gian bù (cuối ca hoặc đầu ngày kế tiếp).
            earlyMakeup = await applyEarlyMakeupForApprovedExplanation(connection, {
                request,
                reviewerId,
                overrideMinutes: earlyMakeupMinutes,
                mode: earlyMakeupMode
            });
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
            lateMakeup,
            earlyMakeup,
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

// Chữ ký dữ liệu gọn cho chế độ tự động đồng bộ: chỉ trả về một chuỗi thay đổi
// khi đơn/trạng thái chấm công/ngày bù thay đổi, tránh tải lại toàn trang vô ích.
// employeeId = null nghĩa là phạm vi toàn hệ thống (dành cho admin).
export const getRequestsSyncState = async ({ employeeId = null } = {}) => {
    const scopedEmployeeId = Number(employeeId);
    const hasScope = Number.isSafeInteger(scopedEmployeeId) && scopedEmployeeId > 0;
    const scope = hasScope ? " WHERE employee_id = ?" : "";
    const params = hasScope ? [scopedEmployeeId] : [];

    const [[requests]] = await db.execute(`
        SELECT COUNT(*) AS total,
               COALESCE(SUM(CRC32(CONCAT_WS('|', id, request_type, category, from_date, to_date,
                   COALESCE(reviewed_by, 0), status,
                   COALESCE(employee_response, ''),
                   COALESCE(reviewed_at, ''),
                   COALESCE(employee_responded_at, ''),
                   COALESCE(review_note, ''),
                   COALESCE(employee_response_note, '')))), 0) AS signature
          FROM attendance_requests${scope}
    `, params);

    const [[dayStatuses]] = await db.execute(`
        SELECT COUNT(*) AS total,
               COALESCE(SUM(CRC32(CONCAT_WS('|', id, work_date, status, COALESCE(note, ''), COALESCE(request_id, 0)))), 0) AS signature
          FROM attendance_day_statuses${scope}
    `, params);

    const [[leaveMakeupDays]] = await db.execute(`
        SELECT COUNT(*) AS total,
               COALESCE(SUM(CRC32(CONCAT_WS('|', id, request_id, leave_date, makeup_date, COALESCE(shift_id, 0)))), 0) AS signature
          FROM leave_makeup_days${scope}
    `, params);

    const [[lateMakeup]] = await db.execute(`
        SELECT COUNT(*) AS total,
               COALESCE(SUM(CRC32(CONCAT_WS('|', id, request_id, work_date, late_minutes, adjusted_end))), 0) AS signature
          FROM late_makeup_adjustments${scope}
    `, params);

    const [[earlyMakeup]] = await db.execute(`
        SELECT COUNT(*) AS total,
               COALESCE(SUM(CRC32(CONCAT_WS('|', id, request_id, work_date, early_minutes, adjusted_end))), 0) AS signature
          FROM early_makeup_adjustments${scope}
    `, params);

    return {
        signature: [
            `requests:${requests.total}:${requests.signature}`,
            `day-statuses:${dayStatuses.total}:${dayStatuses.signature}`,
            `leave-makeup:${leaveMakeupDays.total}:${leaveMakeupDays.signature}`,
            `late-makeup:${lateMakeup.total}:${lateMakeup.signature}`,
            `early-makeup:${earlyMakeup.total}:${earlyMakeup.signature}`
        ].join("|"),
        requestCount: Number(requests.total),
        syncedDayCount: Number(dayStatuses.total)
    };
};
