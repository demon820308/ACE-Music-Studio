import { Score } from "/score.js";

const $ = (id) => document.getElementById(id);

const state = {
  mode: "create",
  search: "",
  workspace: "default",
  playlist: "",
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
  lyricCoverOverride: null,
  reference: null,
  runningId: null,
  isRunning: false,
  pendingAction: null,
  pendingGenToken: 0,
  pollToken: 0,
  promptSource: "examples",
  promptExamples: [],
  promptMine: [],
};

const SONG_DRAG_TYPE = "application/x-acemusic-song";
const SOURCE_LABEL = { upload: "上传", cover: "翻唱", generated: "原创" };
const audio = $("audio");

const fmtTime = (sec) => {
  const s = Math.max(0, Math.floor(sec || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

const fmtMeter = (ts) => {
  if (!ts) return null;
  const n = Number(ts);
  return Number.isFinite(n) ? (n === 6 ? "6/8" : `${n}/4`) : String(ts);
};

const fmtShortDate = (ts) => {
  if (!ts) return null;
  const d = new Date(typeof ts === "number" && ts < 1e12 ? ts * 1000 : ts);
  if (Number.isNaN(d.getTime())) return null;
  return `${d.getMonth() + 1}月${d.getDate()}日`;
};

const SVG_LIKE = '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><path d="M2 20h3a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1H2v10Zm20-9.5a2 2 0 0 0-2-2h-5.31l.85-4.08.03-.32c0-.41-.17-.79-.44-1.06L14.17 2 7.59 8.59C7.22 8.95 7 9.45 7 10v9a2 2 0 0 0 2 2h8.18a2 2 0 0 0 1.85-1.24l2.8-6.71c.11-.27.17-.56.17-.86v-1.69Z"/></svg>';
const SVG_DISLIKE = '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><path d="M22 4h-3a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h3V4ZM2 13.5a2 2 0 0 0 2 2h5.31l-.85 4.08-.03.32c0 .41.17.79.44 1.06L9.83 22l6.58-6.59c.37-.36.59-.86.59-1.41V5a2 2 0 0 0-2-2H6.82a2 2 0 0 0-1.85 1.24l-2.8 6.71c-.11.27-.17.56-.17.86v1.69Z"/></svg>';
const SVG_SHARE = '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><path d="M14 9V5l7 7-7 7v-4.1c-5 0-8.5 1.6-11 5.1 1-5 4-10 11-11Z"/></svg>';
const SVG_NOTE = '<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><path d="M12 3v10.55A4 4 0 1 0 14 17V7h4V3h-6Z"/></svg>';
const SVG_PLAY = '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.14v13.72a1 1 0 0 0 1.52.85l11-6.86a1 1 0 0 0 0-1.7l-11-6.86a1 1 0 0 0-1.52.85Z"/></svg>';
const SVG_PAUSE = '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4.5" height="16" rx="1.5"/><rect x="13.5" y="4" width="4.5" height="16" rx="1.5"/></svg>';
const SVG_LOADING = '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>';
const SVG_DL = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v13"/><path d="m7 12 5 5 5-5"/><path d="M4 20h16"/></svg>';
const SVG_MORE = '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>';
const SVG_VOL = '<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><path d="M3 9v6h4l5 5V4L7 9H3Zm13.5 3A4.5 4.5 0 0 0 14 7.97v8.05c1.48-.73 2.5-2.25 2.5-4.02ZM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77Z"/></svg>';
const SVG_MUTE = '<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><path d="M3 9v6h4l5 5V4L7 9H3Zm13.59 3 2.7-2.71a1 1 0 1 0-1.42-1.41L15.17 10.59l-2.71-2.71a1 1 0 1 0-1.41 1.41L13.76 12l-2.71 2.71a1 1 0 1 0 1.41 1.41l2.71-2.71 2.7 2.71a1 1 0 0 0 1.42-1.41L16.59 12Z"/></svg>';

function friendlyError(msg) {
  if (!msg) return "";
  if (msg.includes("could not be read as audio")) {
    return "该文件无法读取为有效音频（请确认是未加密的 MP3 / WAV / FLAC / M4A / OGG；如为 .ncm / .qmc 等加密格式需先转换，且不支持拖入网页链接）";
  }
  return msg;
}

function showError(msg) {
  const el = $("error-banner");
  el.textContent = friendlyError(msg);
  el.hidden = !msg;
}

async function api(url, body, method) {
  const opts = { method: method || (body !== undefined ? "POST" : "GET"), headers: {} };
  if (body !== undefined) {
    opts.headers["Content-Type"] = "application/json";
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(url, opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `请求失败 (${res.status})`);
  return data;
}

// --- Service & Cover Health ---
async function refreshStatus() {
  try {
    const info = await api("/api/info");
    $("dot-service").className = `dot ${info.readiness === "ready" ? "ok" : "warn"}`;
    $("txt-service").textContent = info.readiness === "ready" ? "就绪" : (info.readiness || "启动中");
    $("txt-device").textContent = `V1 Flash ${info.flash_precision || ""} · ${info.audio_device || ""}`.trim();
    $("model-pill").textContent = `V1 Flash ${info.flash_precision || ""}`.trim();
  } catch {
    $("dot-service").className = "dot err";
    $("txt-service").textContent = "未连接";
  }
  try {
    const cov = await api("/api/cover");
    $("dot-cover").className = `dot ${cov.ready ? "ok" : "warn"}`;
    $("txt-cover").textContent = cov.ready ? `就绪 (${cov.device})` : "未就绪";
    $("txt-cover").title = cov.ready ? "" : (cov.error || "未安装或未就绪");
  } catch {
    $("dot-cover").className = "dot err";
    $("txt-cover").textContent = "不可用";
  }
}

// --- Mode & Composer ---
function setMode(mode) {
  state.mode = mode;
  document.querySelectorAll(".seg-tab[data-mode]").forEach((b) => {
    b.classList.toggle("active", b.dataset.mode === mode);
  });
  $("cover-section").hidden = mode !== "cover";
  syncIdleProgress();
}

document.querySelectorAll(".seg-tab[data-mode]").forEach((b) => {
  b.onclick = () => setMode(b.dataset.mode);
});

$("quick-cover").onclick = () => setMode("cover");
$("quick-inst").onclick = () => {
  const ta = $("lyrics");
  if (!ta.value.includes("[Instrumental]")) {
    ta.value = ta.value.trim() ? `${ta.value.trim()}\n[Instrumental]` : "[Instrumental]";
  }
  ta.focus();
};

$("style-chips").onclick = (e) => {
  const btn = e.target.closest(".mini-tag");
  if (!btn) return;
  const tag = btn.dataset.tag;
  const box = $("caption");
  const parts = box.value.split(/[,，]/).map((s) => s.trim()).filter(Boolean);
  const idx = parts.indexOf(tag);
  if (idx >= 0) parts.splice(idx, 1);
  else parts.push(tag);
  box.value = parts.join(", ");
  syncStyleChips();
};

function syncStyleChips() {
  const parts = new Set($("caption").value.split(/[,，]/).map((s) => s.trim()).filter(Boolean));
  document.querySelectorAll("#style-chips .mini-tag").forEach((c) => {
    c.classList.toggle("active", parts.has(c.dataset.tag));
  });
}
$("caption").addEventListener("input", syncStyleChips);

$("lyric-tags").onclick = (e) => {
  const btn = e.target.closest(".mini-tag");
  if (!btn) return;
  const marker = btn.dataset.insert;
  const ta = $("lyrics");
  const start = ta.selectionStart ?? ta.value.length;
  const end = ta.selectionEnd ?? start;
  const prefix = start > 0 && ta.value[start - 1] !== "\n" ? "\n" : "";
  const insert = `${prefix}${marker}\n`;
  ta.value = ta.value.slice(0, start) + insert + ta.value.slice(end);
  ta.focus();
  ta.selectionStart = ta.selectionEnd = start + insert.length;
};

$("btn-reset-form").onclick = () => {
  $("caption").value = "";
  $("lyrics").value = "";
  $("duration").value = "";
  $("bpm").value = "";
  $("keyscale").value = "";
  $("seed").value = "";
  $("plan_caption").value = "";
  $("batch").value = "1";
  $("streaming").checked = true;
  clearReference();
  syncStyleChips();
  showError("");
};

// --- Reference / Cover ---
function clearReference() {
  state.reference = null;
  $("ref-active").hidden = true;
  $("ref-shift-row").hidden = true;
  $("cover-dropzone").hidden = false;
  $("ref-shift").value = "0";
  syncIdleProgress();
}
$("ref-clear").onclick = clearReference;

function scoreReference(ref) {
  if (ref.scorePromise && ref.status === "scoring") return ref.scorePromise;
  ref.status = "scoring";
  const startedAt = Date.now();
  const updateScoringText = () => {
    if (state.reference !== ref || ref.status !== "scoring") return;
    const elapsed = Math.floor((Date.now() - startedAt) / 1000);
    const secTxt = elapsed > 0 ? ` ${elapsed}s` : "";
    $("ref-status").textContent = `SheetSage2 扒谱中...${secTxt}`;
    if (state.mode === "cover" || state.isRunning) {
      $("progress-wrap").hidden = false;
      setProgress("SheetSage2 正在扒谱...", null, null, secTxt.trim());
    }
  };
  updateScoringText();
  syncGenerateButton();
  const timer = setInterval(updateScoringText, 1000);

  ref.scorePromise = (async () => {
    try {
      const scored = await api(`/api/sessions/${ref.id}/score`, {});
      if (state.reference !== ref) return null;
      ref.abc = scored.abc;
      ref.seconds = scored.seconds || ref.seconds;
      ref.status = "ready";
      const sec = Math.round(ref.seconds || 0);
      $("ref-status").textContent = scored.source === "song"
        ? `已有乐谱 · ${sec}s`
        : `扒谱完成 (${scored.transcribe_seconds ?? "?"}s) · ${sec}s`;
      $("ref-shift-row").hidden = false;

      if (!$("lyrics").value.trim()) {
        const detail = await api(`/api/sessions/${ref.id}`).catch(() => null);
        if (state.reference === ref && detail?.options?.lyrics && !$("lyrics").value.trim()) {
          $("lyrics").value = detail.options.lyrics;
        }
      }
      return ref.abc;
    } catch (err) {
      if (state.reference !== ref) return null;
      ref.status = "error";
      $("ref-status").textContent = "扒谱失败";
      throw err;
    } finally {
      clearInterval(timer);
      syncIdleProgress();
    }
  })();
  return ref.scorePromise;
}

async function setReference(song) {
  setMode("cover");
  const ref = { id: song.id, title: song.title || "未命名音频", abc: null, seconds: song.seconds || 0, status: "scoring", scorePromise: null };
  state.reference = ref;
  $("cover-dropzone").hidden = true;
  $("ref-active").hidden = false;
  $("ref-title").textContent = ref.title;
  $("ref-shift-row").hidden = true;
  showError("");

  try {
    await scoreReference(ref);
  } catch (err) {
    if (state.reference === ref && !state.isRunning) showError(err.message);
  }
}

function uploadWithProgress(file, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/library/upload");
    xhr.setRequestHeader("Content-Type", file.type || "application/octet-stream");
    xhr.setRequestHeader("X-Filename", encodeURIComponent(file.name));
    xhr.setRequestHeader("X-Workspace", "default");
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && onProgress) onProgress(e.loaded, e.total);
    };
    xhr.onload = () => {
      let data = {};
      try { data = JSON.parse(xhr.responseText || "{}"); } catch {}
      if (xhr.status >= 200 && xhr.status < 300) resolve(data);
      else reject(new Error(data.error || `上传失败 (${xhr.status})`));
    };
    xhr.onerror = () => reject(new Error("上传网络错误"));
    xhr.send(file);
  });
}

async function uploadAudioFile(file, useAsCover = false) {
  if (!file) return;
  showError("");

  if (!useAsCover) {
    if (!state.isRunning) {
      $("progress-wrap").hidden = false;
      setProgress("正在上传音频...", null, null, "");
    }
    try {
      const data = await uploadWithProgress(file, (loaded, total) => {
        if (!state.isRunning) setProgress("正在上传音频...", loaded, total);
      });
      await loadLibrary();
      openDetail(data.id, false);
    } finally {
      syncIdleProgress();
    }
    return;
  }

  setMode("cover");
  const ref = { id: null, title: file.name, abc: null, seconds: 0, status: "uploading", scorePromise: null, readyPromise: null };
  state.reference = ref;
  $("cover-dropzone").hidden = true;
  $("ref-active").hidden = false;
  $("ref-title").textContent = ref.title;
  $("ref-status").textContent = "正在上传音频...";
  $("ref-shift-row").hidden = true;
  $("progress-wrap").hidden = false;
  setProgress("正在上传参考音频...", null, null, "");
  syncGenerateButton();

  ref.readyPromise = (async () => {
    try {
      const data = await uploadWithProgress(file, (loaded, total) => {
        if (state.reference !== ref) return;
        const pct = Math.min(100, Math.floor((100 * loaded) / total));
        $("ref-status").textContent = `上传中 ${pct}%`;
        if (state.mode === "cover" || state.isRunning) {
          $("progress-wrap").hidden = false;
          setProgress("正在上传参考音频...", loaded, total);
        }
      });
      if (state.reference !== ref) return null;
      ref.id = data.id;
      ref.title = data.song?.title || file.name;
      ref.seconds = data.song?.seconds || 0;
      $("ref-title").textContent = ref.title;
      loadLibrary();
      return await scoreReference(ref);
    } catch (err) {
      if (state.reference === ref && ref.status === "uploading") {
        ref.status = "error";
        $("ref-status").textContent = "上传失败";
      }
      throw err;
    } finally {
      syncIdleProgress();
    }
  })();

  try {
    await ref.readyPromise;
  } catch (err) {
    if (state.reference === ref && !state.isRunning) showError(err.message);
  }
}

const dropzone = $("cover-dropzone");
const composerBox = $("composer-box");
window.addEventListener("dragover", (e) => e.preventDefault());
window.addEventListener("drop", (e) => e.preventDefault());

