// Cấu hình tự động phân ca định kỳ.
// Có thể sửa trực tiếp các giá trị bên dưới rồi khởi động lại server.
export const autoShiftSchedulerConfig = {
    enabled: true,

    // Chạy đầu tuần: mặc định thứ 2 lúc 00:05.
    // weekday: 1 = thứ 2, 2 = thứ 3, ..., 7 = chủ nhật.
    weekly: {
        enabled: true,
        weekday: 1,
        hour: 0,
        minute: 5
    },

    // Chạy đầu tháng: mặc định ngày 1 lúc 00:10.
    monthly: {
        enabled: true,
        day: 1,
        hour: 0,
        minute: 10
    },

    // Phạm vi phân ca tự động.
    department: "",
    mode: "rotate",
    shiftIds: []
};

const WEEKDAY_NAMES = {
    1: "Thứ 2",
    2: "Thứ 3",
    3: "Thứ 4",
    4: "Thứ 5",
    5: "Thứ 6",
    6: "Thứ 7",
    7: "Chủ nhật"
};

const pad = (value) => String(value).padStart(2, "0");

export const describeAutoShiftScheduler = () => {
    if (!autoShiftSchedulerConfig.enabled) {
        return "Tự động phân ca định kỳ đang tắt.";
    }

    const parts = [];

    if (autoShiftSchedulerConfig.weekly.enabled) {
        const { weekday, hour, minute } = autoShiftSchedulerConfig.weekly;
        parts.push(`${WEEKDAY_NAMES[weekday] || "đầu tuần"} lúc ${pad(hour)}:${pad(minute)} hằng tuần`);
    }

    if (autoShiftSchedulerConfig.monthly.enabled) {
        const { day, hour, minute } = autoShiftSchedulerConfig.monthly;
        parts.push(`ngày ${day} lúc ${pad(hour)}:${pad(minute)} hằng tháng`);
    }

    return parts.length
        ? `Tự động phân ca: ${parts.join(" và ")}. Mỗi nhân viên có 1 ngày nghỉ/tuần.`
        : "Tự động phân ca định kỳ đang tắt.";
};
