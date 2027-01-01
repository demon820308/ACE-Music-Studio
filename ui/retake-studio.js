import { t } from "/i18n.js";
import {
  $,
  state,
  audio as globalAudio,
  api,
  showError,
  toast,
  fmtTime,
  SONG_DRAG_TYPE,
  SVG_PLAY,
  SVG_PAUSE,
  WHOLE_SONG_MODELS,
  isWholeSongModel,
  activeModel,
  isEngineSleeping,
  startEngineBootPoll,
  MODEL_LABELS,
  openModal,
  closeAllModals,
  onModalClose,
  triggerDownload,
} from "/core.js";
import { setMode, openPickSongModal, uploadAudioFile, setRunningUI, setProgress, pollEvents, registerRetakeDropHandler, runStudioTask, renderSectionSkeletonCompare } from "/composer.js";
import { loadLibrary } from "/library.js";
import { openDetail } from "/player-detail.js";
import { refreshStatus, optimizeHighQualityAndRestart } from "/settings.js";

const TRACK_LABELS = {
  full: "整首歌",
  vocals: "人声",
  instrumental: "伴奏",
  drums: "鼓",
  bass: "贝斯",
  other: "其他",
};
const RULER_H = 22;
const CANVAS_H = 148;
const HANDLE_HIT_PX = 9;
const ZOOM_LEVELS = [1, 2, 4, 8, 16];
const RETAKE_STATE_KEY = "acemusic_retake_studio_v1";
let _retakeRestored = false;
let _saveTimer = null;

const previewAudio = new Audio();
let audioCtx = null;

const rs = {
  song: null,
  detail: null,
  duration: 0,
  track: "full",
  stems: new Set(),
  peaks: [],
  peaksLoading: false,
  zoom: 1,
  loop: false,
  snap: true,
  dstLocked: false,
  srcLocked: false,
  submode: "ai", // "ai" | "clone" | "slice"
  activeRegion: "dst", // "dst" | "src"
  dstStart: 0,
  dstEnd: 4,
  srcStart: 8,
  srcEnd: 12,
  aiStart: 0,
  aiEnd: 8,
  aiSeedMode: "random", // "random" | "fixed" | "inc"
  sliceStart: 0,
  sliceEnd: 10,
  lyrics: [], // [{ time, end, text }]
  playRange: null, // { start, end }
  abResult: null, // { url, patchId, dstStart, dstEnd, label }
  abSource: "patched",
  busy: false,
  drag: null, // { kind: 'left'|'right'|'move'|'new'|'scrub', region, anchorSec, origStart, origEnd }
};

function saveRetakeStateNow() {
  if (!_retakeRestored) return;
  if (!rs.song?.id) {
    try { localStorage.removeItem(RETAKE_STATE_KEY); } catch {}
    return;
  }
  const payload = {
    songId: rs.song.id,
    modalOpen: isModalOpen(),
    track: rs.track,
    zoom: rs.zoom,
    scrollLeft: $("retake-wave-scroll")?.scrollLeft || 0,
    loop: rs.loop,
    snap: rs.snap,
    dstLocked: rs.dstLocked,
    srcLocked: rs.srcLocked,
    submode: rs.submode,
    activeRegion: rs.activeRegion,
    dstStart: rs.dstStart,
    dstEnd: rs.dstEnd,
    srcStart: rs.srcStart,
    srcEnd: rs.srcEnd,
    aiStart: rs.aiStart,
    aiEnd: rs.aiEnd,
    sliceStart: rs.sliceStart,
    sliceEnd: rs.sliceEnd,
    cloneTrack: document.querySelector('input[name="clone_track"]:checked')?.value || "vocals",
    cloneOffset: $("clone-offset")?.value ?? "0",
    cloneFade: $("clone-fade")?.value ?? "30",
    cloneGain: $("clone-gain")?.value ?? "0",
    cloneMatchLoudness: Boolean($("clone-match-loudness")?.checked ?? true),
    aiScope: document.querySelector('input[name="ai_retake_scope"]:checked')?.value || "continue",
    aiRangeTrack: document.querySelector('input[name="ai_range_track"]:checked')?.value || "native",
    aiFade: $("ai-retake-fade")?.value ?? "80",
    aiSeed: $("ai-retake-seed")?.value ?? "",
    aiSeedMode: rs.aiSeedMode,
    abResult: rs.abResult,
    abSource: rs.abSource,
  };
  try { localStorage.setItem(RETAKE_STATE_KEY, JSON.stringify(payload)); } catch {}
}

function scheduleSaveRetakeState() {
  if (!_retakeRestored) return;
  clearTimeout(_saveTimer);
  _saveTimer = setTimeout(saveRetakeStateNow, 120);
}

const alignFrame = (sec) => Math.max(0, Math.floor((Number(sec) || 0) * 25 / 2) * 2 / 25);
const clampSec = (sec) => {
  const n = Number(sec);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, rs.duration > 0 ? Math.min(rs.duration, n) : n);
};
const snapToBar = (sec, forceFree = false) => {
  const c = clampSec(sec);
  if (forceFree || !rs.snap || !rs.peaks.length || rs.duration <= 0) return c;
  const binSec = rs.duration / rs.peaks.length;
  return clampSec(Math.round(c / binSec) * binSec);
};
const fmtPrecise = (sec) => {
  const totalCs = Math.round(Math.max(0, Number(sec) || 0) * 100);
  const m = Math.floor(totalCs / 6000);
  const rem = ((totalCs % 6000) / 100).toFixed(2).padStart(5, "0");
  return `${m}:${rem}`;
};
const parseTimeInput = (raw) => {
  const s = String(raw ?? "").trim().replace(/：/g, ":").replace(/s$/i, "");
  if (!s) return NaN;
  if (s.includes(":")) {
    const parts = s.split(":").map((p) => Number(p));
    if (parts.length === 2 && parts.every(Number.isFinite) && parts[0] >= 0 && parts[1] >= 0) {
      return parts[0] * 60 + parts[1];
    }
    if (parts.length === 3 && parts.every(Number.isFinite) && parts[0] >= 0 && parts[1] >= 0 && parts[2] >= 0) {
      return parts[0] * 3600 + parts[1] * 60 + parts[2];
    }
    return NaN;
  }
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? n : NaN;
};
const isModalOpen = () => Boolean($("modal-retake")?.classList.contains("open"));

export const isSongEncoded = (song = rs.song, detail = rs.detail) =>
  Boolean(detail?.song?.encoded ?? detail?.encoded ?? song?.encoded);

export function canAiRetakeSong(song = rs.song, detail = rs.detail) {
  if (!song) return { ok: false, reason: "请先选择一首作品", action: null };
  if (isWholeSongModel()) {
    return {
      ok: false,
      action: null,
      reason: t("retake.wholeModelUnsupported", { model: MODEL_LABELS[activeModel()] || activeModel() }),
    };
  }
  const recordedModel = detail?.options?.model || song?.model;
  if (recordedModel && WHOLE_SONG_MODELS.has(recordedModel)) {
    return {
      ok: false,
      action: null,
      reason: t("retake.recordedWholeModelUnsupported", { model: MODEL_LABELS[recordedModel] || recordedModel }),
    };
  }
  if (detail?.options?.music === false) {
    return { ok: false, action: null, reason: "纯方案作品没有音频生成游标，无法 AI 重绘。" };
  }
  if (song.source === "upload" && !isSongEncoded(song, detail)) {
    if (state.audioEncoderInstalled === false) {
      return {
        ok: false,
        action: "install_encoder",
        reason: t("retake.uploadNeedEncoder"),
      };
    }
    return {
      ok: false,
      action: "encode",
      reason: t("retake.uploadNeedEncode"),
    };
  }
  return { ok: true, reason: "", action: null };
}

function stopPreview() {
  previewAudio.pause();
  rs.playRange = null;
  syncPlayBtn();
}

function syncPlayBtn() {
  const btn = $("btn-retake-play");
  if (!btn) return;
  const playing = !previewAudio.paused && !previewAudio.ended;
  btn.innerHTML = playing ? SVG_PAUSE : SVG_PLAY;
}

function currentTrackUrl(sid = rs.song?.id, track = rs.track) {
  if (!sid) return "";
  return track === "full" ? `/api/sessions/${sid}/mp3` : `/api/studio/stems/${sid}/${track}`;
}

function playPreviewUrl(url, startSec = 0, stopAt = null) {
  if (!url) return;
  if (!globalAudio.paused) globalAudio.pause();
  const sameSrc = previewAudio.datasetSrc === url;
  if (!sameSrc) {
    previewAudio.src = url;
    previewAudio.datasetSrc = url;
  }
  rs.playRange = stopAt !== null ? { start: Math.max(0, startSec), end: stopAt } : null;
  const seekAndPlay = () => {
    try {
      previewAudio.currentTime = Math.max(0, startSec);
    } catch { /* ignore */ }
    previewAudio.play().catch((err) => showError(err.message));
  };
  if (sameSrc && previewAudio.readyState >= 1) {
    seekAndPlay();
  } else {
    previewAudio.onloadedmetadata = () => {
      previewAudio.onloadedmetadata = null;
      if (previewAudio.duration > 0 && rs.duration <= 0) rs.duration = previewAudio.duration;
      seekAndPlay();
    };
    previewAudio.load();
  }
}

previewAudio.ontimeupdate = () => {
  const cur = previewAudio.currentTime || 0;
  if (rs.playRange && cur >= rs.playRange.end) {
    if (rs.loop && rs.playRange.end - rs.playRange.start >= 0.1) {
      previewAudio.currentTime = rs.playRange.start;
      return;
    }
    stopPreview();
    return;
  }
  const total = previewAudio.duration || rs.duration || 0;
  if ($("retake-wave-time")) {
    $("retake-wave-time").textContent = `${fmtPrecise(cur)} / ${fmtPrecise(total)}`;
  }
  highlightPlayingLyric(cur);
  drawWaveform();
};
previewAudio.onplay = syncPlayBtn;
previewAudio.onpause = syncPlayBtn;
previewAudio.onended = () => {
  if (rs.loop && rs.playRange) {
    previewAudio.currentTime = rs.playRange.start;
    previewAudio.play().catch(() => {});
    return;
  }
  rs.playRange = null;
  syncPlayBtn();
  drawWaveform();
};

onModalClose(() => {
  if (!isModalOpen()) stopPreview();
  scheduleSaveRetakeState();
});

// --- Active Region Helpers ---
function getEditableRegion(regionKey = null) {
  if (rs.submode === "clone") {
    const key = regionKey || rs.activeRegion;
    return key === "dst"
      ? { key: "dst", start: rs.dstStart, end: rs.dstEnd, hasEnd: true }
      : { key: "src", start: rs.srcStart, end: rs.srcEnd, hasEnd: true };
  }
  if (rs.submode === "ai") {
    const scope = document.querySelector('input[name="ai_retake_scope"]:checked')?.value || "continue";
    return { key: "ai", start: rs.aiStart, end: scope === "range" ? rs.aiEnd : rs.duration, hasEnd: scope === "range" };
  }
  return { key: "slice", start: rs.sliceStart, end: rs.sliceEnd, hasEnd: true };
}

const isRegionLocked = (key) => (key === "dst" && rs.dstLocked) || (key === "src" && rs.srcLocked);

function syncLockUI() {
  const apply = (key, locked) => {
    const btn = $(`btn-lock-${key}`);
    if (btn) {
      btn.textContent = locked ? "🔒" : "🔓";
      btn.classList.toggle("active", locked);
      btn.title = locked ? `${key === "dst" ? "坏段" : "好段"}已锁定，点击解锁` : `锁定${key === "dst" ? "坏段" : "好段"}，防止误操作`;
    }
    if ($(`badge-lock-${key}`)) $(`badge-lock-${key}`).hidden = !locked;
    $(`btn-pick-${key}`)?.classList.toggle("locked", locked);
    if ($(`btn-mark-${key}-in`)) $(`btn-mark-${key}-in`).disabled = locked;
    if ($(`btn-mark-${key}-out`)) $(`btn-mark-${key}-out`).disabled = locked;
    if ($(`clone-${key}-start`)) $(`clone-${key}-start`).disabled = locked;
    if ($(`clone-${key}-end`)) $(`clone-${key}-end`).disabled = locked;
    document.querySelectorAll(`#modal-retake .nudge-btn[data-nudge="${key}Start"], #modal-retake .nudge-btn[data-nudge="${key}End"]`)
      .forEach((b) => { b.disabled = locked; });
  };
  apply("dst", rs.dstLocked);
  apply("src", rs.srcLocked);
  drawWaveform();
  scheduleSaveRetakeState();
}