dropzone.onclick = () => $("cover-file-input").click();
$("cover-file-input").onchange = (e) => {
  const f = e.target.files?.[0];
  e.target.value = "";
  if (f) uploadAudioFile(f, true).catch((err) => showError(err.message));
};

function handleCoverDragOver(e) {
  e.preventDefault();
  dropzone.classList.add("dragover");
}
function handleCoverDragLeave(e) {
  if (!e.currentTarget.contains(e.relatedTarget)) dropzone.classList.remove("dragover");
}
function handleCoverDrop(e) {
  e.preventDefault();
  dropzone.classList.remove("dragover");
  const songRaw = e.dataTransfer?.getData(SONG_DRAG_TYPE);
  if (songRaw) {
    try {
      setReference(JSON.parse(songRaw));
      return;
    } catch {}
  }
  const f = e.dataTransfer?.files?.[0];
  if (f) uploadAudioFile(f, true).catch((err) => showError(err.message));
}

for (const target of [dropzone, composerBox]) {
  target.addEventListener("dragover", handleCoverDragOver);
  target.addEventListener("dragleave", handleCoverDragLeave);
  target.addEventListener("drop", handleCoverDrop);
}

$("btn-lib-upload").onclick = () => $("lib-upload-input").click();
$("lib-upload-input").onchange = (e) => {
  const f = e.target.files?.[0];
  e.target.value = "";
  if (f) uploadAudioFile(f, false).catch((err) => showError(err.message));
};

// --- Library Filters ---
function syncFilterUI() {
  document.querySelectorAll(".flt-rating").forEach((el) => {
    el.checked = state.ratingFilter.has(el.value);
  });
  document.querySelectorAll(".flt-source").forEach((el) => {
    el.checked = state.sourceFilter.has(el.value);
  });
  const isOnlyLiked = state.ratingFilter.size === 1 && state.ratingFilter.has("liked");
  const isOnlyUpload = state.sourceFilter.size === 1 && state.sourceFilter.has("upload");
  $("quick-liked").classList.toggle("active", isOnlyLiked);
  $("quick-upload").classList.toggle("active", isOnlyUpload);
  const modified = state.ratingFilter.size < 2 || state.sourceFilter.size < 3;
  $("filter-dot").hidden = !modified;
}

$("btn-filter-pop").onclick = (e) => {
  e.stopPropagation();
  $("filter-popover").classList.toggle("open");
};
document.addEventListener("click", (e) => {
  if ($("filter-popover").classList.contains("open") && !e.target.closest(".filter-anchor")) {
    $("filter-popover").classList.remove("open");
  }
});

document.querySelectorAll(".flt-rating").forEach((el) => {
  el.onchange = () => {
    if (el.checked) state.ratingFilter.add(el.value);
    else state.ratingFilter.delete(el.value);
    syncFilterUI();
    renderLibrary();
  };
});
document.querySelectorAll(".flt-source").forEach((el) => {
  el.onchange = () => {
    if (el.checked) state.sourceFilter.add(el.value);
    else state.sourceFilter.delete(el.value);
    syncFilterUI();
    renderLibrary();
  };
});
$("btn-filter-reset").onclick = () => {
  state.ratingFilter = new Set(["liked", "unrated"]);
  state.sourceFilter = new Set(["generated", "cover", "upload"]);
  syncFilterUI();
  renderLibrary();
};

$("quick-liked").onclick = () => {
  const active = state.ratingFilter.size === 1 && state.ratingFilter.has("liked");
  state.ratingFilter = active ? new Set(["liked", "unrated"]) : new Set(["liked"]);
  syncFilterUI();
  renderLibrary();
};
$("quick-upload").onclick = () => {
  const active = state.sourceFilter.size === 1 && state.sourceFilter.has("upload");
  state.sourceFilter = active ? new Set(["generated", "cover", "upload"]) : new Set(["upload"]);
  syncFilterUI();
  renderLibrary();
};
$("lib-search").oninput = (e) => {
  state.search = e.target.value;
  renderLibrary();
};

// --- Library Rendering ---
function dayLabel(ts) {
  if (!ts) return "更早";
  const d = new Date(ts * 1000);
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startDay = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((startToday - startDay) / 86400000);
  if (diffDays === 0) return "今天";
  if (diffDays === 1) return "昨天";
  return d.toLocaleDateString("zh-CN", { month: "short", day: "numeric" });
}

