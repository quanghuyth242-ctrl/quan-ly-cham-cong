import "dotenv/config";
import { randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { db } from "../config/db.js";

if (process.env.NODE_ENV === "production") {
    console.error("Từ chối chạy seed tài khoản thử nghiệm trong production.");
    process.exit(1);
}

const PREFIX = "tmp_demo_";

try {
    if (process.argv.includes("--cleanup")) {
        const [result] = await db.execute(
            "DELETE FROM users WHERE LEFT(username, ?) = ?",
            [PREFIX.length, PREFIX]
        );
        console.log(`Đã dọn ${result.affectedRows} tài khoản thử nghiệm (prefix ${PREFIX}).`);
    } else {
        const samples = [
            { name: "Nguyễn Minh An", email: "minh.an.demo@example.invalid", phone: "0900000101", code: "DEMO001" },
            { name: "Trần Thu Hà", email: "thu.ha.demo@example.invalid", phone: "0900000102", code: "DEMO002" },
            { name: "Lê Quốc Bảo", email: "quoc.bao.demo@example.invalid", phone: "0900000103", code: "DEMO003" }
        ];

        for (let index = 0; index < samples.length; index += 1) {
            const sample = samples[index];
            const username = `${PREFIX}${index + 1}_${randomBytes(3).toString("hex")}`;
            const oneTimePassword = randomBytes(18).toString("base64url");
            const passwordHash = await bcrypt.hash(oneTimePassword, 12);

            await db.execute(
                `INSERT INTO users (employee_id, username, password, role, status, full_name, email, phone, requested_employee_code)
                 VALUES (NULL, ?, ?, 'employee', 'pending', ?, ?, ?, ?)`,
                [username, passwordHash, sample.name, sample.email, sample.phone, sample.code]
            );

            console.log(`Demo pending account: ${username} | one-time password: ${oneTimePassword}`);
        }

        console.log("Đã tạo 3 tài khoản pending thử nghiệm. Cleanup chỉ xóa username có prefix tmp_demo_.");
    }
} catch (error) {
    console.error("Không thể chạy seed tài khoản thử nghiệm:", error.message);
    process.exitCode = 1;
} finally {
    await db.end();
}
