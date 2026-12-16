/**
 * Quyet dinh hanh dong cham cong dua tren ban ghi hom nay.
 * Pure function - khong truy cap DB.
 *
 * @param {{ check_in?: unknown, check_out?: unknown } | null | undefined} attendanceRecord
 * @returns {{ action: 'check_in' | 'check_out', code: null, message: null } | { action: null, code: 'ALREADY_COMPLETED', message: string }}
 */
export const decideAttendanceAction = (attendanceRecord) => {
    const hasCheckIn = Boolean(attendanceRecord?.check_in);
    const hasCheckOut = Boolean(attendanceRecord?.check_out);

    if (!hasCheckIn) {
        return { action: "check_in", code: null, message: null };
    }

    if (!hasCheckOut) {
        return { action: "check_out", code: null, message: null };
    }

    return {
        action: null,
        code: "ALREADY_COMPLETED",
        message: "Đã chấm công đủ hôm nay."
    };
};
