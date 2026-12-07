/**
 * Ngày nghỉ hằng tuần của nhân viên.
 *
 * - Nếu hồ sơ nhân viên đã cấu hình `weekly_rest_weekday` (1 = Thứ 2 ... 7 = Chủ nhật)
 *   thì dùng đúng ngày HR đã chọn.
 * - Nếu chưa cấu hình, hệ thống tự xoay đều theo mã nhân viên:
 *   NV001 → Thứ 2, NV002 → Thứ 3, ..., NV007 → Chủ nhật, NV008 → Thứ 2, ...
 *   Nhân viên không có số trong mã sẽ dùng id làm khóa dự phòng.
 */

export const WEEKDAY_LABELS = {
    1: "Thứ 2",
    2: "Thứ 3",
    3: "Thứ 4",
    4: "Thứ 5",
    5: "Thứ 6",
    6: "Thứ 7",
    7: "Chủ nhật"
};

export const WEEKDAY_OPTIONS = Object.entries(WEEKDAY_LABELS).map(([value, label]) => ({
    value: Number(value),
    label
}));

const normalizeWeekday = (value) => {
    if (value === null || value === undefined || value === "") return null;
    const weekday = Number(value);
    return Number.isInteger(weekday) && weekday >= 1 && weekday <= 7 ? weekday : null;
};

export const getWeeklyRestWeekday = (employee) => {
    const configured = normalizeWeekday(employee?.weekly_rest_weekday);
    if (configured) return configured;

    const code = String(employee?.employee_code || "").trim();
    const match = code.match(/(\d+)(?!.*\d)/);
    const seed = match ? Number(match[1]) : Number(employee?.id);

    if (!Number.isFinite(seed) || seed <= 0) return 7;
    return ((seed - 1) % 7) + 1;
};

export const getWeeklyRestLabel = (employee) => {
    return WEEKDAY_LABELS[getWeeklyRestWeekday(employee)] || "";
};

const toUtcDate = (dateString) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateString || ""))) return null;
    const date = new Date(`${dateString}T12:00:00Z`);
    return Number.isNaN(date.getTime()) ? null : date;
};

export const getDbWeekday = (dateString) => {
    const date = toUtcDate(dateString);
    if (!date) return null;
    const jsDay = date.getUTCDay();
    return jsDay === 0 ? 7 : jsDay;
};

/**
 * Thống kê các ngày nghỉ hằng tuần nằm trong một khoảng phân ca.
 * Dùng để cảnh báo/chặn khi HR cố tình gán ca đúng ngày nghỉ của nhân viên.
 */
export const getWeeklyRestInfo = (employee, startDate, endDate) => {
    const start = toUtcDate(startDate);
    const end = toUtcDate(endDate);
    if (!start || !end || end < start) return null;

    const restWeekday = getWeeklyRestWeekday(employee);
    const restLabel = WEEKDAY_LABELS[restWeekday] || "";
    const current = new Date(start.getTime());
    const restDates = [];
    let totalDays = 0;

    while (current <= end) {
        const weekday = current.getUTCDay() === 0 ? 7 : current.getUTCDay();
        if (weekday === restWeekday) {
            restDates.push(current.toISOString().slice(0, 10));
        }
        totalDays += 1;
        current.setUTCDate(current.getUTCDate() + 1);
    }

    return {
        restWeekday,
        restLabel,
        totalDays,
        restDays: restDates.length,
        restDates,
        hasRest: restDates.length > 0,
        allRest: restDates.length > 0 && restDates.length === totalDays
    };
};

/**
 * Chỉ chặn khi toàn bộ khoảng phân ca rơi vào ngày nghỉ hằng tuần
 * (thực tế chỉ xảy ra với lịch 1 ngày). Các khoảng dài hơn vẫn được lưu
 * nhưng ngày nghỉ sẽ được giữ nguyên là ngày nghỉ.
 */
export const getWeeklyRestBlockMessage = (employee, info) => {
    if (!info?.allRest) return null;
    const name = employee?.full_name ? ` của ${employee.full_name}` : "";
    return `Ngày đã chọn là ngày nghỉ hằng tuần (${info.restLabel})${name}. Vui lòng chọn ngày khác hoặc đổi ngày nghỉ trong hồ sơ nhân viên.`;
};

export const getWeeklyRestWarning = (info) => {
    if (!info || !info.hasRest || info.allRest) return null;
    const days = info.restDays === 1 ? "1 ngày" : `${info.restDays} ngày`;
    return `Lưu ý: khoảng phân ca có ${days} nghỉ hằng tuần (${info.restLabel}); các ngày này vẫn được giữ là ngày nghỉ.`;
};
