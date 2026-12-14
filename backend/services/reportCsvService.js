/**
 * Dịch vụ dựng nội dung CSV dùng chung cho mục "Báo cáo & Thống kê".
 *
 * Mọi báo cáo đều được dựng thành mảng hai chiều (dòng × cột) rồi chuyển
 * sang CSV UTF-8 kèm BOM để Excel hiển thị đúng tiếng Việt.
 */

const STATUS_LABELS = {
    present: "Đúng giờ",
    late: "Đi muộn",
    absent: "Vắng mặt",
    early_leave: "Về sớm"
};

/**
 * Nhóm báo cáo hiển thị trên trang xuất báo cáo.
 * `type` là giá trị gửi xuống endpoint tải file.
 */
export const REPORT_GROUPS = [
    {
        key: "attendance",
        label: "Báo cáo chấm công",
        description: "Dữ liệu chấm công thô và tổng hợp theo từng nhân viên trong khoảng ngày đã chọn.",
        icon: "table_chart",
        tone: "blue",
        variants: [
            {
                type: "attendance-detail",
                label: "Chi tiết lượt chấm công",
                description: "Từng lượt chấm công kèm giờ vào/ra, GPS, khoảng cách và trạng thái.",
                icon: "receipt_long"
            },
            {
                type: "attendance-summary",
                label: "Tổng hợp theo nhân viên",
                description: "Số lượt, đúng giờ, đi muộn, vắng mặt, về sớm, tổng giờ và tỷ lệ đi làm.",
                icon: "group"
            }
        ]
    },
    {
        key: "daily",
        label: "Báo cáo chấm công theo ngày",
        description: "Diễn biến chấm công của từng ngày trong khoảng đã chọn, kèm chi tiết trạng thái của từng nhân viên.",
        icon: "calendar_view_day",
        tone: "sky",
        variants: [
            {
                type: "daily-summary",
                label: "Tổng hợp theo ngày",
                description: "Ngày công theo lịch, đi làm, đúng giờ, đi muộn, về sớm, nghỉ phép, công tác và vắng của từng ngày.",
                icon: "summarize"
            },
            {
                type: "daily-detail",
                label: "Chi tiết theo nhân viên",
                description: "Từng ngày công kèm nhân viên, ca, giờ vào/ra, trạng thái, số phút muộn/sớm và ghi chú.",
                icon: "list_alt"
            }
        ]
    },
    {
        key: "period",
        label: "Báo cáo chấm công theo tuần/tháng",
        description: "Tổng hợp chấm công theo từng tuần hoặc từng tháng, kèm chi tiết nhân viên trong từng kỳ.",
        icon: "date_range",
        tone: "teal",
        variants: [
            {
                type: "period-month-summary",
                label: "Tổng hợp theo tháng",
                description: "Ngày công theo lịch, đi làm, đúng giờ, đi muộn, về sớm, nghỉ phép, công tác và vắng của từng tháng.",
                icon: "calendar_month"
            },
            {
                type: "period-month-detail",
                label: "Chi tiết theo nhân viên (tháng)",
                description: "Từng nhân viên trong mỗi tháng kèm ngày công, đi làm, muộn/sớm và vắng.",
                icon: "list_alt"
            },
            {
                type: "period-week-summary",
                label: "Tổng hợp theo tuần",
                description: "Ngày công theo lịch, đi làm, đúng giờ, đi muộn, về sớm, nghỉ phép, công tác và vắng của từng tuần.",
                icon: "date_range"
            },
            {
                type: "period-week-detail",
                label: "Chi tiết theo nhân viên (tuần)",
                description: "Từng nhân viên trong mỗi tuần kèm ngày công, đi làm, muộn/sớm và vắng.",
                icon: "view_week"
            }
        ]
    },
    {
        key: "rate",
        label: "Thống kê tỷ lệ đi làm",
        description: "Tỷ lệ đi làm thực tế trên ngày công theo lịch, tách riêng nghỉ có phép và vắng không phép.",
        icon: "percent",
        tone: "cyan",
        variants: [
            {
                type: "rate-department",
                label: "Tỷ lệ theo phòng ban",
                description: "Ngày công theo lịch, đi làm, nghỉ có phép, vắng và tỷ lệ đi làm từng phòng ban.",
                icon: "apartment"
            },
            {
                type: "rate-employee",
                label: "Chi tiết theo nhân viên",
                description: "Từng nhân viên kèm ngày công, đi làm, nghỉ có phép, vắng và tỷ lệ đi làm.",
                icon: "badge"
            }
        ]
    },
    {
        key: "diligence",
        label: "Thống kê chuyên cần",
        description: "Điểm chuyên cần và xếp loại của nhân viên theo ngày công, đi muộn, về sớm.",
        icon: "workspace_premium",
        tone: "emerald",
        variants: [
            {
                type: "diligence",
                label: "Bảng chuyên cần",
                description: "Ngày công theo lịch, ngày đi làm, nghỉ có phép, vắng, điểm và xếp loại.",
                icon: "workspace_premium"
            }
        ]
    },
    {
        key: "late-early",
        label: "Thống kê đi muộn / về sớm",
        description: "Số lượt, số phút đi muộn và về sớm của từng nhân viên, kèm phần đã bù giờ.",
        icon: "schedule",
        tone: "orange",
        variants: [
            {
                type: "late-early-summary",
                label: "Tổng hợp theo nhân viên",
                description: "Ngày đi làm, lượt muộn/sớm, tỷ lệ vi phạm, tổng phút và phần đã bù theo nhân viên.",
                icon: "summarize"
            },
            {
                type: "late-early-detail",
                label: "Chi tiết theo ngày",
                description: "Từng ngày đi muộn hoặc về sớm kèm giờ vào/ra, giờ ca và trạng thái bù.",
                icon: "list_alt"
            }
        ]
    },
    {
        key: "absence",
        label: "Thống kê vắng mặt",
        description: "Ngày vắng có phép, không phép, công tác và lý do nghỉ của từng nhân viên.",
        icon: "event_busy",
        tone: "red",
        variants: [
            {
                type: "absence-summary",
                label: "Tổng hợp vắng mặt",
                description: "Ngày có trạng thái, đi làm, nghỉ có phép, không phép, công tác và tỷ lệ vắng.",
                icon: "summarize"
            },
            {
                type: "absence-detail",
                label: "Chi tiết ngày vắng",
                description: "Từng ngày vắng kèm loại vắng, mã đơn, ca, giờ vào và ghi chú.",
                icon: "event_note"
            }
        ]
    },
    {
        key: "leave",
        label: "Thống kê ngày nghỉ phép",
        description: "Số ngày nghỉ phép năm, nghỉ ốm, việc riêng và không lương của từng nhân viên trong khoảng ngày đã chọn.",
        icon: "beach_access",
        tone: "cyan",
        variants: [
            {
                type: "leave-summary",
                label: "Tổng hợp ngày nghỉ phép",
                description: "Tổng ngày nghỉ, số đơn, số ngày theo từng loại phép và xu hướng so với kỳ trước theo nhân viên.",
                icon: "summarize"
            },
            {
                type: "leave-detail",
                label: "Chi tiết ngày nghỉ phép",
                description: "Từng ngày nghỉ kèm loại phép, mã đơn, khoảng nghỉ và lý do.",
                icon: "event_note"
            }
        ]
    },
    {
        key: "headcount",
        label: "Thống kê số lượng nhân viên",
        description: "Số lượng nhân viên theo phòng ban, chức vụ, trạng thái và thâm niên trong khoảng thời gian đã chọn.",
        icon: "groups",
        tone: "violet",
        variants: [
            {
                type: "headcount-department",
                label: "Tổng hợp theo phòng ban",
                description: "Tổng nhân viên, đang làm, đã nghỉ, mới vào, nghỉ việc và tỷ trọng từng phòng ban.",
                icon: "apartment"
            },
            {
                type: "headcount-employee",
                label: "Danh sách nhân viên",
                description: "Từng nhân viên kèm phòng ban, chức vụ, trạng thái, ngày tạo hồ sơ và thâm niên.",
                icon: "badge"
            }
        ]
    }
];

