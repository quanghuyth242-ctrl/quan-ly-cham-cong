import { db } from "../config/db.js";

export const findByRequestIds = async (requestIds = []) => {
    const ids = [...new Set((requestIds || []).map(Number).filter((id) => Number.isSafeInteger(id) && id > 0))];
    if (ids.length === 0) return new Map();

    const placeholders = ids.map(() => "?").join(", ");
    const [rows] = await db.execute(`
        SELECT m.id, m.request_id, m.employee_id,
               DATE_FORMAT(m.leave_date, '%Y-%m-%d') AS leave_date,
               DATE_FORMAT(m.makeup_date, '%Y-%m-%d') AS makeup_date,
               m.shift_id, m.note,
               DATE_FORMAT(m.created_at, '%Y-%m-%d %H:%i') AS created_date,
               s.shift_code, s.shift_name,
               TIME_FORMAT(s.morning_start, '%H:%i') AS morning_start,
               TIME_FORMAT(s.morning_end, '%H:%i') AS morning_end,
               TIME_FORMAT(s.afternoon_start, '%H:%i') AS afternoon_start,
               TIME_FORMAT(s.afternoon_end, '%H:%i') AS afternoon_end
          FROM leave_makeup_days m
          LEFT JOIN work_shifts s ON s.id = m.shift_id
         WHERE m.request_id IN (${placeholders})
         ORDER BY m.makeup_date ASC, m.id ASC
    `, ids);

    const grouped = new Map();
    for (const row of rows) {
        const key = Number(row.request_id);
        if (!grouped.has(key)) grouped.set(key, []);
        grouped.get(key).push(row);
    }
    return grouped;
};

export const findByRequestId = async (requestId) => {
    const grouped = await findByRequestIds([requestId]);
    return grouped.get(Number(requestId)) || [];
};

export const findForEmployee = async (employeeId, limit = 30) => {
    const safeLimit = Math.min(Math.max(Number(limit) || 30, 1), 100);
    const [rows] = await db.execute(`
        SELECT m.id, m.request_id, m.employee_id,
               DATE_FORMAT(m.leave_date, '%Y-%m-%d') AS leave_date,
               DATE_FORMAT(m.makeup_date, '%Y-%m-%d') AS makeup_date,
               m.shift_id, m.note,
               DATE_FORMAT(m.created_at, '%Y-%m-%d %H:%i') AS created_date,
               s.shift_code, s.shift_name
          FROM leave_makeup_days m
          LEFT JOIN work_shifts s ON s.id = m.shift_id
         WHERE m.employee_id = ?
         ORDER BY m.makeup_date DESC, m.id DESC
         LIMIT ${safeLimit}
    `, [employeeId]);
    return rows;
};
