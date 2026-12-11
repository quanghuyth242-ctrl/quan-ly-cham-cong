import { db } from "../config/db.js";

// Hạn mức phép năm mặc định. Mỗi nhân viên có thể được admin đặt riêng
// theo từng năm; ngày chưa dùng không cộng dồn sang năm sau.
export const DEFAULT_ANNUAL_LEAVE_DAYS = 5;

const MIN_QUOTA_YEAR = 2000;
const MAX_QUOTA_YEAR = 2100;
const MAX_ENTITLED_DAYS = 365;

const roundDays = (value) => Math.round(Number(value || 0) * 10) / 10;

export const isValidQuotaYear = (value) => {
    const year = Number(value);
    return Number.isInteger(year) && year >= MIN_QUOTA_YEAR && year <= MAX_QUOTA_YEAR;
};

export const isValidEntitledDays = (value) => {
    const days = Number(value);
    return Number.isFinite(days) && days >= 0 && days <= MAX_ENTITLED_DAYS;
};

export const ensureAnnualLeaveQuotaTable = async () => {
    await db.execute(`
        CREATE TABLE IF NOT EXISTS employee_annual_leave_quotas (
            id INT NOT NULL AUTO_INCREMENT,
            employee_id INT NOT NULL,
            year SMALLINT NOT NULL,
            entitled_days DECIMAL(5,1) NOT NULL DEFAULT 5.0,
            note VARCHAR(255) NULL,
            updated_by VARCHAR(100) NULL,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            PRIMARY KEY (id),
            UNIQUE KEY uk_employee_annual_leave_quota (employee_id, year),
            KEY idx_employee_annual_leave_year (year),
            CONSTRAINT fk_annual_leave_quota_employee
                FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
    `);
};

export const getAnnualLeaveEntitlement = async (employeeId, year, executor = db) => {
    const [rows] = await executor.execute(
        `SELECT entitled_days
           FROM employee_annual_leave_quotas
          WHERE employee_id = ? AND year = ?
          LIMIT 1`,
        [employeeId, year]
    );
    return rows[0] ? Number(rows[0].entitled_days) : DEFAULT_ANNUAL_LEAVE_DAYS;
};

// Số ngày phép năm đã thực sự được ghi nhận vào chấm công.
// Chỉ tính đơn đã duyệt và còn hiệu lực; đơn bị nhân viên từ chối đã bị
// hoàn tác trạng thái ngày công nên không còn trong bảng day statuses.
export const getAnnualLeaveUsedDays = async (employeeId, year, executor = db) => {
    const [rows] = await executor.execute(
        `SELECT COUNT(DISTINCT s.work_date) AS used_days
           FROM attendance_day_statuses s
           INNER JOIN attendance_requests r ON r.id = s.request_id
          WHERE r.employee_id = ?
            AND r.request_type = 'leave'
            AND r.category = 'annual'
            AND r.status = 'approved'
            AND s.status = 'leave'
            AND s.work_date BETWEEN ? AND ?`,
        [employeeId, `${year}-01-01`, `${year}-12-31`]
    );
    return Number(rows[0]?.used_days || 0);
};

export const getAnnualLeaveQuota = async (employeeId, year, executor = db) => {
    const [rows] = await executor.execute(
        `SELECT entitled_days, note
           FROM employee_annual_leave_quotas
          WHERE employee_id = ? AND year = ?
          LIMIT 1`,
        [employeeId, year]
    );
    const isCustom = rows.length > 0;
    const entitledDays = isCustom ? Number(rows[0].entitled_days) : DEFAULT_ANNUAL_LEAVE_DAYS;
    const usedDays = await getAnnualLeaveUsedDays(employeeId, year, executor);
    return {
        employeeId,
        year,
        entitledDays,
        usedDays,
        remainingDays: Math.max(0, roundDays(entitledDays - usedDays)),
        isCustom,
        note: rows[0]?.note || null
    };
};