function setEditableRegion(key, start, end) {
  if (isRegionLocked(key)) return false;
  let s = clampSec(start);
  let e = clampSec(end);
  if (key === "ai") {
    const scope = document.querySelector('input[name="ai_retake_scope"]:checked')?.value || "continue";
    if (scope === "range" && e < s) [s, e] = [e, s];
    s = alignFrame(s);
    rs.aiStart = s;
    if (scope === "range") rs.aiEnd = Math.max(Math.min(rs.duration, s + 0.16), e);
  } else {
    if (e < s) [s, e] = [e, s];
    e = Math.min(rs.duration || e, Math.max(e, s + 0.1));
    if (key === "dst") { rs.dstStart = s; rs.dstEnd = e; }
    else if (key === "src") { rs.srcStart = s; rs.srcEnd = e; }
    else if (key === "slice") { rs.sliceStart = s; rs.sliceEnd = e; }
  }
  syncInputsFromState();
  scheduleSaveRetakeState();
  return true;
}

// --- Waveform Canvas Sizing, Zoom & Scroll ---
function getCanvasLogicalWidth() {
  const scroll = $("retake-wave-scroll");
  const base = Math.max(640, (scroll?.clientWidth || 1080) - 2);
  return Math.round(base * rs.zoom);
}

function resizeWaveformCanvas() {
  const canvas = $("retake-waveform");
  const wrap = $("retake-wave-wrap");
  if (!canvas || !wrap) return;
  const w = getCanvasLogicalWidth();
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  wrap.style.width = `${w}px`;
  canvas.style.width = `${w}px`;
  canvas.style.height = `${CANVAS_H}px`;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(CANVAS_H * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(CANVAS_H * dpr);
  }
  drawWaveform();
}

function setZoom(nextZoom, anchorRatio = null) {
  const scroll = $("retake-wave-scroll");
  const clamped = Math.max(1, Math.min(16, nextZoom));
  let anchorSec = null;
  if (scroll && rs.duration > 0) {
    const oldW = getCanvasLogicalWidth();
    const viewPos = anchorRatio !== null ? anchorRatio * scroll.clientWidth : scroll.clientWidth * 0.5;
    anchorSec = ((scroll.scrollLeft + viewPos) / Math.max(1, oldW)) * rs.duration;
  }
  rs.zoom = clamped;
  document.querySelectorAll("#retake-zoom-pills [data-zoom]").forEach((b) => {
    b.classList.toggle("active", Number(b.dataset.zoom) === rs.zoom);
  });
  resizeWaveformCanvas();
  if (scroll && anchorSec !== null && rs.duration > 0) {
    const newW = getCanvasLogicalWidth();
    const viewPos = anchorRatio !== null ? anchorRatio * scroll.clientWidth : scroll.clientWidth * 0.5;
    scroll.scrollLeft = Math.max(0, (anchorSec / rs.duration) * newW - viewPos);
  }
  drawMinimap();
  scheduleSaveRetakeState();
}

function scrollWaveToSec(sec) {
  const scroll = $("retake-wave-scroll");
  if (!scroll || rs.duration <= 0) return;
  const w = getCanvasLogicalWidth();
  const targetX = (sec / rs.duration) * w;
  scroll.scrollTo({ left: Math.max(0, targetX - scroll.clientWidth * 0.35), behavior: "smooth" });
}

function drawRegionBox(ctx, x0, x1, h, fill, stroke, label, drawRightHandle = true, locked = false) {
  const left = Math.min(x0, x1);
  const right = Math.max(x0, x1);
  ctx.fillStyle = fill;
  ctx.fillRect(left, RULER_H, Math.max(2, right - left), h - RULER_H);

  // Crisp 1.5px hairline + top/bottom inward corner flags so waveform head/tail stay unobstructed
  const drawHandle = (x, dir) => {
    ctx.save();
    if (locked) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(x, RULER_H);
      ctx.lineTo(x, h);
      ctx.stroke();
      ctx.setLineDash([]);
    } else {
      ctx.fillStyle = stroke;
      ctx.fillRect(x - 0.75, RULER_H, 1.5, h - RULER_H);
    }
    ctx.fillStyle = stroke;
    // Top inward flag (sits in the 8px top margin above peaks)
    ctx.beginPath();
    ctx.moveTo(x, RULER_H);
    ctx.lineTo(x + dir * 8, RULER_H);
    ctx.lineTo(x + dir * 8, RULER_H + 5);
    ctx.lineTo(x, RULER_H + 10);
    ctx.closePath();
    ctx.fill();
    // Bottom inward tick
    ctx.fillRect(dir > 0 ? x : x - 6, h - 3, 6, 3);
    ctx.restore();
  };

  drawHandle(left, 1);
  if (drawRightHandle) drawHandle(right, -1);

  const text = locked && label ? `🔒 ${label}` : label;
  if (text) {
    ctx.font = "11px system-ui, -apple-system, sans-serif";
    const tw = ctx.measureText(text).width;
    const lx = Math.min(Math.max(4, left + 11), Math.max(4, ctx.canvas.width / (Math.min(2, window.devicePixelRatio || 1)) - tw - 14));
    ctx.fillStyle = "rgba(0,0,0,0.68)";
    ctx.fillRect(lx - 3, RULER_H + 4, tw + 8, 16);
    ctx.fillStyle = "#ffffff";
    ctx.fillText(text, lx + 1, RULER_H + 15);
  }
}

function drawWaveform() {
  const canvas = $("retake-waveform");
  if (!canvas) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = canvas.width / dpr;
  const h = canvas.height / dpr;
  const ctx = canvas.getContext("2d");
  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, w, h);

  const dur = rs.duration || 1;
  const secToX = (s) => Math.max(0, Math.min(w, (s / dur) * w));

  // 1. Top time ruler
  ctx.fillStyle = "rgba(255, 255, 255, 0.04)";
  ctx.fillRect(0, 0, w, RULER_H);
  ctx.strokeStyle = "rgba(255, 255, 255, 0.12)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, RULER_H);
  ctx.lineTo(w, RULER_H);
  ctx.stroke();

  const pxPerSec = w / dur;
  const stepSec = pxPerSec > 70 ? 1 : (pxPerSec > 32 ? 2 : (pxPerSec > 14 ? 5 : (pxPerSec > 6 ? 10 : 30)));
  ctx.fillStyle = "rgba(255, 255, 255, 0.52)";
  ctx.font = "10px ui-monospace, SFMono-Regular, Menlo, monospace";
  for (let t = 0; t <= dur; t += stepSec) {
    const x = Math.round(secToX(t)) + 0.5;
    ctx.strokeStyle = "rgba(255, 255, 255, 0.16)";
    ctx.beginPath();
    ctx.moveTo(x, RULER_H - 6);
    ctx.lineTo(x, RULER_H);
    ctx.stroke();
    ctx.fillText(fmtTime(t), x + 3, 13);
  }

  // 2. Waveform bars
  const mid = RULER_H + (h - RULER_H) / 2;
  const maxBarH = h - RULER_H - 16;
  if (rs.peaks.length > 0) {
    const step = w / rs.peaks.length;
    const barW = Math.max(1.2, step * 0.68);
    const barPad = (step - barW) / 2;
    ctx.fillStyle = "rgba(226, 232, 240, 0.65)";
    for (let i = 0; i < rs.peaks.length; i++) {
      const bh = Math.max(2, rs.peaks[i] * maxBarH);
      ctx.fillRect(i * step + barPad, mid - bh / 2, barW, bh);
    }
  } else {
    ctx.fillStyle = "rgba(255, 255, 255, 0.35)";
    ctx.font = "12px system-ui, sans-serif";
    ctx.fillText(rs.peaksLoading ? "正在解析真实音频波形..." : "暂无波形数据", 16, mid + 4);
  }

  // 3. Highlighted regions with handles
  if (rs.submode === "clone") {
    drawRegionBox(ctx, secToX(rs.dstStart), secToX(rs.dstEnd), h, "rgba(239, 68, 68, 0.24)", "#ef4444", "坏段", true, rs.dstLocked);
    drawRegionBox(ctx, secToX(rs.srcStart), secToX(rs.srcEnd), h, "rgba(34, 197, 94, 0.22)", "#22c55e", "好段", true, rs.srcLocked);
  } else if (rs.submode === "ai") {
    const scope = document.querySelector('input[name="ai_retake_scope"]:checked')?.value || "continue";
    const x0 = secToX(rs.aiStart);
    const x1 = scope === "range" ? secToX(rs.aiEnd) : w;
    drawRegionBox(ctx, x0, x1, h, "rgba(249, 115, 22, 0.22)", "#f97316", scope === "range" ? "AI重绘区" : "从此处续写", scope === "range");
  } else {
    drawRegionBox(ctx, secToX(rs.sliceStart), secToX(rs.sliceEnd), h, "rgba(56, 189, 248, 0.24)", "#38bdf8", "切片");
  }

  // 4. Playhead
  const cur = previewAudio.currentTime || 0;
  if (cur > 0 && rs.duration > 0) {
    const px = secToX(cur);
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(px, 0);
    ctx.lineTo(px, h);
    ctx.stroke();
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.moveTo(px - 5, 0);
    ctx.lineTo(px + 5, 0);
    ctx.lineTo(px, 7);
    ctx.closePath();
    ctx.fill();
  }

  ctx.restore();
  drawMinimap();
}

function drawMinimap() {
  const canvas = $("retake-minimap");
  const wrap = $("retake-minimap-wrap");
  const scroll = $("retake-wave-scroll");
  if (!canvas || !wrap) return;
  const w = Math.max(120, wrap.clientWidth || 720);
  const h = 24;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  const ctx = canvas.getContext("2d");
  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, w, h);

  const dur = rs.duration || 1;
  const secToX = (s) => Math.max(0, Math.min(w, (s / dur) * w));

  // Full-song waveform silhouette
  if (rs.peaks.length > 0) {
    const step = w / rs.peaks.length;
    const barW = Math.max(1, step);
    const mid = h / 2;
    ctx.fillStyle = "rgba(226, 232, 240, 0.34)";
    for (let i = 0; i < rs.peaks.length; i++) {
      const bh = Math.max(1.5, rs.peaks[i] * (h - 6));
      ctx.fillRect(i * step, mid - bh / 2, barW, bh);
    }
  }

  // Regions overlay
  const drawMiniReg = (s0, s1, fill, edge) => {
    const x0 = secToX(Math.min(s0, s1));
    const x1 = secToX(Math.max(s0, s1));
    ctx.fillStyle = fill;
    ctx.fillRect(x0, 0, Math.max(2, x1 - x0), h);
    ctx.fillStyle = edge;
    ctx.fillRect(x0, 0, 1.5, h);
    ctx.fillRect(Math.max(x0, x1 - 1.5), 0, 1.5, h);
  };
  if (rs.submode === "clone") {
    drawMiniReg(rs.dstStart, rs.dstEnd, "rgba(239, 68, 68, 0.35)", "#ef4444");
    drawMiniReg(rs.srcStart, rs.srcEnd, "rgba(34, 197, 94, 0.35)", "#22c55e");
  } else if (rs.submode === "ai") {
    const scope = document.querySelector('input[name="ai_retake_scope"]:checked')?.value || "continue";
    drawMiniReg(rs.aiStart, scope === "range" ? rs.aiEnd : dur, "rgba(249, 115, 22, 0.35)", "#f97316");
  } else {
    drawMiniReg(rs.sliceStart, rs.sliceEnd, "rgba(56, 189, 248, 0.35)", "#38bdf8");
  }

  // Playhead
  const cur = previewAudio.currentTime || 0;
  if (cur > 0 && rs.duration > 0) {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(secToX(cur) - 0.75, 0, 1.5, h);
  }

  // Viewport frame
  if (scroll) {
    const totalW = Math.max(1, getCanvasLogicalWidth());
    const vx = (scroll.scrollLeft / totalW) * w;
    const vw = Math.max(16, Math.min(w, (scroll.clientWidth / totalW) * w));
    ctx.fillStyle = "rgba(255, 255, 255, 0.14)";
    ctx.fillRect(vx, 0.75, vw, h - 1.5);
    ctx.strokeStyle = "rgba(255, 255, 255, 0.78)";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(vx + 0.75, 0.75, Math.max(2, vw - 1.5), h - 1.5);
  }
  ctx.restore();
}

