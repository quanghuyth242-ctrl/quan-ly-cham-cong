import { db } from "../config/db.js";

const main = async () => {
    await db.execute(`
        CREATE TABLE IF NOT EXISTS attendance_settings (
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
        `INSERT IGNORE INTO attendance_settings
            (id, late_grace_minutes, early_leave_grace_minutes)
         VALUES (1, 0, 0)`
    );

    console.log("Bảng attendance_settings đã sẵn sàng.");
    await db.end();
};

main().catch(async (error) => {
    console.error("Lỗi khởi tạo attendance_settings:", error.message);
    try { await db.end(); } catch {}
    process.exit(1);
});
