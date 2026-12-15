import { db } from "../config/db.js";

export const normalizePeriodMonth = (value) => {
    const raw = String(value || "").trim();
    return /^\d{4}-(0[1-9]|1[0-2])$/.test(raw) ? raw : null;
};

export const getPeriodMonthForDate = (dateValue) => {
    const raw = String(dateValue || "").slice(0, 7);
    return normalizePeriodMonth(raw);
};

export const getPeriod = async (periodMonth) => {
    const [rows] = await db.execute(
        `SELECT period_month, status, closed_by, closed_at, reopened_by, reopened_at, reopen_reason, note
           FROM attendance_periods WHERE period_month = ? LIMIT 1`,
        [periodMonth]
    );
    return rows[0] || { period_month: periodMonth, status: "open", closed_by: null, closed_at: null, reopened_by: null, reopened_at: null, reopen_reason: null, note: null };
};

export const isPeriodClosed = async (periodMonth) => {
    const period = await getPeriod(periodMonth);
    return period.status === "closed";
};

export const listPeriods = async (limit = 24) => {
    const [rows] = await db.execute(
        `SELECT period_month, status, closed_by, closed_at, reopened_by, reopened_at, reopen_reason, note
           FROM attendance_periods ORDER BY period_month DESC LIMIT ?`,
        [Number(limit)]
    );
    return rows;
};

export const closePeriod = async ({ periodMonth, actorUserId, note }) => {
    await db.execute(
        `INSERT INTO attendance_periods (period_month, status, closed_by, closed_at, note)
         VALUES (?, 'closed', ?, NOW(), ?)
         ON DUPLICATE KEY UPDATE
            status = 'closed',
            closed_by = VALUES(closed_by),
            closed_at = NOW(),
            reopened_by = NULL,
            reopened_at = NULL,
            reopen_reason = NULL,
            note = VALUES(note)`,
        [periodMonth, actorUserId || null, note || null]
    );
};

export const reopenPeriod = async ({ periodMonth, actorUserId, reason }) => {
    await db.execute(
        `INSERT INTO attendance_periods (period_month, status, reopened_by, reopened_at, reopen_reason)
         VALUES (?, 'open', ?, NOW(), ?)
         ON DUPLICATE KEY UPDATE
            status = 'open',
            reopened_by = VALUES(reopened_by),
            reopened_at = NOW(),
            reopen_reason = VALUES(reopen_reason)`,
        [periodMonth, actorUserId || null, reason]
    );
};

export const insertEditLog = async ({ entityType, entityId, action, actor, periodMonth, beforeData, afterData, reason }) => {
    await db.execute(
        `INSERT INTO attendance_edit_logs
            (entity_type, entity_id, action, actor_user_id, actor_username, actor_role, period_month, before_data, after_data, reason)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
            entityType,
            entityId == null ? null : String(entityId),
            action,
            actor?.id || null,
            actor?.username || null,
            actor?.role || null,
            periodMonth || null,
            beforeData ? JSON.stringify(beforeData) : null,
            afterData ? JSON.stringify(afterData) : null,
            reason || null
        ]
    );
};

export const listEditLogs = async ({ periodMonth = null, limit = 100 } = {}) => {
    const params = [];
    let where = "1=1";
    if (periodMonth) {
        where += " AND period_month = ?";
        params.push(periodMonth);
    }
    params.push(Number(limit));
    const [rows] = await db.execute(
        `SELECT id, entity_type, entity_id, action, actor_user_id, actor_username, actor_role,
                period_month, before_data, after_data, reason,
                DATE_FORMAT(created_at, '%Y-%m-%d %H:%i:%s') AS created_at
           FROM attendance_edit_logs
          WHERE ${where}
          ORDER BY id DESC
          LIMIT ?`,
        params
    );
    return rows;
};

export const savePendingDevicePayload = async ({ deviceId, sourceType, payload, reason, periodMonth }) => {
    await db.execute(
        `INSERT INTO attendance_device_pending_records (device_id, source_type, payload_json, reason, period_month)
         VALUES (?, ?, ?, ?, ?)`,
        [deviceId || null, sourceType, JSON.stringify(payload || {}), reason, periodMonth || null]
    );
};