// --- Real Waveform Loader (Backend Peaks + Web Audio API Fallback) ---
async function decodePeaksInBrowser(url, bins = 1000) {
  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  const buf = await resp.arrayBuffer();
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!audioCtx) audioCtx = new Ctx();
  const audioBuf = await audioCtx.decodeAudioData(buf);
  const ch0 = audioBuf.getChannelData(0);
  const ch1 = audioBuf.numberOfChannels > 1 ? audioBuf.getChannelData(1) : ch0;
  const n = ch0.length;
  const peaks = new Array(bins);
  let top = 0;
  for (let i = 0; i < bins; i++) {
    const a = Math.floor((i * n) / bins);
    const b = Math.max(a + 1, Math.floor(((i + 1) * n) / bins));
    const step = Math.max(1, Math.floor((b - a) / 64));
    let m = 0;
    for (let j = a; j < b; j += step) {
      const v = Math.max(Math.abs(ch0[j]), Math.abs(ch1[j]));
      if (v > m) m = v;
    }
    peaks[i] = m;
    if (m > top) top = m;
  }
  if (top > 1e-6) {
    for (let i = 0; i < bins; i++) peaks[i] = Number((peaks[i] / top).toFixed(4));
  }
  return { duration: audioBuf.duration, peaks };
}

async function loadPeaks(sid, track) {
  rs.peaks = [];
  rs.peaksLoading = true;
  drawWaveform();
  try {
    const data = await api(`/api/studio/audio/peaks?id=${encodeURIComponent(sid)}&track=${encodeURIComponent(track)}&bins=1000`);
    if (rs.song?.id !== sid || rs.track !== track) return;
    rs.peaks = Array.isArray(data.peaks) ? data.peaks : [];
    if (data.duration > 0) rs.duration = data.duration;
  } catch {
    // Fallback: decode directly in browser via Web Audio API so real waveform always shows
    try {
      const url = currentTrackUrl(sid, track);
      const dec = await decodePeaksInBrowser(url, 1000);
      if (rs.song?.id !== sid || rs.track !== track) return;
      rs.peaks = dec.peaks;
      if (dec.duration > 0) rs.duration = dec.duration;
    } catch {
      rs.peaks = [];
    }
  } finally {
    if (rs.song?.id === sid && rs.track === track) {
      rs.peaksLoading = false;
      if ($("retake-wave-time")) $("retake-wave-time").textContent = `${fmtPrecise(previewAudio.currentTime || 0)} / ${fmtPrecise(rs.duration)}`;
      resizeWaveformCanvas();
    }
  }
}

// --- Lyrics Timestamp Parser & Locator ---
function parseAlignedLyrics(detail) {
  const out = [];
  const aligned = detail?.aligned_lyrics;
  if (Array.isArray(aligned) && aligned.length) {
    for (let i = 0; i < aligned.length; i++) {
      const it = aligned[i];
      const text = String(it.text ?? it.line ?? "").trim();
      if (!text) continue;
      const start = Number(it.start ?? it.time ?? 0);
      const nextStart = i + 1 < aligned.length ? Number(aligned[i + 1].start ?? aligned[i + 1].time ?? start + 4) : (rs.duration || start + 4);
      const end = Number(it.end ?? nextStart);
      out.push({ time: start, end: Math.max(start + 0.3, end), text });
    }
    return out;
  }
  const raw = String(detail?.lyrics || detail?.options?.lyrics || "").trim();
  if (!raw) return [];
  const lrcRe = /^\[(\d{1,2}):(\d{2}(?:\.\d{1,3})?)\]\s*(.*)$/;
  const lines = raw.split(/\r?\n/);
  const timed = [];
  for (const line of lines) {
    const m = line.trim().match(lrcRe);
    if (m && m[3].trim()) {
      timed.push({ time: Number(m[1]) * 60 + Number(m[2]), end: null, text: m[3].trim() });
    }
  }
  if (timed.length) {
    for (let i = 0; i < timed.length; i++) {
      timed[i].end = i + 1 < timed.length ? Math.max(timed[i].time + 0.3, timed[i + 1].time) : Math.max(timed[i].time + 2, rs.duration || timed[i].time + 4);
    }
    return timed;
  }
  // Plain untimed lyrics
  return lines
    .map((l) => l.trim())
    .filter((l) => l && !/^\[.*\]$/.test(l))
    .map((text) => ({ time: null, end: null, text }));
}

function renderLyricsLocator() {
  const box = $("retake-lyrics-list");
  if (!box) return;
  box.innerHTML = "";
  if (!rs.lyrics.length) {
    box.innerHTML = '<div class="retake-lyrics-empty">暂无歌词（纯音乐或未填歌词）</div>';
    return;
  }
  const hasTimed = rs.lyrics.some((l) => l.time !== null);
  if (!hasTimed) {
    const tip = document.createElement("div");
    tip.className = "retake-lyrics-empty";
    tip.textContent = "当前歌词尚无时间戳，点击右上角「AI 对齐歌词」即可按句一键定位坏段 / 好段。";
    box.appendChild(tip);
  }
  rs.lyrics.forEach((line, idx) => {
    const row = document.createElement("div");
    row.className = "retake-lyric-row";
    row.dataset.lidx = String(idx);

    const tSpan = document.createElement("span");
    tSpan.className = "retake-lyric-time";
    tSpan.textContent = line.time !== null ? fmtPrecise(line.time) : "--:--";

    const txt = document.createElement("span");
    txt.className = "retake-lyric-text";
    txt.textContent = line.text;

    if (line.time !== null) {
      const jump = () => {
        playPreviewUrl(currentTrackUrl(), line.time, line.end);
        scrollWaveToSec(line.time);
      };
      tSpan.onclick = jump;
      txt.onclick = jump;

      const acts = document.createElement("div");
      acts.className = "retake-lyric-acts";
      if (rs.submode === "clone") {
        const bDst = document.createElement("button");
        bDst.type = "button";
        bDst.className = "retake-lyric-tag dst";
        bDst.textContent = "坏段";
        bDst.onclick = (e) => {
          e.stopPropagation();
          if (isRegionLocked("dst")) return toast("坏段已锁定，请先解锁");
          rs.activeRegion = "dst";
          $("btn-pick-dst")?.classList.add("active");
          $("btn-pick-src")?.classList.remove("active");
          setEditableRegion("dst", line.time, line.end);
          if (rs.zoom < 4) setZoom(4);
          scrollWaveToSec(line.time);
          playPreviewUrl(currentTrackUrl(), line.time, line.end);
        };
        const bSrc = document.createElement("button");
        bSrc.type = "button";
        bSrc.className = "retake-lyric-tag src";
        bSrc.textContent = "好段";
        bSrc.onclick = (e) => {
          e.stopPropagation();
          if (isRegionLocked("src")) return toast("好段已锁定，请先解锁");
          rs.activeRegion = "src";
          $("btn-pick-src")?.classList.add("active");
          $("btn-pick-dst")?.classList.remove("active");
          setEditableRegion("src", line.time, line.end);
          if (rs.zoom < 4) setZoom(4);
          scrollWaveToSec(line.time);
          playPreviewUrl(currentTrackUrl(), line.time, line.end);
        };
        acts.append(bDst, bSrc);
      } else {
        const bSel = document.createElement("button");
        bSel.type = "button";
        bSel.className = "retake-lyric-tag sel";
        bSel.textContent = "选此句";
        bSel.onclick = (e) => {
          e.stopPropagation();
          setEditableRegion(rs.submode === "ai" ? "ai" : "slice", line.time, line.end);
          if (rs.zoom < 4) setZoom(4);
          scrollWaveToSec(line.time);
          playPreviewUrl(currentTrackUrl(), line.time, line.end);
        };
        acts.append(bSel);
      }
      row.append(tSpan, txt, acts);
    } else {
      row.append(tSpan, txt);
    }
    box.appendChild(row);
  });
}

function highlightPlayingLyric(sec) {
  const rows = document.querySelectorAll("#retake-lyrics-list .retake-lyric-row");
  rows.forEach((row) => {
    const idx = Number(row.dataset.lidx);
    const l = rs.lyrics[idx];
    const active = Boolean(l && l.time !== null && sec >= l.time && sec < l.end);
    row.classList.toggle("playing", active);
  });
}

// --- Sync UI ---
function syncInputsFromState() {
  if ($("clone-dst-start")) $("clone-dst-start").value = fmtPrecise(rs.dstStart);
  if ($("clone-dst-end")) $("clone-dst-end").value = fmtPrecise(rs.dstEnd);
  if ($("clone-src-start")) $("clone-src-start").value = fmtPrecise(rs.srcStart);
  if ($("clone-src-end")) $("clone-src-end").value = fmtPrecise(rs.srcEnd);
  if ($("lbl-dst-span")) $("lbl-dst-span").textContent = `${fmtPrecise(rs.dstStart)} - ${fmtPrecise(rs.dstEnd)}`;
  if ($("lbl-src-span")) $("lbl-src-span").textContent = `${fmtPrecise(rs.srcStart)} - ${fmtPrecise(rs.srcEnd)}`;

  if ($("ai-retake-start")) $("ai-retake-start").value = fmtPrecise(alignFrame(rs.aiStart));
  if ($("ai-retake-end")) $("ai-retake-end").value = fmtPrecise(rs.aiEnd);

  if ($("slice-start")) $("slice-start").value = fmtPrecise(rs.sliceStart);
  if ($("slice-end")) $("slice-end").value = fmtPrecise(rs.sliceEnd);
  if ($("retake-slice-info")) {
    const span = Math.max(0, rs.sliceEnd - rs.sliceStart).toFixed(2);
    $("retake-slice-info").textContent = t("retake.sliceInfo", { track: TRACK_LABELS[rs.track] || rs.track, start: fmtPrecise(rs.sliceStart), end: fmtPrecise(rs.sliceEnd), span });
  }
  drawWaveform();
}

function syncTrackPills() {
  document.querySelectorAll("#retake-track-pills [data-rtrack]").forEach((btn) => {
    const t = btn.dataset.rtrack;
    const avail = t === "full" || rs.stems.has(t);
    btn.disabled = !avail;
    btn.classList.toggle("active", rs.track === t);
  });
  if ($("btn-retake-stems")) {
    $("btn-retake-stems").textContent = rs.stems.size > 0 ? "已分离轨道" : "提取分轨";
  }
  scheduleSaveRetakeState();
}

