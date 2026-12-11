import { db } from "../config/db.js";
import { ensureLateMakeupTable } from "../models/LateMakeupModel.js";

// Tạo bảng lưu điều chỉnh bù giờ đi muộn. Mỗi đơn giải trình đi muộn được
// duyệt sẽ kéo dài giờ kết thúc ca của ngày phát sinh thêm N phút.
const main = async () => {
    await ensureLateMakeupTable();
    console.log("Bảng điều chỉnh bù giờ đi muộn đã sẵn sàng.");
    await db.end();
};

main().catch(async (error) => {
    console.error("Lỗi khởi tạo bảng bù giờ đi muộn:", error.message);
    await db.end();
    process.exit(1);
});
