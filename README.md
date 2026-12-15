# Quản lý chấm công (WECON)

Ứng dụng web quản lý chấm công nội bộ dùng **Node.js (ES modules) + Express 5 + EJS + MySQL (mysql2/promise) + express-session**.

## 1. Yêu cầu

- Node.js 18+ (khuyến nghị bản LTS mới)
- MySQL 8+
- npm

## 2. Cài đặt

```bash
npm install
```

## 3. Cấu hình môi trường

Ứng dụng đọc cấu hình từ biến môi trường (hỗ trợ `.env` qua `dotenv`).

- Sao chép `.env.example` thành `.env` và điền giá trị phù hợp.
- **Bắt buộc đặt `SESSION_SECRET`** (chuỗi ngẫu nhiên dài). Ở môi trường production, thiếu `SESSION_SECRET` sẽ khiến ứng dụng dừng khởi động.
- Không commit `.env` / thông tin mật khẩu thật.

Các biến chính:

- `PORT` (mặc định 3000)
- `SESSION_SECRET`
- `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`

## 4. Khởi tạo schema

File cấu trúc (chỉ schema, **không có dữ liệu**) nằm tại:

- `backend/sql/schema.sql`

Tạo database và import schema (ví dụ bằng MySQL CLI):

```bash
mysql -u root -p -e "CREATE DATABASE IF NOT EXISTS quanlynhansu CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;"
mysql -u root -p quanlynhansu < backend/sql/schema.sql
```

Nếu cần bổ sung bảng/module trong môi trường trống, project có sẵn script khởi tạo (chỉ chạy khi cần):

```bash
npm run init:shift-module
npm run init:device-module
npm run init:employee-status
npm run init:face-profiles
npm run init:attendance-indexes
```

### Module phân quyền / duyệt đơn / kỳ công

Script migration riêng (**chỉ chạy sau khi đã sao lưu DB và được xác nhận**):

```bash
npm run init:approval-period-roles
```

Script sẽ:
- mở rộng `users.role` thành `admin | manager | hr | employee` (giữ nguyên dữ liệu cũ);
- bổ sung cột duyệt cho `attendance_requests` (`manager_*`, `hr_*`, `route_note`) và mở rộng `status`;
- tạo các bảng `attendance_periods`, `attendance_edit_logs`, `attendance_request_logs`, `attendance_device_pending_records` (nếu chưa có).

> Script in sẵn lệnh `mysqldump` để sao lưu và hướng dẫn rollback ở đầu file.

### Dữ liệu đơn cũ trạng thái `pending` (migration thủ công)

Có script chuyển đổi: `backend/scripts/migratePendingRequests.js`.

- **Mặc định dry-run (không ghi DB):**
  ```bash
  node backend/scripts/migratePendingRequests.js
  ```
- **Chỉ áp dụng khi đã xác nhận:**
  ```bash
  node backend/scripts/migratePendingRequests.js --apply
  ```
- Mặc định chuyển `pending` -> `pending_hr` (an toàn, không đoán duyệt trưởng phòng cũ). Có thể dùng `--to=pending_manager` khi bạn chắc chắn.

## 5. Tạo tài khoản admin

Chỉnh thông tin trong `backend/createAdmin.js` (username/password) rồi chạy:

```bash
node backend/createAdmin.js
```

Script sẽ tạo tài khoản admin (hash mật khẩu bằng bcryptjs). Đổi mật khẩu mặc định ngay sau khi tạo.

## 6. Chạy ứng dụng

Chế độ phát triển:

```bash
npm run dev
```

Chạy thường:

```bash
npm start
```

Mặc định ứng dụng chạy tại: `http://localhost:3000` (hoặc theo `PORT`).

## 7. Đăng nhập & phân quyền

- Vai trò: `admin`, `manager` (trưởng phòng), `hr`, `employee`.
- `GET /` và `GET /home`: trang tổng quan.
  - `admin`: xem tổng quan toàn công ty.
  - Các vai trò khác: chỉ xem dữ liệu của chính mình (lọc theo `employee_id` trong session), không gọi dữ liệu toàn công ty.
- Các route `/admin/*` được bảo vệ theo vai trò ở server (`requireAdmin` / `requireRoles`).
- `/requests`: trang đơn của nhân viên; mọi truy vấn gắn với `employee_id` trong session, không nhận `employee_id` từ client.
- Đăng nhập có giới hạn số lần sai (rate limit đơn giản, in-memory). Đăng xuất chỉ hỗ trợ POST (kiểm tra same-origin).

### Luồng duyệt đơn

- Nhân viên -> Trưởng phòng -> HR.
- Nếu phòng của nhân viên không có trưởng phòng đang hoạt động, hoặc nhân viên không có phòng ban: đơn đi thẳng HR và lý do được ghi vào lịch sử.
- Đơn của trưởng phòng đi thẳng HR. Đơn của HR cần HR khác hoặc admin duyệt.
- Trưởng phòng chỉ duyệt đơn của nhân viên trong cùng phòng (`employees.department`, đã `TRIM`); không ai tự duyệt đơn của mình.
- Admin có quyền duyệt ở cả hai bước (trừ đơn của chính mình); mọi quyết định ghi rõ actor/role trong lịch sử.
- Khi HR/admin duyệt cuối (`approved`) cho đơn `leave/business_trip/overtime`, hệ thống cập nhật `attendance_day_statuses` theo khoảng ngày của đơn. **Nếu kỳ công đã chốt** thì từ chối và không cập nhật.

### Kỳ công

- Kỳ tính theo tháng (`YYYY-MM`). HR/Admin chốt kỳ; **chỉ admin** mở khóa và phải nhập lý do.
- Không chốt được nếu kỳ còn đơn chờ duyệt.
- Khi kỳ đã chốt, các thao tác thay đổi bảng công bị chặn (thủ công, chấm công, sync thiết bị). Dữ liệu thô từ máy chấm công vẫn được lưu vào `attendance_device_pending_records` để xử lý sau.
- Lịch sử chốt/mở khóa và chỉnh sửa ghi trong `attendance_edit_logs`; lịch sử đơn trong `attendance_request_logs`.

## 8. Cấu trúc thư mục chính

```text
backend/
  app.js                 # Khởi tạo Express, mount router, phân quyền tổng quan
  config/db.js           # Kết nối MySQL (mysql2/promise pool)
  controllers/           # Xử lý request
  middlewares/           # Kiểm tra đăng nhập/quyền
  models/                # Truy vấn MySQL
  routers/               # Định nghĩa route
  services/              # Nghiệp vụ dùng chung
  scripts/               # Script init/seed/migration
  sql/schema.sql         # Schema (không có dữ liệu)
frontend/
  views/                 # EJS templates
  public/                # Static assets
```

## 9. Dữ liệu mẫu (tuỳ chọn)

```bash
npm run seed:employees
npm run seed:shifts
npm run seed:attendance
npm run seed:devices
```

Chỉ chạy seed trên môi trường phát triển.

## 10. Ghi chú

- Thay đổi schema/database nên thực hiện bằng script riêng và kiểm tra trước trên môi trường thử.
- `schema.sql` là schema cấu trúc (không gồm dữ liệu). Cần giữ đồng bộ với code; khi lệch, ưu tiên chạy script init/migration tương ứng hoặc regenerate từ DB đã migrate.
- Không chạy script migration khi chưa được xác nhận. Không commit `.env`.
