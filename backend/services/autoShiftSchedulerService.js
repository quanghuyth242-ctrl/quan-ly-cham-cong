import {
    autoShiftSchedulerConfig as config,
    describeAutoShiftScheduler
} from "../config/autoShiftScheduler.js";
import { buildAutoPlan } from "./autoShiftAssignmentService.js";
import { createPlannedBatch, findByIds } from "../models/ShiftAssignmentModel.js";
import { notifyAssignmentsCreated } from "./shiftNotificationService.js";

const CHECK_INTERVAL_MS = 60 * 1000;
const START_DELAY_MS = 3000;
const lastRunKeys = { weekly: "", monthly: "" };
let timer = null;
let running = false;

const pad = (value) => String(value).padStart(2, "0");
const toDateString = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const atNoon = (year, month, day) => new Date(year, month, day, 12, 0, 0, 0);
const addDays = (date, days) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + days, 12, 0, 0, 0);
const latestDate = (a, b) => (a.getTime() >= b.getTime() ? a : b);

/**
 * Trả về khoảng ngày cần phân ca nếu tần suất đã tới thời điểm chạy.
 * - weekly: chạy từ thời điểm cấu hình trong tuần, bắt đầu từ hôm nay nếu chạy trễ.
 * - monthly: chạy từ thời điểm cấu hình trong tháng, bắt đầu từ hôm nay nếu chạy trễ.
 * Trả về null nếu chưa tới lịch.
 */
export const getScheduledRange = (frequency, now = new Date()) => {
    if (!config.enabled || !config[frequency]?.enabled) return null;

    const today = atNoon(now.getFullYear(), now.getMonth(), now.getDate());

    if (frequency === "weekly") {
        const { weekday, hour, minute } = config.weekly;
        const targetJsDay = weekday === 7 ? 0 : Number(weekday);
        const daysSinceTarget = (now.getDay() - targetJsDay + 7) % 7;
        const weekStart = addDays(today, -daysSinceTarget);
        const scheduledAt = new Date(
            weekStart.getFullYear(),
            weekStart.getMonth(),
            weekStart.getDate(),
            hour,
            minute,
            0,
            0
        );

        if (now < scheduledAt) return null;

        const start = latestDate(today, weekStart);
        const end = addDays(weekStart, 6);

        return {
            frequency,
            key: `weekly:${toDateString(weekStart)}`,
            startDate: toDateString(start),
            endDate: toDateString(end),
            label: `tuần ${toDateString(weekStart)} – ${toDateString(end)}`
        };
    }

    if (frequency === "monthly") {
        const { day, hour, minute } = config.monthly;
        const lastDayOfMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
        const scheduledDay = Math.min(Math.max(Number(day) || 1, 1), lastDayOfMonth);
        const firstDay = atNoon(now.getFullYear(), now.getMonth(), scheduledDay);
        const scheduledAt = new Date(
            now.getFullYear(),
            now.getMonth(),
            scheduledDay,
            hour,
            minute,
            0,
            0
        );

        if (now < scheduledAt) return null;

        const start = latestDate(today, firstDay);
        const end = atNoon(now.getFullYear(), now.getMonth() + 1, 0);

        return {
            frequency,
            key: `monthly:${now.getFullYear()}-${pad(now.getMonth() + 1)}`,
            startDate: toDateString(start),
            endDate: toDateString(end),
            label: `tháng ${now.getMonth() + 1}/${now.getFullYear()}`
        };
    }

    return null;
};

export const runScheduledAutoAssignment = async ({ frequency, startDate, endDate, label }) => {
    const plan = await buildAutoPlan({
        startDate,
        endDate,
        department: config.department,
        mode: config.mode,
        shiftIds: config.shiftIds
    });

    if (plan.planned.length === 0) {
        console.log(`[AutoShift] Bỏ qua ${label}: không có ca/ngày nào cần phân.`);
        return { plan, created: [], skipped: [] };
    }

    const note = frequency === "monthly"
        ? "Tự động định kỳ — đầu tháng"
        : "Tự động định kỳ — đầu tuần";

    const result = await createPlannedBatch(
        plan.planned.map((item) => ({
            employee_id: item.employeeId,
            shift_id: item.shiftId,
            start_date: item.date,
            end_date: item.date,
            note
        }))
    );

    if (result.created.length > 0) {
        try {
            const assignments = await findByIds(result.created.map((item) => item.id));
            await notifyAssignmentsCreated(assignments, {
                batchKey: `scheduler:${frequency}:${startDate}:${endDate}`,
                kind: "new",
                title: "Lịch làm việc mới theo lịch tự động"
            });
        } catch (error) {
            console.error("[AutoShift] Không gửi được thông báo lịch làm việc:", error);
        }
    }

    const employeeCount = new Set(result.created.map((item) => item.employeeId)).size;
    console.log(
        `[AutoShift] Đã phân ${result.created.length} ca/ngày cho ${employeeCount} nhân viên (${startDate} – ${endDate}), giữ ${plan.restCount} ngày nghỉ/tuần, bỏ qua ${result.skipped.length}.`
    );

    return { plan, ...result };
};

export const runDueAutoAssignments = async (now = new Date()) => {
    const results = [];

    for (const frequency of ["weekly", "monthly"]) {
        const range = getScheduledRange(frequency, now);
        if (!range || lastRunKeys[frequency] === range.key) continue;

        try {
            const result = await runScheduledAutoAssignment(range);
            lastRunKeys[frequency] = range.key;
            results.push({ ...range, ...result });
        } catch (error) {
            console.error(`[AutoShift] Lỗi tự động phân ca ${range.label}:`, error);
        }
    }

    return results;
};

export const startAutoShiftScheduler = () => {
    if (!config.enabled) {
        console.log("[AutoShift] Tự động phân ca định kỳ đang tắt.");
        return;
    }

    console.log(`[AutoShift] ${describeAutoShiftScheduler()} Kiểm tra mỗi 60 giây.`);

    if (timer) return;

    const tick = async () => {
        if (running) return;

        running = true;
        try {
            await runDueAutoAssignments();
        } catch (error) {
            console.error("[AutoShift] Lỗi bộ chạy định kỳ:", error);
        } finally {
            running = false;
        }
    };

    // Chờ server/DB ổn định rồi kiểm tra ngay, sau đó kiểm tra mỗi phút.
    setTimeout(tick, START_DELAY_MS);
    timer = setInterval(tick, CHECK_INTERVAL_MS);

    if (typeof timer.unref === "function") timer.unref();
};

export const stopAutoShiftScheduler = () => {
    if (timer) clearInterval(timer);
    timer = null;
};
