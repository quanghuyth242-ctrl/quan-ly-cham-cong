import * as RequestModel from "../models/requestModel.js";
import { db } from "../config/db.js";
import { assertPeriodsOpenForDates, PeriodClosedError } from "../services/attendancePeriodGuardService.js";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TYPES = new Set(["leave", "business_trip", "overtime", "explanation", "resignation"]);
const DAY_STATUS_TYPES = new Set(["leave", "business_trip", "overtime"]);

const normalizeDept = (value) => String(value || "").trim();

const parseId = (value) => {
    const n = Number(value);
    return Number.isSafeInteger(n) && n > 0 ? n : null;
};

const getViewerEmployee = async (req) => {
    const employeeId = req.session?.user?.employee_id;
    if (!employeeId) return null;
    const [rows] = await db.execute(
        `SELECT id, employee_code, full_name, department
           FROM employees WHERE id = ? LIMIT 1`,
        [employeeId]
    );
    if (!rows[0]) return null;
    return { ...rows[0], department: normalizeDept(rows[0].department) };
};

const getActiveManagerForDepartment = async (department, excludeEmployeeId = null) => {
    const params = [department];
    let exclude = "";
    if (excludeEmployeeId) {
        exclude = " AND e.id <> ?";
        params.push(excludeEmployeeId);
    }
    const [rows] = await db.execute(
        `SELECT u.id AS user_id, u.employee_id, e.full_name, e.department
           FROM users u
           JOIN employees e ON e.id = u.employee_id
          WHERE u.role = 'manager'
            AND u.status = 'active'
            AND e.is_active = 1
            AND TRIM(e.department) = ?${exclude}
          ORDER BY u.id ASC
          LIMIT 1`,
        params
    );
    return rows[0] || null;
};

const canViewAsManager = (viewerEmployee, request) => {
    const dept = normalizeDept(viewerEmployee?.department);
    return dept && normalizeDept(request.department) === dept;
};

const buildStats = (requests) => ({
    total: requests.length,
    pending: requests.filter((r) => ["pending", "pending_manager", "pending_hr"].includes(r.status)).length,
    approved: requests.filter((r) => r.status === "approved").length,
    rejected: requests.filter((r) => r.status === "rejected").length
});

export const index = async (req, res) => {
    try {
        const viewer = req.session.user;
        const viewerEmployee = await getViewerEmployee(req);
        let department = null;
        if (viewer.role === "manager") {
            department = normalizeDept(viewerEmployee?.department);
            if (!department) {
                return res.status(403).render("requests/index", {
                    user: viewer,
                    success: null,
                    error: "T?i kho?n tr??ng ph?ng ch?a c? ph?ng ban. Vui l?ng li?n h? qu?n tr? vi?n.",
                    activeTab: "list",
                    requests: [],
                    stats: buildStats([]),
                    viewerEmployee
                });
            }
        }

        const requests = await RequestModel.listRequests({ viewer, department });
        const activeTab = ["leave", "explanation", "list"].includes(req.query.tab) ? req.query.tab : "list";
        return res.render("requests/index", {
            user: viewer,
            success: req.query.success || null,
            error: req.query.error || null,
            activeTab,
            requests,
            stats: buildStats(requests),
            viewerEmployee
        });
    } catch (error) {
        console.error("L?i t?i danh s?ch ??n:", error);
        return res.status(500).render("requests/index", {
            user: req.session.user,
            success: null,
            error: "Kh?ng th? t?i danh s?ch ??n.",
            activeTab: "list",
            requests: [],
            stats: buildStats([]),
            viewerEmployee: null
        });
    }
};

const redirectList = (res, params, base = "/admin/requests") =>
    res.redirect(`${base}?${new URLSearchParams(params).toString()}`);

const validateCreate = ({ requestType, fromDate, toDate, reason }) => {
    const errors = [];
    if (!TYPES.has(requestType)) errors.push("Lo?i ??n kh?ng h?p l?.");
    if (!DATE_RE.test(fromDate) || !DATE_RE.test(toDate)) errors.push("Ng?y kh?ng h?p l?.");
    if (DATE_RE.test(fromDate) && DATE_RE.test(toDate) && fromDate > toDate) errors.push("T? ng?y ph?i tr??c ho?c b?ng ??n ng?y.");
    if (!reason || String(reason).trim().length < 5) errors.push("L? do ph?i c? ?t nh?t 5 k? t?.");
    return errors;
};

const eachDateInRange = (fromDate, toDate) => {
    const dates = [];
    const start = new Date(`${fromDate}T00:00:00Z`);
    const end = new Date(`${toDate}T00:00:00Z`);
    for (let d = new Date(start); d <= end; d = new Date(d.getTime() + 86400000)) {
        dates.push(d.toISOString().slice(0, 10));
    }
    return dates;
};

