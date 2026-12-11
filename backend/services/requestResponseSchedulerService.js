import * as AttendanceRequestModel from "../models/AttendanceRequestModel.js";
import {
    notifyEmployeeAutoConfirmed,
    notifyRequestConfirmationReminder
} from "./shiftNotificationService.js";
import { notifyRequestsChanged } from "./realtimeService.js";

// Chính sách đã chốt: nhắc sau 1 ngày, quá hạn thì tự động xác nhận.
// Thời hạn xác nhận là 1 ngày; hệ thống chừa thêm 1 ngày ân hạn sau nhắc nhở
// trước khi tự động xác nhận để nhân viên kịp phản hồi.
export const REMIND_AFTER_HOURS = 24;
export const AUTO_ACCEPT_AFTER_HOURS = 48;

const CHECK_INTERVAL_MS = 5 * 60 * 1000;
const START_DELAY_MS = 5000;

let timer = null;
let running = false;

const employeeHrefFor = (requestType) => (
    requestType === "leave" ? "/requests/leave" : "/requests/explanation"
);

const adminHrefFor = (requestType) => (
    requestType === "leave"
        ? "/admin/requests?tab=leave"
        : "/admin/requests?tab=explanation"
);

/**
 * Nhắc nhân viên chưa xác nhận và tự động xác nhận các đơn đã quá hạn.
 * An toàn khi chạy lặp: thông báo dùng batch key cố định, cập nhật có điều kiện
 * employee_response IS NULL nên không ghi đè phản hồi thật của nhân viên.
 */
export const runRequestResponseAutomation = async () => {
    const reminded = [];
    const autoConfirmed = [];

    // 1) Quá hạn tự động xác nhận: giữ nguyên hiệu lực đã áp dụng.
    const overdue = await AttendanceRequestModel.findUnrespondedReviewed({
        minHours: AUTO_ACCEPT_AFTER_HOURS
    });
    for (const request of overdue) {
        try {
            const result = await AttendanceRequestModel.autoConfirmReviewed({
                id: request.id,
                note: `Hệ thống tự động xác nhận sau ${AUTO_ACCEPT_AFTER_HOURS} giờ kể từ khi admin duyệt do nhân viên không phản hồi.`
            });
            if (!result.success) continue;
            autoConfirmed.push(request);
            await notifyEmployeeAutoConfirmed({
                employeeId: request.employee_id,
                employeeName: request.employee_name,
                employeeCode: request.employee_code,
                requestCode: request.request_code,
                requestType: request.request_type,
                fromDate: request.from_date,
                toDate: request.to_date,
                note: "Hệ thống đã tự động xác nhận và giữ nguyên lịch/công đã ghi nhận.",
                href: adminHrefFor(request.request_type)
            }).catch((error) => {
                console.error("[RequestResponse] Không gửi được thông báo tự xác nhận:", error);
            });
        } catch (error) {
            console.error(`[RequestResponse] Lỗi tự xác nhận đơn ${request.request_code}:`, error);
        }
    }

    // 2) Nhắc nhở sau 1 ngày (bỏ qua các đơn vừa được tự xác nhận).
    const autoIds = new Set(autoConfirmed.map((request) => Number(request.id)));
    const dueReminder = await AttendanceRequestModel.findUnrespondedReviewed({
        minHours: REMIND_AFTER_HOURS
    });
    for (const request of dueReminder) {
        if (autoIds.has(Number(request.id))) continue;
        try {
            await notifyRequestConfirmationReminder({
                employeeId: request.employee_id,
                requestCode: request.request_code,
                requestType: request.request_type,
                fromDate: request.from_date,
                toDate: request.to_date,
                href: employeeHrefFor(request.request_type)
            });
            reminded.push(request);
        } catch (error) {
            console.error(`[RequestResponse] Lỗi gửi nhắc xác nhận đơn ${request.request_code}:`, error);
        }
    }

    if (autoConfirmed.length > 0 || reminded.length > 0) {
        notifyRequestsChanged();
        console.log(
            `[RequestResponse] Nhắc ${reminded.length} đơn, tự động xác nhận ${autoConfirmed.length} đơn.`
        );
    }

    return { reminded, autoConfirmed };
};

export const startRequestResponseScheduler = () => {
    if (timer) return;

    const tick = async () => {
        if (running) return;
        running = true;
        try {
            await runRequestResponseAutomation();
        } catch (error) {
            console.error("[RequestResponse] Lỗi bộ chạy nhắc/tự xác nhận đơn:", error);
        } finally {
            running = false;
        }
    };

    setTimeout(tick, START_DELAY_MS);
    timer = setInterval(tick, CHECK_INTERVAL_MS);
    if (typeof timer.unref === "function") timer.unref();
};

export const stopRequestResponseScheduler = () => {
    if (timer) clearInterval(timer);
    timer = null;
};
