import crypto from "node:crypto";

export const QR_PREFIX = "CT1";
const MIN_SIGNATURE_BYTES = 16;
const MAX_TOKEN_LENGTH = 512;
const EMPLOYEE_ID_PATTERN = /^[1-9]\d*$/;

const toBase64Url = (buffer) => Buffer.from(buffer)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");

const fromBase64Url = (value) => {
    const normalized = String(value || "");
    if (!normalized || !/^[A-Za-z0-9_-]+$/.test(normalized)) {
        return null;
    }

    const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
    const buffer = Buffer.from(padded, "base64url");

    // Kiem tra round-trip de loai bo chuoi base64 khong hop le.
    if (toBase64Url(buffer) !== normalized) {
        return null;
    }

    return buffer;
};

export const buildQrPayload = (employeeId) => `${QR_PREFIX}:${String(employeeId)}`;

export const signQrPayload = (employeeId, secret) => {
    const key = String(secret || "");
    if (!key) {
        throw new Error("QR_SECRET is required");
    }

    return toBase64Url(
        crypto.createHmac("sha256", key).update(buildQrPayload(employeeId)).digest()
    );
};

export const createQrToken = (employeeId, secret) => {
    const normalizedId = String(employeeId ?? "").trim();
    if (!EMPLOYEE_ID_PATTERN.test(normalizedId)) {
        throw new Error("Invalid employee id");
    }

    return `${QR_PREFIX}.${normalizedId}.${signQrPayload(normalizedId, secret)}`;
};

export const getQrSecretState = ({ nodeEnv = process.env.NODE_ENV, secret = process.env.QR_SECRET } = {}) => {
    const normalizedSecret = String(secret || "").trim();
    const isProduction = String(nodeEnv || "").trim().toLowerCase() === "production";

    if (normalizedSecret) {
        return {
            enabled: true,
            source: "env",
            secret: normalizedSecret,
            warning: null
        };
    }

    if (isProduction) {
        return {
            enabled: false,
            source: "missing",
            secret: null,
            warning: "QR_SECRET chưa được cấu hình. Tính năng QR chấm công đã bị tắt ở môi trường production."
        };
    }

    return {
        enabled: true,
        source: "dev-fallback",
        secret: "dev-only-qr-secret-change-me",
        warning: "QR_SECRET chưa được cấu hình. Đang dùng secret chỉ dành cho môi trường phát triển."
    };
};

export const verifyQrToken = (token, secret) => {
    const raw = String(token ?? "").trim();

    if (!raw || raw.length > MAX_TOKEN_LENGTH) {
        return { valid: false, error: "INVALID_QR" };
    }

    const parts = raw.split(".");
    if (parts.length !== 3) {
        return { valid: false, error: "INVALID_QR" };
    }

    const [prefix, employeeIdPart, signaturePart] = parts;
    if (prefix !== QR_PREFIX || !EMPLOYEE_ID_PATTERN.test(employeeIdPart)) {
        return { valid: false, error: "INVALID_QR" };
    }

    const providedSignature = fromBase64Url(signaturePart);
    if (!providedSignature || providedSignature.length < MIN_SIGNATURE_BYTES) {
        return { valid: false, error: "INVALID_QR" };
    }

    const key = String(secret || "");
    if (!key) {
        return { valid: false, error: "QR_DISABLED" };
    }

    const expectedSignature = Buffer.from(signQrPayload(employeeIdPart, key), "base64url");
    if (expectedSignature.length !== providedSignature.length) {
        return { valid: false, error: "INVALID_QR" };
    }

    if (!crypto.timingSafeEqual(expectedSignature, providedSignature)) {
        return { valid: false, error: "INVALID_QR" };
    }

    return {
        valid: true,
        employeeId: Number(employeeIdPart),
        payload: buildQrPayload(employeeIdPart)
    };
};