export const REPORT_TYPES = new Set(
    REPORT_GROUPS.flatMap((group) => group.variants.map((variant) => variant.type))
);

const csvCell = (value) => `"${String(value ?? "").replace(/"/g, '""')}"`;

/**
 * Chuyển mảng dòng thành nội dung CSV có BOM.
 * @param {Array<Array<unknown>>} rows
 * @returns {string}
 */
export const buildCsv = (rows) => "\uFEFF" + rows
    .map((row) => row.map(csvCell).join(","))
    .join("\r\n");

/**
 * Gửi file CSV về trình duyệt.
 * @param {import("express").Response} res
 * @param {{ filename: string, rows: Array<Array<unknown>> }} options
 */
export const sendCsvResponse = (res, { filename, rows }) => {
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    return res.send(buildCsv(rows));
};

const gpsPair = (latitude, longitude) => (
    latitude !== null && latitude !== undefined
        && longitude !== null && longitude !== undefined
        ? `${latitude}, ${longitude}`
        : ""
);

export const buildAttendanceDetailRows = (rows) => [
    [
        "Mã nhân viên",
        "Nhân viên",
        "Phòng ban",
        "Ngày",
        "Giờ vào",
        "Giờ ra",
        "GPS vào (vĩ độ, kinh độ)",
        "Độ chính xác GPS vào (m)",
        "Khoảng cách vào (m)",
        "GPS ra (vĩ độ, kinh độ)",
        "Độ chính xác GPS ra (m)",
        "Khoảng cách ra (m)",
        "Trạng thái"
    ],
    ...rows.map((row) => [
        row.employee_code || "",
        row.full_name || "",
        row.department || "",
        row.work_date,
        row.check_in || "",
        row.check_out || "",
        gpsPair(row.check_in_latitude, row.check_in_longitude),
        row.check_in_accuracy_m ?? "",
        row.check_in_distance_m ?? "",
        gpsPair(row.check_out_latitude, row.check_out_longitude),
        row.check_out_accuracy_m ?? "",
        row.check_out_distance_m ?? "",
        STATUS_LABELS[row.status] || row.status || ""
    ])
];

