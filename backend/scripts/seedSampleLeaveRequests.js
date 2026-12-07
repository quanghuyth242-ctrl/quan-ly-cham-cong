import { db } from "../config/db.js";
import { getWeeklyRestWeekday } from "../utils/weeklyRestDay.js";

// Tạo dữ liệu mẫu cho mục "Đơn nghỉ & Giải trình".
// Ngày tháng được tính tương đối so với ngày chạy script để dữ liệu luôn mới.
// Script chỉ nạp khi bảng đang trống, tránh nhân đôi dữ liệu khi chạy lại.

const formatDate = (date) => [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0")
].join("-");

const addDays = (date, days) => {
    const result = new Date(date);
    result.setDate(result.getDate() + days);
    return result;
};

const PREFIX_BY_TYPE = {
    leave: "NP",
    resignation: "TV",
    business_trip: "CT",
    overtime: "TC",
    explanation: "GT"
};

const buildSpecs = (today) => {
    const dateAt = (offset) => formatDate(addDays(today, offset));

    return [
        // ---------- Đơn nghỉ phép ----------
        {
            code: "NV001", type: "leave", category: "annual",
            from: -20, to: -18, status: "approved", created: -26, reviewed: -24,
            reason: "Nghỉ phép năm để giải quyết việc gia đình tại quê.",
            reviewedNote: "Đã duyệt nghỉ phép năm.", sync: true
        },
        {
            code: "NV002", type: "leave", category: "sick",
            from: -10, to: -9, status: "approved", created: -13, reviewed: -12,
            reason: "Bị sốt cao, cần nghỉ ngơi và điều trị theo chỉ định của bác sĩ.",
            reviewedNote: "Đã duyệt nghỉ ốm theo giấy xác nhận của bác sĩ.", sync: true
        },
        {
            code: "NV003", type: "leave", category: "unpaid",
            from: 5, to: 6, status: "pending", created: -1,
            reason: "Cần về quê giải quyết việc riêng, xin nghỉ không lương 2 ngày."
        },
        {
            code: "NV004", type: "leave", category: "personal",
            from: -3, to: -3, status: "rejected", created: -6, reviewed: -5,
            reason: "Xin nghỉ việc riêng một ngày để xử lý giấy tờ cá nhân.",
            reviewedNote: "Trùng lịch họp quan trọng, đề nghị sắp xếp thời gian khác."
        },
        {
            code: "NV005", type: "leave", category: "annual",
            from: 12, to: 14, status: "pending", created: -2,
            reason: "Đăng ký nghỉ phép năm cho chuyến du lịch cùng gia đình."
        },
        {
            code: "NV006", type: "leave", category: "sick",
            from: -30, to: -29, status: "approved", created: -33, reviewed: -32,
            reason: "Cảm cúm, cần nghỉ 2 ngày để hồi phục sức khỏe.",
            reviewedNote: "Đã duyệt."
        },
        {
            code: "NV007", type: "leave", category: "personal",
            from: 1, to: 1, status: "pending", created: 0,
            reason: "Có việc gia đình đột xuất, xin nghỉ việc riêng 1 ngày."
        },
        {
            code: "NV008", type: "leave", category: "annual",
            from: -45, to: -43, status: "rejected", created: -50, reviewed: -48,
            reason: "Xin nghỉ phép năm 3 ngày để về thăm gia đình.",
            reviewedNote: "Đang cao điểm cuối tháng, chưa thể bố trí nghỉ."
        },
        {
            code: "NV009", type: "resignation", category: "resignation",
            from: 30, to: 30, status: "pending", created: -4,
            reason: "Xin nghỉ việc kể từ ngày ghi trên đơn vì lý do gia đình chuyển nơi ở."
        },

        // ---------- Giải trình chấm công ----------
        {
            code: "NV001", type: "explanation", category: "late",
            incident: -1, start: "08:35", end: "08:55",
            subject: "Đi muộn do tắc đường", status: "pending", created: -1,
            reason: "Sáng nay tuyến đường vào công ty bị tắc do tai nạn, tôi đã đến muộn khoảng 20 phút."
        },
        {
            code: "NV002", type: "explanation", category: "early_leave",
            incident: -2, start: "16:30", end: "17:30",
            subject: "Về sớm do việc gia đình", status: "approved", created: -2, reviewed: -1,
            reviewedNote: "Đã xác nhận với quản lý trực tiếp.",
            reason: "Có việc gia đình gấp nên tôi xin về sớm 1 giờ, đã bàn giao công việc cho đồng nghiệp."
        },
        {
            code: "NV003", type: "explanation", category: "missing_checkin",
            incident: -3, start: "08:00", end: "08:10",
            subject: "Quên check-in buổi sáng", status: "pending", created: -3,
            reason: "Tôi đã đến công ty đúng giờ nhưng quên bấm check-in, nhờ xác nhận từ camera và đồng nghiệp."
        },
        {
            code: "NV004", type: "explanation", category: "missing_checkout",
            incident: -4, start: "17:30", end: "17:40",
            subject: "Quên check-out do hết pin", status: "rejected", created: -4, reviewed: -3,
            reviewedNote: "Không có dữ liệu camera tại thời điểm ra về để xác nhận.",
            reason: "Điện thoại hết pin nên tôi không thể check-out, mong được đối soát lại dữ liệu."
        },
        {
            code: "NV005", type: "explanation", category: "wrong_record",
            incident: -5, subject: "Sai dữ liệu giờ vào", status: "pending", created: -5,
            reason: "Hệ thống ghi nhận giờ vào không đúng, đề nghị kiểm tra lại dữ liệu camera ngày hôm đó."
        },
        {
            code: "NV006", type: "explanation", category: "other",
            incident: -6, subject: "Đề nghị điều chỉnh công", status: "approved", created: -6, reviewed: -5,
            reviewedNote: "Đã điều chỉnh theo xác nhận của tổ trưởng.",
            reason: "Tôi làm thêm ca tối nhưng chưa được ghi nhận, đề nghị điều chỉnh lại bảng công."
        },
        {
            code: "NV007", type: "explanation", category: "late",
            incident: -7, start: "08:40", end: "09:00",
            subject: "Đi muộn do sự cố xe", status: "pending", created: -7,
            reason: "Xe máy bị hỏng dọc đường nên tôi phải sửa xe và đến công ty muộn hơn dự kiến."
        },
        {
            code: "NV008", type: "explanation", category: "early_leave",
            incident: -8, start: "16:00", end: "17:00",
            subject: "Về sớm để đưa con đi khám", status: "approved", created: -8, reviewed: -7,
            reviewedNote: "Đã thông báo trước cho quản lý.",
            reason: "Con nhỏ bị sốt nên tôi xin về sớm đưa con đi khám bệnh, đã bàn giao đầy đủ."
        },
        {
            code: "NV009", type: "explanation", category: "missing_checkin",
            incident: -9, start: "08:00", end: "08:15",
            subject: "Quên check-in tại văn phòng", status: "pending", created: -9,
            reason: "Tôi vào văn phòng bằng thẻ nhưng hệ thống không ghi nhận, mong được kiểm tra lại."
        },
        {
            code: "NV010", type: "explanation", category: "wrong_record",
            incident: -10, subject: "Sai dữ liệu giờ ra", status: "rejected", created: -10, reviewed: -9,
            reviewedNote: "Dữ liệu đã khớp với log thiết bị, không cần điều chỉnh.",
            reason: "Giờ ra trên hệ thống bị ghi sai so với thực tế, đề nghị đối soát lại log thiết bị."
        },
        {
            code: "NV011", type: "explanation", category: "other",
            incident: -11, subject: "Đề nghị bổ sung ngày công", status: "pending", created: -11,
            reason: "Tôi có mặt làm việc vào ngày được phân ca nhưng bảng công chưa ghi nhận, đề nghị bổ sung."
        },

        // ---------- Công tác ----------
        {
            code: "NV010", type: "business_trip", category: "business_trip",
            from: 3, to: 5, destination: "Chi nhánh Đà Nẵng",
            status: "approved", created: -6, reviewed: -4,
            reason: "Công tác kiểm tra vận hành và làm việc với chi nhánh Đà Nẵng.",
            reviewedNote: "Đã duyệt công tác và bố trí phương tiện."
        },
        {
            code: "NV011", type: "business_trip", category: "business_trip",
            from: -15, to: -13, destination: "Văn phòng Hà Nội",
            status: "approved", created: -18, reviewed: -17,
            reason: "Tham dự cuộc họp với đối tác và ký kết hợp đồng tại Hà Nội.",
            reviewedNote: "Đã duyệt.", employeeResponse: "accepted", responded: -16
        },
        {
            code: "NV012", type: "business_trip", category: "business_trip",
            from: 7, to: 8, destination: "Nhà máy Hải Phòng",
            status: "awaiting_employee", created: -1,
            reason: "Khảo sát nhà máy và đánh giá quy trình sản xuất tại Hải Phòng."
        },

        // ---------- Tăng ca ----------
        {
            code: "NV012", type: "overtime", category: "overtime",
            from: -2, to: -2, start: "17:30", end: "20:00",
            status: "approved", created: -3, reviewed: -2,
            reason: "Hoàn thiện báo cáo tháng và chuẩn bị số liệu cho cuộc họp sáng hôm sau.",
            reviewedNote: "Đã duyệt tăng ca để hoàn thiện báo cáo."
        },
        {
            code: "NV013", type: "overtime", category: "overtime",
            from: 2, to: 2, start: "18:00", end: "21:00",
            status: "pending", created: -1,
            reason: "Hỗ trợ triển khai dự án mới và kiểm thử hệ thống ngoài giờ làm việc."
        },
        {
            code: "NV013", type: "overtime", category: "overtime",
            from: -6, to: -6, start: "17:30", end: "19:30",
            status: "rejected", created: -7, reviewed: -6,
            reason: "Đề xuất tăng ca để xử lý tồn đọng hồ sơ trong tuần.",
            reviewedNote: "Khối lượng công việc chưa cần thiết phải tăng ca."
        }
    ];
};