export function syncRetakeAiCompatibility() {
  const warn = $("retake-ai-unsupported");
  const warnText = $("retake-ai-unsupported-text");
  const warnActs = $("retake-ai-unsupported-acts");
  const installBtn = $("btn-retake-install-encoder");
  const encodeBtn = $("btn-retake-encode-song");
  const uploadMetaBox = $("retake-upload-meta");
  const runBtn = $("btn-ai-retake-run");
  const scoreBtn = $("btn-retake-open-score");
  if (!warn || !runBtn) return;
  const check = canAiRetakeSong();
  warn.hidden = check.ok;
  if (warnText) warnText.textContent = check.reason;
  else warn.textContent = check.reason;
  if (warnActs) warnActs.hidden = check.ok || !check.action;
  if (installBtn) {
    installBtn.hidden = check.action !== "install_encoder";
    installBtn.disabled = rs.busy;
  }
  if (encodeBtn) {
    encodeBtn.hidden = check.action !== "encode";
    encodeBtn.disabled = rs.busy;
  }
  if (uploadMetaBox) {
    uploadMetaBox.hidden = rs.song?.source !== "upload";
  }
  runBtn.disabled = !check.ok || rs.busy;
  if (scoreBtn) scoreBtn.hidden = !Boolean(check.ok && rs.detail?.abc);
}

function syncUploadSectionSkeleton(detail = rs.detail, { reset = false } = {}) {
  const btn = $("btn-retake-section-skeleton");
  const panel = $("retake-section-skeleton-panel");
  if (!btn || !panel) return;
  const sections = Array.isArray(detail?.studio_style_cache?.sections)
    ? detail.studio_style_cache.sections
    : [];
  if (!sections.length) {
    btn.hidden = true;
    btn.classList.remove("active");
    panel.hidden = true;
    panel.innerHTML = "";
    return;
  }
  btn.hidden = false;
  btn.textContent = `段落骨架 (${sections.length})`;
  btn.title = "查看参考曲段落骨架并与当前歌词对比";
  if (reset) {
    btn.classList.remove("active");
    panel.hidden = true;
    panel.innerHTML = "";
    return;
  }
  if (!panel.hidden) {
    renderSectionSkeletonCompare(panel, sections, $("ai-upload-lyrics")?.value || "");
  }
}

function syncUploadMetaFields(detail) {
  const capEl = $("ai-upload-caption");
  const lyrEl = $("ai-upload-lyrics");
  const stEl = $("ai-upload-meta-status");
  if (capEl) capEl.value = String(detail?.options?.caption || rs.song?.caption || "");
  if (lyrEl) lyrEl.value = String(detail?.options?.lyrics || "");
  if (stEl) stEl.textContent = "";
  syncUploadSectionSkeleton(detail, { reset: true });
}

async function saveUploadMetaIfDirty(explicit = false) {
  if (!rs.song || rs.song.source !== "upload") return false;
  const cap = ($("ai-upload-caption")?.value ?? "").trim();
  const lyr = ($("ai-upload-lyrics")?.value ?? "").trim();
  const prevCap = String(rs.detail?.options?.caption || rs.song?.caption || "").trim();
  const prevLyr = String(rs.detail?.options?.lyrics || "").trim();
  if (!explicit && cap === prevCap && lyr === prevLyr) return false;
  await api(`/api/sessions/${rs.song.id}/song`, { caption: cap, lyrics: lyr });
  if (rs.detail) {
    rs.detail.options = { ...(rs.detail.options || {}), caption: cap, lyrics: lyr };
  }
  rs.song.caption = cap;
  if ($("ai-upload-meta-status")) $("ai-upload-meta-status").textContent = t("retake.uploadMetaSaved");
  if (explicit) {
    toast(t("retake.uploadMetaSaved"));
    loadLibrary();
  }
  return true;
}

const rollRetakeSeed = () => Math.floor(Math.random() * 2147483647);

function setRetakeSeedMode(mode, { preserveInput = false } = {}) {
  const next = mode === "fixed" || mode === "inc" ? mode : "random";
  rs.aiSeedMode = next;
  document.querySelectorAll("#ai-retake-seed-field [data-retake-seed-mode]").forEach((btn) => {
    const active = btn.dataset.retakeSeedMode === next;
    btn.classList.toggle("on", active);
    btn.setAttribute("aria-pressed", String(active));
  });
  const seedEl = $("ai-retake-seed");
  if (seedEl) {
    seedEl.placeholder = next === "random" ? t("comp.seedPlaceholderRandom") : "0";
    if (!preserveInput && (next === "fixed" || next === "inc")) {
      const raw = seedEl.value.trim();
      const num = Number(raw);
      if (raw === "" || !Number.isFinite(num) || num < 0) {
        seedEl.value = next === "fixed" ? String(rollRetakeSeed()) : "0";
      }
    }
  }
  scheduleSaveRetakeState();
}

function syncSubmodeUI() {
  document.querySelectorAll("#retake-subtabs [data-rmode]").forEach((b) => {
    b.classList.toggle("active", b.dataset.rmode === rs.submode);
  });
  if ($("retake-pane-clone")) $("retake-pane-clone").hidden = rs.submode !== "clone";
  if ($("retake-pane-ai")) $("retake-pane-ai").hidden = rs.submode !== "ai";
  if ($("retake-pane-slice")) $("retake-pane-slice").hidden = rs.submode !== "slice";
  if ($("retake-mark-clone")) $("retake-mark-clone").hidden = rs.submode !== "clone";
  if ($("retake-mark-single")) $("retake-mark-single").hidden = rs.submode === "clone";

  const scope = document.querySelector('input[name="ai_retake_scope"]:checked')?.value || "continue";
  const rangeTrack = document.querySelector('input[name="ai_range_track"]:checked')?.value || "native";
  if ($("ai-retake-end-field")) $("ai-retake-end-field").hidden = scope !== "range";
  if ($("ai-retake-range-opts")) $("ai-retake-range-opts").hidden = scope !== "range";
  if ($("ai-retake-fade-wrap")) $("ai-retake-fade-wrap").hidden = scope !== "range" || rangeTrack === "native";
  if ($("ai-retake-seed-field")) $("ai-retake-seed-field").classList.toggle("span-full", scope === "range");

  renderLyricsLocator();
  syncInputsFromState();
  scheduleSaveRetakeState();
}

async function refreshStemsState(sid) {
  rs.stems.clear();
  try {
    const res = await api(`/api/studio/stems/${encodeURIComponent(sid)}`);
    if (rs.song?.id !== sid) return;
    for (const st of res.stems || []) rs.stems.add(st.id);
  } catch { /* ignore */ }
  syncTrackPills();
}

export async function loadRetakeSong(song, opts = {}) {
  if (!song || !song.id) return;
  stopPreview();
  const rest = opts.restore || null;
  rs.song = song;
  rs.detail = null;
  rs.track = rest?.track || "full";
  rs.zoom = ZOOM_LEVELS.includes(Number(rest?.zoom)) ? Number(rest.zoom) : 1;
  rs.loop = Boolean(rest?.loop);
  rs.snap = rest ? rest.snap !== false : true;
  rs.dstLocked = Boolean(rest?.dstLocked);
  rs.srcLocked = Boolean(rest?.srcLocked);
  rs.activeRegion = rest?.activeRegion === "src" ? "src" : "dst";
  rs.abResult = null;
  rs.lyrics = [];
  rs.duration = Number(song.seconds) || 0;
  if ($("retake-result")) $("retake-result").hidden = true;
  syncUploadSectionSkeleton(null, { reset: true });

  // Update launcher card in left panel
  if ($("retake-empty")) $("retake-empty").hidden = true;
  if ($("retake-song-card")) $("retake-song-card").hidden = false;
  if ($("retake-launcher-card")) $("retake-launcher-card").hidden = false;
  if ($("retake-song-cover")) $("retake-song-cover").src = song.cover || "/logo.jpg";
  if ($("retake-song-title")) $("retake-song-title").textContent = song.title || "未命名作品";
  if ($("retake-song-sub")) $("retake-song-sub").textContent = `${fmtTime(rs.duration)} · ${song.id}`;

  // Update modal header
  if ($("retake-modal-cover")) $("retake-modal-cover").src = song.cover || "/logo.jpg";
  if ($("retake-modal-title")) $("retake-modal-title").textContent = song.title || "未命名作品";
  if ($("retake-modal-sub")) $("retake-modal-sub").textContent = `${fmtTime(rs.duration)} · ${song.id}`;

  const d = rs.duration || 30;
  if (rest) {
    const num = (v, fb) => (Number.isFinite(Number(v)) ? Math.max(0, Math.min(d, Number(v))) : fb);
    rs.dstStart = num(rest.dstStart, 0);
    rs.dstEnd = Math.max(rs.dstStart + 0.1, num(rest.dstEnd, Math.min(d, 4)));
    rs.srcStart = num(rest.srcStart, 0);
    rs.srcEnd = Math.max(rs.srcStart + 0.1, num(rest.srcEnd, Math.min(d, 8)));
    rs.aiStart = alignFrame(num(rest.aiStart, 0));
    rs.aiEnd = Math.max(rs.aiStart + 0.16, num(rest.aiEnd, Math.min(d, rs.aiStart + 8)));
    rs.sliceStart = num(rest.sliceStart, 0);
    rs.sliceEnd = Math.max(rs.sliceStart + 0.1, num(rest.sliceEnd, Math.min(d, 15)));
    if (rest.submode) rs.submode = rest.submode;
    const setRadio = (name, val) => {
      if (!val) return;
      const el = document.querySelector(`input[name="${name}"][value="${val}"]`);
      if (el) el.checked = true;
    };
    setRadio("clone_track", rest.cloneTrack);
    setRadio("ai_retake_scope", rest.aiScope);
    setRadio("ai_range_track", rest.aiRangeTrack);
    if ($("clone-offset") && rest.cloneOffset != null) { $("clone-offset").value = rest.cloneOffset; $("clone-offset-val").textContent = `${rest.cloneOffset}ms`; }
    if ($("clone-fade") && rest.cloneFade != null) { $("clone-fade").value = rest.cloneFade; $("clone-fade-val").textContent = `${rest.cloneFade}ms`; }
    if ($("clone-gain") && rest.cloneGain != null) { $("clone-gain").value = rest.cloneGain; $("clone-gain-val").textContent = `${Number(rest.cloneGain).toFixed(1)}dB`; }
    if ($("clone-match-loudness") && rest.cloneMatchLoudness != null) $("clone-match-loudness").checked = Boolean(rest.cloneMatchLoudness);
    if ($("ai-retake-fade") && rest.aiFade != null) { $("ai-retake-fade").value = rest.aiFade; $("ai-retake-fade-val").textContent = `${rest.aiFade}ms`; }
    if ($("ai-retake-seed") && rest.aiSeed != null) $("ai-retake-seed").value = rest.aiSeed;
    setRetakeSeedMode(rest.aiSeedMode || (rest.aiSeed ? "fixed" : "random"), { preserveInput: true });
  } else {
    rs.dstStart = Math.min(d * 0.2, Math.max(0, d - 4));
    rs.dstEnd = Math.min(d, rs.dstStart + Math.min(4, d * 0.2));
    rs.srcStart = Math.min(d * 0.55, Math.max(0, d - 4));
    rs.srcEnd = Math.min(d, rs.srcStart + (rs.dstEnd - rs.dstStart));
    rs.aiStart = alignFrame(opts.startSec ?? Math.min(d * 0.5, Math.max(0, d - 4)));
    rs.aiEnd = Math.min(d, rs.aiStart + Math.min(8, d * 0.25));
    rs.sliceStart = 0;
    rs.sliceEnd = Math.min(d, 15);
    rs.submode = "ai";
  }

  if (opts.submode) rs.submode = opts.submode;
  if ($("btn-retake-loop")) {
    $("btn-retake-loop").textContent = rs.loop ? "循环: 开" : "循环: 关";
    $("btn-retake-loop").classList.toggle("active", rs.loop);
  }
  if ($("btn-retake-snap")) {
    $("btn-retake-snap").textContent = rs.snap ? "吸附: 开" : "吸附: 关";
    $("btn-retake-snap").classList.toggle("active", rs.snap);
  }
  document.querySelectorAll("#retake-zoom-pills [data-zoom]").forEach((b) => {
    b.classList.toggle("active", Number(b.dataset.zoom) === rs.zoom);
  });
  syncLockUI();
  syncTrackPills();
  syncSubmodeUI();
  syncUploadMetaFields(null);
  syncRetakeAiCompatibility();

  if (song.source === "upload" && state.audioEncoderInstalled === undefined) {
    api("/api/studio/addons/status")
      .then((st) => {
        if (st && typeof st.audio_encoder === "boolean") {
          state.audioEncoderInstalled = st.audio_encoder;
          syncRetakeAiCompatibility();
        }
      })
      .catch(() => {});
  }

  if (opts.openModal !== false) {
    openModal("modal-retake");
    requestAnimationFrame(() => resizeWaveformCanvas());
  }

  const sid = song.id;
  api(`/api/sessions/${sid}`)
    .then((detail) => {
      if (rs.song?.id !== sid) return;
      rs.detail = detail;
      if (detail.seconds > 0) rs.duration = detail.seconds;
      const mLabel = MODEL_LABELS[detail?.options?.model] || detail?.options?.model || "";
      const subText = [fmtTime(rs.duration), mLabel].filter(Boolean).join(" · ");
      if ($("retake-song-sub")) $("retake-song-sub").textContent = subText;
      if ($("retake-modal-sub")) $("retake-modal-sub").textContent = subText;
      rs.lyrics = parseAlignedLyrics(detail);
      renderLyricsLocator();
      if (song.source === "upload") syncUploadMetaFields(detail);
      syncRetakeAiCompatibility();
    })
    .catch(() => {});
  refreshStemsState(sid);
  loadPeaks(sid, rs.track).then(() => {
    if (rest?.scrollLeft && $("retake-wave-scroll") && rs.song?.id === sid) {
      $("retake-wave-scroll").scrollLeft = Number(rest.scrollLeft) || 0;
      drawMinimap();
    }
  });
  if (rest?.abResult?.url) {
    showAbResult(rest.abResult, false);
    if (rest.abSource) { rs.abSource = rest.abSource; syncAbButtons(); }
  }
  scheduleSaveRetakeState();
}

