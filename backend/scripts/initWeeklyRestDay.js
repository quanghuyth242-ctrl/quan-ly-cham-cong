import { db } from "../config/db.js";
import { ensureWeeklyRestDayColumn } from "../models/EmployeeModel.js";

const main = async () => {
    await ensureWeeklyRestDayColumn();
    console.log("Cột ngày nghỉ hằng tuần của nhân viên đã sẵn sàng.");
    await db.end();
};

main().catch(async (error) => {
    console.error("Lỗi khởi tạo ngày nghỉ hằng tuần:", error.message);
    await db.end();
    process.exit(1);
});