const resolveDates = (spec, dateAt) => {
    if (spec.type === "explanation") {
        const incidentDate = dateAt(spec.incident);
        return { fromDate: incidentDate, toDate: incidentDate };
    }
    return { fromDate: dateAt(spec.from), toDate: dateAt(spec.to) };
};

const syncApprovedLeaveDays = async (connection, { employee, requestId, requestCode, fromDate, toDate }) => {
    const restWeekday = getWeeklyRestWeekday(employee);
    const current = new Date(`${fromDate}T12:00:00`);
    const last = new Date(`${toDate}T12:00:00`);
    let synced = 0;

    while (current <= last) {
        const jsDay = current.getDay();
        const dbWeekday = jsDay === 0 ? 7 : jsDay;
        const workDate = formatDate(current);

        // Ngày nghỉ hằng tuần không ghi đè thành ngày nghỉ phép.
        if (dbWeekday !== restWeekday) {
            await connection.execute(`
                INSERT INTO attendance_day_statuses
                    (employee_id, work_date, status, note, updated_by, request_id)
                VALUES (?, ?, 'leave', ?, 'seed-data', ?)
                ON DUPLICATE KEY UPDATE
                    status = VALUES(status), note = VALUES(note),
                    updated_by = VALUES(updated_by), request_id = VALUES(request_id),
                    updated_at = CURRENT_TIMESTAMP
            `, [employee.id, workDate, `Theo đơn ${requestCode}`, requestId]);
            synced += 1;
        }

        current.setDate(current.getDate() + 1);
    }

    return synced;
};

