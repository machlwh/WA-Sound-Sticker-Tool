(() => {
  // Elements
  const video = document.getElementById("video");
  const timeline = document.getElementById("timeline");
  const progressBar = document.getElementById("progressBar");
  const progressHandle = document.getElementById("progressHandle");
  const curTimeEl = document.getElementById("curTime");
  const totalTimeEl = document.getElementById("totalTime");
  const btnPlay = document.getElementById("btnPlay");
  const btnLoad = document.getElementById("btnLoad");
  const btnUploadVideo = document.getElementById("btnUploadVideo");
  const uploadVideoInput = document.getElementById("uploadVideoInput");
  const btnClearOutputs = document.getElementById("btnClearOutputs");
  const btnClearTemp = document.getElementById("btnClearTemp");
  const btnImportZip = document.getElementById("btnImportZip");
  const importZipInput = document.getElementById("importZipInput");
  const ytUrl = document.getElementById("ytUrl");
  const status = document.getElementById("status");
  const noVideo = document.getElementById("noVideo");
  const cropBox = document.getElementById("cropBox");
  const maskTop = document.getElementById("maskTop");
  const maskBottom = document.getElementById("maskBottom");
  const maskLeft = document.getElementById("maskLeft");
  const maskRight = document.getElementById("maskRight");
  const videoWrap = document.getElementById("videoWrap");
  const startInput = document.getElementById("startInput");
  const endInput = document.getElementById("endInput");
  const audioOffsetInput = document.getElementById("audioOffsetInput");
  const btnSetStart = document.getElementById("btnSetStart");
  const btnSetEnd = document.getElementById("btnSetEnd");
  const btnPreviewDraft = document.getElementById("btnPreviewDraft");
  const btnAddSeg = document.getElementById("btnAddSeg");
  const segList = document.getElementById("segList");
  const segCount = document.getElementById("segCount");
  const btnExport = document.getElementById("btnExport");
  const exportValidationTip = document.getElementById("exportValidationTip");
  const exportStatus = document.getElementById("exportStatus");
  const markersEl = document.getElementById("markers");
  const packName = document.getElementById("packName");
  const publisher = document.getElementById("publisher");

  let jobId = null;
  let duration = 0;
  let isExporting = false;
  // Each item can be:
  // - { kind: "video", start, end, audio_offset }
  // - { kind: "existing", webp_asset, opus_asset, preview_url, audio_url }
  let segments = [];

  // Timeline drag & UI rAF state (no continuous video seeking during drag)
  let isDraggingTimeline = false;
  let scrubbedTime = null;
  let dragUiRafId = null;
  let pendingDragClientX = null;
  let playbackUiRafId = null;
  let wasPlayingBeforeDrag = false;
  let isVideoSeeking = false;
  let queuedAfterSeekTime = null;

  // Normalized relative to actual displayed video box (0..1)
  let crop = { x: 0.15, y: 0.1, size: 0.7 };

  // Dedicated audio element for synced offset preview & existing sticker audio
  let previewAudio = null;
  // Active bounded clip playback state:
  // { endTime, stopTimer, delayTimer, prevMuted }
  let activeClipSession = null;
  let offsetPreviewDebounce = null;

  // ---------- Helpers ----------
  function formatTime(sec) {
    if (!isFinite(sec) || sec < 0) sec = 0;
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m}:${s.toFixed(1).padStart(4, "0")}`;
  }

  function parseTime(str) {
    str = (str || "").trim();
    if (!str) return 0;
    const parts = str.split(":");
    if (parts.length === 1) return parseFloat(parts[0]) || 0;
    return (parseFloat(parts[0]) || 0) * 60 + (parseFloat(parts[1]) || 0);
  }

  function setStatus(msg, type = "") {
    status.textContent = msg;
    status.className = "status " + type;
  }

  function setExportStatus(msg, type = "") {
    exportStatus.textContent = msg;
    exportStatus.className = "status " + type;
  }

  function hasRequiredPackMeta() {
    return Boolean(packName.value.trim()) && Boolean(publisher.value.trim());
  }

  function canExport() {
    return !isExporting && Boolean(jobId) && hasRequiredPackMeta() && segments.length >= 3;
  }

  function updateExportStateUI() {
    const hasName = Boolean(packName.value.trim());
    const hasAuthor = Boolean(publisher.value.trim());
    const hasEnoughSegs = segments.length >= 3;

    btnExport.disabled = !canExport();

    if (!hasName && !hasAuthor) {
      exportValidationTip.textContent = "必須填寫「貼圖包名稱」及「作者」先可以匯出 zip。";
      exportValidationTip.className = "validation-tip missing";
    } else if (!hasName) {
      exportValidationTip.textContent = "必須填寫「貼圖包名稱」先可以匯出 zip。";
      exportValidationTip.className = "validation-tip missing";
    } else if (!hasAuthor) {
      exportValidationTip.textContent = "必須填寫「作者」先可以匯出 zip。";
      exportValidationTip.className = "validation-tip missing";
    } else if (!hasEnoughSegs) {
      exportValidationTip.textContent = `最少需要 3 張片段先可以匯出（目前 ${segments.length}/3 張）。`;
      exportValidationTip.className = "validation-tip missing";
    } else {
      exportValidationTip.textContent = "資料已齊全，可以匯出 zip。";
      exportValidationTip.className = "validation-tip";
    }
  }

  function applyLoadedVideo(data) {
    jobId = data.job_id;
    duration = data.duration || 0;
    isVideoSeeking = false;
    queuedAfterSeekTime = null;
    video.src = data.video_url + "?t=" + Date.now();
    video.load();
    setStatus(`已載入：${data.title}`, "ok");
    totalTimeEl.textContent = formatTime(duration);
    renderSegments();
  }

  function resetWorkspaceAfterTempClear() {
    clearClipPreviewSession({ pauseVideo: true });
    jobId = null;
    duration = 0;
    segments = [];
    isVideoSeeking = false;
    queuedAfterSeekTime = null;

    video.pause();
    video.removeAttribute("src");
    video.load();

    showCropOverlay(false);
    noVideo.style.display = "flex";
    noVideo.innerHTML = `
      <p>輸入 YouTube 連結按「載入」，或按「上傳本地片」</p>
      <p class="hint">支援 MP4 / MOV / WebM / MKV；亦可匯入舊 Pack (.zip) 再編輯</p>
    `;

    progressBar.style.width = "0%";
    progressHandle.style.left = "0%";
    curTimeEl.textContent = "0:00";
    totalTimeEl.textContent = "0:00";
    btnPlay.textContent = "▶";
    setExportStatus("");
    renderSegments();
  }

  packName.addEventListener("input", updateExportStateUI);
  publisher.addEventListener("input", updateExportStateUI);

  // ---------- Bounded Clip Preview & Audio Sync Engine ----------
  function clearClipPreviewSession({ pauseVideo = false } = {}) {
    if (previewAudio) {
      try {
        previewAudio.pause();
        previewAudio.src = "";
      } catch (_) {}
      previewAudio = null;
    }

    if (activeClipSession) {
      if (activeClipSession.stopTimer) {
        clearTimeout(activeClipSession.stopTimer);
      }
      if (activeClipSession.delayTimer) {
        clearTimeout(activeClipSession.delayTimer);
      }
      if (typeof activeClipSession.prevMuted === "boolean") {
        video.muted = activeClipSession.prevMuted;
      }
      activeClipSession = null;
    }

    if (pauseVideo && !video.paused) {
      video.pause();
    }
  }

  function playBoundedVideoClip(start, end, audioOffset = 0) {
    if (!video.src) return;

    clearClipPreviewSession({ pauseVideo: true });

    const safeStart = Math.max(0, start);
    const safeEnd = Math.min(duration || end, end);
    const clipDuration = Math.max(0.1, safeEnd - safeStart);
    const clampedOffset = Math.max(-2, Math.min(2, Number(audioOffset) || 0));

    const prevMuted = video.muted;
    video.muted = true;

    const audioEl = new Audio(video.currentSrc || video.src);
    audioEl.preload = "auto";
    previewAudio = audioEl;

    const session = {
      endTime: safeEnd,
      stopTimer: null,
      delayTimer: null,
      prevMuted,
    };
    activeClipSession = session;

    const startPlayback = () => {
      if (activeClipSession !== session) return;

      video.play().catch(() => {});

      if (clampedOffset > 0) {
        audioEl.currentTime = safeStart;
        session.delayTimer = setTimeout(() => {
          if (activeClipSession === session && previewAudio === audioEl) {
            audioEl.play().catch(() => {});
          }
        }, Math.round(clampedOffset * 1000));
      } else {
        audioEl.currentTime = Math.max(0, safeStart + clampedOffset);
        audioEl.play().catch(() => {});
      }

      session.stopTimer = setTimeout(() => {
        if (activeClipSession === session) {
          renderProgressAtTime(safeEnd);
          safeSeekVideo(safeEnd);
          clearClipPreviewSession({ pauseVideo: true });
        }
      }, Math.round(clipDuration * 1000) + 40);
    };

    let videoReady = false;
    let audioReady = false;
    let started = false;

    const tryStart = () => {
      if (started || activeClipSession !== session) return;
      if (videoReady && audioReady) {
        started = true;
        startPlayback();
      }
    };

    const onVideoSeeked = () => {
      video.removeEventListener("seeked", onVideoSeeked);
      videoReady = true;
      tryStart();
    };

    const onAudioReady = () => {
      audioEl.removeEventListener("seeked", onAudioReady);
      audioEl.removeEventListener("canplay", onAudioReady);
      audioReady = true;
      tryStart();
    };

    video.addEventListener("seeked", onVideoSeeked);
    audioEl.addEventListener("seeked", onAudioReady);
    audioEl.addEventListener("canplay", onAudioReady);

    renderProgressAtTime(safeStart);
    safeSeekVideo(safeStart);

    setTimeout(() => {
      if (!started && activeClipSession === session) {
        started = true;
        video.removeEventListener("seeked", onVideoSeeked);
        audioEl.removeEventListener("seeked", onAudioReady);
        audioEl.removeEventListener("canplay", onAudioReady);
        startPlayback();
      }
    }, 300);
  }

  function playExistingStickerItem(item) {
    clearClipPreviewSession({ pauseVideo: true });
    if (item.audio_url) {
      const audioEl = new Audio(item.audio_url);
      previewAudio = audioEl;
      audioEl.addEventListener("ended", () => {
        if (previewAudio === audioEl) {
          previewAudio = null;
        }
      });
      audioEl.play().catch(() => {});
    }
  }

  function playPreview(item) {
    if (item.kind === "existing") {
      playExistingStickerItem(item);
    } else if (item.kind === "video") {
      playBoundedVideoClip(item.start, item.end, item.audio_offset || 0);
    }
  }

  // ---------- Video & Timeline (drag UI only, seek once on release) ----------
  function renderProgressAtTime(sec) {
    if (!duration) return;
    const clamped = Math.max(0, Math.min(duration, sec));
    const pct = (clamped / duration) * 100;
    progressBar.style.width = pct + "%";
    progressHandle.style.left = pct + "%";
    curTimeEl.textContent = formatTime(clamped);
  }

  function safeSeekVideo(targetSec) {
    if (!duration || !video.src) return;
    const clamped = Math.max(0, Math.min(duration, targetSec));
    if (isVideoSeeking) {
      queuedAfterSeekTime = clamped;
      return;
    }
    isVideoSeeking = true;
    try {
      video.currentTime = clamped;
    } catch (_) {
      isVideoSeeking = false;
    }
  }

  video.addEventListener("seeking", () => {
    isVideoSeeking = true;
  });

  video.addEventListener("seeked", () => {
    isVideoSeeking = false;
    if (queuedAfterSeekTime !== null && !isDraggingTimeline) {
      const next = queuedAfterSeekTime;
      queuedAfterSeekTime = null;
      safeSeekVideo(next);
    }
  });

  function schedulePlaybackUiUpdate() {
    if (isDraggingTimeline || playbackUiRafId) return;
    playbackUiRafId = requestAnimationFrame(() => {
      playbackUiRafId = null;
      if (isDraggingTimeline || !duration) return;
      renderProgressAtTime(video.currentTime);

      if (activeClipSession && video.currentTime >= activeClipSession.endTime - 0.015) {
        const endTarget = activeClipSession.endTime;
        clearClipPreviewSession({ pauseVideo: true });
        safeSeekVideo(endTarget);
        renderProgressAtTime(endTarget);
      }
    });
  }

  function computeTimeFromClientX(clientX) {
    const rect = timeline.getBoundingClientRect();
    if (!rect.width || !duration) return 0;
    let pct = (clientX - rect.left) / rect.width;
    pct = Math.max(0, Math.min(1, pct));
    return pct * duration;
  }

  function flushDragUi() {
    dragUiRafId = null;
    if (!isDraggingTimeline || pendingDragClientX === null || !duration) return;
    const target = computeTimeFromClientX(pendingDragClientX);
    scrubbedTime = target;
    renderProgressAtTime(target);
  }

  function queueDragUi(clientX) {
    if (!duration) return;
    pendingDragClientX = clientX;
    if (!dragUiRafId) {
      dragUiRafId = requestAnimationFrame(flushDragUi);
    }
  }

  function finishTimelineDrag(clientX) {
    if (!isDraggingTimeline) return;
    isDraggingTimeline = false;
    timeline.classList.remove("dragging");

    if (dragUiRafId) {
      cancelAnimationFrame(dragUiRafId);
      dragUiRafId = null;
    }

    const finalTime =
      typeof clientX === "number" && Number.isFinite(clientX) && clientX > 0
        ? computeTimeFromClientX(clientX)
        : scrubbedTime !== null
          ? scrubbedTime
          : video.currentTime;

    scrubbedTime = null;
    pendingDragClientX = null;

    renderProgressAtTime(finalTime);
    safeSeekVideo(finalTime);

    if (wasPlayingBeforeDrag && video.src) {
      wasPlayingBeforeDrag = false;
      video.play().catch(() => {});
    }
  }

  video.addEventListener("timeupdate", schedulePlaybackUiUpdate);
  video.addEventListener("loadedmetadata", () => {
    duration = video.duration;
    totalTimeEl.textContent = formatTime(duration);
    noVideo.style.display = "none";
    showCropOverlay(true);
    initCropBox();
    renderSegments();
  });
  video.addEventListener("play", () => {
    btnPlay.textContent = "❚❚";
  });
  video.addEventListener("pause", () => {
    btnPlay.textContent = "▶";
  });

  btnPlay.addEventListener("click", () => {
    if (!video.src) return;
    clearClipPreviewSession({ pauseVideo: false });
    if (video.paused) video.play();
    else video.pause();
  });

  timeline.addEventListener("mousedown", (e) => {
    if (!duration) return;
    e.preventDefault();
    clearClipPreviewSession({ pauseVideo: false });
    wasPlayingBeforeDrag = !video.paused;
    if (wasPlayingBeforeDrag) {
      video.pause();
    }
    isDraggingTimeline = true;
    timeline.classList.add("dragging");
    const initialTime = computeTimeFromClientX(e.clientX);
    scrubbedTime = initialTime;
    renderProgressAtTime(initialTime);
  });

  window.addEventListener("mousemove", (e) => {
    if (!isDraggingTimeline) return;
    queueDragUi(e.clientX);
  });

  window.addEventListener("mouseup", (e) => {
    if (isDraggingTimeline) {
      finishTimelineDrag(e.clientX);
    }
  });

  window.addEventListener("blur", () => {
    if (isDraggingTimeline) {
      finishTimelineDrag(null);
    }
  });

  // ---------- Instant Preview on Audio Offset Change ----------
  function triggerDraftClipPreview(silentValidation = false) {
    if (!jobId || !video.src) {
      if (!silentValidation) alert("請先載入 YouTube 影片或上傳本地影片");
      return;
    }
    const start = parseTime(startInput.value);
    const end = parseTime(endInput.value);
    if (end <= start) {
      if (!silentValidation) alert("end 必須大於 start");
      return;
    }
    if (end - start > 10) {
      if (!silentValidation) alert("每段最長 10 秒（WhatsApp 限制）");
      return;
    }
    const audioOffset = Math.max(-2, Math.min(2, parseFloat(audioOffsetInput.value) || 0));
    playBoundedVideoClip(start, end, audioOffset);
  }

  audioOffsetInput.addEventListener("input", () => {
    clearTimeout(offsetPreviewDebounce);
    offsetPreviewDebounce = setTimeout(() => {
      triggerDraftClipPreview(true);
    }, 180);
  });

  audioOffsetInput.addEventListener("change", () => {
    clearTimeout(offsetPreviewDebounce);
    triggerDraftClipPreview(true);
  });

  btnPreviewDraft.addEventListener("click", () => {
    triggerDraftClipPreview(false);
  });

  // ---------- Crop box (1:1 output frame + darkened outside area) ----------
  function showCropOverlay(visible) {
    const display = visible ? "block" : "none";
    cropBox.style.display = display;
    maskTop.style.display = display;
    maskBottom.style.display = display;
    maskLeft.style.display = display;
    maskRight.style.display = display;
  }

  function getVideoDisplayRect() {
    const wrapRect = videoWrap.getBoundingClientRect();
    const vw = video.videoWidth || 1280;
    const vh = video.videoHeight || 720;
    const scale = Math.min(wrapRect.width / vw, wrapRect.height / vh);
    const dispW = vw * scale;
    const dispH = vh * scale;
    const offsetX = (wrapRect.width - dispW) / 2;
    const offsetY = (wrapRect.height - dispH) / 2;
    return {
      wrapW: wrapRect.width,
      wrapH: wrapRect.height,
      dispW,
      dispH,
      offsetX,
      offsetY,
      minSide: Math.min(dispW, dispH),
    };
  }

  function updateCropMasks(left, top, size) {
    const { wrapW, wrapH } = getVideoDisplayRect();
    const right = left + size;
    const bottom = top + size;

    maskTop.style.left = "0px";
    maskTop.style.top = "0px";
    maskTop.style.width = `${wrapW}px`;
    maskTop.style.height = `${Math.max(0, top)}px`;

    maskBottom.style.left = "0px";
    maskBottom.style.top = `${Math.max(0, bottom)}px`;
    maskBottom.style.width = `${wrapW}px`;
    maskBottom.style.height = `${Math.max(0, wrapH - bottom)}px`;

    maskLeft.style.left = "0px";
    maskLeft.style.top = `${Math.max(0, top)}px`;
    maskLeft.style.width = `${Math.max(0, left)}px`;
    maskLeft.style.height = `${Math.max(0, size)}px`;

    maskRight.style.left = `${Math.max(0, right)}px`;
    maskRight.style.top = `${Math.max(0, top)}px`;
    maskRight.style.width = `${Math.max(0, wrapW - right)}px`;
    maskRight.style.height = `${Math.max(0, size)}px`;
  }

  function syncCropStateFromBox() {
    const { dispW, dispH, offsetX, offsetY, minSide } = getVideoDisplayRect();
    if (!dispW || !dispH || !minSide) return;

    const left = parseFloat(cropBox.style.left) || offsetX;
    const top = parseFloat(cropBox.style.top) || offsetY;
    const size = parseFloat(cropBox.style.width) || minSide * 0.7;

    crop.x = Math.max(0, Math.min(1, (left - offsetX) / dispW));
    crop.y = Math.max(0, Math.min(1, (top - offsetY) / dispH));
    crop.size = Math.max(0.05, Math.min(1, size / minSide));

    updateCropMasks(left, top, size);
  }

  function initCropBox() {
    const { dispW, dispH, offsetX, offsetY, minSide } = getVideoDisplayRect();
    if (!dispW || !dispH || !minSide) return;

    const side = Math.max(40, Math.min(minSide, minSide * crop.size));
    const left = Math.max(offsetX, Math.min(offsetX + dispW - side, offsetX + crop.x * dispW));
    const top = Math.max(offsetY, Math.min(offsetY + dispH - side, offsetY + crop.y * dispH));

    cropBox.style.left = left + "px";
    cropBox.style.top = top + "px";
    cropBox.style.width = side + "px";
    cropBox.style.height = side + "px";
    syncCropStateFromBox();
  }

  let cropDrag = null;
  let cropRafId = null;
  let pendingCropFrame = null;

  function applyCropFrame(nextLeft, nextTop, nextSize) {
    cropBox.style.left = nextLeft + "px";
    cropBox.style.top = nextTop + "px";
    cropBox.style.width = nextSize + "px";
    cropBox.style.height = nextSize + "px";
    updateCropMasks(nextLeft, nextTop, nextSize);
  }

  cropBox.addEventListener("mousedown", (e) => {
    e.preventDefault();
    e.stopPropagation();
    const handleEl = e.target.closest(".crop-handle");
    const handle = handleEl ? handleEl.dataset.handle : "move";

    cropDrag = {
      mode: handle === "move" ? "move" : "resize",
      handle,
      startX: e.clientX,
      startY: e.clientY,
      startLeft: parseFloat(cropBox.style.left) || 0,
      startTop: parseFloat(cropBox.style.top) || 0,
      startSize: parseFloat(cropBox.style.width) || 100,
    };
  });

  window.addEventListener("mousemove", (e) => {
    if (!cropDrag) return;
    const { dispW, dispH, offsetX, offsetY, minSide } = getVideoDisplayRect();
    const dx = e.clientX - cropDrag.startX;
    const dy = e.clientY - cropDrag.startY;
    const rightEdge = cropDrag.startLeft + cropDrag.startSize;
    const bottomEdge = cropDrag.startTop + cropDrag.startSize;

    if (cropDrag.mode === "move") {
      const minLeft = offsetX;
      const maxLeft = offsetX + dispW - cropDrag.startSize;
      const minTop = offsetY;
      const maxTop = offsetY + dispH - cropDrag.startSize;

      const nextLeft = Math.max(minLeft, Math.min(maxLeft, cropDrag.startLeft + dx));
      const nextTop = Math.max(minTop, Math.min(maxTop, cropDrag.startTop + dy));
      pendingCropFrame = { left: nextLeft, top: nextTop, size: cropDrag.startSize };
    } else {
      let delta = Math.max(dx, dy);
      if (cropDrag.handle === "nw") {
        delta = Math.max(-dx, -dy);
      } else if (cropDrag.handle === "ne") {
        delta = Math.max(dx, -dy);
      } else if (cropDrag.handle === "sw") {
        delta = Math.max(-dx, dy);
      }

      let maxSize = minSide;
      if (cropDrag.handle === "se") {
        maxSize = Math.min(minSide, offsetX + dispW - cropDrag.startLeft, offsetY + dispH - cropDrag.startTop);
      } else if (cropDrag.handle === "nw") {
        maxSize = Math.min(minSide, rightEdge - offsetX, bottomEdge - offsetY);
      } else if (cropDrag.handle === "ne") {
        maxSize = Math.min(minSide, offsetX + dispW - cropDrag.startLeft, bottomEdge - offsetY);
      } else if (cropDrag.handle === "sw") {
        maxSize = Math.min(minSide, rightEdge - offsetX, offsetY + dispH - cropDrag.startTop);
      }

      const minSizePx = Math.min(40, maxSize);
      const nextSize = Math.max(minSizePx, Math.min(maxSize, cropDrag.startSize + delta));

      let nextLeft = cropDrag.startLeft;
      let nextTop = cropDrag.startTop;
      if (cropDrag.handle === "nw") {
        nextLeft = rightEdge - nextSize;
        nextTop = bottomEdge - nextSize;
      } else if (cropDrag.handle === "ne") {
        nextTop = bottomEdge - nextSize;
      } else if (cropDrag.handle === "sw") {
        nextLeft = rightEdge - nextSize;
      }

      pendingCropFrame = { left: nextLeft, top: nextTop, size: nextSize };
    }

    if (!cropRafId) {
      cropRafId = requestAnimationFrame(() => {
        cropRafId = null;
        if (pendingCropFrame) {
          applyCropFrame(pendingCropFrame.left, pendingCropFrame.top, pendingCropFrame.size);
        }
      });
    }
  });

  window.addEventListener("mouseup", () => {
    if (!cropDrag) return;
    cropDrag = null;
    if (cropRafId) {
      cancelAnimationFrame(cropRafId);
      cropRafId = null;
    }
    if (pendingCropFrame) {
      applyCropFrame(pendingCropFrame.left, pendingCropFrame.top, pendingCropFrame.size);
      pendingCropFrame = null;
    }
    syncCropStateFromBox();
  });

  window.addEventListener("resize", () => {
    if (cropBox.style.display !== "none" && video.videoWidth) {
      initCropBox();
    }
  });

  // ---------- Segment management ----------
  function renderSegments() {
    segList.innerHTML = "";
    markersEl.innerHTML = "";

    segments.forEach((s, i) => {
      const el = document.createElement("div");
      el.className = "seg-item";

      let thumbHtml = "";
      let infoHtml = "";

      if (s.kind === "existing") {
        if (s.preview_url) {
          thumbHtml = `<img src="${s.preview_url}" alt="sticker" style="width:32px;height:32px;object-fit:contain;border-radius:4px;flex-shrink:0;" />`;
        }
        infoHtml = `<span class="info">#${i + 1} 舊 Sticker${s.audio_url ? " 🔊" : ""}</span>`;
      } else {
        const offsetVal = Number(s.audio_offset || 0);
        const offsetText = Math.abs(offsetVal) > 0.001 ? ` [聲 ${offsetVal > 0 ? "+" : ""}${offsetVal.toFixed(1)}s]` : "";
        infoHtml = `<span class="info">#${i + 1} ${formatTime(s.start)} – ${formatTime(s.end)} (${(s.end - s.start).toFixed(1)}s)${offsetText}</span>`;
      }

      el.innerHTML = `
        ${thumbHtml}
        ${infoHtml}
        <div class="actions">
          <button data-i="${i}" class="btn-play-item" title="只播放呢段 captured 時段">🔊</button>
          <button data-i="${i}" class="btn-up" title="上">↑</button>
          <button data-i="${i}" class="btn-down" title="下">↓</button>
          <button data-i="${i}" class="btn-del" title="刪">✕</button>
        </div>
      `;
      segList.appendChild(el);

      if ((s.kind || "video") === "video" && duration > 0) {
        const m = document.createElement("div");
        m.className = "marker range";
        m.style.left = (s.start / duration * 100) + "%";
        m.style.width = ((s.end - s.start) / duration * 100) + "%";
        markersEl.appendChild(m);
      }
    });

    segCount.textContent = segments.length;
    updateExportStateUI();
  }

  segList.addEventListener("click", (e) => {
    const btn = e.target.closest("button");
    if (!btn) return;
    const i = parseInt(btn.dataset.i, 10);
    if (isNaN(i) || !segments[i]) return;

    if (btn.classList.contains("btn-del")) {
      clearClipPreviewSession({ pauseVideo: false });
      segments.splice(i, 1);
      renderSegments();
    } else if (btn.classList.contains("btn-up") && i > 0) {
      [segments[i - 1], segments[i]] = [segments[i], segments[i - 1]];
      renderSegments();
    } else if (btn.classList.contains("btn-down") && i < segments.length - 1) {
      [segments[i], segments[i + 1]] = [segments[i + 1], segments[i]];
      renderSegments();
    } else if (btn.classList.contains("btn-play-item")) {
      playPreview(segments[i]);
    }
  });

  btnSetStart.addEventListener("click", () => {
    startInput.value = formatTime(video.currentTime);
  });

  btnSetEnd.addEventListener("click", () => {
    endInput.value = formatTime(video.currentTime);
  });

  btnAddSeg.addEventListener("click", () => {
    if (!jobId || !video.src) {
      alert("請先載入 YouTube 影片或上傳本地影片");
      return;
    }
    const start = parseTime(startInput.value);
    const end = parseTime(endInput.value);
    if (end <= start) {
      alert("end 必須大於 start");
      return;
    }
    if (end - start > 10) {
      alert("每段最長 10 秒（WhatsApp 限制）");
      return;
    }
    const audioOffset = Math.max(-2, Math.min(2, parseFloat(audioOffsetInput.value) || 0));
    segments.push({
      kind: "video",
      start,
      end,
      audio_offset: audioOffset,
    });
    renderSegments();
  });

  // ---------- Cleanup Buttons with Confirmation Pop-ups ----------
  btnClearOutputs.addEventListener("click", async () => {
    const confirmed = window.confirm(
      "確定要清除所有已匯出的 Output (.zip) 嗎？\n\n" +
      "⚠️ 清除後會導致以下問題：\n" +
      "1. output 資料夾內所有已生成的 .zip 貼圖包會被永久刪除，無法復原。\n" +
      "2. 尚未儲存或下載到其他位置的貼圖包將會遺失，舊下載連結亦會失效。\n" +
      "（註：目前正在編輯中的影片與片段清單不會受影響，之後仍可重新匯出。）"
    );
    if (!confirmed) return;

    btnClearOutputs.disabled = true;
    setStatus("正在清除所有 Output (.zip)…", "loading");
    try {
      const res = await fetch("/api/clear_outputs", { method: "POST" });
      const data = await res.json();
      if (!data.ok) {
        setStatus(data.error || "清除 Output 失敗", "error");
        return;
      }
      setExportStatus("");
      setStatus(`已清除所有 Output 檔案（共 ${data.deleted || 0} 個項目）。`, "ok");
    } catch (err) {
      setStatus("清除 Output 錯誤：" + err.message, "error");
    } finally {
      btnClearOutputs.disabled = false;
      updateExportStateUI();
    }
  });

  btnClearTemp.addEventListener("click", async () => {
    const confirmed = window.confirm(
      "確定要清除所有 Temp 暫存檔案嗎？\n\n" +
      "⚠️ 清除後會導致以下問題：\n" +
      "1. 所有已下載的 YouTube 影片、已上傳的本地影片及匯入的舊貼圖素材會被立即刪除。\n" +
      "2. 目前畫面中正在編輯的所有片段清單、未匯出進度與試播預覽都會全部清空並失效。\n" +
      "3. 如需繼續製作或匯出，必須重新載入 YouTube 連結、重新上傳影片或重新匯入 .zip。\n" +
      "（註：output 資料夾內已匯出的 .zip 檔案會保留。）"
    );
    if (!confirmed) return;

    btnClearTemp.disabled = true;
    setStatus("正在清除所有 Temp 暫存檔案…", "loading");
    try {
      const res = await fetch("/api/clear_temp", { method: "POST" });
      const data = await res.json();
      if (!data.ok) {
        setStatus(data.error || "清除 Temp 失敗", "error");
        return;
      }
      resetWorkspaceAfterTempClear();
      setStatus(`已清除所有 Temp 暫存（共 ${data.deleted || 0} 個工作區），工作區已重設。`, "ok");
    } catch (err) {
      setStatus("清除 Temp 錯誤：" + err.message, "error");
    } finally {
      btnClearTemp.disabled = false;
      updateExportStateUI();
    }
  });

  // ---------- Import Existing Pack Zip ----------
  btnImportZip.addEventListener("click", () => {
    importZipInput.value = "";
    importZipInput.click();
  });

  importZipInput.addEventListener("change", async () => {
    const file = importZipInput.files && importZipInput.files[0];
    if (!file) return;

    clearClipPreviewSession({ pauseVideo: true });
    btnImportZip.disabled = true;
    setStatus(`匯入緊舊 Pack：${file.name}…`, "loading");

    try {
      const formData = new FormData();
      formData.append("file", file);
      if (jobId) formData.append("job_id", jobId);

      const res = await fetch("/api/import_pack", {
        method: "POST",
        body: formData,
      });
      const data = await res.json();
      if (!data.ok) {
        setStatus(data.error || "匯入失敗", "error");
        return;
      }

      jobId = data.job_id;
      if (data.pack_name) {
        packName.value = data.pack_name;
      }
      if (data.publisher) {
        publisher.value = data.publisher;
      }

      segments = data.items || [];
      renderSegments();
      setStatus(`已匯入 ${segments.length} 張現有 sticker！你可以直接調位、加新片再匯出`, "ok");
    } catch (err) {
      setStatus("匯入錯誤：" + err.message, "error");
    } finally {
      btnImportZip.disabled = false;
      updateExportStateUI();
    }
  });

  // ---------- Upload Local Video ----------
  btnUploadVideo.addEventListener("click", () => {
    uploadVideoInput.value = "";
    uploadVideoInput.click();
  });

  uploadVideoInput.addEventListener("change", async () => {
    const file = uploadVideoInput.files && uploadVideoInput.files[0];
    if (!file) return;

    clearClipPreviewSession({ pauseVideo: true });
    btnLoad.disabled = true;
    btnUploadVideo.disabled = true;
    setStatus(`上傳並處理緊影片：${file.name}…`, "loading");
    noVideo.style.display = "flex";
    noVideo.innerHTML = "<p>上傳及轉檔中，請稍候…</p>";

    try {
      const formData = new FormData();
      formData.append("file", file);
      if (jobId) formData.append("job_id", jobId);

      const res = await fetch("/api/upload_video", {
        method: "POST",
        body: formData,
      });
      const data = await res.json();
      if (!data.ok) {
        setStatus(data.error || "上傳失敗", "error");
        noVideo.innerHTML = "<p>上傳失敗</p><p class='hint'>" + (data.error || "") + "</p>";
        return;
      }
      applyLoadedVideo(data);
    } catch (err) {
      setStatus("上傳錯誤：" + err.message, "error");
      noVideo.innerHTML = "<p>上傳錯誤</p><p class='hint'>" + err.message + "</p>";
    } finally {
      btnLoad.disabled = false;
      btnUploadVideo.disabled = false;
      updateExportStateUI();
    }
  });

  // ---------- Load YouTube ----------
  btnLoad.addEventListener("click", async () => {
    const url = ytUrl.value.trim();
    if (!url) {
      setStatus("請先貼上 YouTube 連結或上傳本地片", "error");
      return;
    }
    clearClipPreviewSession({ pauseVideo: true });
    btnLoad.disabled = true;
    btnUploadVideo.disabled = true;
    setStatus("下載緊… 可能要等一陣（視乎影片長度）", "loading");
    noVideo.style.display = "flex";
    noVideo.innerHTML = "<p>下載中，請稍候…</p>";

    try {
      const res = await fetch("/api/download", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url, job_id: jobId }),
      });
      const data = await res.json();
      if (!data.ok) {
        setStatus(data.error || "下載失敗", "error");
        noVideo.innerHTML = "<p>下載失敗</p><p class='hint'>" + (data.error || "") + "</p>";
        return;
      }
      applyLoadedVideo(data);
    } catch (err) {
      setStatus("網絡錯誤：" + err.message, "error");
    } finally {
      btnLoad.disabled = false;
      btnUploadVideo.disabled = false;
      updateExportStateUI();
    }
  });

  // ---------- Export ----------
  btnExport.addEventListener("click", async () => {
    const trimmedName = packName.value.trim();
    const trimmedAuthor = publisher.value.trim();

    if (!trimmedName || !trimmedAuthor) {
      updateExportStateUI();
      setExportStatus("請先填寫「貼圖包名稱」及「作者」先可以匯出 zip。", "error");
      return;
    }

    if (!canExport()) {
      updateExportStateUI();
      return;
    }

    clearClipPreviewSession({ pauseVideo: true });
    isExporting = true;
    updateExportStateUI();
    setExportStatus("轉檔及打包中… 請唔好關閉", "loading");

    try {
      const res = await fetch("/api/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          job_id: jobId,
          pack_name: trimmedName,
          publisher: trimmedAuthor,
          segments,
          crop,
        }),
      });
      const data = await res.json();
      if (!data.ok) {
        setExportStatus(data.error || "匯出失敗", "error");
        return;
      }
      setExportStatus(`成功！共 ${data.count} 張。正在下載…`, "ok");
      const a = document.createElement("a");
      a.href = data.download_url;
      a.download = data.filename;
      a.click();
    } catch (err) {
      setExportStatus("錯誤：" + err.message, "error");
    } finally {
      isExporting = false;
      updateExportStateUI();
    }
  });

  // Init
  renderSegments();
})();