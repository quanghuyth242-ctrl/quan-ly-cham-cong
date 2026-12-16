import QRCode from "qrcode";
import * as EmployeeModel from "../models/EmployeeModel.js";
import { createQrToken, getQrSecretState } from "../services/qrAttendanceService.js";

const parseId = (value) => {
    const id = Number(value);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
};

export const employeeQrImage = async (req, res) => {
    const employeeId = parseId(req.params.id);
    if (!employeeId) {
        return res.status(400).json({ success: false, code: "INVALID_EMPLOYEE", message: "Mã nhân viên không hợp lệ." });
    }

    const qrState = getQrSecretState();
    if (!qrState.enabled) {
        return res.status(503).json({
            success: false,
            code: "QR_DISABLED",
            message: "Tính năng QR chấm công chưa được cấu hình. Vui lòng liên hệ quản trị viên."
        });
    }

    try {
        const employee = await EmployeeModel.findById(employeeId);
        if (!employee) {
            return res.status(404).json({ success: false, code: "EMPLOYEE_NOT_FOUND", message: "Không tìm thấy nhân viên." });
        }
        if (Number(employee.is_active) !== 1) {
            return res.status(409).json({ success: false, code: "EMPLOYEE_INACTIVE", message: "Nhân viên đã ngừng hoạt động, không thể tạo mã QR chấm công." });
        }

        const token = createQrToken(employee.id, qrState.secret);
        const png = await QRCode.toBuffer(token, {
            type: "png",
            errorCorrectionLevel: "M",
            margin: 1,
            width: 320
        });

        res.set("Content-Type", "image/png");
        res.set("Cache-Control", "no-store");
        return res.status(200).send(png);
    } catch (error) {
        console.error("Lỗi tạo mã QR chấm công:", error);
        return res.status(500).json({
            success: false,
            code: "QR_GENERATE_ERROR",
            message: "Không thể tạo mã QR chấm công. Vui lòng thử lại."
        });
    }
};
