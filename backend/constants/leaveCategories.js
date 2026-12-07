// Các loại đơn nghỉ cần bố trí ngày làm bù để vẫn ghi nhận công trong báo cáo.
// Nghỉ phép năm: được duyệt là tính công đủ, không cần làm bù.
// Nghỉ ốm / việc riêng: cần làm bù để ghi nhận công.
// Nghỉ không lương (unpaid) và nghỉ việc (resignation): không bù, không tính công tự động.
export const MAKEUP_LEAVE_CATEGORIES = new Set(["sick", "personal"]);

// Nghỉ phép năm được hệ thống tự chấm công đủ khi admin duyệt.
export const AUTO_FULL_ATTENDANCE_LEAVE_CATEGORIES = new Set(["annual"]);

// Nghỉ không lương: admin duyệt xong thì không chấm công và không tính công.
export const NO_ATTENDANCE_LEAVE_CATEGORIES = new Set(["unpaid"]);

export const requiresMakeupForLeave = (requestType, category, workdayCount = 0) =>
    requestType === "leave"
    && MAKEUP_LEAVE_CATEGORIES.has(String(category || ""))
    && Number(workdayCount) > 0;

export const LEAVE_CATEGORY_LABELS = {
    annual: "Nghỉ phép năm",
    sick: "Nghỉ ốm",
    unpaid: "Nghỉ không lương",
    personal: "Nghỉ việc riêng",
    resignation: "Nghỉ việc"
};
