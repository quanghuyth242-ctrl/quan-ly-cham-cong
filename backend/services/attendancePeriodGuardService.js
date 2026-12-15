import * as PeriodModel from "../models/attendancePeriodModel.js";

export class PeriodClosedError extends Error {
    constructor(periodMonth) {
        super(`Kỳ công ${periodMonth} đã chốt. Không thể thay đổi bảng công.`);
        this.name = "PeriodClosedError";
        this.statusCode = 409;
        this.code = "PERIOD_CLOSED";
        this.periodMonth = periodMonth;
    }
}

export const assertPeriodOpen = async (workDateOrMonth) => {
    const periodMonth = PeriodModel.normalizePeriodMonth(workDateOrMonth)
        ? workDateOrMonth
        : PeriodModel.getPeriodMonthForDate(workDateOrMonth);
    if (!periodMonth) return null;
    let closed = false;
    try {
        closed = await PeriodModel.isPeriodClosed(periodMonth);
    } catch (error) {
        // Nếu chưa chạy migration, không chặn thao tác cũ để tránh làm hỏng hệ thống hiện có.
        if (error?.code === "ER_NO_SUCH_TABLE") return null;
        throw error;
    }
    if (closed) throw new PeriodClosedError(periodMonth);
    return periodMonth;
};

export const assertPeriodsOpenForDates = async (dates = []) => {
    const months = [...new Set(dates.map((d) => PeriodModel.getPeriodMonthForDate(d)).filter(Boolean))];
    for (const month of months) {
        await assertPeriodOpen(month);
    }
    return months;
};