export const buildAttendanceSummaryRows = (rows) => [
    [
        "Mã nhân viên",
        "Nhân viên",
        "Phòng ban",
        "Tổng lượt ghi nhận",
        "Đúng giờ",
        "Đi muộn",
        "Vắng mặt",
        "Về sớm",
        "Lượt bù về sớm",
        "Phút bù về sớm",
        "Tổng giờ",
        "Tỷ lệ đi làm (%)"
    ],
    ...rows.map((row) => [
        row.employee_code || "",
        row.full_name || "",
        row.department || "",
        row.total_records,
        row.present,
        row.late,
        row.absent,
        row.early_leave,
        row.early_makeup,
        row.early_makeup_minutes,
        row.total_hours,
        row.attendance_rate
    ])
];

export const buildAttendanceRateDepartmentRows = (report) => [
    [
        "Phòng ban",
        "Tổng nhân viên",
        "Nhân viên có lịch",
        "Ngày công theo lịch",
        "Ngày đi làm",
        "Nghỉ có phép",
        "Vắng không phép",
        "Tỷ lệ đi làm (%)",
        "Tỷ lệ nghỉ có phép (%)",
        "Tỷ lệ vắng (%)"
    ],
    ...report.departments.map((row) => [
        row.department,
        row.employeeCount,
        row.withScheduleCount,
        row.scheduledDays,
        row.presentDays,
        row.excusedDays,
        row.absentDays,
        row.attendanceRate === null ? "" : row.attendanceRate,
        row.excusedRate === null ? "" : row.excusedRate,
        row.absenceRate === null ? "" : row.absenceRate
    ])
];

