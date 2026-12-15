import * as ShiftAssignmentModel from "../models/ShiftAssignmentModel.js";
import * as WorkShiftModel from "../models/WorkShiftModel.js";
import * as ShiftScheduleService from "../services/shiftScheduleService.js";

const { WEEKDAY_LABELS } = ShiftScheduleService;

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const isValidDate = (value) => {
    if (!DATE_PATTERN.test(value)) return false;

    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
};

const redirectWith = (res, path, { success = null, error = null } = {}) => {
    const url = new URL(path, "http://localhost");
    if (success) url.searchParams.set("success", success);
    if (error) url.searchParams.set("error", error);
    res.redirect(`${url.pathname}${url.search}`);
};

// Chỉ cho phép quay lại chính trang phân ca để tránh open redirect.
const returnTarget = (req) => {
    const candidate = String(req.body?.return_to || req.query?.return_to || "").trim();
    if (!candidate.startsWith("/admin/shift-assignments")) return "/admin/shift-assignments";
    return candidate;
};

const parseId = (value) => {
    const id = Number(value);
    return Number.isInteger(id) && id > 0 ? id : null;
};

const validateAssignment = async (body, excludeId = null) => {
    const data = {
        employee_id: parseId(body.employee_id),
        shift_id: parseId(body.shift_id),
        start_date: String(body.start_date || "").trim(),
        end_date: String(body.end_date || "").trim(),
        note: String(body.note || "").trim().slice(0, 255)
    };

    const errors = [];

    if (!data.employee_id) {
        errors.push("Vui lòng chọn nhân viên cần phân ca.");
    }

    if (!data.shift_id) {
        errors.push("Vui lòng chọn ca làm việc.");
    }

    if (!data.start_date) {
        errors.push("Vui lòng chọn ngày bắt đầu áp dụng.");
    } else if (!isValidDate(data.start_date)) {
        errors.push("Ngày bắt đầu không hợp lệ.");
    }

    if (!data.end_date) {
        errors.push("Vui lòng chọn ngày kết thúc áp dụng.");
    } else if (!isValidDate(data.end_date)) {
        errors.push("Ngày kết thúc không hợp lệ.");
    }

    if (isValidDate(data.start_date) && isValidDate(data.end_date)
        && data.end_date < data.start_date) {
        errors.push("Ngày kết thúc phải lớn hơn hoặc bằng ngày bắt đầu.");
    }

    if (data.employee_id) {
        const employee = await ShiftAssignmentModel.findEmployeeById(data.employee_id);

        if (!employee) {
            errors.push("Nhân viên được chọn không tồn tại.");
        }
    }

    if (data.shift_id) {
        const shift = await WorkShiftModel.findById(data.shift_id);

        if (!shift) {
            errors.push("Ca làm việc được chọn không tồn tại.");
        } else if (shift.status !== 1) {
            errors.push(`Ca "${shift.shift_name}" đã ngừng hoạt động, không thể phân ca.`);
        }
    }

    if (errors.length === 0) {
        const conflict = await ShiftAssignmentModel.findConflict(
            data.employee_id,
            data.start_date,
            data.end_date,
            excludeId
        );

        if (conflict) {
            errors.push(
                `Nhân viên đã có phân ca "${conflict.shift_name}" trong khoảng ${conflict.start_date} - ${conflict.end_date}. Vui lòng chọn khoảng thời gian khác.`
            );
        }
    }

    return { data, errors };
};

const emptyViewData = (req, message) => ({
    user: req.session.user,
    assignments: [],
    employees: [],
    activeShifts: [],
    departments: [],
    stats: { activeAssignments: 0, cancelledAssignments: 0, assignedEmployees: 0 },
    filters: { search: "", department: "", shiftId: "", status: "active" },
    viewMode: "calendar",
    weekInfo: ShiftScheduleService.getWeekInfo(""),
    scheduleMatrix: { employees: [], days: [], matrix: {}, summary: {}, groupedAssignments: [] },
    groupedAssignments: [],
    syncRevision: "0",
    autoScheduleInfo: "",
    weekdayLabels: WEEKDAY_LABELS,
    success: null,
    error: message
});

