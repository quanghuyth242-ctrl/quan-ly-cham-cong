import { db } from "../config/db.js";
import * as EmployeeModel from "./EmployeeModel.js";

const USER_COLUMNS = `id, employee_id, username, role, status, full_name, email, phone,
    requested_employee_code, reviewed_by, reviewed_at, reject_reason, created_at`;

export class AccountRequestError extends Error {
    constructor(code, message) {
        super(message);
        this.code = code;
    }
}

export const ensureAccountApprovalSchema = async () => {
    const [statusRows] = await db.execute(
        `SELECT COLUMN_TYPE, COLUMN_DEFAULT
           FROM information_schema.COLUMNS
          WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'status'
          LIMIT 1`
    );
    if (!statusRows[0]) {
        throw new Error("Không tìm thấy cột users.status để cập nhật schema duyệt tài khoản.");
    }

    const columnType = String(statusRows[0].COLUMN_TYPE || "");
    if (!columnType.includes("'rejected'")) {
        const sql = "ALTER TABLE users MODIFY COLUMN status ENUM('active','pending','locked','rejected') NOT NULL DEFAULT 'active'";
        console.log("[Migration][account-approval] SQL cần chạy (đã backup DB trước):");
        console.log(sql);
        await db.execute(sql);
    }

    const definitions = {
        full_name: "VARCHAR(150) NULL",
        email: "VARCHAR(150) NULL",
        phone: "VARCHAR(20) NULL",
        requested_employee_code: "VARCHAR(50) NULL",
        reviewed_by: "INT NULL",
        reviewed_at: "DATETIME NULL",
        reject_reason: "VARCHAR(255) NULL"
    };

    const pendingAlters = [];
    for (const [column, definition] of Object.entries(definitions)) {
        const [rows] = await db.execute(
            `SELECT 1
               FROM information_schema.COLUMNS
              WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = ?
              LIMIT 1`,
            [column]
        );
        if (!rows.length) {
            pendingAlters.push(`ALTER TABLE users ADD COLUMN ${column} ${definition}`);
        }
    }

    if (pendingAlters.length) {
        console.log("[Migration][account-approval] SQL cần chạy (đã backup DB trước):");
        console.log(pendingAlters.join(";\n") + ";");
    }
    for (const sql of pendingAlters) {
        await db.execute(sql);
    }
};

const toPositiveInt = (value, fallback) => {
    const number = Number(value);
    return Number.isSafeInteger(number) && number > 0 ? number : fallback;
};

export const listRequests = async ({ status = "pending", keyword = "", page = 1, pageSize = 20 } = {}) => {
    const selectedStatus = status === "rejected" ? "rejected" : "pending";
    const currentPage = toPositiveInt(page, 1);
    const size = Math.min(100, toPositiveInt(pageSize, 20));
    const offset = (currentPage - 1) * size;
    const trimmedKeyword = String(keyword || "").trim().slice(0, 100);
    const term = `%${trimmedKeyword}%`;

    const where = `WHERE role = 'employee' AND status = ?
      AND (? = '' OR username LIKE ? OR full_name LIKE ? OR email LIKE ? OR phone LIKE ? OR requested_employee_code LIKE ?)`;
    const params = [selectedStatus, trimmedKeyword, term, term, term, term, term];

    const [rows] = await db.execute(
        `SELECT ${USER_COLUMNS}
           FROM users
           ${where}
          ORDER BY created_at DESC, id DESC
          LIMIT ${size} OFFSET ${offset}`,
        params
    );
    const [[count]] = await db.execute(
        `SELECT COUNT(*) AS total FROM users ${where}`,
        params
    );

    const total = Number(count.total || 0);
    return {
        requests: rows,
        total,
        page: currentPage,
        pageSize: size,
        totalPages: Math.max(1, Math.ceil(total / size))
    };
};

export const countPending = async () => {
    const [[row]] = await db.execute(
        "SELECT COUNT(*) AS total FROM users WHERE role = 'employee' AND status = 'pending'"
    );
    return Number(row.total || 0);
};

export const getRequestById = async (id, connection = db) => {
    const [rows] = await connection.execute(
        `SELECT ${USER_COLUMNS}
           FROM users
          WHERE id = ? AND role = 'employee' AND status IN ('pending', 'rejected')
          LIMIT 1`,
        [id]
    );
    return rows[0] || null;
};

export const findLinkableEmployees = async (keyword = "", requestedCode = "") => {
    const trimmedKeyword = String(keyword || "").trim().slice(0, 100);
    const trimmedRequestedCode = String(requestedCode || "").trim().slice(0, 50);
    const term = `%${trimmedKeyword}%`;

    const [rows] = await db.execute(
        `SELECT e.id, e.employee_code, e.full_name, e.email, e.phone, e.department, e.position
           FROM employees e
           LEFT JOIN users u ON u.employee_id = e.id
          WHERE e.is_active = 1
            AND u.id IS NULL
            AND (? = '' OR e.employee_code LIKE ? OR e.full_name LIKE ? OR e.email LIKE ? OR e.phone LIKE ?)
          ORDER BY CASE WHEN ? <> '' AND e.employee_code = ? THEN 0 ELSE 1 END,
                   e.employee_code ASC
          LIMIT 20`,
        [trimmedKeyword, term, term, term, term, trimmedRequestedCode, trimmedRequestedCode]
    );
    return rows;
};

