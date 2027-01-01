import { t, tr, getLocale } from "/i18n.js";
export const $ = (id) => document.getElementById(id);

export const state = {
  mode: "inspire",
  seedMode: "random",
  inspireInst: false,
  llmConfig: { activeProfileId: "", profiles: [] },
  usedLocalOllama: false,
  singerRef: null,
  styleRef: null,
  search: "",
  workspace: "default",
  playlist: "",
  familyRootId: null,
  sort: "newest",
  ratingFilter: new Set(["liked", "unrated"]),
  sourceFilter: new Set(["generated", "cover", "upload"]),
  sessions: [],
  collections: { workspaces: [], playlists: [] },
  activeId: null,
  activeDetail: null,
  playingId: null,
  playingTitle: "",
  playingSub: "",
  playFormat: "mp3",
  pendingSeek: null,
  detailLyrics: { sessionId: null, raw: "", duration: 0, lines: [], activeIdx: -1 },
  heroMode: null,
  reference: null,
  runningId: null,
  isRunning: false,
  pendingAction: null,
  pendingGenToken: 0,
  pollToken: 0,
  promptSource: "examples",
  promptExamples: [],
  promptMine: [],
  modelInfo: null,
  modelEpoch: 0,
  updateBridge: false,
  immersiveOpen: false,
};

export const SONG_DRAG_TYPE = "application/x-acemusic-song";
export const SOURCE_LABEL = { upload: "上传", cover: "翻唱", generated: "原创", retake: "重绘" };
export const audio = $("audio");

