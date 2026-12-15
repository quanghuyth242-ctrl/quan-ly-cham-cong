import { findByUsername } from "../models/user.js";
import bcrypt from "bcryptjs";

// Simple in-memory rate limit (per IP + username). Good enough for a small internal app.
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_ATTEMPTS = 10;
const loginAttempts = new Map();

const getClientIp = (req) => {
    // req.ip respects Express "trust proxy" when configured.
    const forwarded = req.ip || req.socket?.remoteAddress || "unknown";
    return String(forwarded).trim() || "unknown";
};

const normalizeUsername = (username) => String(username || "").trim().toLowerCase();

const getLoginKey = (req, username) => `${getClientIp(req)}::${normalizeUsername(username)}`;

const pruneExpiredAttempts = (now = Date.now()) => {
    for (const [key, state] of loginAttempts.entries()) {
        if (!state || now - state.windowStart > LOGIN_WINDOW_MS) {
            loginAttempts.delete(key);
        }
    }
};

const getAttemptState = (key, now = Date.now()) => {
    pruneExpiredAttempts(now);
    const state = loginAttempts.get(key);
    if (!state || now - state.windowStart > LOGIN_WINDOW_MS) {
        const fresh = { windowStart: now, count: 0 };
        loginAttempts.set(key, fresh);
        return fresh;
    }
    return state;
};

const recordFailedAttempt = (key, now = Date.now()) => {
    const state = getAttemptState(key, now);
    state.count += 1;
    loginAttempts.set(key, state);
    return state;
};

const clearAttempts = (key) => {
    loginAttempts.delete(key);
};

const renderAuthError = (res, status, error, message = null) =>
    res.status(status).render("auth", { error, message });

// Xử lý đăng nhập
export const login = async (req, res) => {
    try {
        const username = String(req.body?.username || "").trim();
        const password = String(req.body?.password || "");

        if (!username || !password) {
            return renderAuthError(res, 400, "Vui lòng nhập đầy đủ thông tin đăng nhập!");
        }

        const key = getLoginKey(req, username);
        const attempt = getAttemptState(key);
        if (attempt.count >= LOGIN_MAX_ATTEMPTS) {
            return renderAuthError(res, 429, "Bạn đã đăng nhập sai quá nhiều lần. Vui lòng thử lại sau 15 phút.");
        }

        const user = await findByUsername(username);

        // Thông báo lỗi chung, không lộ tài khoản có tồn tại hay không.
        const invalidCredentialsMessage = "Tài khoản hoặc mật khẩu không chính xác!";

        if (!user) {
            recordFailedAttempt(key);
            return renderAuthError(res, 401, invalidCredentialsMessage);
        }

        if (user.status !== "active") {
            // Giữ nguyên luồng khóa/kích hoạt tài khoản, nhưng vẫn tính là lần thử thất bại.
            recordFailedAttempt(key);
            return renderAuthError(res, 403, "Tài khoản chưa được kích hoạt hoặc đã bị khóa!");
        }

        const checkPassword = await bcrypt.compare(password, user.password);

        if (!checkPassword) {
            recordFailedAttempt(key);
            return renderAuthError(res, 401, invalidCredentialsMessage);
        }

        // Prevent session fixation
        req.session.regenerate((regenError) => {
            if (regenError) {
                console.error("Session regenerate error:", regenError);
                return renderAuthError(res, 500, "Có lỗi xảy ra, vui lòng thử lại!");
            }

            clearAttempts(key);
            req.session.user = {
                id: user.id,
                username: user.username,
                employee_id: user.employee_id,
                role: user.role
            };

            req.session.save((saveError) => {
                if (saveError) {
                    console.error("Session save error:", saveError);
                    return renderAuthError(res, 500, "Có lỗi xảy ra, vui lòng thử lại!");
                }
                return res.redirect("/home");
            });
        });

    } catch (error) {
        console.error("Login error:", error);
        return renderAuthError(res, 500, "Có lỗi xảy ra, vui lòng thử lại!");
    }
};

const isSameOriginPost = (req) => {
    // Prefer Origin; fall back to Referer. Same-origin browser form posts will include one of these.
    const origin = req.get("origin");
    if (origin) {
        const expected = `${req.protocol}://${req.get("host")}`;
        return origin === expected;
    }
    const referer = req.get("referer");
    if (referer) {
        try {
            const ref = new URL(referer);
            return ref.host === req.get("host") && ref.protocol === `${req.protocol}:`;
        } catch {
            return false;
        }
    }
    // Non-browser clients: reject for safety.
    return false;
};

// Xử lý đăng xuất (POST only, same-origin)
export const logout = (req, res) => {
    if (req.method !== "POST") {
        return res.status(405).send("Method Not Allowed");
    }
    if (!isSameOriginPost(req)) {
        return res.status(403).send("Forbidden");
    }

    req.session.destroy((error) => {
        if (error) {
            console.error("Logout error:", error);
            return res.status(500).redirect("/");
        }

        // Xóa cookie session trên trình duyệt
        res.clearCookie("connect.sid");

        return res.redirect("/?loggedOut=1");
    });
};

// Export cho test thuần (không cần MySQL)
export const __loginRateLimitTest = {
    LOGIN_WINDOW_MS,
    LOGIN_MAX_ATTEMPTS,
    getLoginKey,
    getAttemptState,
    recordFailedAttempt,
    clearAttempts,
    pruneExpiredAttempts,
    _store: loginAttempts
};
