import { db } from "../config/db.js";

const SETTINGS_ID = 1;
const MAX_GRACE_MINUTES = 120;
const MAX_RULE_MINUTES = 480;
const ROUNDING_OPTIONS = new Set([0, 5, 10, 15, 30]);
const TABLE = "attendance_settings";

let tableReady = null;

const ADDITIONAL_COLUMNS = [
    ["absent_after_late_minutes", "SMALLINT UNSIGNED NOT NULL DEFAULT 0 AFTER early_leave_grace_minutes"],
    ["minimum_work_minutes", "SMALLINT UNSIGNED NOT NULL DEFAULT 0 AFTER absent_after_late_minutes"],
    ["round_to_minutes", "TINYINT UNSIGNED NOT NULL DEFAULT 0 AFTER minimum_work_minutes"],
    ["morning_late_grace_minutes", "SMALLINT UNSIGNED NULL DEFAULT NULL AFTER round_to_minutes"],
    ["afternoon_late_grace_minutes", "SMALLINT UNSIGNED NULL DEFAULT NULL AFTER morning_late_grace_minutes"]
];

const ensureTable = async () => {
    if (!tableReady) {
        tableReady = (async () => {
            await db.execute(`
                CREATE TABLE IF NOT EXISTS ${TABLE} (
                    id TINYINT UNSIGNED NOT NULL,
                    late_grace_minutes SMALLINT UNSIGNED NOT NULL DEFAULT 0,
                    early_leave_grace_minutes SMALLINT UNSIGNED NOT NULL DEFAULT 0,
                    absent_after_late_minutes SMALLINT UNSIGNED NOT NULL DEFAULT 0,
                    minimum_work_minutes SMALLINT UNSIGNED NOT NULL DEFAULT 0,
                    round_to_minutes TINYINT UNSIGNED NOT NULL DEFAULT 0,
                    morning_late_grace_minutes SMALLINT UNSIGNED NULL DEFAULT NULL,
                    afternoon_late_grace_minutes SMALLINT UNSIGNED NULL DEFAULT NULL,
                    updated_by INT NULL,
                    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
                        ON UPDATE CURRENT_TIMESTAMP,
                    PRIMARY KEY (id)
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
            `);

            for (const [column, definition] of ADDITIONAL_COLUMNS) {
                const [rows] = await db.execute(
                    `SELECT COLUMN_NAME
                       FROM information_schema.COLUMNS
                      WHERE TABLE_SCHEMA = DATABASE()
                        AND TABLE_NAME = ?
                        AND COLUMN_NAME = ?
                      LIMIT 1`,
                    [TABLE, column]
                );
                if (!rows[0]) {
                    await db.execute(`ALTER TABLE ${TABLE} ADD COLUMN ${column} ${definition}`);
                }
            }

            await db.execute(
                `INSERT IGNORE INTO ${TABLE}
                    (id, late_grace_minutes, early_leave_grace_minutes,
                     absent_after_late_minutes, minimum_work_minutes, round_to_minutes,
                     morning_late_grace_minutes, afternoon_late_grace_minutes)
                 VALUES (?, 0, 0, 0, 0, 0, NULL, NULL)`,
                [SETTINGS_ID]
            );
        })().catch((error) => {
            tableReady = null;
            throw error;
        });
    }
    await tableReady;
};

const normalizeMinutes = (value, fieldLabel, max = MAX_RULE_MINUTES) => {
    const number = Number(value);
    if (!Number.isInteger(number) || number < 0 || number > max) {
        const error = new Error(`${fieldLabel} phải là số nguyên từ 0 đến ${max} phút.`);
        error.statusCode = 400;
        error.code = "INVALID_ATTENDANCE_SETTINGS";
        throw error;
    }
    return number;
};

const normalizeGrace = (value, fieldLabel) => normalizeMinutes(value, fieldLabel, MAX_GRACE_MINUTES);

// null / chuỗi rỗng = dùng chung giá trị "Cho phép đi muộn" ở quy định chung.
const normalizeOptionalGrace = (value, fieldLabel) => {
    if (value === null || value === undefined || String(value).trim() === "") return null;
    return normalizeGrace(value, fieldLabel);
};

const normalizeRounding = (value) => {
    const number = Number(value);
    if (!ROUNDING_OPTIONS.has(number)) {
        const error = new Error("Đơn vị làm tròn phút không hợp lệ.");
        error.statusCode = 400;
        error.code = "INVALID_ATTENDANCE_SETTINGS";
        throw error;
    }
    return number;
};

