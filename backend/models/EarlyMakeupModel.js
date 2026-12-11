import { db } from "../config/db.js";

/**
 * Bù giờ về sớm: khi admin duyệt đơn giải trình về sớm N phút, hệ thống ghi
 * nhận thời gian bù để nhân viên ở lại cuối ngày hoặc đến sớm ngày làm kế tiếp.
 * Dữ liệu chấm công gốc (giờ vào/ra thực tế, trạng thái về sớm) được giữ nguyên.
 */
const CREATE_TABLE_SQL = `
    CREATE TABLE IF NOT EXISTS early_makeup_adjustments (
        id INT NOT NULL AUTO_INCREMENT,
        request_id INT NOT NULL,
        employee_id INT NOT NULL,
        work_date DATE NOT NULL,
        shift_id INT NULL,
        early_minutes INT NOT NULL,
        mode ENUM('end_of_day', 'next_day_start') NOT NULL DEFAULT 'next_day_start',
        original_end TIME NULL,
        adjusted_end TIME NULL,
        makeup_date DATE NULL,
        next_shift_id INT NULL,
        original_start TIME NULL,
        adjusted_start TIME NULL,
        note VARCHAR(255) NULL,
        created_by VARCHAR(100) NULL,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (id),
        UNIQUE KEY uniq_early_makeup_request (request_id),
        KEY idx_early_makeup_employee_date (employee_id, work_date),
        KEY idx_early_makeup_employee_makeup (employee_id, makeup_date),
        CONSTRAINT fk_early_makeup_request
            FOREIGN KEY (request_id) REFERENCES attendance_requests(id) ON DELETE CASCADE,
        CONSTRAINT fk_early_makeup_employee
            FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
`;

const TABLE_NAME = "early_makeup_adjustments";
const MAX_MAKEUP_MINUTES = 4 * 60;

let tableReady = null;

export const ensureEarlyMakeupTable = async () => {
    if (!tableReady) {
        tableReady = (async () => {
            // Kiểm tra data dictionary trước để tránh DDL chờ metadata lock.
            const [rows] = await db.execute(
                `SELECT 1
                   FROM information_schema.TABLES
                  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?
                  LIMIT 1`,
                [TABLE_NAME]
            );
            if (rows.length === 0) {
                await db.execute(CREATE_TABLE_SQL);
            }
        })().catch((error) => {
            tableReady = null;
            throw error;
        });
    }
    await tableReady;
};

const toMinutes = (time) => {
    if (!time) return null;
    const match = String(time).match(/^(\d{1,2}):(\d{2})/);
    return match ? Number(match[1]) * 60 + Number(match[2]) : null;
};

const toTimeLabel = (minutes) => {
    const safe = Math.max(0, Math.min(Number(minutes) || 0, 23 * 60 + 59));
    return `${String(Math.floor(safe / 60)).padStart(2, "0")}:${String(safe % 60).padStart(2, "0")}`;
};

export const addMinutesToTime = (time, minutes) => {
    const base = toMinutes(time);
    if (base === null) return null;
    return toTimeLabel(base + Math.max(0, Number(minutes) || 0));
};

export const subtractMinutesFromTime = (time, minutes) => {
    const base = toMinutes(time);
    if (base === null) return null;
    return toTimeLabel(base - Math.max(0, Number(minutes) || 0));
};

// Số phút về sớm hợp lệ trong ngày. Chênh lệch quá lớn thường do dữ liệu
// ca/giờ ra không khớp nên bỏ qua thay vì cộng bù sai.
export const computeEarlyLeaveMinutes = (scheduledEnd, actualDeparture) => {
    const end = toMinutes(scheduledEnd);
    const departure = toMinutes(actualDeparture);
    if (end === null || departure === null) return 0;

    let diff = end - departure;
    // Ca qua đêm: giờ ra sau nửa đêm được cộng thêm một ngày.
    if (diff < -12 * 60) diff += 24 * 60;

    if (diff <= 0 || diff > MAX_MAKEUP_MINUTES) return 0;
    return diff;
};

// Giới hạn số phút bù theo cuối ngày hoặc theo đầu ngày kế tiếp.
export const capEndOfDayMinutes = (originalEnd, minutes) => {
    const end = toMinutes(originalEnd);
    if (end === null) return 0;
    return Math.max(0, Math.min(Number(minutes) || 0, 23 * 60 + 59 - end, MAX_MAKEUP_MINUTES));
};

export const capStartOfDayMinutes = (originalStart, minutes) => {
    const start = toMinutes(originalStart);
    if (start === null) return 0;
    return Math.max(0, Math.min(Number(minutes) || 0, start, MAX_MAKEUP_MINUTES));
};

