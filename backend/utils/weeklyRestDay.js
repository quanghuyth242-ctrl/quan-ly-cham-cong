/**
 * Ngày nghỉ hằng tuần được xoay đều theo mã nhân viên.
 * NV001 → Thứ 2, NV002 → Thứ 3, ..., NV007 → Chủ nhật, NV008 → Thứ 2, ...
 * Nhân viên không có số trong mã sẽ dùng id làm khóa dự phòng.
 */
export const getWeeklyRestWeekday = (employee) => {
    const code = String(employee?.employee_code || "").trim();
    const match = code.match(/(\d+)(?!.*\d)/);
    const seed = match ? Number(match[1]) : Number(employee?.id);

    if (!Number.isFinite(seed) || seed <= 0) return 7;
    return ((seed - 1) % 7) + 1;
};