const mapSettings = (row) => ({
    late_grace_minutes: row ? Number(row.late_grace_minutes) || 0 : 0,
    early_leave_grace_minutes: row ? Number(row.early_leave_grace_minutes) || 0 : 0,
    absent_after_late_minutes: row ? Number(row.absent_after_late_minutes) || 0 : 0,
    minimum_work_minutes: row ? Number(row.minimum_work_minutes) || 0 : 0,
    round_to_minutes: row && ROUNDING_OPTIONS.has(Number(row.round_to_minutes))
        ? Number(row.round_to_minutes)
        : 0,
    morning_late_grace_minutes: row && row.morning_late_grace_minutes !== null && row.morning_late_grace_minutes !== undefined
        ? Number(row.morning_late_grace_minutes) || 0
        : null,
    afternoon_late_grace_minutes: row && row.afternoon_late_grace_minutes !== null && row.afternoon_late_grace_minutes !== undefined
        ? Number(row.afternoon_late_grace_minutes) || 0
        : null
});

const SETTINGS_COLUMNS = `late_grace_minutes,
    early_leave_grace_minutes,
    absent_after_late_minutes,
    minimum_work_minutes,
    round_to_minutes,
    morning_late_grace_minutes,
    afternoon_late_grace_minutes`;

export const getAttendanceSettings = async () => {
    try {
        await ensureTable();
        const [rows] = await db.execute(
            `SELECT ${SETTINGS_COLUMNS}
               FROM ${TABLE}
              WHERE id = ?
              LIMIT 1`,
            [SETTINGS_ID]
        );
        if (!rows[0]) return mapSettings(null);
        return mapSettings(rows[0]);
    } catch (error) {
        if (error?.code === "ER_NO_SUCH_TABLE" || error?.code === "ER_BAD_FIELD_ERROR") {
            return mapSettings(null);
        }
        throw error;
    }
};

export const saveAttendanceSettings = async ({
    lateGraceMinutes,
    earlyLeaveGraceMinutes,
    absentAfterLateMinutes,
    minimumWorkMinutes,
    roundToMinutes,
    morningLateGraceMinutes,
    afternoonLateGraceMinutes,
    updatedBy
}) => {
    const late = normalizeGrace(lateGraceMinutes, "Phút cho phép đi muộn");
    const early = normalizeGrace(earlyLeaveGraceMinutes, "Phút cho phép về sớm");
    const absentAfterLate = normalizeMinutes(absentAfterLateMinutes, "Ngưỡng vào muộn tính vắng mặt");
    const minimumWork = normalizeMinutes(minimumWorkMinutes, "Số phút làm tối thiểu");
    const rounding = normalizeRounding(roundToMinutes);
    const morningGrace = normalizeOptionalGrace(morningLateGraceMinutes, "Phút cho phép đi muộn buổi sáng");
    const afternoonGrace = normalizeOptionalGrace(afternoonLateGraceMinutes, "Phút cho phép đi muộn buổi chiều");

    await ensureTable();
    await db.execute(
        `INSERT INTO ${TABLE}
            (id, late_grace_minutes, early_leave_grace_minutes,
             absent_after_late_minutes, minimum_work_minutes, round_to_minutes,
             morning_late_grace_minutes, afternoon_late_grace_minutes, updated_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
            late_grace_minutes = VALUES(late_grace_minutes),
            early_leave_grace_minutes = VALUES(early_leave_grace_minutes),
            absent_after_late_minutes = VALUES(absent_after_late_minutes),
            minimum_work_minutes = VALUES(minimum_work_minutes),
            round_to_minutes = VALUES(round_to_minutes),
            morning_late_grace_minutes = VALUES(morning_late_grace_minutes),
            afternoon_late_grace_minutes = VALUES(afternoon_late_grace_minutes),
            updated_by = VALUES(updated_by)`,
        [SETTINGS_ID, late, early, absentAfterLate, minimumWork, rounding,
            morningGrace, afternoonGrace, updatedBy || null]
    );

    const [rows] = await db.execute(
        `SELECT ${SETTINGS_COLUMNS} FROM ${TABLE} WHERE id = ? LIMIT 1`,
        [SETTINGS_ID]
    );
    return mapSettings(rows[0]);
};

export const MAX_ATTENDANCE_GRACE_MINUTES = MAX_GRACE_MINUTES;
export const MAX_ATTENDANCE_RULE_MINUTES = MAX_RULE_MINUTES;
export const ATTENDANCE_ROUNDING_OPTIONS = [...ROUNDING_OPTIONS].sort((a, b) => a - b);