export function openRetakeWorkspace(song, opts = {}) {
  setMode("retake");
  if (song) {
    loadRetakeSong(song, { ...opts, openModal: true });
  } else if (rs.song) {
    if (opts.submode) { rs.submode = opts.submode; syncSubmodeUI(); }
    openModal("modal-retake");
    requestAnimationFrame(() => resizeWaveformCanvas());
    scheduleSaveRetakeState();
  }
}

export function clearRetakeSong() {
  stopPreview();
  rs.song = null;
  rs.detail = null;
  rs.peaks = [];
  rs.lyrics = [];
  rs.stems.clear();
  rs.abResult = null;
  if ($("retake-empty")) $("retake-empty").hidden = false;
  if ($("retake-song-card")) $("retake-song-card").hidden = true;
  if ($("retake-launcher-card")) $("retake-launcher-card").hidden = true;
  if ($("retake-result")) $("retake-result").hidden = true;
  syncUploadSectionSkeleton(null, { reset: true });
  saveRetakeStateNow();
}

export function syncRetakeSessionState() {
  if (!_retakeRestored) {
    _retakeRestored = true;
    try {
      const saved = JSON.parse(localStorage.getItem(RETAKE_STATE_KEY) || "null");
      if (saved?.songId) {
        const found = state.sessions.find((s) => s.id === saved.songId);
        if (found) {
          loadRetakeSong(found, { openModal: Boolean(saved.modalOpen), restore: saved });
          return;
        }
      }
    } catch {}
  }
  if (!rs.song) return;
  const stillThere = state.sessions.find((s) => s.id === rs.song.id);
  if (!stillThere) clearRetakeSong();
  else rs.song = stillThere;
}

function showAbResult(info, autoplay = true) {
  rs.abResult = info;
  rs.abSource = "patched";
  if ($("retake-result")) $("retake-result").hidden = false;
  if ($("retake-result-meta")) $("retake-result-meta").textContent = info.label || "";
  if ($("btn-result-download")) {
    const dlName = `${(rs.song?.title || rs.song?.id || "song")}-repaired.wav`;
    $("btn-result-download").href = info.url;
    $("btn-result-download").download = dlName;
    $("btn-result-download").onclick = (e) => {
      e.preventDefault();
      triggerDownload(info.url, dlName);
    };
  }
  syncAbButtons();
  scheduleSaveRetakeState();
  if (autoplay) {
    playPreviewUrl(info.url, Math.max(0, info.dstStart - 2), Math.min(rs.duration || 999, info.dstEnd + 2));
  }
}

function syncAbButtons() {
  $("btn-ab-patched")?.classList.toggle("active", rs.abSource === "patched");
  $("btn-ab-orig")?.classList.toggle("active", rs.abSource === "orig");
}

async function pollUntilDone(sessionId, timeoutMs = 600000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const d = await api(`/api/sessions/${sessionId}`);
    if (d.status === "done" || d.status === "completed") return d;
    if (["failed", "error", "cancelled", "stopped"].includes(d.status)) {
      throw new Error(d.error || t("retake.taskEnded", { status: d.status }));
    }
    await new Promise((r) => setTimeout(r, 1200));
  }
  throw new Error("等待重绘任务超时");
}

function togglePlaySelection() {
  if (!rs.song) return;
  if (!previewAudio.paused && !previewAudio.ended) {
    stopPreview();
    return;
  }
  const reg = getEditableRegion();
  playPreviewUrl(currentTrackUrl(), reg.start, reg.hasEnd ? reg.end : null);
}

function markBoundary(which, regionKey = null) {
  if (!rs.song) return;
  const t = snapToBar(previewAudio.currentTime || 0);
  const targetKey = regionKey || getEditableRegion().key;
  const label = targetKey === "dst" ? "坏段" : targetKey === "src" ? "好段" : "";
  if (isRegionLocked(targetKey)) return toast(`${label}已锁定，请先解锁`);
  if (regionKey === "dst" || regionKey === "src") {
    rs.activeRegion = regionKey;
    $("btn-pick-dst")?.classList.toggle("active", regionKey === "dst");
    $("btn-pick-src")?.classList.toggle("active", regionKey === "src");
  }
  let reg = getEditableRegion(regionKey);
  if (which === "in") {
    setEditableRegion(reg.key, t, reg.hasEnd ? Math.max(t + 0.2, reg.end) : rs.duration);
    toast(`已设${label}起点：${fmtPrecise(t)}`);
  } else {
    if (reg.key === "ai" && !reg.hasEnd) {
      const rangeRadio = document.querySelector('input[name="ai_retake_scope"][value="range"]');
      if (rangeRadio) {
        rangeRadio.checked = true;
        syncSubmodeUI();
        reg = getEditableRegion(regionKey);
      }
    }
    if (reg.hasEnd) {
      setEditableRegion(reg.key, Math.min(reg.start, Math.max(0, t - 0.2)), t);
      toast(`已设${label}终点：${fmtPrecise(t)}`);
    }
  }
}

// --- Hit-testing for Waveform Handles & Regions ---
function hitTestWaveform(localX, localY) {
  if (localY <= RULER_H) return { kind: "scrub" };
  const w = getCanvasLogicalWidth();
  const dur = rs.duration || 1;
  const secToX = (s) => (s / dur) * w;

  const candidates = [];
  if (rs.submode === "clone") {
    // Check active region first so overlapping regions favor active one
    const order = rs.activeRegion === "dst" ? ["dst", "src"] : ["src", "dst"];
    for (const key of order) candidates.push(getEditableRegion(key));
  } else {
    candidates.push(getEditableRegion());
  }

  for (const reg of candidates) {
    if (isRegionLocked(reg.key)) continue;
    const x0 = secToX(reg.start);
    const x1 = secToX(reg.end);
    if (Math.abs(localX - x0) <= HANDLE_HIT_PX) return { kind: "left", region: reg.key, reg };
    if (reg.hasEnd && Math.abs(localX - x1) <= HANDLE_HIT_PX) return { kind: "right", region: reg.key, reg };
  }
  for (const reg of candidates) {
    if (isRegionLocked(reg.key)) continue;
    const x0 = secToX(reg.start);
    const x1 = secToX(reg.end);
    if (reg.hasEnd && localX > x0 + HANDLE_HIT_PX && localX < x1 - HANDLE_HIT_PX) {
      return { kind: "move", region: reg.key, reg };
    }
  }
  const active = getEditableRegion();
  if (isRegionLocked(active.key)) return { kind: "locked", region: active.key, reg: active };
  return { kind: "new", region: active.key };
}

