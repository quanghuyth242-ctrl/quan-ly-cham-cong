import * as AccountRequestModel from "../models/AccountRequestModel.js";
import * as EmployeeModel from "../models/EmployeeModel.js";

const parseId = (value) => {
    const id = Number(value);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
};

const errorStatus = (error) => ({ NOT_FOUND: 404, CONFLICT: 409, DUPLICATE: 409, INVALID: 400 }[error.code] || 500);

const renderIndex = async (req, res, { error = null, success = null, statusCode = 200 } = {}) => {
    const status = req.query.status === "rejected" ? "rejected" : "pending";
    const keyword = String(req.query.keyword || "").trim().slice(0, 100);
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);

    try {
        const [data, pendingCount] = await Promise.all([
            AccountRequestModel.listRequests({ status, keyword, page }),
            AccountRequestModel.countPending()
        ]);
        return res.status(statusCode).render("admin/accountRequests", {
            user: req.session.user,
            ...data,
            status,
            keyword,
            pendingCount,
            error,
            success
        });
    } catch (loadError) {
        console.error("Không thể tải yêu cầu tài khoản:", loadError);
        return res.status(500).render("admin/accountRequests", {
            user: req.session.user,
            requests: [],
            total: 0,
            page: 1,
            pageSize: 20,
            totalPages: 1,
            status,
            keyword,
            pendingCount: 0,
            error: "Không thể tải danh sách yêu cầu tài khoản. Vui lòng thử lại.",
            success: null
        });
    }
};

export const index = async (req, res) => renderIndex(req, res);

export const employees = async (req, res) => {
    try {
        const keyword = String(req.query.keyword || "").trim().slice(0, 100);
        const requestId = parseId(req.query.requestId);
        const request = requestId ? await AccountRequestModel.getRequestById(requestId) : null;
        const items = await AccountRequestModel.findLinkableEmployees(keyword, request?.requested_employee_code || "");
        return res.json({ success: true, employees: items });
    } catch (error) {
        console.error("Không thể tìm nhân viên để liên kết:", error);
        return res.status(500).json({ success: false, message: "Không thể tải danh sách nhân viên." });
    }
};

export const count = async (_req, res) => {
    try {
        return res.json({ pending: await AccountRequestModel.countPending() });
    } catch (error) {
        console.error("Không thể đếm yêu cầu tài khoản:", error);
        return res.status(500).json({ pending: 0 });
    }
};

export const approve = async (req, res) => {
    const requestId = parseId(req.params.id);
    if (!requestId) {
        return res.status(400).json({ success: false, message: "Mã yêu cầu không hợp lệ." });
    }

    const mode = String(req.body?.mode || "").trim();
    try {
        if (mode === "link") {
            const employeeId = parseId(req.body?.employeeId);
            if (!employeeId) {
                return res.status(400).json({ success: false, message: "Vui lòng chọn nhân viên hợp lệ." });
            }
            await AccountRequestModel.approveRequest({
                requestId,
                adminId: req.session.user.id,
                employeeId
            });
        } else if (mode === "new") {
            const employeeCode = String(req.body?.employeeCode || "").trim().toUpperCase();
            const department = String(req.body?.department || "").trim();
            const position = String(req.body?.position || "").trim();

            if (!/^[A-Za-z0-9._-]{1,50}$/.test(employeeCode)) {
                return res.status(400).json({ success: false, message: "Mã nhân viên không hợp lệ." });
            }
            if (department.length > 100 || position.length > 100) {
                return res.status(400).json({ success: false, message: "Phòng ban hoặc chức vụ không hợp lệ." });
            }

            const [departments, positions] = await Promise.all([
                EmployeeModel.getDepartments(),
                EmployeeModel.getPositions()
            ]);
            if (department && !departments.includes(department)) {
                return res.status(400).json({ success: false, message: "Vui lòng chọn phòng ban trong danh mục." });
            }
            if (position && !positions.includes(position)) {
                return res.status(400).json({ success: false, message: "Vui lòng chọn chức vụ trong danh mục." });
            }

            await AccountRequestModel.approveRequestWithNewEmployee({
                requestId,
                adminId: req.session.user.id,
                employeeCode,
                department: department || null,
                position: position || null
            });
        } else {
            return res.status(400).json({ success: false, message: "Hình thức duyệt không hợp lệ." });
        }

        return res.json({ success: true, message: "Đã duyệt tài khoản thành công." });
    } catch (error) {
        const status = errorStatus(error);
        if (status === 500) {
            console.error("Không thể duyệt tài khoản:", error);
        }
        return res.status(status).json({
            success: false,
            message: status === 500 ? "Không thể duyệt tài khoản. Vui lòng thử lại." : error.message
        });
    }
};

export const reject = async (req, res) => {
    const requestId = parseId(req.params.id);
    if (!requestId) {
        return res.status(400).json({ success: false, message: "Mã yêu cầu không hợp lệ." });
    }

    const reason = String(req.body?.reason || "").trim();
    if (reason.length > 255) {
        return res.status(400).json({ success: false, message: "Lý do từ chối không được quá 255 ký tự." });
    }

    try {
        await AccountRequestModel.rejectRequest({
            requestId,
            adminId: req.session.user.id,
            reason
        });
        return res.json({ success: true, message: "Đã từ chối yêu cầu tài khoản." });
    } catch (error) {
        const status = errorStatus(error);
        if (status === 500) {
            console.error("Không thể từ chối tài khoản:", error);
        }
        return res.status(status).json({
            success: false,
            message: status === 500 ? "Không thể từ chối yêu cầu. Vui lòng thử lại." : error.message
        });
    }
};
