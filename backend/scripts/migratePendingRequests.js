import "dotenv/config";
import { db } from "../config/db.js";

/**
 * Migration (MANUAL): chu?n h?a ??n c? tr?ng th?i 'pending' sang lu?ng duy?t m?i.
 *
 * KH?NG t? ch?y. Ch? ch?y khi b?n ?? x?c nh?n.
 *   Dry-run (m?c ??nh, kh?ng ghi DB):  node backend/scripts/migratePendingRequests.js
 *   ?p d?ng (ghi DB):                  node backend/scripts/migratePendingRequests.js --apply
 *
 * Quy t?c ?? xu?t (an to?n, kh?ng ?o?n ng??i duy?t c?):
 * - pending + request_type/explanation/...: gi? nguy?n d? li?u nghi?p v?, ch? ??i tr?ng th?i.
 * - N?u ??n c? manager_review_status ?? c? (d? li?u l?) -> b? qua.
 * - M?c ??nh chuy?n pending -> pending_hr (HR x? l? ti?p), v? kh?ng th? suy lu?n ch?c ch?n
 *   ??n c? ?? ???c tr??ng ph?ng duy?t hay ch?a.
 * - C? th? ch?n --to=pending_manager ?? chuy?n sang pending_manager (ch? d?ng khi b?n ch?c).
 *
 * Script c? log chi ti?t v? ch?y trong transaction khi --apply.
 */

const args = new Set(process.argv.slice(2));
const APPLY = args.has("--apply");
const toArg = process.argv.find((a) => a.startsWith("--to="));
const TARGET = toArg ? toArg.split("=")[1] : "pending_hr";

if (!['pending_hr','pending_manager'].includes(TARGET)) {
  console.error('Invalid --to value. Use pending_hr or pending_manager.');
  process.exit(1);
}

const main = async () => {
  const [rows] = await db.execute(
    `SELECT r.id, r.request_code, r.request_type, r.employee_id, r.status,
            r.manager_review_status, r.hr_review_status, r.from_date, r.to_date,
            r.created_at, e.employee_code, e.full_name, e.department
       FROM attendance_requests r
       LEFT JOIN employees e ON e.id = r.employee_id
      WHERE r.status = 'pending'
      ORDER BY r.id ASC`
  );

  console.log('Found pending requests:', rows.length);
  console.log('Target status:', TARGET);
  console.log('Mode:', APPLY ? 'APPLY (WILL WRITE)' : 'DRY-RUN (no changes)');

  for (const r of rows) {
    console.log('-', {
      id: r.id,
      code: r.request_code,
      type: r.request_type,
      employee: r.employee_code || r.employee_id,
      name: r.full_name,
      dept: r.department,
      from: r.from_date,
      to: r.to_date,
      status: r.status,
      manager_review_status: r.manager_review_status,
      hr_review_status: r.hr_review_status,
      created_at: r.created_at
    });
  }

  if (!APPLY) {
    console.log('\nDry-run only. No data changed.');
    console.log('To apply: node backend/scripts/migratePendingRequests.js --apply [--to=pending_hr|pending_manager]');
    await db.end();
    return;
  }

  if (rows.length === 0) {
    console.log('Nothing to migrate.');
    await db.end();
    return;
  }

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const ids = rows.map((r) => r.id);
    const placeholders = ids.map(() => '?').join(',');

    // Ch? c?p nh?t ??ng c?c row ?ang pending (idempotent guard).
    const [result] = await conn.execute(
      `UPDATE attendance_requests
          SET status = ?,
              manager_review_status = CASE
                  WHEN ? = 'pending_manager' THEN COALESCE(manager_review_status, 'pending')
                  ELSE COALESCE(manager_review_status, 'skipped')
              END,
              hr_review_status = COALESCE(hr_review_status, 'pending')
        WHERE status = 'pending' AND id IN (${placeholders})`,
      [TARGET, TARGET, ...ids]
    );

    console.log('Updated rows:', result.affectedRows);
    await conn.commit();
    console.log('Committed.');
  } catch (err) {
    await conn.rollback();
    console.error('Rolled back due to error:', err.message);
    process.exitCode = 1;
  } finally {
    conn.release();
    await db.end();
  }
};

main().catch(async (err) => {
  console.error(err);
  try { await db.end(); } catch {}
  process.exit(1);
});