const lockRequest = async (connection, requestId, { allowedStatuses = ["pending"] } = {}) => {
    const [rows] = await connection.execute(
        `SELECT id, role, status, full_name, email, phone, requested_employee_code
           FROM users
          WHERE id = ?
          FOR UPDATE`,
        [requestId]
    );
    const row = rows[0];
    if (!row) {
        throw new AccountRequestError("NOT_FOUND", "Không tìm thấy yêu cầu tài khoản.");
    }
    if (row.role !== "employee" || !allowedStatuses.includes(row.status)) {
        throw new AccountRequestError("CONFLICT", "Yêu cầu đã được xử lý hoặc không hợp lệ.");
    }
    return row;
};

const runTransaction = async (callback, tx = null) => {
    const connection = tx || await db.getConnection();
    const ownConnection = !tx;
    try {
        if (ownConnection) await connection.beginTransaction();
        const result = await callback(connection);
        if (ownConnection) await connection.commit();
        return result;
    } catch (error) {
        if (ownConnection) await connection.rollback();
        if (error?.code === "ER_DUP_ENTRY") {
            throw new AccountRequestError("DUPLICATE", "Mã nhân viên hoặc liên kết tài khoản đã tồn tại.");
        }
        throw error;
    } finally {
        if (ownConnection) connection.release();
    }
};

export const approveRequest = async ({ requestId, adminId, employeeId }, tx = null) => runTransaction(async (connection) => {
    await lockRequest(connection, requestId, { allowedStatuses: ["pending", "rejected"] });

    const [employees] = await connection.execute(
        "SELECT id FROM employees WHERE id = ? AND is_active = 1 FOR UPDATE",
        [employeeId]
    );
    if (!employees[0]) {
        throw new AccountRequestError("NOT_FOUND", "Không tìm thấy nhân viên đang hoạt động.");
    }

    const [linked] = await connection.execute(
        "SELECT id FROM users WHERE employee_id = ? LIMIT 1 FOR UPDATE",
        [employeeId]
    );
    if (linked.length) {
        throw new AccountRequestError("CONFLICT", "Nhân viên này đã có tài khoản liên kết.");
    }

    const [result] = await connection.execute(
        `UPDATE users
            SET employee_id = ?, status = 'active', reviewed_by = ?, reviewed_at = NOW(), reject_reason = NULL
          WHERE id = ? AND role = 'employee' AND status IN ('pending', 'rejected')`,
        [employeeId, adminId, requestId]
    );
    if (!result.affectedRows) {
        throw new AccountRequestError("CONFLICT", "Yêu cầu đã được quản trị viên khác xử lý.");
    }
}, tx);

export const approveRequestWithNewEmployee = async ({
    requestId,
    adminId,
    employeeCode,
    department,
    position
}, tx = null) => runTransaction(async (connection) => {
    const request = await lockRequest(connection, requestId, { allowedStatuses: ["pending", "rejected"] });

    const code = String(employeeCode || "").trim().toUpperCase();
    const fullName = String(request.full_name || "").trim();
    const email = String(request.email || "").trim().toLowerCase();
    const phone = String(request.phone || "").trim();
    const departmentValue = String(department || "").trim();
    const positionValue = String(position || "").trim();

    if (!/^[A-Za-z0-9._-]{1,50}$/.test(code)) {
        throw new AccountRequestError("INVALID", "Mã nhân viên không hợp lệ.");
    }
    if (!fullName || fullName.length > 150) {
        throw new AccountRequestError("INVALID", "Họ tên trong yêu cầu tài khoản không hợp lệ.");
    }
    if (email.length > 150 || (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
        throw new AccountRequestError("INVALID", "Email trong yêu cầu tài khoản không hợp lệ.");
    }
    if (phone.length > 20 || (phone && !/^[+\d().\-\s]+$/.test(phone))) {
        throw new AccountRequestError("INVALID", "Số điện thoại trong yêu cầu tài khoản không hợp lệ.");
    }
    if (departmentValue.length > 100 || positionValue.length > 100) {
        throw new AccountRequestError("INVALID", "Phòng ban hoặc chức vụ không hợp lệ.");
    }

    const [dupes] = await connection.execute(
        "SELECT id FROM employees WHERE employee_code = ? LIMIT 1 FOR UPDATE",
        [code]
    );
    if (dupes.length) {
        throw new AccountRequestError("DUPLICATE", "Mã nhân viên đã được sử dụng.");
    }

    // Dùng EmployeeModel.create với connection của transaction để tạo nhân viên + link tài khoản là nguyên tử.
    const employeeId = await EmployeeModel.create({
        employee_code: code,
        full_name: fullName,
        email: email || null,
        phone: phone || null,
        department: departmentValue || null,
        position: positionValue || null,
        weekly_rest_weekday: null
    }, connection);

    const [result] = await connection.execute(
        `UPDATE users
            SET employee_id = ?, status = 'active', reviewed_by = ?, reviewed_at = NOW(), reject_reason = NULL
          WHERE id = ? AND role = 'employee' AND status IN ('pending', 'rejected')`,
        [employeeId, adminId, requestId]
    );
    if (!result.affectedRows) {
        throw new AccountRequestError("CONFLICT", "Yêu cầu đã được quản trị viên khác xử lý.");
    }
    return employeeId;
}, tx);

export const rejectRequest = async ({ requestId, adminId, reason }, tx = null) => runTransaction(async (connection) => {
    await lockRequest(connection, requestId, { allowedStatuses: ["pending"] });

    const rejectReason = String(reason || "").trim().slice(0, 255);
    const [result] = await connection.execute(
        `UPDATE users
            SET status = 'rejected', reviewed_by = ?, reviewed_at = NOW(), reject_reason = ?
          WHERE id = ? AND role = 'employee' AND status = 'pending'`,
        [adminId, rejectReason || null, requestId]
    );
    if (!result.affectedRows) {
        throw new AccountRequestError("CONFLICT", "Yêu cầu đã được quản trị viên khác xử lý.");
    }
}, tx);