export const index = async (req, res) => {
    try {
        const search = String(req.query.search || "").trim();
        const department = String(req.query.department || "").trim();
        const shiftId = parseId(req.query.shift_id);
        const allowedStatuses = ["", "active", "cancelled"];
        const status = allowedStatuses.includes(String(req.query.status))
            ? String(req.query.status)
            : "active";
        const viewMode = String(req.query.view) === "list" ? "list" : "calendar";
        const weekInfo = ShiftScheduleService.getWeekInfo(String(req.query.date || ""));

        const [assignments, employees, activeShifts, departments, stats, syncRevision] = await Promise.all([
            ShiftAssignmentModel.findAll({
                search,
                department,
                shiftId: shiftId || "",
                status
            }),
            ShiftAssignmentModel.getEmployeeOptions(),
            WorkShiftModel.findActive(),
            ShiftAssignmentModel.getDepartments(),
            ShiftAssignmentModel.getStats(),
            ShiftAssignmentModel.getSyncRevision()
        ]);

        const [calendarEmployees, calendarAssignments] = await Promise.all([
            ShiftAssignmentModel.getScheduleEmployees({ search, department }),
            ShiftAssignmentModel.findActiveForRange({
                startDate: weekInfo.weekStart,
                endDate: weekInfo.weekEnd
            })
        ]);

        const scheduleMatrix = ShiftScheduleService.buildScheduleMatrix({
            employees: calendarEmployees,
            assignments: calendarAssignments,
            days: weekInfo.days
        });

        const autoScheduleInfo = `Tuần ${weekInfo.weekStart.slice(5).replace("-", "/")} – ${weekInfo.weekEnd.slice(5).replace("-", "/")} · ${calendarEmployees.length} nhân viên · ${activeShifts.length} ca đang hoạt động`;

        res.render("assignments", {
            user: req.session.user,
            assignments,
            employees,
            activeShifts,
            departments,
            stats,
            filters: {
                search,
                department,
                shiftId: shiftId ? String(shiftId) : "",
                status
            },
            viewMode,
            weekInfo,
            scheduleMatrix,
            groupedAssignments: scheduleMatrix.groupedAssignments,
            syncRevision,
            autoScheduleInfo,
            weekdayLabels: WEEKDAY_LABELS,
            success: req.query.success || null,
            error: req.query.error || null
        });
    } catch (error) {
        console.log("Lỗi tải danh sách phân ca:", error);

        res.render("assignments", emptyViewData(req, "Không thể tải danh sách phân ca. Vui lòng thử lại."));
    }
};

export const create = async (req, res) => {
    try {
        const target = returnTarget(req);
        const isMulti = String(req.body.multi_employee_mode || "") === "1";
        const rawIds = isMulti
            ? (Array.isArray(req.body.employee_ids) ? req.body.employee_ids : [req.body.employee_ids].filter(Boolean))
            : [req.body.employee_id];
        const employeeIds = [...new Set(rawIds.map((value) => String(value).trim()).filter(Boolean))];

        if (employeeIds.length === 0) {
            return redirectWith(res, target, { error: "Vui lòng chọn ít nhất một nhân viên để phân ca." });
        }

        let created = 0;
        const skipped = [];
        const errors = [];

        for (const employeeId of employeeIds) {
            const { data, errors: rowErrors } = await validateAssignment({
                ...req.body,
                employee_id: employeeId
            });

            if (rowErrors.length > 0) {
                errors.push(...rowErrors);
                continue;
            }

            await ShiftAssignmentModel.create(data);
            created += 1;
        }

        if (created === 0) {
            return redirectWith(res, target, { error: errors.join(" ") || "Không thể lưu phân ca." });
        }

        const success = skipped.length > 0
            ? `Đã phân ca cho ${created} nhân viên.`
            : (created > 1 ? `Đã phân ca cho ${created} nhân viên.` : "Đã phân ca cho nhân viên.");

        redirectWith(res, target, { success });
    } catch (error) {
        console.log("Lỗi phân ca:", error);

        redirectWith(res, returnTarget(req), { error: "Không thể lưu phân ca. Vui lòng thử lại." });
    }
};

