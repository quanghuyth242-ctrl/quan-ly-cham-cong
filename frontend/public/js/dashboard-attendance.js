(() => {
  const byId = (id) => document.getElementById(id);

  const modal = byId("attendanceModal");
  const backdrop = byId("attendanceModalBackdrop");
  const closeBtn = byId("attendanceModalClose");
  const titleEl = byId("attendanceModalTitle");
  const subtitleEl = byId("attendanceModalSubtitle");
  const video = byId("attVideo");
  const overlay = byId("attOverlay");
  const statusIcon = byId("attStatusIcon");
  const statusText = byId("attStatusText");
  const errorEl = byId("attError");
  const resultEl = byId("attResult");
  const resultName = byId("attResultName");
  const resultMeta = byId("attResultMeta");
  const resultAction = byId("attResultAction");
  const resultNote = byId("attResultNote");
  const retryBtn = byId("attRetryBtn");
  const qrInfo = byId("attQrInfo");
  const qrName = byId("attQrName");
  const qrMeta = byId("attQrMeta");
  const qrBadge = byId("attQrBadge");
  const manualWrap = byId("attManualTokenWrap");
  const manualInput = byId("attManualToken");
  const manualBtn = byId("attManualTokenBtn");

  const btnQuick = byId("btnQuickFace");
  const btnQr = byId("btnQrFace");

  if (!modal || (!btnQuick && !btnQr)) return;

  const FACE_API_SCRIPT_URL = "/vendor/face-api/face-api.js";
  const FACE_API_MODEL_URL = "/vendor/face-api/models";
  const JSQR_SCRIPT_URL = "/vendor/jsqr/jsQR.js";

  const state = {
    mode: null, // 'quick' | 'qr'
    open: false,
    busy: false,
    stream: null,
    faceapi: null,
    modelsPromise: null,
    jsqrPromise: null,
    loopTimer: null,
    detecting: false,
    stableCount: 0,
    lastDescriptor: null,
    qrToken: null,
    qrEmployee: null,
    lastQrHandledAt: 0,
    lastQrValue: "",
    cooldownUntil: 0
  };

  const esc = (v) => String(v ?? "");
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function setStatus(text, kind = "info") {
    const iconMap = {
      info: "info",
      loading: "progress_activity",
      success: "check_circle",
      warning: "warning",
      error: "error",
      scan: "face"
    };
    statusText.textContent = text;
    statusIcon.textContent = iconMap[kind] || "info";
    statusIcon.classList.toggle("animate-spin", kind === "loading");
    statusIcon.classList.toggle("text-error", kind === "error");
    statusIcon.classList.toggle("text-amber-500", kind === "warning");
    statusIcon.classList.toggle("text-green-600", kind === "success");
  }

  function showError(message) {
    errorEl.textContent = message;
    errorEl.classList.remove("hidden");
  }

  function clearError() {
    errorEl.textContent = "";
    errorEl.classList.add("hidden");
  }

  function clearResult() {
    resultEl.classList.add("hidden");
    resultName.textContent = "";
    resultMeta.textContent = "";
    resultAction.textContent = "";
    resultNote.textContent = "";
  }

  function showResult(payload) {
    const d = payload?.data || payload || {};
    const emp = d.employee || {};
    const action = d.action === "check_in" ? "Vào ca" : d.action === "check_out" ? "Ra ca" : (d.action || "");
    resultName.textContent = esc(emp.full_name || "-");
    const parts = [];
    if (emp.employee_code) parts.push(`Mã: ${emp.employee_code}`);
    if (emp.department) parts.push(`Phòng ban: ${emp.department}`);
    resultMeta.textContent = parts.join(" • ") || "-";
    const timeLabel = d.time ? ` lúc ${d.time}` : "";
    resultAction.textContent = action ? `${action}${timeLabel}` : (d.time || "");
    const notes = [];
    const status = String(d.status || "");
    if (status.includes("late")) notes.push(`Đi muộn ${Number(d.lateMinutes || 0)} phút`);
    else if (status.includes("early_leave") || status.includes("early")) notes.push(`Về sớm ${Number(d.earlyLeaveMinutes || 0)} phút`);
    else if (action) notes.push("Đúng giờ");
    if (payload?.message) notes.push(payload.message);
    resultNote.textContent = notes.join(" • ");
    resultEl.classList.remove("hidden");
  }

  function openModal() {
    modal.classList.remove("hidden");
    modal.classList.add("flex");
    modal.setAttribute("aria-hidden", "false");
  }

  function closeModal() {
    modal.classList.add("hidden");
    modal.classList.remove("flex");
    modal.setAttribute("aria-hidden", "true");
  }

  function stopLoop() {
    if (state.loopTimer) {
      clearTimeout(state.loopTimer);
      state.loopTimer = null;
    }
  }

  function stopCamera() {
    stopLoop();
    if (state.stream) {
      for (const track of state.stream.getTracks()) {
        try { track.stop(); } catch {}
      }
    }
    state.stream = null;
    if (video) {
      video.pause?.();
      video.srcObject = null;
    }
    const ctx = overlay?.getContext?.("2d");
    if (ctx && overlay) ctx.clearRect(0, 0, overlay.width, overlay.height);
  }

  function resetState() {
    stopCamera();
    state.open = false;
    retryBtn?.classList.add("hidden");
    state.busy = false;
    state.detecting = false;
    state.stableCount = 0;
    state.lastDescriptor = null;
    state.qrToken = null;
    state.qrEmployee = null;
    state.lastQrValue = "";
    state.lastQrHandledAt = 0;
    qrBadge?.classList.add("hidden");
    qrInfo?.classList.add("hidden");
    manualWrap?.classList.add("hidden");
    if (manualInput) manualInput.value = "";
    clearError();
    clearResult();
    setStatus("Sẵn sàng.", "info");
  }

  async function loadScriptOnce(src, check) {
    if (check()) return;
    const existing = Array.from(document.scripts).find((s) => s.src && s.src.includes(src));
    if (existing) {
      await new Promise((resolve, reject) => {
        if (check()) return resolve();
        existing.addEventListener("load", resolve, { once: true });
        existing.addEventListener("error", () => reject(new Error(`Không thể tải script: ${src}`)), { once: true });
      });
      if (check()) return;
    }
    await new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = src;
      script.async = true;
      script.onload = () => resolve();
      script.onerror = () => reject(new Error(`Không thể tải script: ${src}`));
      document.head.appendChild(script);
    });
    if (!check()) throw new Error(`Script đã tải nhưng không sẵn sàng: ${src}`);
  }

  async function ensureFaceModels() {
    if (state.faceapi) return state.faceapi;
    if (state.modelsPromise) return state.modelsPromise;
    state.modelsPromise = (async () => {
      await loadScriptOnce(FACE_API_SCRIPT_URL, () => Boolean(window.faceapi));
      const faceapi = window.faceapi;
      if (!faceapi) throw new Error("Không tải được thư viện nhận diện khuôn mặt.");
      if (faceapi.tf?.setBackend) {
        try { await faceapi.tf.setBackend("webgl"); } catch {}
        try { await faceapi.tf.ready?.(); } catch {}
      }
      await Promise.all([
        faceapi.nets.tinyFaceDetector.loadFromUri(FACE_API_MODEL_URL),
        faceapi.nets.faceLandmark68TinyNet.loadFromUri(FACE_API_MODEL_URL),
        faceapi.nets.faceRecognitionNet.loadFromUri(FACE_API_MODEL_URL)
      ]);
      state.faceapi = faceapi;
      return faceapi;
    })().catch((err) => {
      state.modelsPromise = null;
      throw err;
    });
    return state.modelsPromise;
  }

  async function ensureJsQr() {
    if (window.jsQR) return window.jsQR;
    if (state.jsqrPromise) return state.jsqrPromise;
    state.jsqrPromise = (async () => {
      await loadScriptOnce(JSQR_SCRIPT_URL, () => typeof window.jsQR === "function");
      return window.jsQR;
    })().catch((err) => {
      state.jsqrPromise = null;
      throw err;
    });
    return state.jsqrPromise;
  }

  async function startCamera() {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("Trình duyệt không hỗ trợ camera (getUserMedia). Hãy dùng HTTPS hoặc localhost.");
    }
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: "user", width: { ideal: 960 }, height: { ideal: 720 } },
      audio: false
    });
    if (!state.open) {
      for (const track of stream.getTracks()) track.stop();
      return;
    }
    state.stream = stream;
    video.srcObject = stream;
    await video.play();
    // wait for metadata
    await new Promise((resolve) => {
      if (video.videoWidth > 0) return resolve();
      video.onloadedmetadata = () => resolve();
      setTimeout(resolve, 500);
    });
    overlay.width = video.videoWidth || 640;
    overlay.height = video.videoHeight || 480;
  }

  function drawDetections(detections) {
    const ctx = overlay.getContext("2d");
    ctx.clearRect(0, 0, overlay.width, overlay.height);
    if (!detections?.length) return;
    ctx.lineWidth = 3;
    ctx.strokeStyle = "#34d399";
    for (const det of detections) {
      const box = det.box || det.detection?.box;
      if (!box) continue;
      ctx.strokeRect(box.x, box.y, box.width, box.height);
    }
  }

  function pickUsableDetection(detections) {
    if (!detections || detections.length !== 1) return { ok: false, reason: detections?.length > 1 ? "Chỉ được có 1 khuôn mặt trong khung hình." : "Không phát hiện khuôn mặt. Hãy nhìn thẳng vào camera." };
    const det = detections[0];
    const box = det.box || det.detection?.box;
    if (!box) return { ok: false, reason: "Không đọc được khuôn mặt. Vui lòng thử lại." };
    if (box.width / video.videoWidth < 0.15) {
      return { ok: false, reason: "Khuôn mặt quá nhỏ. Hãy đưa mặt lại gần camera hơn." };
    }
    const score = det.detection?.score ?? det.score ?? 1;
    if (score < 0.5) return { ok: false, reason: "Chưa nhận rõ khuôn mặt. Hãy giữ yên và tăng ánh sáng." };
    return { ok: true, det };
  }

  async function detectSingleDescriptor() {
    const faceapi = state.faceapi;
    if (!faceapi || !video.videoWidth) return { ok: false, reason: "Camera chưa sẵn sàng." };
    const options = new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.5 });
    const detections = await faceapi.detectAllFaces(video, options).withFaceLandmarks(true).withFaceDescriptors();
    drawDetections(detections);
    const picked = pickUsableDetection(detections);
    if (!picked.ok) return picked;
    const descriptor = Array.from(picked.det.descriptor || []);
    if (descriptor.length !== 128) return { ok: false, reason: "Dữ liệu khuôn mặt không hợp lệ. Vui lòng thử lại." };
    return { ok: true, descriptor, score: picked.det.detection?.score ?? 1 };
  }

  function descriptorDistance(a, b) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return Infinity;
    let sum = 0;
    for (let i = 0; i < a.length; i += 1) {
      const d = (Number(a[i]) || 0) - (Number(b[i]) || 0);
      sum += d * d;
    }
    return Math.sqrt(sum);
  }

  async function postJson(url, body) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Accept": "application/json" },
      body: JSON.stringify(body)
    });
    const data = await res.json().catch(() => ({ success: false, message: "Phản hồi không hợp lệ từ máy chủ." }));
    return { res, data };
  }

  async function handleQuickFace(descriptor) {
    state.busy = true;
    setStatus("Đang nhận diện và ghi nhận chấm công...", "loading");
    try {
      const { res, data } = await postJson("/admin/attendance/face-quick", { descriptor });
      if (!res.ok || !data?.success) {
        showError(data?.message || "Không thể chấm công. Vui lòng thử lại.");
        setStatus("Chưa chấm công được.", "error");
        state.cooldownUntil = Date.now() + 2000;
        return;
      }
      clearError();
      showResult(data);
      setStatus("Chấm công thành công.", "success");
      state.cooldownUntil = Date.now() + 3500;
      await sleep(2500);
      if (!state.open || state.mode !== "quick") return;
      clearResult();
      setStatus("Sẵn sàng cho lượt tiếp theo.", "scan");
      state.stableCount = 0;
      state.lastDescriptor = null;
    } finally {
      state.busy = false;
    }
  }

  async function resolveQrToken(token) {
    const { res, data } = await postJson("/admin/attendance/qr-resolve", { token });
    if (!res.ok || !data?.success) {
      throw new Error(data?.message || "Mã QR không hợp lệ.");
    }
    return data.data?.employee || null;
  }

  async function handleQrFace(token, descriptor) {
    state.busy = true;
    setStatus("Đang đối chiếu khuôn mặt với mã QR...", "loading");
    try {
      const { res, data } = await postJson("/admin/attendance/qr-face", { token, descriptor });
      if (!res.ok || !data?.success) {
        showError(data?.message || "Không thể chấm công. Vui lòng thử lại.");
        setStatus("Xác thực thất bại.", "error");
        // allow retry same QR after delay
        state.lastQrHandledAt = Date.now();
        state.cooldownUntil = Date.now() + 2500;
        return;
      }
      clearError();
      showResult(data);
      setStatus("Chấm công thành công.", "success");
      state.lastQrHandledAt = Date.now();
      state.cooldownUntil = Date.now() + 5000;
      await sleep(3000);
      if (!state.open || state.mode !== "qr") return;
      // reset to scan next QR
      clearResult();
      state.qrToken = null;
      state.qrEmployee = null;
      state.stableCount = 0;
      state.lastDescriptor = null;
      qrBadge.classList.add("hidden");
      qrInfo.classList.add("hidden");
      setStatus("Đưa mã QR vào trước camera để tiếp tục.", "scan");
    } finally {
      state.busy = false;
    }
  }

  function scanQrFrame(jsQR) {
    if (!video.videoWidth || !video.videoHeight) return null;
    const w = video.videoWidth;
    const h = video.videoHeight;
    // draw current frame to an offscreen canvas
    const canvas = scanQrFrame._canvas || (scanQrFrame._canvas = document.createElement("canvas"));
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(video, 0, 0, w, h);
    const imageData = ctx.getImageData(0, 0, w, h);
    const code = jsQR(imageData.data, w, h, { inversionAttempts: "dontInvert" });
    return code?.data ? String(code.data).trim() : null;
  }

  async function onQrDetected(token) {
    const now = Date.now();
    if (!token) return;
    if (state.busy) return;
    if (state.qrToken && state.qrToken === token) return; // already resolving/resolved
    if (state.lastQrValue === token && now - state.lastQrHandledAt < 5000) return;
    if (now < state.cooldownUntil) return;

    state.busy = true;
    setStatus("Đã đọc mã QR, đang kiểm tra...", "loading");
    try {
      const employee = await resolveQrToken(token);
      state.qrToken = token;
      state.qrEmployee = employee;
      state.lastQrValue = token;
      qrName.textContent = esc(employee?.full_name || "-");
      const meta = [employee?.employee_code ? `Mã: ${employee.employee_code}` : null, employee?.department ? `Phòng ban: ${employee.department}` : null].filter(Boolean).join(" • ");
      qrMeta.textContent = meta || "-";
      qrInfo.classList.remove("hidden");
      qrBadge.classList.remove("hidden");
      clearError();
      setStatus("Đã xác định nhân viên từ QR. Giữ khuôn mặt trong khung để xác thực.", "scan");
      state.stableCount = 0;
      state.lastDescriptor = null;
    } catch (err) {
      showError(err?.message || "Không thể xác minh mã QR.");
      setStatus("Mã QR không hợp lệ.", "error");
      state.lastQrValue = token;
      state.lastQrHandledAt = Date.now();
      state.cooldownUntil = Date.now() + 2500;
    } finally {
      state.busy = false;
    }
  }

  async function loop() {
    stopLoop();
    if (!state.open) return;

    const tick = async () => {
      if (!state.open) return;
      if (state.busy) {
        state.loopTimer = setTimeout(tick, 300);
        return;
      }
      if (Date.now() < state.cooldownUntil) {
        state.loopTimer = setTimeout(tick, 250);
        return;
      }

      try {
        if (state.mode === "qr" && !state.qrToken) {
          // scan QR
          const jsQR = window.jsQR;
          if (jsQR) {
            const token = scanQrFrame(jsQR);
            if (token) {
              await onQrDetected(token);
            } else {
              setStatus("Đưa mã QR vào trước camera để quét.", "scan");
            }
          }
        } else {
          // face step (quick mode, or qr mode after token resolved)
          if (!state.faceapi) {
            // should not happen
          } else {
            const detected = await detectSingleDescriptor();
            if (!detected.ok) {
              state.stableCount = 0;
              state.lastDescriptor = null;
              // don't overwrite success/error cooldown messages
              if (Date.now() >= state.cooldownUntil && !errorEl.textContent) {
                setStatus(detected.reason, "warning");
              } else if (Date.now() >= state.cooldownUntil && errorEl.textContent) {
                // keep error visible but update hint
                statusText.textContent = detected.reason;
              }
            } else {
              if (state.lastDescriptor) {
                const dist = descriptorDistance(state.lastDescriptor, detected.descriptor);
                if (dist <= 0.35) state.stableCount += 1;
                else state.stableCount = 1;
              } else {
                state.stableCount = 1;
              }
              state.lastDescriptor = detected.descriptor;
              setStatus(`Đang giữ khuôn mặt ổn định... (${Math.min(state.stableCount, 2)}/2)`, "scan");

              if (state.stableCount >= 2) {
                state.stableCount = 0;
                const descriptor = detected.descriptor;
                if (state.mode === "quick") {
                  await handleQuickFace(descriptor);
                } else if (state.mode === "qr" && state.qrToken) {
                  await handleQrFace(state.qrToken, descriptor);
                }
              }
            }
          }
        }
      } catch (err) {
        console.error("Attendance loop error:", err);
        showError(err?.message || "Có lỗi khi xử lý camera/nhận diện.");
        setStatus("Có lỗi xảy ra.", "error");
        state.cooldownUntil = Date.now() + 1500;
      }

      if (state.open) state.loopTimer = setTimeout(tick, 350);
    };

    state.loopTimer = setTimeout(tick, 250);
  }

  async function openAttendance(mode) {
    resetState();
    state.mode = mode;
    state.open = true;
    clearError();
    clearResult();
    openModal();

    if (mode === "quick") {
      titleEl.textContent = "Chấm công nhanh";
      subtitleEl.textContent = "Quét khuôn mặt để hệ thống tự nhận diện và ghi nhận vào/ra ca.";
      qrInfo.classList.add("hidden");
      manualWrap.classList.add("hidden");
    } else {
      titleEl.textContent = "Quét mã Check-in";
      subtitleEl.textContent = "Quét mã QR nhân viên, sau đó xác thực khuôn mặt để chấm công.";
      qrInfo.classList.remove("hidden");
      qrName.textContent = "Chưa quét mã QR";
      qrMeta.textContent = "Đưa mã QR của nhân viên vào trước camera.";
      qrBadge.classList.add("hidden");
    }

    try {
      setStatus("Đang mở camera...", "loading");
      await startCamera();
      if (!state.open) return;

      // manual token fallback for QR mode (USB scanner / no camera situations)
      if (mode === "qr") {
        manualWrap.classList.remove("hidden");
      }

      setStatus("Đang tải mô hình nhận diện...", "loading");
      const facePromise = ensureFaceModels();
      const jsqrPromise = mode === "qr" ? ensureJsQr() : Promise.resolve(null);
      await Promise.all([facePromise, jsqrPromise]);

      if (!state.open) return;
      if (mode === "quick") {
        setStatus("Hãy nhìn thẳng vào camera để chấm công.", "scan");
      } else {
        setStatus("Đưa mã QR vào trước camera để quét.", "scan");
      }
      loop();
    } catch (err) {
      stopCamera();
      if (!state.open) return;
      retryBtn?.classList.remove("hidden");
      console.error(err);
      const msg = err?.name === "NotAllowedError"
        ? "Bạn đã từ chối quyền camera. Hãy cấp quyền camera cho trình duyệt rồi thử lại."
        : err?.name === "NotFoundError"
          ? "Không tìm thấy camera. Hãy cắm camera hoặc dùng ô nhập mã QR thủ công (nếu có)."
          : err?.name === "NotReadableError"
          ? "Camera đang bị ứng dụng khác sử dụng. Hãy đóng ứng dụng khác rồi thử lại."
          : (err?.message || "Không thể mở camera/ tải mô hình.");
      showError(msg);
      setStatus("Không thể khởi động camera.", "error");
      // For QR mode without camera, still allow manual token submit
      if (mode === "qr") {
        manualWrap.classList.remove("hidden");
        setStatus("Kh\u00f4ng c\u00f3 camera. C\u00f3 th\u1ec3 nh\u1eadp QR, nh\u01b0ng x\u00e1c th\u1ef1c khu\u00f4n m\u1eb7t v\u1eabn c\u1ea7n camera tr\u00ean HTTPS ho\u1eb7c localhost.", "warning");
      }
    }
  }

  function close() {
    resetState();
    closeModal();
  }

  btnQuick?.addEventListener("click", () => openAttendance("quick"));
  btnQr?.addEventListener("click", () => openAttendance("qr"));
  closeBtn?.addEventListener("click", close);
  backdrop?.addEventListener("click", close);
  retryBtn?.addEventListener("click", () => {
    const mode = state.mode;
    if (mode) void openAttendance(mode);
  });

  manualBtn?.addEventListener("click", async () => {
    const token = String(manualInput?.value || "").trim();
    if (!token) return;
    clearError();
    try {
      await onQrDetected(token);
    } catch (err) {
      showError(err?.message || "Không thể xác minh mã QR.");
    }
  });
  manualInput?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      manualBtn?.click();
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && state.open) close();
  });

  window.addEventListener("beforeunload", () => {
    stopCamera();
  });
})();