export const create = async (connection, data) => {
    await ensureEarlyMakeupTable();
    const executor = connection || db;
    await executor.execute(`
        INSERT INTO early_makeup_adjustments
            (request_id, employee_id, work_date, shift_id, early_minutes, mode,
             original_end, adjusted_end, makeup_date, next_shift_id,
             original_start, adjusted_start, note, created_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
            early_minutes = VALUES(early_minutes),
            mode = VALUES(mode),
            shift_id = VALUES(shift_id),
            original_end = VALUES(original_end),
            adjusted_end = VALUES(adjusted_end),
            makeup_date = VALUES(makeup_date),
            next_shift_id = VALUES(next_shift_id),
            original_start = VALUES(original_start),
            adjusted_start = VALUES(adjusted_start),
            note = VALUES(note),
            created_by = VALUES(created_by)
    `, [
        data.requestId,
        data.employeeId,
        data.workDate,
        data.shiftId || null,
        data.earlyMinutes,
        data.mode === "end_of_day" ? "end_of_day" : "next_day_start",
        data.originalEnd || null,
        data.adjustedEnd || null,
        data.makeupDate || null,
        data.nextShiftId || null,
        data.originalStart || null,
        data.adjustedStart || null,
        data.note || null,
        data.createdBy || null
    ]);
};

const DAY_ADJUSTMENT_SQL = `
    SELECT COALESCE(SUM(CASE WHEN work_date = ? AND mode = 'end_of_day' THEN early_minutes END), 0) AS end_minutes,
           COALESCE(SUM(CASE WHEN work_date = ? AND mode = 'next_day_start' THEN early_minutes END), 0) AS credit_minutes,
           MIN(CASE WHEN work_date = ? AND mode = 'next_day_start'
                    THEN DATE_FORMAT(makeup_date, '%Y-%m-%d') END) AS makeup_date,
           MIN(CASE WHEN makeup_date = ? AND mode = 'next_day_start'
                    THEN TIME_FORMAT(adjusted_start, '%H:%i') END) AS adjusted_start,
           MIN(CASE WHEN makeup_date = ? AND mode = 'next_day_start'
                    THEN DATE_FORMAT(work_date, '%Y-%m-%d') END) AS source_date,
           MIN(CASE WHEN work_date = ? AND mode = 'end_of_day'
                    THEN TIME_FORMAT(adjusted_end, '%H:%i') END) AS adjusted_end
      FROM early_makeup_adjustments
     WHERE employee_id = ?
       AND ((work_date = ?) OR (makeup_date = ? AND mode = 'next_day_start'))
`;

const mapDayAdjustment = (row) => ({
    endMinutes: Number(row?.end_minutes || 0),
    creditMinutes: Number(row?.credit_minutes || 0),
    makeupDate: row?.makeup_date || null,
    adjustedStart: row?.adjusted_start || null,
    sourceDate: row?.source_date || null,
    adjustedEnd: row?.adjusted_end || null
});

export const getDayAdjustment = async (employeeId, workDate) => {
    await ensureEarlyMakeupTable();
    const [rows] = await db.execute(DAY_ADJUSTMENT_SQL, [
        workDate, workDate, workDate, workDate, workDate, workDate,
        employeeId, workDate, workDate
    ]);
    return mapDayAdjustment(rows[0]);
};

export const getLookupForDate = async (employeeIds, workDate) => {
    const ids = [...new Set((employeeIds || []).map(Number).filter((id) => Number.isSafeInteger(id) && id > 0))];
    const result = new Map();
    if (ids.length === 0) return result;

    await ensureEarlyMakeupTable();
    const placeholders = ids.map(() => "?").join(", ");
    const [rows] = await db.execute(`
        SELECT employee_id,
               COALESCE(SUM(CASE WHEN work_date = ? AND mode = 'end_of_day' THEN early_minutes END), 0) AS end_minutes,
               COALESCE(SUM(CASE WHEN work_date = ? AND mode = 'next_day_start' THEN early_minutes END), 0) AS credit_minutes,
               MIN(CASE WHEN work_date = ? AND mode = 'next_day_start'
                        THEN DATE_FORMAT(makeup_date, '%Y-%m-%d') END) AS makeup_date,
               MIN(CASE WHEN makeup_date = ? AND mode = 'next_day_start'
                        THEN TIME_FORMAT(adjusted_start, '%H:%i') END) AS adjusted_start,
               MIN(CASE WHEN makeup_date = ? AND mode = 'next_day_start'
                        THEN DATE_FORMAT(work_date, '%Y-%m-%d') END) AS source_date,
               MIN(CASE WHEN work_date = ? AND mode = 'end_of_day'
                        THEN TIME_FORMAT(adjusted_end, '%H:%i') END) AS adjusted_end
          FROM early_makeup_adjustments
         WHERE employee_id IN (${placeholders})
           AND ((work_date = ?) OR (makeup_date = ? AND mode = 'next_day_start'))
         GROUP BY employee_id
    `, [
        workDate, workDate, workDate, workDate, workDate, workDate,
        ...ids, workDate, workDate
    ]);

    rows.forEach((row) => {
        result.set(Number(row.employee_id), mapDayAdjustment(row));
    });
    return result;
};

