import { db } from "../config/db.js";
import { ensureShiftNotificationTable } from "../models/ShiftNotificationModel.js";

const main = async () => {
    await ensureShiftNotificationTable();
    console.log("Bảng shift_notifications đã sẵn sàng.");
    await db.end();
};

main().catch((error) => {
    console.error("Không thể khởi tạo bảng thông báo lịch làm việc:", error);
    process.exitCode = 1;
});