export const setAnnualLeaveQuota = async ({
    employeeId,
    year,
    entitledDays,
    note = null,
    updatedBy = null
}) => {
    if (!isValidQuotaYear(year)) return { success: false, reason: "invalid_year" };

    const rawDays = entitledDays === "" || entitledDays === null || entitledDays === undefined
        ? null
        : Number(entitledDays);
    if (rawDays === null) {
        await db.execute(
            "DELETE FROM employee_annual_leave_quotas WHERE employee_id = ? AND year = ?",
            [employeeId, year]
        );
        return { success: true, reset: true, entitledDays: DEFAULT_ANNUAL_LEAVE_DAYS };
    }
    if (!isValidEntitledDays(rawDays)) return { success: false, reason: "invalid_days" };

    const normalizedDays = roundDays(rawDays);
    await db.execute(
        `INSERT INTO employee_annual_leave_quotas
            (employee_id, year, entitled_days, note, updated_by)
         VALUES (?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
            entitled_days = VALUES(entitled_days),
            note = VALUES(note),
            updated_by = VALUES(updated_by)`,
        [
            employeeId,
            year,
            normalizedDays,
            note ? String(note).slice(0, 255) : null,
            updatedBy ? String(updatedBy).slice(0, 100) : null
        ]
    );
    return { success: true, entitledDays: normalizedDays };
};

const normalizeSearch = (value) => String(value || "").trim().slice(0, 100);

export const listAnnualLeaveReport = async ({ year, department = "", search = "", status = "" } = {}) => {
    const targetYear = isValidQuotaYear(year) ? Number(year) : new Date().getFullYear();
    const conditions = [];
    const params = [targetYear, `${targetYear}-01-01`, `${targetYear}-12-31`];

    const normalizedSearch = normalizeSearch(search);
    if (normalizedSearch) {
        const keyword = `%${normalizedSearch}%`;
        conditions.push("(e.employee_code LIKE ? OR e.full_name LIKE ? OR e.email LIKE ? OR e.phone LIKE ?)");
        params.push(keyword, keyword, keyword, keyword);
    }

    const normalizedDepartment = String(department || "").trim().slice(0, 100);
    if (normalizedDepartment) {
        conditions.push("e.department = ?");
        params.push(normalizedDepartment);
    }

    if (status === "active") conditions.push("e.is_active = 1");
    else if (status === "inactive") conditions.push("e.is_active = 0");

    const whereClause = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
    const [rows] = await db.execute(
        `SELECT e.id,
                e.employee_code,
                e.full_name,
                e.department,
                e.position,
                e.is_active,
                q.entitled_days,
                q.note AS quota_note,
                COALESCE(u.used_days, 0) AS used_days
           FROM employees e
           LEFT JOIN employee_annual_leave_quotas q
             ON q.employee_id = e.id AND q.year = ?
           LEFT JOIN (
                SELECT r.employee_id, COUNT(DISTINCT s.work_date) AS used_days
                  FROM attendance_day_statuses s
                 INNER JOIN attendance_requests r ON r.id = s.request_id
                 WHERE r.request_type = 'leave'
                   AND r.category = 'annual'
                   AND r.status = 'approved'
                   AND s.status = 'leave'
                   AND s.work_date BETWEEN ? AND ?
                 GROUP BY r.employee_id
           ) u ON u.employee_id = e.id
           ${whereClause}
          ORDER BY e.employee_code DESC, e.full_name ASC`,
        params
    );

    const items = rows.map((row) => {
        const isCustom = row.entitled_days !== null && row.entitled_days !== undefined;
        const entitledDays = isCustom ? Number(row.entitled_days) : DEFAULT_ANNUAL_LEAVE_DAYS;
        const usedDays = Number(row.used_days || 0);
        return {
            id: Number(row.id),
            employeeCode: row.employee_code,
            fullName: row.full_name,
            department: row.department || "",
            position: row.position || "",
            isActive: Number(row.is_active) === 1,
            entitledDays,
            usedDays,
            remainingDays: Math.max(0, roundDays(entitledDays - usedDays)),
            isCustom,
            note: row.quota_note || ""
        };
    });

    const summary = {
        totalEmployees: items.length,
        customCount: items.filter((item) => item.isCustom).length,
        exhaustedCount: items.filter((item) => item.remainingDays <= 0).length,
        totalEntitledDays: roundDays(items.reduce((sum, item) => sum + item.entitledDays, 0)),
        totalUsedDays: roundDays(items.reduce((sum, item) => sum + item.usedDays, 0)),
        totalRemainingDays: roundDays(items.reduce((sum, item) => sum + item.remainingDays, 0))
    };

    return { year: targetYear, items, summary };
};