// Trả toàn bộ điều chỉnh giao với khoảng ngày (cả ngày phát sinh lẫn ngày bù).
export const findByDateRange = async (startDate, endDate) => {
    await ensureEarlyMakeupTable();
    const [rows] = await db.execute(`
        SELECT a.id, a.request_id, a.employee_id,
               DATE_FORMAT(a.work_date, '%Y-%m-%d') AS work_date,
               DATE_FORMAT(a.makeup_date, '%Y-%m-%d') AS makeup_date,
               a.shift_id, a.early_minutes, a.mode,
               TIME_FORMAT(a.original_end, '%H:%i') AS original_end,
               TIME_FORMAT(a.adjusted_end, '%H:%i') AS adjusted_end,
               a.next_shift_id,
               TIME_FORMAT(a.original_start, '%H:%i') AS original_start,
               TIME_FORMAT(a.adjusted_start, '%H:%i') AS adjusted_start,
               a.note, a.created_by,
               DATE_FORMAT(a.created_at, '%Y-%m-%d %H:%i') AS created_at,
               s.shift_code, s.shift_name,
               ns.shift_code AS next_shift_code, ns.shift_name AS next_shift_name
          FROM early_makeup_adjustments a
          LEFT JOIN work_shifts s ON s.id = a.shift_id
          LEFT JOIN work_shifts ns ON ns.id = a.next_shift_id
         WHERE a.work_date BETWEEN ? AND ?
            OR (a.makeup_date BETWEEN ? AND ?)
         ORDER BY a.work_date ASC, a.id ASC
    `, [startDate, endDate, startDate, endDate]);
    return rows.map((row) => ({
        ...row,
        employee_id: Number(row.employee_id),
        early_minutes: Number(row.early_minutes)
    }));
};

export const findByRequestId = async (requestId) => {
    await ensureEarlyMakeupTable();
    const [rows] = await db.execute(`
        SELECT a.id, a.request_id, a.employee_id,
               DATE_FORMAT(a.work_date, '%Y-%m-%d') AS work_date,
               DATE_FORMAT(a.makeup_date, '%Y-%m-%d') AS makeup_date,
               a.shift_id, a.early_minutes, a.mode,
               TIME_FORMAT(a.original_end, '%H:%i') AS original_end,
               TIME_FORMAT(a.adjusted_end, '%H:%i') AS adjusted_end,
               a.next_shift_id,
               TIME_FORMAT(a.original_start, '%H:%i') AS original_start,
               TIME_FORMAT(a.adjusted_start, '%H:%i') AS adjusted_start,
               a.note, a.created_by,
               DATE_FORMAT(a.created_at, '%Y-%m-%d %H:%i') AS created_at,
               s.shift_code, s.shift_name,
               ns.shift_code AS next_shift_code, ns.shift_name AS next_shift_name
          FROM early_makeup_adjustments a
          LEFT JOIN work_shifts s ON s.id = a.shift_id
          LEFT JOIN work_shifts ns ON ns.id = a.next_shift_id
         WHERE a.request_id = ?
         LIMIT 1
    `, [requestId]);
    return rows[0] || null;
};

export const getDayAdjustmentDetails = async (employeeId, workDate) => {
    await ensureEarlyMakeupTable();
    const [rows] = await db.execute(`
        SELECT id, request_id, employee_id,
               DATE_FORMAT(work_date, '%Y-%m-%d') AS work_date,
               DATE_FORMAT(makeup_date, '%Y-%m-%d') AS makeup_date,
               early_minutes, mode,
               TIME_FORMAT(original_end, '%H:%i') AS original_end,
               TIME_FORMAT(adjusted_end, '%H:%i') AS adjusted_end,
               TIME_FORMAT(original_start, '%H:%i') AS original_start,
               TIME_FORMAT(adjusted_start, '%H:%i') AS adjusted_start
          FROM early_makeup_adjustments
         WHERE employee_id = ? AND (work_date = ? OR makeup_date = ?)
         ORDER BY work_date ASC
    `, [employeeId, workDate, workDate]);
    return rows;
};

export const MAX_EARLY_MAKEUP_MINUTES = MAX_MAKEUP_MINUTES;
