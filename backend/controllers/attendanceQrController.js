import * as EmployeeModel from "../models/EmployeeModel.js";
import { getQrSecretState, verifyQrToken } from "../services/qrAttendanceService.js";

const toPublicEmployee = (employee) => ({
    id: Number(employee.id),
    employee_code: employee.employee_code || null,
    full_name: employee.full_name || null,
    department: employee.department || null
});

export const resolveQrEmployee = async (req, res) => {
    const qrState = getQrSecretState();
    if (!qrState.enabled) {
        return res.status(503).json({
            success: false,
            code: "QR_DISABLED",
            message: "Tính năng QR chấm công chưa được cấu hình. Vui lòng liên hệ quản trị viên."
        });
    }

    const tokenResult = verifyQrToken(req.body?.token, qrState.secret);
    if (!tokenResult.valid) {
        return res.status(400).json({
            success: false,
            code: "INVALID_QR",
            message: "Mã QR không hợp lệ hoặc đã bị thay đổi. Vui lòng dùng mã QR do hệ thống cấp."
        });
    }

    try {
        const employee = await EmployeeModel.findById(tokenResult.employeeId);
        if (!employee) {
            return res.status(404).json({
                success: false,
                code: "EMPLOYEE_NOT_FOUND",
                message: "Không tìm thấy nhân viên cho mã QR này."
            });
        }
        if (Number(employee.is_active) !== 1) {
            return res.status(409).json({
                success: false,
                code: "EMPLOYEE_INACTIVE",
                message: "Nhân viên đã ngừng hoạt động. Không thể chấm công bằng mã QR này."
            });
        }

        return res.status(200).json({
            success: true,
            data: { employee: toPublicEmployee(employee) }
        });
    } catch (error) {
        console.error("Lỗi xác minh mã QR chấm công:", error);
        return res.status(500).json({
            success: false,
            code: "QR_RESOLVE_ERROR",
            message: "Không thể xác minh mã QR lúc này. Vui lòng thử lại."
        });
    }
};