export const buildAttendanceRateEmployeeRows = (report) => [
    [
        "Mã nhân viên",
        "Nhân viên",
        "Phòng ban",
        "Ngày công theo lịch",
        "Ngày đi làm",
        "Nghỉ phép",
        "Công tác",
        "Nghỉ có phép",
        "Vắng không phép",
        "Tỷ lệ đi làm (%)",
        "Tỷ lệ nghỉ có phép (%)",
        "Tỷ lệ vắng (%)",
        "Xếp loại",
        "So với kỳ trước (%)"
    ],
    ...report.employees.map((row) => [
        row.employeeCode || "",
        row.fullName || "",
        row.department || "",
        row.scheduledDays,
        row.presentDays,
        row.leaveDays,
        row.businessTripDays,
        row.excusedDays,
        row.absentDays,
        row.attendanceRate === null ? "" : row.attendanceRate,
        row.excusedRate === null ? "" : row.excusedRate,
        row.absenceRate === null ? "" : row.absenceRate,
        row.classification?.label || "",
        row.trendDelta === null || row.trendDelta === undefined ? "" : row.trendDelta
    ])
];

export const buildDiligenceRows = (report) => [
    [
        "Mã nhân viên",
        "Nhân viên",
        "Phòng ban",
        "Ngày công theo lịch",
        "Ngày đi làm",
        "Nghỉ có phép",
        "Vắng không phép",
        "Đi muộn",
        "Về sớm",
        "Tỷ lệ chuyên cần (%)",
        "Điểm chuyên cần",
        "Xếp loại"
    ],
    ...report.employees.map((row) => [
        row.employeeCode || "",
        row.fullName || "",
        row.department || "",
        row.scheduledDays,
        row.presentDays,
        row.excusedDays,
        row.absentDays,
        row.lateRaw,
        row.earlyRaw,
        row.attendanceRate === null ? "" : row.attendanceRate,
        row.score === null ? "" : row.score,
        row.classification?.label || ""
    ])
];

const latenessDetailStatus = (record) => {
    if (record.minutes <= 0) return "Không phát sinh phút";
    if (record.fullyCovered) return "Đã bù đủ";
    if (record.coveredMinutes > 0) return "Bù một phần";
    return "Chưa bù";
};

export const buildLatenessRows = (report, detail = false) => (
    detail
        ? [
            [
                "Mã nhân viên",
                "Nhân viên",
                "Phòng ban",
                "Ngày",
                "Ca",
                "Giờ vào",
                "Giờ bắt đầu ca",
                "Đi muộn (phút)",
                "Đã bù (phút)",
                "Còn lại (phút)",
                "Trạng thái bù"
            ],
            ...report.records.map((record) => [
                record.employeeCode || "",
                record.fullName || "",
                record.department || "",
                record.date,
                record.shiftCode || "",
                record.checkIn || "",
                record.scheduledStart || "",
                record.minutes,
                record.coveredMinutes,
                record.uncoveredMinutes,
                latenessDetailStatus(record)
            ])
        ]
        : [
            [
                "Mã nhân viên",
                "Nhân viên",
                "Phòng ban",
                "Ngày đi làm",
                "Lượt đi muộn",
                "Tỷ lệ đi muộn (%)",
                "Tổng phút đi muộn",
                "Trung bình phút/lượt",
                "Lượt muộn nhất (phút)",
                "Phút đã bù",
                "Phút chưa bù",
                "Xếp loại"
            ],
            ...report.employees.map((row) => [
                row.employeeCode || "",
                row.fullName || "",
                row.department || "",
                row.attendedDays,
                row.lateIncidents,
                row.lateRate === null ? "" : row.lateRate,
                row.totalLateMinutes,
                row.averageMinutes === null ? "" : row.averageMinutes,
                row.maxMinutes,
                row.coveredMinutes,
                row.uncoveredMinutes,
                row.classification?.label || ""
            ])
        ]
);

const lateEarlyTypeLabel = (record) => {
    if (record.type === "both") return "Đi muộn và về sớm";
    return record.type === "early" ? "Về sớm" : "Đi muộn";
};

const lateEarlyDetailStatus = (record) => {
    if (record.totalMinutes <= 0) return "Không phát sinh phút";
    if (record.fullyCovered) return "Đã bù đủ";
    if (record.coveredMinutes > 0) return "Bù một phần";
    return "Chưa bù";
};