export const update = async (req, res) => {
    try {
        const target = returnTarget(req);
        const assignment = await ShiftAssignmentModel.findById(req.params.id);

        if (!assignment) {
            return redirectWith(res, target, { error: "Phân ca không tồn tại." });
        }

        const { data, errors } = await validateAssignment(req.body, assignment.id);

        if (errors.length > 0) {
            return redirectWith(res, target, { error: errors.join(" ") });
        }

        await ShiftAssignmentModel.update(assignment.id, data);

        redirectWith(res, target, { success: "Đã cập nhật phân ca." });
    } catch (error) {
        console.log("Lỗi cập nhật phân ca:", error);

        redirectWith(res, returnTarget(req), { error: "Không thể cập nhật phân ca. Vui lòng thử lại." });
    }
};

export const cancel = async (req, res) => {
    try {
        const target = returnTarget(req);
        const assignment = await ShiftAssignmentModel.findById(req.params.id);

        if (!assignment) {
            return redirectWith(res, target, { error: "Phân ca không tồn tại." });
        }

        if (assignment.status === "cancelled") {
            return redirectWith(res, target, { error: "Phân ca này đã được hủy trước đó." });
        }

        await ShiftAssignmentModel.cancel(assignment.id);

        redirectWith(res, target, { success: `Đã hủy phân ca của "${assignment.full_name}".` });
    } catch (error) {
        console.log("Lỗi hủy phân ca:", error);

        redirectWith(res, returnTarget(req), { error: "Không thể hủy phân ca. Vui lòng thử lại." });
    }
};

// Đổi ca từ một ngày hiệu lực: lịch cũ được giữ nguyên đến ngày liền trước.
export const adjust = async (req, res) => {
    try {
        const target = returnTarget(req);
        const assignment = await ShiftAssignmentModel.findById(req.params.id);
        if (!assignment) {
            return redirectWith(res, target, { error: "Phân ca không tồn tại." });
        }

        const effectiveDate = String(req.body.effective_date || "").trim();
        const shiftId = parseId(req.body.shift_id);
        const note = String(req.body.note || "").trim().slice(0, 255);
        const errors = [];

        if (!isValidDate(effectiveDate)) {
            errors.push("Ngày hiệu lực không hợp lệ.");
        } else if (effectiveDate < assignment.start_date || effectiveDate > assignment.end_date) {
            errors.push("Ngày hiệu lực phải nằm trong khoảng lịch đang áp dụng.");
        }

        if (!shiftId) {
            errors.push("Vui lòng chọn ca làm việc mới.");
        } else {
            const shift = await WorkShiftModel.findById(shiftId);
            if (!shift || shift.status !== 1) {
                errors.push("Ca làm việc mới không hợp lệ hoặc đã ngừng hoạt động.");
            }
        }

        if (errors.length === 0) {
            const conflict = await ShiftAssignmentModel.findConflict(
                assignment.employee_id,
                effectiveDate,
                assignment.end_date,
                assignment.id
            );
            if (conflict) {
                errors.push(`Đã có phân ca "${conflict.shift_name}" trong khoảng ${conflict.start_date} - ${conflict.end_date}.`);
            }
        }

        if (errors.length > 0) {
            return redirectWith(res, target, { error: errors.join(" ") });
        }

        if (effectiveDate > assignment.start_date) {
            const previous = ShiftScheduleService.addDays(ShiftScheduleService.parseDate(effectiveDate), -1);
            await ShiftAssignmentModel.setEndDate(assignment.id, ShiftScheduleService.formatDate(previous));
        } else {
            await ShiftAssignmentModel.cancel(assignment.id);
        }

        await ShiftAssignmentModel.create({
            employee_id: assignment.employee_id,
            shift_id: shiftId,
            start_date: effectiveDate,
            end_date: assignment.end_date,
            note: note || `Điều chỉnh ca từ ${effectiveDate}`
        });

        redirectWith(res, target, { success: `Đã điều chỉnh ca của "${assignment.full_name}" từ ngày ${effectiveDate}.` });
    } catch (error) {
        console.log("Lỗi điều chỉnh ca:", error);

        redirectWith(res, returnTarget(req), { error: "Không thể điều chỉnh ca. Vui lòng thử lại." });
    }
};