const main = async () => {
    const [existing] = await db.execute("SELECT COUNT(*) AS total FROM attendance_requests");
    if (Number(existing[0].total) > 0) {
        console.log("Đã có dữ liệu đơn nghỉ/giải trình, bỏ qua bước tạo mẫu.");
        await db.end();
        return;
    }

    const [employees] = await db.execute(`
        SELECT id, employee_code, full_name, weekly_rest_weekday
          FROM employees
         WHERE is_active = 1
         ORDER BY employee_code ASC
    `);
    if (employees.length === 0) {
        throw new Error("Chưa có nhân viên đang hoạt động để tạo dữ liệu mẫu.");
    }

    const employeeByCode = new Map(employees.map((employee) => [employee.employee_code, employee]));
    const [users] = await db.execute("SELECT id FROM users WHERE role = 'admin' ORDER BY id ASC LIMIT 1");
    const reviewerId = users[0]?.id || null;

    const today = new Date();
    today.setHours(12, 0, 0, 0);
    const dateAt = (offset) => formatDate(addDays(today, offset));
    const specs = buildSpecs(today);

    const connection = await db.getConnection();
    const summary = { leave: 0, resignation: 0, explanation: 0, business_trip: 0, overtime: 0, syncedDays: 0 };

    try {
        await connection.beginTransaction();

        for (const spec of specs) {
            const employee = employeeByCode.get(spec.code);
            if (!employee) continue;

            const { fromDate, toDate } = resolveDates(spec, dateAt);
            const isExplanation = spec.type === "explanation";

            const [result] = await connection.execute(`
                INSERT INTO attendance_requests
                    (employee_id, request_type, category, from_date, to_date, reason, destination,
                     overtime_start_time, overtime_end_time, status, created_by, reviewed_by, reviewed_at,
                     review_note, employee_response, employee_responded_at, employee_response_note,
                     created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'seed-data', ?, ?, ?, ?, ?, NULL,
                        DATE_SUB(NOW(), INTERVAL ? DAY), DATE_SUB(NOW(), INTERVAL ? DAY))
            `, [
                employee.id,
                spec.type,
                spec.category || null,
                fromDate,
                toDate,
                spec.reason,
                isExplanation ? spec.subject : (spec.destination || null),
                spec.start || null,
                spec.end || null,
                spec.status || "pending",
                spec.reviewed !== undefined ? reviewerId : null,
                spec.reviewed !== undefined ? new Date(Date.now() - spec.reviewed * 86400000) : null,
                spec.reviewedNote || null,
                spec.employeeResponse || null,
                spec.responded !== undefined ? new Date(Date.now() - spec.responded * 86400000) : null,
                Math.abs(spec.created ?? 0),
                Math.abs(spec.reviewed ?? spec.created ?? 0)
            ]);

            const requestId = result.insertId;
            const prefix = PREFIX_BY_TYPE[spec.type] || "YC";
            const requestCode = `${prefix}-${new Date().getFullYear()}-${String(requestId).padStart(6, "0")}`;
            await connection.execute(
                "UPDATE attendance_requests SET request_code = ? WHERE id = ?",
                [requestCode, requestId]
            );

            if (spec.sync && spec.type === "leave" && spec.status === "approved") {
                summary.syncedDays += await syncApprovedLeaveDays(connection, {
                    employee,
                    requestId,
                    requestCode,
                    fromDate,
                    toDate
                });
            }

            summary[spec.type] = (summary[spec.type] || 0) + 1;
        }

        await connection.commit();
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }

    const total = Object.entries(summary)
        .filter(([key]) => key !== "syncedDays")
        .reduce((sum, [, value]) => sum + value, 0);

    console.log(`Đã tạo ${total} đơn mẫu: ${summary.leave} nghỉ phép, ${summary.resignation} nghỉ việc, `
        + `${summary.explanation} giải trình, ${summary.business_trip} công tác, ${summary.overtime} tăng ca.`);
    console.log(`Đã đồng bộ ${summary.syncedDays} ngày nghỉ phép vào bảng chấm công.`);

    await db.end();
};

main().catch(async (error) => {
    console.error("Lỗi tạo dữ liệu mẫu đơn nghỉ/giải trình:", error.message);
    await db.end();
    process.exit(1);
});
