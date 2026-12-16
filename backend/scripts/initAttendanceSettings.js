import { db } from "../config/db.js";

const main = async () => {
    await db.execute(`
        CREATE TABLE IF NOT EXISTS attendance_settings (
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

    const additions = [
        ["absent_after_late_minutes", "SMALLINT UNSIGNED NOT NULL DEFAULT 0 AFTER early_leave_grace_minutes"],
        ["minimum_work_minutes", "SMALLINT UNSIGNED NOT NULL DEFAULT 0 AFTER absent_after_late_minutes"],
        ["round_to_minutes", "TINYINT UNSIGNED NOT NULL DEFAULT 0 AFTER minimum_work_minutes"],
        ["morning_late_grace_minutes", "SMALLINT UNSIGNED NULL DEFAULT NULL AFTER round_to_minutes"],
        ["afternoon_late_grace_minutes", "SMALLINT UNSIGNED NULL DEFAULT NULL AFTER morning_late_grace_minutes"]
    ];
    for (const [column, definition] of additions) {
        const [rows] = await db.execute(
            `SELECT COLUMN_NAME
               FROM information_schema.COLUMNS
              WHERE TABLE_SCHEMA = DATABASE()
                AND TABLE_NAME = 'attendance_settings'
                AND COLUMN_NAME = ?
              LIMIT 1`,
            [column]
        );
        if (!rows[0]) {
            await db.execute(`ALTER TABLE attendance_settings ADD COLUMN ${column} ${definition}`);
        }
    }

    await db.execute(
        `INSERT IGNORE INTO attendance_settings
            (id, late_grace_minutes, early_leave_grace_minutes,
             absent_after_late_minutes, minimum_work_minutes, round_to_minutes,
             morning_late_grace_minutes, afternoon_late_grace_minutes)
         VALUES (1, 0, 0, 0, 0, 0, NULL, NULL)`
    );

    console.log("Bảng attendance_settings đã sẵn sàng.");
    await db.end();
};

main().catch(async (error) => {
    console.error("Lỗi khởi tạo attendance_settings:", error.message);
    try { await db.end(); } catch {}
    process.exit(1);
});
