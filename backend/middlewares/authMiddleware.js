export const getUserRole = (req) => req.session?.user?.role || null;

export const hasRole = (req, roles = []) => {
    const role = getUserRole(req);
    return Boolean(role) && roles.includes(role);
};

export const requireAuth = (req, res, next) => {
    if (!req.session.user) {
        return res.redirect("/login");
    }

    next();
};

const forbiddenPage = (res) => res.status(403).send(`
            <!DOCTYPE html>
            <html lang="vi">
            <head>
                <meta charset="utf-8">
                <title>Không có quyền truy cập</title>
            </head>
            <body style="font-family: Inter, sans-serif; padding: 40px; text-align: center;">
                <h1>403 - Không có quyền truy cập</h1>
                <p>Bạn không có quyền sử dụng chức năng này.</p>
                <p><a href="/">Quay về trang chủ</a></p>
            </body>
            </html>
        `);

export const requireRoles = (roles = []) => (req, res, next) => {
    if (!req.session.user) {
        return res.redirect("/login");
    }

    if (!roles.includes(req.session.user.role)) {
        return forbiddenPage(res);
    }

    next();
};

export const requireRolesApi = (roles = []) => (req, res, next) => {
    if (!req.session.user) {
        return res.status(401).json({
            success: false,
            code: "UNAUTHENTICATED",
            message: "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại."
        });
    }

    if (!roles.includes(req.session.user.role)) {
        return res.status(403).json({
            success: false,
            code: "FORBIDDEN",
            message: "Bạn không có quyền sử dụng chức năng này."
        });
    }

    next();
};

// Middleware kiểm tra quyền quản trị
export const requireAdmin = requireRoles(["admin"]);

// Middleware kiểm tra quyền quản trị cho các API trả về JSON.
export const requireAdminApi = requireRolesApi(["admin"]);
