import { db } from "../config/db.js";

// Bổ sung trạng thái "làm bù" cho bảng trạng thái ngày công và tạo bảng
// lưu các ngày làm bù được chọn khi duyệt đơn nghỉ phép năm.
const main = async () => {
    await db.execute(`
        ALTER TABLE attendance_day_statuses
            MODIFY COLUMN status ENUM('leave', 'business_trip', 'overtime', 'makeup') NOT NULL
    `);

    await db.execute(`
        CREATE TABLE IF NOT EXISTS leave_makeup_days (
            id BIGINT NOT NULL AUTO_INCREMENT,
            request_id INT NOT NULL,
            employee_id INT NOT NULL,
            leave_date DATE NULL,
            makeup_date DATE NOT NULL,
            shift_id INT NULL,
            note VARCHAR(500) NULL,
            created_by VARCHAR(100) NULL,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (id),
            UNIQUE KEY uk_leave_makeup_request_date (request_id, makeup_date),
            KEY idx_leave_makeup_employee_date (employee_id, makeup_date),
            KEY idx_leave_makeup_request (request_id),
            CONSTRAINT fk_leave_makeup_request
                FOREIGN KEY (request_id) REFERENCES attendance_requests(id) ON DELETE CASCADE,
            CONSTRAINT fk_leave_makeup_employee
                FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE,
            CONSTRAINT fk_leave_makeup_shift
                FOREIGN KEY (shift_id) REFERENCES work_shifts(id) ON DELETE SET NULL
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
    `);

    console.log("Bảng ngày làm bù và trạng thái 'makeup' đã sẵn sàng.");
    await db.end();
};

main().catch(async (error) => {
    console.error("Lỗi khởi tạo bảng ngày làm bù:", error.message);
    await db.end();
    process.exit(1);
});
