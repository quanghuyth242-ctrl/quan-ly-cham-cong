import { db } from "../config/db.js";

const VALID_ROLES = new Set(["admin", "employee"]);
const MANAGED_STATUSES = new Set(["active", "locked"]);

export const USER_ROLE_LABELS = {
    admin: "Quản trị viên",
    employee: "Nhân viên"
};

export const USER_STATUS_LABELS = {
    active: "Đang hoạt động",
    locked: "Đã khóa",
    pending: "Chờ duyệt",
    rejected: "Đã từ chối"
};

export class UserPermissionError extends Error {
    constructor(code, message) {
        super(message);
        this.code = code;
    }
}

const toPositiveInt = (value) => {
    const id = Number(value);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
};

const mapAccount = (row) => ({
    id: Number(row.id),
    employee_id: row.employee_id ? Number(row.employee_id) : null,
    employee_code: row.employee_code ? String(row.employee_code) : "",
    username: String(row.username || ""),
    role: String(row.role || "employee"),
    status: String(row.status || "active"),
    display_name: String(row.display_name || "").trim() || String(row.username || ""),
    email: row.email ? String(row.email) : "",
    created_at: row.created_at || null
});

export const listAccounts = async ({ keyword = "" } = {}) => {
    const term = `%${String(keyword || "").trim().slice(0, 100)}%`;
    const [rows] = await db.execute(
        `SELECT u.id,
                u.employee_id,
                u.username,
                u.role,
                u.status,
                u.full_name,
                u.email,
                e.employee_code,
                COALESCE(NULLIF(TRIM(u.full_name), ''), e.full_name) AS display_name,
                u.created_at
           FROM users u
           LEFT JOIN employees e ON e.id = u.employee_id
          WHERE ? = ''
             OR u.username LIKE ?
             OR u.full_name LIKE ?
             OR u.email LIKE ?
             OR e.employee_code LIKE ?
          ORDER BY (u.role = 'admin') DESC, u.created_at DESC, u.id DESC`,
        [term, term, term, term, term]
    );

    return rows.map(mapAccount);
};

export const updateUserPermission = async ({ id, role, status, updatedBy } = {}) => {
    const userId = toPositiveInt(id);
    if (!userId) {
        throw new UserPermissionError("INVALID", "Tài khoản không hợp lệ.");
    }

    const nextRole = String(role || "").trim();
    const nextStatus = String(status || "").trim();

    if (!VALID_ROLES.has(nextRole)) {
        throw new UserPermissionError("INVALID", "Vai trò không hợp lệ.");
    }
    if (!MANAGED_STATUSES.has(nextStatus)) {
        throw new UserPermissionError("INVALID", "Trạng thái tài khoản không hợp lệ.");
    }

    const connection = await db.getConnection();

    try {
        await connection.beginTransaction();

        const [rows] = await connection.execute(
            `SELECT u.id, u.username, u.role, u.status, u.full_name,
                    u.employee_id, u.email, e.employee_code,
                    COALESCE(NULLIF(TRIM(u.full_name), ''), e.full_name) AS display_name
               FROM users u
               LEFT JOIN employees e ON e.id = u.employee_id
              WHERE u.id = ?
              FOR UPDATE`,
            [userId]
        );
        const target = rows[0];

        if (!target) {
            throw new UserPermissionError("NOT_FOUND", "Không tìm thấy tài khoản.");
        }

        if (updatedBy && Number(updatedBy) === userId) {
            throw new UserPermissionError("SELF_CHANGE", "Bạn không thể thay đổi quyền của chính tài khoản mình.");
        }

        if (!MANAGED_STATUSES.has(target.status)) {
            throw new UserPermissionError(
                "INVALID",
                "Tài khoản đang chờ duyệt hoặc đã bị từ chối. Vui lòng dùng mục Duyệt tài khoản."
            );
        }

        const changed = target.role !== nextRole || target.status !== nextStatus;
        if (!changed) {
            await connection.commit();
            return { changed: false, account: mapAccount(target) };
        }

        const removesAdminAccess = target.role === "admin" && (nextRole !== "admin" || nextStatus !== "active");
        if (removesAdminAccess) {
            const [adminRows] = await connection.execute(
                "SELECT id FROM users WHERE role = 'admin' AND status = 'active' FOR UPDATE"
            );
            if (adminRows.length <= 1) {
                throw new UserPermissionError(
                    "LAST_ADMIN",
                    "Không thể thu hồi quyền của quản trị viên cuối cùng. Hãy cấp quyền cho tài khoản khác trước."
                );
            }
        }

        await connection.execute(
            "UPDATE users SET role = ?, status = ? WHERE id = ?",
            [nextRole, nextStatus, userId]
        );
        await connection.commit();

        return {
            changed: true,
            account: mapAccount({ ...target, role: nextRole, status: nextStatus })
        };
    } catch (error) {
        try {
            await connection.rollback();
        } catch {
            // Bỏ qua lỗi rollback vì transaction có thể đã được commit.
        }
        throw error;
    } finally {
        connection.release();
    }
};
