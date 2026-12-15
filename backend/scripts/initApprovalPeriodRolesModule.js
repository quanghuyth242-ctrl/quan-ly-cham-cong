import { db } from "../config/db.js";

const columnExists = async (table, column) => {
    const [rows] = await db.execute(
        `SELECT 1 FROM information_schema.COLUMNS
          WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ? LIMIT 1`,
        [table, column]
    );
    return rows.length > 0;
};

const tableExists = async (table) => {
    const [rows] = await db.execute(
        `SELECT 1 FROM information_schema.TABLES
          WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? LIMIT 1`,
        [table]
    );
    return rows.length > 0;
};

const indexExists = async (table, index) => {
    const [rows] = await db.execute(
        `SELECT 1 FROM information_schema.STATISTICS
          WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ? LIMIT 1`,
        [table, index]
    );
    return rows.length > 0;
};

const main = async () => {
    console.log("=== Khoi tao module vai tro/duyet don/ky cong ===");
    console.log("SAO LUU TRUOC KHI CHAY:");
    console.log("  mysqldump -u <user> -p --single-transaction --routines --triggers quanlynhansu > backup_quanlynhansu_YYYYMMDD_HHMM.sql");
    console.log("HOAN TAC (tham khao, chi dung khi can):");
    console.log("  - Khoi phuc tu file backup mysqldump.");
    console.log("  - Hoac DROP TABLE attendance_periods, attendance_edit_logs, attendance_request_logs, attendance_device_pending_records;");
    console.log("  - Va ALTER TABLE users MODIFY role enum('admin','employee') ... (neu chac chan khong con du lieu manager/hr).");

    // 1) users.role: them manager, hr
    const [roleRows] = await db.execute(
        `SELECT COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT
           FROM information_schema.COLUMNS
          WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'role' LIMIT 1`
    );
    if (roleRows[0]) {
        const columnType = String(roleRows[0].COLUMN_TYPE || "");
        if (!columnType.includes("'manager'") || !columnType.includes("'hr'")) {
            await db.execute(
                "ALTER TABLE users MODIFY COLUMN role ENUM('admin','manager','hr','employee') NULL DEFAULT 'employee'"
            );
            console.log("+ Da mo rong users.role them manager/hr.");
        } else {
            console.log("= users.role da co manager/hr.");
        }
    } else {
        console.log("! Khong tim thay cot users.role, bo qua.");
    }

    // 2) attendance_requests: bo sung cot duyet (khong xoa du lieu cu)
    const reqCols = [
        ["manager_review_status", "ALTER TABLE attendance_requests ADD COLUMN manager_review_status ENUM('pending','approved','rejected','skipped') NULL"],
        ["manager_reviewed_by", "ALTER TABLE attendance_requests ADD COLUMN manager_reviewed_by INT NULL"],
        ["manager_reviewed_at", "ALTER TABLE attendance_requests ADD COLUMN manager_reviewed_at DATETIME NULL"],
        ["manager_note", "ALTER TABLE attendance_requests ADD COLUMN manager_note VARCHAR(500) NULL"],
        ["hr_review_status", "ALTER TABLE attendance_requests ADD COLUMN hr_review_status ENUM('pending','approved','rejected','skipped') NULL"],
        ["hr_reviewed_by", "ALTER TABLE attendance_requests ADD COLUMN hr_reviewed_by INT NULL"],
        ["hr_reviewed_at", "ALTER TABLE attendance_requests ADD COLUMN hr_reviewed_at DATETIME NULL"],
        ["hr_note", "ALTER TABLE attendance_requests ADD COLUMN hr_note VARCHAR(500) NULL"],
        ["route_note", "ALTER TABLE attendance_requests ADD COLUMN route_note VARCHAR(500) NULL"]
    ];
    for (const [col, sql] of reqCols) {
        if (!(await columnExists("attendance_requests", col))) {
            await db.execute(sql);
            console.log(`+ Da them attendance_requests.${col}`);
        }
    }
    // Mo rong status enum neu can (giu gia tri cu)
    const [statusRows] = await db.execute(
        `SELECT COLUMN_TYPE FROM information_schema.COLUMNS
          WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME='attendance_requests' AND COLUMN_NAME='status' LIMIT 1`
    );
    if (statusRows[0]) {
        const t = String(statusRows[0].COLUMN_TYPE || "");
        if (!t.includes("'pending_manager'") || !t.includes("'pending_hr'")) {
            await db.execute(
                "ALTER TABLE attendance_requests MODIFY COLUMN status ENUM('pending','pending_manager','pending_hr','awaiting_employee','approved','rejected','cancelled') NOT NULL DEFAULT 'pending_manager'"
            );
            console.log("+ Da mo rong attendance_requests.status.");
        }
    }

    // 3) Bang ky cong
    if (!(await tableExists("attendance_periods"))) {
        await db.execute(`
            CREATE TABLE attendance_periods (
                id INT NOT NULL AUTO_INCREMENT,
                period_month CHAR(7) NOT NULL,
                status ENUM('open','closed') NOT NULL DEFAULT 'open',
                closed_by INT NULL,
                closed_at DATETIME NULL,
                reopened_by INT NULL,
                reopened_at DATETIME NULL,
                reopen_reason VARCHAR(500) NULL,
                note VARCHAR(500) NULL,
                created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (id),
                UNIQUE KEY uk_attendance_periods_month (period_month)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
        `);
        console.log("+ Da tao bang attendance_periods.");
    }

    // 4) Lich su chinh sua/chot ky cong
    if (!(await tableExists("attendance_edit_logs"))) {
        await db.execute(`
            CREATE TABLE attendance_edit_logs (
                id BIGINT NOT NULL AUTO_INCREMENT,
                entity_type VARCHAR(50) NOT NULL,
                entity_id VARCHAR(100) NULL,
                action VARCHAR(50) NOT NULL,
                actor_user_id INT NULL,
                actor_username VARCHAR(100) NULL,
                actor_role VARCHAR(30) NULL,
                period_month CHAR(7) NULL,
                before_data JSON NULL,
                after_data JSON NULL,
                reason VARCHAR(500) NULL,
                created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (id),
                KEY idx_attendance_edit_logs_entity (entity_type, entity_id),
                KEY idx_attendance_edit_logs_period (period_month)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
        `);
        console.log("+ Da tao bang attendance_edit_logs.");
    }

    // 5) Lich su don
    if (!(await tableExists("attendance_request_logs"))) {
        await db.execute(`
            CREATE TABLE attendance_request_logs (
                id BIGINT NOT NULL AUTO_INCREMENT,
                request_id INT NOT NULL,
                action VARCHAR(50) NOT NULL,
                actor_user_id INT NULL,
                actor_username VARCHAR(100) NULL,
                actor_role VARCHAR(30) NULL,
                note VARCHAR(500) NULL,
                created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (id),
                KEY idx_attendance_request_logs_request (request_id)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
        `);
        console.log("+ Da tao bang attendance_request_logs.");
    }

    // 6) Luu du lieu thô tu may cham cong khi ky da chot (khong mat du lieu)
    if (!(await tableExists("attendance_device_pending_records"))) {
        await db.execute(`
            CREATE TABLE attendance_device_pending_records (
                id BIGINT NOT NULL AUTO_INCREMENT,
                device_id INT NULL,
                source_type ENUM('records','events') NOT NULL,
                payload_json JSON NOT NULL,
                reason VARCHAR(255) NOT NULL,
                period_month CHAR(7) NULL,
                status ENUM('pending','applied','discarded') NOT NULL DEFAULT 'pending',
                received_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                processed_at DATETIME NULL,
                processed_note VARCHAR(500) NULL,
                PRIMARY KEY (id),
                KEY idx_device_pending_status (status, received_at),
                KEY idx_device_pending_period (period_month)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
        `);
        console.log("+ Da tao bang attendance_device_pending_records.");
    }

    console.log("Hoan tat. Khong xoa/sua du lieu nghiep vu hien co.");
    await db.end();
};

main().catch(async (error) => {
    console.error("Loi migration:", error.message);
    try { await db.end(); } catch {}
    process.exit(1);
});