export const buildLateEarlyRows = (report, detail = false) => (
    detail
        ? [
            [
                "Mã nhân viên",
                "Nhân viên",
                "Phòng ban",
                "Ngày",
                "Ca",
                "Giờ vào",
                "Giờ ra",
                "Giờ bắt đầu ca",
                "Giờ kết thúc ca",
                "Đi muộn (phút)",
                "Về sớm (phút)",
                "Tổng phút",
                "Đã bù (phút)",
                "Còn lại (phút)",
                "Loại vi phạm",
                "Trạng thái bù"
            ],
            ...report.records.map((record) => [
                record.employeeCode || "",
                record.fullName || "",
                record.department || "",
                record.date,
                record.shiftCode || "",
                record.checkIn || "",
                record.checkOut || "",
                record.scheduledStart || "",
                record.scheduledEnd || "",
                record.lateMinutes,
                record.earlyMinutes,
                record.totalMinutes,
                record.coveredMinutes,
                record.uncoveredMinutes,
                lateEarlyTypeLabel(record),
                lateEarlyDetailStatus(record)
            ])
        ]
        : [
            [
                "Mã nhân viên",
                "Nhân viên",
                "Phòng ban",
                "Ngày đi làm",
                "Lượt đi muộn",
                "Lượt về sớm",
                "Tổng lượt vi phạm",
                "Tỷ lệ vi phạm (%)",
                "Tổng phút đi muộn",
                "Tổng phút về sớm",
                "Tổng phút",
                "Trung bình phút/lượt",
                "Phút đã bù",
                "Phút chưa bù",
                "Xếp loại",
                "So với kỳ trước (%)"
            ],
            ...report.employees.map((row) => [
                row.employeeCode || "",
                row.fullName || "",
                row.department || "",
                row.attendedDays,
                row.lateIncidents,
                row.earlyIncidents,
                row.totalIncidents,
                row.incidentRate === null ? "" : row.incidentRate,
                row.totalLateMinutes,
                row.totalEarlyMinutes,
                row.totalMinutes,
                row.averageMinutes === null ? "" : row.averageMinutes,
                row.coveredMinutes,
                row.uncoveredMinutes,
                row.classification?.label || "",
                row.trendDelta === null || row.trendDelta === undefined ? "" : row.trendDelta
            ])
        ]
);

export const buildAbsenceRows = (report, detail = false) => (
    detail
        ? [
            [
                "Mã nhân viên",
                "Nhân viên",
                "Phòng ban",
                "Ngày",
                "Loại vắng",
                "Mã đơn",
                "Ca",
                "Giờ vào",
                "Giờ bắt đầu ca",
                "Ghi chú"
            ],
            ...report.records.map((record) => [
                record.employeeCode || "",
                record.fullName || "",
                record.department || "",
                record.date,
                record.reasonLabel || "",
                record.requestCode || "",
                record.shiftCode || "",
                record.checkIn || "",
                record.scheduledStart || "",
                record.note || ""
            ])
        ]
        : [
            [
                "Mã nhân viên",
                "Nhân viên",
                "Phòng ban",
                "Ngày có trạng thái",
                "Ngày đi làm",
                "Nghỉ có phép",
                "Vắng không phép",
                "Công tác",
                "Tổng ngày vắng",
                "Tỷ lệ vắng (%)",
                "Tỷ lệ không phép (%)",
                "Chuỗi vắng dài nhất (ngày)",
                "Nghỉ phép năm",
                "Nghỉ ốm",
                "Nghỉ việc riêng",
                "Nghỉ không lương",
                "Xếp loại"
            ],
            ...report.employees.map((row) => [
                row.employeeCode || "",
                row.fullName || "",
                row.department || "",
                row.baseDays,
                row.attendedDays,
                row.leaveDays,
                row.unexcusedDays,
                row.businessTripDays,
                row.absenceDays,
                row.absenceRate === null ? "" : row.absenceRate,
                row.unexcusedRate === null ? "" : row.unexcusedRate,
                row.maxStreakDays,
                row.categories?.annual || 0,
                row.categories?.sick || 0,
                row.categories?.personal || 0,
                row.categories?.unpaid || 0,
                row.classification?.label || ""
            ])
        ]
);

