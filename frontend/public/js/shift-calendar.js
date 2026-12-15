// Lịch phân ca: điều hướng tuần, bộ lọc, kéo thả ca, chi tiết ca, điều chỉnh ca và lịch tháng của nhân viên.
(function () {
    const $ = (selector, root = document) => root.querySelector(selector);
    const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

    const navigate = (mutate) => {
        const url = new URL(window.location.href);
        mutate(url.searchParams);
        window.location.href = `${url.pathname}${url.search}`;
    };

    /* ---------- Chế độ xem / điều hướng / bộ lọc ---------- */

    const calendarToggle = $('#toggle-view-calendar');
    const listToggle = $('#toggle-view-list');

    if (calendarToggle) {
        calendarToggle.addEventListener('click', () => navigate((params) => params.set('view', 'calendar')));
    }
    if (listToggle) {
        listToggle.addEventListener('click', () => navigate((params) => params.set('view', 'list')));
    }

    const goToDate = (date) => {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))) return;
        navigate((params) => params.set('date', date));
    };

    ['cal-prev-btn', 'cal-today-btn', 'cal-next-btn'].forEach((id) => {
        const button = document.getElementById(id);
        if (!button) return;
        button.addEventListener('click', () => {
            if (id === 'cal-today-btn') {
                const now = new Date();
                const pad = (value) => String(value).padStart(2, '0');
                goToDate(`${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`);
                return;
            }
            goToDate(button.dataset.date);
        });
    });

    const datePicker = $('#cal-date-picker');
    if (datePicker) datePicker.addEventListener('change', () => goToDate(datePicker.value));

    const deptFilter = $('#cal-dept-filter');
    if (deptFilter) {
        deptFilter.addEventListener('change', () => navigate((params) => {
            if (deptFilter.value) params.set('department', deptFilter.value);
            else params.delete('department');
        }));
    }

    const shiftFilter = $('#cal-shift-filter');
    if (shiftFilter) {
        shiftFilter.addEventListener('change', () => navigate((params) => {
            if (shiftFilter.value) params.set('shift_id', shiftFilter.value);
            else params.delete('shift_id');
        }));
    }

    const calendarSearch = $('#cal-search-input');
    if (calendarSearch) {
        let timeout = null;
        calendarSearch.addEventListener('input', () => {
            window.clearTimeout(timeout);
            timeout = window.setTimeout(() => navigate((params) => {
                if (calendarSearch.value.trim()) params.set('search', calendarSearch.value.trim());
                else params.delete('search');
            }), 500);
        });
    }

    $$('[data-clear-calendar-filters]').forEach((button) => {
        button.addEventListener('click', () => navigate((params) => {
            ['search', 'department', 'shift_id'].forEach((key) => params.delete(key));
        }));
    });

    const printButton = $('#cal-print-btn');
    if (printButton) printButton.addEventListener('click', () => window.print());

    /* ---------- Kéo thả ca vào ô lịch ---------- */

    const readDragPayload = (event) => {
        try {
            const raw = event.dataTransfer.getData('application/json');
            return raw ? JSON.parse(raw) : null;
        } catch (error) {
            return null;
        }
    };

    $$('[data-drag-shift]').forEach((element) => {
        element.addEventListener('dragstart', (event) => {
            const payload = { shiftId: element.dataset.dragShift, shiftName: element.dataset.dragShiftName || '' };
            event.dataTransfer.setData('application/json', JSON.stringify(payload));
            event.dataTransfer.setData('text/plain', payload.shiftId);
            event.dataTransfer.effectAllowed = 'copy';
        });
    });

    $$('[data-cell-work]').forEach((cell) => {
        cell.addEventListener('dragstart', (event) => {
            const payload = {
                shiftId: cell.dataset.shiftId,
                shiftName: cell.dataset.shiftName || '',
                sourceEmployeeId: cell.dataset.empId,
                sourceDate: cell.dataset.date
            };
            event.dataTransfer.setData('application/json', JSON.stringify(payload));
            event.dataTransfer.setData('text/plain', payload.shiftId);
            event.dataTransfer.effectAllowed = 'copy';
        });
    });

    const prepareDropTarget = (cell) => {
        cell.addEventListener('dragover', (event) => {
            event.preventDefault();
            event.dataTransfer.dropEffect = 'copy';
            cell.classList.add('ring-2', 'ring-primary/40');
        });
        cell.addEventListener('dragleave', () => {
            cell.classList.remove('ring-2', 'ring-primary/40');
        });
        cell.addEventListener('drop', (event) => {
            event.preventDefault();
            cell.classList.remove('ring-2', 'ring-primary/40');
            const payload = readDragPayload(event);
            if (!payload || !payload.shiftId || typeof window.openShiftAssignmentModal !== 'function') return;

            window.openShiftAssignmentModal({
                employeeId: cell.dataset.empId || '',
                employeeName: cell.dataset.empName || '',
                startDate: cell.dataset.date || '',
                shiftId: payload.shiftId,
                shiftName: payload.shiftName || ''
            });
        });
    };

    $$('[data-cell-add]').forEach(prepareDropTarget);
    $$('[data-cell-work]').forEach(prepareDropTarget);

    /* ---------- Chi tiết ca trong ngày ---------- */

    const detailModal = $('#shift-cell-detail-modal');
    let activeCell = null;

    const openDetail = (cell) => {
        if (!detailModal || !cell) return;
        activeCell = cell;
        const setText = (id, value) => {
            const element = document.getElementById(id);
            if (element) element.textContent = value || '';
        };

        setText('cell-detail-avatar', String(cell.dataset.empName || 'NV').trim().slice(0, 2).toUpperCase());
        setText('cell-detail-emp-name', cell.dataset.empName || '');
        setText('cell-detail-emp-meta', `${cell.dataset.empCode || ''}${cell.dataset.empDept ? ` · ${cell.dataset.empDept}` : ''}`);
        setText('cell-detail-date-badge', cell.dataset.dateLabel || cell.dataset.date || '');
        setText('cell-detail-shift-name', `${cell.dataset.shiftName || ''} (${cell.dataset.shiftCode || ''})`);
        setText('cell-detail-morning', cell.dataset.morning || '—');
        setText('cell-detail-afternoon', cell.dataset.afternoon || '—');
        setText('cell-detail-period', `${cell.dataset.start || ''} – ${cell.dataset.end || ''}`);
        setText('cell-detail-note', cell.dataset.note || 'Không có');

        detailModal.classList.remove('hidden');
    };

    const closeDetail = () => {
        if (!detailModal) return;
        detailModal.classList.add('hidden');
        activeCell = null;
    };

    $$('[data-close-cell-detail]').forEach((button) => button.addEventListener('click', closeDetail));

    $$('[data-cell-detail]').forEach((button) => {
        button.addEventListener('click', (event) => {
            event.stopPropagation();
            openDetail(button.closest('[data-cell-work]'));
        });
    });

    $$('[data-cell-work]').forEach((cell) => {
        const activate = (event) => {
            if (event.target.closest('[data-cell-detail]')) return;
            openDetail(cell);
        };
        cell.addEventListener('click', activate);
        cell.addEventListener('keydown', (event) => {
            if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                activate(event);
            }
        });
    });

    /* ---------- Modal điều chỉnh ca ---------- */

    const adjustModal = $('#adjust-shift-modal');
    const adjustForm = $('#adjust-shift-form');
    const adjustShiftSelect = $('#adjust_shift_select');
    const adjustEffectiveDate = $('#adjust_effective_date');
    const adjustHint = $('#adjust-shift-hint');
    const adjustPreviewText = $('#adjust-preview-text');

    const setText = (id, value) => {
        const element = document.getElementById(id);
        if (element) element.textContent = value || '';
    };

    const updateAdjustPreview = () => {
        if (!adjustPreviewText) return;
        const option = adjustShiftSelect && adjustShiftSelect.selectedOptions[0];
        const shiftName = option && option.dataset.name ? option.dataset.name : 'ca mới';
        const date = adjustEffectiveDate && adjustEffectiveDate.value ? adjustEffectiveDate.value : 'ngày hiệu lực';
        adjustPreviewText.textContent = `Lịch hiện tại được giữ nguyên đến ${date ? `${date} (không bao gồm)` : 'trước ngày hiệu lực'}. Từ ${date}, nhân viên làm ca ${shiftName}.`;
        if (adjustHint) {
            adjustHint.textContent = option && option.dataset.time
                ? `${option.dataset.code} · ${option.dataset.name} | ${option.dataset.time}`
                : '';
        }
    };

    const openAdjust = (data) => {
        if (!adjustModal || !adjustForm || !data || !data.id) return;

        adjustForm.action = `/admin/shift-assignments/${data.id}/adjust`;
        setText('adjust-emp-avatar', String(data.employeeName || 'NV').trim().slice(0, 2).toUpperCase());
        setText('adjust-emp-name', data.employeeName);
        setText('adjust-emp-meta', `${data.employeeCode || ''}${data.department ? ` · ${data.department}` : ''}`);
        setText('adjust-current-shift-name', data.currentShiftName);
        setText('adjust-current-shift-time', data.currentShiftTime);
        setText('adjust-current-period', `${data.start || ''} – ${data.end || ''}`);

        const note = document.getElementById('adjust_note');
        if (note) note.value = data.note || '';
        if (adjustEffectiveDate) {
            adjustEffectiveDate.min = data.start || '';
            adjustEffectiveDate.max = data.end || '';
            adjustEffectiveDate.value = data.start || '';
        }
        if (adjustShiftSelect) {
            adjustShiftSelect.value = data.currentShiftId && $$('option', adjustShiftSelect)
                .some((option) => option.value === String(data.currentShiftId))
                ? String(data.currentShiftId)
                : '';
        }
        updateAdjustPreview();

        adjustModal.classList.remove('hidden');
    };

    const closeAdjust = () => {
        if (adjustModal) adjustModal.classList.add('hidden');
    };

    $$('[data-close-adjust-modal]').forEach((button) => button.addEventListener('click', closeAdjust));

    $$('[data-adjust-shift]').forEach((button) => {
        button.addEventListener('click', () => openAdjust({
            id: button.dataset.id,
            employeeName: button.dataset.employeeName,
            employeeCode: button.dataset.employeeCode,
            department: button.dataset.department,
            currentShiftId: button.dataset.currentShiftId,
            currentShiftName: button.dataset.currentShiftName,
            currentShiftTime: button.dataset.currentShiftTime,
            start: button.dataset.start,
            end: button.dataset.end,
            note: button.dataset.note
        }));
    });

    if (adjustShiftSelect) adjustShiftSelect.addEventListener('change', updateAdjustPreview);
    if (adjustEffectiveDate) adjustEffectiveDate.addEventListener('input', updateAdjustPreview);

    const editFromDetail = $('#cell-detail-edit-assign-btn');
    if (editFromDetail) {
        editFromDetail.addEventListener('click', () => {
            if (!activeCell) return;
            const data = activeCell.dataset;
            closeDetail();
            openAdjust({
                id: data.assignmentId,
                employeeName: data.empName,
                employeeCode: data.empCode,
                department: data.empDept,
                currentShiftId: data.shiftId,
                currentShiftName: data.shiftName,
                currentShiftTime: `${data.morning || ''} | ${data.afternoon || ''}`,
                start: data.start,
                end: data.end,
                note: data.note
            });
        });
    }

    /* ---------- Lịch tháng của nhân viên ---------- */

    const empCalModal = $('#employee-calendar-modal');
    const empCalGrid = $('#emp-cal-month-grid');
    let empCalContext = { id: '', name: '', code: '', department: '', month: '' };

    const openEmployeeCalendar = (data) => {
        if (!empCalModal) return;
        empCalContext = {
            id: data.id || '',
            name: data.name || '',
            code: data.code || '',
            department: data.dept || '',
            month: String(data.date || '').slice(0, 7) || new Date().toISOString().slice(0, 7)
        };
        setText('emp-cal-avatar', empCalContext.name.trim().slice(0, 2).toUpperCase() || 'NV');
        setText('emp-cal-name', empCalContext.name || 'Nhân viên');
        setText('emp-cal-code', empCalContext.code || '');
        setText('emp-cal-dept', empCalContext.department || '—');
        empCalModal.classList.remove('hidden');
        loadEmployeeCalendar();
    };

    const closeEmployeeCalendar = () => {
        if (empCalModal) empCalModal.classList.add('hidden');
    };

    const loadEmployeeCalendar = async () => {
        if (!empCalGrid || !empCalContext.id) return;
        empCalGrid.textContent = 'Đang tải lịch…';

        try {
            const params = new URLSearchParams({
                employee_id: empCalContext.id,
                month: empCalContext.month
            });
            const response = await fetch(`/admin/shift-assignments/employee-calendar?${params.toString()}`, {
                credentials: 'same-origin',
                cache: 'no-store'
            });
            const data = await response.json();
            if (!response.ok || data.error) throw new Error(data.error || 'Không thể tải lịch');

            empCalContext.month = data.month || empCalContext.month;
            const monthParts = empCalContext.month.split('-');
            setText('emp-cal-month-title', `Tháng ${monthParts[1]}/${monthParts[0]}`);
            setText('emp-cal-work-count', String(data.workCount || 0));
            setText('emp-cal-rest-count', String(data.restCount || 0));
            setText('emp-cal-current-shift', data.currentShift || 'Chưa có ca');

            const grid = document.createDocumentFragment();
            (data.days || []).forEach((day) => {
                const cell = document.createElement('div');
                const base = 'min-h-[62px] p-1.5 rounded-lg border text-[11px] flex flex-col gap-0.5';
                let style = 'border-surface-container-high bg-surface-container-lowest text-on-surface';
                let label = '';

                if (day.type === 'work') {
                    style = 'border-blue-200 bg-blue-50 text-blue-900';
                    label = day.shiftCode || day.shiftName || 'Ca làm';
                } else if (day.type === 'rest') {
                    style = 'border-dashed border-amber-300 bg-amber-50 text-amber-700';
                    label = 'Nghỉ';
                }

                cell.className = `${base} ${style}${day.isToday ? ' ring-2 ring-primary/40' : ''}`;
                cell.title = `${day.weekdayLabel}, ${String(day.dayNumber).padStart(2, '0')}/${empCalContext.month.slice(5)} · ${label || 'Chưa phân ca'}`;

                const number = document.createElement('span');
                number.className = 'font-bold';
                number.textContent = String(day.dayNumber);
                cell.appendChild(number);

                if (label) {
                    const text = document.createElement('span');
                    text.className = 'truncate font-semibold';
                    text.textContent = label;
                    cell.appendChild(text);
                }
                grid.appendChild(cell);
            });

            empCalGrid.textContent = '';
            empCalGrid.appendChild(grid);
        } catch (error) {
            empCalGrid.textContent = `Không thể tải lịch: ${error.message || 'vui lòng thử lại'}`;
        }
    };

    $$('[data-view-employee-calendar]').forEach((button) => {
        button.addEventListener('click', () => openEmployeeCalendar({
            id: button.dataset.id,
            name: button.dataset.name,
            code: button.dataset.code,
            dept: button.dataset.dept,
            date: button.dataset.date || ''
        }));
    });

    $$('[data-close-emp-cal-modal]').forEach((button) => button.addEventListener('click', closeEmployeeCalendar));

    const viewFromDetail = $('#cell-detail-view-emp-cal-btn');
    if (viewFromDetail) {
        viewFromDetail.addEventListener('click', () => {
            if (!activeCell) return;
            const data = activeCell.dataset;
            openEmployeeCalendar({
                id: data.empId,
                name: data.empName,
                code: data.empCode,
                dept: data.empDept,
                date: data.date
            });
        });
    }

    const shiftMonth = (amount) => {
        const parts = empCalContext.month.split('-');
        const date = new Date(Date.UTC(Number(parts[0]), Number(parts[1]) - 1 + amount, 1));
        empCalContext.month = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
        loadEmployeeCalendar();
    };

    const prevMonth = $('#emp-cal-prev-month');
    if (prevMonth) prevMonth.addEventListener('click', () => shiftMonth(-1));
    const nextMonth = $('#emp-cal-next-month');
    if (nextMonth) nextMonth.addEventListener('click', () => shiftMonth(1));
    const printEmpCal = $('#emp-cal-print-btn');
    if (printEmpCal) printEmpCal.addEventListener('click', () => window.print());

    document.addEventListener('keydown', (event) => {
        if (event.key !== 'Escape') return;
        if (detailModal && !detailModal.classList.contains('hidden')) closeDetail();
        if (adjustModal && !adjustModal.classList.contains('hidden')) closeAdjust();
        if (empCalModal && !empCalModal.classList.contains('hidden')) closeEmployeeCalendar();
    });
})();
