import { db } from "../config/db.js";

const SETTINGS_ID = 1;
const MAX_GRACE_MINUTES = 120;
const TABLE = "attendance_settings";

let tableReady = null;

const ensureTable = async () => {
    if (!tableReady) {
        tableReady = (async () => {
            await db.execute(`
                CREATE TABLE IF NOT EXISTS ${TABLE} (
                    id TINYINT UNSIGNED NOT NULL,
                    late_grace_minutes SMALLINT UNSIGNED NOT NULL DEFAULT 0,
                    early_leave_grace_minutes SMALLINT UNSIGNED NOT NULL DEFAULT 0,
                    updated_by INT NULL,
                    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
                        ON UPDATE CURRENT_TIMESTAMP,
                    PRIMARY KEY (id)
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
            `);
            await db.execute(
                `INSERT IGNORE INTO ${TABLE} (id, late_grace_minutes, early_leave_grace_minutes)
                 VALUES (?, 0, 0)`,
                [SETTINGS_ID]
            );
        })().catch((error) => {
            tableReady = null;
            throw error;
        });
    }
    await tableReady;
};

const normalizeGrace = (value, fieldLabel) => {
    const number = Number(value);
    if (!Number.isInteger(number) || number < 0 || number > MAX_GRACE_MINUTES) {
        const error = new Error(`${fieldLabel} phải là số nguyên từ 0 đến ${MAX_GRACE_MINUTES} phút.`);
        error.statusCode = 400;
        error.code = "INVALID_ATTENDANCE_SETTINGS";
        throw error;
    }
    return number;
};

const mapSettings = (row) => ({
    late_grace_minutes: row ? Number(row.late_grace_minutes) || 0 : 0,
    early_leave_grace_minutes: row ? Number(row.early_leave_grace_minutes) || 0 : 0
});

export const getAttendanceSettings = async () => {
    try {
        const [rows] = await db.execute(
            `SELECT late_grace_minutes, early_leave_grace_minutes
               FROM ${TABLE}
              WHERE id = ?
              LIMIT 1`,
            [SETTINGS_ID]
        );
        if (!rows[0]) return mapSettings(null);
        return mapSettings(rows[0]);
    } catch (error) {
        if (error?.code === "ER_NO_SUCH_TABLE") {
            return mapSettings(null);
        }
        throw error;
    }
};

export const saveAttendanceSettings = async ({
    lateGraceMinutes,
    earlyLeaveGraceMinutes,
    updatedBy
}) => {
    const late = normalizeGrace(lateGraceMinutes, "Phút cho phép đi muộn");
    const early = normalizeGrace(earlyLeaveGraceMinutes, "Phút cho phép về sớm");

    await ensureTable();
    await db.execute(
        `INSERT INTO ${TABLE}
            (id, late_grace_minutes, early_leave_grace_minutes, updated_by)
         VALUES (?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
            late_grace_minutes = VALUES(late_grace_minutes),
            early_leave_grace_minutes = VALUES(early_leave_grace_minutes),
            updated_by = VALUES(updated_by)`,
        [SETTINGS_ID, late, early, updatedBy || null]
    );

    const [rows] = await db.execute(
        `SELECT late_grace_minutes, early_leave_grace_minutes FROM ${TABLE} WHERE id = ? LIMIT 1`,
        [SETTINGS_ID]
    );
    return mapSettings(rows[0]);
};

export const MAX_ATTENDANCE_GRACE_MINUTES = MAX_GRACE_MINUTES;