const applyApprovedRequestToAttendance = async (request, actor) => {
    if (!DAY_STATUS_TYPES.has(request.request_type)) {
        return { applied: false, reason: "request_type_not_mapped" };
    }

    const fromDate = String(request.from_date || "").slice(0, 10);
    const toDate = String(request.to_date || "").slice(0, 10);
    if (!DATE_RE.test(fromDate) || !DATE_RE.test(toDate)) {
        throw new Error("??n c? ng?y kh?ng h?p l?, kh?ng th? c?p nh?t b?ng c?ng.");
    }

    const dates = eachDateInRange(fromDate, toDate);
    if (dates.length === 0) return { applied: false, reason: "no_dates" };

    // T?n tr?ng k? c?ng ?? ch?t: t? ch?i n?u b?t k? ng?y n?o thu?c k? ?? ch?t.
    await assertPeriodsOpenForDates(dates);

    const connection = await db.getConnection();
    try {
        await connection.beginTransaction();
        for (const workDate of dates) {
            await connection.execute(
                `INSERT INTO attendance_day_statuses
                    (employee_id, work_date, status, note, updated_by, request_id)
                 VALUES (?, ?, ?, ?, ?, ?)
                 ON DUPLICATE KEY UPDATE
                    status = VALUES(status),
                    note = VALUES(note),
                    updated_by = VALUES(updated_by),
                    request_id = VALUES(request_id)`,
                [
                    request.employee_id,
                    workDate,
                    request.request_type,
                    request.reason || null,
                    actor?.username || null,
                    request.id
                ]
            );
        }
        await connection.commit();
        return { applied: true, days: dates.length };
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }
};

const createRequestInternal = async (req, res, requestType, base = "/admin/requests") => {
    try {
        const viewer = req.session.user;
        const viewerEmployee = await getViewerEmployee(req);
        if (!viewerEmployee) {
            return redirectList(res, { error: "T?i kho?n ch?a g?n nh?n vi?n, kh?ng th? t?o ??n.", tab: "list" }, base);
        }

        const fromDate = String(req.body.from_date || req.body.start_date || "").trim();
        const toDate = String(req.body.to_date || req.body.end_date || fromDate).trim();
        const reason = String(req.body.reason || "").trim().slice(0, 1000);
        const errors = validateCreate({ requestType, fromDate, toDate, reason });
        if (errors.length > 0) {
            return redirectList(res, { error: errors[0], tab: requestType === "explanation" ? "explanation" : "leave" }, base);
        }

        const dept = normalizeDept(viewerEmployee.department);
        let route = "hr_only";
        let routeNote = null;

        if (viewer.role === "manager") {
            route = "hr_only";
            routeNote = "??n c?a tr??ng ph?ng chuy?n th?ng HR.";
        } else if (viewer.role === "hr") {
            route = "hr_only";
            routeNote = "??n c?a HR c?n HR kh?c ho?c admin duy?t.";
        } else if (!dept) {
            route = "hr_only";
            routeNote = "Ph?ng ban ?? tr?ng, chuy?n th?ng HR.";
        } else {
            const manager = await getActiveManagerForDepartment(dept, viewerEmployee.id);
            if (manager) {
                route = "manager_then_hr";
                routeNote = `Chuy?n tr??ng ph?ng ph? tr?ch ph?ng ${dept} duy?t tr??c.`;
            } else {
                route = "hr_only";
                routeNote = `Ph?ng ${dept} kh?ng c? tr??ng ph?ng ?ang ho?t ??ng, chuy?n th?ng HR.`;
            }
        }

        const requestId = await RequestModel.createRequest({
            employeeId: viewerEmployee.id,
            requestType,
            fromDate,
            toDate,
            reason,
            route,
            routeNote,
            createdBy: viewer.username || null
        });
        await RequestModel.insertRequestLog({
            requestId,
            action: "created",
            actor: viewer,
            note: routeNote
        });

        return redirectList(res, { success: "?? t?o ??n v? chuy?n ??ng lu?ng duy?t.", tab: "list" }, base);
    } catch (error) {
        console.error("L?i t?o ??n:", error);
        return redirectList(res, { error: "Kh?ng th? t?o ??n. Vui l?ng th? l?i.", tab: "list" }, base);
    }
};

// D?ng chung cho lu?ng admin/manager/hr v? lu?ng nh?n vi?n (/requests).
export const createRequestFor = (req, res, requestType, base) =>
    createRequestInternal(req, res, requestType, base || "/admin/requests");

export const createLeave = async (req, res) => {
    const requestType = String(req.body.request_type || req.body.leave_type || "leave").trim();
    const normalized = requestType === "resignation" ? "resignation" : "leave";
    return createRequestInternal(req, res, normalized);
};

export const createExplanation = async (req, res) => createRequestInternal(req, res, "explanation");