function filteredSessions() {
  const q = state.search.trim().toLowerCase();
  const list = state.sessions.filter((s) => {
    const ratingKey = s.rating > 0 ? "liked" : "unrated";
    if (!state.ratingFilter.has(ratingKey)) return false;
    const src = s.source || "generated";
    if (!state.sourceFilter.has(src)) return false;
    if (q) {
      const hay = `${s.title || ""} ${s.caption || ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
  if (state.sort === "oldest") return [...list].sort((a, b) => (a.updated || 0) - (b.updated || 0));
  if (state.sort === "title") return [...list].sort((a, b) => String(a.title || "").localeCompare(String(b.title || ""), "zh-CN"));
  return list;
}

function syncCollectionSelects() {
  const wss = state.collections.workspaces || [];
  const pls = state.collections.playlists || [];
  for (const selId of ["workspace-select", "detail-workspace"]) {
    const sel = $(selId);
    if (!sel) continue;
    const prev = sel.value || "default";
    sel.replaceChildren();
    const defOpt = document.createElement("option");
    defOpt.value = "default";
    defOpt.textContent = "默认工作区";
    sel.append(defOpt);
    for (const w of wss) {
      if (w.id === "default") continue;
      const opt = document.createElement("option");
      opt.value = w.id;
      opt.textContent = w.name || w.id;
      sel.append(opt);
    }
    sel.value = [...sel.options].some((o) => o.value === prev) ? prev : "default";
  }
  const pf = $("playlist-filter");
  if (pf) {
    const prev = pf.value || "";
    pf.replaceChildren();
    const allOpt = document.createElement("option");
    allOpt.value = "";
    allOpt.textContent = "全部";
    pf.append(allOpt);
    for (const p of pls) {
      const opt = document.createElement("option");
      opt.value = p.id;
      opt.textContent = p.name || p.id;
      pf.append(opt);
    }
    pf.value = [...pf.options].some((o) => o.value === prev) ? prev : "";
  }
}

async function loadLibrary() {
  const qs = new URLSearchParams({ limit: "100", workspace: state.workspace || "default" });
  if (state.playlist) qs.set("playlist", state.playlist);
  const data = await api(`/api/sessions?${qs.toString()}`);
  state.sessions = data.sessions || [];
  if (data.workspaces || data.playlists) {
    state.collections = { workspaces: data.workspaces || [], playlists: data.playlists || [] };
    syncCollectionSelects();
  }
  renderLibrary();
  syncActiveSession(state.sessions);
  if (!state.activeId && state.sessions.length) {
    openDetail(state.sessions[0].id, false);
  }
}

function syncActiveSession(sessions) {
  if (state.runningId || state.isRunning) return;
  const active = sessions.find((s) => s.status === "running" || s.status === "queued");
  if (active) {
    state.runningId = active.id;
    setRunningUI(true);
    state.pollToken++;
    pollEvents(active.id, state.pollToken);
    return;
  }
  const paused = sessions.find((s) => s.status === "paused");
  if (paused) {
    state.runningId = paused.id;
    setRunningUI(false, "paused");
  }
}

function renderLibrary() {
  const list = $("lib-list");
  list.replaceChildren();
  const items = filteredSessions();
  if (!items.length) {
    const empty = document.createElement("div");
    empty.style.cssText = "padding:32px;text-align:center;color:var(--dim);font-size:13px;";
    empty.textContent = "暂无符合条件的作品";
    list.append(empty);
    return;
  }

  let lastDay = "";
  for (const s of items) {
    const day = dayLabel(s.updated);
    if (day !== lastDay) {
      lastDay = day;
      const pill = document.createElement("div");
      pill.className = "day-pill";
      pill.textContent = day;
      list.append(pill);
    }

    const src = s.source || "generated";
    const row = document.createElement("div");
    row.className = `song-item${s.id === state.activeId ? " active" : ""}${s.id === state.playingId ? " playing" : ""}`;
    row.draggable = true;
    row.ondragstart = (e) => {
      e.dataTransfer.effectAllowed = "copy";
      e.dataTransfer.setData(SONG_DRAG_TYPE, JSON.stringify({ id: s.id, title: s.title, seconds: s.seconds }));
    };
    row.onclick = () => openDetail(s.id, false);

    const coverWrap = document.createElement("div");
    coverWrap.className = "cover-wrap";
    const img = document.createElement("img");
    img.src = s.cover || "/logo.jpg";
    img.onerror = () => { img.src = "/logo.jpg"; };
    const dur = document.createElement("span");
    dur.className = "dur-badge";
    dur.textContent = s.seconds ? fmtTime(s.seconds) : (s.status || "—");
    const overlay = document.createElement("div");
    overlay.className = "play-overlay";
    overlay.innerHTML = s.id === state.playingId && !audio.paused ? SVG_PAUSE : SVG_PLAY;
    overlay.onclick = (e) => {
      e.stopPropagation();
      if (state.playingId === s.id && audio.src) {
        if (audio.paused) playAudioSafe();
        else audio.pause();
      } else {
        openDetail(s.id, true);
      }
    };
    coverWrap.append(img, dur, overlay);

    const info = document.createElement("div");
    info.className = "song-info";
    const titleRow = document.createElement("div");
    titleRow.className = "song-title-row";
    const title = document.createElement("div");
    title.className = "song-title";
    title.textContent = s.title || "未命名作品";
    const badge = document.createElement("span");
    badge.className = `src-badge ${src}`;
    badge.textContent = SOURCE_LABEL[src] || "原创";
    titleRow.append(title, badge);

    const metaParts = [
      src === "upload" ? "上传音频" : (s.caption || (src === "cover" ? "翻唱作品" : "原创作品")),
      s.bpm ? `${s.bpm} BPM` : null,
      s.keyscale || null,
      fmtMeter(s.timesignature),
      s.has_lyrics ? "歌词" : null,
    ].filter(Boolean);
    const sub = document.createElement("div");
    sub.className = "song-sub";
    sub.textContent = metaParts.join(" · ");

    const reactions = document.createElement("div");
    reactions.className = "song-reactions";

    const likeBtn = document.createElement("button");
    likeBtn.type = "button";
    likeBtn.className = `react-btn${(s.rating || 0) > 0 ? " active" : ""}`;
    likeBtn.innerHTML = SVG_LIKE;
    likeBtn.title = "喜欢";
    likeBtn.onclick = async (e) => {
      e.stopPropagation();
      await api(`/api/sessions/${s.id}/song`, { rating: (s.rating || 0) > 0 ? 0 : 1 });
      if (state.activeId === s.id) await openDetail(s.id, false);
      await loadLibrary();
    };

    const dislikeBtn = document.createElement("button");
    dislikeBtn.type = "button";
    dislikeBtn.className = `react-btn${(s.rating || 0) < 0 ? " active" : ""}`;
    dislikeBtn.innerHTML = SVG_DISLIKE;
    dislikeBtn.title = "不喜欢";
    dislikeBtn.onclick = async (e) => {
      e.stopPropagation();
      await api(`/api/sessions/${s.id}/song`, { rating: (s.rating || 0) < 0 ? 0 : -1 });
      if (state.activeId === s.id) await openDetail(s.id, false);
      await loadLibrary();
    };

    const shareBtn = document.createElement("button");
    shareBtn.type = "button";
    shareBtn.className = "react-btn";
    shareBtn.innerHTML = SVG_SHARE;
    shareBtn.title = "复制作品信息";
    shareBtn.onclick = (e) => {
      e.stopPropagation();
      const text = [s.title || "未命名作品", s.caption || ""].filter(Boolean).join("\n");
      navigator.clipboard?.writeText(text);
    };

    reactions.append(likeBtn, dislikeBtn, shareBtn);
    info.append(titleRow, sub, reactions);

    const actionsCol = document.createElement("div");
    actionsCol.className = "song-actions-col";

    const actionsTop = document.createElement("div");
    actionsTop.className = "song-actions-top";
    const coverBtn = document.createElement("button");
    coverBtn.type = "button";
    coverBtn.className = "cover-pill";
    coverBtn.innerHTML = `${SVG_NOTE}<span>翻唱</span>`;
    coverBtn.onclick = (e) => {
      e.stopPropagation();
      setReference({ id: s.id, title: s.title, seconds: s.seconds });
    };
    actionsTop.append(coverBtn);

    const actionsBot = document.createElement("div");
    actionsBot.className = "song-actions-bot";

    const stemsBtn = document.createElement("button");
    stemsBtn.type = "button";
    stemsBtn.className = "secondary-pill";
    stemsBtn.textContent = "提取分轨";
    stemsBtn.onclick = (e) => {
      e.stopPropagation();
      openStemsModal(s);
    };

    const dlBtn = document.createElement("button");
    dlBtn.type = "button";
    dlBtn.className = "icon-only";
    dlBtn.innerHTML = SVG_DL;
    dlBtn.title = "下载";
    dlBtn.onclick = (e) => {
      e.stopPropagation();
      openDownloadFormatMenu(s, dlBtn);
    };

    const moreBtn = document.createElement("button");
    moreBtn.type = "button";
    moreBtn.className = "icon-only";
    moreBtn.innerHTML = SVG_MORE;
    moreBtn.title = "更多操作";
    moreBtn.onclick = (e) => {
      e.stopPropagation();
      openSongContextMenu(s, moreBtn);
    };

    actionsBot.append(stemsBtn, dlBtn, moreBtn);
    actionsCol.append(actionsTop, actionsBot);
    row.append(coverWrap, info, actionsCol);
    list.append(row);
  }
}

let ctxSong = null;
let dlMenuSongId = null;
function positionFloatingMenu(menu, anchorEl) {
  const r = anchorEl.getBoundingClientRect();
  menu.classList.add("open");
  const mw = menu.offsetWidth || 184;
  const mh = menu.offsetHeight || 240;
  const left = Math.min(window.innerWidth - mw - 12, Math.max(12, r.right - mw));
  const top = r.bottom + 6 + mh > window.innerHeight ? Math.max(12, r.top - mh - 6) : r.bottom + 6;
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
}
function closeDownloadFormatMenu() {
  $("song-dl-menu")?.classList.remove("open");
  dlMenuSongId = null;
}
function openDownloadFormatMenu(song, anchorEl) {
  const menu = $("song-dl-menu");
  if (!menu) return;
  if (dlMenuSongId === song.id && menu.classList.contains("open")) {
    closeDownloadFormatMenu();
    return;
  }
  closeSongContextMenu();
  dlMenuSongId = song.id;
  menu.querySelectorAll("[data-dl-fmt]").forEach((a) => {
    a.href = `/api/sessions/${song.id}/${a.dataset.dlFmt}`;
    a.download = "";
  });
  positionFloatingMenu(menu, anchorEl);
}
$("song-dl-menu")?.addEventListener("click", (e) => {
  if (e.target.closest("[data-dl-fmt]")) closeDownloadFormatMenu();
});
function closeSongContextMenu() {
  $("song-ctx-menu")?.classList.remove("open");
  ctxSong = null;
}
function openSongContextMenu(song, anchorEl) {
  const menu = $("song-ctx-menu");
  if (ctxSong?.id === song.id && menu.classList.contains("open")) {
    closeSongContextMenu();
    return;
  }
  closeDownloadFormatMenu();
  ctxSong = song;
  positionFloatingMenu(menu, anchorEl);
}

$("song-ctx-menu")?.addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-ctx]");
  if (!btn || !ctxSong) return;
  const action = btn.dataset.ctx;
  if (action === "create") return;
  const song = ctxSong;
  closeSongContextMenu();
  if (action === "stems") {
    openStemsModal(song);
  } else if (action === "score") {
    await openDetail(song.id, false);
    $("btn-score-open").click();
  } else if (action === "cover") {
    setReference({ id: song.id, title: song.title, seconds: song.seconds });
  } else if (action === "reuse") {
    await openDetail(song.id, false);
    $("btn-reuse-inputs").click();
  } else if (action === "save-prompt") {
    await openDetail(song.id, false);
    $("btn-song-prompt-save").click();
  } else if (action === "download") {
    const a = document.createElement("a");
    a.href = `/api/sessions/${song.id}/${$("dl-format").value || "mp3"}`;
    a.download = "";
    a.click();
  } else if (action === "detail") {
    await openDetail(song.id, false);
  } else if (action === "delete") {
    const ok = await showDialog({ title: "删除作品", message: `确定删除“${song.title || "未命名作品"}”吗？删除后无法恢复。` });
    if (!ok) return;
    try {
      await api("/api/library", { action: "delete_song", id: song.id });
      if (state.playingId === song.id) { audio.pause(); state.playingId = null; }
      if (state.activeId === song.id) {
        state.activeId = null;
        state.activeDetail = null;
        $("detail-panel").classList.remove("open");
      }
      await loadLibrary();
    } catch (err) { showError(err.message); }
  }
});

// --- Right Detail Drawer ---
async function openDetail(id, autoplay = false) {
  state.activeId = id;
  renderLibrary();
  try {
    const detail = await api(`/api/sessions/${id}`);
    state.activeDetail = detail;
    const song = detail.song || {};
    const opts = detail.options || {};
    $("detail-panel").classList.add("open");
    $("detail-cover").src = `/api/sessions/${id}/cover?v=${Date.now()}`;
    $("detail-cover").style.visibility = "visible";
    $("detail-title").value = song.title || "未命名作品";

    $("detail-like").classList.toggle("active", (song.rating || 0) > 0);
    $("detail-dislike").classList.toggle("active", (song.rating || 0) < 0);
    $("bar-like").classList.toggle("active", (song.rating || 0) > 0);
    $("bar-dislike").classList.toggle("active", (song.rating || 0) < 0);
    if ($("detail-workspace")) $("detail-workspace").value = song.workspace || "default";

    const src = opts.upload ? "上传" : (opts.score ? "翻唱" : "灵感");
    const dateStr = fmtShortDate(song.updated || detail.updated);
    const meta = [
      src,
      song.seconds ? fmtTime(song.seconds) : null,
      dateStr,
      opts.bpm ? `${opts.bpm} BPM` : null,
      opts.keyscale || null,
    ].filter(Boolean);
    $("detail-meta").textContent = meta.join(" · ");

    const refId = opts.reference_id || song.reference_id;
    const hasRef = Boolean(refId || opts.reference_title || opts.score);
    $("detail-ref-block").hidden = !hasRef;
    if (hasRef) {
      const refSong = refId ? state.sessions.find((x) => x.id === refId) : null;
      $("detail-ref-title").textContent = opts.reference_title || refSong?.title || "参考音频 / 乐谱";
      $("detail-ref-cover").src = refId ? `/api/sessions/${refId}/cover` : "/logo.jpg";
      $("detail-ref-cover").style.visibility = "visible";
      $("detail-ref-card").onclick = () => {
        if (refId) openDetail(refId, false);
        else $("btn-score-open").click();
      };
    }

    const planText = (opts.plan_caption || "").trim();
    $("detail-plan-block").hidden = !planText;
    $("detail-plan").textContent = planText;

    const cap = (opts.caption || "").trim();
    $("detail-caption-block").hidden = !cap;
    const capEl = $("detail-caption");
    capEl.textContent = cap;
    capEl.classList.add("clamped");
    const toggleCap = $("toggle-caption");
    const isLongCap = cap.length > 110 || cap.split(/\r?\n/).length > 3;
    toggleCap.hidden = !isLongCap;
    const chevDown = '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>';
    const chevUp = '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m18 15-6-6-6 6"/></svg>';
    toggleCap.innerHTML = `<span>展开</span>${chevDown}`;
    toggleCap.onclick = () => {
      const clamped = capEl.classList.toggle("clamped");
      toggleCap.innerHTML = clamped ? `<span>展开</span>${chevDown}` : `<span>收起</span>${chevUp}`;
    };

    const rawLyrics = (opts.lyrics || "").trim();
    const effectiveLyrics = (detail.studio_lrc || rawLyrics).trim();
    $("detail-lyrics").textContent = effectiveLyrics || "暂无歌词";
    const editor = $("detail-lyrics-editor");
    const lyricsInput = $("detail-lyrics-input");
    if (editor) editor.hidden = true;
    $("detail-lyrics").hidden = false;
    const applySavedLyrics = async (text) => {
      const res = await api("/api/studio/save-lyrics", { id, lyrics: text });
      const saved = (res?.lyrics || "").trim();
      $("detail-lyrics").textContent = saved || "暂无歌词";
      saveLyricCal(id, { offset: 0, anchors: [] });
      renderDetailLyrics(id, saved, song.seconds || (state.playingId === id ? audio.duration : 0), song.title, cap || src);
      toast(saved ? "歌词已保存，可点击“自动对齐”" : "已清空自定义歌词", "ok");
    };
    if ($("btn-edit-lyrics") && editor && lyricsInput) {
      $("btn-edit-lyrics").onclick = () => {
        lyricsInput.value = state.detailLyrics.sessionId === id && state.detailLyrics.raw ? state.detailLyrics.raw : effectiveLyrics;
        $("detail-lyrics").hidden = true;
        editor.hidden = false;
        lyricsInput.focus();
      };
      $("btn-cancel-lyrics").onclick = () => {
        editor.hidden = true;
        $("detail-lyrics").hidden = false;
      };
      $("btn-save-lyrics").onclick = async () => {
        try {
          await applySavedLyrics(lyricsInput.value);
          editor.hidden = true;
          $("detail-lyrics").hidden = false;
        } catch (err) {
          toast(`保存失败: ${err.message || err}`, "err");
        }
      };
    }
    if ($("btn-import-lyrics") && $("file-import-lyrics")) {
      const fileInput = $("file-import-lyrics");
      $("btn-import-lyrics").onclick = () => { fileInput.value = ""; fileInput.click(); };
      fileInput.onchange = async () => {
        const f = fileInput.files?.[0];
        if (!f) return;
        try {
          await applySavedLyrics(await f.text());
        } catch (err) {
          toast(`导入失败: ${err.message || err}`, "err");
        }
      };
    }
    renderDetailLyrics(id, effectiveLyrics, song.seconds || (state.playingId === id ? audio.duration : 0), song.title, cap || src);
    updateDownloadLink(id);

    // Playlists chips
    const plWrap = $("detail-playlists");
    plWrap.replaceChildren();
    const songPls = new Set(song.playlists || []);
    for (const pl of state.collections.playlists || []) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `mini-tag${songPls.has(pl.id) ? " active" : ""}`;
      btn.textContent = pl.name || pl.id;
      btn.onclick = async () => {
        const next = new Set(songPls);
        if (next.has(pl.id)) next.delete(pl.id);
        else next.add(pl.id);
        await api(`/api/sessions/${id}/song`, { playlists: [...next] });
        await openDetail(id, false);
        await loadLibrary();
      };
      plWrap.append(btn);
    }
    if (!plWrap.children.length) {
      plWrap.innerHTML = '<span class="muted" style="font-size:11px;">暂无播放列表</span>';
    }

    // Stage Timeline & Trace log
    const evs = detail.events || [];
    const tlWrap = $("detail-timeline");
    tlWrap.replaceChildren();
    const timings = detail.metrics || detail.timings || {};
    const stageEntries = Object.entries(timings).filter(([, v]) => typeof v === "number" && v > 0);
    if (stageEntries.length) {
      const maxT = Math.max(...stageEntries.map(([, v]) => v), 0.1);
      for (const [k, v] of stageEntries) {
        const row = document.createElement("div");
        row.className = "tl-row";
        row.innerHTML = `<span>${k}</span><div class="tl-track"><div class="tl-bar" style="width:${Math.min(100, (v / maxT) * 100)}%"></div></div><span>${v.toFixed(1)}s</span>`;
        tlWrap.append(row);
      }
    }
    $("detail-trace").textContent = evs.length
      ? evs.map((e) => `[${e.event || "log"}] ${e.message || e.stage || JSON.stringify(e)}`).join("\n")
      : `状态: ${detail.status || "—"}`;

    $("copy-plan").onclick = () => navigator.clipboard?.writeText(planText);
    $("copy-caption").onclick = () => navigator.clipboard?.writeText(cap);
    $("copy-lyrics").onclick = () => navigator.clipboard?.writeText($("detail-lyrics").textContent);
    $("detail-share").onclick = () => {
      const text = [song.title || "未命名作品", cap, rawLyrics].filter(Boolean).join("\n\n");
      navigator.clipboard?.writeText(text);
    };
    $("detail-play").onclick = () => {
      if (state.playingId === id && audio.src) {
        if (audio.paused) playAudioSafe();
        else audio.pause();
      } else {
        playSession(id, song.title, cap || src);
      }
    };
    $("detail-cover-btn").onclick = () => setReference({ id, title: song.title, seconds: song.seconds });
    $("btn-detail-stems").onclick = () => {
      $("detail-create-menu")?.classList.remove("open");
      openStemsModal(song);
    };

    if (autoplay && ["complete", "stopped", "paused"].includes(detail.status)) {
      playSession(id, song.title || "未命名作品", opts.caption || src);
    }
  } catch (err) {
    showError(err.message);
  }
}

$("detail-close").onclick = () => {
  $("detail-panel").classList.remove("open");
};

function updateDownloadLink(id) {
  const fmt = $("dl-format").value || "mp3";
  $("btn-download").href = `/api/sessions/${id}/${fmt}`;
}
$("dl-format").onchange = () => {
  if (state.activeId) updateDownloadLink(state.activeId);
};

// --- Scrolling Lyrics (Detail Hero) ---
function loadLyricCal(id) {
  try {
    const raw = localStorage.getItem(`acemusic_lrc_cal_${id}`);
    const parsed = raw ? JSON.parse(raw) : null;
    return {
      offset: Number(parsed?.offset) || 0,
      anchors: Array.isArray(parsed?.anchors) ? parsed.anchors.filter((a) => Number.isInteger(a?.idx) && Number.isFinite(a?.time)) : [],
    };
  } catch {
    return { offset: 0, anchors: [] };
  }
}

function saveLyricCal(id, cal) {
  try {
    if (!cal || (cal.offset === 0 && !cal.anchors?.length)) {
      localStorage.removeItem(`acemusic_lrc_cal_${id}`);
    } else {
      localStorage.setItem(`acemusic_lrc_cal_${id}`, JSON.stringify(cal));
    }
  } catch {}
}

function parseLyricsTimeline(rawLyrics, durationSec, cal = null) {
  const lines = String(rawLyrics || "").split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  if (!lines.length) return [];

  const offset = Number(cal?.offset) || 0;
  const lrcRe = /^\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]\s*(.*)$/;
  const lrcLines = [];
  for (const line of lines) {
    const m = line.match(lrcRe);
    if (m) {
      const ms = m[3] ? Number(m[3].padEnd(3, "0")) / 1000 : 0;
      const text = (m[4] || "").trim();
      if (text) lrcLines.push({ time: Math.max(0, Number(m[1]) * 60 + Number(m[2]) + ms + offset), text, isTag: false, hasLrc: true });
    }
  }
  if (lrcLines.length) return lrcLines.sort((a, b) => a.time - b.time);

  const dur = durationSec > 0 ? durationSec : 180;
  const intro = Math.min(4, dur * 0.04);
  const outro = Math.min(4, dur * 0.04);
  const items = lines.map((line) => {
    const isTag = /^\[[^\]]+\]$/.test(line);
    return { text: line, isTag, w: isTag ? 0.5 : Math.max(3, line.length + 3) };
  });

  // Piecewise interpolation across user-pinned anchors (or [0..dur] if none).
  const anchors = [...(cal?.anchors || [])]
    .filter((a) => a.idx >= 0 && a.idx < items.length)
    .sort((a, b) => a.idx - b.idx);

  const knots = [];
  if (!anchors.length || anchors[0].idx > 0) knots.push({ idx: 0, time: intro });
  for (const a of anchors) {
    if (knots.length && knots[knots.length - 1].idx === a.idx) knots[knots.length - 1] = a;
    else knots.push(a);
  }
  knots.push({ idx: items.length, time: Math.max(intro + 1, dur - outro) });

  const times = new Array(items.length).fill(0);
  for (let k = 0; k < knots.length - 1; k++) {
    const start = knots[k], end = knots[k + 1];
    let segW = 0;
    for (let i = start.idx; i < end.idx; i++) segW += items[i].w;
    segW = segW || 1;
    let acc = 0;
    const span = Math.max(0.5, end.time - start.time);
    for (let i = start.idx; i < end.idx; i++) {
      times[i] = Math.max(0, start.time + (acc / segW) * span + offset);
      acc += items[i].w;
    }
  }

  return items.map((it, i) => ({ time: times[i], text: it.text, isTag: it.isTag, hasLrc: false }));
}

function updateLyricBadge(cal, hasLrc) {
  const badge = $("detail-lyrics-badge");
  const resetBtn = $("btn-lyric-reset");
  const alignBtn = $("btn-lyric-align");
  if (alignBtn) {
    alignBtn.textContent = hasLrc ? "已对齐" : "自动对齐";
    alignBtn.classList.toggle("active", Boolean(hasLrc));
    alignBtn.title = hasLrc ? "已完成 LRC 对齐 · 点击可重新对齐" : "使用 MMS_FA 强制对齐歌词";
  }
  if (!badge) return;
  const off = cal?.offset ? ` ${cal.offset > 0 ? "+" : ""}${cal.offset.toFixed(1)}s` : "";
  const hasCal = Boolean(cal && (cal.offset !== 0 || cal.anchors?.length));
  if (resetBtn) resetBtn.hidden = !hasCal;
  if (hasLrc) {
    badge.textContent = `已对齐 · LRC${off}`;
    badge.title = `已完成 LRC 歌词对齐${off}`;
  } else if (cal?.anchors?.length) {
    badge.textContent = `已校准${off}`;
    badge.title = `已校准 (${cal.anchors.length} 锚点${off}) · 双击可再校`;
  } else {
    badge.textContent = off ? `智能估算${off}` : "智能估算 · 双击校准";
    badge.title = `智能估算${off} · 双击正在唱的句子校准`;
  }
}

function syncCoverLyricMode() {
  const box = $("detail-cover-box");
  const card = $("detail-lyrics-card");
  const showLyricsBtn = $("btn-show-lyrics");
  if (!box || !card) return;
  const hasLyrics = state.detailLyrics.sessionId === state.activeId && state.detailLyrics.lines.length > 0;
  const isPlayingThis = state.playingId === state.activeId && Boolean(audio.src);
  const showLyrics = hasLyrics && (state.lyricCoverOverride !== null ? state.lyricCoverOverride : isPlayingThis);
  box.classList.toggle("lyric-mode", showLyrics);
  card.hidden = !showLyrics;
  if (showLyricsBtn) showLyricsBtn.hidden = !hasLyrics || showLyrics;
  if (showLyrics && isPlayingThis) syncLyricScroll(audio.currentTime || 0, true);
}

(() => {
  const box = $("detail-cover-box");
  const handle = $("detail-lyrics-resize");
  const expandBtn = $("btn-lyric-expand");
  if (!box || !handle) return;
  const KEY = "acemusic_lrc_height";
  const MIN_H = 176;
  const maxHeight = () => Math.max(240, ($("detail-panel")?.clientHeight || window.innerHeight) - 230);

  const syncExpandBtn = (h) => {
    if (!expandBtn) return;
    const expanded = h > MIN_H + 24;
    expandBtn.classList.toggle("active", expanded);
    expandBtn.title = expanded ? "恢复默认高度" : "放大歌词";
  };

  const applyHeight = (h, persist = true) => {
    if (h == null || h <= MIN_H) {
      box.style.removeProperty("--lyric-box-height");
      if (persist) try { localStorage.removeItem(KEY); } catch {}
      syncExpandBtn(MIN_H);
    } else {
      const clamped = Math.round(Math.min(maxHeight(), Math.max(MIN_H, h)));
      box.style.setProperty("--lyric-box-height", `${clamped}px`);
      if (persist) try { localStorage.setItem(KEY, String(clamped)); } catch {}
      syncExpandBtn(clamped);
    }
  };

  const toggleExpand = () => {
    const cur = box.getBoundingClientRect().height;
    applyHeight(cur > MIN_H + 24 ? null : maxHeight());
    if (state.playingId === state.activeId) {
      setTimeout(() => syncLyricScroll(audio.currentTime || 0, true), 260);
    }
  };

  const saved = Number(localStorage.getItem(KEY));
  if (Number.isFinite(saved) && saved >= MIN_H) applyHeight(saved, false);

  if (expandBtn) expandBtn.onclick = toggleExpand;

  let drag = null;
  handle.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    e.preventDefault();
    handle.setPointerCapture(e.pointerId);
    const h = box.getBoundingClientRect().height;
    drag = { id: e.pointerId, startY: e.clientY, startH: h, curH: h, moved: false };
  });
  handle.addEventListener("pointermove", (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    if (!drag.moved && Math.abs(e.clientY - drag.startY) > 4) {
      drag.moved = true;
      box.classList.add("resizing");
    }
    if (!drag.moved) return;
    drag.curH = Math.round(Math.min(maxHeight(), Math.max(MIN_H, drag.startH + (e.clientY - drag.startY))));
    applyHeight(drag.curH, false);
  });
  const endDrag = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const { moved, curH } = drag;
    drag = null;
    box.classList.remove("resizing");
    if (!moved) {
      toggleExpand();
      return;
    }
    applyHeight(curH, true);
    if (state.playingId === state.activeId) syncLyricScroll(audio.currentTime || 0, true);
  };
  handle.addEventListener("pointerup", endDrag);
  handle.addEventListener("pointercancel", endDrag);
})();

function renderDetailLyrics(id, rawLyrics, durationSec, title, sub) {
  const card = $("detail-lyrics-card");
  const box = $("detail-lyrics-scroll");
  const track = $("detail-lyrics-track");
  if (!card || !box || !track) return;

  if (state.detailLyrics.sessionId !== id) state.lyricCoverOverride = null;
  const cal = loadLyricCal(id);
  const parsed = parseLyricsTimeline(rawLyrics, durationSec, cal);
  state.detailLyrics = { sessionId: id, raw: rawLyrics, duration: durationSec || 0, lines: parsed, activeIdx: -1, cal };
  track.replaceChildren();
  if (!parsed.length) {
    syncCoverLyricMode();
    return;
  }
  const hasLrc = Boolean(parsed[0]?.hasLrc);
  updateLyricBadge(cal, hasLrc);

  if ($("btn-show-lyrics")) $("btn-show-lyrics").onclick = () => {
    state.lyricCoverOverride = true;
    syncCoverLyricMode();
  };
  if ($("btn-show-cover")) $("btn-show-cover").onclick = () => {
    state.lyricCoverOverride = false;
    syncCoverLyricMode();
  };

  const rebuildLines = () => {
    const dl = state.detailLyrics;
    dl.lines = parseLyricsTimeline(dl.raw, dl.duration, dl.cal);
    [...track.children].forEach((el, i) => {
      if (dl.lines[i]) el.title = `单击跳转 ${fmtTime(dl.lines[i].time)} · 双击校准到当前播放`;
    });
    updateLyricBadge(dl.cal, Boolean(dl.lines[0]?.hasLrc));
    if (state.playingId === id) syncLyricScroll(audio.currentTime || 0, true);
  };

  if ($("btn-lyric-minus")) $("btn-lyric-minus").onclick = () => {
    state.detailLyrics.cal.offset = Number((state.detailLyrics.cal.offset - 0.5).toFixed(2));
    saveLyricCal(id, state.detailLyrics.cal);
    rebuildLines();
  };
  if ($("btn-lyric-plus")) $("btn-lyric-plus").onclick = () => {
    state.detailLyrics.cal.offset = Number((state.detailLyrics.cal.offset + 0.5).toFixed(2));
    saveLyricCal(id, state.detailLyrics.cal);
    rebuildLines();
  };
  if ($("btn-lyric-reset")) $("btn-lyric-reset").onclick = () => {
    state.detailLyrics.cal = { offset: 0, anchors: [] };
    saveLyricCal(id, state.detailLyrics.cal);
    rebuildLines();
  };
  const alignBtn = $("btn-lyric-align");
  if (alignBtn) alignBtn.onclick = async () => {
    if (alignBtn.disabled) return;
    const prevText = alignBtn.textContent;
    let ok = false;
    alignBtn.disabled = true;
    alignBtn.textContent = "对齐中...";
    try {
      const res = await api("/api/studio/align-lyrics", { id, lyrics: rawLyrics });
      if (res?.lrc) {
        ok = true;
        saveLyricCal(id, { offset: 0, anchors: [] });
        renderDetailLyrics(id, res.lrc, durationSec, title, sub);
        toast("歌词自动对齐完成", "ok");
      }
    } catch (err) {
      toast(`对齐失败: ${err.message || err}`, "err");
    } finally {
      alignBtn.disabled = false;
      if (!ok) alignBtn.textContent = prevText;
    }
  };

  let clickTimer = null;
  parsed.forEach((item, idx) => {
    const row = document.createElement("div");
    row.className = `detail-lyrics-line${item.isTag ? " tag" : ""}`;
    row.textContent = item.text;
    row.title = `单击跳转 ${fmtTime(item.time)} · 双击校准到当前播放`;
    row.onclick = () => {
      clearTimeout(clickTimer);
      clickTimer = setTimeout(() => {
        const targetTime = state.detailLyrics.lines[idx]?.time ?? item.time;
        if (state.playingId !== id || !audio.src) {
          state.pendingSeek = targetTime;
          playSession(id, title, sub);
        } else {
          audio.currentTime = targetTime;
          if (audio.paused) playAudioSafe();
        }
      }, 200);
    };
    row.ondblclick = (e) => {
      e.preventDefault();
      clearTimeout(clickTimer);
      if (state.playingId !== id || !audio.src) return;
      const now = Math.max(0, (audio.currentTime || 0) - (state.detailLyrics.cal.offset || 0));
      const nextAnchors = state.detailLyrics.cal.anchors.filter((a) => a.idx !== idx);
      nextAnchors.push({ idx, time: now });
      state.detailLyrics.cal.anchors = nextAnchors;
      saveLyricCal(id, state.detailLyrics.cal);
      rebuildLines();
    };
    track.append(row);
  });
  box.scrollTop = 0;
  syncCoverLyricMode();
}

function syncLyricScroll(curTime, instant = false) {
  const dl = state.detailLyrics;
  const card = $("detail-lyrics-card");
  const box = $("detail-lyrics-scroll");
  const track = $("detail-lyrics-track");
  if (!card || !box || !track || card.hidden || !dl.lines.length) return;
  if (state.playingId !== dl.sessionId) return;

  if (audio.duration > 0 && !dl.lines[0].hasLrc && Math.abs((dl.duration || 0) - audio.duration) > 1.5) {
    dl.duration = audio.duration;
    dl.lines = parseLyricsTimeline(dl.raw, audio.duration, dl.cal);
    [...track.children].forEach((el, i) => {
      if (dl.lines[i]) el.title = `单击跳转 ${fmtTime(dl.lines[i].time)} · 双击校准到当前播放`;
    });
  }

  let idx = 0;
  for (let i = 0; i < dl.lines.length; i++) {
    if (curTime + 0.15 >= dl.lines[i].time) idx = i;
    else break;
  }
  if (idx === dl.activeIdx && !instant) return;
  if (dl.activeIdx >= 0 && track.children[dl.activeIdx]) {
    track.children[dl.activeIdx].classList.remove("active");
  }
  dl.activeIdx = idx;
  const activeEl = track.children[idx];
  if (!activeEl) return;
  activeEl.classList.add("active");
  const boxRect = box.getBoundingClientRect();
  const elRect = activeEl.getBoundingClientRect();
  const targetTop = Math.max(0, box.scrollTop + (elRect.top - boxRect.top) - box.clientHeight / 2 + elRect.height / 2);
  box.scrollTo({ top: targetTop, behavior: instant ? "auto" : "smooth" });
}

// --- Bottom Audio Player ---
function updatePlayerGlow(img) {
  const bar = $("player-bar");
  if (!bar || !img || !img.naturalWidth) return;
  try {
    const cv = document.createElement("canvas");
    cv.width = 16;
    cv.height = 16;
    const ctx = cv.getContext("2d");
    ctx.drawImage(img, 0, 0, 16, 16);
    const data = ctx.getImageData(0, 0, 16, 16).data;
    let bestR = 120, bestG = 120, bestB = 140, bestScore = -1;
    let sumR = 0, sumG = 0, sumB = 0, count = 0;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i], g = data[i + 1], b = data[i + 2];
      const max = Math.max(r, g, b), min = Math.min(r, g, b);
      const lum = (max + min) / 2;
      if (lum < 24 || lum > 235) continue;
      const sat = max - min;
      sumR += r; sumG += g; sumB += b; count++;
      const score = sat * (1 - Math.abs(lum - 128) / 140);
      if (score > bestScore) { bestScore = score; bestR = r; bestG = g; bestB = b; }
    }
    const r = bestScore > 25 ? bestR : (count ? Math.round(sumR / count) : 110);
    const g = bestScore > 25 ? bestG : (count ? Math.round(sumG / count) : 110);
    const b = bestScore > 25 ? bestB : (count ? Math.round(sumB / count) : 130);
    bar.style.setProperty("--player-glow", `rgba(${r}, ${g}, ${b}, 0.30)`);
  } catch {}
}
$("player-cover").onload = () => updatePlayerGlow($("player-cover"));

function setPlayButtonsState(iconSvg) {
  $("btn-play").innerHTML = iconSvg;
  if ($("detail-play")) {
    $("detail-play").innerHTML = state.playingId === state.activeId ? iconSvg : SVG_PLAY;
  }
}

function ensurePlayingLyricsVisible() {
  if (!state.playingId) return;
  state.lyricCoverOverride = null;
  if (state.activeId !== state.playingId || state.detailLyrics.sessionId !== state.playingId || !$("detail-panel").classList.contains("open")) {
    openDetail(state.playingId, false);
    return;
  }
  syncCoverLyricMode();
}

function playAudioSafe() {
  ensurePlayingLyricsVisible();
  audio.play().catch((err) => {
    if (err?.name !== "AbortError") {
      showError(`播放失败：${err?.message || "音频无法加载"}`);
      setPlayButtonsState(SVG_PLAY);
    }
  });
}

function playSession(id, title, sub, fmt = "mp3") {
  state.playingId = id;
  state.playingTitle = title || "未命名作品";
  state.playingSub = sub || "本地音频";
  state.playFormat = fmt;
  $("player-title").textContent = state.playingTitle;
  $("player-sub").textContent = state.playingSub;
  $("player-cover").src = `/api/sessions/${id}/cover?v=final`;
  $("player-cover").style.visibility = "visible";
  $("seek-bar").value = "0";
  $("seek-bar").style.setProperty("--seek-pct", "0%");
  setPlayButtonsState(SVG_LOADING);
  audio.src = `/api/sessions/${id}/${fmt}`;
  playAudioSafe();
  renderLibrary();
}

$("btn-play").onclick = () => {
  if (!audio.src) {
    const targetId = state.activeId || filteredSessions()[0]?.id || state.sessions[0]?.id;
    if (!targetId) return;
    const item = state.sessions.find((s) => s.id === targetId);
    playSession(targetId, item?.title, item?.caption);
    return;
  }
  if (audio.paused) playAudioSafe();
  else audio.pause();
};

function stepTrack(delta) {
  const items = filteredSessions();
  if (!items.length) return;
  const idx = items.findIndex((s) => s.id === (state.playingId || state.activeId));
  const next = items[(idx + delta + items.length) % items.length];
  if (next) openDetail(next.id, true);
}
$("btn-prev").onclick = () => stepTrack(-1);
$("btn-next").onclick = () => stepTrack(1);

audio.onwaiting = () => setPlayButtonsState(SVG_LOADING);
audio.onplaying = () => { setPlayButtonsState(SVG_PAUSE); renderLibrary(); };
audio.onplay = () => { setPlayButtonsState(SVG_PAUSE); renderLibrary(); };
audio.onpause = () => { setPlayButtonsState(SVG_PLAY); renderLibrary(); };
audio.onerror = () => {
  if (state.playingId && state.playFormat === "mp3") {
    // Fallback once to wav if mp3 export is unavailable.
    playSession(state.playingId, state.playingTitle, state.playingSub, "wav");
    return;
  }
  setPlayButtonsState(SVG_PLAY);
  showError("音频加载失败，请确认本地 ACE Music 服务正常运行");
};
audio.onloadedmetadata = () => {
  if (state.pendingSeek != null) {
    audio.currentTime = Math.min(state.pendingSeek, audio.duration || state.pendingSeek);
    state.pendingSeek = null;
  }
  syncLyricScroll(audio.currentTime || 0, true);
};
audio.ontimeupdate = () => {
  const cur = audio.currentTime || 0;
  const dur = audio.duration || 0;
  $("time-cur").textContent = fmtTime(cur);
  $("time-dur").textContent = fmtTime(dur);
  if (dur > 0) {
    const pct = (cur / dur) * 100;
    $("seek-bar").value = String(pct);
    $("seek-bar").style.setProperty("--seek-pct", `${pct.toFixed(2)}%`);
  }
  syncLyricScroll(cur);
};
audio.onseeked = () => syncLyricScroll(audio.currentTime || 0, true);
$("seek-bar").oninput = (e) => {
  if (audio.duration > 0) {
    const pct = Number(e.target.value);
    const sec = (pct / 100) * audio.duration;
    audio.currentTime = sec;
    $("seek-bar").style.setProperty("--seek-pct", `${pct.toFixed(2)}%`);
    if ($("retake-cut")) $("retake-cut").value = (Math.floor(sec * 25 / 2) * 2 / 25).toFixed(2);
    syncLyricScroll(sec, true);
  }
};
$("bar-share").onclick = () => {
  const id = state.playingId || state.activeId;
  if (!id) return;
  const item = state.sessions.find((s) => s.id === id);
  const text = [item?.title || state.playingTitle, item?.caption || ""].filter(Boolean).join("\n");
  navigator.clipboard?.writeText(text);
};
$("bar-more").onclick = (e) => {
  e.stopPropagation();
  const id = state.playingId || state.activeId;
  if (!id) return;
  const item = state.sessions.find((s) => s.id === id);
  if (item) openSongContextMenu(item, $("bar-more"));
};
$("bar-detail").onclick = () => {
  const id = state.playingId || state.activeId;
  if (!id) return;
  const panel = $("detail-panel");
  if (panel.classList.contains("open") && state.activeId === id) {
    panel.classList.remove("open");
  } else {
    openDetail(id, false);
  }
};
$("vol-bar").oninput = (e) => {
  audio.volume = Number(e.target.value);
  audio.muted = audio.volume === 0;
  $("btn-mute").innerHTML = audio.muted ? SVG_MUTE : SVG_VOL;
};
$("btn-mute").onclick = () => {
  audio.muted = !audio.muted;
  $("btn-mute").innerHTML = audio.muted ? SVG_MUTE : SVG_VOL;
};
audio.volume = Number($("vol-bar").value);

// --- Generation & Polling ---
function setProgress(label, current = null, total = null, countText = null) {
  if (label != null) $("progress-label").textContent = label;
  if (total > 0) {
    $("progress-bar").max = total;
    $("progress-bar").value = current ?? 0;
    $("progress-count").textContent = countText ?? `${Math.min(100, Math.floor((100 * (current ?? 0)) / total))}%`;
  } else {
    $("progress-bar").removeAttribute("value");
    $("progress-count").textContent = countText ?? (current ? String(current) : "");
  }
}

function syncGenerateButton() {
  const btn = $("btn-generate");
  const isCover = state.mode === "cover";
  const refStatus = isCover ? state.reference?.status : null;
  const isUploading = refStatus === "uploading";
  const isScoring = refStatus === "scoring";
  const busyPrep = !state.isRunning && (isUploading || isScoring);

  btn.disabled = state.isRunning || isUploading || isScoring;
  btn.classList.toggle("is-scoring", busyPrep);

  if (isUploading) {
    btn.innerHTML = '<span class="btn-spinner" aria-hidden="true"></span><span>上传中...</span>';
  } else if (isScoring) {
    btn.innerHTML = '<span class="btn-spinner" aria-hidden="true"></span><span>扒谱中...</span>';
  } else {
    btn.textContent = isCover ? "开始翻唱" : "生成";
  }
}

function syncIdleProgress() {
  syncGenerateButton();
  if (state.isRunning) return;
  const activePrep = state.mode === "cover"
    && (state.reference?.status === "uploading" || state.reference?.status === "scoring");
  if (!activePrep) $("progress-wrap").hidden = true;
}

function setRunningUI(running, statusText = "") {
  state.isRunning = running;
  state.pendingAction = null;
  if (!running && statusText !== "paused") state.runningId = null;
  syncGenerateButton();
  $("progress-wrap").hidden = !running;
  $("btn-pause").hidden = !running;
  $("btn-stop").hidden = !running;
  $("btn-resume").hidden = running || statusText !== "paused";
  $("btn-pause").disabled = false;
  $("btn-pause").classList.remove("is-pending");
  $("btn-pause").textContent = "暂停";
  $("btn-stop").disabled = false;
  $("btn-stop").classList.remove("is-pending");
  $("btn-stop").textContent = "停止";
  $("btn-resume").disabled = false;
  $("btn-resume").classList.remove("is-pending");
  $("btn-resume").textContent = "继续";
  if (running) {
    setProgress("准备中...", null, null, "");
  } else {
    syncIdleProgress();
  }
}

async function pollEvents(id, token) {
  let cursor = 0;
  while (token === state.pollToken) {
    try {
      const data = await api(`/api/sessions/${id}/events?since=${cursor}&progress=1`);
      if (token !== state.pollToken) return;
      for (const ev of data.events || []) {
        cursor = Math.max(cursor, (ev.seq ?? cursor) + 1);
        if (ev.event === "error") showError(ev.error || ev.message || "生成出错");
      }
      if (data.progress) {
        const { stage, current, total } = data.progress;
        const label = state.pendingAction === "stop"
          ? "正在停止..."
          : state.pendingAction === "pause"
            ? "正在暂停..."
            : (stage === "dit" ? "音频渲染 (DiT)..." : "旋律与结构规划...");
        setProgress(label, current, total);
      }
      if (["complete", "stopped", "failed", "paused"].includes(data.status)) {
        setRunningUI(false, data.status);
        await loadLibrary();
        if (data.status === "complete" || data.status === "stopped") openDetail(id, true);
        return;
      }
    } catch (err) {
      showError(err.message);
      setRunningUI(false);
      return;
    }
    await new Promise((r) => setTimeout(r, 900));
  }
}

// --- Batch Stepper, Plan Clear & Sampling Reset ---
$("batch-dec").onclick = () => { $("batch").value = String(Math.max(1, (Number($("batch").value) || 1) - 1)); };
$("batch-inc").onclick = () => { $("batch").value = String(Math.min(8, (Number($("batch").value) || 1) + 1)); };
$("btn-plan-clear").onclick = () => {
  $("plan_caption").value = "";
  $("plan_caption_prompt").checked = false;
  $("language").value = "";
  $("timesignature").value = "";
  $("duration").value = "";
  $("max_duration").value = "";
  $("bpm").value = "";
  $("keyscale").value = "";
};
$("btn-sampling-reset").onclick = () => {
  $("seed").value = "-1";
  $("concurrency").value = "1";
  $("sampler").value = "midpoint";
  $("steps").value = "16";
  $("cfg_scale").value = "1";
  $("redo").value = "16";
  $("score_batch").value = "4";
  document.querySelectorAll("[data-samp]").forEach((el) => { el.value = ""; });
};

$("btn-generate").onclick = async () => {
  showError("");
  const outMode = document.querySelector('input[name="output_mode"]:checked')?.value || "both";
  const payload = {
    caption: $("caption").value,
    lyrics: $("lyrics").value,
    streaming: $("streaming").checked,
    abc: outMode !== "audio",
    music: outMode !== "score",
    workspace: state.workspace || "default",
    batch: Math.max(1, Math.min(8, Number($("batch").value) || 1)),
    concurrency: Math.max(1, Math.min(4, Number($("concurrency").value) || 1)),
    sampler: $("sampler").value || "midpoint",
    steps: Number($("steps").value) || 16,
    cfg_scale: Number($("cfg_scale").value) || 1,
    redo: Number($("redo").value) || 16,
    score_batch: Number($("score_batch").value) || 4,
  };
  if ($("language").value) payload.language = $("language").value;
  if ($("duration").value) payload.duration = Number($("duration").value);
  if ($("max_duration").value) payload.max_duration = Number($("max_duration").value);
  if ($("bpm").value) payload.bpm = Number($("bpm").value);
  if ($("keyscale").value.trim()) payload.keyscale = $("keyscale").value.trim();
  if ($("timesignature").value.trim()) payload.timesignature = $("timesignature").value.trim();
  const seedVal = Number($("seed").value);
  if ($("seed").value !== "" && Number.isFinite(seedVal) && seedVal >= 0) payload.seed = seedVal;
  if ($("plan_caption").value.trim()) payload.plan_caption = $("plan_caption").value.trim();
  if ($("plan_caption_prompt").checked) payload.plan_caption_prompt = true;

  const samp = {};
  document.querySelectorAll("[data-samp]").forEach((el) => {
    if (el.value === "") return;
    const [stage, key] = el.dataset.samp.split(".");
    samp[stage] ??= {};
    samp[stage][key] = Number(el.value);
  });
  if (Object.keys(samp).length) payload.sampling = samp;

  const genToken = ++state.pendingGenToken;
  setRunningUI(true);

  if (state.mode === "cover") {
    const ref = state.reference;
    if (!ref) {
      setRunningUI(false);
      showError("请先上传参考音频或从作品库拖入/点击“翻唱”");
      return;
    }
    try {
      if (!ref.abc) {
        if (ref.status === "uploading" && ref.readyPromise) {
          setProgress("正在上传参考音频...", null, null, "");
          await ref.readyPromise;
        } else if (ref.status === "scoring" && ref.scorePromise) {
          setProgress("SheetSage2 正在扒谱...", null, null, "");
          await ref.scorePromise;
        } else if (ref.id) {
          await scoreReference(ref);
        }
      }
    } catch (err) {
      if (genToken === state.pendingGenToken) {
        setRunningUI(false);
        showError(err.message);
      }
      return;
    }
    if (genToken !== state.pendingGenToken || !state.isRunning || state.reference !== ref || !ref.abc) {
      if (genToken === state.pendingGenToken && state.isRunning) {
        setRunningUI(false);
        if (!ref.abc) showError("扒谱未完成，请重新选择参考音频");
      }
      return;
    }
    payload.score = ref.abc;
    const shift = $("ref-shift").value;
    const amt = Number(shift.slice(1)) || 0;
    if (shift[0] === "o" && amt) payload.score_octaves = amt;
    if (shift[0] === "s" && amt) payload.score_semitones = amt;
    if (!payload.duration && ref.seconds) {
      payload.duration = Math.round(ref.seconds * 100) / 100;
    }
  }

  try {
    setProgress("正在提交任务...", null, null, "");
    const version = await api("/api/sessions", payload);
    if (genToken !== state.pendingGenToken) return;
    state.runningId = version.id;
    state.pollToken++;
    loadLibrary();
    pollEvents(version.id, state.pollToken);
  } catch (err) {
    setRunningUI(false);
    showError(err.message);
  }
};

for (const [btnId, action] of [["btn-pause", "pause"], ["btn-resume", "resume"], ["btn-stop", "stop"]]) {
  $(btnId).onclick = async () => {
    if (!state.runningId) {
      if (action === "stop" && state.isRunning) {
        state.pendingGenToken++;
        setRunningUI(false);
      } else if (action === "pause" && state.isRunning) {
        $("progress-label").textContent = "准备阶段暂不支持暂停，可点击停止";
      }
      return;
    }
    state.pendingAction = action;
    if (action === "pause" || action === "stop") {
      $("btn-pause").disabled = true;
      $("btn-stop").disabled = true;
      $(btnId).classList.add("is-pending");
      $(btnId).textContent = action === "pause" ? "暂停中..." : "停止中...";
      $("progress-label").textContent = action === "pause" ? "正在暂停..." : "正在停止...";
    } else if (action === "resume") {
      $("btn-resume").disabled = true;
      $("btn-resume").classList.add("is-pending");
      $("btn-resume").textContent = "继续中...";
    }
    try {
      await api(`/api/sessions/${state.runningId}/${action}`, {});
      if (action === "resume") {
        setRunningUI(true);
        state.pollToken++;
        pollEvents(state.runningId, state.pollToken);
      }
    } catch (err) {
      state.pendingAction = null;
      $("btn-pause").disabled = false;
      $("btn-pause").classList.remove("is-pending");
      $("btn-pause").textContent = "暂停";
      $("btn-stop").disabled = false;
      $("btn-stop").classList.remove("is-pending");
      $("btn-stop").textContent = "停止";
      $("btn-resume").disabled = false;
      $("btn-resume").classList.remove("is-pending");
      $("btn-resume").textContent = "继续";
      showError(err.message);
    }
  };
}

// --- Modals & In-App Dialog Helper ---
function openModal(id) { $(id)?.classList.add("open"); }
function closeAllModals() {
  document.querySelectorAll(".modal-backdrop.open").forEach((m) => m.classList.remove("open"));
  if (typeof stemsAudio !== "undefined" && stemsAudio) stemsAudio.pause();
}
document.querySelectorAll(".modal-close").forEach((b) => { b.onclick = closeAllModals; });
document.querySelectorAll(".modal-backdrop").forEach((m) => {
  m.onclick = (e) => { if (e.target === m && m.id !== "modal-dialog") closeAllModals(); };
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeAllModals(); });

function showDialog({ title = "确认", message = "", inputDefault = null }) {
  return new Promise((resolve) => {
    $("dlg-title").textContent = title;
    $("dlg-msg").textContent = message;
    const inp = $("dlg-input");
    const hasInput = inputDefault !== null;
    inp.hidden = !hasInput;
    inp.value = hasInput ? String(inputDefault) : "";
    openModal("modal-dialog");
    if (hasInput) setTimeout(() => { inp.focus(); inp.select(); }, 30);

    const finish = (val) => {
      $("modal-dialog").classList.remove("open");
      $("dlg-ok").onclick = $("dlg-cancel").onclick = $("dlg-x").onclick = null;
      resolve(val);
    };
    $("dlg-ok").onclick = () => finish(hasInput ? inp.value.trim() : true);
    $("dlg-cancel").onclick = $("dlg-x").onclick = () => finish(hasInput ? null : false);
    inp.onkeydown = (e) => { if (e.key === "Enter") $("dlg-ok").click(); };
  });
}

// --- Workspace, Playlist, Sort & View Mode ---
$("workspace-select").onchange = (e) => {
  state.workspace = e.target.value;
  loadLibrary().catch((err) => showError(err.message));
};
$("playlist-filter").onchange = (e) => {
  state.playlist = e.target.value;
  loadLibrary().catch((err) => showError(err.message));
};
$("lib-sort").onchange = (e) => {
  state.sort = e.target.value;
  renderLibrary();
};
$("btn-lib-menu").onclick = (e) => {
  e.stopPropagation();
  $("lib-mgr-pop").classList.toggle("open");
};
$("detail-create-menu-btn").onclick = (e) => {
  e.stopPropagation();
  $("detail-create-menu").classList.toggle("open");
};
$("detail-create-menu").addEventListener("click", (e) => {
  if (e.target.closest(".ctx-item") || e.target.closest("#btn-download")) {
    $("detail-create-menu").classList.remove("open");
  }
});

document.addEventListener("click", (e) => {
  if ($("lib-mgr-pop").classList.contains("open") && !e.target.closest(".lib-menu-anchor")) {
    $("lib-mgr-pop").classList.remove("open");
  }
  if ($("detail-create-menu")?.classList.contains("open") && !e.target.closest(".detail-create-anchor")) {
    $("detail-create-menu").classList.remove("open");
  }
  if ($("song-ctx-menu")?.classList.contains("open") && !e.target.closest("#song-ctx-menu")) {
    closeSongContextMenu();
  }
  if ($("song-dl-menu")?.classList.contains("open") && !e.target.closest("#song-dl-menu")) {
    closeDownloadFormatMenu();
  }
});

async function runLibraryAction(action) {
  $("lib-mgr-pop").classList.remove("open");
  try {
    if (action === "create_workspace") {
      const name = await showDialog({ title: "新建工作区", message: "输入新工作区名称：", inputDefault: "" });
      if (!name) return;
      await api("/api/library", { action, name });
    } else if (action === "rename_workspace") {
      if (state.workspace === "default") return showError("默认工作区不能重命名");
      const cur = state.collections.workspaces.find((w) => w.id === state.workspace);
      const name = await showDialog({ title: "重命名工作区", message: "输入新名称：", inputDefault: cur?.name || "" });
      if (!name) return;
      await api("/api/library", { action, id: state.workspace, name });
    } else if (action === "delete_workspace") {
      if (state.workspace === "default") return showError("默认工作区不能删除");
      const ok = await showDialog({ title: "删除工作区", message: "确定删除当前工作区吗？" });
      if (!ok) return;
      await api("/api/library", { action, id: state.workspace });
      state.workspace = "default";
    } else if (action === "create_playlist") {
      const name = await showDialog({ title: "新建播放列表", message: "输入新播放列表名称：", inputDefault: "" });
      if (!name) return;
      await api("/api/library", { action, name });
    } else if (action === "rename_playlist") {
      if (!state.playlist) return showError("请先在筛选器中选择一个播放列表");
      const cur = state.collections.playlists.find((p) => p.id === state.playlist);
      const name = await showDialog({ title: "重命名播放列表", message: "输入新名称：", inputDefault: cur?.name || "" });
      if (!name) return;
      await api("/api/library", { action, id: state.playlist, name });
    } else if (action === "delete_playlist") {
      if (!state.playlist) return showError("请先在筛选器中选择一个播放列表");
      const ok = await showDialog({ title: "删除播放列表", message: "确定删除当前播放列表吗？" });
      if (!ok) return;
      await api("/api/library", { action, id: state.playlist });
      state.playlist = "";
    }
    await loadLibrary();
  } catch (err) { showError(err.message); }
}
document.querySelectorAll("[data-libact]").forEach((b) => { b.onclick = () => runLibraryAction(b.dataset.libact); });
$("btn-new-playlist").onclick = () => runLibraryAction("create_playlist");

$("btn-song-export").onclick = () => {
  const opts = state.activeDetail?.options;
  if (!opts) return;
  const blob = new Blob([JSON.stringify({ format: "acemusic-generation-inputs", ...opts }, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `${($("detail-title").value || "song").replace(/[\\/:*?"<>|]/g, "_")}-inputs.json`;
  a.click();
};
$("btn-song-prompt-save").onclick = async () => {
  const opts = state.activeDetail?.options;
  if (!opts) return;
  const name = await showDialog({ title: "存为提示词", message: "输入提示词名称：", inputDefault: $("detail-title").value || "作品提示词" });
  if (!name) return;
  try {
    await api("/api/prompts", { name, caption: opts.caption || "", lyrics: opts.lyrics || "" });
    state.promptMine = [];
  } catch (err) { showError(err.message); }
};

// --- Detail Drawer Actions: Rename, Rate, Cover, Reuse, Delete, Retake, Trace ---
$("detail-title").onchange = async () => {
  if (!state.activeId) return;
  try {
    await api(`/api/sessions/${state.activeId}/song`, { title: $("detail-title").value.trim() });
    await loadLibrary();
  } catch (err) { showError(err.message); }
};
$("detail-title").onkeydown = (e) => { if (e.key === "Enter") $("detail-title").blur(); };

for (const [btnId, val] of [["detail-like", 1], ["detail-dislike", -1], ["bar-like", 1], ["bar-dislike", -1]]) {
  $(btnId).onclick = async () => {
    const id = btnId.startsWith("bar-") ? (state.playingId || state.activeId) : state.activeId;
    if (!id) return;
    const item = state.sessions.find((s) => s.id === id);
    const cur = (state.activeId === id ? state.activeDetail?.song?.rating : item?.rating) || 0;
    try {
      await api(`/api/sessions/${id}/song`, { rating: cur === val ? 0 : val });
      if (state.activeId === id) await openDetail(id, false);
      await loadLibrary();
    } catch (err) { showError(err.message); }
  };
}

$("detail-workspace").onchange = async (e) => {
  if (!state.activeId) return;
  try {
    await api(`/api/sessions/${state.activeId}/song`, { workspace: e.target.value });
    await loadLibrary();
  } catch (err) { showError(err.message); }
};

$("btn-change-cover").onclick = () => $("cover-upload-input").click();
$("cover-upload-input").onchange = async (e) => {
  const file = e.target.files?.[0];
  e.target.value = "";
  if (!file || !state.activeId) return;
  try {
    const res = await fetch(`/api/sessions/${state.activeId}/cover`, {
      method: "POST",
      headers: { "Content-Type": file.type || "image/png" },
      body: file,
    });
    if (!res.ok) throw new Error(`上传封面失败 (${res.status})`);
    await openDetail(state.activeId, false);
    await loadLibrary();
  } catch (err) { showError(err.message); }
};

$("btn-reuse-inputs").onclick = () => {
  const opts = state.activeDetail?.options;
  const song = state.activeDetail?.song;
  if (!opts) return;
  $("caption").value = opts.caption || "";
  $("lyrics").value = opts.lyrics || "";
  $("language").value = opts.language || "";
  $("duration").value = opts.duration || "";
  $("bpm").value = opts.bpm || "";
  $("keyscale").value = opts.keyscale || "";
  $("seed").value = opts.seed ?? "";
  $("plan_caption").value = opts.plan_caption || "";
  if (opts.score) {
    setMode("cover");
    state.reference = {
      id: state.activeId,
      title: song?.title || "参考乐谱",
      abc: opts.score,
      seconds: song?.seconds || opts.duration,
    };
    $("ref-title").textContent = state.reference.title;
    $("ref-status").textContent = "已复用原翻唱参考乐谱";
    $("ref-active").hidden = false;
    $("ref-shift-row").hidden = false;
  } else {
    setMode("create");
  }
  syncStyleChips();
  showError("");
};

$("btn-detail-delete").onclick = async () => {
  if (!state.activeId) return;
  const ok = await showDialog({ title: "删除作品", message: "确定删除这首作品吗？删除后无法恢复。" });
  if (!ok) return;
  try {
    await api("/api/library", { action: "delete_song", id: state.activeId });
    if (state.playingId === state.activeId) { audio.pause(); state.playingId = null; }
    state.activeId = null;
    state.activeDetail = null;
    $("detail-panel").classList.remove("open");
    await loadLibrary();
  } catch (err) { showError(err.message); }
};

$("btn-retake").onclick = async () => {
  if (!state.activeId) return;
  try {
    setRunningUI(true);
    $("progress-label").textContent = "正在从指定位置重绘...";
    const payload = { seconds: Number($("retake-cut").value) || 0 };
    if ($("retake-seed").value) payload.seed = Number($("retake-seed").value);
    const version = await api(`/api/sessions/${state.activeId}/retake`, payload);
    state.runningId = version.id;
    state.pollToken++;
    loadLibrary();
    pollEvents(version.id, state.pollToken);
  } catch (err) {
    setRunningUI(false);
    showError(err.message);
  }
};

$("btn-copy-trace").onclick = () => navigator.clipboard?.writeText($("detail-trace").textContent);

// --- Prompts Library, Random, Save, Import/Export & Plan Preview ---
function fillPromptFilterSelect(selId, values, allLabel) {
  const sel = $(selId);
  const prev = sel.value;
  sel.replaceChildren();
  const def = document.createElement("option");
  def.value = "";
  def.textContent = allLabel;
  sel.append(def);
  for (const v of [...new Set(values.filter(Boolean))].sort()) {
    const opt = document.createElement("option");
    opt.value = v;
    opt.textContent = v;
    sel.append(opt);
  }
  sel.value = [...sel.options].some((o) => o.value === prev) ? prev : "";
}

async function ensurePromptsLoaded() {
  if (!state.promptExamples.length) {
    try { state.promptExamples = await api("/examples.json"); } catch { state.promptExamples = []; }
  }
  try {
    const res = await api("/api/prompts");
    state.promptMine = res.prompts || [];
  } catch { state.promptMine = []; }
  const all = [...state.promptExamples, ...state.promptMine];
  fillPromptFilterSelect("prompt-collection", state.promptExamples.map((r) => r.collection), "全部合集");
  fillPromptFilterSelect("prompt-language", all.map((r) => r.language), "全部语言");
  fillPromptFilterSelect("prompt-family", all.map((r) => r.family || r.style), "全部曲风");
}

function getFilteredPrompts() {
  const q = ($("prompt-search").value || "").trim().toLowerCase();
  const col = $("prompt-collection").value;
  const lang = $("prompt-language").value;
  const fam = $("prompt-family").value;
  const rows = state.promptSource === "mine" ? state.promptMine : state.promptExamples;
  return rows.filter((r) => {
    if (state.promptSource === "examples" && col && r.collection !== col) return false;
    if (lang && r.language !== lang) return false;
    if (fam && r.family !== fam && r.style !== fam) return false;
    if (q && ![r.name, r.caption, r.lyrics, r.style, r.family, r.collection].some((v) => String(v || "").toLowerCase().includes(q))) return false;
    return true;
  });
}

function renderPromptList() {
  const list = $("prompt-list");
  list.replaceChildren();
  const filtered = getFilteredPrompts();
  if (!filtered.length) {
    list.innerHTML = '<div class="muted" style="text-align:center;padding:24px;">暂无匹配的提示词</div>';
    return;
  }
  for (const r of filtered.slice(0, 80)) {
    const row = document.createElement("div");
    row.className = "prompt-row";
    const info = document.createElement("div");
    info.style.minWidth = "0";
    info.innerHTML = `<div class="prompt-title"></div><div class="prompt-sub"></div>`;
    info.querySelector(".prompt-title").textContent = [r.name || r.family || "未命名提示词", r.language].filter(Boolean).join(" · ");
    info.querySelector(".prompt-sub").textContent = r.caption || "";

    const act = document.createElement("div");
    act.className = "prompt-actions";
    if (state.promptSource === "mine" && r.id) {
      const del = document.createElement("button");
      del.type = "button";
      del.className = "pill-btn sm danger-soft";
      del.textContent = "删除";
      del.onclick = async () => {
        const ok = await showDialog({ title: "删除提示词", message: `确定删除「${r.name || "该提示词"}」吗？` });
        if (!ok) return;
        await api("/api/prompts", { action: "delete", id: r.id });
        await ensurePromptsLoaded();
        renderPromptList();
      };
      act.append(del);
    }
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "pill-btn sm primary";
    btn.textContent = "填入";
    btn.onclick = () => {
      $("caption").value = r.caption || "";
      $("lyrics").value = r.lyrics || "";
      syncStyleChips();
      closeAllModals();
    };
    act.append(btn);
    row.append(info, act);
    list.append(row);
  }
}

$("btn-prompts-open").onclick = async () => {
  openModal("modal-prompts");
  await ensurePromptsLoaded();
  renderPromptList();
};
document.querySelectorAll("[data-psrc]").forEach((b) => {
  b.onclick = () => {
    state.promptSource = b.dataset.psrc;
    document.querySelectorAll("[data-psrc]").forEach((o) => o.classList.toggle("active", o === b));
    renderPromptList();
  };
});
for (const fid of ["prompt-search", "prompt-collection", "prompt-language", "prompt-family"]) {
  $(fid).oninput = renderPromptList;
  $(fid).onchange = renderPromptList;
}

$("btn-random-prompt").onclick = async () => {
  await ensurePromptsLoaded();
  const pool = getFilteredPrompts();
  const fallback = state.promptExamples.length ? state.promptExamples : state.promptMine;
  const list = pool.length ? pool : fallback;
  if (!list.length) return;
  const pick = list[Math.floor(Math.random() * list.length)];
  $("caption").value = pick.caption || "";
  $("lyrics").value = pick.lyrics || "";
  syncStyleChips();
};

$("btn-prompt-save").onclick = async () => {
  const cap = $("caption").value.trim();
  if (!cap && !$("lyrics").value.trim()) return;
  const name = await showDialog({ title: "保存提示词", message: "为当前提示词起个名字：", inputDefault: cap.slice(0, 24) || "我的提示词" });
  if (!name) return;
  try {
    await api("/api/prompts", { name, caption: cap, lyrics: $("lyrics").value });
    state.promptMine = [];
  } catch (err) { showError(err.message); }
};

$("btn-export-inputs").onclick = () => {
  const data = {
    format: "acemusic-generation-inputs",
    caption: $("caption").value,
    lyrics: $("lyrics").value,
    language: $("language").value || undefined,
    duration: $("duration").value ? Number($("duration").value) : undefined,
    bpm: $("bpm").value ? Number($("bpm").value) : undefined,
    keyscale: $("keyscale").value.trim() || undefined,
    plan_caption: $("plan_caption").value.trim() || undefined,
  };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "acemusic-inputs.json";
  a.click();
};
$("btn-import-inputs").onclick = () => $("inputs-file").click();
$("inputs-file").onchange = async (e) => {
  const f = e.target.files?.[0];
  e.target.value = "";
  if (!f) return;
  try {
    const data = JSON.parse(await f.text());
    if (data.caption !== undefined) $("caption").value = data.caption;
    if (data.lyrics !== undefined) $("lyrics").value = data.lyrics;
    if (data.language !== undefined) $("language").value = data.language || "";
    if (data.duration !== undefined) $("duration").value = data.duration || "";
    if (data.bpm !== undefined) $("bpm").value = data.bpm || "";
    if (data.keyscale !== undefined) $("keyscale").value = data.keyscale || "";
    if (data.plan_caption !== undefined) $("plan_caption").value = data.plan_caption || "";
    syncStyleChips();
  } catch { showError("导入 JSON 失败，请检查文件格式"); }
};

$("btn-plan-preview").onclick = async () => {
  showError("");
  try {
    setRunningUI(true);
    $("progress-label").textContent = "正在生成结构规划预览...";
    const version = await api("/api/sessions", {
      caption: $("caption").value,
      lyrics: $("lyrics").value,
      abc: false,
      music: false,
      batch: 1,
      streaming: false,
      workspace: state.workspace || "default",
    });
    state.runningId = version.id;
    state.pollToken++;
    pollEvents(version.id, state.pollToken);
  } catch (err) {
    setRunningUI(false);
    showError(err.message);
  }
};

// --- Rail: Wake, Model Switch, LoRA, Settings ---
$("btn-wake-model").onclick = async () => {
  try {
    await api("/api/model/wake", {});
    refreshStatus();
  } catch (err) { showError(err.message); }
};
$("btn-model-wake2").onclick = () => $("btn-wake-model").click();

$("btn-model-open").onclick = async () => {
  openModal("modal-model");
  $("model-modal-status").textContent = "";
  try {
    const [info, installed] = await Promise.all([api("/api/info"), api("/api/models/installed")]);
    if (info.flash_precision) {
      $("weight-bits").value = String(parseInt(info.flash_precision, 10) || 8);
    }
    const list = $("installed-models-list");
    list.replaceChildren();
    const entries = [
      ["ACE Music V1 Flash", installed.flash],
      ["YuE 2", installed.yue2],
      ["ACE-Step 1.0", installed.step10],
      ...(installed.step15 || []).map((x) => [`ACE-Step 1.5 (${x})`, true]),
    ];
    for (const [name, ok] of entries) {
      const row = document.createElement("div");
      row.className = "installed-row";
      row.innerHTML = `<span>${name}</span><span class="muted">${ok ? "已安装" : "未安装"}</span>`;
      list.append(row);
    }
  } catch (err) { $("model-modal-status").textContent = err.message; }
};

$("btn-model-init").onclick = async () => {
  try {
    $("model-modal-status").textContent = "正在初始化模型...";
    await api("/api/model/initialize", { weight_bits: Number($("weight-bits").value) });
    $("model-modal-status").textContent = "初始化指令已发送";
    refreshStatus();
  } catch (err) { $("model-modal-status").textContent = err.message; }
};

$("btn-lora-open").onclick = async () => {
  openModal("modal-lora");
  $("lora-status").textContent = "";
  try {
    const launch = await api("/api/launch");
    const saved = launch.saved || {};
    $("lora-path").value = saved.lora || "";
    $("lora-scale").value = saved.lora_scale ?? 1;
    $("lora-scale-val").textContent = $("lora-scale").value;
    if (launch.model_source === "cli") {
      $("lora-status").textContent = "当前以命令行 --models 启动，修改 LoRA 需重启服务生效。";
    }
  } catch (err) { $("lora-status").textContent = err.message; }
};
$("lora-scale").oninput = () => { $("lora-scale-val").textContent = $("lora-scale").value; };

async function applyLora(unload) {
  try {
    const [launch, settings] = await Promise.all([api("/api/launch"), api("/api/settings")]);
    const next = { mode: "auto", ...(launch.saved || {}), lora: unload ? null : $("lora-path").value.trim() };
    if (unload) delete next.lora_scale;
    else next.lora_scale = Number($("lora-scale").value);
    await api("/api/settings", { models: settings.models, audio: settings.audio, launch: next });
    $("lora-status").textContent = unload ? "已卸载 LoRA（服务重启中）" : "已保存并应用 LoRA（服务重启中）";
  } catch (err) { $("lora-status").textContent = err.message; }
}
$("btn-lora-apply").onclick = () => applyLora(false);
$("btn-lora-remove").onclick = () => applyLora(true);

async function refreshRuntimeInfo() {
  try {
    const info = await api("/api/info");
    $("runtime-info").textContent = [
      `状态: ${info.readiness || "—"}`,
      `模型: ${info.model || "flash"} (${info.flash_precision || "—"})`,
      `设备: ${info.audio_device || "—"}`,
      info.lora?.name ? `LoRA: ${info.lora.name} × ${info.lora.scale}` : null,
    ].filter(Boolean).join(" · ");
  } catch (err) {
    $("runtime-info").textContent = err.message;
  }
}
$("btn-runtime-refresh").onclick = refreshRuntimeInfo;

$("btn-settings-open").onclick = async () => {
  openModal("modal-settings");
  $("settings-status").textContent = "";
  refreshRuntimeInfo();
  try {
    const [cfg, launch] = await Promise.all([api("/api/settings"), api("/api/launch")]);
    $("cfg-models-dir").value = cfg.models || "";
    $("cfg-audio-dir").value = cfg.audio || "";
    const saved = launch.saved || {};
    $("cfg-precision").value = saved.precision ? String(saved.precision) : "";
    $("cfg-staged").value = saved.staged === undefined ? "" : String(saved.staged);
    $("cfg-low-vram").checked = Boolean(saved.low_vram);
    $("cfg-audio-vram").value = saved.audio_vram_gib ?? "";
    $("cfg-audio-vram").disabled = !$("cfg-low-vram").checked;
    $("cfg-split-vocab").checked = Boolean(saved.split_vocab);
    $("cfg-decoder-half").checked = Boolean(saved.decoder_half);
    $("cfg-gpu-util").value = saved.gpu_memory_utilization ?? "";
    $("cfg-kv-mib").value = saved.kv_cache_memory_bytes ? Math.round(saved.kv_cache_memory_bytes / (1024 * 1024)) : "";
  } catch (err) { $("settings-status").textContent = err.message; }
};
$("cfg-low-vram").onchange = () => {
  $("cfg-audio-vram").disabled = !$("cfg-low-vram").checked;
};
$("btn-settings-save").onclick = async () => {
  try {
    const launch = await api("/api/launch").catch(() => ({ saved: {} }));
    const nextLaunch = {
      mode: "auto",
      ...(launch.saved || {}),
      low_vram: $("cfg-low-vram").checked,
      split_vocab: $("cfg-split-vocab").checked,
      decoder_half: $("cfg-decoder-half").checked,
    };
    if ($("cfg-precision").value) nextLaunch.precision = $("cfg-precision").value;
    else delete nextLaunch.precision;
    if ($("cfg-staged").value !== "") nextLaunch.staged = $("cfg-staged").value === "true";
    else delete nextLaunch.staged;
    const vram = Number($("cfg-audio-vram").value);
    if ($("cfg-low-vram").checked && vram > 0) nextLaunch.audio_vram_gib = vram;
    else delete nextLaunch.audio_vram_gib;
    if ($("cfg-gpu-util").value) nextLaunch.gpu_memory_utilization = Number($("cfg-gpu-util").value);
    else delete nextLaunch.gpu_memory_utilization;
    if ($("cfg-kv-mib").value) nextLaunch.kv_cache_memory_bytes = Math.round(Number($("cfg-kv-mib").value) * 1024 * 1024);
    else delete nextLaunch.kv_cache_memory_bytes;

    await api("/api/settings", {
      models: $("cfg-models-dir").value.trim(),
      audio: $("cfg-audio-dir").value.trim(),
      launch: nextLaunch,
    });
    $("settings-status").textContent = "配置已保存";
  } catch (err) { $("settings-status").textContent = err.message; }
};
$("btn-stop-service").onclick = async () => {
  const ok = await showDialog({ title: "停止后台服务", message: "确定停止本地 ACE Music 后台推理服务吗？" });
  if (!ok) return;
  try {
    await api("/api/shutdown", {});
    $("settings-status").textContent = "已发送停止服务指令";
  } catch (err) { $("settings-status").textContent = err.message; }
};

// --- Score / Piano Roll / Sheet Modal (reusing /score.js + /abcjs.js) ---
let scoreEngine = null;
let scoreView = "sheet";
function getScoreEngine() {
  if (!scoreEngine) {
    scoreEngine = new Score(
      $("score-canvas"),
      (pos, total, playing) => {
        $("seek-score").max = String(total || 100);
        $("seek-score").value = String(pos || 0);
        $("score-time").textContent = fmtTime(pos || 0);
        $("btn-score-play").innerHTML = playing ? `${SVG_PAUSE}<span>暂停试听</span>` : `${SVG_PLAY}<span>试听乐谱</span>`;
      },
      (model) => { if (model?.source) $("abc-source").value = model.source; },
      (err) => showError(err)
    );
  }
  return scoreEngine;
}

function drawSheetView() {
  const sheet = $("sheet-paper-notation");
  const detail = state.activeDetail;
  const song = detail?.song || {};
  const opts = detail?.options || {};
  $("sheet-paper-title").textContent = song.title || $("detail-title")?.value || "未命名作品";
  const key = opts.keyscale || song.keyscale || "";
  const bpm = opts.bpm || song.bpm || "";
  const meter = fmtMeter(opts.timesignature || song.timesignature);
  const metaParts = [
    key ? `${key} 调` : "",
    bpm ? `${bpm} BPM` : "",
    meter && meter !== "—" ? meter : "",
  ].filter(Boolean);
  $("sheet-paper-meta").textContent = metaParts.join(" · ");
  $("sheet-paper-desc").textContent = opts.caption || song.caption || "";

  const abc = $("abc-source").value.trim();
  if (!abc || typeof window.ABCJS === "undefined") {
    sheet.innerHTML = '<div style="padding:24px;color:#6b7280;">暂无可渲染的 ABC 乐谱</div>';
    return;
  }
  window.ABCJS.renderAbc(sheet, abc, { responsive: "resize", staffwidth: 880 });
}

$("btn-sheet-download").onclick = () => {
  const title = ($("sheet-paper-title").textContent || "sheet-music").replace(/[\\/:*?"<>|]/g, "_");
  const svg = $("sheet-paper-notation").querySelector("svg");
  if (svg) {
    const blob = new Blob([svg.outerHTML], { type: "image/svg+xml;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${title}-乐谱.svg`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    return;
  }
  const abc = $("abc-source").value.trim();
  if (!abc) return;
  const blob = new Blob([abc], { type: "text/plain;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `${title}.abc`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};

function setScoreView(v) {
  scoreView = v;
  $("score-modal-card")?.classList.toggle("sheet-only", v === "sheet");
  document.querySelectorAll("[data-sview]").forEach((b) => b.classList.toggle("active", b.dataset.sview === v));
  $("roll-view").hidden = v !== "roll";
  $("sheet-view").hidden = v !== "sheet";
  $("source-view").hidden = v !== "source";
  if (v === "roll") getScoreEngine().draw();
  if (v === "sheet") drawSheetView();
}
document.querySelectorAll("[data-sview]").forEach((b) => { b.onclick = () => setScoreView(b.dataset.sview); });
$("btn-sheet-to-roll").onclick = () => setScoreView("roll");

$("btn-score-full").onclick = () => {
  $("score-modal-card").classList.toggle("fullscreen");
  if (scoreView === "roll") getScoreEngine().draw();
};

$("btn-score-play").onclick = () => {
  getScoreEngine().toggle().catch((err) => showError(err.message));
};
$("seek-score").oninput = (e) => {
  getScoreEngine().seek(Number(e.target.value));
};

$("btn-score-open").onclick = async () => {
  if (!state.activeId) return;
  openModal("modal-score");
  setScoreView("sheet");
  const eng = getScoreEngine();
  try {
    const res = await api(`/api/sessions/${state.activeId}/score`);
    const abc = res.abc || res.score || res.options?.score || state.activeDetail?.options?.score || "";
    $("abc-source").value = abc;
    if (abc) eng.update(abc, true);
    else eng.reset();
  } catch {
    const fallback = state.activeDetail?.options?.score || "";
    $("abc-source").value = fallback;
    if (fallback) eng.update(fallback, true);
    else eng.reset();
  }
  if (scoreView === "sheet") drawSheetView();
};
$("btn-apply-abc").onclick = () => {
  const abc = $("abc-source").value;
  getScoreEngine().update(abc, true, true);
  if (scoreView === "sheet") drawSheetView();
};
$("btn-import-abc").onclick = () => $("abc-import-file").click();
$("abc-import-file").onchange = async (e) => {
  const f = e.target.files?.[0];
  e.target.value = "";
  if (!f) return;
  const txt = await f.text();
  $("abc-source").value = txt;
  getScoreEngine().update(txt, true, true);
  if (scoreView === "sheet") drawSheetView();
};
$("btn-score-audio").onclick = async () => {
  const abc = $("abc-source").value.trim();
  if (!abc) return;
  closeAllModals();
  setMode("cover");
  state.reference = { title: ($("detail-title").value || "乐谱翻唱"), abc };
  $("ref-title").textContent = state.reference.title;
  $("ref-status").textContent = "已载入自定义 ABC 乐谱";
  $("ref-active").hidden = false;
  $("ref-shift-row").hidden = false;
};
$("btn-score-retake").onclick = async () => {
  if (!state.activeId) return;
  try {
    const prefix = getScoreEngine().retakePrefix();
    closeAllModals();
    setRunningUI(true);
    $("progress-label").textContent = "正在按乐谱重绘...";
    const version = await api(`/api/sessions/${state.activeId}/retake`, { abc_prefix: prefix });
    state.runningId = version.id;
    state.pollToken++;
    pollEvents(version.id, state.pollToken);
  } catch (err) {
    setRunningUI(false);
    showError(err.message);
  }
};

// --- Stem Extraction Modal (matches online UI) ---
const stemsAudio = new Audio();
const stemsState = { song: null, mode: "vocals_inst", stems: [], activeTrack: "full", bars: [] };

function makeWaveBars(seedStr, count = 110) {
  let h = 2166136261;
  for (let i = 0; i < seedStr.length; i++) h = Math.imul(h ^ seedStr.charCodeAt(i), 16777619);
  const bars = [];
  for (let i = 0; i < count; i++) {
    h = Math.imul(h ^ (i + 1), 16777619);
    const v = ((h >>> 0) % 1000) / 1000;
    bars.push(0.14 + 0.82 * Math.pow(v, 0.85));
  }
  return bars;
}

function drawStemsWaveform() {
  const canvas = $("stems-waveform");
  if (!canvas) return;
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth || 640;
  const h = canvas.clientHeight || 52;
  if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
    canvas.width = w * dpr;
    canvas.height = h * dpr;
  }
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  const bars = stemsState.bars;
  if (!bars.length) return;
  const dur = stemsAudio.duration || stemsState.song?.seconds || 0;
  const ratio = stemsState.activeTrack === "full" && dur > 0 ? Math.min(1, stemsAudio.currentTime / dur) : 0;
  const step = w / bars.length;
  const bw = Math.max(2, step * 0.48);
  for (let i = 0; i < bars.length; i++) {
    const bh = Math.max(4, bars[i] * (h - 6));
    const x = i * step + (step - bw) / 2;
    const y = (h - bh) / 2;
    ctx.fillStyle = (i / bars.length) <= ratio ? "#ffffff" : "rgba(255,255,255,0.28)";
    ctx.fillRect(x, y, bw, bh);
  }
}

function syncStemsPlayerUI() {
  const playing = !stemsAudio.paused && !stemsAudio.ended;
  $("btn-stems-play").innerHTML = playing ? SVG_PAUSE : SVG_PLAY;
  const total = Number.isFinite(stemsAudio.duration) && stemsAudio.duration > 0
    ? stemsAudio.duration
    : (stemsState.song?.seconds || 0);
  $("stems-time").textContent = `${fmtTime(stemsAudio.currentTime || 0)} / ${fmtTime(total)}`;
  drawStemsWaveform();
  if (stemsState.activeTrack !== "full" && total > 0) {
    const activeFill = document.querySelector(`.stem-row[data-stem="${stemsState.activeTrack}"] .stem-row-bar-fill`);
    if (activeFill) activeFill.style.width = `${Math.min(100, (stemsAudio.currentTime / total) * 100)}%`;
  }
}

function playStemsSource(trackKey, url) {
  if (stemsState.activeTrack === trackKey && stemsAudio.src) {
    if (stemsAudio.paused) stemsAudio.play().catch(() => {});
    else stemsAudio.pause();
    return;
  }
  if (!audio.paused) audio.pause();
  stemsState.activeTrack = trackKey;
  stemsAudio.src = url;
  stemsAudio.currentTime = 0;
  stemsAudio.play().catch((err) => showError(err.message));
  renderStemsTracks();
}

function renderStemsTracks() {
  const list = $("stems-tracks");
  const hasStems = stemsState.stems.length > 0;
  $("stems-preview-card").hidden = hasStems;
  list.hidden = !hasStems;
  if (!hasStems) {
    drawStemsWaveform();
    return;
  }
  const allowed = stemsState.mode === "vocals_inst"
    ? new Set(["vocals", "instrumental"])
    : new Set(["vocals", "drums", "bass", "other"]);
  const filtered = stemsState.stems.filter((st) => allowed.has(st.id));
  list.replaceChildren();
  const sid = stemsState.song?.id;
  for (const st of filtered) {
    const url = `/api/studio/stems/${sid}/${st.id}`;
    const isThis = stemsState.activeTrack === st.id && !stemsAudio.paused && !stemsAudio.ended;
    const row = document.createElement("div");
    row.className = "stem-row";
    row.dataset.stem = st.id;

    const name = document.createElement("span");
    name.className = "stem-row-name";
    name.textContent = st.label;

    const bar = document.createElement("div");
    bar.className = "stem-row-bar";
    const fill = document.createElement("div");
    fill.className = "stem-row-bar-fill";
    bar.append(fill);
    bar.onclick = (e) => {
      if (stemsState.activeTrack !== st.id) return playStemsSource(st.id, url);
      const r = bar.getBoundingClientRect();
      if (stemsAudio.duration > 0) stemsAudio.currentTime = ((e.clientX - r.left) / r.width) * stemsAudio.duration;
    };

    const acts = document.createElement("div");
    acts.className = "stem-row-actions";
    const playBtn = document.createElement("button");
    playBtn.type = "button";
    playBtn.className = "pill-btn sm";
    playBtn.innerHTML = isThis ? SVG_PAUSE : SVG_PLAY;
    playBtn.onclick = () => playStemsSource(st.id, url);

    const dlLink = document.createElement("a");
    dlLink.className = "pill-btn sm";
    dlLink.href = url;
    dlLink.download = `${(stemsState.song?.title || sid)}-${st.label}.wav`;
    dlLink.textContent = "下载";
    acts.append(playBtn, dlLink);

    row.append(name, bar, acts);
    list.append(row);
  }
}

async function openStemsModal(song) {
  if (!song?.id) return;
  stemsAudio.pause();
  stemsState.song = song;
  stemsState.mode = "vocals_inst";
  stemsState.stems = [];
  stemsState.activeTrack = "full";
  stemsState.bars = makeWaveBars(song.id);
  stemsAudio.src = `/api/sessions/${song.id}/mp3`;

  $("stems-cover").src = song.cover || `/api/sessions/${song.id}/cover`;
  $("stems-title").textContent = song.title || "未命名作品";
  $("stems-desc").textContent = song.caption || "";
  $("stems-status").hidden = true;
  $("btn-stems-extract").disabled = false;
  $("btn-stems-extract").textContent = "分轨";
  document.querySelectorAll("[data-stem-mode]").forEach((b) => {
    b.classList.toggle("active", b.dataset.stemMode === "vocals_inst");
  });

  renderStemsTracks();
  syncStemsPlayerUI();
  openModal("modal-stems");
  requestAnimationFrame(drawStemsWaveform);

  try {
    const res = await api(`/api/studio/stems/${song.id}`);
    if (stemsState.song?.id === song.id && Array.isArray(res?.stems) && res.stems.length) {
      stemsState.stems = res.stems;
      renderStemsTracks();
    }
  } catch { /* No cached stems yet */ }
}

document.querySelectorAll("[data-stem-mode]").forEach((btn) => {
  btn.onclick = () => {
    stemsState.mode = btn.dataset.stemMode;
    document.querySelectorAll("[data-stem-mode]").forEach((b) => b.classList.toggle("active", b === btn));
    renderStemsTracks();
  };
});

$("btn-stems-play").onclick = () => {
  const sid = stemsState.song?.id;
  if (!sid) return;
  if (!stemsAudio.src) stemsAudio.src = `/api/sessions/${sid}/mp3`;
  if (stemsAudio.paused) {
    if (!audio.paused) audio.pause();
    stemsAudio.play().catch((err) => showError(err.message));
  } else {
    stemsAudio.pause();
  }
};

$("stems-waveform").onclick = (e) => {
  const dur = stemsAudio.duration || stemsState.song?.seconds || 0;
  if (dur <= 0 || stemsState.activeTrack !== "full") return;
  const r = $("stems-waveform").getBoundingClientRect();
  stemsAudio.currentTime = Math.max(0, Math.min(dur, ((e.clientX - r.left) / r.width) * dur));
  syncStemsPlayerUI();
};

$("btn-stems-extract").onclick = async () => {
  const sid = stemsState.song?.id;
  if (!sid) return;
  const btn = $("btn-stems-extract");
  const stEl = $("stems-status");
  btn.disabled = true;
  btn.textContent = "分轨中...";
  stEl.hidden = false;
  stEl.textContent = "正在提取音轨（首次运行需加载分离模型），请稍候...";
  try {
    const res = await api("/api/studio/stems", { id: sid });
    if (stemsState.song?.id === sid && Array.isArray(res?.stems)) {
      stemsState.stems = res.stems;
      stEl.hidden = true;
      renderStemsTracks();
    }
  } catch (err) {
    stEl.textContent = `分轨失败：${err.message}`;
  } finally {
    btn.disabled = false;
    btn.textContent = stemsState.stems.length ? "重新分轨" : "分轨";
  }
};

stemsAudio.addEventListener("timeupdate", syncStemsPlayerUI);
stemsAudio.addEventListener("loadedmetadata", syncStemsPlayerUI);
stemsAudio.addEventListener("play", () => { syncStemsPlayerUI(); renderStemsTracks(); });
stemsAudio.addEventListener("pause", () => { syncStemsPlayerUI(); renderStemsTracks(); });
stemsAudio.addEventListener("ended", () => { syncStemsPlayerUI(); renderStemsTracks(); });

// --- Left Rail Collapse Toggle (like acemusic.ai/create/) ---
const RAIL_KEY = "acemusic-rail-collapsed";
if (localStorage.getItem(RAIL_KEY) === "1") {
  $("left-rail")?.classList.add("collapsed");
}
$("btn-rail-toggle").onclick = () => {
  const collapsed = $("left-rail").classList.toggle("collapsed");
  localStorage.setItem(RAIL_KEY, collapsed ? "1" : "0");
};

window.addEventListener("beforeunload", (e) => {
  const prepInFlight = (state.isRunning && !state.runningId)
    || state.reference?.status === "uploading"
    || state.reference?.status === "scoring";
  if (prepInFlight) {
    e.preventDefault();
    e.returnValue = "";
  }
});

// Init
api("/api/studio-config")
  .then((cfg) => {
    if (cfg?.backend_url) {
      document.querySelectorAll("a[data-backend-link]").forEach((a) => {
        a.href = cfg.backend_url.replace(/\/+$/, "") + "/";
      });
    }
  })
  .catch(() => {});
refreshStatus();
syncFilterUI();
loadLibrary().catch((err) => showError(err.message));
setInterval(refreshStatus, 15000);