// --- Event Wiring ---
function bindRetakeStudioEvents() {
  const openPicker = () => openPickSongModal("retake", [], (song) => loadRetakeSong(song, { openModal: true }));
  if ($("btn-retake-pick")) $("btn-retake-pick").onclick = openPicker;
  if ($("btn-retake-change")) $("btn-retake-change").onclick = openPicker;
  if ($("btn-retake-modal-change")) $("btn-retake-modal-change").onclick = openPicker;
  if ($("btn-retake-clear")) $("btn-retake-clear").onclick = clearRetakeSong;
  if ($("btn-retake-use-playing")) {
    $("btn-retake-use-playing").onclick = () => {
      const id = state.playingId || state.activeId || state.sessions[0]?.id;
      const song = state.sessions.find((s) => s.id === id);
      if (!song) return toast("作品库里还没有可载入的作品", "err");
      loadRetakeSong(song, { startSec: globalAudio.currentTime || 0, openModal: false });
    };
  }

  // Launcher buttons in left panel
  if ($("btn-retake-open-modal-clone")) $("btn-retake-open-modal-clone").onclick = () => openRetakeWorkspace(null, { submode: "clone" });
  if ($("btn-retake-open-modal-ai")) $("btn-retake-open-modal-ai").onclick = () => openRetakeWorkspace(null, { submode: "ai" });
  if ($("btn-retake-open-modal-slice")) $("btn-retake-open-modal-slice").onclick = () => openRetakeWorkspace(null, { submode: "slice" });

  // Drag-and-drop song onto left launcher (both pointer-drag from library & native HTML5 drag)
  registerRetakeDropHandler((dropped) => {
    const full = state.sessions.find((s) => s.id === dropped.id) || dropped;
    loadRetakeSong(full, { openModal: false });
  });
  const dz = $("retake-dropzone");
  if (dz) {
    dz.addEventListener("dragover", (e) => {
      if (e.dataTransfer?.types?.includes(SONG_DRAG_TYPE)) {
        e.preventDefault();
        dz.classList.add("drag-over");
      }
    });
    dz.addEventListener("dragleave", () => dz.classList.remove("drag-over"));
    dz.addEventListener("drop", (e) => {
      dz.classList.remove("drag-over");
      const raw = e.dataTransfer?.getData(SONG_DRAG_TYPE);
      if (!raw) return;
      e.preventDefault();
      e.stopPropagation();
      try {
        const dropped = JSON.parse(raw);
        const full = state.sessions.find((s) => s.id === dropped.id) || dropped;
        loadRetakeSong(full, { openModal: false });
      } catch { /* ignore */ }
    });
  }

  // Zoom pills & wheel zoom
  $("retake-zoom-pills")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-zoom]");
    if (!btn) return;
    setZoom(Number(btn.dataset.zoom));
  });
  const waveScroll = $("retake-wave-scroll");
  waveScroll?.addEventListener("scroll", () => drawMinimap(), { passive: true });
  waveScroll?.addEventListener("wheel", (e) => {
    if (!rs.song) return;
    if (e.shiftKey) {
      e.preventDefault();
      const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      waveScroll.scrollLeft += delta * 1.4;
      return;
    }
    if (Math.abs(e.deltaY) < Math.abs(e.deltaX)) return;
    e.preventDefault();
    const idx = ZOOM_LEVELS.indexOf(rs.zoom);
    const nextIdx = e.deltaY < 0 ? Math.min(ZOOM_LEVELS.length - 1, idx + 1) : Math.max(0, idx - 1);
    if (nextIdx !== idx) {
      const r = waveScroll.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (e.clientX - r.left) / Math.max(1, r.width)));
      setZoom(ZOOM_LEVELS[nextIdx], ratio);
    }
  }, { passive: false });

  // Minimap click & drag viewport navigation
  const miniWrap = $("retake-minimap-wrap");
  if (miniWrap && waveScroll) {
    let miniDrag = null;
    const syncScrollFromMini = (clientX, grabOffsetRatio) => {
      const r = miniWrap.getBoundingClientRect();
      const totalW = getCanvasLogicalWidth();
      const maxScroll = Math.max(0, totalW - waveScroll.clientWidth);
      const clickRatio = Math.max(0, Math.min(1, (clientX - r.left) / Math.max(1, r.width)));
      const viewRatio = Math.min(1, waveScroll.clientWidth / Math.max(1, totalW));
      const targetStartRatio = Math.max(0, Math.min(1 - viewRatio, clickRatio - grabOffsetRatio));
      waveScroll.scrollLeft = Math.min(maxScroll, targetStartRatio * totalW);
      drawMinimap();
    };
    miniWrap.addEventListener("pointerdown", (e) => {
      if (!rs.song || rs.duration <= 0) return;
      e.preventDefault();
      miniWrap.setPointerCapture?.(e.pointerId);
      const r = miniWrap.getBoundingClientRect();
      const totalW = Math.max(1, getCanvasLogicalWidth());
      const clickRatio = Math.max(0, Math.min(1, (e.clientX - r.left) / Math.max(1, r.width)));
      const curStartRatio = waveScroll.scrollLeft / totalW;
      const viewRatio = Math.min(1, waveScroll.clientWidth / totalW);
      const inside = clickRatio >= curStartRatio && clickRatio <= curStartRatio + viewRatio;
      miniDrag = { grabOffsetRatio: inside ? (clickRatio - curStartRatio) : (viewRatio / 2) };
      if (!inside) syncScrollFromMini(e.clientX, miniDrag.grabOffsetRatio);
    });
    miniWrap.addEventListener("pointermove", (e) => {
      if (!miniDrag) return;
      syncScrollFromMini(e.clientX, miniDrag.grabOffsetRatio);
    });
    const endMini = () => { miniDrag = null; };
    miniWrap.addEventListener("pointerup", endMini);
    miniWrap.addEventListener("pointercancel", endMini);
  }
  window.addEventListener("resize", () => { if (isModalOpen()) resizeWaveformCanvas(); });

  // Transport buttons
  if ($("btn-retake-play")) $("btn-retake-play").onclick = togglePlaySelection;
  if ($("btn-retake-loop")) {
    $("btn-retake-loop").onclick = () => {
      rs.loop = !rs.loop;
      $("btn-retake-loop").textContent = rs.loop ? "循环: 开" : "循环: 关";
      $("btn-retake-loop").classList.toggle("active", rs.loop);
      scheduleSaveRetakeState();
    };
  }
  if ($("btn-retake-snap")) {
    $("btn-retake-snap").onclick = () => {
      rs.snap = !rs.snap;
      $("btn-retake-snap").textContent = rs.snap ? "吸附: 开" : "吸附: 关";
      $("btn-retake-snap").classList.toggle("active", rs.snap);
      scheduleSaveRetakeState();
    };
  }
  waveScroll?.addEventListener("scroll", scheduleSaveRetakeState, { passive: true });
  $("modal-retake")?.addEventListener("input", scheduleSaveRetakeState);
  $("modal-retake")?.addEventListener("change", scheduleSaveRetakeState);
  if ($("btn-mark-dst-in")) $("btn-mark-dst-in").onclick = () => markBoundary("in", "dst");
  if ($("btn-mark-dst-out")) $("btn-mark-dst-out").onclick = () => markBoundary("out", "dst");
  if ($("btn-mark-src-in")) $("btn-mark-src-in").onclick = () => markBoundary("in", "src");
  if ($("btn-mark-src-out")) $("btn-mark-src-out").onclick = () => markBoundary("out", "src");
  const toggleLock = (key) => {
    const next = key === "dst" ? !rs.dstLocked : !rs.srcLocked;
    if (key === "dst") rs.dstLocked = next;
    else rs.srcLocked = next;
    // Auto-switch active target on lock (to other unlocked) or unlock (back to unlocked region)
    const target = next ? (key === "dst" ? "src" : "dst") : key;
    if (!isRegionLocked(target)) {
      rs.activeRegion = target;
      $("btn-pick-dst")?.classList.toggle("active", target === "dst");
      $("btn-pick-src")?.classList.toggle("active", target === "src");
    }
    syncLockUI();
    toast(`${key === "dst" ? "坏段" : "好段"}已${next ? "锁定" : "解锁"}`);
  };
  if ($("btn-lock-dst")) $("btn-lock-dst").onclick = () => toggleLock("dst");
  if ($("btn-lock-src")) $("btn-lock-src").onclick = () => toggleLock("src");
  if ($("btn-retake-mark-in")) $("btn-retake-mark-in").onclick = () => markBoundary("in");
  if ($("btn-retake-mark-out")) $("btn-retake-mark-out").onclick = () => markBoundary("out");

  // Keyboard shortcuts while wide modal is open
  document.addEventListener("keydown", (e) => {
    if (!isModalOpen() || !rs.song) return;
    const tag = (e.target?.tagName || "").toLowerCase();
    if (tag === "input" || tag === "textarea" || tag === "select") return;
    if (e.code === "Space") { e.preventDefault(); togglePlaySelection(); }
    else if (e.key === "[") { e.preventDefault(); markBoundary("in"); }
    else if (e.key === "]") { e.preventDefault(); markBoundary("out"); }
  });

  // Track pills & stems extraction
  $("retake-track-pills")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-rtrack]");
    if (!btn || btn.disabled || !rs.song) return;
    stopPreview();
    rs.track = btn.dataset.rtrack;
    syncTrackPills();
    syncInputsFromState();
    loadPeaks(rs.song.id, rs.track);
  });

  if ($("btn-retake-stems")) {
    $("btn-retake-stems").onclick = async () => {
      if (!rs.song || rs.busy) return;
      rs.busy = true;
      const btn = $("btn-retake-stems");
      btn.disabled = true;
      btn.textContent = "分轨中...";
      try {
        const res = await runStudioTask("/api/studio/stems", { id: rs.song.id }, {
          fallbackLabel: "正在准备音轨分离...",
          onUpdate: (tk) => {
            const pct = tk.total > 0 && tk.current != null ? ` ${Math.min(100, Math.floor((100 * tk.current) / tk.total))}%` : "";
            btn.textContent = `分轨中${pct}...`;
          },
        });
        rs.stems.clear();
        for (const st of res.stems || []) rs.stems.add(st.id);
        syncTrackPills();
        toast("分轨完成，现在可切换人声/伴奏等轨道查看波形");
      } catch (err) {
        showError(err.message);
      } finally {
        rs.busy = false;
        btn.disabled = false;
        syncTrackPills();
      }
    };
  }

  // AI Lyrics alignment inside modal
  if ($("btn-retake-align-lyrics")) {
    $("btn-retake-align-lyrics").onclick = async () => {
      if (!rs.song || rs.busy) return;
      const rawLyrics = String(rs.detail?.lyrics || rs.detail?.options?.lyrics || "").trim();
      if (!rawLyrics) return toast("该作品没有歌词文本，无法对齐", "err");
      rs.busy = true;
      const btn = $("btn-retake-align-lyrics");
      btn.disabled = true;
      btn.classList.add("ai-btn-loading");
      btn.textContent = "对齐中...";
      try {
        const res = await runStudioTask("/api/studio/align-lyrics", { id: rs.song.id, lyrics: rawLyrics }, {
          fallbackLabel: "正在准备歌词对齐...",
          onUpdate: (tk) => {
            const pct = tk.total > 0 && tk.current != null ? ` ${Math.min(100, Math.floor((100 * tk.current) / tk.total))}%` : "";
            btn.textContent = `对齐中${pct}...`;
          },
        });
        if (res?.lrc) {
          if (rs.detail) {
            rs.detail.lyrics = res.lrc;
            rs.detail.aligned_lyrics = [];
          }
          rs.lyrics = parseAlignedLyrics(rs.detail);
          renderLyricsLocator();
          window.dispatchEvent(new CustomEvent("studio-lyrics-changed", { detail: { id: rs.song.id, lyrics: res.lrc, clearFia: true } }));
          toast("歌词时间戳对齐完成，点击每句即可定位");
        }
      } catch (err) {
        toast(err.message || "歌词对齐失败", "err");
      } finally {
        rs.busy = false;
        btn.classList.remove("ai-btn-loading");
        btn.disabled = false;
        btn.textContent = "AI 对齐歌词";
      }
    };
  }

  // Submode & region switchers
  $("retake-subtabs")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-rmode]");
    if (!btn) return;
    rs.submode = btn.dataset.rmode;
    syncSubmodeUI();
  });
  document.querySelectorAll("#ai-retake-seed-field [data-retake-seed-mode]").forEach((btn) => {
    btn.addEventListener("click", () => setRetakeSeedMode(btn.dataset.retakeSeedMode));
  });
  $("btn-ai-retake-seed-roll")?.addEventListener("click", () => {
    const seedEl = $("ai-retake-seed");
    if (!seedEl) return;
    seedEl.value = String(rollRetakeSeed());
    if (rs.aiSeedMode === "random") setRetakeSeedMode("fixed", { preserveInput: true });
    else scheduleSaveRetakeState();
  });
  $("ai-retake-seed")?.addEventListener("input", () => {
    const raw = $("ai-retake-seed").value.trim();
    if (raw === "" || Number(raw) < 0) {
      setRetakeSeedMode("random", { preserveInput: true });
    } else if (Number.isFinite(Number(raw)) && rs.aiSeedMode === "random") {
      setRetakeSeedMode("fixed", { preserveInput: true });
    }
  });
  if ($("btn-pick-dst")) {
    $("btn-pick-dst").onclick = () => {
      rs.activeRegion = "dst";
      $("btn-pick-dst").classList.add("active");
      $("btn-pick-src")?.classList.remove("active");
      drawWaveform();
      if (rs.zoom > 1) scrollWaveToSec(rs.dstStart);
    };
  }
  if ($("btn-pick-src")) {
    $("btn-pick-src").onclick = () => {
      rs.activeRegion = "src";
      $("btn-pick-src").classList.add("active");
      $("btn-pick-dst")?.classList.remove("active");
      drawWaveform();
      if (rs.zoom > 1) scrollWaveToSec(rs.srcStart);
    };
  }

  // Waveform interactive handles, move, new selection & ruler scrub
  const wrap = $("retake-wave-wrap");
  if (wrap) {
    const posFromEvent = (e) => {
      const r = wrap.getBoundingClientRect();
      const lx = Math.max(0, Math.min(r.width, e.clientX - r.left));
      const ly = Math.max(0, Math.min(r.height, e.clientY - r.top));
      const sec = (lx / Math.max(1, r.width)) * (rs.duration || 0);
      return { lx, ly, sec };
    };

    wrap.addEventListener("contextmenu", (e) => e.preventDefault());

    wrap.addEventListener("pointermove", (e) => {
      if (!rs.song || rs.duration <= 0) return;
      if (rs.drag && e.pointerType === "mouse" && e.buttons === 0) rs.drag = null;
      if (rs.drag?.kind === "pan") {
        if (waveScroll) waveScroll.scrollLeft = rs.drag.startScrollLeft - (e.clientX - rs.drag.startClientX);
        return;
      }
      const { lx, ly, sec } = posFromEvent(e);
      if (!rs.drag) {
        const hit = hitTestWaveform(lx, ly);
        wrap.style.cursor = hit.kind === "left" || hit.kind === "right"
          ? "ew-resize"
          : (hit.kind === "move" ? "grab" : (hit.kind === "scrub" ? "pointer" : (hit.kind === "locked" ? "default" : "crosshair")));
        return;
      }
      const d = rs.drag;
      if (d.kind === "locked") {
        if (!d.warned && Math.abs(e.clientX - d.startClientX) > 6) {
          d.warned = true;
          toast(`${d.region === "dst" ? "坏段" : "好段"}已锁定，请先解锁`);
        }
        return;
      }
      if (d.kind === "scrub") {
        playPreviewUrl(currentTrackUrl(), sec, null);
      } else if (d.kind === "left") {
        setEditableRegion(d.region, snapToBar(sec, e.altKey), d.origEnd);
      } else if (d.kind === "right") {
        setEditableRegion(d.region, d.origStart, snapToBar(sec, e.altKey));
      } else if (d.kind === "move") {
        const delta = sec - d.anchorSec;
        const span = d.origEnd - d.origStart;
        const ns = snapToBar(Math.max(0, Math.min(rs.duration - span, d.origStart + delta)), e.altKey);
        setEditableRegion(d.region, ns, Math.min(rs.duration, ns + span));
      } else if (d.kind === "new") {
        const s = snapToBar(sec, e.altKey);
        const scope = document.querySelector('input[name="ai_retake_scope"]:checked')?.value || "continue";
        if (Math.abs(s - d.anchorSec) >= 0.05) {
          if (d.region === "ai" && scope === "continue") {
            const rangeRadio = document.querySelector('input[name="ai_retake_scope"][value="range"]');
            if (rangeRadio) {
              rangeRadio.checked = true;
              syncSubmodeUI();
            }
          }
          setEditableRegion(d.region, d.anchorSec, s);
        } else if (d.region === "ai" && scope === "continue") {
          setEditableRegion("ai", s, rs.duration);
        }
      }
    });

    wrap.addEventListener("pointerdown", (e) => {
      if (!rs.song || rs.duration <= 0) return;
      e.preventDefault();
      if (e.button === 1 || e.button === 2) {
        wrap.setPointerCapture?.(e.pointerId);
        rs.drag = { kind: "pan", startClientX: e.clientX, startScrollLeft: waveScroll ? waveScroll.scrollLeft : 0 };
        wrap.style.cursor = "grabbing";
        return;
      }
      if (e.button !== 0) return;
      const { lx, ly, sec } = posFromEvent(e);
      const hit = hitTestWaveform(lx, ly);
      wrap.setPointerCapture?.(e.pointerId);

      if (hit.kind === "scrub") {
        rs.drag = { kind: "scrub", anchorSec: sec };
        playPreviewUrl(currentTrackUrl(), sec, null);
        return;
      }
      if (hit.kind === "locked") {
        rs.drag = { kind: "locked", region: hit.region, anchorSec: sec, startClientX: e.clientX, warned: false };
        return;
      }
      if (rs.submode === "clone" && (hit.region === "dst" || hit.region === "src")) {
        rs.activeRegion = hit.region;
        $("btn-pick-dst")?.classList.toggle("active", hit.region === "dst");
        $("btn-pick-src")?.classList.toggle("active", hit.region === "src");
      }
      const reg = hit.reg || getEditableRegion(hit.region);
      rs.drag = {
        kind: hit.kind,
        region: hit.region,
        anchorSec: hit.kind === "new" ? snapToBar(sec, e.altKey) : sec,
        origStart: reg.start,
        origEnd: reg.end,
      };
      if (hit.kind === "move") wrap.style.cursor = "grabbing";
    });

    const endDrag = (e) => {
      if (!rs.drag) return;
      const d = rs.drag;
      rs.drag = null;
      if (d.kind === "pan") { wrap.style.cursor = ""; return; }
      const { sec } = posFromEvent(e);
      if (d.kind === "locked") {
        if (!d.warned) playPreviewUrl(currentTrackUrl(), sec, null);
        return;
      }
      if (d.kind === "new" && Math.abs(sec - d.anchorSec) < 0.05) {
        const scope = document.querySelector('input[name="ai_retake_scope"]:checked')?.value || "continue";
        if (d.region === "ai" && scope === "continue") {
          setEditableRegion("ai", sec, rs.duration);
        } else {
          playPreviewUrl(currentTrackUrl(), sec, null);
        }
      }
    };
    wrap.addEventListener("pointerup", endDrag);
    wrap.addEventListener("pointercancel", () => { rs.drag = null; wrap.style.cursor = ""; });
  }

  // Nudge ±0.1s / ±0.08s buttons
  document.querySelectorAll("#modal-retake .nudge-btn").forEach((btn) => {
    btn.onclick = () => {
      if (!rs.song) return;
      const key = btn.dataset.nudge;
      const delta = Number(btn.dataset.delta || 0);
      if (key === "dstStart") setEditableRegion("dst", rs.dstStart + delta, rs.dstEnd);
      else if (key === "dstEnd") setEditableRegion("dst", rs.dstStart, rs.dstEnd + delta);
      else if (key === "srcStart") setEditableRegion("src", rs.srcStart + delta, rs.srcEnd);
      else if (key === "srcEnd") setEditableRegion("src", rs.srcStart, rs.srcEnd + delta);
      else if (key === "aiStart") setEditableRegion("ai", rs.aiStart + delta, rs.aiEnd);
      else if (key === "aiEnd") setEditableRegion("ai", rs.aiStart, rs.aiEnd + delta);
      else if (key === "sliceStart") setEditableRegion("slice", rs.sliceStart + delta, rs.sliceEnd);
      else if (key === "sliceEnd") setEditableRegion("slice", rs.sliceStart, rs.sliceEnd + delta);
    };
  });

  // Time inputs sync (accepts M:SS.ss or raw seconds)
  const bindNum = (id, fn) => {
    $(id)?.addEventListener("change", (e) => {
      const parsed = parseTimeInput(e.target.value);
      if (!Number.isFinite(parsed)) { syncInputsFromState(); return; }
      fn(clampSec(parsed));
    });
  };
  bindNum("clone-dst-start", (v) => setEditableRegion("dst", v, Math.max(v + 0.1, rs.dstEnd)));
  bindNum("clone-dst-end", (v) => setEditableRegion("dst", rs.dstStart, Math.max(rs.dstStart + 0.1, v)));
  bindNum("clone-src-start", (v) => setEditableRegion("src", v, Math.max(v + 0.1, rs.srcEnd)));
  bindNum("clone-src-end", (v) => setEditableRegion("src", rs.srcStart, Math.max(rs.srcStart + 0.1, v)));
  bindNum("ai-retake-start", (v) => setEditableRegion("ai", v, Math.max(v + 0.16, rs.aiEnd)));
  bindNum("ai-retake-end", (v) => setEditableRegion("ai", rs.aiStart, Math.max(rs.aiStart + 0.16, v)));
  bindNum("slice-start", (v) => setEditableRegion("slice", v, Math.max(v + 0.1, rs.sliceEnd)));
  bindNum("slice-end", (v) => setEditableRegion("slice", rs.sliceStart, Math.max(rs.sliceStart + 0.1, v)));

  // Sliders display
  $("clone-offset")?.addEventListener("input", (e) => { $("clone-offset-val").textContent = `${e.target.value}ms`; });
  $("clone-fade")?.addEventListener("input", (e) => { $("clone-fade-val").textContent = `${e.target.value}ms`; });
  $("clone-gain")?.addEventListener("input", (e) => { $("clone-gain-val").textContent = `${Number(e.target.value).toFixed(1)}dB`; });
  $("ai-retake-fade")?.addEventListener("input", (e) => { $("ai-retake-fade-val").textContent = `${e.target.value}ms`; });
  document.querySelectorAll('input[name="ai_retake_scope"]').forEach((r) => r.addEventListener("change", syncSubmodeUI));
  document.querySelectorAll('input[name="ai_range_track"]').forEach((r) => r.addEventListener("change", syncSubmodeUI));
  window.addEventListener("studio-launch-updated", () => syncRetakeAiCompatibility());

  // Mode A: Clone repair actions
  if ($("btn-clone-audition-dst")) {
    $("btn-clone-audition-dst").onclick = () => rs.song && playPreviewUrl(currentTrackUrl(), rs.dstStart, rs.dstEnd);
  }
  if ($("btn-clone-audition-src")) {
    $("btn-clone-audition-src").onclick = () => rs.song && playPreviewUrl(currentTrackUrl(), rs.srcStart, rs.srcEnd);
  }
  if ($("btn-clone-apply")) {
    $("btn-clone-apply").onclick = async () => {
      if (!rs.song || rs.busy) return;
      const mode = document.querySelector('input[name="clone_track"]:checked')?.value || "vocals";
      rs.busy = true;
      const btn = $("btn-clone-apply");
      btn.disabled = true;
      btn.textContent = mode === "full" ? "正在拼接..." : "正在分轨并融合...";
      try {
        const res = await api("/api/studio/audio/patch", {
          dst_id: rs.song.id,
          src_id: rs.song.id,
          mode,
          dst_start: rs.dstStart,
          dst_end: rs.dstEnd,
          src_start: rs.srcStart,
          src_end: rs.srcEnd,
          offset_ms: Number($("clone-offset")?.value || 0),
          crossfade_ms: Number($("clone-fade")?.value || 30),
          gain_db: Number($("clone-gain")?.value || 0),
          match_loudness: Boolean($("clone-match-loudness")?.checked),
          auto_stems: true,
        });
        if (mode !== "full") refreshStemsState(rs.song.id);
        const mName = mode === "vocals" ? "仅换人声" : (mode === "instrumental" ? "仅换伴奏" : "整段替换");
        showAbResult({
          url: res.url,
          patchId: res.patch_id,
          dstStart: rs.dstStart,
          dstEnd: rs.dstEnd,
          label: `${mName} · ${fmtPrecise(rs.dstStart)} - ${fmtPrecise(rs.dstEnd)}`,
        });
        const ag = Number(res.auto_gain_db || 0);
        const agNote = Math.abs(ag) >= 0.05 ? `（已自动匹配音量 ${ag > 0 ? "+" : ""}${ag.toFixed(1)}dB）` : "";
        toast(`修复预览已生成${agNote}，可 A/B 对比试听`);
      } catch (err) {
        toast(err.message, "err");
      } finally {
        rs.busy = false;
        btn.disabled = false;
        btn.textContent = "生成修复预览";
      }
    };
  }

  // Mode B: AI Retake actions
  if ($("btn-retake-install-encoder")) {
    $("btn-retake-install-encoder").onclick = async () => {
      if (rs.busy) return;
      const btn = $("btn-retake-install-encoder");
      const origText = btn.textContent;
      rs.busy = true;
      btn.disabled = true;
      try {
        await optimizeHighQualityAndRestart({
          installAudioEncoder: true,
          onStatus: (label) => { btn.textContent = label; },
        });
      } finally {
        rs.busy = false;
        btn.textContent = origText;
        syncRetakeAiCompatibility();
      }
    };
  }
  if ($("btn-retake-encode-song")) {
    $("btn-retake-encode-song").onclick = async () => {
      if (!rs.song || rs.busy) return;
      const sid = rs.song.id;
      const btn = $("btn-retake-encode-song");
      const progBox = $("retake-encode-progress");
      const statusEl = $("retake-encode-status");
      const elapsedEl = $("retake-encode-elapsed");
      const origText = btn.textContent;
      const startedAt = Date.now();
      let tickTimer = null;
      rs.busy = true;
      btn.disabled = true;
      btn.textContent = t("retake.encodingSong");
      try {
        await saveUploadMetaIfDirty(false).catch(() => {});
        setRunningUI(true);
        const wasSleeping = isEngineSleeping();
        if (wasSleeping) startEngineBootPoll();
        const updateEncodeHint = () => {
          const sec = Math.max(0, Math.floor((Date.now() - startedAt) / 1000));
          const sleepingNow = wasSleeping && isEngineSleeping();
          const msg = sleepingNow ? t("boot.loading") : t("retake.encodingProgress");
          if (statusEl) statusEl.textContent = msg;
          if (elapsedEl) elapsedEl.textContent = fmtTime(sec);
          setProgress(msg, null, null, fmtTime(sec), { indeterminate: true });
        };
        if (progBox) progBox.hidden = false;
        updateEncodeHint();
        tickTimer = setInterval(updateEncodeHint, 1000);
        await api(`/api/sessions/${sid}/encode`, {});
        if (wasSleeping) refreshStatus();
        const detail = await api(`/api/sessions/${sid}`).catch(() => null);
        if (rs.song?.id === sid) {
          if (detail) rs.detail = detail;
          rs.song.encoded = true;
          if (rs.detail?.song) rs.detail.song.encoded = true;
        }
        loadLibrary();
        const elapsedSec = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
        toast(`${t("retake.encodeDone")} (${elapsedSec}s)`);
      } catch (err) {
        toast(err.message, "err");
      } finally {
        if (tickTimer) clearInterval(tickTimer);
        if (progBox) progBox.hidden = true;
        setRunningUI(false);
        rs.busy = false;
        btn.textContent = origText;
        syncRetakeAiCompatibility();
      }
    };
  }
  if ($("btn-retake-section-skeleton")) {
    $("btn-retake-section-skeleton").onclick = () => {
      const btn = $("btn-retake-section-skeleton");
      const panel = $("retake-section-skeleton-panel");
      const sections = rs.detail?.studio_style_cache?.sections;
      if (!btn || !panel || !Array.isArray(sections) || !sections.length) return;
      const open = panel.hidden;
      panel.hidden = !open;
      btn.classList.toggle("active", open);
      if (open) renderSectionSkeletonCompare(panel, sections, $("ai-upload-lyrics")?.value || "");
    };
  }
  if ($("ai-upload-lyrics")) {
    $("ai-upload-lyrics").addEventListener("input", () => syncUploadSectionSkeleton());
  }
  if ($("btn-ai-upload-meta-save")) {
    $("btn-ai-upload-meta-save").onclick = async () => {
      if (!rs.song || rs.busy) return;
      const btn = $("btn-ai-upload-meta-save");
      btn.disabled = true;
      try {
        await saveUploadMetaIfDirty(true);
      } catch (err) {
        toast(err.message, "err");
      } finally {
        btn.disabled = false;
      }
    };
  }
  if ($("btn-retake-open-score")) {
    $("btn-retake-open-score").onclick = async () => {
      if (!rs.song) return;
      closeAllModals();
      await openDetail(rs.song.id, false);
      $("btn-score-open")?.click();
    };
  }
  if ($("btn-ai-retake-run")) {
    $("btn-ai-retake-run").onclick = async () => {
      if (!rs.song || rs.busy) return;
      const check = canAiRetakeSong();
      if (!check.ok) return toast(check.reason, "err");
      const scope = document.querySelector('input[name="ai_retake_scope"]:checked')?.value || "continue";
      const rangeTrack = document.querySelector('input[name="ai_range_track"]:checked')?.value || "native";
      const startSec = alignFrame(rs.aiStart);
      const endSec = alignFrame(rs.aiEnd);
      const lenRaw = ($("ai-retake-length")?.value ?? "").trim();
      const hasCustomLen = lenRaw !== "";
      const customLen = hasCustomLen ? Number(lenRaw) : NaN;
      if (scope === "range") {
        if (hasCustomLen && (!Number.isFinite(customLen) || customLen < 0)) {
          return toast(t("retake.invalidLength"), "err");
        }
        const isInsert = hasCustomLen && customLen > 0 && Math.abs(endSec - startSec) < 0.01;
        if (!isInsert && endSec - startSec < 0.2) {
          return toast("区间重绘的结束秒数必须大于起始秒数至少 0.2 秒", "err");
        }
      }
      const payload = { seconds: startSec };
      if (scope === "range") {
        payload.until = endSec;
        if (hasCustomLen) payload.length = customLen;
        const rangeLyrics = ($("ai-retake-range-lyrics")?.value ?? "").trim();
        const rangeCaption = ($("ai-retake-range-caption")?.value ?? "").trim();
        if (rangeLyrics) payload.lyrics = rangeLyrics;
        if (rangeCaption) payload.caption = rangeCaption;
      }
      const seedEl = $("ai-retake-seed");
      if (rs.aiSeedMode === "random") {
        const s = rollRetakeSeed();
        if (seedEl) seedEl.value = String(s);
        payload.seed = s;
      } else if (rs.aiSeedMode === "inc") {
        const raw = seedEl?.value?.trim() ?? "";
        const num = Number(raw);
        const s = raw !== "" && Number.isFinite(num) && num >= 0 ? Math.floor(num) : 0;
        if (seedEl) seedEl.value = String(s);
        payload.seed = s;
      } else {
        const seedVal = seedEl?.value?.trim() ?? "";
        if (seedVal !== "" && Number.isFinite(Number(seedVal)) && Number(seedVal) >= 0) {
          payload.seed = Math.floor(Number(seedVal));
        }
      }

      rs.busy = true;
      const btn = $("btn-ai-retake-run");
      btn.disabled = true;
      try {
        await saveUploadMetaIfDirty(false);
        setRunningUI(true);
        const wasSleeping = isEngineSleeping();
        if (wasSleeping) startEngineBootPoll();
        setProgress(wasSleeping
          ? t("boot.loading")
          : (scope === "range"
            ? `正在 AI 区间重绘 ${fmtPrecise(startSec)} - ${fmtPrecise(endSec)}...`
            : `正在从 ${fmtPrecise(startSec)} 续写重绘...`), null, null, "");
        const version = await api(`/api/sessions/${rs.song.id}/retake`, payload);
        if (rs.aiSeedMode === "inc" && payload.seed != null && seedEl) {
          seedEl.value = String(payload.seed + 1);
          scheduleSaveRetakeState();
        }
        if (wasSleeping) refreshStatus();
        state.runningId = version.id;
        state.pollToken++;
        loadLibrary();
        pollEvents(version.id, state.pollToken);

        if (scope === "range" && rangeTrack !== "native") {
          btn.textContent = "等待重绘完成并拼回...";
          await pollUntilDone(version.id);
          const fadeMs = Number($("ai-retake-fade")?.value || 80);
          const patched = await api("/api/studio/audio/patch", {
            dst_id: rs.song.id,
            src_id: version.id,
            mode: rangeTrack,
            dst_start: startSec,
            dst_end: endSec,
            src_start: startSec,
            src_end: hasCustomLen ? startSec + customLen : endSec,
            crossfade_ms: fadeMs,
            auto_stems: true,
          });
          showAbResult({
            url: patched.url,
            patchId: patched.patch_id,
            dstStart: startSec,
            dstEnd: endSec,
            label: `AI 区间重绘拼回 · ${fmtPrecise(startSec)} - ${fmtPrecise(endSec)}`,
          });
          toast("区间重绘并拼回原曲完成，可 A/B 对比");
        } else if (scope === "range") {
          closeAllModals();
          toast(t("retake.nativeRangeStarted"));
        } else {
          closeAllModals();
          toast("已启动 AI 续写重绘，请在右侧作品库查看新版本");
        }
      } catch (err) {
        setRunningUI(false);
        toast(err.message, "err");
      } finally {
        rs.busy = false;
        btn.textContent = "开始 AI 重绘";
        syncRetakeAiCompatibility();
      }
    };
  }

  // Mode C: Slice / Reference Export
  async function fetchSliceBlob() {
    if (!rs.song) throw new Error("请先选择作品");
    const res = await fetch("/api/studio/audio/slice", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: rs.song.id,
        track: rs.track,
        start: rs.sliceStart,
        end: rs.sliceEnd,
        fade_ms: 10,
      }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || t("retake.sliceFailed", { status: res.status }));
    }
    return res.blob();
  }

  async function sendSliceAsReference(targetMode) {
    if (!rs.song || rs.busy) return;
    rs.busy = true;
    try {
      toast("正在截取音频切片...");
      const blob = await fetchSliceBlob();
      const baseTitle = (rs.song.title || rs.song.id).replace(/[\\/:*?"<>|]+/g, "_");
      const trackTag = TRACK_LABELS[rs.track] || rs.track;
      const fname = `${baseTitle}-${trackTag}-${rs.sliceStart.toFixed(1)}s-${rs.sliceEnd.toFixed(1)}s.wav`;
      const file = new File([blob], fname, { type: "audio/wav" });
      closeAllModals();
      await uploadAudioFile(file, true, targetMode);
      toast(`已将「${trackTag}」切片设为${targetMode === "create" ? "自定义" : "翻唱"}参考音频`);
    } catch (err) {
      toast(err.message, "err");
    } finally {
      rs.busy = false;
    }
  }

  if ($("btn-slice-to-cover")) $("btn-slice-to-cover").onclick = () => sendSliceAsReference("cover");
  if ($("btn-slice-to-create")) $("btn-slice-to-create").onclick = () => sendSliceAsReference("create");
  if ($("btn-slice-download")) {
    $("btn-slice-download").onclick = async () => {
      if (!rs.song || rs.busy) return;
      rs.busy = true;
      try {
        const blob = await fetchSliceBlob();
        const dlName = `${(rs.song.title || rs.song.id)}-${rs.track}-${rs.sliceStart.toFixed(1)}s-${rs.sliceEnd.toFixed(1)}s.wav`;
        await triggerDownload(blob, dlName);
      } catch (err) {
        toast(err.message, "err");
      } finally {
        rs.busy = false;
      }
    };
  }

  // A/B Result controls
  if ($("btn-ab-patched")) {
    $("btn-ab-patched").onclick = () => {
      if (!rs.abResult) return;
      const t = previewAudio.currentTime || Math.max(0, rs.abResult.dstStart - 2);
      rs.abSource = "patched";
      syncAbButtons();
      playPreviewUrl(rs.abResult.url, t, null);
    };
  }
  if ($("btn-ab-orig")) {
    $("btn-ab-orig").onclick = () => {
      if (!rs.abResult || !rs.song) return;
      const t = previewAudio.currentTime || Math.max(0, rs.abResult.dstStart - 2);
      rs.abSource = "orig";
      syncAbButtons();
      playPreviewUrl(`/api/sessions/${rs.song.id}/mp3`, t, null);
    };
  }
  if ($("btn-ab-seam")) {
    $("btn-ab-seam").onclick = () => {
      if (!rs.abResult || !rs.song) return;
      const url = rs.abSource === "patched" ? rs.abResult.url : `/api/sessions/${rs.song.id}/mp3`;
      playPreviewUrl(url, Math.max(0, rs.abResult.dstStart - 2), Math.min(rs.duration || 999, rs.abResult.dstEnd + 2));
    };
  }
  if ($("btn-result-discard")) {
    $("btn-result-discard").onclick = () => {
      stopPreview();
      rs.abResult = null;
      if ($("retake-result")) $("retake-result").hidden = true;
      scheduleSaveRetakeState();
      toast("已返回编辑，可继续微调选区或参数后重新生成");
    };
  }
  if ($("btn-result-save-lib")) {
    $("btn-result-save-lib").onclick = async () => {
      if (!rs.abResult || !rs.song || rs.busy) return;
      rs.busy = true;
      const btn = $("btn-result-save-lib");
      btn.disabled = true;
      btn.textContent = "保存中...";
      try {
        const res = await fetch(rs.abResult.url);
        if (!res.ok) throw new Error(`读取修复音频失败 (${res.status})`);
        const blob = await res.blob();
        const baseTitle = (rs.song.title || rs.song.id).replace(/[\\/:*?"<>|]+/g, "_");
        const file = new File([blob], `${baseTitle} (修复版).wav`, { type: "audio/wav" });
        closeAllModals();
        const created = await uploadAudioFile(file, false);
        if (created?.id) {
          try {
            await api("/api/studio/clone-metadata", { src_id: rs.song.id, dst_id: created.id });
            await loadLibrary();
            await openDetail(created.id, false);
          } catch (metaErr) {
            console.warn("clone-metadata failed:", metaErr);
          }
        }
        toast("修复版已保存到作品库（已复用原曲歌词与信息）");
      } catch (err) {
        toast(err.message, "err");
      } finally {
        rs.busy = false;
        btn.disabled = false;
        btn.textContent = "确认保存到作品库";
      }
    };
  }
}

bindRetakeStudioEvents();