// API nhẹ để tự động đồng bộ các tab đang mở.
export const syncState = async (req, res) => {
    try {
        res.json({ revision: await ShiftAssignmentModel.getSyncRevision() });
    } catch (error) {
        console.log("Lỗi đồng bộ lịch phân ca:", error);
        res.status(500).json({ error: "Không thể kiểm tra cập nhật lịch phân ca." });
    }
};

export const employeeCalendar = async (req, res) => {
    try {
        const employeeId = parseId(req.query.employee_id);
        if (!employeeId) {
            return res.status(400).json({ error: "Nhân viên không hợp lệ." });
        }

        const employee = await ShiftAssignmentModel.findEmployeeById(employeeId);
        if (!employee) {
            return res.status(404).json({ error: "Không tìm thấy nhân viên." });
        }

        const assignments = await ShiftAssignmentModel.findActiveByEmployee(employeeId);
        const calendar = ShiftScheduleService.buildMonthCalendar({
            employee: {
                ...employee,
                weeklyRestWeekday: employee.weekly_rest_weekday || 7
            },
            assignments,
            month: String(req.query.month || "").slice(0, 7)
        });

        res.json(calendar);
    } catch (error) {
        console.log("Lỗi tải lịch nhân viên:", error);
        res.status(500).json({ error: "Không thể tải lịch nhân viên." });
    }
};

const autoPlanFromRequest = async (body) => {
    const startDate = String(body.start_date || "").trim();
    const endDate = String(body.end_date || "").trim();
    const department = String(body.department || "").trim();
    const mode = String(body.mode) === "same" ? "same" : "rotate";
    const rawShiftIds = Array.isArray(body.shift_ids)
        ? body.shift_ids
        : (body.shift_ids ? [body.shift_ids] : []);
    const shiftIds = rawShiftIds.map((value) => String(value)).filter(Boolean);

    const [employees, shifts, assignments] = await Promise.all([
        ShiftAssignmentModel.getEmployeeOptions(),
        WorkShiftModel.findActive(),
        ShiftAssignmentModel.findActiveForRange({ startDate, endDate })
    ]);

    return ShiftScheduleService.buildAutoPlan({
        employees,
        shifts,
        assignments,
        startDate,
        endDate,
        department,
        shiftIds,
        mode
    });
};

export const autoPreview = async (req, res) => {
    try {
        const plan = await autoPlanFromRequest(req.body);
        if (plan.error) return res.status(400).json(plan);
        res.json(plan);
    } catch (error) {
        console.log("Lỗi xem trước phân ca tự động:", error);
        res.status(500).json({ error: "Không thể xem trước phân ca tự động." });
    }
};

export const autoApply = async (req, res) => {
    try {
        const plan = await autoPlanFromRequest(req.body);
        if (plan.error) return res.status(400).json(plan);

        const groups = ShiftScheduleService.groupPlanForCreate(plan.items);
        let created = 0;
        let skipped = 0;

        for (const group of groups) {
            const conflict = await ShiftAssignmentModel.findConflict(
                group.employee_id,
                group.start_date,
                group.end_date
            );
            if (conflict) {
                skipped += 1;
                continue;
            }

            await ShiftAssignmentModel.create(group);
            created += 1;
        }

        res.json({
            success: true,
            created,
            skipped,
            revision: await ShiftAssignmentModel.getSyncRevision(),
            message: `Đã phân ca tự động ${created} lịch${skipped > 0 ? `, bỏ qua ${skipped} lịch trùng` : ""}.`
        });
    } catch (error) {
        console.log("Lỗi áp dụng phân ca tự động:", error);
        res.status(500).json({ error: "Không thể áp dụng phân ca tự động." });
    }
};
