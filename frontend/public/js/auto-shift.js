// Phân ca tự động: xem trước và áp dụng xoay ca theo ngày cho nhân viên còn trống lịch.
(function () {
    const $ = (selector, root = document) => root.querySelector(selector);
    const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

    const openButton = $('#open-auto-assignment');
    const modal = $('#auto-assignment-modal');
    if (!openButton || !modal) return;

    const startInput = $('#auto-start');
    const endInput = $('#auto-end');
    const departmentSelect = $('#auto-department');
    const shiftOptions = $$('.auto-shift-option');
    const previewButton = $('#auto-preview-btn');
    const applyButton = $('#auto-apply-btn');
    const previewBox = $('#auto-preview');
    const previewSummary = $('#auto-preview-summary');
    const previewSkipped = $('#auto-preview-skipped');
    const previewChips = $('#auto-preview-chips');
    const previewList = $('#auto-preview-list');
    const errorBox = $('#auto-assignment-error');
    const errorText = $('#auto-assignment-error-text');

    let lastPlan = null;

    const showError = (message) => {
        if (!errorBox || !errorText) return;
        errorText.textContent = message || 'Có lỗi xảy ra.';
        errorBox.classList.remove('hidden');
        errorBox.classList.add('flex');
    };

    const clearError = () => {
        if (!errorBox || !errorText) return;
        errorText.textContent = '';
        errorBox.classList.add('hidden');
        errorBox.classList.remove('flex');
    };

    const selectedMode = () => {
        const checked = $('input[name="auto-mode"]:checked', modal);
        return checked && checked.value === 'same' ? 'same' : 'rotate';
    };

    const resetPreview = () => {
        lastPlan = null;
        if (applyButton) {
            applyButton.disabled = true;
            applyButton.classList.add('opacity-50', 'cursor-not-allowed');
        }
        if (previewBox) {
            previewBox.classList.add('hidden');
            previewBox.classList.remove('flex');
        }
        clearError();
    };

    const setRange = (start, end) => {
        if (startInput) startInput.value = start || '';
        if (endInput) endInput.value = end || '';
        resetPreview();
    };

    const openModal = () => {
        resetPreview();
        setRange(openButton.dataset.weekStart, openButton.dataset.weekEnd);
        modal.classList.remove('hidden');
    };

    const closeModal = () => {
        modal.classList.add('hidden');
    };

    openButton.addEventListener('click', () => {
        if (openButton.disabled) return;
        openModal();
    });

    $$('[data-close-auto-modal]', modal).forEach((button) => button.addEventListener('click', closeModal));

    const weekRangeButton = $('#auto-range-week');
    if (weekRangeButton) {
        weekRangeButton.addEventListener('click', () => setRange(openButton.dataset.weekStart, openButton.dataset.weekEnd));
    }

    const monthRangeButton = $('#auto-range-month');
    if (monthRangeButton) {
        monthRangeButton.addEventListener('click', () => {
            const base = startInput && startInput.value ? startInput.value : openButton.dataset.weekStart;
            const parts = String(base).split('-');
            const year = Number(parts[0]);
            const month = Number(parts[1]);
            const first = `${year}-${String(month).padStart(2, '0')}-01`;
            const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
            setRange(first, `${year}-${String(month).padStart(2, '0')}-${String(last).padStart(2, '0')}`);
        });
    }

    const buildBody = () => {
        const body = new URLSearchParams();
        body.set('start_date', (startInput && startInput.value || '').trim());
        body.set('end_date', (endInput && endInput.value || '').trim());
        body.set('department', (departmentSelect && departmentSelect.value || '').trim());
        body.set('mode', selectedMode());
        shiftOptions.filter((option) => option.checked).forEach((option) => body.append('shift_ids[]', option.value));
        return body;
    };

    const renderPreview = (plan) => {
        lastPlan = plan;
        if (previewBox) {
            previewBox.classList.remove('hidden');
            previewBox.classList.add('flex');
        }
        if (previewSummary) {
            previewSummary.textContent = `${plan.items.length} ca sẽ được phân cho ${plan.employeeCount} nhân viên từ ${plan.startDate} đến ${plan.endDate}`;
        }
        if (previewSkipped) {
            previewSkipped.textContent = `Đã có lịch: ${plan.skippedCovered} · Ngày nghỉ: ${plan.skippedRest}`;
        }
        if (previewChips) {
            previewChips.textContent = '';
            const counts = new Map();
            plan.items.forEach((item) => {
                const key = `${item.shift_code} · ${item.shift_name}`;
                counts.set(key, (counts.get(key) || 0) + 1);
            });
            counts.forEach((count, key) => {
                const chip = document.createElement('span');
                chip.className = 'px-2 py-0.5 rounded-full bg-surface-container text-on-surface-variant text-[11px] font-semibold';
                chip.textContent = `${key}: ${count}`;
                previewChips.appendChild(chip);
            });
        }
        if (previewList) {
            previewList.textContent = '';
            plan.items.slice(0, 200).forEach((item) => {
                const row = document.createElement('div');
                row.className = 'flex items-center justify-between gap-2 px-2 py-1.5 text-[12px]';
                const left = document.createElement('span');
                left.textContent = `${item.employee_code} · ${item.employee_name}`;
                const right = document.createElement('span');
                right.className = 'font-data-mono text-on-surface-variant';
                right.textContent = `${item.date} · ${item.shift_code}`;
                row.appendChild(left);
                row.appendChild(right);
                previewList.appendChild(row);
            });
            if (plan.items.length > 200) {
                const more = document.createElement('div');
                more.className = 'px-2 py-1.5 text-[11px] text-on-surface-variant';
                more.textContent = `… và ${plan.items.length - 200} ca khác`;
                previewList.appendChild(more);
            }
        }

        if (applyButton) {
            applyButton.disabled = plan.items.length === 0;
            applyButton.classList.toggle('opacity-50', plan.items.length === 0);
            applyButton.classList.toggle('cursor-not-allowed', plan.items.length === 0);
        }
    };

    if (previewButton) {
        previewButton.addEventListener('click', async () => {
            clearError();
            try {
                const response = await fetch('/admin/shift-assignments/auto/preview', {
                    method: 'POST',
                    credentials: 'same-origin',
                    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                    body: buildBody()
                });
                const data = await response.json();
                if (!response.ok || data.error) throw new Error(data.error || 'Không thể xem trước');
                renderPreview(data);
            } catch (error) {
                resetPreview();
                showError(error.message);
            }
        });
    }

    if (applyButton) {
        applyButton.addEventListener('click', async () => {
            if (!lastPlan || lastPlan.items.length === 0) return;
            clearError();
            applyButton.disabled = true;

            try {
                const response = await fetch('/admin/shift-assignments/auto/apply', {
                    method: 'POST',
                    credentials: 'same-origin',
                    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                    body: buildBody()
                });
                const data = await response.json();
                if (!response.ok || data.error) throw new Error(data.error || 'Không thể áp dụng');

                const url = new URL('/admin/shift-assignments', window.location.origin);
                url.searchParams.set('success', data.message || `Đã phân ca tự động ${data.created} lịch.`);
                window.location.href = `${url.pathname}${url.search}`;
            } catch (error) {
                applyButton.disabled = false;
                showError(error.message);
            }
        });
    }

    [startInput, endInput, departmentSelect].filter(Boolean).forEach((element) => {
        element.addEventListener('change', resetPreview);
    });
    shiftOptions.forEach((option) => option.addEventListener('change', resetPreview));
    $$('input[name="auto-mode"]', modal).forEach((radio) => radio.addEventListener('change', resetPreview));

    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && !modal.classList.contains('hidden')) closeModal();
    });
})();
