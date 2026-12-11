import { db } from "../config/db.js";

/**
 * Thông báo lịch làm việc gửi tới nhân viên và thông báo phản hồi đơn
 * gửi tới admin (kind = 'request_response').
 * Mỗi đợt phân ca chỉ tạo tối đa một thông báo cho mỗi nhân viên
 * nhờ khóa duy nhất (batch_key, employee_id).
 */
const CREATE_TABLE_SQL = `
    CREATE TABLE IF NOT EXISTS shift_notifications (
        id INT NOT NULL AUTO_INCREMENT,
        employee_id INT NOT NULL,
        batch_key VARCHAR(120) NOT NULL,
        kind VARCHAR(30) NOT NULL DEFAULT 'new',
        title VARCHAR(255) NOT NULL,
        message TEXT NOT NULL,
        shift_names VARCHAR(255) NULL,
        start_date DATE NULL,
        end_date DATE NULL,
        total_days INT NOT NULL DEFAULT 1,
        href VARCHAR(255) NOT NULL DEFAULT '/requests/tracking',
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        read_at DATETIME NULL,
        admin_read_at DATETIME NULL,
        PRIMARY KEY (id),
        UNIQUE KEY uniq_shift_notification_batch (batch_key, employee_id),
        KEY idx_shift_notification_employee (employee_id, created_at),
        KEY idx_shift_notification_admin (created_at, admin_read_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
`;

let tableReady = null;

export const ensureShiftNotificationTable = () => {
    if (!tableReady) {
        tableReady = db.execute(CREATE_TABLE_SQL).catch((error) => {
            tableReady = null;
            throw error;
        });
    }
    return tableReady;
};

const mapNotification = (row) => ({
    id: Number(row.id),
    employee_id: Number(row.employee_id),
    employee_code: row.employee_code || "",
    employee_name: row.employee_name || "",
    department: row.department || "",
    kind: row.kind,
    title: row.title,
    message: row.message,
    shift_names: row.shift_names || "",
    start_date: row.start_date || null,
    end_date: row.end_date || null,
    total_days: Number(row.total_days || 0),
    href: row.href || "/requests/tracking",
    created_label: row.created_label || "",
    is_read: Boolean(row.read_at),
    is_admin_read: Boolean(row.admin_read_at)
});

/**
 * Ghi nhiều thông báo trong một lần. Bản ghi trùng (cùng batch + nhân viên)
 * sẽ bị bỏ qua thay vì báo lỗi.
 */
export const createNotifications = async (items) => {
    if (!Array.isArray(items) || items.length === 0) return 0;

    await ensureShiftNotificationTable();

    let created = 0;
    for (const item of items) {
        const [result] = await db.execute(
            `INSERT IGNORE INTO shift_notifications
                (employee_id, batch_key, kind, title, message, shift_names,
                 start_date, end_date, total_days, href)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                item.employee_id,
                String(item.batch_key || "").slice(0, 120),
                String(item.kind || "new").slice(0, 30),
                String(item.title || "").slice(0, 255),
                String(item.message || ""),
                String(item.shift_names || "").slice(0, 255) || null,
                item.start_date || null,
                item.end_date || null,
                Number(item.total_days) || 1,
                String(item.href || "/requests/tracking").slice(0, 255)
            ]
        );
        created += Number(result.affectedRows || 0);
    }
    return created;
};

export const findRecentForEmployee = async (employeeId, limit = 12) => {
    await ensureShiftNotificationTable();
    const safeLimit = Math.min(Math.max(Number(limit) || 12, 1), 50);
    const [rows] = await db.execute(
        `SELECT n.id, n.employee_id, n.kind, n.title, n.message, n.shift_names,
                DATE_FORMAT(n.start_date, '%Y-%m-%d') AS start_date,
                DATE_FORMAT(n.end_date, '%Y-%m-%d') AS end_date,
                n.total_days, n.href, n.read_at, n.admin_read_at,
                DATE_FORMAT(n.created_at, '%d/%m/%Y %H:%i') AS created_label
           FROM shift_notifications n
          WHERE n.employee_id = ?
            AND n.kind <> 'request_response'
          ORDER BY n.created_at DESC, n.id DESC
          LIMIT ${safeLimit}`,
        [employeeId]
    );
    return rows.map(mapNotification);
};

export const countUnreadForEmployee = async (employeeId) => {
    await ensureShiftNotificationTable();
    const [rows] = await db.execute(
        "SELECT COUNT(*) AS total FROM shift_notifications WHERE employee_id = ? AND read_at IS NULL AND kind <> 'request_response'",
        [employeeId]
    );
    return Number(rows[0]?.total || 0);
};

export const markAllReadForEmployee = async (employeeId) => {
    await ensureShiftNotificationTable();
    const [result] = await db.execute(
        `UPDATE shift_notifications
            SET read_at = CURRENT_TIMESTAMP
          WHERE employee_id = ? AND read_at IS NULL`,
        [employeeId]
    );
    return Number(result.affectedRows || 0);
};

export const findRecentForAdmin = async (limit = 10) => {
    await ensureShiftNotificationTable();
    const safeLimit = Math.min(Math.max(Number(limit) || 10, 1), 50);
    const [rows] = await db.execute(
        `SELECT n.id, n.employee_id, n.kind, n.title, n.message, n.shift_names,
                DATE_FORMAT(n.start_date, '%Y-%m-%d') AS start_date,
                DATE_FORMAT(n.end_date, '%Y-%m-%d') AS end_date,
                n.total_days, n.href, n.read_at, n.admin_read_at,
                DATE_FORMAT(n.created_at, '%d/%m/%Y %H:%i') AS created_label,
                e.employee_code, e.full_name AS employee_name, e.department
           FROM shift_notifications n
           INNER JOIN employees e ON e.id = n.employee_id
          WHERE n.kind IN ('new', 'updated', 'cancelled', 'request_response')
          ORDER BY n.created_at DESC, n.id DESC
          LIMIT ${safeLimit}`
    );
    return rows.map(mapNotification);
};

export const countUnreadForAdmin = async () => {
    await ensureShiftNotificationTable();
    const [rows] = await db.execute(
        `SELECT COUNT(*) AS total
           FROM shift_notifications
          WHERE admin_read_at IS NULL
            AND kind IN ('new', 'updated', 'cancelled', 'request_response')`
    );
    return Number(rows[0]?.total || 0);
};

export const markAllReadForAdmin = async () => {
    await ensureShiftNotificationTable();
    const [result] = await db.execute(
        `UPDATE shift_notifications
            SET admin_read_at = CURRENT_TIMESTAMP
          WHERE admin_read_at IS NULL
            AND kind IN ('new', 'updated', 'cancelled', 'request_response')`
    );
    return Number(result.affectedRows || 0);
};
