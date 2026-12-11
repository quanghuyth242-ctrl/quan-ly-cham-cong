import { db } from "../config/db.js";

/**
 * Bù giờ đi muộn: khi admin duyệt đơn giải trình đi muộn N phút, hệ thống
 * cộng thêm N phút vào giờ kết thúc ca của ngày phát sinh để nhân viên ở lại bù.
 * Bảng riêng giúp giữ nguyên dữ liệu chấm công gốc (vẫn ghi nhận đi muộn)
 * nhưng vẫn tính đủ công khi nhân viên ở lại đủ thời gian bù.
 */
const CREATE_TABLE_SQL = `
    CREATE TABLE IF NOT EXISTS late_makeup_adjustments (
        id INT NOT NULL AUTO_INCREMENT,
        request_id INT NOT NULL,
        employee_id INT NOT NULL,
        work_date DATE NOT NULL,
        shift_id INT NULL,
        late_minutes INT NOT NULL,
        original_end TIME NOT NULL,
        adjusted_end TIME NOT NULL,
        note VARCHAR(255) NULL,
        created_by VARCHAR(100) NULL,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (id),
        UNIQUE KEY uniq_late_makeup_request (request_id),
        KEY idx_late_makeup_employee_date (employee_id, work_date),
        KEY idx_late_makeup_work_date (work_date),
        CONSTRAINT fk_late_makeup_request
            FOREIGN KEY (request_id) REFERENCES attendance_requests(id) ON DELETE CASCADE,
        CONSTRAINT fk_late_makeup_employee
            FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
`;

const TABLE_NAME = "late_makeup_adjustments";

let tableReady = null;

export const ensureLateMakeupTable = async () => {
    if (!tableReady) {
        tableReady = (async () => {
            // Kiểm tra trước bằng data dictionary để tránh câu lệnh DDL mỗi lần khởi
            // động, vì CREATE TABLE có thể chờ metadata lock khi có giao dịch khác.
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

// Chỉ coi là đi muộn trong ngày khi chênh lệch hợp lý; chênh lệch quá lớn
// thường là dữ liệu ca/giờ vào không khớp nên bỏ qua thay vì cộng bù sai.
const MAX_MAKEUP_MINUTES = 4 * 60;

export const computeLateMinutes = (scheduledStart, actualArrival) => {
    const start = toMinutes(scheduledStart);
    const arrival = toMinutes(actualArrival);
    if (start === null || arrival === null) return 0;

    let diff = arrival - start;
    // Ca qua đêm: check-in sau nửa đêm được cộng thêm một ngày.
    if (diff < -12 * 60) diff += 24 * 60;

    if (diff <= 0 || diff > MAX_MAKEUP_MINUTES) return 0;
    return diff;
};

// Giờ kết thúc tối đa không vượt quá cuối ngày để giữ cách tính công hiện tại.
export const capMakeupMinutes = (originalEnd, minutes) => {
    const end = toMinutes(originalEnd);
    if (end === null) return 0;
    return Math.max(0, Math.min(Number(minutes) || 0, 23 * 60 + 59 - end, MAX_MAKEUP_MINUTES));
};

export const create = async (connection, data) => {
    await ensureLateMakeupTable();
    const executor = connection || db;
    await executor.execute(`
        INSERT INTO late_makeup_adjustments
            (request_id, employee_id, work_date, shift_id, late_minutes,
             original_end, adjusted_end, note, created_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
            late_minutes = VALUES(late_minutes),
            shift_id = VALUES(shift_id),
            original_end = VALUES(original_end),
            adjusted_end = VALUES(adjusted_end),
            note = VALUES(note),
            created_by = VALUES(created_by)
    `, [
        data.requestId,
        data.employeeId,
        data.workDate,
        data.shiftId || null,
        data.lateMinutes,
        data.originalEnd,
        data.adjustedEnd,
        data.note || null,
        data.createdBy || null
    ]);
};

export const getTotalMinutes = async (employeeId, workDate) => {
    await ensureLateMakeupTable();
    const [rows] = await db.execute(
        `SELECT COALESCE(SUM(late_minutes), 0) AS total
           FROM late_makeup_adjustments
          WHERE employee_id = ? AND work_date = ?`,
        [employeeId, workDate]
    );
    return Number(rows[0]?.total || 0);
};

export const getTotalsForDate = async (employeeIds, workDate) => {
    const ids = [...new Set((employeeIds || []).map(Number).filter((id) => Number.isSafeInteger(id) && id > 0))];
    if (ids.length === 0) return new Map();

    await ensureLateMakeupTable();
    const placeholders = ids.map(() => "?").join(", ");
    const [rows] = await db.execute(
        `SELECT employee_id, COALESCE(SUM(late_minutes), 0) AS total
           FROM late_makeup_adjustments
          WHERE work_date = ?
            AND employee_id IN (${placeholders})
          GROUP BY employee_id`,
        [workDate, ...ids]
    );
    return new Map(rows.map((row) => [Number(row.employee_id), Number(row.total || 0)]));
};

export const findByDateRange = async (startDate, endDate) => {
    await ensureLateMakeupTable();
    const [rows] = await db.execute(
        `SELECT employee_id,
                DATE_FORMAT(work_date, '%Y-%m-%d') AS work_date,
                COALESCE(SUM(late_minutes), 0) AS late_minutes,
                TIME_FORMAT(MAX(adjusted_end), '%H:%i') AS adjusted_end,
                TIME_FORMAT(MIN(original_end), '%H:%i') AS original_end
           FROM late_makeup_adjustments
          WHERE work_date BETWEEN ? AND ?
          GROUP BY employee_id, work_date`,
        [startDate, endDate]
    );
    return rows.map((row) => ({
        ...row,
        employee_id: Number(row.employee_id),
        late_minutes: Number(row.late_minutes)
    }));
};

export const findByRequestId = async (requestId) => {
    await ensureLateMakeupTable();
    const [rows] = await db.execute(
        `SELECT a.id, a.request_id, a.employee_id,
                DATE_FORMAT(a.work_date, '%Y-%m-%d') AS work_date,
                a.shift_id, a.late_minutes,
                TIME_FORMAT(a.original_end, '%H:%i') AS original_end,
                TIME_FORMAT(a.adjusted_end, '%H:%i') AS adjusted_end,
                a.note, a.created_by,
                DATE_FORMAT(a.created_at, '%Y-%m-%d %H:%i') AS created_at,
                s.shift_code, s.shift_name
           FROM late_makeup_adjustments a
           LEFT JOIN work_shifts s ON s.id = a.shift_id
          WHERE a.request_id = ?
          LIMIT 1`,
        [requestId]
    );
    return rows[0] || null;
};
