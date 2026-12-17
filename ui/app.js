import { Score } from "/score.js";
import { MelodyEditor } from "/melody-editor.js";
import { parseMidiToAbc, parseMusicXmlToAbc } from "/score-import.js";

const $ = (id) => document.getElementById(id);

const state = {
  mode: "inspire",
  inspireInst: false,
  coverLockStyle: false,
  llmConfig: { activeProfileId: "", profiles: [] },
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
  modelInfo: null,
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

let _toastTimer = null;
function toast(msg, kind = "ok") {
  let el = $("app-toast");
  if (!el) {
    el = document.createElement("div");
    el.id = "app-toast";
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.className = `app-toast ${kind === "err" ? "err" : "ok"} show`;
  clearTimeout(_toastTimer);
  _toastTimer = setTimeout(() => el.classList.remove("show"), kind === "err" ? 4200 : 2400);
}

async function api(url, body, method, signal) {
  const opts = { method: method || (body !== undefined ? "POST" : "GET"), headers: {} };
  if (body !== undefined) {
    opts.headers["Content-Type"] = "application/json";
    opts.body = JSON.stringify(body);
  }
  if (signal) opts.signal = signal;
  const res = await fetch(url, opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `请求失败 (${res.status})`);
  return data;
}

const MODEL_LABELS = {
  flash: "V1 Flash",
  yue2: "YuE2",
  "ace-step-1.5": "ACE-Step 1.5",
  "ace-step-1.0": "ACE-Step 1.0",
};

const WHOLE_SONG_MODELS = new Set(["ace-step-1.5", "yue2", "ace-step-1.0", "audiocpp"]);
const activeModel = (info = state.modelInfo) => info?.model || "flash";
const isWholeSongModel = (model = activeModel()) => WHOLE_SONG_MODELS.has(model);
function supportsStreaming(info = state.modelInfo) {
  if (!info?.model || info.model === "flash") return true;
  return ["audiocpp", "ace-step-1.5"].includes(info.model) && info.streaming === true;
}
const supportsReference = (model = activeModel()) => !["ace-step-1.0", "audiocpp"].includes(model);

function syncYue2CoverState() {
  const group = $("yue2-plan");
  const direct = $("yue2-direct");
  if (!group || !direct) return;
  const cover = activeModel() === "yue2" && state.mode !== "inspire" && Boolean(state.reference);
  const checked = document.querySelector('input[name="yue2_cot"]:checked');
  if (cover && !direct.disabled) {
    group.dataset.original = checked?.value || "full";
    if (checked?.value === "off") {
      const mel = document.querySelector('input[name="yue2_cot"][value="melody"]');
      if (mel) mel.checked = true;
    }
  } else if (!cover && direct.disabled && group.dataset.original) {
    const prev = document.querySelector(`input[name="yue2_cot"][value="${group.dataset.original}"]`);
    if (prev) prev.checked = true;
  }
  direct.disabled = cover;
}

function syncRetakeVisibility() {
  const recordedModel = state.activeDetail?.options?.model;
  const planOnly = state.activeDetail?.options?.music === false;
  const hide = isWholeSongModel() || WHOLE_SONG_MODELS.has(recordedModel) || planOnly;
  if ($("retake-panel")) $("retake-panel").hidden = hide;
  if ($("btn-score-retake")) $("btn-score-retake").hidden = hide;
}

function syncModelFormUI(info) {
  const model = activeModel(info);
  const whole = isWholeSongModel(model);
  const isYue2 = model === "yue2";
  const isStep10 = model === "ace-step-1.0";
  const canStream = supportsStreaming(info);
  const canRef = supportsReference(model);

  if (whole) {
    const audioRadio = document.querySelector('input[name="output_mode"][value="audio"]');
    if (audioRadio) audioRadio.checked = true;
    if ($("streaming").dataset.model !== model) $("streaming").checked = false;
  } else if ($("streaming").dataset.model) {
    $("streaming").checked = true;
  }
  $("streaming").dataset.model = whole ? model : "";

  if ($("yue2-plan")) $("yue2-plan").hidden = !isYue2;
  if ($("output-choice-group")) $("output-choice-group").hidden = whole;
  if ($("streaming-choice")) $("streaming-choice").hidden = !canStream;
  if ($("output-mode-row")) $("output-mode-row").hidden = !canStream && !isYue2 && whole;

  const coverTab = document.querySelector('.seg-tab[data-mode="cover"]');
  if (coverTab) coverTab.hidden = !canRef;
  if ($("quick-cover")) $("quick-cover").hidden = !canRef;
  if (!canRef && state.mode === "cover") {
    clearReference();
    setMode("create");
  }

  if ($("plan-flash-fields")) $("plan-flash-fields").hidden = whole;
  if ($("plan-title")) $("plan-title").textContent = whole ? "时长与语言" : "音乐规划 (Plan)";
  const hideTheory = isYue2 || isStep10 || model === "audiocpp";
  if ($("plan-subtitle")) {
    $("plan-subtitle").textContent = !whole ? "语言 · 时长 · BPM · 调性 · 拍号" : (hideTheory ? "语言 · 时长" : "语言 · 时长 · BPM · 调性 · 拍号");
  }
  for (const [fieldId, inputId] of [["field-bpm", "bpm"], ["field-keyscale", "keyscale"], ["field-timesignature", "timesignature"]]) {
    if ($(fieldId)) $(fieldId).hidden = hideTheory;
    if ($(inputId)) $(inputId).disabled = hideTheory;
  }

  for (const input of [$("duration"), $("max_duration")]) {
    if (!input) continue;
    input.min = isYue2 ? "1" : (whole ? "10" : "0.08");
    input.max = isStep10 ? "240" : (isYue2 ? "360" : "600");
    input.step = whole ? "1" : "0.01";
  }
  if ($("duration")) {
    if (whole) $("duration").min = "-1";
    $("duration").placeholder = whole ? "-1 · 自动" : "自动";
  }

  document.querySelectorAll(".flash-only-field").forEach((el) => { el.hidden = whole; });
  if ($("sampling-table")) $("sampling-table").hidden = whole;
  if ($("sampling-title")) $("sampling-title").textContent = whole ? "随机种子 (Seed)" : "采样与推理参数";
  if ($("sampling-subtitle")) $("sampling-subtitle").textContent = whole ? "固定种子复现结果" : "Seed · 并发 · Sampler · 15 项采样超参";

  syncYue2CoverState();
  syncRetakeVisibility();
}

// --- Service & Cover Health ---
async function refreshStatus() {
  let serviceState = "err";
  let serviceLabel = "服务未连接";
  try {
    const info = await api("/api/info");
    state.modelInfo = info;
    const modelName = MODEL_LABELS[info.model || "flash"] || info.model || "V1 Flash";
    const prec = (!info.model || info.model === "flash") && info.flash_precision ? ` ${info.flash_precision}` : "";
    const isReady = info.readiness === "ready";
    serviceState = isReady ? "ok" : "warn";
    serviceLabel = isReady ? "引擎就绪" : (info.readiness === "idle" ? "模型待唤醒" : (info.readiness || "启动中"));
    $("dot-service").className = `dot ${serviceState}`;
    $("txt-service").textContent = isReady ? "就绪" : (info.readiness || "启动中");
    $("txt-device").textContent = `${modelName}${prec} · ${info.audio_device || ""}`.trim();
    $("model-pill").textContent = `${modelName}${prec}`.trim();
    syncModelFormUI(info);
  } catch {
    $("dot-service").className = "dot err";
    $("txt-service").textContent = "未连接";
  }
  let coverReady = false;
  try {
    const cov = await api("/api/cover");
    coverReady = !!cov.ready;
    $("dot-cover").className = `dot ${coverReady ? "ok" : "warn"}`;
    $("txt-cover").textContent = coverReady ? `就绪 (${cov.device})` : "未就绪";
    $("txt-cover").title = coverReady ? "" : (cov.error || "未安装或未就绪");
  } catch {
    $("dot-cover").className = "dot err";
    $("txt-cover").textContent = "不可用";
  }
  const overallState = serviceState !== "ok" ? serviceState : (coverReady ? "ok" : "warn");
  const overallText = serviceState !== "ok" ? serviceLabel : (coverReady ? "引擎就绪" : "扒谱未就绪");
  $("dot-overall").className = `dot ${overallState}`;
  $("txt-overall").textContent = overallText;
  $("btn-status-pill").title = `引擎状态：${overallText}（点击查看详情）`;
}

// --- Mode & Composer ---
function syncCoverStyleUI() {
  const ref = state.reference;
  const hasRef = state.mode !== "inspire" && Boolean(ref);
  const locked = hasRef && state.coverLockStyle;

  if ($("style-section")) {
    $("style-section").hidden = false;
    $("style-section").classList.toggle("is-locked", locked);
  }
  if ($("caption")) $("caption").readOnly = locked;
  if ($("cover-lock-wrap")) $("cover-lock-wrap").hidden = !hasRef;
  if ($("cover-lock-style")) $("cover-lock-style").checked = locked;
  if ($("cover-lyrics-tools")) $("cover-lyrics-tools").hidden = !hasRef;
  if ($("cover-lyrics-hint")) $("cover-lyrics-hint").hidden = !hasRef;
  if ($("btn-restore-ref-lyrics")) $("btn-restore-ref-lyrics").hidden = !ref?.origLyrics;
  if ($("lyrics-section-title")) $("lyrics-section-title").textContent = hasRef ? "歌词与结构 (翻唱)" : "歌词与结构";
  if ($("lyrics")) {
    $("lyrics").placeholder = hasRef
      ? "在此输入歌词。歌词将按参考曲旋律演唱；点上方「保留段落清空原词」可按原曲结构快速填新词"
      : "输入歌词，点击上方标签插入段落；留空或 [Instrumental] 生成纯音乐";
  }

  const badge = $("cover-style-badge");
  const analyzeBtn = $("btn-analyze-ref-style");
  if (!hasRef) {
    if (badge) badge.hidden = true;
    if (analyzeBtn) analyzeBtn.hidden = true;
    return;
  }
  if (badge) {
    badge.hidden = false;
    if (locked) {
      badge.textContent = ref.styleSource === "direct" ? "已锁定原声参考" : "已锁定原曲风格";
    } else if (ref.styleSource === "library") {
      badge.textContent = "已填入原曲风格";
    } else if (ref.styleSource === "cache") {
      badge.textContent = "已填入 AI 反推风格";
    } else if (ref.direct || activeModel() === "ace-step-1.5") {
      badge.textContent = "原声波形参考";
    } else {
      badge.textContent = "外部参考音频";
    }
  }
  if (analyzeBtn) {
    const canAnalyze = ref.styleSource === "external" || ref.styleSource === "cache";
    analyzeBtn.hidden = !canAnalyze || locked;
    analyzeBtn.textContent = ref.styleSource === "cache" ? "重新反推" : "AI 反推风格";
  }
}

function setMode(mode) {
  if (mode === "cover" && !supportsReference()) {
    showError(`${MODEL_LABELS[activeModel()] || activeModel()} 不支持翻唱参考音频`);
    mode = "create";
  }
  state.mode = mode;
  document.querySelectorAll(".seg-tab[data-mode]").forEach((b) => {
    b.classList.toggle("active", b.dataset.mode === mode);
  });
  const isInspire = mode === "inspire";
  const isCover = mode === "cover";
  const isCreate = mode === "create";
  if ($("inspire-section")) $("inspire-section").hidden = !isInspire;
  if ($("quick-bar")) $("quick-bar").hidden = !isCreate;
  if ($("composer-box")) $("composer-box").hidden = isInspire;
  if ($("cover-section")) $("cover-section").hidden = !(isCover || (isCreate && Boolean(state.reference)));
  if ($("plan-editor")) $("plan-editor").hidden = isInspire;
  if ($("sampling-box")) $("sampling-box").hidden = isInspire;
  syncCoverStyleUI();
  syncYue2CoverState();
  syncIdleProgress();
}

document.querySelectorAll(".seg-tab[data-mode]").forEach((b) => {
  b.onclick = () => setMode(b.dataset.mode);
});

function closeAudioAddMenu() {
  if ($("audio-add-menu")) $("audio-add-menu").hidden = true;
}
const pickModalState = {
  mode: "cover", // "cover" | "mashup"
  filter: "all",
  selectedIds: [],
  maxSelect: 2,
  previewAudio: new Audio(),
  previewId: null,
};

function stopPickPreview() {
  pickModalState.previewAudio.pause();
  pickModalState.previewAudio.src = "";
  pickModalState.previewId = null;
}

function updatePickConfirmBtn() {
  const foot = $("pick-song-foot");
  const btn = $("btn-pick-confirm");
  const isMashup = pickModalState.mode === "mashup";
  if (foot) foot.hidden = !isMashup;
  if (btn) {
    const n = pickModalState.selectedIds.length;
    btn.disabled = n < 2;
    btn.textContent = `完成 (${n}/${pickModalState.maxSelect})`;
  }
  if ($("pick-song-upload-btn")) {
    $("pick-song-upload-btn").disabled = isMashup && pickModalState.selectedIds.length >= pickModalState.maxSelect;
  }
}

function renderPickSongList(filterText = $("pick-song-search")?.value || "") {
  const list = $("pick-song-list");
  if (!list) return;
  const q = filterText.trim().toLowerCase();
  const f = pickModalState.filter;
  const isMashup = pickModalState.mode === "mashup";
  const rows = (state.sessions || []).filter((s) => {
    if (f === "liked" && (s.rating || 0) <= 0) return false;
    if (f === "inspire" && s.source !== "inspire") return false;
    if (f === "cover" && s.source !== "cover") return false;
    if (f === "upload" && s.source !== "upload") return false;
    if (!q) return true;
    return `${s.title || ""} ${s.caption || ""}`.toLowerCase().includes(q);
  });
  list.innerHTML = "";
  if (!rows.length) {
    const empty = document.createElement("div");
    empty.className = "muted";
    empty.style.cssText = "padding:18px 8px;text-align:center;font-size:12px;";
    empty.textContent = "没有找到可选作品";
    list.appendChild(empty);
    updatePickConfirmBtn();
    return;
  }
  for (const s of rows.slice(0, 80)) {
    const isSel = pickModalState.selectedIds.includes(s.id);
    const isDisabled = isMashup && !isSel && pickModalState.selectedIds.length >= pickModalState.maxSelect;
    const row = document.createElement("div");
    row.className = `pick-song-item${isSel ? " selected" : ""}${isDisabled ? " disabled" : ""}`;

    const thumb = document.createElement("div");
    thumb.className = "pick-song-thumb";
    const img = document.createElement("img");
    img.src = `/api/sessions/${s.id}/cover`;
    img.alt = "";
    img.onerror = () => { img.src = "/logo.jpg"; };
    thumb.appendChild(img);
    if (s.seconds) {
      const dur = document.createElement("span");
      dur.className = "pick-song-dur";
      dur.textContent = fmtTime(s.seconds);
      thumb.appendChild(dur);
    }

    const info = document.createElement("div");
    info.className = "pick-song-info";
    const titleRow = document.createElement("div");
    titleRow.className = "pick-song-title-row";
    const name = document.createElement("span");
    name.className = "pick-song-name";
    name.textContent = s.title || "未命名作品";
    const badge = document.createElement("span");
    badge.className = "pick-song-badge";
    badge.textContent = SOURCE_LABEL[s.source] || "作品";
    titleRow.append(name, badge);
    const cap = document.createElement("div");
    cap.className = "pick-song-cap";
    cap.textContent = s.caption || "暂无风格描述";
    info.append(titleRow, cap);

    const actions = document.createElement("div");
    actions.className = "pick-song-actions";
    const playBtn = document.createElement("button");
    playBtn.type = "button";
    playBtn.className = "circle-btn sm";
    playBtn.title = "试听";
    playBtn.innerHTML = pickModalState.previewId === s.id
      ? '<svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4" height="14"/><rect x="14" y="5" width="4" height="14"/></svg>'
      : '<svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.14v13.72a1 1 0 0 0 1.52.85l11-6.86a1 1 0 0 0 0-1.7l-11-6.86a1 1 0 0 0-1.52.85Z"/></svg>';
    playBtn.onclick = (e) => {
      e.stopPropagation();
      if (pickModalState.previewId === s.id) {
        stopPickPreview();
      } else {
        pickModalState.previewId = s.id;
        pickModalState.previewAudio.src = `/api/sessions/${s.id}/mp3`;
        pickModalState.previewAudio.play().catch(() => {});
      }
      renderPickSongList();
    };

    const pickBtn = document.createElement("button");
    pickBtn.type = "button";
    pickBtn.className = `pill-btn sm${isSel ? " primary" : ""}`;
    pickBtn.disabled = isDisabled;
    pickBtn.textContent = isMashup ? (isSel ? "已选" : "选择") : "选择";
    const toggleSelect = () => {
      if (isDisabled) return;
      if (isMashup) {
        const idx = pickModalState.selectedIds.indexOf(s.id);
        if (idx >= 0) pickModalState.selectedIds.splice(idx, 1);
        else if (pickModalState.selectedIds.length < pickModalState.maxSelect) pickModalState.selectedIds.push(s.id);
        renderPickSongList();
      } else {
        stopPickPreview();
        closeAllModals();
        setReference({ id: s.id, title: s.title, seconds: s.seconds }, state.mode === "create" ? "create" : "cover");
      }
    };
    pickBtn.onclick = (e) => { e.stopPropagation(); toggleSelect(); };
    row.onclick = toggleSelect;
    actions.append(playBtn, pickBtn);
    row.append(thumb, info, actions);
    list.appendChild(row);
  }
  updatePickConfirmBtn();
}

function openPickSongModal(mode = "cover", initialIds = []) {
  pickModalState.mode = mode === "mashup" ? "mashup" : "cover";
  pickModalState.filter = "all";
  pickModalState.selectedIds = [...initialIds];
  if ($("pick-song-title")) {
    $("pick-song-title").textContent = pickModalState.mode === "mashup" ? "选择要混搭的歌曲" : "选择要翻唱的歌曲";
  }
  document.querySelectorAll("#pick-song-filters [data-pick-filter]").forEach((b) => {
    b.classList.toggle("active", b.dataset.pickFilter === "all");
  });
  if ($("pick-song-search")) $("pick-song-search").value = "";
  renderPickSongList("");
  openModal("modal-pick-song");
  $("pick-song-search")?.focus();
}
if ($("pick-song-search")) {
  $("pick-song-search").addEventListener("input", (e) => renderPickSongList(e.target.value));
}
if ($("pick-song-filters")) {
  $("pick-song-filters").onclick = (e) => {
    const btn = e.target.closest("[data-pick-filter]");
    if (!btn) return;
    pickModalState.filter = btn.dataset.pickFilter;
    document.querySelectorAll("#pick-song-filters [data-pick-filter]").forEach((b) => {
      b.classList.toggle("active", b === btn);
    });
    renderPickSongList();
  };
}
if ($("pick-song-upload-btn")) {
  $("pick-song-upload-btn").onclick = () => {
    closeAllModals();
    $("cover-file-input")?.click();
  };
}
if ($("btn-pick-confirm")) {
  $("btn-pick-confirm").onclick = () => {
    if (pickModalState.selectedIds.length < 2) return;
    const picked = pickModalState.selectedIds
      .map((id) => (state.sessions || []).find((s) => s.id === id))
      .filter(Boolean);
    closeAllModals();
    if (typeof applyMashupSelection === "function") {
      applyMashupSelection(picked);
    }
  };
}

$("quick-cover").onclick = (e) => {
  e.stopPropagation();
  if (!supportsReference()) {
    showError(`${MODEL_LABELS[activeModel()] || activeModel()} 不支持翻唱参考音频`);
    return;
  }
  const menu = $("audio-add-menu");
  if (menu) menu.hidden = !menu.hidden;
};
if ($("audio-add-menu")) {
  $("audio-add-menu").onclick = (e) => {
    const btn = e.target.closest("[data-audio-src]");
    if (!btn) return;
    closeAudioAddMenu();
    const src = btn.dataset.audioSrc;
    if (src === "library") openPickSongModal("cover");
    else if (src === "file") $("cover-file-input").click();
    else if (src === "score") openScoreUploadModal();
    else if (src === "record") openRecordModal();
  };
}
document.addEventListener("click", (e) => {
  if ($("audio-add-menu") && !$("audio-add-menu").hidden && !e.target.closest("#quick-bar")) {
    closeAudioAddMenu();
  }
});
$("quick-inst").onclick = () => {
  const ta = $("lyrics");
  if (!ta.value.includes("[Instrumental]")) {
    ta.value = ta.value.trim() ? `${ta.value.trim()}\n[Instrumental]` : "[Instrumental]";
  }
  ta.focus();
};

$("cover-lock-style").onchange = (e) => {
  state.coverLockStyle = e.target.checked;
  if (state.coverLockStyle && state.reference?.origCaption && !$("caption").value.trim()) {
    $("caption").value = state.reference.origCaption;
    syncStyleChips();
  }
  syncCoverStyleUI();
};

$("btn-clear-keep-tags").onclick = () => {
  const src = $("lyrics").value.trim() || state.reference?.origLyrics || "";
  const tags = src.split(/\r?\n/).map((l) => l.trim()).filter((l) => /^\[[^\]]+\]$/.test(l));
  $("lyrics").value = tags.length
    ? `${tags.join("\n\n\n")}\n`
    : "[Verse 1]\n\n\n[Chorus]\n\n\n[Verse 2]\n\n\n[Chorus]\n\n\n[Outro]\n";
  $("lyrics").focus();
};
$("btn-restore-ref-lyrics").onclick = () => {
  if (state.reference?.origLyrics) {
    $("lyrics").value = state.reference.origLyrics;
    $("lyrics").focus();
  }
};

$("btn-analyze-ref-style").onclick = async () => {
  const ref = state.reference;
  if (!ref?.id) return;
  const btn = $("btn-analyze-ref-style");
  const prevText = btn.textContent;
  btn.disabled = true;
  btn.textContent = "AI 分析中...";
  showError("");
  try {
    const res = await api("/api/studio/llm/analyze-audio", { id: ref.id });
    if (state.reference !== ref) return;
    ref.origCaption = res.caption || "";
    ref.styleSummary = res.summary || res.caption?.slice(0, 60) || "";
    ref.styleSource = "cache";
    if (res.bpm && !ref.origBpm) ref.origBpm = res.bpm;
    if (res.keyscale && !ref.origKeyscale) ref.origKeyscale = res.keyscale;
    if (ref.origCaption) {
      $("caption").value = ref.origCaption;
      syncStyleChips();
    }
    syncCoverStyleUI();
  } catch (err) {
    showError(err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = prevText;
  }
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
function renderRefCardVisuals(ref) {
  const coverEl = $("ref-cover");
  const waveEl = $("ref-wave");
  const editBtn = $("btn-ref-edit-melody");
  if (!ref) {
    if (editBtn) editBtn.disabled = true;
    return;
  }
  if (coverEl) {
    const src = ref.id ? `/api/sessions/${ref.id}/cover` : "/logo.jpg";
    coverEl.onerror = () => { coverEl.onerror = null; coverEl.src = "/logo.jpg"; };
    coverEl.src = src;
  }
  if (waveEl) {
    const bars = makeWaveBars(ref.id || ref.title || "ref", 78);
    waveEl.innerHTML = bars.map((v) => `<span class="ref-wave-bar" style="height:${Math.round(v * 100)}%"></span>`).join("");
  }
  if (editBtn) {
    const canEdit = Boolean(!ref.direct && ref.abc);
    editBtn.disabled = !canEdit;
    editBtn.dataset.tooltip = ref.direct
      ? "当前模型直传原音频，不支持旋律编辑"
      : (ref.abc ? "编辑旋律" : "等待扒谱完成后可编辑旋律");
  }
}

function clearReference() {
  state.reference = null;
  state.mashupRefs = [];
  if (typeof renderMashupChips === "function") renderMashupChips();
  $("ref-active").hidden = true;
  $("ref-shift-row").hidden = true;
  $("cover-dropzone").hidden = false;
  $("ref-shift").value = "0";
  renderRefCardVisuals(null);
  if (state.mode === "create") $("cover-section").hidden = true;
  syncCoverStyleUI();
  syncYue2CoverState();
  syncIdleProgress();
}
$("ref-clear").onclick = clearReference;

async function hydrateReferenceMetadata(ref) {
  if (!ref?.id) return;
  const detail = await api(`/api/sessions/${ref.id}`).catch(() => null);
  if (state.reference !== ref || !detail) return;
  const opts = detail.options || {};
  const cache = detail.studio_style_cache || {};
  ref.origLyrics = (opts.lyrics || "").trim();
  ref.origPlanCaption = (opts.plan_caption || "").trim();
  ref.origLanguage = (opts.language || "").trim();
  ref.origBpm = opts.bpm || cache.bpm || null;
  ref.origKeyscale = (opts.keyscale || cache.keyscale || "").trim();
  ref.origTimesig = (opts.timesignature || "").trim();
  if ((opts.caption || "").trim()) {
    ref.origCaption = opts.caption.trim();
    ref.styleSource = "library";
  } else if ((cache.caption || "").trim()) {
    ref.origCaption = cache.caption.trim();
    ref.styleSummary = (cache.summary || "").trim();
    ref.styleSource = "cache";
  } else if (ref.direct || activeModel() === "ace-step-1.5") {
    ref.styleSource = "direct";
  } else {
    ref.styleSource = "external";
  }
  if (ref.origCaption) {
    $("caption").value = ref.origCaption;
    syncStyleChips();
  }
  if (ref.origLyrics && !$("lyrics").value.trim()) {
    $("lyrics").value = ref.origLyrics;
  }
  syncCoverStyleUI();
}

function scoreReference(ref) {
  if (ref.scorePromise && ref.status === "scoring") return ref.scorePromise;
  ref.status = "scoring";
  const startedAt = Date.now();
  const updateScoringText = () => {
    if (state.reference !== ref || ref.status !== "scoring") return;
    const elapsed = Math.floor((Date.now() - startedAt) / 1000);
    const secTxt = elapsed > 0 ? ` ${elapsed}s` : "";
    $("ref-status").textContent = `SheetSage2 扒谱中...${secTxt}`;
    if (state.mode !== "inspire" || state.isRunning) {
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
      renderRefCardVisuals(ref);
      syncCoverStyleUI();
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

async function setReference(song, targetMode = "cover") {
  if (!supportsReference()) {
    showError(`${MODEL_LABELS[activeModel()] || activeModel()} 不支持翻唱参考音频`);
    return;
  }
  const direct = activeModel() === "ace-step-1.5";
  const ref = {
    id: song.id,
    title: song.title || "未命名音频",
    abc: null,
    direct,
    seconds: song.seconds || 0,
    status: direct ? "ready" : "scoring",
    scorePromise: null,
    origCaption: "",
    origPlanCaption: "",
    origLyrics: "",
    origLanguage: "",
    origBpm: null,
    origKeyscale: "",
    origTimesig: "",
    styleSource: direct ? "direct" : "external",
    styleSummary: "",
  };
  state.reference = ref;
  state.coverLockStyle = false;
  setMode(targetMode);
  $("cover-section").hidden = false;
  $("cover-dropzone").hidden = true;
  $("ref-active").hidden = false;
  $("ref-title").textContent = ref.title;
  $("ref-shift-row").hidden = true;
  renderRefCardVisuals(ref);
  showError("");
  syncCoverStyleUI();

  hydrateReferenceMetadata(ref);

  if (direct) {
    const sec = ref.seconds ? ` · ${Math.round(ref.seconds)}s` : "";
    $("ref-status").textContent = `源音频参考就绪${sec}`;
    syncIdleProgress();
    return;
  }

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

  const targetMode = state.mode === "create" ? "create" : "cover";
  state.coverLockStyle = false;
  setMode(targetMode);
  const ref = {
    id: null,
    title: file.name,
    abc: null,
    seconds: 0,
    status: "uploading",
    scorePromise: null,
    readyPromise: null,
    origCaption: "",
    origPlanCaption: "",
    origLyrics: "",
    origLanguage: "",
    origBpm: null,
    origKeyscale: "",
    origTimesig: "",
    styleSource: activeModel() === "ace-step-1.5" ? "direct" : "external",
    styleSummary: "",
  };
  state.reference = ref;
  $("cover-section").hidden = false;
  $("cover-dropzone").hidden = true;
  $("ref-active").hidden = false;
  $("ref-title").textContent = ref.title;
  $("ref-status").textContent = "正在上传音频...";
  $("ref-shift-row").hidden = true;
  renderRefCardVisuals(ref);
  $("progress-wrap").hidden = false;
  setProgress("正在上传参考音频...", null, null, "");
  syncCoverStyleUI();
  syncGenerateButton();

  ref.readyPromise = (async () => {
    try {
      const data = await uploadWithProgress(file, (loaded, total) => {
        if (state.reference !== ref) return;
        const pct = Math.min(100, Math.floor((100 * loaded) / total));
        $("ref-status").textContent = `上传中 ${pct}%`;
        if (state.mode !== "inspire" || state.isRunning) {
          $("progress-wrap").hidden = false;
          setProgress("正在上传参考音频...", loaded, total);
        }
      });
      if (state.reference !== ref) return null;
      ref.id = data.id;
      ref.title = data.song?.title || file.name;
      ref.seconds = data.song?.seconds || 0;
      $("ref-title").textContent = ref.title;
      renderRefCardVisuals(ref);
      loadLibrary();
      hydrateReferenceMetadata(ref);
      if (activeModel() === "ace-step-1.5") {
        ref.direct = true;
        ref.status = "ready";
        ref.styleSource = "direct";
        const sec = ref.seconds ? ` · ${Math.round(ref.seconds)}s` : "";
        $("ref-status").textContent = `源音频参考就绪${sec}`;
        $("ref-shift-row").hidden = true;
        syncCoverStyleUI();
        return ref.id;
      }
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
const createPanel = document.querySelector(".create-panel");
let draggingSong = null;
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
  if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
  dropzone.classList.add("dragover");
  createPanel?.classList.add("dragover");
}
function handleCoverDragLeave(e) {
  if (!e.currentTarget.contains(e.relatedTarget)) {
    dropzone.classList.remove("dragover");
    createPanel?.classList.remove("dragover");
  }
}
function handleCoverDrop(e) {
  e.preventDefault();
  e.stopPropagation();
  dropzone.classList.remove("dragover");
  createPanel?.classList.remove("dragover");
  const songRaw = e.dataTransfer?.getData(SONG_DRAG_TYPE);
  const droppedSong = songRaw ? (() => { try { return JSON.parse(songRaw); } catch { return null; } })() : draggingSong;
  draggingSong = null;
  if (droppedSong?.id) {
    setReference(droppedSong, state.mode === "create" ? "create" : "cover");
    return;
  }
  const f = e.dataTransfer?.files?.[0];
  if (f) uploadAudioFile(f, true).catch((err) => showError(err.message));
}

if (createPanel) {
  createPanel.addEventListener("dragover", handleCoverDragOver);
  createPanel.addEventListener("dragleave", handleCoverDragLeave);
  createPanel.addEventListener("drop", handleCoverDrop);
}

// Pointer-based drag for library songs (works reliably in Tauri WebView2 & all browsers)
const songDrag = { song: null, startX: 0, startY: 0, active: false, ghost: null, suppressClickUntil: 0 };
function isPointInPanel(x, y) {
  if (!createPanel) return false;
  const r = createPanel.getBoundingClientRect();
  return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
}
function endSongPointerDrag(dropX, dropY, shouldDrop) {
  if (songDrag.ghost) { songDrag.ghost.remove(); songDrag.ghost = null; }
  dropzone.classList.remove("dragover");
  createPanel?.classList.remove("dragover");
  document.body.classList.remove("is-dragging-song");
  const { song, active } = songDrag;
  songDrag.song = null;
  songDrag.active = false;
  if (active) {
    songDrag.suppressClickUntil = Date.now() + 250;
    if (shouldDrop && song && isPointInPanel(dropX, dropY)) {
      setReference(song, state.mode === "create" ? "create" : "cover");
    }
  }
}
window.addEventListener("pointermove", (e) => {
  if (!songDrag.song) return;
  if (!songDrag.active) {
    if (Math.hypot(e.clientX - songDrag.startX, e.clientY - songDrag.startY) < 8) return;
    songDrag.active = true;
    document.body.classList.add("is-dragging-song");
    const ghost = document.createElement("div");
    ghost.className = "song-drag-ghost";
    ghost.textContent = `拖入翻唱：${songDrag.song.title || "未命名作品"}`;
    document.body.appendChild(ghost);
    songDrag.ghost = ghost;
  }
  if (songDrag.ghost) {
    songDrag.ghost.style.transform = `translate(${e.clientX + 14}px, ${e.clientY + 14}px)`;
  }
  const over = isPointInPanel(e.clientX, e.clientY);
  dropzone.classList.toggle("dragover", over);
  createPanel?.classList.toggle("dragover", over);
});
window.addEventListener("pointerup", (e) => {
  if (songDrag.song) endSongPointerDrag(e.clientX, e.clientY, true);
});
window.addEventListener("pointercancel", () => {
  if (songDrag.song) endSongPointerDrag(0, 0, false);
});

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
    row.onpointerdown = (e) => {
      if (e.button !== 0 || e.target.closest("button, a, input, select, .play-overlay")) return;
      songDrag.song = { id: s.id, title: s.title, seconds: s.seconds };
      songDrag.startX = e.clientX;
      songDrag.startY = e.clientY;
      songDrag.active = false;
    };
    row.onclick = () => {
      if (Date.now() < songDrag.suppressClickUntil) return;
      openDetail(s.id, false);
    };

    const coverWrap = document.createElement("div");
    coverWrap.className = "cover-wrap";
    const img = document.createElement("img");
    img.draggable = false;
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
    setReference({ id: song.id, title: song.title, seconds: song.seconds }, "cover");
  } else if (action === "custom-cover") {
    setReference({ id: song.id, title: song.title, seconds: song.seconds }, "create");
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
    syncRetakeVisibility();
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
    $("detail-cover-btn").onclick = () => setReference({ id, title: song.title, seconds: song.seconds }, "cover");
    if ($("detail-custom-cover-btn")) {
      $("detail-custom-cover-btn").onclick = () => setReference({ id, title: song.title, seconds: song.seconds }, "create");
    }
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

function buildGeneratePayload(info, mode, ref, override = null) {
  const model = activeModel(info);
  const whole = isWholeSongModel(model);
  const isYue2 = model === "yue2";
  const isStep10 = model === "ace-step-1.0";
  const hideTheory = isYue2 || isStep10 || model === "audiocpp";
  const outMode = document.querySelector('input[name="output_mode"]:checked')?.value || "both";
  const useRef = mode !== "inspire" && Boolean(ref);
  const lockCover = useRef && state.coverLockStyle;

  let captionVal = override?.caption ?? $("caption").value;
  if (useRef && !captionVal.trim()) {
    if (ref.origCaption) captionVal = ref.origCaption;
    else if (ref.direct || model === "ace-step-1.5") {
      captionVal = "Preserve the original arrangement, instrumentation, mood, and vocal style of the reference song.";
    }
  }
  const lyricsVal = override?.lyrics ?? $("lyrics").value;

  const payload = {
    caption: captionVal,
    lyrics: lyricsVal,
    streaming: supportsStreaming(info) && $("streaming").checked,
    abc: whole ? false : outMode !== "audio",
    music: whole ? true : outMode !== "score",
    workspace: state.workspace || "default",
    batch: Math.max(1, Math.min(8, Number($("batch").value) || 1)),
  };

  const langVal = override?.language ?? ($("language").value || (lockCover ? ref.origLanguage : ""));
  if (langVal) payload.language = langVal;
  if ($("duration").value) payload.duration = Number($("duration").value);
  if ($("max_duration").value) payload.max_duration = Number($("max_duration").value);
  const seedVal = Number($("seed").value);
  if ($("seed").value !== "" && Number.isFinite(seedVal) && seedVal >= 0) payload.seed = seedVal;

  if (!hideTheory) {
    const bpmVal = override?.bpm ?? ($("bpm").value ? Number($("bpm").value) : (lockCover && ref.origBpm ? Number(ref.origBpm) : null));
    const keyVal = override?.keyscale ?? ($("keyscale").value.trim() || (lockCover ? ref.origKeyscale : ""));
    const tsVal = $("timesignature").value.trim() || (lockCover ? ref.origTimesig : "");
    if (bpmVal) payload.bpm = bpmVal;
    if (keyVal) payload.keyscale = keyVal;
    if (tsVal) payload.timesignature = tsVal;
  }

  if (isYue2) {
    let cot = document.querySelector('input[name="yue2_cot"]:checked')?.value || "full";
    if (useRef && cot === "off") cot = "melody";
    payload.yue2_cot = cot;
  }

  if (!whole) {
    payload.concurrency = Math.max(1, Math.min(4, Number($("concurrency").value) || 1));
    payload.sampler = $("sampler").value || "midpoint";
    payload.steps = Number($("steps").value) || 16;
    payload.cfg_scale = Number($("cfg_scale").value) || 1;
    payload.redo = Number($("redo").value) || 16;
    payload.score_batch = Number($("score_batch").value) || 4;
    const planCap = $("plan_caption").value.trim() || (lockCover ? ref.origPlanCaption : "");
    if (planCap) payload.plan_caption = planCap;
    if ($("plan_caption_prompt").checked) payload.plan_caption_prompt = true;

    const samp = {};
    document.querySelectorAll("[data-samp]").forEach((el) => {
      if (el.value === "") return;
      const [stage, key] = el.dataset.samp.split(".");
      samp[stage] ??= {};
      samp[stage][key] = Number(el.value);
    });
    if (Object.keys(samp).length) payload.sampling = samp;
  }

  if (useRef) {
    if (ref.direct || model === "ace-step-1.5") {
      payload.reference_id = ref.id;
      payload.abc = false;
      payload.music = true;
    } else if (ref.abc) {
      payload.score = ref.abc;
      payload.abc = true;
      payload.music = true;
      const shift = $("ref-shift").value;
      const amt = Number(shift.slice(1)) || 0;
      if (shift[0] === "o" && amt) payload.score_octaves = amt;
      if (shift[0] === "s" && amt) payload.score_semitones = amt;
      if (!payload.duration && ref.seconds) {
        payload.duration = isYue2
          ? Math.min(360, Math.max(1, Math.ceil(ref.seconds)))
          : Math.round(ref.seconds * 100) / 100;
      }
    }
  }
  return payload;
}

$("btn-generate").onclick = async () => {
  showError("");
  const model = activeModel();
  const genToken = ++state.pendingGenToken;
  let inspireOverride = null;

  if (state.mode === "inspire") {
    const idea = ($("inspire-prompt").value || "").trim();
    if (!idea) {
      showError("请先描述你想创作的音乐灵感（或按 Tab 采纳示例）");
      $("inspire-prompt").focus();
      return;
    }
    const hasLlm = Boolean(state.llmConfig?.activeProfileId);
    if (!hasLlm && !state.inspireInst) {
      showError("未配置 AI 写词模型：请点输入框右下角「未配置 AI 写词」添加本地 Ollama / API，或点左下角钢琴图标直接生成纯音乐");
      return;
    }
    setRunningUI(true);
    if (hasLlm) {
      try {
        let expanded = state.inspireExpanded?.text === idea ? state.inspireExpanded.data : null;
        if (!expanded) {
          setProgress("AI 正在构思歌词与风格...", null, null, "");
          expanded = await api("/api/studio/llm/inspire", {
            prompt: idea,
            instrumental: state.inspireInst,
          });
        }
        if (genToken !== state.pendingGenToken || !state.isRunning) return;
        inspireOverride = expanded;
        $("caption").value = expanded.caption || idea;
        $("lyrics").value = expanded.lyrics || (state.inspireInst ? "[Instrumental]" : "");
        syncStyleChips();
      } catch (err) {
        if (genToken === state.pendingGenToken) {
          setRunningUI(false);
          showError(err.message);
        }
        return;
      }
    } else {
      inspireOverride = { caption: idea, lyrics: "[Instrumental]" };
    }
  } else {
    setRunningUI(true);
  }

  const needsRef = state.mode === "cover" || (state.mode === "create" && Boolean(state.reference));
  if (needsRef) {
    if (!supportsReference(model)) {
      setRunningUI(false);
      showError(`${MODEL_LABELS[model] || model} 不支持翻唱参考音频`);
      return;
    }
    const ref = state.reference;
    if (!ref) {
      setRunningUI(false);
      showError("请先上传参考音频或从作品库拖入/点击「原风翻唱」");
      return;
    }
    const direct = Boolean(ref.direct || model === "ace-step-1.5");
    try {
      if (ref.status === "uploading" && ref.readyPromise) {
        setProgress("正在上传参考音频...", null, null, "");
        await ref.readyPromise;
      }
      if (!direct && !ref.abc) {
        if (ref.status === "scoring" && ref.scorePromise) {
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
    const refReady = direct ? Boolean(ref.id) : Boolean(ref.abc);
    if (genToken !== state.pendingGenToken || !state.isRunning || state.reference !== ref || !refReady) {
      if (genToken === state.pendingGenToken && state.isRunning) {
        setRunningUI(false);
        if (!refReady) showError(direct ? "参考音频尚未上传完成" : "扒谱未完成，请重新选择参考音频");
      }
      return;
    }
  }

  const payload = buildGeneratePayload(state.modelInfo, state.mode, needsRef ? state.reference : null, inspireOverride);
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
  if (typeof refMelodyEditor !== "undefined" && refMelodyEditor) refMelodyEditor.stop();
  if (typeof scoreMelodyEditor !== "undefined" && scoreMelodyEditor) scoreMelodyEditor.stop();
  if (typeof stopPickPreview === "function") stopPickPreview();
  if (typeof stopRecorderStream === "function") stopRecorderStream();
  if (typeof stopKbRecorder === "function") stopKbRecorder();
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

$("btn-prompt-save").onclick = async () => {
  const cap = $("caption").value.trim() || (state.mode === "inspire" ? ($("inspire-prompt").value || "").trim() : "");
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
  if (isWholeSongModel() || (state.mode === "cover" && state.reference)) return;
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

// --- Rail: Status Popover, Wake, LoRA, Unified Settings ---
function setStatusPopoverOpen(open) {
  const pop = $("status-popover");
  const btn = $("btn-status-pill");
  if (open) {
    const r = btn.getBoundingClientRect();
    pop.style.left = `${Math.max(12, r.left)}px`;
    pop.style.bottom = `${window.innerHeight - r.top + 8}px`;
  }
  pop.classList.toggle("open", open);
  btn.setAttribute("aria-expanded", String(open));
}
$("btn-status-pill").onclick = (e) => {
  e.stopPropagation();
  setStatusPopoverOpen(!$("status-popover").classList.contains("open"));
};
document.addEventListener("click", (e) => {
  const pop = $("status-popover");
  if (pop.classList.contains("open") && !pop.contains(e.target) && !$("btn-status-pill").contains(e.target)) {
    setStatusPopoverOpen(false);
  }
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && $("status-popover").classList.contains("open")) {
    setStatusPopoverOpen(false);
  }
});

$("btn-wake-model").onclick = async () => {
  try {
    await api("/api/model/wake", {});
    refreshStatus();
  } catch (err) { showError(err.message); }
};
$("btn-runtime-wake").onclick = () => $("btn-wake-model").click();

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

const LAUNCH_SWITCH_LABELS = {
  low_vram: "低显存模式",
  split_vocab: "词表拆分",
  decoder_half: "半精度解码器",
};
let launchPlanCache = null;

function pickPrimaryGpu(gpus = []) {
  return gpus.find((g) => ["nvidia", "apple", "amd", "musa"].includes(g.vendor)) || gpus[0] || null;
}
function selectedSettingsModel() {
  return document.querySelector('input[name="cfg-model"]:checked')?.value || "flash";
}
function selectedLaunchMode() {
  return document.querySelector('input[name="cfg-launch-mode"]:checked')?.value || "auto";
}
function fillManualFields(choices) {
  $("cfg-precision").value = choices.precision ?? "";
  $("cfg-staged").value = String(Boolean(choices.staged));
  $("cfg-low-vram").checked = Boolean(choices.low_vram);
  $("cfg-split-vocab").checked = Boolean(choices.split_vocab);
  $("cfg-decoder-half").checked = Boolean(choices.decoder_half);
  $("cfg-audio-vram").value = choices.audio_vram_gib ?? "";
  $("cfg-gpu-util").value = choices.gpu_memory_utilization ?? "";
  $("cfg-kv-mib").value = choices.kv_cache_memory_bytes ? String(choices.kv_cache_memory_bytes / (1024 * 1024)) : "";
  $("cfg-audio-vram").disabled = !$("cfg-low-vram").checked;
}
function syncLaunchModeUI() {
  const isManual = selectedLaunchMode() === "manual";
  if (!isManual && launchPlanCache?.recommended) {
    fillManualFields({
      ...launchPlanCache.recommended,
      precision: "",
      gpu_memory_utilization: null,
      kv_cache_memory_bytes: null,
    });
  }
  $("cfg-manual-fieldset").disabled = !isManual;
  if (isManual) $("cfg-audio-vram").disabled = !$("cfg-low-vram").checked;
}
function syncModelSectionUI() {
  const model = selectedSettingsModel();
  $("cfg-step15-box").hidden = model !== "ace-step-1.5";
  $("cfg-flash-box").hidden = model !== "flash";
}

function renderRuntimeSummary(info, launch) {
  const gpu = pickPrimaryGpu(launch?.hardware?.gpus);
  const appliedPrec = (launch?.applied?.precision || info?.flash_precision || "").toUpperCase();
  const modelName = MODEL_LABELS[info?.model || launch?.model || "flash"] || info?.model || "V1 Flash";
  $("runtime-summary").textContent = [gpu?.name, appliedPrec || modelName].filter(Boolean).join(" · ") || "—";
  $("runtime-info").textContent = [
    `状态: ${info?.readiness || "—"}`,
    `模型: ${modelName}${info?.flash_precision ? ` (${info.flash_precision})` : ""}`,
    info?.loop_depth ? `循环: ×${info.loop_depth}` : null,
    `设备: ${info?.audio_device || "—"}`,
    info?.lora?.name ? `LoRA: ${info.lora.name} × ${info.lora.scale}` : null,
  ].filter(Boolean).join(" · ");
}

async function refreshRuntimeInfo() {
  try {
    const info = await api("/api/info");
    renderRuntimeSummary(info, launchPlanCache);
  } catch (err) {
    $("runtime-info").textContent = err.message;
  }
}
$("btn-runtime-refresh").onclick = refreshRuntimeInfo;

function renderInstalledBadges(installed) {
  const map = {
    flash: Boolean(installed?.flash),
    yue2: Boolean(installed?.yue2),
    "ace-step-1.5": Array.isArray(installed?.step15) && installed.step15.length > 0,
    "ace-step-1.0": Boolean(installed?.step10),
  };
  for (const el of document.querySelectorAll("[data-installed-badge]")) {
    const ok = map[el.dataset.installedBadge];
    el.textContent = ok ? "已安装" : "未安装";
    el.classList.toggle("ok", ok);
  }
}

function buildLaunchPayload() {
  if (!launchPlanCache) return undefined;
  const depthEl = $("cfg-loop-depth");
  const loop_depth = depthEl.disabled ? launchPlanCache.saved?.loop_depth : Number(depthEl.value);
  const shared = { ...(loop_depth ? { loop_depth } : {}) };
  const modelLocked = launchPlanCache.model_source === "cli";
  const model = selectedSettingsModel();

  if (!modelLocked && model) {
    shared.model = model;
    if (model === "yue2" || model === "ace-step-1.0") {
      return { mode: "auto", ...(launchPlanCache.saved || {}), ...shared };
    }
    if (model === "ace-step-1.5") {
      const size = $("cfg-step-size").value;
      const variant = $("cfg-step-variant").value;
      return {
        mode: "auto",
        ...(launchPlanCache.saved || {}),
        ...shared,
        step_lm: $("cfg-step-lm").value,
        step_vae: $("cfg-step-vae").value,
        step_dit: (size === "4B" ? "xl-" : "") + variant,
      };
    }
  }

  if (!launchPlanCache.recommended) {
    return { ...(launchPlanCache.saved || {}), mode: launchPlanCache.mode || "auto", ...shared };
  }
  const chosen = selectedLaunchMode();
  if (chosen !== "manual") return { mode: chosen, ...shared };

  const manual = { mode: "manual", ...shared, staged: $("cfg-staged").value === "true" };
  for (const key of ["with_drafter", "compile_audio"]) {
    if (typeof launchPlanCache.saved?.[key] === "boolean") manual[key] = launchPlanCache.saved[key];
  }
  if (launchPlanCache.recommended.runtime === "mlx") return manual;

  const precision = $("cfg-precision").value;
  const budget = Number($("cfg-audio-vram").value);
  const share = Number($("cfg-gpu-util").value);
  const cache = Number($("cfg-kv-mib").value);
  return {
    ...manual,
    ...(precision ? { precision } : {}),
    low_vram: $("cfg-low-vram").checked,
    split_vocab: $("cfg-split-vocab").checked,
    decoder_half: $("cfg-decoder-half").checked,
    ...($("cfg-low-vram").checked && budget > 0 ? { audio_vram_gib: budget } : {}),
    ...(share > 0 ? { gpu_memory_utilization: share } : {}),
    ...(cache > 0 ? { kv_cache_memory_bytes: Math.round(cache * 1024 * 1024) } : {}),
  };
}

function waitForServiceRestart() {
  const timer = setInterval(async () => {
    try {
      const res = await fetch("/api/settings");
      if (!res.ok) return;
      const data = await res.json();
      if (!data?.models) return;
      clearInterval(timer);
      window.location.reload();
    } catch { /* service restarting */ }
  }, 1500);
}

async function openSettingsModal(expandLlm = false) {
  openModal("modal-settings");
  $("settings-status").textContent = "";
  $("btn-settings-save").disabled = false;
  if ($("llm-settings-details")) $("llm-settings-details").open = Boolean(expandLlm);
  loadLlmConfig();
  try {
    const [cfg, launch, info, installed] = await Promise.all([
      api("/api/settings"),
      api("/api/launch"),
      api("/api/info").catch(() => null),
      api("/api/models/installed").catch(() => null),
    ]);
    launchPlanCache = launch;
    renderRuntimeSummary(info, launch);
    renderInstalledBadges(installed);

    $("cfg-models-dir").value = cfg.models || "";
    $("cfg-audio-dir").value = cfg.audio || "";

    const curModel = launch.model || "flash";
    const modelLocked = launch.model_source === "cli";
    for (const radio of document.querySelectorAll('input[name="cfg-model"]')) {
      radio.checked = radio.value === curModel;
      radio.disabled = modelLocked;
    }
    const dit = launch.step_dit || launch.saved?.step_dit || "xl-sft";
    $("cfg-step-lm").value = launch.step_lm || launch.saved?.step_lm || "4B";
    $("cfg-step-vae").value = launch.step_vae || launch.saved?.step_vae || "official";
    $("cfg-step-size").value = dit.startsWith("xl-") ? "4B" : "2B";
    $("cfg-step-variant").value = dit.endsWith("turbo") ? "turbo" : "sft";
    for (const el of $("cfg-step15-box").querySelectorAll("select")) el.disabled = modelLocked;
    $("cfg-model-hint").textContent = modelLocked
      ? "当前以命令行参数固定了模型，需修改启动参数后切换。"
      : "Flash：综合首选，风格均衡、指令遵循强。YuE2：中文流行首选。";

    $("cfg-loop-depth").value = String(launch.loop_depth ?? 2);
    $("cfg-loop-depth").disabled = ["cli", "env"].includes(launch.loop_depth_source);

    const plan = launch.recommended;
    const gpu = pickPrimaryGpu(launch.hardware?.gpus);
    $("cfg-gpu-line").textContent = gpu?.total_bytes
      ? `${gpu.name} · ${(gpu.total_bytes / 1024 ** 3).toFixed(1)} GiB`
      : (gpu?.name || "");

    const hasRec = Boolean(plan);
    $("cfg-launch-modes").hidden = !hasRec;
    $("cfg-manual-fieldset").hidden = !hasRec;

    if (plan) {
      const mlx = plan.runtime === "mlx";
      const recParts = [
        ...(mlx ? [] : [String(plan.precision || "").toUpperCase()]),
        plan.staged ? "分阶段" : "流式",
        ...Object.entries(LAUNCH_SWITCH_LABELS).filter(([k]) => plan[k]).map(([, label]) => label),
      ].filter(Boolean);
      $("cfg-recommended-summary").textContent = recParts.join(" · ");
      $("cfg-precision").options[0].textContent = plan.precision
        ? `推荐 (${String(plan.precision).toUpperCase()})`
        : "推荐";
      $("cfg-gpu-util").placeholder = plan.gpu_memory_utilization ? String(plan.gpu_memory_utilization) : "推荐";
      $("cfg-kv-mib").placeholder = plan.kv_cache_memory_bytes ? String(plan.kv_cache_memory_bytes / (1024 * 1024)) : "推荐";

      $("cfg-precision-wrap").hidden = mlx;
      $("cfg-low-vram-wrap").hidden = mlx;
      $("cfg-audio-vram-row").hidden = mlx;
      $("cfg-vllm-row").hidden = mlx;

      const mode = launch.mode === "manual" ? "manual" : "auto";
      document.querySelector(`input[name="cfg-launch-mode"][value="${mode}"]`).checked = true;
      const saved = launch.saved || {};
      fillManualFields(mode === "manual"
        ? {
            ...plan,
            ...saved,
            precision: saved.precision ?? "",
            gpu_memory_utilization: saved.gpu_memory_utilization ?? "",
            kv_cache_memory_bytes: saved.kv_cache_memory_bytes ?? null,
          }
        : { ...plan, precision: "", gpu_memory_utilization: null, kv_cache_memory_bytes: null });
      syncLaunchModeUI();
    }
    syncModelSectionUI();
  } catch (err) {
    $("settings-status").textContent = err.message;
  }
}

$("btn-settings-open").onclick = openSettingsModal;
$("model-pill").onclick = openSettingsModal;
for (const radio of document.querySelectorAll('input[name="cfg-model"]')) {
  radio.onchange = syncModelSectionUI;
}
for (const radio of document.querySelectorAll('input[name="cfg-launch-mode"]')) {
  radio.onchange = syncLaunchModeUI;
}
$("cfg-low-vram").onchange = () => {
  $("cfg-audio-vram").disabled = !$("cfg-low-vram").checked;
};

$("btn-settings-save").onclick = async () => {
  if (selectedSettingsModel() === "flash" && selectedLaunchMode() === "manual" && !$("cfg-vllm-row").hidden) {
    for (const el of [$("cfg-gpu-util"), $("cfg-kv-mib")]) {
      if (!el.reportValidity()) return;
    }
  }
  const launch = buildLaunchPayload();
  if (launch) {
    delete launch.lora;
    delete launch.lora_scale;
  }
  try {
    await api("/api/settings", {
      models: $("cfg-models-dir").value.trim(),
      audio: $("cfg-audio-dir").value.trim(),
      launch,
    });
    $("btn-settings-save").disabled = true;
    $("settings-status").textContent = "配置已保存，正在重启服务，恢复后将自动刷新页面...";
    waitForServiceRestart();
  } catch (err) {
    $("settings-status").textContent = err.message;
  }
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

let refMelodyEditor = null;
let scoreMelodyEditor = null;

function getRefMelodyEditor() {
  if (!refMelodyEditor) {
    refMelodyEditor = new MelodyEditor($("ref-melody-host"), {
      onClose: () => closeAllModals(),
      onToggleFullscreen: () => $("melody-modal-card")?.classList.toggle("fullscreen"),
      onDone: (newAbc, model) => {
        if (state.reference) {
          state.reference.abc = newAbc;
          state.reference.melodyEdited = true;
          const sec = Math.round(state.reference.seconds || 0);
          $("ref-status").textContent = `已编辑旋律 (${model.bpm} BPM · ${model.meter})${sec ? ` · ${sec}s` : ""}`;
          renderRefCardVisuals(state.reference);
        }
        closeAllModals();
      },
    });
  }
  return refMelodyEditor;
}

function getScoreMelodyEditor() {
  if (!scoreMelodyEditor) {
    scoreMelodyEditor = new MelodyEditor($("score-melody-host"), {
      embedded: true,
      onChange: (newAbc) => {
        $("abc-source").value = newAbc;
      },
      onDone: (newAbc) => {
        $("abc-source").value = newAbc;
        getScoreEngine().update(newAbc, true, true);
        if (scoreView === "sheet") drawSheetView();
      },
    });
  }
  return scoreMelodyEditor;
}

$("btn-ref-edit-melody").onclick = () => {
  const ref = state.reference;
  if (!ref || ref.direct || !ref.abc) return;
  openModal("modal-melody");
  const ed = getRefMelodyEditor();
  ed.loadAbc(ref.abc, ref.title || "编辑旋律");
  requestAnimationFrame(() => ed.resize());
};

function setScoreView(v) {
  scoreView = v;
  $("score-modal-card")?.classList.toggle("sheet-only", v === "sheet");
  document.querySelectorAll("[data-sview]").forEach((b) => b.classList.toggle("active", b.dataset.sview === v));
  $("roll-view").hidden = v !== "roll";
  $("sheet-view").hidden = v !== "sheet";
  $("source-view").hidden = v !== "source";
  if (v === "roll") {
    const ed = getScoreMelodyEditor();
    ed.loadAbc($("abc-source").value || "", $("sheet-paper-title")?.textContent || "查看乐谱");
    requestAnimationFrame(() => ed.resize());
  } else if (scoreMelodyEditor) {
    scoreMelodyEditor.stop();
  }
  if (v === "sheet") drawSheetView();
}
document.querySelectorAll("[data-sview]").forEach((b) => { b.onclick = () => setScoreView(b.dataset.sview); });
$("btn-sheet-to-roll").onclick = () => setScoreView("roll");

$("btn-score-full").onclick = () => {
  $("score-modal-card").classList.toggle("fullscreen");
  if (scoreView === "roll" && scoreMelodyEditor) setTimeout(() => scoreMelodyEditor.resize(), 40);
};

$("btn-score-play").onclick = () => {
  if (scoreView === "roll") {
    getScoreMelodyEditor().togglePlay();
    return;
  }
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
  if (scoreView === "roll") getScoreMelodyEditor().loadAbc(abc, $("sheet-paper-title")?.textContent || "");
  if (scoreView === "sheet") drawSheetView();
};
async function parseScoreFileToAbc(file) {
  const name = (file.name || "乐谱").replace(/\.[^.]+$/, "");
  const lower = (file.name || "").toLowerCase();
  if (lower.endsWith(".mid") || lower.endsWith(".midi")) {
    return parseMidiToAbc(await file.arrayBuffer(), name);
  }
  if (lower.endsWith(".mxl")) {
    const res = await fetch("/api/studio/extract-mxl", {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream" },
      body: await file.arrayBuffer(),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "MXL 解压失败");
    return parseMusicXmlToAbc(data.xml, name);
  }
  if (lower.endsWith(".xml") || lower.endsWith(".musicxml")) {
    return parseMusicXmlToAbc(await file.text(), name);
  }
  return await file.text();
}

const MEDIA_THEMES = ["自拍", "旅途瞬间", "深夜街景", "宠物日常", "夕阳风景"];
let mediaThemeIdx = 0;

function openMediaSongModal() {
  mediaThemeIdx = (mediaThemeIdx + 1) % MEDIA_THEMES.length;
  if ($("media-theme-word")) $("media-theme-word").textContent = MEDIA_THEMES[mediaThemeIdx];
  if ($("media-upload-status")) $("media-upload-status").textContent = "把视频或图片拖到这里";
  openModal("modal-media-song");
}

function imageFileToDataUrl(file, maxSide = 1024) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      const scale = Math.min(1, maxSide / Math.max(img.width || 1, img.height || 1));
      const c = document.createElement("canvas");
      c.width = Math.max(1, Math.round(img.width * scale));
      c.height = Math.max(1, Math.round(img.height * scale));
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      resolve(c.toDataURL("image/jpeg", 0.85));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error(`无法读取图片：${file.name}`)); };
    img.src = url;
  });
}

function videoFileToKeyframes(file, maxFrames = 3) {
  return new Promise((resolve, reject) => {
    const v = document.createElement("video");
    v.muted = true;
    v.playsInline = true;
    const url = URL.createObjectURL(file);
    v.onloadedmetadata = async () => {
      const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : 1;
      const ratios = maxFrames === 1 ? [0.2] : [0.15, 0.5, 0.85].slice(0, maxFrames);
      const frames = [];
      for (const r of ratios) {
        await new Promise((resSeek) => {
          v.onseeked = () => resSeek();
          v.currentTime = Math.min(dur - 0.05, Math.max(0, dur * r));
        });
        const scale = Math.min(1, 960 / Math.max(v.videoWidth || 640, v.videoHeight || 360));
        const c = document.createElement("canvas");
        c.width = Math.max(1, Math.round((v.videoWidth || 640) * scale));
        c.height = Math.max(1, Math.round((v.videoHeight || 360) * scale));
        c.getContext("2d").drawImage(v, 0, 0, c.width, c.height);
        frames.push(c.toDataURL("image/jpeg", 0.82));
      }
      URL.revokeObjectURL(url);
      resolve(frames);
    };
    v.onerror = () => { URL.revokeObjectURL(url); reject(new Error(`无法读取视频：${file.name}`)); };
    v.src = url;
  });
}

async function handleMediaUploadFiles(fileList) {
  const files = Array.from(fileList || []).slice(0, 4);
  if (!files.length) return;
  const statusEl = $("media-upload-status");
  try {
    showError("");
    if (statusEl) statusEl.textContent = "正在提取画面并请求视觉 LLM 创作...";
    const images = [];
    for (const f of files) {
      if (f.type.startsWith("video/")) {
        const frames = await videoFileToKeyframes(f, files.length === 1 ? 3 : 1);
        images.push(...frames);
      } else if (f.type.startsWith("image/")) {
        images.push(await imageFileToDataUrl(f));
      }
    }
    if (!images.length) throw new Error("请选择图片或视频文件");
    const res = await api("/api/studio/llm/analyze-media", {
      images: images.slice(0, 4),
      hint: $("media-theme-word")?.textContent || "",
    });
    closeAllModals();
    if (state.mode === "inspire" && $("inspire-prompt")) {
      $("inspire-prompt").value = res.prompt || `${res.title ? `《${res.title}》：` : ""}${res.caption || ""}`;
      syncInspireHint();
    }
    if (res.caption && $("caption")) { $("caption").value = res.caption; syncStyleChips(); }
    if (res.lyrics && $("lyrics")) $("lyrics").value = res.lyrics;
    if (res.language && $("language")) $("language").value = res.language;
    if (res.bpm && $("bpm")) $("bpm").value = String(res.bpm);
    if (state.mode !== "inspire") $("caption")?.focus();
    else $("inspire-prompt")?.focus();
  } catch (err) {
    if (statusEl) statusEl.textContent = "把视频或图片拖到这里";
    showError(err.message);
  }
}

if ($("media-upload-dropzone")) {
  const dz = $("media-upload-dropzone");
  dz.onclick = () => $("media-upload-input")?.click();
  dz.ondragover = (e) => { e.preventDefault(); dz.classList.add("dragover"); };
  dz.ondragleave = () => dz.classList.remove("dragover");
  dz.ondrop = (e) => {
    e.preventDefault();
    dz.classList.remove("dragover");
    handleMediaUploadFiles(e.dataTransfer?.files);
  };
}
if ($("media-upload-input")) {
  $("media-upload-input").onchange = (e) => {
    const files = e.target.files;
    handleMediaUploadFiles(files);
    e.target.value = "";
  };
}

if ($("btn-ref-mashup")) {
  $("btn-ref-mashup").onclick = () => {
    const initial = state.mashupRefs?.length
      ? state.mashupRefs.map((s) => s.id)
      : (state.reference?.id && !String(state.reference.id).startsWith("kb-") && !String(state.reference.id).startsWith("score-") && !String(state.reference.id).startsWith("sw-") ? [state.reference.id] : []);
    openPickSongModal("mashup", initial.slice(0, 2));
  };
}

function splitAbcBars(abcText) {
  const lines = String(abcText || "").split(/\r?\n/);
  const headers = [];
  const bodyLines = [];
  for (const l of lines) {
    if (/^[A-Za-z]:/.test(l.trim())) headers.push(l);
    else if (!l.trim().startsWith("%") && !l.trim().startsWith("w:")) bodyLines.push(l);
  }
  const bars = bodyLines.join(" ").replace(/\|\]|\|\||:\||\|:/g, "|").split("|").map((b) => b.trim()).filter(Boolean);
  return { headers, bars };
}

function mergeAbcMashup(abcA, abcB, title = "混搭作品") {
  const a = splitAbcBars(abcA);
  const b = splitAbcBars(abcB);
  const baseHeaders = (a.headers.length ? a.headers : b.headers).filter((h) => !h.startsWith("T:") && !h.startsWith("X:"));
  const outBars = [];
  const maxBars = Math.max(a.bars.length, b.bars.length, 4);
  for (let i = 0; i < maxBars; i += 4) {
    const slice = (i / 4) % 2 === 0
      ? a.bars.slice(i, i + 4)
      : b.bars.slice(i, i + 4);
    if (slice.length) outBars.push(...slice);
  }
  const lines = [];
  for (let i = 0; i < outBars.length; i += 4) {
    lines.push(outBars.slice(i, i + 4).join(" | ") + (i + 4 >= outBars.length ? " |]" : " |"));
  }
  return [`X:1`, `T:${title}`, ...(baseHeaders.length ? baseHeaders : ["M:4/4", "L:1/8", "Q:1/4=120", "K:C"]), ...lines].join("\n");
}

function mergeLyricsMashup(lyrA, lyrB) {
  const aLines = String(lyrA || "").trim().split(/\r?\n/).filter(Boolean);
  const bLines = String(lyrB || "").trim().split(/\r?\n/).filter(Boolean);
  if (!aLines.length && !bLines.length) return "";
  const midA = Math.ceil(aLines.length / 2);
  const midB = Math.ceil(bLines.length / 2);
  return [
    "[Verse 1]",
    ...aLines.slice(0, midA),
    "[Chorus]",
    ...bLines.slice(0, midB),
    "[Verse 2]",
    ...aLines.slice(midA),
    "[Outro]",
    ...bLines.slice(midB),
  ].filter(Boolean).join("\n");
}

function renderMashupChips() {
  const row = $("mashup-chips-row");
  if (!row) return;
  const refs = state.mashupRefs || [];
  row.hidden = !refs.length;
  if ($("ref-mode-label")) $("ref-mode-label").textContent = refs.length ? "音频 · 混搭" : "音频 · 翻唱";
  row.innerHTML = "";
  refs.forEach((s) => {
    const chip = document.createElement("span");
    chip.className = "mashup-chip";
    chip.textContent = s.title || "未命名";
    row.appendChild(chip);
  });
}

async function applyMashupSelection(picked) {
  if (!picked || picked.length < 2) return;
  const [sA, sB] = picked;
  state.mashupRefs = [sA, sB];
  const wasInspire = state.mode === "inspire";
  if (!wasInspire) setMode("create");
  else {
    if ($("inspire-prompt") && !$("inspire-prompt").value.trim()) {
      $("inspire-prompt").value = "把这两首歌混搭成一首流畅自然的新歌，取各自最抓耳的段落自然衔接。";
      syncInspireHint();
    }
    setMode("create");
  }

  const title = `混搭：${sA.title || "歌曲A"} × ${sB.title || "歌曲B"}`;
  state.reference = { id: sA.id, title, abc: null, status: "scoring", direct: false };
  $("cover-section").hidden = false;
  $("cover-dropzone").hidden = true;
  $("ref-active").hidden = false;
  $("ref-title").textContent = title;
  $("ref-status").textContent = "正在为两首歌曲扒谱并合并混搭乐谱...";
  $("ref-shift-row").hidden = true;
  renderMashupChips();
  showError("");

  try {
    const [scoreA, scoreB, detA, detB] = await Promise.all([
      api(`/api/sessions/${sA.id}/score`, {}),
      api(`/api/sessions/${sB.id}/score`, {}),
      api(`/api/sessions/${sA.id}`).catch(() => null),
      api(`/api/sessions/${sB.id}`).catch(() => null),
    ]);
    const mergedAbc = mergeAbcMashup(scoreA.abc, scoreB.abc, title);
    state.reference.abc = mergedAbc;
    state.reference.status = "ready";
    state.reference.seconds = Math.max(scoreA.seconds || 0, scoreB.seconds || 0) || 60;
    $("ref-status").textContent = "混搭乐谱就绪（段落交替融合，可进入旋律编辑微调）";
    $("ref-shift-row").hidden = false;
    renderRefCardVisuals(state.reference);

    const lyrA = detA?.options?.lyrics || "";
    const lyrB = detB?.options?.lyrics || "";
    if ((lyrA || lyrB) && !$("lyrics").value.trim()) {
      $("lyrics").value = mergeLyricsMashup(lyrA, lyrB);
    }
    const capA = detA?.options?.caption || "";
    const capB = detB?.options?.caption || "";
    if ((capA || capB) && !$("caption").value.trim()) {
      $("caption").value = [capA, capB].filter(Boolean).join(", ");
      syncStyleChips();
    }
  } catch (err) {
    state.reference.status = "error";
    $("ref-status").textContent = "混搭扒谱失败";
    showError(err.message);
  }
}

// --- Songwriting Helper (Chords -> ABC & MelodyEditor) ---
const CHORD_NOTES = {
  C: [60, 64, 67], Cm: [60, 63, 67], Cmaj7: [60, 64, 67, 71],
  D: [62, 66, 69], Dm: [62, 65, 69], Dm7: [62, 65, 69, 72],
  E: [64, 68, 71], Em: [64, 67, 71], Em7: [64, 67, 71, 74],
  F: [65, 69, 72], Fm: [65, 68, 72], Fmaj7: [65, 69, 72, 76],
  G: [67, 71, 74], Gm: [67, 70, 74], G7: [67, 71, 74, 77],
  A: [69, 73, 76], Am: [69, 72, 76], Am7: [69, 72, 76, 79],
  Bdim: [71, 74, 77], Bb: [70, 74, 77],
};
const SW_POOLS = {
  pop: [["C", "G", "Am", "F"], ["C", "Am", "F", "G"], ["F", "G", "Em", "Am"]],
  energetic: [["Am", "F", "C", "G"], ["Em", "C", "G", "D"], ["Am", "G", "F", "G"]],
  epic: [["Am", "F", "G", "Em"], ["Dm", "Bb", "C", "Am"], ["Am", "C", "G", "F"]],
  lofi: [["Fmaj7", "Em7", "Dm7", "Cmaj7"], ["Dm7", "G7", "Cmaj7", "Am7"], ["Am7", "Dm7", "G7", "Cmaj7"]],
  romantic: [["Cmaj7", "Am7", "Fmaj7", "G7"], ["Fmaj7", "G", "Em7", "Am7"], ["C", "Em", "F", "G"]],
};
const swState = { mood: "pop", bars: 4, boldness: 1, chords: ["C", "G", "Am", "F"] };
const ALL_CHORD_NAMES = Object.keys(CHORD_NOTES);

function pickSwChords() {
  const pool = SW_POOLS[swState.mood] || SW_POOLS.pop;
  const base = pool[Math.floor(Math.random() * pool.length)];
  const out = [];
  for (let i = 0; i < swState.bars; i++) {
    let ch = base[i % base.length];
    if (swState.boldness === 2 && !ch.includes("7") && Math.random() > 0.45) {
      const cand = `${ch}7`;
      if (CHORD_NOTES[cand]) ch = cand;
    }
    out.push(ch);
  }
  swState.chords = out;
  renderSwChords();
}

function playSwChord(name, delaySec = 0, durSec = 0.75) {
  const ctx = ensureKbAudio();
  if (!ctx) return;
  const notes = CHORD_NOTES[name] || CHORD_NOTES.C;
  const t0 = ctx.currentTime + delaySec;
  for (const m of notes) {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.value = 440 * Math.pow(2, (m - 69) / 12);
    g.gain.setValueAtTime(0.001, t0);
    g.gain.exponentialRampToValueAtTime(0.11, t0 + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + durSec);
    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + durSec + 0.03);
  }
}

function swChordsToAbc() {
  const bars = swState.chords.map((name) => {
    const notes = CHORD_NOTES[name] || CHORD_NOTES.C;
    const root = kbMidiToAbc(notes[0]);
    const third = kbMidiToAbc(notes[1]);
    const fifth = kbMidiToAbc(notes[2]);
    return `"${name}"${root}2 ${third}2 ${fifth}2 ${third}2`;
  });
  return `X:1\nT:写歌助手和弦进行\nM:4/4\nL:1/8\nQ:1/4=110\nK:C\n${bars.join(" | ")} |]`;
}

function renderSwChords() {
  const wrap = $("sw-chord-slots");
  if (!wrap) return;
  wrap.innerHTML = "";
  swState.chords.forEach((ch, idx) => {
    const card = document.createElement("div");
    card.className = "sw-chord-card";
    card.onclick = () => playSwChord(ch);
    const nameEl = document.createElement("div");
    nameEl.className = "sw-chord-name";
    nameEl.textContent = ch;
    const acts = document.createElement("div");
    acts.className = "sw-chord-actions";
    const cycleBtn = document.createElement("button");
    cycleBtn.type = "button";
    cycleBtn.textContent = "切换";
    cycleBtn.onclick = (e) => {
      e.stopPropagation();
      const cur = ALL_CHORD_NAMES.indexOf(ch);
      swState.chords[idx] = ALL_CHORD_NAMES[(cur + 1) % ALL_CHORD_NAMES.length];
      renderSwChords();
      playSwChord(swState.chords[idx]);
    };
    acts.appendChild(cycleBtn);
    card.append(nameEl, acts);
    wrap.appendChild(card);
  });
}

function openSongwritingHelper() {
  renderSwChords();
  openModal("modal-songwriting-helper");
}

if ($("quick-songwriting")) $("quick-songwriting").onclick = openSongwritingHelper;
if ($("sw-mood-tags")) {
  $("sw-mood-tags").onclick = (e) => {
    const b = e.target.closest("[data-sw-mood]");
    if (!b) return;
    swState.mood = b.dataset.swMood;
    document.querySelectorAll("#sw-mood-tags .mini-tag").forEach((el) => el.classList.toggle("active", el === b));
    pickSwChords();
  };
}
if ($("sw-bars-tags")) {
  $("sw-bars-tags").onclick = (e) => {
    const b = e.target.closest("[data-sw-bars]");
    if (!b) return;
    swState.bars = Number(b.dataset.swBars) || 4;
    document.querySelectorAll("#sw-bars-tags .mini-tag").forEach((el) => el.classList.toggle("active", el === b));
    pickSwChords();
  };
}
if ($("sw-boldness")) {
  $("sw-boldness").oninput = (e) => { swState.boldness = Number(e.target.value) || 0; pickSwChords(); };
}
if ($("btn-sw-shuffle")) $("btn-sw-shuffle").onclick = pickSwChords;
if ($("btn-sw-play")) {
  $("btn-sw-play").onclick = () => {
    swState.chords.forEach((ch, i) => playSwChord(ch, i * 0.85, 0.78));
  };
}
function applySwChordsToRef(openEditor = false) {
  const abc = swChordsToAbc();
  closeAllModals();
  setMode("create");
  state.mashupRefs = [];
  state.reference = {
    id: `sw-${Date.now()}`,
    title: `和弦进行 (${swState.chords.join(" - ")})`,
    abc,
    seconds: swState.bars * 2,
    status: "ready",
    direct: false,
  };
  $("cover-section").hidden = false;
  $("cover-dropzone").hidden = true;
  $("ref-active").hidden = false;
  $("ref-title").textContent = state.reference.title;
  $("ref-status").textContent = `写歌助手和弦就绪 · ${swState.bars} 小节`;
  $("ref-shift-row").hidden = false;
  renderMashupChips();
  renderRefCardVisuals(state.reference);
  if (openEditor) {
    openModal("modal-melody");
    const ed = getRefMelodyEditor();
    ed.loadAbc(abc, state.reference.title);
    requestAnimationFrame(() => ed.resize());
  }
}
if ($("btn-sw-apply")) $("btn-sw-apply").onclick = () => applySwChordsToRef(false);
if ($("btn-sw-melody")) $("btn-sw-melody").onclick = () => applySwChordsToRef(true);

function openScoreUploadModal() {
  openModal("modal-score-upload");
}

async function handleScoreUploadFile(file) {
  if (!file) return;
  try {
    showError("");
    const abc = await parseScoreFileToAbc(file);
    closeAllModals();
    setMode("cover");
    state.reference = {
      id: `score-${Date.now()}`,
      title: file.name.replace(/\.[^.]+$/, "") || "乐谱翻唱",
      abc,
      status: "ready",
      direct: false,
    };
    $("cover-section").hidden = false;
    $("cover-dropzone").hidden = true;
    $("ref-active").hidden = false;
    $("ref-title").textContent = state.reference.title;
    $("ref-status").textContent = "已解析乐谱 (ABC)";
    $("ref-shift-row").hidden = false;
    renderRefCardVisuals(state.reference);
    if ($("inspire-prompt") && !$("inspire-prompt").value.trim()) {
      $("inspire-prompt").value = "把这份乐谱做成一首完整的歌，保留原有的旋律和歌词。";
      syncInspireHint();
    }
  } catch (err) {
    showError(err.message);
  }
}

if ($("score-upload-dropzone")) {
  const dz = $("score-upload-dropzone");
  dz.onclick = () => $("score-upload-input")?.click();
  dz.ondragover = (e) => { e.preventDefault(); dz.classList.add("dragover"); };
  dz.ondragleave = () => dz.classList.remove("dragover");
  dz.ondrop = (e) => {
    e.preventDefault();
    dz.classList.remove("dragover");
    handleScoreUploadFile(e.dataTransfer?.files?.[0]);
  };
}
if ($("score-upload-input")) {
  $("score-upload-input").onchange = (e) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    handleScoreUploadFile(f);
  };
}

$("btn-import-abc").onclick = () => $("abc-import-file").click();
$("abc-import-file").onchange = async (e) => {
  const f = e.target.files?.[0];
  e.target.value = "";
  if (!f) return;
  try {
    const txt = await parseScoreFileToAbc(f);
    $("abc-source").value = txt;
    getScoreEngine().update(txt, true, true);
    if (scoreView === "roll") getScoreMelodyEditor().loadAbc(txt, f.name);
    if (scoreView === "sheet") drawSheetView();
  } catch (err) {
    showError(err.message);
  }
};
$("btn-score-audio").onclick = async () => {
  const abc = $("abc-source").value.trim();
  if (!abc) return;
  closeAllModals();
  setMode("cover");
  state.reference = { id: state.activeId, title: ($("detail-title").value || "乐谱翻唱"), abc, status: "ready", direct: false };
  $("ref-title").textContent = state.reference.title;
  $("ref-status").textContent = "已载入自定义 ABC 乐谱";
  $("ref-active").hidden = false;
  $("cover-dropzone").hidden = true;
  $("ref-shift-row").hidden = false;
  renderRefCardVisuals(state.reference);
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

// --- Inspiration Box, Microphone Recorder & Full LLM Multi-Profile Settings ---
const INSPIRE_HINTS = [
  "一首葡萄牙语演唱的 bossa nova 情歌，在慵懒的午后",
  "一首苦乐参半的 city pop，关于一个结束得太早的夏天",
  "一首气势恢宏的国风史诗说唱，古筝二胡与重低音交织",
  "一首温柔治愈的中文民谣，雨夜街角咖啡馆里的吉他弹唱",
  "一首燃向日系摇滚动漫主题曲，疾走电吉他与热血女声",
  "一首微醺松弛的深夜 R&B，电钢琴与气声吟唱",
];
let inspireHintIdx = 0;

function syncInspireHint() {
  const ta = $("inspire-prompt");
  const hint = $("inspire-hint");
  if (!ta || !hint) return;
  hint.hidden = Boolean(ta.value.length);
  hint.classList.toggle("held", document.activeElement === ta);
  if ($("inspire-hint-text")) $("inspire-hint-text").textContent = INSPIRE_HINTS[inspireHintIdx % INSPIRE_HINTS.length];
}
if ($("inspire-prompt")) {
  $("inspire-prompt").addEventListener("input", syncInspireHint);
  $("inspire-prompt").addEventListener("focus", syncInspireHint);
  $("inspire-prompt").addEventListener("blur", syncInspireHint);
  $("inspire-prompt").addEventListener("keydown", (e) => {
    if (e.key === "Tab" && !$("inspire-prompt").value.trim()) {
      e.preventDefault();
      $("inspire-prompt").value = INSPIRE_HINTS[inspireHintIdx % INSPIRE_HINTS.length];
      syncInspireHint();
    }
  });
  setInterval(() => {
    if (state.mode === "inspire" && !$("inspire-prompt").value && document.activeElement !== $("inspire-prompt")) {
      inspireHintIdx = (inspireHintIdx + 1) % INSPIRE_HINTS.length;
      syncInspireHint();
    }
  }, 3200);
}

function syncInspireInstUI() {
  if ($("btn-inspire-inst")) $("btn-inspire-inst").classList.toggle("active", state.inspireInst);
}
if ($("btn-inspire-inst")) {
  $("btn-inspire-inst").onclick = () => {
    state.inspireInst = !state.inspireInst;
    syncInspireInstUI();
  };
}
if ($("btn-inspire-upload")) {
  $("btn-inspire-upload").onclick = (e) => {
    e.stopPropagation();
    const menu = $("inspire-add-menu");
    if (menu) menu.hidden = !menu.hidden;
  };
}
if ($("inspire-add-menu")) {
  $("inspire-add-menu").onclick = (e) => {
    const btn = e.target.closest("[data-inspire-add]");
    if (!btn) return;
    $("inspire-add-menu").hidden = true;
    const act = btn.dataset.inspireAdd;
    if (act === "library") openPickSongModal("cover");
    else if (act === "file") $("cover-file-input")?.click();
    else if (act === "score") openScoreUploadModal?.();
    else if (act === "media") openMediaSongModal?.();
  };
}
document.addEventListener("click", (e) => {
  if ($("inspire-add-menu") && !$("inspire-add-menu").hidden && !e.target.closest(".inspire-add-anchor")) {
    $("inspire-add-menu").hidden = true;
  }
});
if ($("btn-inspire-keyboard")) {
  $("btn-inspire-keyboard").onclick = () => openKeyboardModal();
}
if ($("inspire-llm-pill")) {
  $("inspire-llm-pill").onclick = () => runInspireLlmWrite();
  $("inspire-llm-pill").oncontextmenu = (e) => {
    e.preventDefault();
    openSettingsModal(true);
  };
}
if ($("inspire-chips")) {
  $("inspire-chips").onclick = (e) => {
    const btn = e.target.closest("[data-inspire-act]");
    if (!btn) return;
    const act = btn.dataset.inspireAct;
    if (act === "record") openRecordModal();
    else if (act === "keyboard") openKeyboardModal();
    else if (act === "cover") openPickSongModal("cover");
    else if (act === "mashup") openPickSongModal("mashup");
    else if (act === "media") openMediaSongModal?.();
    else if (act === "score") openScoreUploadModal?.();
  };
}

// --- LED Level Meter Helper ---
function initLedMeter(el, rows = 9) {
  if (!el || el.childElementCount) return;
  for (let i = 0; i < rows * 2; i++) {
    const cell = document.createElement("span");
    cell.className = "led-cell";
    el.appendChild(cell);
  }
}
function updateLedMeter(el, level01) {
  if (!el) return;
  initLedMeter(el);
  const cells = el.children;
  const rows = Math.floor(cells.length / 2);
  const lit = Math.round(Math.max(0, Math.min(1, level01)) * rows);
  for (let r = 0; r < rows; r++) {
    const fromBottom = rows - 1 - r;
    const on = fromBottom < lit;
    const peak = on && fromBottom >= rows - 2;
    for (let c = 0; c < 2; c++) {
      const cell = cells[r * 2 + c];
      cell.classList.toggle("on", on && !peak);
      cell.classList.toggle("peak", peak);
    }
  }
}

// --- Studio Microphone Recording Modal (Online parity) ---
const recState = {
  recorder: null, stream: null, chunks: [], blob: null, timer: null, startedAt: 0,
  audioCtx: null, analyser: null, monitorGain: null, monitorOn: false, rafId: null,
};

function stopRecorderStream() {
  if (recState.timer) { clearInterval(recState.timer); recState.timer = null; }
  if (recState.rafId) { cancelAnimationFrame(recState.rafId); recState.rafId = null; }
  if (recState.stream) { recState.stream.getTracks().forEach((t) => t.stop()); recState.stream = null; }
  if (recState.audioCtx) { recState.audioCtx.close().catch(() => {}); recState.audioCtx = null; }
  recState.analyser = null;
  recState.monitorGain = null;
  recState.recorder = null;
  $("btn-rec-toggle")?.classList.remove("recording");
  updateLedMeter($("rec-meter-l"), 0);
  updateLedMeter($("rec-meter-r"), 0);
}

async function populateMicDevices() {
  const sel = $("rec-device-select");
  if (!sel || !navigator.mediaDevices?.enumerateDevices) return;
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const mics = devices.filter((d) => d.kind === "audioinput");
    const prev = sel.value;
    sel.innerHTML = '<option value="">默认麦克风</option>';
    mics.forEach((d, i) => {
      const opt = document.createElement("option");
      opt.value = d.deviceId;
      opt.textContent = d.label || `输入 ${i + 1} · 麦克风`;
      sel.appendChild(opt);
    });
    if (prev && mics.some((m) => m.deviceId === prev)) sel.value = prev;
  } catch { /* ignore */ }
}

function resetRecordModalUI() {
  stopRecorderStream();
  recState.blob = null;
  recState.chunks = [];
  $("record-timer").hidden = true;
  $("record-timer").textContent = "00:00";
  $("record-status").hidden = false;
  $("record-status").innerHTML = '按 <kbd class="kbd-tag">R</kbd> 开始';
  $("record-preview").hidden = true;
  $("record-preview").src = "";
  $("btn-rec-use").hidden = true;
  initLedMeter($("rec-meter-l"));
  initLedMeter($("rec-meter-r"));
}

function openRecordModal() {
  resetRecordModalUI();
  openModal("modal-record");
  populateMicDevices();
}

async function toggleMicRecording() {
  if (recState.recorder && recState.recorder.state === "recording") {
    recState.recorder.stop();
    return;
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    $("record-status").textContent = "当前环境不支持麦克风录音";
    return;
  }
  try {
    const devId = $("rec-device-select")?.value;
    const constraints = {
      audio: devId ? { deviceId: { exact: devId }, echoCancellation: false } : { echoCancellation: false },
    };
    const stream = await navigator.mediaDevices.getUserMedia(constraints);
    populateMicDevices();
    recState.stream = stream;
    recState.chunks = [];
    recState.blob = null;

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (AudioCtx) {
      const ctx = new AudioCtx();
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      const gain = ctx.createGain();
      gain.gain.value = recState.monitorOn ? 0.85 : 0;
      src.connect(analyser);
      src.connect(gain);
      gain.connect(ctx.destination);
      recState.audioCtx = ctx;
      recState.analyser = analyser;
      recState.monitorGain = gain;
      const buf = new Uint8Array(analyser.frequencyBinCount);
      const tickMeter = () => {
        if (!recState.analyser) return;
        recState.analyser.getByteTimeDomainData(buf);
        let sum = 0;
        for (let i = 0; i < buf.length; i++) {
          const v = (buf[i] - 128) / 128;
          sum += v * v;
        }
        const rms = Math.min(1, Math.sqrt(sum / buf.length) * 3.4);
        updateLedMeter($("rec-meter-l"), rms);
        updateLedMeter($("rec-meter-r"), rms * 0.94);
        recState.rafId = requestAnimationFrame(tickMeter);
      };
      recState.rafId = requestAnimationFrame(tickMeter);
    }

    const mime = MediaRecorder.isTypeSupported("audio/webm;codecs=opus") ? "audio/webm;codecs=opus" : "";
    const mr = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
    recState.recorder = mr;
    mr.ondataavailable = (ev) => { if (ev.data?.size) recState.chunks.push(ev.data); };
    mr.onstop = () => {
      stopRecorderStream();
      recState.blob = new Blob(recState.chunks, { type: mr.mimeType || "audio/webm" });
      $("record-preview").src = URL.createObjectURL(recState.blob);
      $("record-preview").hidden = false;
      $("btn-rec-use").hidden = false;
      $("record-status").hidden = false;
      $("record-status").textContent = "录音完成，可试听或直接用于翻唱";
    };
    mr.start();
    recState.startedAt = Date.now();
    $("record-preview").hidden = true;
    $("btn-rec-use").hidden = true;
    $("record-status").hidden = true;
    $("record-timer").hidden = false;
    $("btn-rec-toggle")?.classList.add("recording");
    recState.timer = setInterval(() => {
      const sec = Math.floor((Date.now() - recState.startedAt) / 1000);
      $("record-timer").textContent = `${String(Math.floor(sec / 60)).padStart(2, "0")}:${String(sec % 60).padStart(2, "0")}`;
    }, 200);
  } catch (err) {
    $("record-status").hidden = false;
    $("record-status").textContent = `无法打开麦克风：${err.message}`;
  }
}

if ($("btn-inspire-record")) $("btn-inspire-record").onclick = openRecordModal;
if ($("quick-record")) $("quick-record").onclick = openRecordModal;
if ($("btn-rec-toggle")) $("btn-rec-toggle").onclick = toggleMicRecording;
if ($("btn-rec-reset")) $("btn-rec-reset").onclick = resetRecordModalUI;
if ($("btn-rec-monitor")) {
  $("btn-rec-monitor").onclick = () => {
    recState.monitorOn = !recState.monitorOn;
    $("btn-rec-monitor").classList.toggle("active", recState.monitorOn);
    if (recState.monitorGain) recState.monitorGain.gain.value = recState.monitorOn ? 0.85 : 0;
  };
}
if ($("btn-rec-use")) {
  $("btn-rec-use").onclick = async () => {
    if (!recState.blob) return;
    const ext = (recState.blob.type || "").includes("ogg") ? "ogg" : "webm";
    const file = new File([recState.blob], `录音灵感-${Date.now()}.${ext}`, { type: recState.blob.type || "audio/webm" });
    closeAllModals();
    await uploadAudioFile(file, true);
  };
}

// --- Lightweight Virtual Keyboard & MIDI Recorder Modal ---
const KB_KEY_SEMI = { a: 0, w: 1, s: 2, e: 3, d: 4, f: 5, t: 6, g: 7, y: 8, h: 9, u: 10, j: 11, k: 12, o: 13, l: 14, p: 15, ";": 16 };
const kbRecState = {
  octave: 4, isRecording: false, startedAt: 0, timer: null,
  notes: [], activeOsc: new Map(), activeRec: new Map(), audioCtx: null, midiReady: false,
};

function ensureKbAudio() {
  if (!kbRecState.audioCtx) {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (AudioCtx) kbRecState.audioCtx = new AudioCtx();
  }
  if (kbRecState.audioCtx?.state === "suspended") kbRecState.audioCtx.resume().catch(() => {});
  return kbRecState.audioCtx;
}

function kbMidiToAbc(midi) {
  const names = ["C", "^C", "D", "^D", "E", "F", "^F", "G", "^G", "A", "^A", "B"];
  const oct = Math.floor(midi / 12) - 1;
  const n = names[((midi % 12) + 12) % 12];
  if (oct === 4) return n;
  if (oct === 5) return n.toLowerCase();
  if (oct > 5) return n.toLowerCase() + "'".repeat(oct - 5);
  return n + ",".repeat(4 - oct);
}

function kbNotesToAbc(notes) {
  if (!notes.length) return "";
  const sorted = [...notes].sort((a, b) => a.startMs - b.startMs);
  const eighthMs = 250;
  let cursor = 0;
  const tokens = [];
  for (const n of sorted) {
    const startStep = Math.round(n.startMs / eighthMs);
    if (startStep > cursor) {
      const rest = Math.min(16, startStep - cursor);
      tokens.push(rest === 1 ? "z" : `z${rest}`);
      cursor += rest;
    }
    const durSteps = Math.max(1, Math.min(16, Math.round(n.durMs / eighthMs)));
    tokens.push(`${kbMidiToAbc(n.midi)}${durSteps === 1 ? "" : durSteps}`);
    cursor += durSteps;
  }
  const bars = [];
  for (let i = 0; i < tokens.length; i += 8) bars.push(tokens.slice(i, i + 8).join(" "));
  return `X:1\nT:键盘弹奏灵感\nM:4/4\nL:1/8\nQ:1/4=120\nK:C\n${bars.join(" | ")} |]`;
}

function kbNoteOn(midi, keyChar = null) {
  if (midi < 24 || midi > 108 || kbRecState.activeOsc.has(midi)) return;
  const ctx = ensureKbAudio();
  if (ctx) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.value = 440 * Math.pow(2, (midi - 69) / 12);
    gain.gain.setValueAtTime(0.001, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.18, ctx.currentTime + 0.015);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    kbRecState.activeOsc.set(midi, { osc, gain });
  }
  if (keyChar) {
    document.querySelector(`.kb-piano-wrap [data-kb-key="${keyChar}"]`)?.classList.add("active");
  }
  updateLedMeter($("kb-meter-l"), 0.72);
  updateLedMeter($("kb-meter-r"), 0.68);
  if (kbRecState.isRecording) {
    kbRecState.activeRec.set(midi, { midi, startMs: Date.now() - kbRecState.startedAt });
  }
}

function kbNoteOff(midi, keyChar = null) {
  const voice = kbRecState.activeOsc.get(midi);
  if (voice && kbRecState.audioCtx) {
    const t = kbRecState.audioCtx.currentTime;
    voice.gain.gain.cancelScheduledValues(t);
    voice.gain.gain.setValueAtTime(Math.max(0.001, voice.gain.gain.value), t);
    voice.gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.08);
    voice.osc.stop(t + 0.09);
    kbRecState.activeOsc.delete(midi);
  }
  if (keyChar) {
    document.querySelector(`.kb-piano-wrap [data-kb-key="${keyChar}"]`)?.classList.remove("active");
  }
  if (!kbRecState.activeOsc.size) {
    updateLedMeter($("kb-meter-l"), 0);
    updateLedMeter($("kb-meter-r"), 0);
  }
  if (kbRecState.isRecording && kbRecState.activeRec.has(midi)) {
    const rec = kbRecState.activeRec.get(midi);
    kbRecState.activeRec.delete(midi);
    kbRecState.notes.push({ midi: rec.midi, startMs: rec.startMs, durMs: Math.max(120, (Date.now() - kbRecState.startedAt) - rec.startMs) });
    if ($("kb-rec-notes-info")) $("kb-rec-notes-info").textContent = `已录制 ${kbRecState.notes.length} 个音符`;
  }
}

function stopKbRecorder() {
  if (kbRecState.timer) { clearInterval(kbRecState.timer); kbRecState.timer = null; }
  for (const midi of [...kbRecState.activeOsc.keys()]) kbNoteOff(midi);
  kbRecState.isRecording = false;
  $("btn-kb-rec")?.classList.remove("recording");
  updateLedMeter($("kb-meter-l"), 0);
  updateLedMeter($("kb-meter-r"), 0);
}

function resetKbModalUI() {
  stopKbRecorder();
  kbRecState.notes = [];
  kbRecState.activeRec.clear();
  $("kb-rec-timer").hidden = true;
  $("kb-rec-timer").textContent = "00:00";
  $("kb-rec-status").hidden = false;
  $("kb-rec-status").innerHTML = '按 <kbd class="kbd-tag">R</kbd> 开始';
  $("kb-rec-notes-info").textContent = "支持电脑键盘弹奏或连接 MIDI 键盘";
  $("btn-kb-play").hidden = true;
  $("btn-kb-use").hidden = true;
  initLedMeter($("kb-meter-l"));
  initLedMeter($("kb-meter-r"));
}

async function initKbWebMidi() {
  if (kbRecState.midiReady || !navigator.requestMIDIAccess) return;
  try {
    const access = await navigator.requestMIDIAccess();
    kbRecState.midiReady = true;
    const bind = () => {
      const inputs = Array.from(access.inputs.values());
      $("kb-midi-status").textContent = inputs.length ? `MIDI: ${inputs[0].name}` : "未找到 MIDI 设备";
      inputs.forEach((inp) => {
        inp.onmidimessage = (msg) => {
          if (!$("modal-keyboard-record")?.classList.contains("open")) return;
          const [st, d1, d2] = msg.data;
          const cmd = st & 0xf0;
          if (cmd === 0x90 && d2 > 0) kbNoteOn(d1);
          else if (cmd === 0x80 || (cmd === 0x90 && d2 === 0)) kbNoteOff(d1);
        };
      });
    };
    bind();
    access.onstatechange = bind;
  } catch { /* ignore */ }
}

function openKeyboardModal() {
  resetKbModalUI();
  $("kb-oct-val").textContent = String(kbRecState.octave);
  openModal("modal-keyboard-record");
  initKbWebMidi();
}

function toggleKbRecording() {
  if (kbRecState.isRecording) {
    for (const midi of [...kbRecState.activeRec.keys()]) kbNoteOff(midi);
    stopKbRecorder();
    $("kb-rec-status").hidden = false;
    $("kb-rec-status").textContent = kbRecState.notes.length ? "录制完成，可试听或直接生成灵感" : "未录到音符，请弹奏后再试";
    $("btn-kb-play").hidden = !kbRecState.notes.length;
    $("btn-kb-use").hidden = !kbRecState.notes.length;
    return;
  }
  kbRecState.notes = [];
  kbRecState.activeRec.clear();
  kbRecState.isRecording = true;
  kbRecState.startedAt = Date.now();
  $("kb-rec-status").hidden = true;
  $("kb-rec-timer").hidden = false;
  $("btn-kb-play").hidden = true;
  $("btn-kb-use").hidden = true;
  $("kb-rec-notes-info").textContent = "正在录制，请用键盘或 MIDI 弹奏...";
  $("btn-kb-rec")?.classList.add("recording");
  kbRecState.timer = setInterval(() => {
    const sec = Math.floor((Date.now() - kbRecState.startedAt) / 1000);
    $("kb-rec-timer").textContent = `${String(Math.floor(sec / 60)).padStart(2, "0")}:${String(sec % 60).padStart(2, "0")}`;
  }, 200);
}

$("kb-oct-down").onclick = () => {
  kbRecState.octave = Math.max(2, kbRecState.octave - 1);
  $("kb-oct-val").textContent = String(kbRecState.octave);
};
$("kb-oct-up").onclick = () => {
  kbRecState.octave = Math.min(6, kbRecState.octave + 1);
  $("kb-oct-val").textContent = String(kbRecState.octave);
};
$("btn-kb-rec").onclick = toggleKbRecording;
$("btn-kb-reset").onclick = resetKbModalUI;
$("btn-kb-play").onclick = () => {
  if (!kbRecState.notes.length) return;
  const ctx = ensureKbAudio();
  if (!ctx) return;
  const t0 = ctx.currentTime + 0.04;
  for (const n of kbRecState.notes) {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.value = 440 * Math.pow(2, (n.midi - 69) / 12);
    const s = t0 + n.startMs / 1000;
    const d = Math.max(0.08, n.durMs / 1000);
    g.gain.setValueAtTime(0.001, s);
    g.gain.exponentialRampToValueAtTime(0.16, s + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, s + d);
    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(s);
    osc.stop(s + d + 0.02);
  }
};
$("btn-kb-use").onclick = () => {
  const abc = kbNotesToAbc(kbRecState.notes);
  if (!abc) return;
  const durSec = Math.max(4, Math.ceil((Math.max(...kbRecState.notes.map((n) => n.startMs + n.durMs)) || 4000) / 1000));
  closeAllModals();
  setMode("cover");
  state.reference = {
    id: `kb-${Date.now()}`,
    title: "键盘弹奏灵感",
    abc,
    seconds: durSec,
    status: "ready",
    direct: false,
  };
  $("cover-section").hidden = false;
  $("cover-dropzone").hidden = true;
  $("ref-active").hidden = false;
  $("ref-title").textContent = state.reference.title;
  $("ref-status").textContent = `已录制键盘旋律 (${kbRecState.notes.length} 音符 · ${durSec}s)`;
  $("ref-shift-row").hidden = false;
  renderRefCardVisuals(state.reference);
  if ($("inspire-prompt") && !$("inspire-prompt").value.trim()) {
    $("inspire-prompt").value = "把我录下的灵感发展成一首完整的歌。";
    syncInspireHint();
  }
};

document.querySelectorAll("#kb-piano-wrap [data-kb-key]").forEach((btn) => {
  const key = btn.dataset.kbKey;
  const semi = Number(btn.dataset.semi);
  btn.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    kbNoteOn((kbRecState.octave + 1) * 12 + semi, key);
  });
  const off = () => kbNoteOff((kbRecState.octave + 1) * 12 + semi, key);
  btn.addEventListener("pointerup", off);
  btn.addEventListener("pointerleave", off);
});
document.querySelectorAll("#kb-piano-wrap [data-kb-shift]").forEach((btn) => {
  btn.onclick = () => {
    kbRecState.octave = Math.max(2, Math.min(6, kbRecState.octave + Number(btn.dataset.kbShift)));
    $("kb-oct-val").textContent = String(kbRecState.octave);
  };
});

document.addEventListener("keydown", (e) => {
  if (e.target && ["INPUT", "TEXTAREA", "SELECT"].includes(e.target.tagName)) return;
  const recOpen = $("modal-record")?.classList.contains("open");
  const kbOpen = $("modal-keyboard-record")?.classList.contains("open");
  if (!recOpen && !kbOpen) return;
  const k = e.key.toLowerCase();
  if (k === "r" && !e.repeat) {
    e.preventDefault();
    if (recOpen) toggleMicRecording();
    else if (kbOpen) toggleKbRecording();
    return;
  }
  if (!kbOpen || e.repeat) return;
  if (k === "z") { $("kb-oct-down").click(); return; }
  if (k === "x") { $("kb-oct-up").click(); return; }
  if (k in KB_KEY_SEMI) {
    e.preventDefault();
    kbNoteOn((kbRecState.octave + 1) * 12 + KB_KEY_SEMI[k], k);
  }
});
document.addEventListener("keyup", (e) => {
  if (!$("modal-keyboard-record")?.classList.contains("open")) return;
  const k = e.key.toLowerCase();
  if (k in KB_KEY_SEMI) kbNoteOff((kbRecState.octave + 1) * 12 + KB_KEY_SEMI[k], k);
});

// Full LLM Multi-Profile Settings Controller (YoYo-Local-For-Muse parity)
const LLM_DEFAULTS = {
  ollama: { baseUrl: "http://127.0.0.1:11434/v1", model: "qwen2.5:7b", keyLabel: "API Key（本地 Ollama 可留空）" },
  openai: { baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini", keyLabel: "API Key" },
  anthropic: { baseUrl: "https://api.anthropic.com", model: "claude-sonnet-4-20250514", keyLabel: "API Key" },
};
const llmUi = { editingId: null, editingMaskedKey: "", fetchSeq: 0 };

function resolveLlmSubmitKey(raw) {
  const s = (raw || "").trim();
  return llmUi.editingId && llmUi.editingMaskedKey && s === llmUi.editingMaskedKey ? "" : s;
}

function showLlmTestResult(res) {
  const el = $("llm-test-result");
  if (!el) return;
  if (!res) { el.hidden = true; return; }
  el.hidden = false;
  el.className = `llm-test-banner ${res.ok ? "ok" : "err"}`;
  el.textContent = res.ok
    ? `${res.message || "连接成功"}${res.latencyMs != null ? `（${res.latencyMs}ms）` : ""}`
    : `连接失败：${res.error || "未知错误"}`;
}

function syncLlmSummaryUI() {
  const cfg = state.llmConfig || { activeProfileId: "", profiles: [] };
  const active = (cfg.profiles || []).find((p) => p.id === cfg.activeProfileId) || null;
  if ($("llm-settings-summary")) {
    $("llm-settings-summary").textContent = active ? `${active.model || active.name} (${active.provider})` : "未配置";
  }
  const pill = $("inspire-llm-pill");
  if (pill) {
    pill.title = active
      ? `AI 写词 (${active.model || active.name}) · 右键打开模型设置`
      : "未配置 AI 写词模型，点击前往设置";
    pill.classList.toggle("ready", Boolean(active));
  }
}

function renderLlmProfiles() {
  const list = $("llm-profile-list");
  if (!list) return;
  const cfg = state.llmConfig || { activeProfileId: "", profiles: [] };
  list.innerHTML = "";
  if (!cfg.profiles.length) {
    const empty = document.createElement("div");
    empty.className = "muted";
    empty.style.cssText = "font-size:11.5px;padding:6px 2px;";
    empty.textContent = "尚未添加 AI 辅助模型。添加本地 Ollama 或兼容 API 后，即可在「灵感」模式一句话自动写词，或在「原风翻唱」反推外部音频风格。";
    list.appendChild(empty);
    return;
  }
  for (const p of cfg.profiles) {
    const active = p.id === cfg.activeProfileId;
    const card = document.createElement("div");
    card.className = `llm-profile-card${active ? " active" : ""}`;
    const main = document.createElement("div");
    main.className = "llm-profile-main";
    const row = document.createElement("div");
    row.className = "llm-profile-title-row";
    const title = document.createElement("span");
    title.className = "llm-profile-title";
    title.textContent = p.model || p.name;
    const provTag = document.createElement("span");
    provTag.className = "llm-tag";
    provTag.textContent = p.provider;
    row.append(title, provTag);
    if (active) {
      const cur = document.createElement("span");
      cur.className = "llm-tag current";
      cur.textContent = "当前";
      row.appendChild(cur);
    }
    const sub = document.createElement("div");
    sub.className = "llm-profile-sub";
    sub.textContent = `${p.name && p.name !== p.model ? `${p.name} · ` : ""}${p.baseUrl}${p.hasApiKey ? ` · ${p.apiKeyMasked}` : ""}`;
    main.append(row, sub);

    const acts = document.createElement("div");
    acts.className = "llm-profile-actions";
    const btnTest = document.createElement("button");
    btnTest.type = "button";
    btnTest.className = "llm-mini-btn";
    btnTest.textContent = "测试";
    btnTest.onclick = () => runLlmTest({ id: p.id, provider: p.provider });
    acts.appendChild(btnTest);

    if (!active) {
      const btnUse = document.createElement("button");
      btnUse.type = "button";
      btnUse.className = "llm-mini-btn use";
      btnUse.textContent = "使用";
      btnUse.onclick = async () => {
        try {
          state.llmConfig = await api("/api/studio/llm/config/activate", { id: p.id });
          syncLlmSummaryUI();
          renderLlmProfiles();
        } catch (err) { showLlmTestResult({ ok: false, error: err.message }); }
      };
      acts.appendChild(btnUse);
    }

    const btnEdit = document.createElement("button");
    btnEdit.type = "button";
    btnEdit.className = "llm-mini-btn";
    btnEdit.textContent = "编辑";
    btnEdit.onclick = () => openLlmForm(p);
    const btnDel = document.createElement("button");
    btnDel.type = "button";
    btnDel.className = "llm-mini-btn danger";
    btnDel.textContent = "删除";
    btnDel.onclick = async () => {
      try {
        state.llmConfig = await api("/api/studio/llm/config/delete", { id: p.id });
        if (llmUi.editingId === p.id) closeLlmForm();
        syncLlmSummaryUI();
        renderLlmProfiles();
      } catch (err) { showLlmTestResult({ ok: false, error: err.message }); }
    };
    acts.append(btnEdit, btnDel);
    card.append(main, acts);
    list.appendChild(card);
  }
}

async function loadLlmConfig() {
  try {
    state.llmConfig = await api("/api/studio/llm/config");
    syncLlmSummaryUI();
    renderLlmProfiles();
  } catch { /* ignore if server does not expose llm config */ }
}

function closeLlmForm() {
  llmUi.editingId = null;
  llmUi.editingMaskedKey = "";
  if ($("llm-form")) $("llm-form").hidden = true;
  if ($("llm-models-error")) $("llm-models-error").hidden = true;
}

function resetLlmModelSelect() {
  const sel = $("llm-model-select");
  const inp = $("llm-model");
  if (sel) {
    sel.innerHTML = "";
    sel.hidden = true;
  }
  if (inp) inp.hidden = false;
}

function openLlmForm(profile = null) {
  showLlmTestResult(null);
  $("llm-models-error").hidden = true;
  resetLlmModelSelect();
  if (profile) {
    llmUi.editingId = profile.id;
    llmUi.editingMaskedKey = profile.apiKeyMasked || "";
    $("llm-form-title").textContent = "编辑模型配置";
    $("llm-name").value = profile.name || "";
    $("llm-provider").value = profile.provider || "openai";
    $("llm-base-url").value = profile.baseUrl || "";
    $("llm-api-key").type = profile.apiKeyMasked ? "text" : "password";
    $("llm-api-key").value = profile.apiKeyMasked || "";
    $("llm-api-key-label").textContent = "API Key（留空或保持不变则保留原 Key）";
    $("llm-model").value = profile.model || "";
  } else {
    llmUi.editingId = null;
    llmUi.editingMaskedKey = "";
    $("llm-form-title").textContent = "添加模型配置";
    $("llm-name").value = "";
    $("llm-provider").value = "ollama";
    $("llm-base-url").value = LLM_DEFAULTS.ollama.baseUrl;
    $("llm-api-key").type = "password";
    $("llm-api-key").value = "";
    $("llm-api-key-label").textContent = LLM_DEFAULTS.ollama.keyLabel;
    $("llm-model").value = LLM_DEFAULTS.ollama.model;
  }
  $("llm-form").hidden = false;
  scheduleAutoFetchModels(60);
}

let llmAutoFetchTimer = null;
function scheduleAutoFetchModels(delayMs = 450) {
  clearTimeout(llmAutoFetchTimer);
  llmAutoFetchTimer = setTimeout(() => {
    if ($("llm-form")?.hidden) return;
    const baseUrl = $("llm-base-url")?.value.trim() || "";
    const provider = $("llm-provider")?.value || "openai";
    const key = resolveLlmSubmitKey($("llm-api-key")?.value || "");
    if (!/^https?:\/\/.+/i.test(baseUrl)) return;
    if (provider !== "ollama" && !key && !llmUi.editingId) return;
    fetchLlmModels({ silent: true });
  }, delayMs);
}

async function fetchLlmModels(opts = {}) {
  const baseUrl = $("llm-base-url").value.trim();
  if (!/^https?:\/\/.+/i.test(baseUrl)) {
    if (!opts.silent) {
      $("llm-models-error").textContent = "请先填写有效的 http(s):// Base URL";
      $("llm-models-error").hidden = false;
    }
    return;
  }
  const seq = ++llmUi.fetchSeq;
  const btn = $("btn-llm-fetch-models");
  btn.disabled = true;
  btn.textContent = "拉取中...";
  $("llm-models-error").hidden = true;
  try {
    const data = await api("/api/studio/llm/models", {
      ...(llmUi.editingId ? { id: llmUi.editingId } : {}),
      provider: $("llm-provider").value,
      baseUrl,
      apiKey: resolveLlmSubmitKey($("llm-api-key").value),
    });
    if (seq !== llmUi.fetchSeq) return;
    const models = Array.isArray(data.models) ? data.models : [];
    const sel = $("llm-model-select");
    const inp = $("llm-model");
    if (models.length && sel && inp) {
      sel.innerHTML = "";
      for (const m of models) {
        const opt = document.createElement("option");
        opt.value = m;
        opt.textContent = m;
        sel.appendChild(opt);
      }
      const customOpt = document.createElement("option");
      customOpt.value = "__custom__";
      customOpt.textContent = "手动输入模型名...";
      sel.appendChild(customOpt);
      const cur = inp.value.trim();
      const picked = cur && models.includes(cur) ? cur : models[0];
      sel.value = picked;
      inp.value = picked;
      sel.hidden = false;
      inp.hidden = true;
    } else {
      resetLlmModelSelect();
      if (!opts.silent) {
        $("llm-models-error").textContent = "未拉取到模型，可手动输入模型名称";
        $("llm-models-error").hidden = false;
      }
    }
  } catch (err) {
    if (seq !== llmUi.fetchSeq) return;
    resetLlmModelSelect();
    if (!opts.silent) {
      $("llm-models-error").textContent = err.message;
      $("llm-models-error").hidden = false;
    }
  } finally {
    if (seq === llmUi.fetchSeq) {
      btn.disabled = false;
      btn.textContent = "刷新列表";
    }
  }
}

async function runLlmTest(payload) {
  showLlmTestResult({ ok: true, message: "正在测试连接..." });
  try {
    const res = await api("/api/studio/llm/test", payload);
    showLlmTestResult(res);
  } catch (err) {
    showLlmTestResult({ ok: false, error: err.message });
  }
}

if ($("btn-llm-add")) $("btn-llm-add").onclick = () => openLlmForm(null);
if ($("btn-llm-cancel")) $("btn-llm-cancel").onclick = closeLlmForm;
if ($("llm-model-select")) {
  $("llm-model-select").onchange = () => {
    const val = $("llm-model-select").value;
    if (val === "__custom__") {
      $("llm-model-select").hidden = true;
      $("llm-model").hidden = false;
      $("llm-model").focus();
    } else {
      $("llm-model").value = val;
    }
  };
}
if ($("llm-provider")) {
  $("llm-provider").onchange = () => {
    const p = $("llm-provider").value;
    const def = LLM_DEFAULTS[p] || LLM_DEFAULTS.openai;
    resetLlmModelSelect();
    if (!llmUi.editingId) {
      $("llm-base-url").value = def.baseUrl;
      $("llm-model").value = def.model;
      $("llm-api-key-label").textContent = def.keyLabel;
    }
    scheduleAutoFetchModels(120);
  };
}
if ($("llm-base-url")) {
  $("llm-base-url").addEventListener("input", () => scheduleAutoFetchModels(500));
  $("llm-base-url").addEventListener("change", () => scheduleAutoFetchModels(50));
}
if ($("llm-api-key")) {
  $("llm-api-key").addEventListener("input", () => {
    if (llmUi.editingMaskedKey && $("llm-api-key").value !== llmUi.editingMaskedKey) {
      $("llm-api-key").type = "password";
    }
    scheduleAutoFetchModels(500);
  });
  $("llm-api-key").addEventListener("change", () => scheduleAutoFetchModels(50));
}
if ($("btn-llm-fetch-models")) $("btn-llm-fetch-models").onclick = () => fetchLlmModels({ silent: false });
if ($("btn-llm-test")) {
  $("btn-llm-test").onclick = () => runLlmTest({
    ...(llmUi.editingId ? { id: llmUi.editingId } : {}),
    provider: $("llm-provider").value,
    baseUrl: $("llm-base-url").value.trim(),
    apiKey: resolveLlmSubmitKey($("llm-api-key").value),
    model: $("llm-model").value.trim(),
  });
}
if ($("btn-llm-save")) {
  $("btn-llm-save").onclick = async () => {
    const btn = $("btn-llm-save");
    btn.disabled = true;
    try {
      state.llmConfig = await api("/api/studio/llm/config/save", {
        ...(llmUi.editingId ? { id: llmUi.editingId } : {}),
        name: $("llm-name").value.trim(),
        provider: $("llm-provider").value,
        baseUrl: $("llm-base-url").value.trim(),
        apiKey: resolveLlmSubmitKey($("llm-api-key").value),
        model: $("llm-model").value.trim(),
        activate: true,
      });
      closeLlmForm();
      syncLlmSummaryUI();
      renderLlmProfiles();
      showLlmTestResult({ ok: true, message: "模型配置已保存并设为当前" });
    } catch (err) {
      showLlmTestResult({ ok: false, error: err.message });
    } finally {
      btn.disabled = false;
    }
  };
}

// Inline AI lyrics writer (Custom / Cover lyrics editor)
const lyricsAi = { undo: [], redo: [], abort: null };

function syncLyricsHistoryBtns() {
  if ($("btn-lyrics-undo")) $("btn-lyrics-undo").hidden = lyricsAi.undo.length === 0;
  if ($("btn-lyrics-redo")) $("btn-lyrics-redo").hidden = lyricsAi.redo.length === 0;
}

function setLyricsAiLoading(loading) {
  if ($("lyrics-ai-skeleton")) $("lyrics-ai-skeleton").hidden = !loading;
  if ($("btn-lyrics-ai-send")) $("btn-lyrics-ai-send").classList.toggle("loading", loading);
}

function toggleLyricsAiBar(forceOpen) {
  const bar = $("lyrics-ai-bar");
  const fab = $("btn-lyrics-ai");
  if (!bar || !fab) return;
  const open = typeof forceOpen === "boolean" ? forceOpen : bar.hidden;
  if (open && !state.llmConfig?.activeProfileId) {
    openModal("modal-settings");
    if (!state.llmConfig?.profiles?.length) openLlmForm(null);
    showLlmTestResult({ ok: false, error: "请先配置并启用一个 AI 写词模型" });
    return;
  }
  bar.hidden = !open;
  fab.classList.toggle("active", open);
  if (open) $("lyrics-ai-prompt")?.focus();
}

function applyLlmExpansion(res, { overwriteCaption = false, fallbackCaption = "" } = {}) {
  const prevLyrics = $("lyrics")?.value ?? "";
  if ($("lyrics") && res.lyrics) {
    if (prevLyrics !== res.lyrics) {
      lyricsAi.undo.push(prevLyrics);
      if (lyricsAi.undo.length > 20) lyricsAi.undo.shift();
      lyricsAi.redo = [];
      syncLyricsHistoryBtns();
    }
    $("lyrics").value = res.lyrics;
  }
  const nextCaption = res.caption || fallbackCaption;
  if ($("caption") && nextCaption && (overwriteCaption || !$("caption").value.trim())) {
    $("caption").value = nextCaption;
    syncStyleChips();
  }
  if ($("bpm") && !$("bpm").value && res.bpm) $("bpm").value = String(res.bpm);
  if ($("keyscale") && !$("keyscale").value && res.keyscale) $("keyscale").value = res.keyscale;
  if ($("language") && !$("language").value && res.language) $("language").value = res.language;
}

async function runInspireLlmWrite() {
  if (!state.llmConfig?.activeProfileId) {
    openSettingsModal(true);
    return;
  }
  const promptEl = $("inspire-prompt");
  const idea = (promptEl?.value || "").trim();
  if (!idea) {
    showError("请先描述你想创作的音乐灵感（或按 Tab 采纳示例），再点击 AI 写词");
    promptEl?.focus();
    return;
  }
  const pill = $("inspire-llm-pill");
  const skel = $("inspire-ai-skeleton");
  if (pill?.classList.contains("loading")) return;
  showError("");
  if (pill) {
    pill.disabled = true;
    pill.classList.add("loading");
  }
  if (skel) skel.hidden = false;
  try {
    const res = await api("/api/studio/llm/inspire", {
      prompt: idea,
      instrumental: state.inspireInst,
    });
    const nextText = [res.caption, res.lyrics].filter(Boolean).join("\n\n") || idea;
    if (promptEl) {
      promptEl.value = nextText;
      syncInspireHint();
      promptEl.focus();
    }
    state.inspireExpanded = { text: nextText, data: res };
    applyLlmExpansion(res, { overwriteCaption: true, fallbackCaption: idea });
  } catch (err) {
    showError(err.message);
  } finally {
    if (skel) skel.hidden = true;
    if (pill) {
      pill.disabled = false;
      pill.classList.remove("loading");
    }
    syncLlmSummaryUI();
  }
}

async function runInlineLyricsAi(customPrompt) {
  if (lyricsAi.abort) {
    lyricsAi.abort.abort();
    return;
  }
  const promptEl = $("lyrics-ai-prompt");
  const idea = (customPrompt ?? promptEl?.value ?? "").trim();
  if (!idea) {
    promptEl?.focus();
    return;
  }
  if (promptEl && customPrompt !== undefined) promptEl.value = customPrompt;
  if (!state.llmConfig?.activeProfileId) {
    toggleLyricsAiBar(true);
    return;
  }
  const ac = new AbortController();
  lyricsAi.abort = ac;
  setLyricsAiLoading(true);
  showError("");
  try {
    const res = await api(
      "/api/studio/llm/inspire",
      {
        prompt: idea,
        instrumental: false,
        styleHint: $("caption")?.value.trim() || "",
        existingLyrics: $("lyrics")?.value.trim() || "",
      },
      "POST",
      ac.signal,
    );
    applyLlmExpansion(res);
    toggleLyricsAiBar(false);
  } catch (err) {
    if (err?.name !== "AbortError") showError(err.message);
  } finally {
    if (lyricsAi.abort === ac) lyricsAi.abort = null;
    setLyricsAiLoading(false);
  }
}

if ($("btn-lyrics-ai")) $("btn-lyrics-ai").onclick = () => toggleLyricsAiBar();
if ($("btn-lyrics-ai-send")) $("btn-lyrics-ai-send").onclick = () => runInlineLyricsAi();
if ($("lyrics-ai-prompt")) {
  $("lyrics-ai-prompt").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      runInlineLyricsAi();
    }
  });
}
document.querySelectorAll(".lyrics-ai-chip").forEach((btn) => {
  btn.onclick = () => runInlineLyricsAi(btn.dataset.prompt || btn.textContent.trim());
});
if ($("btn-lyrics-undo")) {
  $("btn-lyrics-undo").onclick = () => {
    if (!lyricsAi.undo.length || !$("lyrics")) return;
    lyricsAi.redo.push($("lyrics").value);
    $("lyrics").value = lyricsAi.undo.pop();
    syncLyricsHistoryBtns();
  };
}
if ($("btn-lyrics-redo")) {
  $("btn-lyrics-redo").onclick = () => {
    if (!lyricsAi.redo.length || !$("lyrics")) return;
    lyricsAi.undo.push($("lyrics").value);
    $("lyrics").value = lyricsAi.redo.pop();
    syncLyricsHistoryBtns();
  };
}

// Bottom drag-resize handles for all composer input boxes
document.querySelectorAll(".box-resize-handle").forEach((handle) => {
  handle.addEventListener("pointerdown", (e) => {
    const target = $(handle.dataset.resizeTarget);
    if (!target) return;
    e.preventDefault();
    const startY = e.clientY;
    const startH = target.getBoundingClientRect().height;
    handle.classList.add("dragging");
    handle.setPointerCapture?.(e.pointerId);
    const onMove = (ev) => {
      const nextH = Math.max(64, Math.min(560, startH + (ev.clientY - startY)));
      target.style.height = `${Math.round(nextH)}px`;
      target.style.flex = "none";
    };
    const onUp = () => {
      handle.classList.remove("dragging");
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  });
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
setMode("inspire");
syncInspireHint();
syncInspireInstUI();
loadLlmConfig();
refreshStatus();
syncFilterUI();
loadLibrary().catch((err) => showError(err.message));
setInterval(refreshStatus, 15000);
