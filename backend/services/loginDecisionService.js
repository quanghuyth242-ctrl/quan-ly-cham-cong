export const INVALID_CREDENTIALS_MESSAGE = "Tài khoản hoặc mật khẩu không chính xác!";

// Hàm thuần: quyết định kết quả sau khi đã xác thực mật khẩu.
// Sai mật khẩu phải được xử lý trước khi gọi hàm này.
export const getPostPasswordLoginDecision = (status) => {
    if (status === "active") {
        return { ok: true };
    }
    if (status === "pending") {
        return { ok: false, status: 403, message: "Tài khoản của bạn đang chờ quản trị viên duyệt." };
    }
    if (status === "rejected") {
        return { ok: false, status: 403, message: "Yêu cầu đăng ký của bạn đã bị từ chối. Vui lòng liên hệ quản trị viên." };
    }
    return { ok: false, status: 403, message: "Tài khoản chưa được kích hoạt hoặc đã bị khóa!" };
};

// Hàm thuần: quyết định kết quả đăng nhập từ dữ liệu đã có (không IO).
// - user null / sai mật khẩu: luôn trả thông báo chung và countFailure=true (kể cả pending/locked).
// - đúng mật khẩu: chỉ khi đó mới xét trạng thái tài khoản; đúng mật khẩu nhưng chưa được duyệt thì không countFailure.
export const resolveLoginResult = ({ user, passwordMatches }) => {
    if (!user || !passwordMatches) {
        return { ok: false, status: 401, message: INVALID_CREDENTIALS_MESSAGE, countFailure: true };
    }

    const decision = getPostPasswordLoginDecision(user.status);
    if (decision.ok) {
        return { ok: true, countFailure: false };
    }
    return { ...decision, countFailure: false };
};
