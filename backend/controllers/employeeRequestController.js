import * as RequestModel from "../models/requestModel.js";
import { createRequestFor } from "./LeaveRequestController.js";

/**
 * Trang đơn của nhân viên: mọi truy vấn đều gắn với employee_id trong phiên đăng nhập.
 * Không nhận employee_id từ query/params/body và không dùng dữ liệu mẫu.
 */
export const index = async (req, res) => {
    const viewer = req.session.user;

    if (!viewer.employee_id) {
        return res.render("requests/employee", {
            user: viewer,
            requests: [],
            activeTab: "list",
            success: req.query.success || null,
            error: "Tài khoản chưa được gắn với nhân viên. Vui lòng liên hệ quản trị viên."
        });
    }

    try {
        // Ép quyền employee để listRequests chỉ trả về đơn của chính người này.
        const requests = await RequestModel.listRequests({
            viewer: { ...viewer, role: "employee" }
        });
        const activeTab = ["leave", "explanation", "list"].includes(req.query.tab)
            ? req.query.tab
            : "list";

        return res.render("requests/employee", {
            user: viewer,
            requests,
            activeTab,
            success: req.query.success || null,
            error: req.query.error || null
        });
    } catch (error) {
        console.error("Lỗi tải danh sách đơn nhân viên:", error);
        return res.status(500).render("requests/employee", {
            user: viewer,
            requests: [],
            activeTab: "list",
            success: null,
            error: "Không thể tải danh sách đơn. Nếu chưa chạy script migration, hãy chạy script trước."
        });
    }
};

export const createLeave = (req, res) =>
    createRequestFor(req, res, "leave", "/requests");

export const createExplanation = (req, res) =>
    createRequestFor(req, res, "explanation", "/requests");
