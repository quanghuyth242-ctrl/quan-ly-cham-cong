import { db } from "../config/db.js";
import { ensureAnnualLeaveQuotaTable } from "../services/annualLeaveQuotaService.js";

const main = async () => {
    await ensureAnnualLeaveQuotaTable();
    console.log("Bảng hạn mức phép năm đã sẵn sàng.");
    await db.end();
};

main().catch(async (error) => {
    console.error("Lỗi khởi tạo bảng hạn mức phép năm:", error.message);
    await db.end();
    process.exit(1);
});
