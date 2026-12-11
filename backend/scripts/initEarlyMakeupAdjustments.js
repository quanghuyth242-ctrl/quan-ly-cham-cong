import { db } from "../config/db.js";
import { ensureEarlyMakeupTable } from "../models/EarlyMakeupModel.js";

// Tạo bảng lưu điều chỉnh bù giờ về sớm. Mỗi đơn giải trình về sớm được duyệt
// sẽ kéo dài giờ kết thúc ca hoặc đẩy giờ bắt đầu ngày làm kế tiếp sớm hơn.
const main = async () => {
    await ensureEarlyMakeupTable();
    console.log("Bảng điều chỉnh bù giờ về sớm đã sẵn sàng.");
    await db.end();
};

main().catch(async (error) => {
    console.error("Lỗi khởi tạo bảng bù giờ về sớm:", error.message);
    await db.end();
    process.exit(1);
});