export const fmtTime = (sec) => {
  const s = Math.max(0, Math.floor(sec || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

export const fmtMeter = (ts) => {
  if (!ts) return null;
  const n = Number(ts);
  return Number.isFinite(n) ? (n === 6 ? "6/8" : `${n}/4`) : String(ts);
};

export const fmtShortDate = (ts) => {
  if (!ts) return null;
  const d = new Date(typeof ts === "number" && ts < 1e12 ? ts * 1000 : ts);
  if (Number.isNaN(d.getTime())) return null;
  return getLocale() === "en-US"
    ? d.toLocaleDateString("en-US", { month: "short", day: "numeric" })
    : `${d.getMonth() + 1}月${d.getDate()}日`;
};

export const SVG_LIKE = '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><path d="M2 20h3a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1H2v10Zm20-9.5a2 2 0 0 0-2-2h-5.31l.85-4.08.03-.32c0-.41-.17-.79-.44-1.06L14.17 2 7.59 8.59C7.22 8.95 7 9.45 7 10v9a2 2 0 0 0 2 2h8.18a2 2 0 0 0 1.85-1.24l2.8-6.71c.11-.27.17-.56.17-.86v-1.69Z"/></svg>';
export const SVG_DISLIKE = '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><path d="M22 4h-3a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h3V4ZM2 13.5a2 2 0 0 0 2 2h5.31l-.85 4.08-.03.32c0 .41.17.79.44 1.06L9.83 22l6.58-6.59c.37-.36.59-.86.59-1.41V5a2 2 0 0 0-2-2H6.82a2 2 0 0 0-1.85 1.24l-2.8 6.71c-.11.27-.17.56-.17.86v1.69Z"/></svg>';
export const SVG_SHARE = '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><path d="M14 9V5l7 7-7 7v-4.1c-5 0-8.5 1.6-11 5.1 1-5 4-10 11-11Z"/></svg>';
export const SVG_LOCK = '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><path d="M18 10h-1V7a5 5 0 0 0-10 0v3H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8a2 2 0 0 0-2-2Zm-9-3a3 3 0 0 1 6 0v3H9V7Z"/></svg>';
export const SVG_UNLOCK = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="10" width="16" height="12" rx="2"/><path d="M8 10V7a4 4 0 0 1 7.75-1.35"/></svg>';
export const SVG_NOTE = '<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><path d="M12 3v10.55A4 4 0 1 0 14 17V7h4V3h-6Z"/></svg>';
export const SVG_PLAY = '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.14v13.72a1 1 0 0 0 1.52.85l11-6.86a1 1 0 0 0 0-1.7l-11-6.86a1 1 0 0 0-1.52.85Z"/></svg>';
export const SVG_PAUSE = '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4.5" height="16" rx="1.5"/><rect x="13.5" y="4" width="4.5" height="16" rx="1.5"/></svg>';
export const SVG_LOADING = '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>';
export const SVG_DL = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v13"/><path d="m7 12 5 5 5-5"/><path d="M4 20h16"/></svg>';
export const SVG_MORE = '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>';
export const SVG_VOL = '<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><path d="M3 9v6h4l5 5V4L7 9H3Zm13.5 3A4.5 4.5 0 0 0 14 7.97v8.05c1.48-.73 2.5-2.25 2.5-4.02ZM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77Z"/></svg>';
export const SVG_MUTE = '<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><path d="M3 9v6h4l5 5V4L7 9H3Zm13.59 3 2.7-2.71a1 1 0 1 0-1.42-1.41L15.17 10.59l-2.71-2.71a1 1 0 1 0-1.41 1.41L13.76 12l-2.71 2.71a1 1 0 1 0 1.41 1.41l2.71-2.71 2.7 2.71a1 1 0 0 0 1.42-1.41L16.59 12Z"/></svg>';

export function friendlyError(msg) {
  if (!msg) return "";
  if (msg.includes("could not be read as audio")) {
    return t("core.err.invalidAudio");
  }
  return tr(msg);
}

let _errorTimer = null;
export function showError(msg) {
  const el = $("error-banner");
  if (!el) return;
  clearTimeout(_errorTimer);
  el.textContent = friendlyError(msg);
  el.hidden = !msg;
  if (msg) {
    _errorTimer = setTimeout(() => {
      el.hidden = true;
      el.textContent = "";
    }, 5000);
  }
}

let _toastTimer = null;
export function toast(msg, kind = "ok") {
  let el = $("app-toast");
  if (!el) {
    el = document.createElement("div");
    el.id = "app-toast";
    document.body.appendChild(el);
  }
  el.textContent = tr(msg);
  el.className = `app-toast ${kind === "err" ? "err" : "ok"} show`;
  clearTimeout(_toastTimer);
  _toastTimer = setTimeout(() => el.classList.remove("show"), kind === "err" ? 4200 : 2400);
}

export async function api(url, body, method, signal) {
  if (url === "/api/studio/llm/unload") {
    state.usedLocalOllama = false;
  } else if (url.startsWith("/api/studio/llm/") && !/\/(config|models|test)(\/|$|\?)/.test(url)) {
    const cfg = state.llmConfig || {};
    const targetId = url.startsWith("/api/studio/llm/analyze-audio")
      ? (cfg.audioProfileId || cfg.activeProfileId)
      : cfg.activeProfileId;
    const prof = (cfg.profiles || []).find((p) => p.id === targetId);
    if (prof?.provider === "ollama") state.usedLocalOllama = true;
  }
  const opts = { method: method || (body !== undefined ? "POST" : "GET"), headers: {} };
  if (body !== undefined) {
    opts.headers["Content-Type"] = "application/json";
    opts.body = JSON.stringify(body);
  }
  if (signal) opts.signal = signal;
  const res = await fetch(url, opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || t("core.err.requestFailed", { status: res.status }));
  return data;
}

export const MODEL_LABELS = {
  flash: "ACE Music V1 Flash",
  yue2: "YuE2",
  "ace-step-1.5": "ACE-Step 1.5",
  "ace-step-1.0": "ACE-Step 1.0",
};

export const WHOLE_SONG_MODELS = new Set(["ace-step-1.5", "yue2", "ace-step-1.0", "audiocpp"]);
export const activeModel = (info = state.modelInfo) => info?.model || "flash";
export const isWholeSongModel = (model = activeModel()) => WHOLE_SONG_MODELS.has(model);
export function getModelCapabilities(info = state.modelInfo) {
  const model = info?.model || "flash";
  const isFlash = model === "flash";
  const explicit = info?.capabilities && typeof info.capabilities === "object" ? info.capabilities : {};
  const pick = (key, fallback) => (typeof explicit[key] === "boolean" ? explicit[key] : fallback);
  const pickNum = (key, fallback) => (typeof explicit[key] === "number" && Number.isFinite(explicit[key]) ? explicit[key] : fallback);
  return {
    planFields: pick("plan_fields", isFlash),
    theoryFields: pick("theory_fields", isFlash || model === "ace-step-1.5"),
    streaming: pick("streaming", isFlash || (["audiocpp", "ace-step-1.5"].includes(model) && info?.streaming === true)),
    reference: pick("reference", !["ace-step-1.0", "audiocpp"].includes(model)),
    scoreOutput: pick("score_output", isFlash),
    hissyfilter: pick("hissyfilter", isFlash),
    retake: pick("retake", isFlash),
    yue2Cot: pick("yue2_cot", model === "yue2"),
    durationMin: pickNum("duration_min", model === "yue2" ? 1 : (isFlash ? 0.08 : 10)),
    durationMax: pickNum("duration_max", model === "ace-step-1.0" ? 240 : (model === "yue2" ? 360 : 600)),
  };
}
export function supportsStreaming(info = state.modelInfo) {
  return getModelCapabilities(info).streaming;
}
export function supportsReference(target = state.modelInfo) {
  const info = typeof target === "string" ? { model: target } : target;
  return getModelCapabilities(info).reference;
}
export const isEngineSleeping = (info = state.modelInfo) => ["sleeping", "cold"].includes(info?.readiness);
export function startEngineBootPoll() { window.dispatchEvent(new Event("studio-engine-boot")); }

// --- Modals & In-App Dialog Helper ---
export function openModal(id) { $(id)?.classList.add("open"); }
export function closeModal(id) { $(id)?.classList.remove("open"); }
const _modalCloseHooks = [];
export function onModalClose(fn) { _modalCloseHooks.push(fn); }
export function closeAllModals() {
  document.querySelectorAll(".modal-backdrop.open").forEach((m) => m.classList.remove("open"));
  for (const fn of _modalCloseHooks) fn();
}
document.querySelectorAll(".modal-close").forEach((b) => { b.onclick = closeAllModals; });
document.querySelectorAll(".modal-backdrop").forEach((m) => {
  m.onclick = (e) => { if (e.target === m && m.id !== "modal-dialog") closeAllModals(); };
});
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  if ($("modal-dialog")?.classList.contains("open")) {
    $("dlg-cancel")?.click();
    return;
  }
  closeAllModals();
});

export function showDialog({
  title = t("core.dlg.confirm"),
  message = "",
  inputDefault = null,
  confirmText = null,
  confirmPlaceholder = "",
  okLabel = null,
  danger = false,
}) {
  return new Promise((resolve) => {
    $("dlg-title").textContent = tr(title);
    $("dlg-msg").textContent = tr(message);
    const inp = $("dlg-input");
    const okBtn = $("dlg-ok");
    const prevOkText = okBtn.textContent;
    const isConfirmGate = confirmText !== null;
    const hasInput = inputDefault !== null || isConfirmGate;
    inp.hidden = !hasInput;
    inp.value = inputDefault !== null ? String(inputDefault) : "";
    inp.placeholder = isConfirmGate ? tr(confirmPlaceholder || `输入 ${confirmText} 确认`) : "";
    if (okLabel) okBtn.textContent = tr(okLabel);
    okBtn.classList.toggle("danger", Boolean(danger));

    const updateGate = () => {
      if (!isConfirmGate) {
        okBtn.disabled = false;
        return;
      }
      okBtn.disabled = inp.value.trim().toLowerCase() !== String(confirmText).trim().toLowerCase();
    };
    updateGate();
    inp.oninput = isConfirmGate ? updateGate : null;

    openModal("modal-dialog");
    if (hasInput) setTimeout(() => { inp.focus(); if (inputDefault !== null) inp.select(); }, 30);

    const finish = (val) => {
      $("modal-dialog").classList.remove("open");
      okBtn.onclick = $("dlg-cancel").onclick = $("dlg-x").onclick = inp.onkeydown = inp.oninput = null;
      okBtn.disabled = false;
      okBtn.classList.remove("danger");
      okBtn.textContent = prevOkText;
      inp.placeholder = "";
      resolve(val);
    };
    okBtn.onclick = () => {
      if (okBtn.disabled) return;
      finish(isConfirmGate ? true : (inputDefault !== null ? inp.value.trim() : true));
    };
    $("dlg-cancel").onclick = $("dlg-x").onclick = () => finish(inputDefault !== null && !isConfirmGate ? null : false);
    inp.onkeydown = (e) => { if (e.key === "Enter" && !okBtn.disabled) okBtn.click(); };
  });
}

function _fallbackAnchorDownload(url, filename = "") {
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  a.remove();
}

async function _blobToBase64(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

export async function triggerDownload(source, filename = "") {
  const isBlob = source instanceof Blob;
  const safeName = (filename || "").replace(/[\\/:*?"<>|]/g, "_").trim() || "acemusic-audio.mp3";
  if (typeof window.showSaveFilePicker === "function") {
    try {
      const handle = await window.showSaveFilePicker({ suggestedName: safeName });
      toast(t("core.dl.saving"));
      const writable = await handle.createWritable();
      try {
        if (isBlob) {
          await writable.write(source);
          await writable.close();
        } else {
          const res = await fetch(source);
          if (!res.ok) throw new Error(t("core.dl.failed", { status: res.status }));
          if (res.body && writable.write) {
            await res.body.pipeTo(writable);
          } else {
            await writable.write(await res.blob());
            await writable.close();
          }
        }
      } catch (err) {
        await writable.abort().catch(() => {});
        throw err;
      }
      toast(t("core.dl.saved", { name: handle.name }));
      return;
    } catch (err) {
      if (err?.name === "AbortError") return;
      // WebView hosts may block showSaveFilePicker; fall through to server-side save.
    }
  }

  toast(t("core.dl.savingFolder"));
  try {
    const payload = isBlob
      ? { content_b64: await _blobToBase64(source), filename: safeName }
      : { url: source, filename: safeName };
    const data = await api("/api/studio/save-download", payload);
    toast(t("core.dl.savedFolder", { name: data.filename || safeName }));
  } catch (err) {
    if (String(err?.message || "").includes("(404)")) {
      const href = isBlob ? URL.createObjectURL(source) : source;
      _fallbackAnchorDownload(href, safeName);
      if (isBlob) setTimeout(() => URL.revokeObjectURL(href), 5000);
      toast(t("core.dl.restartHint"), "err");
      return;
    }
    showError(err.message);
    toast(err.message, "err");
  }
}

