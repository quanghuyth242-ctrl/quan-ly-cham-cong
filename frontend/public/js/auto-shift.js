document.addEventListener("DOMContentLoaded", () => {
    const openBtn = document.getElementById("open-auto-assignment");
    const modal = document.getElementById("auto-assignment-modal");
    if (!openBtn || !modal || openBtn.disabled) return;

    const startInput = document.getElementById("auto-start");
    const endInput = document.getElementById("auto-end");
    const departmentInput = document.getElementById("auto-department");
    const shiftHelp = document.getElementById("auto-shift-help");
    const errorBox = document.getElementById("auto-assignment-error");
    const errorText = document.getElementById("auto-assignment-error-text");
    const previewBox = document.getElementById("auto-preview");
    const previewSummary = document.getElementById("auto-preview-summary");
    const previewSkipped = document.getElementById("auto-preview-skipped");
    const previewChips = document.getElementById("auto-preview-chips");
    const previewList = document.getElementById("auto-preview-list");
    const previewBtn = document.getElementById("auto-preview-btn");
    const applyBtn = document.getElementById("auto-apply-btn");

    let readySignature = "";

    const escapeHtml = (value) => String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");

    const shortDate = (value) => {
        const text = String(value || "");
        return /^\d{4}-\d{2}-\d{2}$/.test(text)
            ? `${text.slice(8, 10)}/${text.slice(5, 7)}`
            : text;
    };

    const selectedMode = () => modal.querySelector('input[name="auto-mode"]:checked')?.value || "rotate";

    const selectedShiftIds = () => [...modal.querySelectorAll(".auto-shift-option:checked")].map((input) => input.value);

    const payload = () => ({
        start_date: startInput.value,
        end_date: endInput.value,
        department: departmentInput.value,
        mode: selectedMode(),
        shift_ids: selectedShiftIds()
    });

    const signatureOf = (data) => JSON.stringify(data);

    const showError = (message) => {
        errorText.textContent = message;
        errorBox.classList.remove("hidden");
        errorBox.classList.add("flex");
    };

    const clearError = () => {
        errorBox.classList.add("hidden");
        errorBox.classList.remove("flex");
        errorText.textContent = "";
    };

    const setApplyEnabled = (enabled) => {
        applyBtn.disabled = !enabled;
        applyBtn.classList.toggle("opacity-50", !enabled);
        applyBtn.classList.toggle("cursor-not-allowed", !enabled);
    };

    const invalidatePreview = () => {
        readySignature = "";
        setApplyEnabled(false);
    };

    const syncModeHelp = () => {
        const same = selectedMode() === "same";
        shiftHelp.textContent = same
            ? "Chọn đúng một ca. Ca này được gán cho mọi nhân viên còn trống trong từng ngày."
            : "Các ca được xoay đều theo từng ngày. Mỗi nhân viên có 1 ngày nghỉ/tuần, tự động xoay theo nhân viên. Bỏ trống nghĩa là dùng mọi ca đang hoạt động.";
        modal.querySelectorAll(".auto-shift-option").forEach((input) => {
            input.type = same ? "radio" : "checkbox";
            input.name = same ? "auto-shift-single" : "";
        });
        if (same && selectedShiftIds().length !== 1) {
            const first = modal.querySelector(".auto-shift-option");
            modal.querySelectorAll(".auto-shift-option").forEach((input) => {
                input.checked = input === first;
            });
        }
        invalidatePreview();
    };

    const monthRange = (dateValue) => {
        const base = dateValue && /^\d{4}-\d{2}-\d{2}$/.test(dateValue) ? dateValue : new Date().toISOString().slice(0, 10);
        const [year, month] = base.split("-").map(Number);
        const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
        return {
            start: `${base.slice(0, 7)}-01`,
            end: `${base.slice(0, 7)}-${String(last).padStart(2, "0")}`
        };
    };

    const openModal = () => {
        startInput.value = openBtn.dataset.weekStart || "";
        endInput.value = openBtn.dataset.weekEnd || "";
        const deptFilter = document.getElementById("cal-dept-filter");
        if (deptFilter) departmentInput.value = deptFilter.value || "";
        previewBox.classList.add("hidden");
        previewBox.classList.remove("flex");
        clearError();
        syncModeHelp();
        modal.classList.remove("hidden");
        document.body.classList.add("overflow-hidden");
    };

    const closeModal = () => {
        modal.classList.add("hidden");
        document.body.classList.remove("overflow-hidden");
    };

    const renderPreview = (plan) => {
        previewBox.classList.remove("hidden");
        previewBox.classList.add("flex");
        previewSummary.textContent = plan.planned.length
            ? `Sẽ tạo ${plan.planned.length} ca/ngày cho ${plan.employeeCount || 0} nhân viên`
            : "Không có ca/ngày nào cần phân";
        const skippedText = plan.skipped.length
            ? `${plan.skipped.length} ca/ngày đã có lịch, được giữ nguyên`
            : "Không có ca/ngày nào bị bỏ qua";
        previewSkipped.textContent = plan.restCount
            ? `${skippedText} · ${plan.restCount} ngày nghỉ/tuần được giữ trống`
            : skippedText;
        previewChips.innerHTML = plan.summary.map((item) =>
            `<span class="px-2 py-1 rounded-lg bg-primary-fixed text-primary text-[12px] font-semibold">${escapeHtml(item.shiftCode)} · ${escapeHtml(item.shiftName)}: ${item.count}</span>`
        ).join("");

        // Hiển thị nhân viên mới nhất trước (mã nhân viên giảm dần), sau đó tới ngày tăng dần.
        const sortedPlan = [...plan.planned].sort((left, right) => {
            const leftCode = String(left.employeeCode || "");
            const rightCode = String(right.employeeCode || "");
            const byCode = (rightCode.length - leftCode.length)
                || rightCode.localeCompare(leftCode)
                || (Number(right.employeeId) || 0) - (Number(left.employeeId) || 0);
            if (byCode !== 0) return byCode;
            return String(left.date || "").localeCompare(String(right.date || ""));
        });

        // Gộp các ca của cùng một nhân viên vào chung một dòng.
        const groups = [];
        for (const item of sortedPlan) {
            const key = item.employeeId ?? item.employeeCode;
            const current = groups[groups.length - 1];
            if (current && current.key === key) {
                current.items.push(item);
            } else {
                groups.push({
                    key,
                    employeeCode: item.employeeCode,
                    fullName: item.fullName,
                    department: item.department || "",
                    items: [item]
                });
            }
        }

        const visibleGroups = groups.slice(0, 80);
        const extra = groups.length - visibleGroups.length;
        previewList.innerHTML = visibleGroups.map((group) => `
            <div class="flex flex-col gap-1 px-space-sm py-space-sm sm:flex-row sm:items-start sm:justify-between">
                <span class="min-w-0 shrink-0">
                    <span class="block font-label-md text-label-md text-on-surface truncate">${escapeHtml(group.fullName)}</span>
                    <span class="block font-body-sm text-body-sm text-on-surface-variant">${escapeHtml(group.employeeCode)}${group.department ? ` · ${escapeHtml(group.department)}` : ""} · ${group.items.length} ca</span>
                </span>
                <span class="flex flex-wrap gap-1 sm:justify-end">
                    ${group.items.map((item) => `
                        <span class="inline-flex items-center px-2 py-0.5 rounded-md bg-surface-container-high text-on-surface text-[11px] font-semibold" title="${escapeHtml(item.shiftCode)} · ${escapeHtml(item.timeLabel)}">${escapeHtml(shortDate(item.date))} · ${escapeHtml(item.shiftCode)}</span>
                    `).join("")}
                </span>
            </div>
        `).join("") + (extra > 0
            ? `<div class="px-space-sm py-space-sm text-on-surface-variant font-body-sm text-body-sm">và ${extra} nhân viên nữa</div>`
            : "");

        readySignature = plan.planned.length ? signatureOf(payload()) : "";
        setApplyEnabled(Boolean(readySignature));
    };

    const postJson = async (url) => {
        const response = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify(payload())
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data.success) {
            throw new Error(data.error || "Không thể phân ca tự động.");
        }
        return data;
    };

    openBtn.addEventListener("click", openModal);
    modal.querySelectorAll("[data-close-auto-modal]").forEach((button) => {
        button.addEventListener("click", closeModal);
    });
    document.addEventListener("keydown", (event) => {
        if (event.key === "Escape" && !modal.classList.contains("hidden")) closeModal();
    });

    document.getElementById("auto-range-week").addEventListener("click", () => {
        startInput.value = openBtn.dataset.weekStart || startInput.value;
        endInput.value = openBtn.dataset.weekEnd || endInput.value;
        invalidatePreview();
    });

    document.getElementById("auto-range-month").addEventListener("click", () => {
        const range = monthRange(startInput.value || openBtn.dataset.weekStart);
        startInput.value = range.start;
        endInput.value = range.end;
        invalidatePreview();
    });

    modal.querySelectorAll('input[name="auto-mode"]').forEach((input) => {
        input.addEventListener("change", syncModeHelp);
    });
    [startInput, endInput, departmentInput].forEach((input) => {
        input.addEventListener("change", invalidatePreview);
    });
    modal.querySelector("#auto-shift-list").addEventListener("change", invalidatePreview);

    previewBtn.addEventListener("click", async () => {
        clearError();
        previewBtn.disabled = true;
        try {
            const data = await postJson("/admin/shift-assignments/auto/preview");
            renderPreview(data.plan);
            if (!data.plan.planned.length) {
                showError("Mọi nhân viên trong các ngày này đã có lịch, hoặc ca đã chọn không làm việc trong khoảng này. Hãy đổi khoảng ngày, phòng ban hoặc danh sách ca.");
            }
        } catch (error) {
            showError(error.message);
        } finally {
            previewBtn.disabled = false;
        }
    });

    applyBtn.addEventListener("click", async () => {
        if (applyBtn.disabled || signatureOf(payload()) !== readySignature) return;
        clearError();
        applyBtn.disabled = true;
        try {
            const data = await postJson("/admin/shift-assignments/auto/apply");
            const url = new URL(window.location.href);
            url.searchParams.set("success", data.message);
            url.searchParams.delete("error");
            window.location.href = url.toString();
        } catch (error) {
            showError(error.message);
            setApplyEnabled(true);
        }
    });
});