export const buildDailyRows = (report, detail = false) => (
    detail
        ? [
            [
                "Ngày",
                "Thứ",
                "Mã nhân viên",
                "Nhân viên",
                "Phòng ban",
                "Ca",
                "Giờ vào",
                "Giờ ra",
                "Giờ ca",
                "Trạng thái",
                "Đi muộn (phút)",
                "Về sớm (phút)",
                "Mã đơn",
                "Ghi chú"
            ],
            ...report.records.map((record) => [
                record.date,
                record.weekdayLabel || "",
                record.employeeCode || "",
                record.fullName || "",
                record.department || "",
                record.shiftCode || "",
                record.checkIn || "",
                record.checkOut || "",
                record.shiftRange || "",
                record.statusLabel || "",
                record.lateMinutes,
                record.earlyMinutes,
                record.requestCode || "",
                record.note || ""
            ])
        ]
        : [
            [
                "Ngày",
                "Thứ",
                "Ngày công theo lịch",
                "Đi làm",
                "Đúng giờ",
                "Đi muộn",
                "Về sớm",
                "Nghỉ có phép",
                "Công tác",
                "Vắng không phép",
                "Tỷ lệ đi làm (%)",
                "Tỷ lệ vắng (%)",
                "Phút đi muộn",
                "Phút về sớm"
            ],
            ...[...report.days]
                .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
                .map((day) => [
                    day.date,
                    day.weekdayLabel || "",
                    day.scheduled,
                    day.present,
                    day.onTime,
                    day.late,
                    day.early,
                    day.leave,
                    day.businessTrip,
                    day.absent,
                    day.attendanceRate === null ? "" : day.attendanceRate,
                    day.absenceRate === null ? "" : day.absenceRate,
                    day.lateMinutes,
                    day.earlyMinutes
                ])
        ]
);

export const buildPeriodRows = (report, detail = false) => (
    detail
        ? [
            [
                "Kỳ",
                "Từ ngày",
                "Đến ngày",
                "Mã nhân viên",
                "Nhân viên",
                "Phòng ban",
                "Ngày công theo lịch",
                "Đi làm",
                "Đúng giờ",
                "Đi muộn",
                "Về sớm",
                "Nghỉ có phép",
                "Công tác",
                "Vắng không phép",
                "Tỷ lệ đi làm (%)",
                "Phút đi muộn",
                "Phút về sớm"
            ],
            ...report.detailRows.map((row) => [
                row.periodLabel,
                row.startDate,
                row.endDate,
                row.employeeCode || "",
                row.fullName || "",
                row.department || "",
                row.scheduled,
                row.present,
                row.onTime,
                row.late,
                row.early,
                row.leave,
                row.businessTrip,
                row.absent,
                row.attendanceRate === null ? "" : row.attendanceRate,
                row.lateMinutes,
                row.earlyMinutes
            ])
        ]
        : [
            [
                "Kỳ",
                "Từ ngày",
                "Đến ngày",
                "Số ngày có lịch",
                "Số nhân viên",
                "Ngày công theo lịch",
                "Đi làm",
                "Đúng giờ",
                "Đi muộn",
                "Về sớm",
                "Nghỉ có phép",
                "Công tác",
                "Vắng không phép",
                "Tỷ lệ đi làm (%)",
                "Tỷ lệ vắng (%)",
                "Phút đi muộn",
                "Phút về sớm"
            ],
            ...[...report.periods]
                .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
                .map((row) => [
                    row.label,
                    row.startDate,
                    row.endDate,
                    row.workingDays,
                    row.employeeCount,
                    row.scheduled,
                    row.present,
                    row.onTime,
                    row.late,
                    row.early,
                    row.leave,
                    row.businessTrip,
                    row.absent,
                    row.attendanceRate === null ? "" : row.attendanceRate,
                    row.absenceRate === null ? "" : row.absenceRate,
                    row.lateMinutes,
                    row.earlyMinutes
                ])
        ]
);

