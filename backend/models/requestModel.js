import { db } from "../config/db.js";

const toDate = (value) => {
    if (!value) return null;
    if (value instanceof Date) return value.toISOString().slice(0, 10);
    return String(value).slice(0, 10);
};

export const getRequestById = async (id) => {
    const [rows] = await db.execute(
        `SELECT r.*,
                DATE_FORMAT(r.from_date, '%Y-%m-%d') AS from_date,
                DATE_FORMAT(r.to_date, '%Y-%m-%d') AS to_date,
                e.full_name AS employee_name,
                e.employee_code,
                e.department
           FROM attendance_requests r
           JOIN employees e ON e.id = r.employee_id
          WHERE r.id = ?
          LIMIT 1`,
        [id]
    );
    return rows[0] || null;
};

export const listRequests = async ({ viewer, department = null } = {}) => {
    const params = [];
    let where = "1=1";
    if (viewer.role === "manager") {
        where += " AND e.department = ?";
        params.push(department);
    } else if (viewer.role === "employee") {
        where += " AND r.employee_id = ?";
        params.push(viewer.employee_id);
    }
    const [rows] = await db.execute(
        `SELECT r.id,
                r.request_code,
                r.request_type,
                r.from_date,
                r.to_date,
                r.reason,
                r.status,
                r.manager_review_status,
                r.manager_note,
                r.hr_review_status,
                r.hr_note,
                r.route_note,
                DATE_FORMAT(r.created_at, '%Y-%m-%d %H:%i') AS created_at,
                e.full_name AS employee_name,
                e.employee_code,
                e.department,
                r.employee_id
           FROM attendance_requests r
           JOIN employees e ON e.id = r.employee_id
          WHERE ${where}
          ORDER BY r.created_at DESC, r.id DESC
          LIMIT 300`,
        params
    );
    return rows.map((r) => ({
        ...r,
        from_date: toDate(r.from_date),
        to_date: toDate(r.to_date)
    }));
};

export const createRequest = async ({ employeeId, requestType, fromDate, toDate, reason, route, routeNote, createdBy }) => {
    const status = route === "manager_then_hr" ? "pending_manager" : "pending_hr";
    const managerStatus = route === "manager_then_hr" ? "pending" : "skipped";
    const hrStatus = "pending";
    const [result] = await db.execute(
        `INSERT INTO attendance_requests
            (employee_id, request_type, from_date, to_date, reason, status,
             manager_review_status, hr_review_status, route_note, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [employeeId, requestType, fromDate, toDate, reason, status, managerStatus, hrStatus, routeNote || null, createdBy || null]
    );
    return result.insertId;
};

export const markManagerDecision = async ({ id, status, note, userId }) => {
    const nextStatus = status === "approved" ? "pending_hr" : "rejected";
    await db.execute(
        `UPDATE attendance_requests
            SET manager_review_status = ?,
                manager_reviewed_by = ?,
                manager_reviewed_at = NOW(),
                manager_note = ?,
                status = ?
          WHERE id = ?`,
        [status, userId, note || null, nextStatus, id]
    );
};

export const markHrDecision = async ({ id, status, note, userId }) => {
    const nextStatus = status === "approved" ? "approved" : "rejected";
    await db.execute(
        `UPDATE attendance_requests
            SET hr_review_status = ?,
                hr_reviewed_by = ?,
                hr_reviewed_at = NOW(),
                hr_note = ?,
                status = ?
          WHERE id = ?`,
        [status, userId, note || null, nextStatus, id]
    );
};

export const insertRequestLog = async ({ requestId, action, actor, note }) => {
    await db.execute(
        `INSERT INTO attendance_request_logs (request_id, action, actor_user_id, actor_username, actor_role, note)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [requestId, action, actor?.id || null, actor?.username || null, actor?.role || null, note || null]
    );
};

export const hasPendingRequestsInMonth = async (periodMonth) => {
    const [rows] = await db.execute(
        `SELECT COUNT(*) AS n
           FROM attendance_requests
          WHERE status IN ('pending', 'pending_manager', 'pending_hr')
            AND DATE_FORMAT(from_date, '%Y-%m') <= ?
            AND DATE_FORMAT(to_date, '%Y-%m') >= ?`,
        [periodMonth, periodMonth]
    );
    return Number(rows[0]?.n || 0) > 0;
};
