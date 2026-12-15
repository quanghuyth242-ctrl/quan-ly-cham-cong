-- Schema export (structure only, no data)
-- Database: quanlynhansu
-- Generated at: 2026-12-14T15:41:28.809Z

SET NAMES utf8mb4;
SET FOREIGN_KEY_CHECKS = 0;

-- ----------------------------
-- Table: attendance
-- ----------------------------
DROP TABLE IF EXISTS `attendance`;
CREATE TABLE `attendance` (
  `id` int NOT NULL AUTO_INCREMENT,
  `employee_id` int NOT NULL,
  `work_date` date NOT NULL,
  `check_in` datetime DEFAULT NULL,
  `check_out` datetime DEFAULT NULL,
  `status` varchar(50) DEFAULT 'present',
  `record_source` enum('manual','device') NOT NULL DEFAULT 'manual',
  `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  `check_in_latitude` decimal(10,7) DEFAULT NULL,
  `check_in_longitude` decimal(10,7) DEFAULT NULL,
  `check_in_accuracy_m` decimal(8,2) DEFAULT NULL,
  `check_in_distance_m` int unsigned DEFAULT NULL,
  `check_out_latitude` decimal(10,7) DEFAULT NULL,
  `check_out_longitude` decimal(10,7) DEFAULT NULL,
  `check_out_accuracy_m` decimal(8,2) DEFAULT NULL,
  `check_out_distance_m` int unsigned DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `employee_id` (`employee_id`,`work_date`),
  KEY `idx_attendance_work_date` (`work_date`),
  CONSTRAINT `attendance_ibfk_1` FOREIGN KEY (`employee_id`) REFERENCES `employees` (`id`)
) ENGINE=InnoDB AUTO_INCREMENT=174 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ----------------------------
-- Table: attendance_day_statuses
-- ----------------------------
DROP TABLE IF EXISTS `attendance_day_statuses`;
CREATE TABLE `attendance_day_statuses` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `employee_id` int NOT NULL,
  `work_date` date NOT NULL,
  `status` enum('leave','business_trip','overtime') NOT NULL,
  `note` varchar(500) DEFAULT NULL,
  `updated_by` varchar(100) DEFAULT NULL,
  `request_id` int DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_attendance_day_status_employee_date` (`employee_id`,`work_date`),
  KEY `idx_attendance_day_status_date_type` (`work_date`,`status`),
  KEY `idx_attendance_day_status_request` (`request_id`),
  CONSTRAINT `fk_attendance_day_status_employee` FOREIGN KEY (`employee_id`) REFERENCES `employees` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ----------------------------
-- Table: attendance_device_events
-- ----------------------------
DROP TABLE IF EXISTS `attendance_device_events`;
CREATE TABLE `attendance_device_events` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `device_id` int NOT NULL,
  `employee_id` int NOT NULL,
  `work_date` date NOT NULL,
  `punched_at` datetime NOT NULL,
  `direction` enum('in','out') NOT NULL,
  `event_fingerprint` char(64) NOT NULL,
  `received_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_attendance_device_event_fingerprint` (`device_id`,`event_fingerprint`),
  KEY `idx_attendance_device_events_employee_date` (`employee_id`,`work_date`),
  KEY `idx_attendance_device_events_device_received` (`device_id`,`received_at`)
) ENGINE=InnoDB AUTO_INCREMENT=11 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ----------------------------
-- Table: attendance_devices
-- ----------------------------
DROP TABLE IF EXISTS `attendance_devices`;
CREATE TABLE `attendance_devices` (
  `id` int NOT NULL AUTO_INCREMENT,
  `device_code` varchar(64) NOT NULL,
  `name` varchar(120) NOT NULL,
  `location` varchar(150) DEFAULT NULL,
  `server_url` varchar(255) DEFAULT NULL,
  `heartbeat_interval_seconds` int unsigned NOT NULL DEFAULT '60',
  `sync_mode` enum('events','records') NOT NULL DEFAULT 'events',
  `auto_sync_enabled` tinyint(1) NOT NULL DEFAULT '1',
  `sync_interval_minutes` int unsigned NOT NULL DEFAULT '5',
  `device_type` varchar(24) NOT NULL,
  `token_hash` char(64) NOT NULL,
  `last_seen_at` datetime(6) DEFAULT NULL,
  `last_sync_at` datetime(6) DEFAULT NULL,
  `last_sync_count` int unsigned NOT NULL DEFAULT '0',
  `is_active` tinyint(1) NOT NULL DEFAULT '1',
  `is_sample` tinyint(1) NOT NULL DEFAULT '0',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_attendance_devices_code` (`device_code`),
  KEY `idx_attendance_devices_active_last_seen` (`is_active`,`last_seen_at`)
) ENGINE=InnoDB AUTO_INCREMENT=12 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ----------------------------
-- Table: attendance_gps_settings
-- ----------------------------
DROP TABLE IF EXISTS `attendance_gps_settings`;
CREATE TABLE `attendance_gps_settings` (
  `id` tinyint unsigned NOT NULL,
  `latitude` decimal(10,7) DEFAULT NULL,
  `longitude` decimal(10,7) DEFAULT NULL,
  `radius_m` int unsigned NOT NULL DEFAULT '100',
  `updated_by` int DEFAULT NULL,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ----------------------------
-- Table: attendance_requests
-- ----------------------------
DROP TABLE IF EXISTS `attendance_requests`;
CREATE TABLE `attendance_requests` (
  `id` int NOT NULL AUTO_INCREMENT,
  `request_code` varchar(40) DEFAULT NULL,
  `employee_id` int NOT NULL,
  `request_type` enum('leave','business_trip','overtime','explanation','resignation') NOT NULL,
  `category` varchar(50) DEFAULT NULL,
  `from_date` date NOT NULL,
  `to_date` date NOT NULL,
  `reason` text NOT NULL,
  `destination` varchar(255) DEFAULT NULL,
  `overtime_start_time` time DEFAULT NULL,
  `overtime_end_time` time DEFAULT NULL,
  `status` enum('pending','pending_manager','pending_hr','awaiting_employee','approved','rejected','cancelled') NOT NULL DEFAULT 'pending_manager',
  `created_by` varchar(100) DEFAULT NULL,
  `reviewed_by` int DEFAULT NULL,
  `reviewed_at` datetime DEFAULT NULL,
  `review_note` varchar(500) DEFAULT NULL,
  `employee_response` enum('accepted','rejected') DEFAULT NULL,
  `employee_responded_at` datetime DEFAULT NULL,
  `employee_response_note` varchar(500) DEFAULT NULL,
  `manager_review_status` enum('pending','approved','rejected','skipped') DEFAULT NULL,
  `manager_reviewed_by` int DEFAULT NULL,
  `manager_reviewed_at` datetime DEFAULT NULL,
  `manager_note` varchar(500) DEFAULT NULL,
  `hr_review_status` enum('pending','approved','rejected','skipped') DEFAULT NULL,
  `hr_reviewed_by` int DEFAULT NULL,
  `hr_reviewed_at` datetime DEFAULT NULL,
  `hr_note` varchar(500) DEFAULT NULL,
  `route_note` varchar(500) DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_attendance_requests_code` (`request_code`),
  KEY `idx_attendance_requests_employee_dates` (`employee_id`,`from_date`,`to_date`),
  KEY `idx_attendance_requests_status` (`status`,`created_at`),
  CONSTRAINT `fk_attendance_request_employee` FOREIGN KEY (`employee_id`) REFERENCES `employees` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ----------------------------
-- Table: books
-- ----------------------------
DROP TABLE IF EXISTS `books`;
CREATE TABLE `books` (
  `id` int NOT NULL AUTO_INCREMENT,
  `name` varchar(255) NOT NULL,
  `price` decimal(10,2) DEFAULT NULL,
  `description` text NOT NULL,
  `image` varchar(255) NOT NULL,
  `author` varchar(255) NOT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB AUTO_INCREMENT=6 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ----------------------------
-- Table: departments
-- ----------------------------
DROP TABLE IF EXISTS `departments`;
CREATE TABLE `departments` (
  `id` int NOT NULL AUTO_INCREMENT,
  `department_name` varchar(100) NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_departments_name` (`department_name`)
) ENGINE=InnoDB AUTO_INCREMENT=7 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ----------------------------
-- Table: early_makeup_adjustments
-- ----------------------------
DROP TABLE IF EXISTS `early_makeup_adjustments`;
CREATE TABLE `early_makeup_adjustments` (
  `id` int NOT NULL AUTO_INCREMENT,
  `request_id` int NOT NULL,
  `employee_id` int NOT NULL,
  `work_date` date NOT NULL,
  `shift_id` int DEFAULT NULL,
  `early_minutes` int NOT NULL,
  `mode` enum('end_of_day','next_day_start') NOT NULL DEFAULT 'next_day_start',
  `original_end` time DEFAULT NULL,
  `adjusted_end` time DEFAULT NULL,
  `makeup_date` date DEFAULT NULL,
  `next_shift_id` int DEFAULT NULL,
  `original_start` time DEFAULT NULL,
  `adjusted_start` time DEFAULT NULL,
  `note` varchar(255) DEFAULT NULL,
  `created_by` varchar(100) DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_early_makeup_request` (`request_id`),
  KEY `idx_early_makeup_employee_date` (`employee_id`,`work_date`),
  KEY `idx_early_makeup_employee_makeup` (`employee_id`,`makeup_date`),
  CONSTRAINT `fk_early_makeup_employee` FOREIGN KEY (`employee_id`) REFERENCES `employees` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_early_makeup_request` FOREIGN KEY (`request_id`) REFERENCES `attendance_requests` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ----------------------------
-- Table: employee_annual_leave_quotas
-- ----------------------------
DROP TABLE IF EXISTS `employee_annual_leave_quotas`;
CREATE TABLE `employee_annual_leave_quotas` (
  `id` int NOT NULL AUTO_INCREMENT,
  `employee_id` int NOT NULL,
  `year` smallint NOT NULL,
  `entitled_days` decimal(5,1) NOT NULL DEFAULT '5.0',
  `note` varchar(255) DEFAULT NULL,
  `updated_by` varchar(100) DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_employee_annual_leave_quota` (`employee_id`,`year`),
  KEY `idx_employee_annual_leave_year` (`year`),
  CONSTRAINT `fk_annual_leave_quota_employee` FOREIGN KEY (`employee_id`) REFERENCES `employees` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ----------------------------
-- Table: employee_shift_assignments
-- ----------------------------
DROP TABLE IF EXISTS `employee_shift_assignments`;
CREATE TABLE `employee_shift_assignments` (
  `id` int NOT NULL AUTO_INCREMENT,
  `employee_id` int NOT NULL,
  `shift_id` int NOT NULL,
  `start_date` date NOT NULL,
  `end_date` date NOT NULL,
  `status` enum('active','cancelled') NOT NULL DEFAULT 'active',
  `note` varchar(255) DEFAULT NULL,
  `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_esa_employee_dates` (`employee_id`,`start_date`,`end_date`),
  KEY `idx_esa_shift` (`shift_id`),
  KEY `idx_esa_status` (`status`),
  CONSTRAINT `fk_esa_employee` FOREIGN KEY (`employee_id`) REFERENCES `employees` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `fk_esa_shift` FOREIGN KEY (`shift_id`) REFERENCES `work_shifts` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB AUTO_INCREMENT=319 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ----------------------------
-- Table: employees
-- ----------------------------
DROP TABLE IF EXISTS `employees`;
CREATE TABLE `employees` (
  `id` int NOT NULL AUTO_INCREMENT,
  `employee_code` varchar(50) NOT NULL,
  `full_name` varchar(150) NOT NULL,
  `email` varchar(150) DEFAULT NULL,
  `phone` varchar(20) DEFAULT NULL,
  `department` varchar(100) DEFAULT NULL,
  `position` varchar(100) DEFAULT NULL,
  `weekly_rest_weekday` tinyint DEFAULT NULL,
  `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  `is_active` tinyint(1) NOT NULL DEFAULT '1',
  `deactivated_at` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `employee_code` (`employee_code`),
  KEY `idx_employees_active_code` (`is_active`,`employee_code`)
) ENGINE=InnoDB AUTO_INCREMENT=36 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ----------------------------
-- Table: face_profiles
-- ----------------------------
DROP TABLE IF EXISTS `face_profiles`;
CREATE TABLE `face_profiles` (
  `id` int NOT NULL AUTO_INCREMENT,
  `employee_id` int NOT NULL,
  `face_embedding` longblob NOT NULL,
  `consent_at` datetime DEFAULT NULL,
  `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_face_profiles_employee` (`employee_id`),
  CONSTRAINT `fk_face_profiles_employee` FOREIGN KEY (`employee_id`) REFERENCES `employees` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB AUTO_INCREMENT=2 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ----------------------------
-- Table: late_makeup_adjustments
-- ----------------------------
DROP TABLE IF EXISTS `late_makeup_adjustments`;
CREATE TABLE `late_makeup_adjustments` (
  `id` int NOT NULL AUTO_INCREMENT,
  `request_id` int NOT NULL,
  `employee_id` int NOT NULL,
  `work_date` date NOT NULL,
  `shift_id` int DEFAULT NULL,
  `late_minutes` int NOT NULL,
  `original_end` time NOT NULL,
  `adjusted_end` time NOT NULL,
  `note` varchar(255) DEFAULT NULL,
  `created_by` varchar(100) DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_late_makeup_request` (`request_id`),
  KEY `idx_late_makeup_employee_date` (`employee_id`,`work_date`),
  KEY `idx_late_makeup_work_date` (`work_date`),
  CONSTRAINT `fk_late_makeup_employee` FOREIGN KEY (`employee_id`) REFERENCES `employees` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_late_makeup_request` FOREIGN KEY (`request_id`) REFERENCES `attendance_requests` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ----------------------------
-- Table: positions
-- ----------------------------
DROP TABLE IF EXISTS `positions`;
CREATE TABLE `positions` (
  `id` int NOT NULL AUTO_INCREMENT,
  `position_name` varchar(100) NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_positions_name` (`position_name`)
) ENGINE=InnoDB AUTO_INCREMENT=13 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ----------------------------
-- Table: shift_notifications
-- ----------------------------
DROP TABLE IF EXISTS `shift_notifications`;
CREATE TABLE `shift_notifications` (
  `id` int NOT NULL AUTO_INCREMENT,
  `employee_id` int NOT NULL,
  `batch_key` varchar(120) COLLATE utf8mb4_unicode_ci NOT NULL,
  `kind` varchar(30) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'new',
  `title` varchar(255) COLLATE utf8mb4_unicode_ci NOT NULL,
  `message` text COLLATE utf8mb4_unicode_ci NOT NULL,
  `shift_names` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `start_date` date DEFAULT NULL,
  `end_date` date DEFAULT NULL,
  `total_days` int NOT NULL DEFAULT '1',
  `href` varchar(255) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT '/requests/tracking',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `read_at` datetime DEFAULT NULL,
  `admin_read_at` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_shift_notification_batch` (`batch_key`,`employee_id`),
  KEY `idx_shift_notification_employee` (`employee_id`,`created_at`),
  KEY `idx_shift_notification_admin` (`created_at`,`admin_read_at`)
) ENGINE=InnoDB AUTO_INCREMENT=27 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ----------------------------
-- Table: shift_workdays
-- ----------------------------
DROP TABLE IF EXISTS `shift_workdays`;
CREATE TABLE `shift_workdays` (
  `id` int NOT NULL AUTO_INCREMENT,
  `shift_id` int NOT NULL,
  `weekday` tinyint NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `shift_id` (`shift_id`,`weekday`),
  CONSTRAINT `shift_workdays_ibfk_1` FOREIGN KEY (`shift_id`) REFERENCES `work_shifts` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB AUTO_INCREMENT=298 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ----------------------------
-- Table: users
-- ----------------------------
DROP TABLE IF EXISTS `users`;
CREATE TABLE `users` (
  `id` int NOT NULL AUTO_INCREMENT,
  `employee_id` int DEFAULT NULL,
  `username` varchar(100) NOT NULL,
  `password` varchar(255) NOT NULL,
  `role` enum('admin','manager','hr','employee') DEFAULT 'employee',
  `status` enum('active','pending','locked') DEFAULT 'active',
  `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `username` (`username`),
  UNIQUE KEY `employee_id` (`employee_id`),
  CONSTRAINT `users_ibfk_1` FOREIGN KEY (`employee_id`) REFERENCES `employees` (`id`)
) ENGINE=InnoDB AUTO_INCREMENT=2 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ----------------------------
-- Table: work_shifts
-- ----------------------------
DROP TABLE IF EXISTS `work_shifts`;
CREATE TABLE `work_shifts` (
  `id` int NOT NULL AUTO_INCREMENT,
  `shift_code` varchar(50) NOT NULL,
  `shift_name` varchar(100) NOT NULL,
  `morning_start` time NOT NULL,
  `morning_end` time NOT NULL,
  `afternoon_start` time NOT NULL,
  `afternoon_end` time NOT NULL,
  `status` tinyint DEFAULT '1',
  `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_work_shifts_code` (`shift_code`),
  KEY `idx_work_shifts_status` (`status`)
) ENGINE=InnoDB AUTO_INCREMENT=12 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;



-- ----------------------------
-- Table: attendance_periods
-- ----------------------------
DROP TABLE IF EXISTS `attendance_periods`;
CREATE TABLE `attendance_periods` (
  `id` int NOT NULL AUTO_INCREMENT,
  `period_month` char(7) NOT NULL,
  `status` enum('open','closed') NOT NULL DEFAULT 'open',
  `closed_by` int DEFAULT NULL,
  `closed_at` datetime DEFAULT NULL,
  `reopened_by` int DEFAULT NULL,
  `reopened_at` datetime DEFAULT NULL,
  `reopen_reason` varchar(500) DEFAULT NULL,
  `note` varchar(500) DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_attendance_periods_month` (`period_month`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ----------------------------
-- Table: attendance_edit_logs
-- ----------------------------
DROP TABLE IF EXISTS `attendance_edit_logs`;
CREATE TABLE `attendance_edit_logs` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `entity_type` varchar(50) NOT NULL,
  `entity_id` varchar(100) DEFAULT NULL,
  `action` varchar(50) NOT NULL,
  `actor_user_id` int DEFAULT NULL,
  `actor_username` varchar(100) DEFAULT NULL,
  `actor_role` varchar(20) DEFAULT NULL,
  `period_month` char(7) DEFAULT NULL,
  `before_data` json DEFAULT NULL,
  `after_data` json DEFAULT NULL,
  `reason` varchar(500) DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_attendance_edit_logs_period` (`period_month`,`created_at`),
  KEY `idx_attendance_edit_logs_entity` (`entity_type`,`entity_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ----------------------------
-- Table: attendance_request_logs
-- ----------------------------
DROP TABLE IF EXISTS `attendance_request_logs`;
CREATE TABLE `attendance_request_logs` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `request_id` int NOT NULL,
  `action` varchar(50) NOT NULL,
  `actor_user_id` int DEFAULT NULL,
  `actor_username` varchar(100) DEFAULT NULL,
  `actor_role` varchar(20) DEFAULT NULL,
  `note` varchar(500) DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_attendance_request_logs_request` (`request_id`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ----------------------------
-- Table: attendance_device_pending_records
-- ----------------------------
DROP TABLE IF EXISTS `attendance_device_pending_records`;
CREATE TABLE `attendance_device_pending_records` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `device_id` int DEFAULT NULL,
  `source_type` varchar(30) NOT NULL,
  `payload_json` json NOT NULL,
  `reason` varchar(500) DEFAULT NULL,
  `period_month` char(7) DEFAULT NULL,
  `status` enum('pending','processed','discarded') NOT NULL DEFAULT 'pending',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `processed_at` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_att_device_pending_period` (`period_month`,`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

SET FOREIGN_KEY_CHECKS = 1;
