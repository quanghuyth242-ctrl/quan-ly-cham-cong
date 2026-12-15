// Tự động kiểm tra lịch phân ca có thay đổi từ phiên/người khác hay không.
(function () {
    const box = document.getElementById('schedule-sync');
    if (!box) return;

    const statusEl = document.getElementById('schedule-sync-status');
    const toggle = document.getElementById('schedule-sync-toggle');
    const intervalSelect = document.getElementById('schedule-sync-interval');
    const refreshBtn = document.getElementById('schedule-sync-refresh');

    let revision = box.dataset.revision || '0';
    const url = box.dataset.syncUrl || '/admin/shift-assignments/sync-state';
    let enabled = window.localStorage.getItem('shiftSyncEnabled') !== '0';
    let timer = null;

    const setStatus = (message) => {
        if (statusEl) statusEl.textContent = message;
    };

    const intervalMs = () => {
        const value = Number(intervalSelect && intervalSelect.value);
        return Number.isFinite(value) && value >= 5000 ? value : 30000;
    };

    const showRefresh = () => {
        if (!refreshBtn) return;
        refreshBtn.classList.remove('hidden');
        refreshBtn.classList.add('inline-flex');
    };

    const hideRefresh = () => {
        if (!refreshBtn) return;
        refreshBtn.classList.add('hidden');
        refreshBtn.classList.remove('inline-flex');
    };

    const check = async () => {
        if (!enabled) return;
        try {
            const response = await fetch(url, { credentials: 'same-origin', cache: 'no-store' });
            if (!response.ok) throw new Error('request failed');
            const data = await response.json();
            const nextRevision = String(data && data.revision || 0);

            if (nextRevision !== revision) {
                setStatus('Lịch phân ca đã thay đổi. Bấm “Cập nhật dữ liệu mới” để tải lại.');
                showRefresh();
                return;
            }

            hideRefresh();
            setStatus(`Đồng bộ tự động đang bật · kiểm tra mỗi ${Math.round(intervalMs() / 1000)} giây.`);
        } catch (error) {
            setStatus('Không kiểm tra được cập nhật tự động. Dùng nút “Cập nhật dữ liệu mới” nếu cần.');
        }
    };

    const restart = () => {
        if (timer) window.clearInterval(timer);
        timer = null;

        if (!enabled) {
            setStatus('Đã tắt tự động đồng bộ lịch phân ca.');
            hideRefresh();
            return;
        }

        check();
        timer = window.setInterval(check, intervalMs());
    };

    if (toggle) {
        toggle.checked = enabled;
        toggle.addEventListener('change', () => {
            enabled = toggle.checked;
            window.localStorage.setItem('shiftSyncEnabled', enabled ? '1' : '0');
            restart();
        });
    }

    if (intervalSelect) {
        intervalSelect.addEventListener('change', () => {
            window.localStorage.setItem('shiftSyncInterval', intervalSelect.value);
            restart();
        });
        const savedInterval = window.localStorage.getItem('shiftSyncInterval');
        if (savedInterval && Array.from(intervalSelect.options).some((option) => option.value === savedInterval)) {
            intervalSelect.value = savedInterval;
        }
    }

    if (refreshBtn) {
        refreshBtn.addEventListener('click', () => window.location.reload());
    }

    restart();
})();
