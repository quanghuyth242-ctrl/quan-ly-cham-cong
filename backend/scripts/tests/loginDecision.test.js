import assert from "node:assert/strict";
import {
    INVALID_CREDENTIALS_MESSAGE,
    getPostPasswordLoginDecision,
    resolveLoginResult
} from "../../services/loginDecisionService.js";

const tests = [];

const test = (name, fn) => tests.push({ name, fn });

test("sai mật khẩu (user tồn tại, active) -> thông báo chung + countFailure", () => {
    const result = resolveLoginResult({ user: { status: "active" }, passwordMatches: false });
    assert.deepEqual(result, {
        ok: false,
        status: 401,
        message: INVALID_CREDENTIALS_MESSAGE,
        countFailure: true
    });
});

test("sai mật khẩu (user pending) -> vẫn thông báo chung + countFailure", () => {
    const result = resolveLoginResult({ user: { status: "pending" }, passwordMatches: false });
    assert.deepEqual(result, {
        ok: false,
        status: 401,
        message: INVALID_CREDENTIALS_MESSAGE,
        countFailure: true
    });
});

test("sai mật khẩu (user locked) -> vẫn thông báo chung + countFailure", () => {
    const result = resolveLoginResult({ user: { status: "locked" }, passwordMatches: false });
    assert.deepEqual(result, {
        ok: false,
        status: 401,
        message: INVALID_CREDENTIALS_MESSAGE,
        countFailure: true
    });
});

test("user không tồn tại -> thông báo chung + countFailure", () => {
    const result = resolveLoginResult({ user: null, passwordMatches: false });
    assert.deepEqual(result, {
        ok: false,
        status: 401,
        message: INVALID_CREDENTIALS_MESSAGE,
        countFailure: true
    });
});

test("đúng mật khẩu + active -> cho đăng nhập, không countFailure", () => {
    const result = resolveLoginResult({ user: { status: "active" }, passwordMatches: true });
    assert.deepEqual(result, { ok: true, countFailure: false });
});

test("đúng mật khẩu + pending -> 403 pending, không countFailure", () => {
    const result = resolveLoginResult({ user: { status: "pending" }, passwordMatches: true });
    assert.deepEqual(result, {
        ok: false,
        status: 403,
        message: "Tài khoản của bạn đang chờ quản trị viên duyệt.",
        countFailure: false
    });
});

test("đúng mật khẩu + rejected -> 403 rejected, không countFailure", () => {
    const result = resolveLoginResult({ user: { status: "rejected" }, passwordMatches: true });
    assert.deepEqual(result, {
        ok: false,
        status: 403,
        message: "Yêu cầu đăng ký của bạn đã bị từ chối. Vui lòng liên hệ quản trị viên.",
        countFailure: false
    });
});

test("đúng mật khẩu + locked -> 403 locked, không countFailure", () => {
    const result = resolveLoginResult({ user: { status: "locked" }, passwordMatches: true });
    assert.deepEqual(result, {
        ok: false,
        status: 403,
        message: "Tài khoản chưa được kích hoạt hoặc đã bị khóa!",
        countFailure: false
    });
});

test("getPostPasswordLoginDecision trả đúng 4 trạng thái", () => {
    assert.deepEqual(getPostPasswordLoginDecision("active"), { ok: true });
    assert.equal(getPostPasswordLoginDecision("pending").status, 403);
    assert.equal(getPostPasswordLoginDecision("rejected").status, 403);
    assert.equal(getPostPasswordLoginDecision("locked").status, 403);
});

let failed = 0;
for (const { name, fn } of tests) {
    try {
        fn();
        console.log(`PASS ${name}`);
    } catch (error) {
        failed += 1;
        console.error(`FAIL ${name}`);
        console.error(error.stack);
    }
}

console.log(`summary ${tests.length - failed}/${tests.length} passed`);
if (failed > 0) process.exit(1);