const decide = async (req, res, decision) => {
    try {
        const viewer = req.session.user;
        const id = parseId(req.params.id);
        const note = String(req.body.note || "").trim().slice(0, 500);
        if (!id) return redirectList(res, { error: "??n kh?ng h?p l?.", tab: "list" });

        const request = await RequestModel.getRequestById(id);
        if (!request) return redirectList(res, { error: "Kh?ng t?m th?y ??n.", tab: "list" });

        // Kh?ng ai t? duy?t ??n c?a m?nh
        if (viewer.employee_id && Number(viewer.employee_id) === Number(request.employee_id)) {
            return res.status(403).send(`<!DOCTYPE html><html lang="vi"><head><meta charset="utf-8"><title>Kh?ng c? quy?n</title></head><body style="font-family:Inter,sans-serif;padding:40px;text-align:center"><h1>403 - Kh?ng ???c t? duy?t ??n c?a m?nh</h1><p><a href="/admin/requests?tab=list">Quay l?i</a></p></body></html>`);
        }

        if (request.status === "pending_manager") {
            if (viewer.role !== "manager" && viewer.role !== "admin") {
                return res.status(403).send(`<!DOCTYPE html><html lang="vi"><head><meta charset="utf-8"><title>Kh?ng c? quy?n</title></head><body style="font-family:Inter,sans-serif;padding:40px;text-align:center"><h1>403 - Kh?ng c? quy?n duy?t b??c n?y</h1><p><a href="/admin/requests?tab=list">Quay l?i</a></p></body></html>`);
            }
            if (viewer.role === "manager") {
                const viewerEmployee = await getViewerEmployee(req);
                if (!canViewAsManager(viewerEmployee, request)) {
                    return res.status(403).send(`<!DOCTYPE html><html lang="vi"><head><meta charset="utf-8"><title>Kh?ng c? quy?n</title></head><body style="font-family:Inter,sans-serif;padding:40px;text-align:center"><h1>403 - Tr??ng ph?ng ch? ???c duy?t ??n trong ph?ng m?nh</h1><p><a href="/admin/requests?tab=list">Quay l?i</a></p></body></html>`);
                }
            }
            // Admin c? quy?n duy?t thay b??c tr??ng ph?ng (?? ch?n t? duy?t ? tr?n).
            await RequestModel.markManagerDecision({ id, status: decision, note, userId: viewer.id });
            await RequestModel.insertRequestLog({ requestId: id, action: `manager_${decision}`, actor: viewer, note });
            const actorLabel = viewer.role === "admin" ? "Admin" : "Tr??ng ph?ng";
            return redirectList(res, { success: decision === "approved" ? `${actorLabel} ?? duy?t, ??n chuy?n sang HR.` : `${actorLabel} ?? t? ch?i ??n.`, tab: "list" });
        }

        if (request.status === "pending_hr") {
            if (!["hr", "admin"].includes(viewer.role)) {
                return res.status(403).send(`<!DOCTYPE html><html lang="vi"><head><meta charset="utf-8"><title>Kh?ng c? quy?n</title></head><body style="font-family:Inter,sans-serif;padding:40px;text-align:center"><h1>403 - Ch? HR ho?c admin m?i ???c duy?t b??c n?y</h1><p><a href="/admin/requests?tab=list">Quay l?i</a></p></body></html>`);
            }

            // T?n tr?ng k? ?? ch?t tr??c khi ghi nh?n duy?t cu?i (??n ?nh h??ng b?ng c?ng).
            if (decision === "approved" && DAY_STATUS_TYPES.has(request.request_type)) {
                try {
                    await applyApprovedRequestToAttendance(request, viewer);
                } catch (error) {
                    if (error instanceof PeriodClosedError || error?.code === "PERIOD_CLOSED") {
                        return redirectList(res, { error: error.message || "K? c?ng ?? ch?t, kh?ng th? c?p nh?t b?ng c?ng.", tab: "list" });
                    }
                    if (error?.code === "ER_NO_SUCH_TABLE") {
                        return redirectList(res, { error: "Thi?u b?ng attendance_day_statuses. Vui l?ng ch?y script kh?i t?o/migration tr??c.", tab: "list" });
                    }
                    throw error;
                }
            }

            // HR kh?ng t? duy?t ?? ch?n; HR kh?c ho?c admin ???c duy?t
            await RequestModel.markHrDecision({ id, status: decision, note, userId: viewer.id });
            await RequestModel.insertRequestLog({ requestId: id, action: `hr_${decision}`, actor: viewer, note });

            if (decision === "approved" && DAY_STATUS_TYPES.has(request.request_type)) {
                return redirectList(res, { success: "??n ?? ???c HR duy?t v? ?? c?p nh?t b?ng c?ng.", tab: "list" });
            }
            return redirectList(res, { success: decision === "approved" ? "??n ?? ???c HR duy?t." : "??n ?? b? t? ch?i ? b??c HR.", tab: "list" });
        }

        return redirectList(res, { error: "??n kh?ng ? tr?ng th?i ch? duy?t.", tab: "list" });
    } catch (error) {
        console.error("L?i duy?t ??n:", error);
        if (error instanceof PeriodClosedError || error?.code === "PERIOD_CLOSED") {
            return redirectList(res, { error: error.message || "K? c?ng ?? ch?t, kh?ng th? c?p nh?t b?ng c?ng.", tab: "list" });
        }
        return redirectList(res, { error: "Kh?ng th? c?p nh?t ??n.", tab: "list" });
    }
};

export const approve = async (req, res) => decide(req, res, "approved");
export const reject = async (req, res) => decide(req, res, "rejected");
