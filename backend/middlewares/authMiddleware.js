import * as UserModel from "../models/user.js";

const FORBIDDEN_HTML = `
    <!DOCTYPE html>
    <html lang="vi">
    <head>
        <meta charset="utf-8">
        <title>Không có quyền truy cập</title>
    </head>
    <body style="font-family: Inter, sans-serif; padding: 40px; text-align: center;">
        <h1>403 - Không có quyền truy cập</h1>
        <p>Chỉ quản trị viên mới được sử dụng chức năng này.</p>
        <p><a href="/">Quay về trang chủ</a></p>
    </body>
    </html>
`;

const FORBIDDEN_JSON = {
    success: false,
    code: "FORBIDDEN",
    message: "Chỉ quản trị viên mới được sử dụng chức năng này."
};

// Đồng bộ vai trò/trạng thái mới nhất từ database vào phiên đăng nhập.
// Nhờ vậy việc cấp/thu quyền hoặc khóa tài khoản có hiệu lực ngay cả khi
// người dùng đang mở phiên cũ (không cần đăng xuất rồi đăng nhập lại).
const syncSessionUser = async (req) => {
    const current = req.session.user;
    if (!current || !current.id) return { valid: false };

    let latest = null;
    try {
        latest = await UserModel.findById(current.id);
    } catch (error) {
        console.error("Lỗi đồng bộ thông tin phiên đăng nhập:", error);
        return { valid: true };
    }

    if (!latest || latest.status !== "active") return { valid: false };

    const refreshed = {
        id: latest.id,
        username: latest.username,
        employee_id: latest.employee_id,
        role: latest.role
    };

    if (
        current.id !== refreshed.id
        || current.username !== refreshed.username
        || current.employee_id !== refreshed.employee_id
        || current.role !== refreshed.role
    ) {
        req.session.user = refreshed;
    }

    return { valid: true };
};

const endSession = (req, res, { api = false } = {}) => {
    req.session.destroy(() => {
        if (api) {
            return res.status(401).json({
                success: false,
                code: "UNAUTHENTICATED",
                message: "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại."
            });
        }
        return res.redirect("/login?loggedOut=1");
    });
};

// Middleware kiểm tra đăng nhập
export const requireAuth = async (req, res, next) => {
    if (!req.session.user) {
        return res.redirect("/login");
    }

    const synced = await syncSessionUser(req);
    if (!synced.valid) {
        return endSession(req, res, { api: req.path.startsWith("/api/") });
    }

    next();
};

// Middleware kiểm tra quyền quản trị
export const requireAdmin = async (req, res, next) => {
    if (!req.session.user) {
        return res.redirect("/login");
    }

    const synced = await syncSessionUser(req);
    if (!synced.valid) {
        return endSession(req, res);
    }

    if (req.session.user.role !== "admin") {
        return res.status(403).send(FORBIDDEN_HTML);
    }

    next();
};

// Middleware kiểm tra quyền quản trị cho các API trả về JSON.
// Khác với requireAdmin, middleware này không redirect về trang đăng nhập
// để phía client có thể xử lý lỗi phiên đăng nhập đúng cách.
export const requireAdminApi = async (req, res, next) => {
    if (!req.session.user) {
        return res.status(401).json({
            success: false,
            code: "UNAUTHENTICATED",
            message: "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại."
        });
    }

    const synced = await syncSessionUser(req);
    if (!synced.valid) {
        return endSession(req, res, { api: true });
    }

    if (req.session.user.role !== "admin") {
        return res.status(403).json(FORBIDDEN_JSON);
    }

    next();
};

export const isSameOriginPost = (req) => {
    const origin = req.get("origin");
    let valid = false;
    if (origin) {
        valid = origin === `${req.protocol}://${req.get("host")}`;
    } else {
        const referer = req.get("referer");
        if (referer) {
            try {
                const ref = new URL(referer);
                valid = ref.host === req.get("host") && ref.protocol === `${req.protocol}:`;
            } catch { valid = false; }
        }
    }
    return valid;
};

export const requireSameOrigin = (req, res, next) => isSameOriginPost(req)
    ? next()
    : res.status(403).send("Yêu cầu không hợp lệ.");
