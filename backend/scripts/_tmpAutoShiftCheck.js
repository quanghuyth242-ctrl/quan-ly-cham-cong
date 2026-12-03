import { db } from "../config/db.js";
import { buildAutoPlan } from "../services/autoShiftAssignmentService.js";
import * as Model from "../models/ShiftAssignmentModel.js";

const [shifts] = await db.execute("SELECT id, shift_code FROM work_shifts WHERE status = 1 ORDER BY shift_code ASC");
const shiftIds = shifts.map((shift) => Number(shift.id));
const range = { startDate: "2027-01-04", endDate: "2027-01-10", mode: "rotate", shiftIds };
const plan = await buildAutoPlan(range);

const balance = {};
for (const item of plan.planned) {
    const dept = item.department || "(trống)";
    balance[dept] ??= {};
    balance[dept][item.shiftCode] = (balance[dept][item.shiftCode] || 0) + 1;
}

console.log(JSON.stringify({
    shifts: shifts.length,
    considered: plan.considered,
    planned: plan.planned.length,
    skipped: plan.skipped.length,
    summary: plan.summary,
    balance
}, null, 2));

if (plan.planned.length === 0) {
    await db.end();
    process.exit(0);
}

const result = await Model.createPlannedBatch(plan.planned.slice(0, 3).map((item) => ({
    employee_id: item.employeeId,
    shift_id: item.shiftId,
    start_date: range.startDate,
    end_date: range.endDate,
    note: "TEST_AUTO_SHIFT_ROLLBACK"
})));

const again = await buildAutoPlan(range);
const createdIds = new Set(result.created.map((row) => row.employeeId));
const stillPlanned = again.planned.filter((item) => createdIds.has(item.employeeId));
console.log(JSON.stringify({
    created: result.created.length,
    applySkipped: result.skipped,
    stillPlannedAfterSave: stillPlanned.length
}, null, 2));

const ids = result.created.map((row) => row.id);
if (ids.length) {
    await db.query(
        `DELETE FROM employee_shift_assignments WHERE id IN (${ids.map(() => "?").join(",")}) AND note = ?`,
        [...ids, "TEST_AUTO_SHIFT_ROLLBACK"]
    );
}
console.log("cleaned", ids.length);
await db.end();