export const buildLeaveRows = (report, detail = false) => (    detail
        ? [
            [
                "Mã nhân viên",
                "Nhân viên",
                "Phòng ban",
                "Ngày nghỉ",
                "Loại nghỉ",
                "Mã đơn",
                "Từ ngày",
                "Đến ngày",
                "Lý do",
                "Ghi chú"
            ],
            ...report.records.map((record) => [
                record.employeeCode || "",
                record.fullName || "",
                record.department || "",
                record.date,
                record.categoryLabel || "",
                record.requestCode || "",
                record.requestFromDate || "",
                record.requestToDate || "",
                record.reason || "",
                record.note || ""
            ])
        ]
        : [
            [
                "Mã nhân viên",
                "Nhân viên",
                "Phòng ban",
                "Tổng ngày nghỉ",
                "Nghỉ phép năm",
                "Nghỉ ốm",
                "Nghỉ việc riêng",
                "Nghỉ không lương",
                "Nghỉ khác",
                "Số đơn nghỉ",
                "Nghỉ dài nhất (ngày)",
                "Ngày nghỉ đầu",
                "Ngày nghỉ cuối",
                "Xu hướng so với kỳ trước (ngày)"
            ],
            ...report.employees.map((row) => [
                row.employeeCode || "",
                row.fullName || "",
                row.department || "",
                row.leaveDays,
                row.annualDays,
                row.sickDays,
                row.personalDays,
                row.unpaidDays,
                row.otherDays,
                row.requestCount,
                row.maxStreakDays,
                row.firstLeaveDate || "",
                row.lastLeaveDate || "",
                row.trendDelta
            ])
        ]
);

export const buildHeadcountDepartmentRows = (report) => [
    [
        "Phòng ban",
        "Tổng nhân viên",
        "Đang làm việc",
        "Đã nghỉ",
        "Mới trong kỳ",
        "Nghỉ trong kỳ",
        "Tăng/giảm ròng",
        "Tỷ trọng (%)"
    ],
    ...report.departments.map((row) => [
        row.name,
        row.total,
        row.active,
        row.inactive,
        row.newHires,
        row.leavers,
        row.netChange,
        row.share === null ? "" : row.share
    ])
];

export const buildHeadcountEmployeeRows = (report) => [
    [
        "Mã nhân viên",
        "Nhân viên",
        "Phòng ban",
        "Chức vụ",
        "Trạng thái",
        "Ngày tạo hồ sơ",
        "Ngày nghỉ việc",
        "Thâm niên (tháng)",
        "Mới trong kỳ",
        "Nghỉ trong kỳ"
    ],
    ...report.employees.map((row) => [
        row.employeeCode,
        row.fullName,
        row.department,
        row.position,
        row.activeAsOf ? "Đang làm việc" : "Đã nghỉ",
        row.createdDate || "",
        row.deactivatedDate || "",
        row.tenureMonths,
        row.isNew ? "Có" : "",
        row.isLeft ? "Có" : ""
    ])
];

/**
 * Tên file cho từng loại báo cáo.
 * @param {string} type
 * @param {string} fromDate
 * @param {string} toDate
 * @returns {string}
 */
export const reportFilename = (type, fromDate, toDate) => {
    const prefixes = {
        "attendance-detail": "cham-cong-chi-tiet",
        "attendance-summary": "cham-cong-tong-hop",
        "daily-summary": "cham-cong-theo-ngay-tong-hop",
        "daily-detail": "cham-cong-theo-ngay-chi-tiet",
        "period-week-summary": "cham-cong-theo-tuan-tong-hop",
        "period-week-detail": "cham-cong-theo-tuan-chi-tiet",
        "period-month-summary": "cham-cong-theo-thang-tong-hop",
        "period-month-detail": "cham-cong-theo-thang-chi-tiet",
        "rate-department": "ty-le-di-lam-theo-phong-ban",
        "rate-employee": "ty-le-di-lam-nhan-vien",
        diligence: "chuyen-can",
        "lateness-summary": "di-muon-tong-hop",
        "lateness-detail": "di-muon-chi-tiet",
        "late-early-summary": "di-muon-ve-som-tong-hop",
        "late-early-detail": "di-muon-ve-som-chi-tiet",
        "absence-summary": "vang-mat-tong-hop",
        "absence-detail": "vang-mat-chi-tiet",
        "leave-summary": "nghi-phep-tong-hop",
        "leave-detail": "nghi-phep-chi-tiet",
        "headcount-department": "nhan-su-theo-phong-ban",
        "headcount-employee": "nhan-su-danh-sach"
    };
    return `${prefixes[type] || "bao-cao"}-${fromDate}-${toDate}.csv`;
};
