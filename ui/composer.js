import { state, $, activeModel, MODEL_LABELS, getModelCapabilities, supportsReference, isEngineSleeping, startEngineBootPoll, showError, fmtTime, SOURCE_LABEL, closeAllModals, closeModal, onModalClose, openModal, api, SONG_DRAG_TYPE, isWholeSongModel, showDialog, toast } from "/core.js";
import { t } from "/i18n.js";
import { syncYue2CoverState, openSettingsModal, refreshStatus, optimizeHighQualityAndRestart } from "/settings.js";
import { applyMashupSelection, openScoreUploadModal, renderMashupChips, openMediaSongModal, handleScoreUploadFile, analyzeAbcMeters, normalizeAbcMeters, checkAbcScore, fixAbcScore, formatScoreProblemText, openMatchSectionsModal } from "/score-tools.js";
import { openRecordModal, makeWaveBars, openKeyboardModal } from "/audio-tools.js";
import { loadLibrary } from "/library.js";
import { openDetail, autoAlignDetailLyrics } from "/player-detail.js";
import { runInspireLlmWrite, applyLlmExpansion, buildInspireContext, pushLyricsUndo, expandStylePrompt } from "/llm.js";
import { decodeLyricsBuffer, convertLyricsToModelFormat } from "/lyrics-format.js";
import { applyDurationModeToPayload, confirmDurationBeforeGenerate, setDurationMode } from "/studio-creative.js";
import { YUE2_PRON_STORAGE_KEY, YUE2_BUILTIN_PRON_MAP, parseYue2PronRules, applyYue2PronunciationMap, scanPolyphoneContexts, appendYue2PronRules } from "/yue2-pron.js";
import { CLIP_DURATION_SEC, getReferenceCapabilities, clampClipStart, getClipBounds, computeEffectiveCoverBpm, isSingerBlockedByCover, buildReferencePayload } from "/ref-controls.js";
import { readComposerDraft, writeComposerDraft } from "/composer-draft.js";

// --- Mode & Composer ---
function syncCoverStyleUI() {
  const ref = state.reference;
  const hasRef = state.mode !== "inspire" && Boolean(ref);

  if ($("style-section")) {
    $("style-section").hidden = false;
  }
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
  if (!hasRef) {
    if (badge) badge.hidden = true;
    return;
  }
  if (badge) {
    badge.hidden = false;
    if (ref.styleSource === "library") {
      badge.textContent = "已填入原曲风格";
    } else if (ref.styleSource === "cache") {
      if (ref.analysisSource === "audio_llm") badge.textContent = "已填入音频精析风格";
      else if (ref.analysisSource === "llm_text") badge.textContent = "已填入乐理推断风格";
      else badge.textContent = "已填入 AI 反推风格";
    } else if (ref.direct || activeModel() === "ace-step-1.5") {
      badge.textContent = "原声波形参考";
    } else {
      badge.textContent = "外部参考音频";
    }
  }
  renderRefAnalysisSummary(ref);
  syncRefControlsUI();
}

function renderRefAnalysisSummary(ref) {
  const el = $("ref-analysis-summary");
  if (!el) return;
  if (!ref || state.mode === "inspire") {
    el.hidden = true;
    el.innerHTML = "";
    return;
  }
  const chips = [];
  if (ref.analysisSource === "audio_llm") chips.push({ text: "音频精析", cls: "src-audio" });
  else if (ref.analysisSource === "llm_text") chips.push({ text: "乐理推断", cls: "src-text" });
  else if (ref.analysisSource === "local") chips.push({ text: "本地乐理", cls: "" });
  if (ref.styleSummary) chips.push({ text: ref.styleSummary, cls: "" });
  if (ref.origBpm && !String(ref.styleSummary || "").includes(`${ref.origBpm}`)) chips.push({ text: `${ref.origBpm} BPM`, cls: "" });
  if (ref.origKeyscale && !String(ref.styleSummary || "").includes(ref.origKeyscale)) chips.push({ text: ref.origKeyscale, cls: "" });
  if (ref.origTimesig && !String(ref.styleSummary || "").includes(ref.origTimesig)) chips.push({ text: ref.origTimesig, cls: "" });
  if (ref.origLanguage) chips.push({ text: `语种:${ref.origLanguage}`, cls: "" });
  if (ref.hasVocal === false) chips.push({ text: "纯音乐", cls: "" });

  const hasSections = Array.isArray(ref.styleSections) && ref.styleSections.length > 0;
  if (!chips.length && !hasSections && !ref.styleNote) {
    el.hidden = true;
    el.innerHTML = "";
    return;
  }
  el.innerHTML = "";
  for (const c of chips) {
    const span = document.createElement("span");
    span.className = `ref-analysis-chip${c.cls ? ` ${c.cls}` : ""}`;
    span.textContent = c.text;
    el.appendChild(span);
  }
  if (hasSections) {
    const toggleBtn = document.createElement("button");
    toggleBtn.type = "button";
    toggleBtn.id = "btn-toggle-section-skeleton";
    toggleBtn.className = `mini-tag${ref._sectionsOpen ? " active" : ""}`;
    toggleBtn.textContent = `段落骨架 (${ref.styleSections.length})`;
    toggleBtn.title = "查看参考曲段落骨架并与当前歌词对比";
    toggleBtn.onclick = () => {
      ref._sectionsOpen = !ref._sectionsOpen;
      toggleBtn.classList.toggle("active", ref._sectionsOpen);
      const panel = $("ref-section-skeleton-panel");
      if (panel) {
        panel.hidden = !ref._sectionsOpen;
        if (ref._sectionsOpen) renderSectionSkeletonPanel(panel, ref);
      }
    };
    el.appendChild(toggleBtn);
  }
  if (ref.styleNote) {
    const note = document.createElement("div");
    note.className = "ref-analysis-note";
    note.textContent = ref.styleNote;
    el.appendChild(note);
  }
  if (hasSections) {
    const panel = document.createElement("div");
    panel.id = "ref-section-skeleton-panel";
    panel.className = "ref-skel-panel";
    panel.hidden = !ref._sectionsOpen;
    el.appendChild(panel);
    if (ref._sectionsOpen) renderSectionSkeletonPanel(panel, ref);
  }
  el.hidden = false;
}

function extractLyricsSections(text) {
  return String(text || "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => /^\[[^\]]+\]$/.test(l));
}

function normalizeSectionKey(tag) {
  const inner = String(tag || "").trim().replace(/^\[|\]$/g, "");
  return inner.split(/\s*[-—:：]\s*/)[0].trim().toLowerCase();
}

export function renderSectionSkeletonCompare(panel, sections, lyricsText, opts = {}) {
  const refSecs = Array.isArray(sections) ? sections : [];
  const lyricsVal = String(lyricsText || "");
  const hasLyrics = Boolean(lyricsVal.trim());
  const curSecs = extractLyricsSections(lyricsVal);

  let matched = 0;
  const maxLen = Math.max(refSecs.length, curSecs.length);
  const rows = [];
  for (let i = 0; i < maxLen; i++) {
    const r = refSecs[i] || "";
    const c = curSecs[i] || "";
    let status = "empty";
    if (curSecs.length > 0) {
      if (r && c) {
        status = normalizeSectionKey(r) === normalizeSectionKey(c) ? "match" : "diff";
        if (status === "match") matched++;
      } else if (r) {
        status = "missing";
      } else {
        status = "extra";
      }
    }
    rows.push({ idx: i + 1, ref: r, cur: c, status });
  }

  panel.innerHTML = "";
  const head = document.createElement("div");
  head.className = "ref-skel-head";
  const stat = document.createElement("span");
  stat.className = "ref-skel-stat";
  if (curSecs.length === 0) {
    stat.textContent = `参考 ${refSecs.length} 段 · 当前无段落标签`;
  } else if (matched === refSecs.length && curSecs.length === refSecs.length) {
    stat.textContent = `参考 ${refSecs.length} 段 · 全部匹配`;
    stat.classList.add("is-ok");
  } else {
    stat.textContent = `参考 ${refSecs.length} 段 · 当前 ${curSecs.length} 段 · 匹配 ${matched}`;
  }
  head.appendChild(stat);

  if (typeof opts.onApply === "function") {
    const applyBtn = document.createElement("button");
    applyBtn.type = "button";
    applyBtn.id = "btn-apply-section-skeleton";
    applyBtn.className = "mini-tag";
    applyBtn.textContent = "应用段落";
    applyBtn.disabled = hasLyrics;
    applyBtn.title = hasLyrics ? "歌词框已有内容，清空后可应用段落骨架" : "将参考曲的段落结构骨架填入歌词框";
    applyBtn.onclick = () => {
      if (!hasLyrics) opts.onApply(refSecs);
    };
    head.appendChild(applyBtn);
  }
  panel.appendChild(head);

  const list = document.createElement("div");
  list.className = "ref-skel-list";
  const badgeText = { match: "✓", diff: "≠", missing: "缺", extra: "+" };
  for (const row of rows) {
    const line = document.createElement("div");
    line.className = `ref-skel-row is-${row.status}`;
    const num = document.createElement("span");
    num.className = "ref-skel-idx";
    num.textContent = String(row.idx);
    const refEl = document.createElement("span");
    refEl.className = "ref-skel-cell";
    refEl.textContent = row.ref || "—";
    if (row.ref) refEl.title = row.ref;
    line.append(num, refEl);

    if (curSecs.length > 0) {
      const badge = document.createElement("span");
      badge.className = `ref-skel-badge is-${row.status}`;
      badge.textContent = badgeText[row.status] || "";
      const curEl = document.createElement("span");
      curEl.className = "ref-skel-cell";
      curEl.textContent = row.cur || "—";
      if (row.cur) curEl.title = row.cur;
      line.append(badge, curEl);
    }
    list.appendChild(line);
  }
  panel.appendChild(list);
}

function renderSectionSkeletonPanel(panel, ref) {
  renderSectionSkeletonCompare(panel, ref?.styleSections, $("lyrics")?.value || "", {
    onApply: (refSecs) => {
      const ta = $("lyrics");
      if (!ta || ta.value.trim()) return;
      ta.value = `${refSecs.join("\n\n")}\n`;
      ta.focus();
    },
  });
}

function syncSectionSkeletonUI() {
  const panel = $("ref-section-skeleton-panel");
  if (!panel || panel.hidden || !state.reference) return;
  renderSectionSkeletonPanel(panel, state.reference);
}

(() => {
  const lyricsEl = $("lyrics");
  if (!lyricsEl) return;
  lyricsEl.addEventListener("input", syncSectionSkeletonUI);
  // Sync on programmatic lyrics.value writes across all modules without scattering callers
  const desc = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value");
  if (desc?.get && desc?.set) {
    Object.defineProperty(lyricsEl, "value", {
      configurable: true,
      get() { return desc.get.call(this); },
      set(v) {
        desc.set.call(this, v);
        syncSectionSkeletonUI();
      },
    });
  }
})();

function applyRefAnalysisResult(ref, res, overwrite = false) {
  if (!res || state.reference !== ref) return;
  if (res.source) ref.analysisSource = res.source;
  if (res.summary) ref.styleSummary = res.summary;
  ref.styleNote = res.note || "";
  if (res.bpm) ref.origBpm = res.bpm;
  if (res.keyscale) ref.origKeyscale = res.keyscale;
  if (res.timesignature) ref.origTimesig = res.timesignature;
  if (res.language) ref.origLanguage = res.language;
  if (res.plan_caption) ref.origPlanCaption = res.plan_caption;
  if (res.hasVocal !== undefined && res.hasVocal !== null) ref.hasVocal = res.hasVocal;
  if (Array.isArray(res.sections) && res.sections.length) ref.styleSections = res.sections;
  if (res.caption) {
    ref.origCaption = res.caption;
    ref.styleSource = "cache";
    if (overwrite || !$("caption").value.trim()) {
      $("caption").value = res.caption;
      syncStyleChips();
    }
  }
  if ($("plan_caption") && res.plan_caption && (overwrite || !$("plan_caption").value.trim())) {
    $("plan_caption").value = res.plan_caption;
  }
  if ($("bpm") && ref.origBpm && (overwrite || !$("bpm").value)) $("bpm").value = String(ref.origBpm);
  if ($("keyscale") && ref.origKeyscale && (overwrite || !$("keyscale").value.trim())) $("keyscale").value = ref.origKeyscale;
  if ($("timesignature") && ref.origTimesig && (overwrite || !$("timesignature").value.trim())) $("timesignature").value = ref.origTimesig;
  if ($("language") && ref.origLanguage && (overwrite || !$("language").value)) $("language").value = ref.origLanguage;
  if (res.lyrics && !ref.origLyrics) {
    ref.origLyrics = res.lyrics;
    if (!$("lyrics").value.trim()) $("lyrics").value = res.lyrics;
  }
  syncCoverStyleUI();
}

async function runLocalRefAnalysis(ref) {
  if (!ref?.id) return;
  try {
    const res = await api("/api/studio/llm/analyze-audio", {
      id: ref.id,
      abc: ref.abc || "",
      mode: "local",
    });
    if (state.reference === ref) applyRefAnalysisResult(ref, res, false);
  } catch { /* silent best-effort L1 analysis */ }
}

export function setMode(mode) {
  if (mode === "cover" && !supportsReference()) {
    showError(t("comp.coverUnsupported", { model: MODEL_LABELS[activeModel()] || activeModel() }));
    mode = "create";
  }
  state.mode = mode;
  document.querySelectorAll(".seg-tab[data-mode]").forEach((b) => {
    b.classList.toggle("active", b.dataset.mode === mode);
  });
  const isInspire = mode === "inspire";
  const isCover = mode === "cover";
  const isCreate = mode === "create";
  const isRetake = mode === "retake";
  if ($("inspire-section")) $("inspire-section").hidden = !isInspire;
  if ($("retake-section")) $("retake-section").hidden = !isRetake;
  if ($("sw-panel") && !isCreate) $("sw-panel").hidden = true;
  const swOpen = isCreate && $("sw-panel") && !$("sw-panel").hidden;
  if ($("quick-bar")) $("quick-bar").hidden = !isCreate || swOpen;
  if ($("composer-box")) $("composer-box").hidden = isInspire || isRetake;
  if ($("cover-section")) $("cover-section").hidden = !(isCover || (isCreate && Boolean(state.reference)));
  if ($("plan-editor")) $("plan-editor").hidden = isInspire || isRetake;
  if ($("sampling-box")) $("sampling-box").hidden = isInspire || isRetake;
  if ($("btn-new-creation")) $("btn-new-creation").hidden = isRetake;
  if ($("btn-prompt-save")) $("btn-prompt-save").hidden = isRetake;
  const genRow = document.querySelector(".gen-row");
  if (genRow) genRow.hidden = isRetake;
  const caps = getModelCapabilities();
  if ($("output-mode-row")) $("output-mode-row").hidden = isRetake || (!caps.streaming && !caps.yue2Cot && !caps.scoreOutput);
  syncCoverStyleUI();
  syncYue2CoverState();
  syncInspireLangUI();
  syncRefControlsUI();
  syncIdleProgress();
  try { localStorage.setItem("acemusic_mode", mode); } catch {}
}

document.querySelectorAll(".seg-tab[data-mode]").forEach((b) => {
  b.onclick = () => setMode(b.dataset.mode);
});

function closeAudioAddMenu() {
  if ($("audio-add-menu")) $("audio-add-menu").hidden = true;
}
const pickModalState = {
  mode: "cover", // "cover" | "mashup" | "retake"
  filter: "all",
  selectedIds: [],
  maxSelect: 2,
  onSelect: null,
  onUpload: null,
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
    btn.textContent = t("comp.pickDone", { n, max: pickModalState.maxSelect });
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
        if (typeof pickModalState.onSelect === "function") {
          const cb = pickModalState.onSelect;
          pickModalState.onSelect = null;
          cb(s);
        } else {
          setReference({ id: s.id, title: s.title, seconds: s.seconds }, state.mode === "create" ? "create" : "cover");
        }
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

export function openPickSongModal(mode = "cover", initialIds = [], onSelect = null, onUpload = null) {
  pickModalState.mode = ["mashup", "retake", "singer", "style"].includes(mode) ? mode : "cover";
  pickModalState.filter = "all";
  pickModalState.selectedIds = [...initialIds];
  pickModalState.onSelect = typeof onSelect === "function" ? onSelect : null;
  pickModalState.onUpload = typeof onUpload === "function" ? onUpload : null;
  if ($("pick-song-title")) {
    $("pick-song-title").textContent = pickModalState.mode === "mashup"
      ? "选择要混搭的歌曲"
      : (pickModalState.mode === "retake"
        ? "选择要重绘 / 修复的作品"
        : (pickModalState.mode === "singer"
          ? t("ref.pickSingerTitle")
          : (pickModalState.mode === "style" ? t("ref.pickStyleTitle") : "选择要翻唱的歌曲")));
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
    const cb = pickModalState.onUpload;
    pickModalState.onUpload = null;
    closeAllModals();
    if (cb) cb();
    else $("cover-file-input")?.click();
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
    showError(t("comp.coverUnsupported", { model: MODEL_LABELS[activeModel()] || activeModel() }));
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

if ($("btn-expand-style")) {
  $("btn-expand-style").onclick = async () => {
    const ta = $("caption");
    const btn = $("btn-expand-style");
    const skel = $("style-ai-skeleton");
    if (!ta || !btn || btn.disabled) return;
    const raw = ta.value.trim();
    const rawLyrics = ($("lyrics")?.value || "").trim();
    if (!raw && !rawLyrics) {
      toast(t("comp.styleNeedInput"));
      ta.focus();
      return;
    }
    const prevText = btn.textContent;
    btn.disabled = true;
    btn.classList.add("ai-btn-loading");
    btn.textContent = t("comp.expandStyleLoading");
    if (skel) skel.hidden = false;
    showError("");
    try {
      const res = await expandStylePrompt({ caption: raw, lyrics: rawLyrics, targetModel: activeModel() });
      if (res?.caption && String(res.caption).trim()) {
        ta.value = String(res.caption).trim();
        syncStyleChips();
        toast(res.summary ? `${t("comp.styleExpanded")}：${res.summary}` : t("comp.styleExpanded"));
      }
    } catch (err) {
      showError(err.message);
    } finally {
      if (skel) skel.hidden = true;
      btn.classList.remove("ai-btn-loading");
      btn.disabled = false;
      btn.textContent = prevText;
    }
  };
}

if ($("btn-optimize-style")) {
  $("btn-optimize-style").onclick = async () => {
    const ta = $("caption");
    const btn = $("btn-optimize-style");
    const skel = $("style-ai-skeleton");
    if (!ta || !btn) return;
    const raw = ta.value.trim();
    if (!raw) {
      toast(t("comp.styleNeedInput"));
      ta.focus();
      return;
    }
    const prevText = btn.textContent;
    btn.disabled = true;
    btn.classList.add("ai-btn-loading");
    btn.textContent = "优化中...";
    if (skel) skel.hidden = false;
    showError("");
    try {
      const res = await api("/api/studio/llm/optimize-prompts", {
        caption: raw,
        target: "caption",
        targetModel: activeModel(),
      });
      if (res?.caption && String(res.caption).trim()) {
        ta.value = String(res.caption).trim();
        syncStyleChips();
        toast(res.summary ? `${t("comp.styleOptimized")}：${res.summary}` : t("comp.styleOptimized"));
      }
    } catch (err) {
      showError(err.message);
    } finally {
      if (skel) skel.hidden = true;
      btn.classList.remove("ai-btn-loading");
      btn.disabled = false;
      btn.textContent = prevText;
    }
  };
}

const RESTYLE_SINGERS = [
  { label: "保持原样", value: "" },
  { label: "女声独唱", value: "Solo Female Vocal" },
  { label: "男声独唱", value: "Solo Male Vocal" },
  { label: "男女对唱", value: "Male and Female Duet" },
  { label: "女高音", value: "Female Soprano Vocal" },
  { label: "女中低音", value: "Female Alto / Contralto Vocal" },
  { label: "男高音", value: "Male Tenor Vocal" },
  { label: "男低音", value: "Male Baritone / Bass Vocal" },
  { label: "童声独唱", value: "Solo Child Vocal" },
  { label: "戏腔/民族女声", value: "Chinese Opera / Folk Female Vocal" },
  { label: "戏腔/民族男声", value: "Chinese Opera / Folk Male Vocal" },
  { label: "纯音乐(无人声)", value: "Instrumental Only, No Vocals" },
];

const RESTYLE_TRAITS = [
  { label: "清澈自然", value: "clear natural tone" },
  { label: "温暖醇厚", value: "warm rich chest resonance" },
  { label: "磁性低沉", value: "deep husky magnetic voice" },
  { label: "沙哑烟嗓", value: "raspy gritty smoky voice" },
  { label: "高亢爆发", value: "powerful supported mixed-belt vocal" },
  { label: "柔美气声", value: "soft tender gentle vocal" },
  { label: "甜美清亮", value: "sweet bright youthful vocal" },
  { label: "慵懒微醺", value: "laid-back smooth sultry vocal" },
  { label: "冷峻克制", value: "cool restrained understated delivery" },
  { label: "说唱/旋律说唱", value: "melodic rap / rhythmic vocal delivery" },
  { label: "摇滚嘶吼", value: "intense rock grit and raw vocal edge" },
  { label: "美声/歌剧", value: "classical operatic vibrato vocal" },
  { label: "深情哭腔", value: "emotional expressive cracked-voice nuance" },
];

const RESTYLE_GENRE_CATS = [
  {
    id: "pop", label: "流行",
    items: [
      { label: "流行抒情", value: "Pop Ballad" },
      { label: "华语流行", value: "Mandopop / C-Pop" },
      { label: "都市流行 City Pop", value: "80s Japanese City Pop" },
      { label: "日系流行 J-Pop", value: "J-Pop" },
      { label: "韩系流行 K-Pop", value: "K-Pop" },
      { label: "复古港风", value: "90s Hong Kong Cantopop" },
      { label: "独立流行", value: "Indie Pop" },
      { label: "梦幻流行", value: "Dream Pop" },
    ],
  },
  {
    id: "rock", label: "摇滚/金属",
    items: [
      { label: "流行摇滚", value: "Pop Rock" },
      { label: "另类/独立摇滚", value: "Alternative / Indie Rock" },
      { label: "英伦摇滚", value: "Britpop Rock" },
      { label: "朋克摇滚", value: "Pop Punk / Punk Rock" },
      { label: "硬摇滚", value: "Hard Rock" },
      { label: "旋律金属", value: "Melodic Metal" },
      { label: "后摇", value: "Post-Rock" },
      { label: "民谣摇滚", value: "Folk Rock" },
    ],
  },
  {
    id: "electronic", label: "电子/舞曲",
    items: [
      { label: "复古合成器 Synthwave", value: "Synthwave / Retrowave" },
      { label: "赛博电子", value: "Cyberpunk Electronic" },
      { label: "EDM / Future Bass", value: "EDM / Future Bass" },
      { label: "House / Deep House", value: "Deep House" },
      { label: "Techno / Trance", value: "Melodic Techno / Trance" },
      { label: "Drum & Bass", value: "Liquid Drum and Bass" },
      { label: "Lo-Fi / Chillhop", value: "Lo-Fi Chillhop" },
      { label: "蒸汽波 Vaporwave", value: "Vaporwave" },
    ],
  },
  {
    id: "rnb", label: "R&B/嘻哈",
    items: [
      { label: "当代 R&B", value: "Contemporary R&B" },
      { label: "灵魂乐 Neo-Soul", value: "Neo-Soul" },
      { label: "Hip-Hop / Boom Bap", value: "Boom Bap Hip-Hop" },
      { label: "Trap", value: "Melodic Trap" },
      { label: "Funk / Disco", value: "Funk Disco Groove" },
      { label: "Afrobeats / 雷鬼", value: "Afrobeats / Reggae Groove" },
    ],
  },
  {
    id: "acoustic", label: "民谣/爵士",
    items: [
      { label: "木吉他民谣", value: "Acoustic Folk" },
      { label: "乡村 Country", value: "Modern Country" },
      { label: "爵士 Jazz", value: "Smooth Jazz" },
      { label: "波萨诺瓦 Bossa Nova", value: "Bossa Nova" },
      { label: "蓝调 Blues", value: "Soulful Blues" },
      { label: "不插电现场", value: "Acoustic Unplugged Live" },
    ],
  },
  {
    id: "guofeng", label: "国风/影视",
    items: [
      { label: "古风史诗", value: "Epic Chinese Traditional Orchestral" },
      { label: "国风流行", value: "Guofeng Chinese Pop" },
      { label: "国风说唱", value: "Guofeng Chinese Hip-Hop" },
      { label: "戏曲融合", value: "Chinese Opera Pop Fusion" },
      { label: "电影交响配乐", value: "Cinematic Orchestral Soundtrack" },
      { label: "动漫燃曲", value: "J-Rock Anime Opening" },
      { label: "凯尔特/民族", value: "Celtic World Folk" },
    ],
  },
];

const RESTYLE_SINGLE_GROUPS = [
  {
    key: "mood", title: "情绪氛围",
    items: [
      { label: "保持原样", value: "" },
      { label: "温柔治愈", value: "warm healing tender mood" },
      { label: "忧郁伤感", value: "melancholic bittersweet sad mood" },
      { label: "深情克制", value: "intimate restrained emotional mood" },
      { label: "热血燃向", value: "energetic uplifting passionate mood" },
      { label: "欢快明朗", value: "bright cheerful upbeat mood" },
      { label: "暗黑悬疑", value: "dark moody cinematic tension" },
      { label: "史诗宏大", value: "grand epic dramatic atmosphere" },
      { label: "浪漫微醺", value: "romantic late-night intimate vibe" },
      { label: "迷幻梦幻", value: "hazy psychedelic atmospheric vibe" },
    ],
  },
  {
    key: "vocal_space", title: "人声空间与录音质感",
    items: [
      { label: "保持原样", value: "" },
      { label: "干声贴耳(推荐)", value: "dry close-mic natural studio vocal, minimal reverb, smooth natural sibilance" },
      { label: "录音室微混响", value: "clean studio vocal with subtle tight room ambience" },
      { label: "Live 现场感", value: "live stage room acoustics and organic crowd-free venue feel" },
      { label: "复古磁带/Lo-Fi", value: "warm analog tape saturation and subtle vintage lo-fi texture" },
      { label: "空旷大厅混响", value: "spacious hall reverb and wide atmospheric tail" },
    ],
  },
  {
    key: "arrangement", title: "编曲配器倾向",
    items: [
      { label: "保持原样", value: "" },
      { label: "极简原声(钢琴/吉他)", value: "minimal acoustic piano and guitar arrangement" },
      { label: "乐队编制", value: "full live band with electric guitar, bass, and acoustic drums" },
      { label: "电子合成器为主", value: "layered analog synths, arpeggios, and punchy electronic drums" },
      { label: "弦乐/管弦乐", value: "lush cinematic strings and orchestral arrangement" },
      { label: "国风民乐", value: "Chinese traditional instruments including guzheng, dizi flute, erhu, and pipa" },
      { label: "放克铜管律动", value: "funky slap bass, rhythmic clean guitar, and brass horn section" },
    ],
  },
  {
    key: "tempo", title: "节奏律动感",
    items: [
      { label: "保持原样", value: "" },
      { label: "慢板抒情 (60-80)", value: "slow lyrical ballad tempo feel (60-80 BPM)" },
      { label: "中板摇摆 (85-110)", value: "mid-tempo laid-back groove (85-110 BPM)" },
      { label: "中快律动 (115-135)", value: "upbeat driving mid-fast groove (115-135 BPM)" },
      { label: "快节奏燃曲 (140+)", value: "fast high-energy driving tempo (140+ BPM)" },
    ],
  },
  {
    key: "era", title: "时代感 / 制作风格",
    items: [
      { label: "保持原样", value: "" },
      { label: "现代精致混音", value: "clean modern polished studio production" },
      { label: "80s 复古合成器", value: "1980s retro analog synth production" },
      { label: "90s 经典港台", value: "1990s classic nostalgic pop production" },
      { label: "2000s 千禧流行", value: "2000s Y2K pop-R&B production" },
      { label: "怀旧黑胶磁带", value: "vintage warm vinyl and cassette analog production" },
    ],
  },
];

const restyleState = {
  singer: "",
  vocal_traits: [],
  genre: "",
  sub_genre: "",
  genreCat: "all",
  mood: "",
  vocal_space: "",
  arrangement: "",
  tempo: "",
  era: "",
  custom_note: "",
  sync_lyrics: true,
};

function resetRestyleState() {
  restyleState.singer = "";
  restyleState.vocal_traits = [];
  restyleState.genre = "";
  restyleState.sub_genre = "";
  restyleState.mood = "";
  restyleState.vocal_space = "";
  restyleState.arrangement = "";
  restyleState.tempo = "";
  restyleState.era = "";
  restyleState.custom_note = "";
  restyleState.sync_lyrics = activeModel() === "flash";
}

function renderRestyleModal() {
  const body = $("restyle-body");
  if (!body) return;
  const isInst = restyleState.singer.toLowerCase().includes("instrumental");
  const isFlash = activeModel() === "flash";
  if (!isFlash) restyleState.sync_lyrics = false;
  const allowSync = isFlash && !isInst;
  const visibleGenres = restyleState.genreCat === "all"
    ? RESTYLE_GENRE_CATS.flatMap((c) => c.items)
    : (RESTYLE_GENRE_CATS.find((c) => c.id === restyleState.genreCat)?.items || []);

  body.innerHTML = `
    <div class="restyle-group">
      <div class="restyle-group-head"><span>演唱者 / 声部</span><span class="muted">单选</span></div>
      <div class="restyle-chips" data-rgroup="singer">
        ${RESTYLE_SINGERS.map((it) => `<button type="button" class="restyle-chip${restyleState.singer === it.value ? " active" : ""}" data-val="${it.value}">${it.label}</button>`).join("")}
      </div>
    </div>
    <div class="restyle-group${isInst ? " disabled" : ""}">
      <div class="restyle-group-head"><span>音色与唱法</span><span class="muted">最多选 2 项</span></div>
      <div class="restyle-chips" data-rgroup="vocal_traits">
        ${RESTYLE_TRAITS.map((it) => `<button type="button" class="restyle-chip${restyleState.vocal_traits.includes(it.value) ? " active" : ""}" data-val="${it.value}"${isInst ? " disabled" : ""}>${it.label}</button>`).join("")}
      </div>
    </div>
    <div class="restyle-group">
      <div class="restyle-group-head">
        <span>音乐风格 / 曲风</span>
        <span class="muted">${restyleState.genre ? `主：${RESTYLE_GENRE_CATS.flatMap((c) => c.items).find((x) => x.value === restyleState.genre)?.label || restyleState.genre}${restyleState.sub_genre ? ` + 融合：${RESTYLE_GENRE_CATS.flatMap((c) => c.items).find((x) => x.value === restyleState.sub_genre)?.label || restyleState.sub_genre}` : "（可再点 1 项融合）"}` : "保持原样（可点选主风格 + 融合副风格）"}</span>
      </div>
      <div class="restyle-genre-tabs">
        <button type="button" class="restyle-tab${restyleState.genreCat === "all" ? " active" : ""}" data-gcat="all">全部</button>
        ${RESTYLE_GENRE_CATS.map((c) => `<button type="button" class="restyle-tab${restyleState.genreCat === c.id ? " active" : ""}" data-gcat="${c.id}">${c.label}</button>`).join("")}
      </div>
      <div class="restyle-chips" data-rgroup="genre">
        <button type="button" class="restyle-chip${!restyleState.genre && !restyleState.sub_genre ? " active" : ""}" data-val="">保持原样</button>
        ${visibleGenres.map((it) => {
          const cls = restyleState.genre === it.value ? " active" : (restyleState.sub_genre === it.value ? " sub-active" : "");
          return `<button type="button" class="restyle-chip${cls}" data-val="${it.value}">${it.label}</button>`;
        }).join("")}
      </div>
    </div>
    ${RESTYLE_SINGLE_GROUPS.map((g) => `
      <div class="restyle-group">
        <div class="restyle-group-head"><span>${g.title}</span></div>
        <div class="restyle-chips" data-rgroup="${g.key}">
          ${g.items.map((it) => `<button type="button" class="restyle-chip${restyleState[g.key] === it.value ? " active" : ""}" data-val="${it.value}">${it.label}</button>`).join("")}
        </div>
      </div>
    `).join("")}
    <div class="restyle-group">
      <div class="restyle-group-head"><span>额外补充要求</span><span class="muted">可选</span></div>
      <input type="text" id="restyle-custom-note" value="${restyleState.custom_note.replace(/"/g, "&quot;")}" placeholder="${t("comp.restyleCustomPlaceholder")}" autocomplete="off">
    </div>
    ${isFlash ? `
    <label class="restyle-sync-row">
      <input type="checkbox" id="restyle-sync-lyrics"${allowSync && restyleState.sync_lyrics ? " checked" : ""}${!allowSync ? " disabled" : ""}>
      <span>${t("comp.restyleSyncLyrics")}</span>
    </label>` : ""}
  `;
}

if ($("btn-restyle-prompt") && $("modal-restyle")) {
  $("btn-restyle-prompt").onclick = () => {
    const hint = $("restyle-cover-hint");
    if (hint) hint.hidden = state.composerTab !== "cover";
    if (activeModel() !== "flash") restyleState.sync_lyrics = false;
    renderRestyleModal();
    openModal("modal-restyle");
  };

  $("restyle-body").onclick = (e) => {
    const tab = e.target.closest(".restyle-tab[data-gcat]");
    if (tab) {
      restyleState.genreCat = tab.dataset.gcat || "all";
      renderRestyleModal();
      return;
    }
    const chip = e.target.closest(".restyle-chip");
    if (!chip || chip.disabled) return;
    const group = chip.closest("[data-rgroup]")?.dataset.rgroup;
    const val = chip.dataset.val ?? "";
    if (!group) return;
    if (group === "vocal_traits") {
      const idx = restyleState.vocal_traits.indexOf(val);
      if (idx >= 0) restyleState.vocal_traits.splice(idx, 1);
      else if (restyleState.vocal_traits.length < 2) restyleState.vocal_traits.push(val);
      else { restyleState.vocal_traits.shift(); restyleState.vocal_traits.push(val); }
    } else if (group === "genre") {
      if (!val) {
        restyleState.genre = "";
        restyleState.sub_genre = "";
      } else if (restyleState.genre === val) {
        restyleState.genre = restyleState.sub_genre;
        restyleState.sub_genre = "";
      } else if (restyleState.sub_genre === val) {
        restyleState.sub_genre = "";
      } else if (!restyleState.genre) {
        restyleState.genre = val;
      } else {
        restyleState.sub_genre = val;
      }
    } else {
      restyleState[group] = val;
      if (group === "singer" && val.toLowerCase().includes("instrumental")) {
        restyleState.vocal_traits = [];
      }
    }
    renderRestyleModal();
  };

  $("restyle-body").oninput = (e) => {
    if (e.target.id === "restyle-custom-note") restyleState.custom_note = e.target.value;
  };
  $("restyle-body").onchange = (e) => {
    if (e.target.id === "restyle-sync-lyrics") restyleState.sync_lyrics = !!e.target.checked;
  };

  $("btn-restyle-reset").onclick = () => {
    resetRestyleState();
    renderRestyleModal();
  };
  $("btn-restyle-cancel").onclick = () => closeModal("modal-restyle");

  $("btn-restyle-apply").onclick = async () => {
    const customInput = $("restyle-custom-note");
    if (customInput) restyleState.custom_note = customInput.value;
    const opts = {
      singer: restyleState.singer,
      vocal_traits: restyleState.vocal_traits,
      genre: restyleState.genre,
      sub_genre: restyleState.sub_genre,
      mood: restyleState.mood,
      vocal_space: restyleState.vocal_space,
      arrangement: restyleState.arrangement,
      tempo: restyleState.tempo,
      era: restyleState.era,
      custom_note: restyleState.custom_note.trim(),
    };
    const hasPick = Boolean(
      opts.singer || opts.vocal_traits.length || opts.genre || opts.sub_genre ||
      opts.mood || opts.vocal_space || opts.arrangement || opts.tempo || opts.era || opts.custom_note
    );
    if (!hasPick) {
      toast(t("comp.restyleNeedPick"));
      return;
    }
    const btn = $("btn-restyle-apply");
    const skel = $("style-ai-skeleton");
    const prevText = btn.textContent;
    btn.disabled = true;
    btn.textContent = t("comp.restyleLoading");
    if (skel) skel.hidden = false;
    showError("");
    try {
      const capEl = $("caption");
      const lyrEl = $("lyrics");
      const rawLyr = lyrEl ? lyrEl.value : "";
      const doSync = Boolean(activeModel() === "flash" && restyleState.sync_lyrics && rawLyr.trim());
      const res = await api("/api/studio/llm/rewrite-style", {
        caption: capEl ? capEl.value.trim() : "",
        lyrics: rawLyr,
        options: opts,
        syncLyrics: doSync,
        targetModel: activeModel(),
      });
      if (res?.caption && capEl) {
        capEl.value = String(res.caption).trim();
        syncStyleChips();
      }
      if (doSync && res?.lyrics && lyrEl && rawLyr.trim()) {
        const nextLyr = String(res.lyrics).trim();
        if (nextLyr && nextLyr !== rawLyr) {
          pushLyricsUndo(rawLyr);
          lyrEl.value = nextLyr;
        }
      }
      closeModal("modal-restyle");
      toast(res?.summary ? `${t("comp.restyleDone")}：${res.summary}` : t("comp.restyleDone"));
    } catch (err) {
      showError(err.message);
    } finally {
      if (skel) skel.hidden = true;
      btn.disabled = false;
      btn.textContent = prevText;
    }
  };
}

if ($("btn-lyrics-optimize")) {
  $("btn-lyrics-optimize").onclick = async () => {
    const ta = $("lyrics");
    const btn = $("btn-lyrics-optimize");
    const skel = $("lyrics-ai-skeleton");
    if (!ta || !btn) return;
    const raw = ta.value;
    if (!raw.trim()) {
      toast(t("comp.lyricsNeedInput"));
      ta.focus();
      return;
    }
    btn.disabled = true;
    btn.classList.add("loading");
    if (skel) skel.hidden = false;
    showError("");
    try {
      const res = await api("/api/studio/llm/optimize-prompts", {
        lyrics: raw,
        target: "lyrics",
        targetModel: activeModel(),
      });
      if (res?.lyrics && String(res.lyrics).trim()) {
        const nextText = String(res.lyrics).trim();
        if (nextText !== raw) {
          pushLyricsUndo(raw);
          ta.value = nextText;
          ta.focus();
        }
        toast(res.summary ? `${t("comp.lyricsOptimizeTagsDone")}：${res.summary}` : t("comp.lyricsOptimizeTagsDone"));
      }
    } catch (err) {
      showError(err.message);
    } finally {
      if (skel) skel.hidden = true;
      btn.classList.remove("loading");
      btn.disabled = false;
    }
  };
}

const LORA_TRIGGERS = [
  {
    trigger: "hoppouai",
    insert: "hoppouai, ",
    desc: "HoppouAI Flash LM LoRA 触发词（自动置于风格描述开头）",
  },
];

export function syncStyleChips() {}

const slashMenuState = { open: false, items: [], activeIdx: 0, matchStart: 0, matchEnd: 0 };

function closeCaptionSlashMenu() {
  const menu = $("caption-slash-menu");
  if (menu) menu.hidden = true;
  slashMenuState.open = false;
  slashMenuState.items = [];
  slashMenuState.activeIdx = 0;
}

function applyCaptionSlashItem(item) {
  const box = $("caption");
  if (!box || !item || box.readOnly) return;
  const before = box.value.slice(0, slashMenuState.matchStart);
  const after = box.value.slice(slashMenuState.matchEnd);
  const cleaned = (before + after).trimStart();
  const parts = cleaned.split(/[,，]/).map((s) => s.trim()).filter(Boolean);
  const hasTrigger = parts.some((p) => p.toLowerCase() === item.trigger.toLowerCase());
  if (!hasTrigger) {
    box.value = cleaned ? `${item.insert}${cleaned}` : item.insert;
  } else {
    box.value = cleaned;
  }
  const cursorPos = Math.min(box.value.length, item.insert.length);
  box.focus();
  box.setSelectionRange(cursorPos, cursorPos);
  closeCaptionSlashMenu();
  syncStyleChips();
}

function renderCaptionSlashMenu() {
  const menu = $("caption-slash-menu");
  if (!menu) return;
  menu.innerHTML = "";
  const loadedName = (state.modelInfo?.lora?.name || "").toLowerCase();
  slashMenuState.items.forEach((item, idx) => {
    const row = document.createElement("button");
    row.type = "button";
    row.setAttribute("role", "option");
    row.className = `slash-item${idx === slashMenuState.activeIdx ? " active" : ""}`;

    const left = document.createElement("div");
    left.className = "slash-item-main";
    const title = document.createElement("div");
    title.className = "slash-item-title";
    title.textContent = `/${item.trigger}`;
    const desc = document.createElement("div");
    desc.className = "slash-item-desc";
    desc.textContent = item.desc;
    left.append(title, desc);

    const badge = document.createElement("span");
    badge.className = "slash-item-badge";
    const isLoaded = loadedName.includes(item.trigger.toLowerCase());
    badge.textContent = isLoaded ? "已挂载" : "触发词";
    if (isLoaded) badge.classList.add("loaded");

    row.append(left, badge);
    row.onmousedown = (e) => {
      e.preventDefault();
      applyCaptionSlashItem(item);
    };
    menu.appendChild(row);
  });
  menu.hidden = false;
  slashMenuState.open = true;
}

function updateCaptionSlashMenu() {
  const box = $("caption");
  if (!box || box.readOnly) {
    closeCaptionSlashMenu();
    return;
  }
  const pos = box.selectionStart ?? box.value.length;
  const before = box.value.slice(0, pos);
  const m = before.match(/(^|[\s,，])\/([a-zA-Z0-9_-]*)$/);
  if (!m) {
    closeCaptionSlashMenu();
    return;
  }
  const query = m[2].toLowerCase();
  const loadedName = (state.modelInfo?.lora?.name || "").toLowerCase();
  const matched = LORA_TRIGGERS.filter(
    (t) => loadedName.includes(t.trigger.toLowerCase()) && t.trigger.toLowerCase().startsWith(query)
  );
  if (!matched.length) {
    closeCaptionSlashMenu();
    return;
  }
  slashMenuState.matchStart = pos - m[2].length - 1;
  slashMenuState.matchEnd = pos;
  slashMenuState.items = matched;
  slashMenuState.activeIdx = Math.min(slashMenuState.activeIdx, matched.length - 1);
  renderCaptionSlashMenu();
}

$("caption").addEventListener("input", () => {
  syncStyleChips();
  updateCaptionSlashMenu();
});
$("caption").addEventListener("keydown", (e) => {
  if (!slashMenuState.open) return;
  if (e.key === "ArrowDown") {
    e.preventDefault();
    slashMenuState.activeIdx = (slashMenuState.activeIdx + 1) % slashMenuState.items.length;
    renderCaptionSlashMenu();
  } else if (e.key === "ArrowUp") {
    e.preventDefault();
    slashMenuState.activeIdx = (slashMenuState.activeIdx - 1 + slashMenuState.items.length) % slashMenuState.items.length;
    renderCaptionSlashMenu();
  } else if (e.key === "Enter" || e.key === "Tab") {
    e.preventDefault();
    applyCaptionSlashItem(slashMenuState.items[slashMenuState.activeIdx]);
  } else if (e.key === "Escape") {
    e.preventDefault();
    closeCaptionSlashMenu();
  }
});
document.addEventListener("click", (e) => {
  if (!slashMenuState.open) return;
  if (e.target === $("caption") || $("caption-slash-menu")?.contains(e.target)) return;
  closeCaptionSlashMenu();
});

const LYRICS_EXT_RE = /\.(txt|lrc|srt|vtt|ass|ssa|md)$/i;

async function handleLyricsFileUpload(file) {
  if (!file) return;
  if (!LYRICS_EXT_RE.test(file.name || "") && !String(file.type || "").startsWith("text/")) {
    showError(t("comp.lyricsUnsupported"));
    return;
  }
  if (file.size > 1024 * 1024) {
    showError(t("comp.lyricsTooLarge"));
    return;
  }
  const buf = await file.arrayBuffer();
  const decoded = decodeLyricsBuffer(buf).trim();
  if (!decoded) {
    showError(t("comp.lyricsEmptyFile"));
    return;
  }
  const ta = $("lyrics");
  if (!ta) return;
  if (ta.value.trim() && ta.value !== decoded) {
    pushLyricsUndo(ta.value);
  }
  ta.value = decoded;
  ta.focus();
  toast(t("comp.lyricsUploaded", { name: file.name }));
}

if ($("btn-lyrics-upload") && $("file-lyrics-upload")) {
  const fileInp = $("file-lyrics-upload");
  $("btn-lyrics-upload").onclick = () => fileInp.click();
  fileInp.onchange = async () => {
    const f = fileInp.files?.[0];
    fileInp.value = "";
    try {
      await handleLyricsFileUpload(f);
    } catch (err) {
      showError(err?.message || String(err));
    }
  };
}

const lyricsWrap = document.querySelector(".lyrics-editor-wrap");
if (lyricsWrap) {
  lyricsWrap.addEventListener("dragover", (e) => {
    if (!e.dataTransfer?.types?.includes("Files")) return;
    e.preventDefault();
    lyricsWrap.classList.add("drag-over");
  });
  lyricsWrap.addEventListener("dragleave", (e) => {
    if (!lyricsWrap.contains(e.relatedTarget)) lyricsWrap.classList.remove("drag-over");
  });
  lyricsWrap.addEventListener("drop", async (e) => {
    const file = e.dataTransfer?.files?.[0];
    lyricsWrap.classList.remove("drag-over");
    if (!file || (!LYRICS_EXT_RE.test(file.name || "") && !String(file.type || "").startsWith("text/"))) return;
    e.preventDefault();
    try {
      await handleLyricsFileUpload(file);
    } catch (err) {
      showError(err?.message || String(err));
    }
  });
}

if ($("btn-lyrics-format")) {
  $("btn-lyrics-format").onclick = async () => {
    const ta = $("lyrics");
    const btn = $("btn-lyrics-format");
    if (!ta || !btn) return;
    const raw = ta.value;
    if (!raw.trim()) {
      toast(t("comp.lyricsNeedInput"));
      ta.focus();
      return;
    }
    const model = activeModel();
    const res = convertLyricsToModelFormat(raw, { targetModel: model });
    let nextText = res.text;
    let usedAi = false;

    if (!res.hasSectionTags && state.llmConfig?.activeProfileId && res.text.length <= 8000) {
      btn.disabled = true;
      btn.classList.add("loading");
      try {
        const aiRes = await api("/api/studio/llm/format-lyrics", {
          lyrics: res.text,
          targetModel: model,
        });
        if (aiRes?.lyrics && String(aiRes.lyrics).trim()) {
          nextText = String(aiRes.lyrics).trim();
          usedAi = true;
        }
      } catch {
        // Fallback silently to rule-based conversion result
      } finally {
        btn.disabled = false;
        btn.classList.remove("loading");
      }
    }

    if (nextText && nextText !== raw) {
      pushLyricsUndo(raw);
      ta.value = nextText;
      ta.focus();
    }

    const capLen = ($("caption")?.value || "").trim().length;
    if (capLen + nextText.length > 4096) {
      toast(t("comp.lyricsOverBudget"));
    } else if (usedAi) {
      toast(t("comp.lyricsFormattedAi"));
    } else if (res.strippedBilingual) {
      toast(t("comp.lyricsFormattedBilingual"));
    } else if (nextText === raw) {
      toast(t("comp.lyricsAlreadyClean"));
    } else {
      toast(t("comp.lyricsFormatted"));
    }
  };
}

function resetComposerToInitial() {
  if ($("inspire-prompt")) $("inspire-prompt").value = "";
  state.inspireInst = false;
  state.inspireExpanded = null;
  if ($("caption")) $("caption").value = "";
  if ($("lyrics")) $("lyrics").value = "";
  if ($("plan_caption")) $("plan_caption").value = "";
  if ($("plan_caption_prompt")) $("plan_caption_prompt").checked = false;
  if ($("language")) $("language").value = "";
  if ($("timesignature")) $("timesignature").value = "";
  if ($("duration")) $("duration").value = "";
  if ($("max_duration")) $("max_duration").value = "";
  setDurationMode("auto");
  if ($("bpm")) $("bpm").value = "";
  if ($("keyscale")) $("keyscale").value = "";
  if ($("seed")) $("seed").value = "";
  setSeedMode("random");
  if ($("batch")) $("batch").value = "1";
  if ($("streaming")) $("streaming").checked = true;
  const outBoth = document.querySelector('input[name="output_mode"][value="both"]');
  if (outBoth) outBoth.checked = true;
  const cotDefault = document.querySelector('input[name="yue2_cot"][value="flash_lm"]');
  if (cotDefault) cotDefault.checked = true;
  stopRefClipPreview();
  state.singerRef = null;
  state.styleRef = null;
  if ($("singer-clip-lyrics")) $("singer-clip-lyrics").value = "";
  if ($("style-slot-check")) $("style-slot-check").checked = true;
  if ($("style-turn-check")) $("style-turn-check").checked = false;
  clearReference();
  syncInspireHint();
  syncInspireLangUI();
  syncStyleChips();
  showError("");
  saveComposerDraft();
  toast(t("comp.newResetDone"));
}

if ($("btn-new-creation")) {
  $("btn-new-creation").onclick = resetComposerToInitial;
}

$("btn-reset-form").onclick = () => {
  $("caption").value = "";
  syncStyleChips();
  showError("");
  saveComposerDraft();
};

// --- Reference / Cover ---
export function renderRefCardVisuals(ref) {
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
    const drawBars = (vals) => {
      waveEl.innerHTML = vals.map((v) => `<span class="ref-wave-bar" style="height:${Math.max(8, Math.round(v * 100))}%"></span>`).join("");
    };
    drawBars(makeWaveBars(ref.id || ref.title || "ref", 78));
    if (ref.id && ref._peaksLoadedId !== ref.id) {
      const targetId = ref.id;
      ref._peaksLoadedId = targetId;
      api(`/api/studio/audio/peaks?id=${encodeURIComponent(targetId)}&bins=78`).then((res) => {
        if (state.reference !== ref || ref.id !== targetId) return;
        const peaks = Array.isArray(res?.peaks) ? res.peaks : [];
        if (peaks.length) {
          const maxP = Math.max(...peaks.map((n) => Number(n) || 0), 0.01);
          drawBars(peaks.map((n) => Math.max(0.08, Math.min(1, (Number(n) || 0) / maxP))));
        }
        if (Number(res?.duration) > 0 && !ref.seconds) {
          ref.seconds = Number(res.duration);
          syncRefControlsUI();
        }
      }).catch(() => {});
    }
  }
  if (editBtn) {
    const canEdit = Boolean(!ref.direct && ref.abc);
    editBtn.disabled = !canEdit;
    editBtn.dataset.tooltip = ref.direct
      ? "当前模型直传原音频，不支持旋律编辑"
      : (ref.abc ? "编辑旋律" : "等待扒谱完成后可编辑旋律");
  }
  const meterWarn = $("ref-meter-warn");
  if (meterWarn) {
    const meterInfo = !ref.direct && ref.abc ? analyzeAbcMeters(ref.abc) : { count: 0 };
    if (meterInfo.count > 0) {
      meterWarn.hidden = false;
      if ($("ref-meter-text")) $("ref-meter-text").textContent = t("comp.refMeterWarn", { count: meterInfo.count, meters: meterInfo.anomalies.join("、") });
      if ($("btn-ref-normalize-meter")) $("btn-ref-normalize-meter").textContent = t("score.meterNormalizeBtn", { main: meterInfo.mainMeter });
    } else {
      meterWarn.hidden = true;
    }
  }
  const matchBtn = $("btn-match-sections");
  if (matchBtn) {
    matchBtn.hidden = Boolean(ref.direct || !ref.abc || !ref.id);
  }
  const checkWarn = $("ref-score-check-warn");
  if (checkWarn) {
    if (ref.direct || !ref.abc) {
      ref._scoreProblem = null;
      checkWarn.hidden = true;
    } else {
      const checkSeq = (ref._scoreCheckSeq = (ref._scoreCheckSeq || 0) + 1);
      checkAbcScore(ref.abc).then((problem) => {
        if (state.reference !== ref || ref._scoreCheckSeq !== checkSeq) return;
        ref._scoreProblem = problem;
        if (!problem) {
          checkWarn.hidden = true;
          return;
        }
        checkWarn.hidden = false;
        if ($("ref-score-check-text")) $("ref-score-check-text").textContent = formatScoreProblemText(problem);
        const fixBtn = $("btn-ref-fix-score");
        if (fixBtn) {
          fixBtn.hidden = !problem.fixable;
          if (problem.fixable) fixBtn.textContent = t("score.fixBtn");
        }
      });
    }
  }
}

if ($("btn-ref-normalize-meter")) {
  $("btn-ref-normalize-meter").onclick = () => {
    const ref = state.reference;
    if (!ref || ref.direct || !ref.abc) return;
    const res = normalizeAbcMeters(ref.abc);
    if (!res.changed) return;
    ref.abc = res.abc;
    renderRefCardVisuals(ref);
    toast(t("score.meterNormalized", { main: res.mainMeter, count: res.changed }), "ok");
  };
}

if ($("btn-ref-fix-score")) {
  $("btn-ref-fix-score").onclick = async () => {
    const ref = state.reference;
    const prob = ref?._scoreProblem;
    if (!ref || ref.direct || !ref.abc || !prob?.fixable) return;
    try {
      const res = await fixAbcScore(ref.abc, prob.code);
      if (!res?.abc || state.reference !== ref) return;
      ref.abc = res.abc;
      ref._scoreProblem = null;
      renderRefCardVisuals(ref);
      const msg = prob.code === "header_missing"
        ? t("score.fixedHeader", { fields: (res.added || []).join(" ") })
        : t("score.fixedColons", { count: res.removed || 0 });
      toast(msg, "ok");
    } catch (err) {
      showError(err.message);
    }
  };
}

if ($("btn-match-sections")) {
  $("btn-match-sections").onclick = async () => {
    const ref = state.reference;
    const lyricsEl = $("lyrics");
    const lyrics = lyricsEl?.value || "";
    if (!ref || ref.direct || !ref.abc || !ref.id) return;
    if (!lyrics.trim()) {
      showError(t("score.matchEmptyLyrics"));
      return;
    }
    const btn = $("btn-match-sections");
    btn.disabled = true;
    try {
      const res = await runStudioTask(
        "/api/studio/score/match-sections",
        { abc: ref.abc, lyrics, song_id: ref.id, async: true },
        { fallbackLabel: t("score.matchProgress") },
      );
      const proposal = res?.proposal;
      if (!proposal) return;
      if (proposal.unchanged) {
        toast(t("score.matchSectionsUnchanged"), "ok");
        return;
      }
      openMatchSectionsModal(proposal, (newLyrics) => {
        if (!lyricsEl) return;
        pushLyricsUndo(lyricsEl.value);
        lyricsEl.value = newLyrics;
        lyricsEl.dispatchEvent(new Event("input", { bubbles: true }));
      });
    } catch (err) {
      showError(err.message);
    } finally {
      btn.disabled = false;
    }
  };
}

export function clearReference() {
  state.reference = null;
  state.mashupRefs = [];
  if (typeof renderMashupChips === "function") renderMashupChips();
  $("ref-active").hidden = true;
  $("ref-shift-row").hidden = true;
  if ($("ref-meter-warn")) $("ref-meter-warn").hidden = true;
  if ($("ref-score-check-warn")) $("ref-score-check-warn").hidden = true;
  if ($("btn-match-sections")) $("btn-match-sections").hidden = true;
  $("cover-dropzone").hidden = false;
  $("ref-shift").value = "0";
  renderRefCardVisuals(null);
  stopRefClipPreview();
  if ($("ref-score-instrumental")) $("ref-score-instrumental").checked = false;
  if ($("ref-score-speed")) $("ref-score-speed").value = "100";
  if ($("ref-score-chords")) $("ref-score-chords").checked = true;
  if ($("ref-analysis-summary")) {
    $("ref-analysis-summary").hidden = true;
    $("ref-analysis-summary").innerHTML = "";
  }
  if (state.mode === "create") $("cover-section").hidden = true;
  syncCoverStyleUI();
  syncYue2CoverState();
  syncRefControlsUI();
  syncIdleProgress();
}
$("ref-clear").onclick = clearReference;

async function hydrateReferenceMetadata(ref, { preserveForm = false } = {}) {
  if (!ref?.id) return;
  const detail = await api(`/api/sessions/${ref.id}`).catch(() => null);
  if (state.reference !== ref) return;
  if (!detail) {
    // Reconcile stale draft reference if the backing session was deleted.
    if (preserveForm) {
      clearReference();
      saveComposerDraft();
    }
    return;
  }
  const opts = detail.options || {};
  const cache = detail.studio_style_cache || {};
  ref.origLyrics = (opts.lyrics || cache.lyrics || "").trim();
  ref.origPlanCaption = (opts.plan_caption || cache.plan_caption || "").trim();
  ref.origLanguage = (opts.language || cache.language || "").trim();
  ref.origBpm = opts.bpm || cache.bpm || null;
  ref.origKeyscale = (opts.keyscale || cache.keyscale || "").trim();
  ref.origTimesig = (opts.timesignature || cache.timesignature || "").trim();
  if (cache.source) ref.analysisSource = cache.source;
  if (cache.summary) ref.styleSummary = cache.summary;
  if (cache.note) ref.styleNote = cache.note;
  if (cache.hasVocal !== undefined && cache.hasVocal !== null) ref.hasVocal = cache.hasVocal;
  if (Array.isArray(cache.sections) && cache.sections.length) ref.styleSections = cache.sections;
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
  if (ref.origCaption && (!preserveForm || !$("caption").value.trim())) {
    $("caption").value = ref.origCaption;
    syncStyleChips();
  }
  if (ref.origPlanCaption && $("plan_caption") && !$("plan_caption").value.trim()) $("plan_caption").value = ref.origPlanCaption;
  if (ref.origBpm && $("bpm") && !$("bpm").value) $("bpm").value = String(ref.origBpm);
  if (ref.origKeyscale && $("keyscale") && !$("keyscale").value.trim()) $("keyscale").value = ref.origKeyscale;
  if (ref.origTimesig && $("timesignature") && !$("timesignature").value.trim()) $("timesignature").value = ref.origTimesig;
  if (ref.origLanguage && $("language") && !$("language").value) $("language").value = ref.origLanguage;
  if (ref.origLyrics && !$("lyrics").value.trim()) {
    $("lyrics").value = ref.origLyrics;
  }
  syncCoverStyleUI();
}

const SCORE_RATE_KEY = "acemusic_score_rate_v1";
let _scoreWarm = false;

function readScoreRate() {
  try {
    const v = Number(localStorage.getItem(SCORE_RATE_KEY));
    return Number.isFinite(v) && v > 0.02 && v < 10 ? v : null;
  } catch {
    return null;
  }
}

function recordScoreRate(transcribeSec, audioSec) {
  if (!(transcribeSec > 0) || !(audioSec > 0)) return;
  const sample = transcribeSec / audioSec;
  if (!(sample > 0.02 && sample < 10)) return;
  const prev = readScoreRate();
  const next = prev ? prev * 0.65 + sample * 0.35 : sample;
  try {
    localStorage.setItem(SCORE_RATE_KEY, next.toFixed(4));
  } catch {}
}

function scoreReference(ref) {
  if (ref.scorePromise && ref.status === "scoring") return ref.scorePromise;
  ref.status = "scoring";
  const startedAt = Date.now();
  const rate = readScoreRate();
  const estTotalSec = rate && ref.seconds > 0 ? Math.max(4, Math.ceil(ref.seconds * rate)) : null;
  const firstRunHint = !_scoreWarm;
  const updateScoringText = () => {
    if (state.reference !== ref || ref.status !== "scoring") return;
    const elapsed = Math.floor((Date.now() - startedAt) / 1000);
    const secTxt = elapsed > 0 ? ` ${elapsed}s` : "";
    const estTxt = estTotalSec
      ? (elapsed < estTotalSec ? ` / 预计约 ${fmtTaskDuration(estTotalSec)}` : " · 仍在处理...")
      : (firstRunHint ? "（首次需加载模型）" : "");
    $("ref-status").textContent = `SheetSage2 扒谱中...${secTxt}${estTxt}`;
    if (state.mode !== "inspire" || state.isRunning) {
      const label = firstRunHint && !estTotalSec
        ? "SheetSage2 正在扒谱（首次需加载模型）..."
        : "SheetSage2 正在扒谱...";
      if (estTotalSec && elapsed < estTotalSec) {
        setProgress(label, elapsed, estTotalSec, null, { stage: "score", elapsedSec: elapsed, etaSec: estTotalSec - elapsed });
      } else {
        setProgress(label, null, null, estTotalSec ? "收尾中..." : "", { stage: "score", elapsedSec: elapsed, indeterminate: true });
      }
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
      if (scored.source !== "song") {
        _scoreWarm = true;
        recordScoreRate(Number(scored.transcribe_seconds), Number(ref.seconds));
      }
      const sec = Math.round(ref.seconds || 0);
      $("ref-status").textContent = scored.source === "song"
        ? `已有乐谱 · ${sec}s`
        : `扒谱完成 (${scored.transcribe_seconds ?? "?"}s) · ${sec}s`;
      $("ref-shift-row").hidden = false;
      renderRefCardVisuals(ref);
      syncCoverStyleUI();
      runLocalRefAnalysis(ref);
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

function resetReferenceTheoryFields() {
  // Clear previous song's timing/key inputs so stale values never override the new cover score.
  for (const id of ["bpm", "keyscale", "timesignature", "duration"]) {
    if ($(id)) $(id).value = "";
  }
}

export async function setReference(song, targetMode = "cover", opts = {}) {
  if (!supportsReference()) {
    showError(t("comp.coverUnsupported", { model: MODEL_LABELS[activeModel()] || activeModel() }));
    return;
  }
  const preserveForm = Boolean(opts.preserveForm);
  const direct = activeModel() === "ace-step-1.5";
  const ref = {
    id: song.id,
    title: song.title || "未命名音频",
    abc: null,
    direct,
    seconds: song.seconds || 0,
    clipStart: opts.clipStart ?? null,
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
  if (!direct && state.singerRef && !preserveForm) {
    if (_refPreview.key === "singer") stopRefClipPreview();
    state.singerRef = null;
    toast(t("ref.voiceClearedByCover"));
  }
  if (!preserveForm) resetReferenceTheoryFields();
  if (opts.refOpts) {
    if ($("ref-shift") && opts.refOpts.shift) $("ref-shift").value = opts.refOpts.shift;
    if ($("ref-score-instrumental")) $("ref-score-instrumental").checked = Boolean(opts.refOpts.instrumental);
    if ($("ref-score-chords")) $("ref-score-chords").checked = opts.refOpts.chords !== false;
    if ($("ref-score-speed") && opts.refOpts.speed) $("ref-score-speed").value = opts.refOpts.speed;
  }
  setMode(targetMode);
  $("cover-section").hidden = false;
  $("cover-dropzone").hidden = true;
  $("ref-active").hidden = false;
  $("ref-title").textContent = ref.title;
  $("ref-shift-row").hidden = true;
  renderRefCardVisuals(ref);
  showError("");
  syncCoverStyleUI();
  syncRefControlsUI();
  if (!preserveForm) scheduleSaveDraft();

  hydrateReferenceMetadata(ref, { preserveForm });

  if (direct) {
    const sec = ref.seconds ? ` · ${Math.round(ref.seconds)}s` : "";
    $("ref-status").textContent = `源音频参考就绪${sec}`;
    syncIdleProgress();
    runLocalRefAnalysis(ref);
    return;
  }

  try {
    await scoreReference(ref);
  } catch (err) {
    if (state.reference === ref && !state.isRunning && !preserveForm) showError(err.message);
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

function fmtUploadMB(bytes) {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export async function uploadAudioFile(file, useAsCover = false, forcedMode = null) {
  if (!file) return;
  showError("");

  if (!useAsCover) {
    if (!state.isRunning) {
      setProgress("正在上传音频...", null, null, "");
    }
    try {
      const data = await uploadWithProgress(file, (loaded, total) => {
        if (state.isRunning) return;
        if (total > 0 && loaded >= total) {
          setProgress("上传完成，正在处理音频...", null, null, fmtUploadMB(total), { stage: "upload", indeterminate: true });
        } else {
          const pct = total > 0 ? Math.min(99, Math.floor((100 * loaded) / total)) : 0;
          setProgress(`正在上传音频 (${fmtUploadMB(loaded)} / ${fmtUploadMB(total)})...`, loaded, total, `${pct}%`, { stage: "upload" });
        }
      });
      await loadLibrary();
      openDetail(data.id, false);
      return data;
    } finally {
      syncIdleProgress();
    }
  }

  const targetMode = forcedMode || (state.mode === "create" ? "create" : "cover");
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
  resetReferenceTheoryFields();
  $("cover-section").hidden = false;
  $("cover-dropzone").hidden = true;
  $("ref-active").hidden = false;
  $("ref-title").textContent = ref.title;
  $("ref-status").textContent = "正在上传音频...";
  $("ref-shift-row").hidden = true;
  renderRefCardVisuals(ref);
  setProgress("正在上传参考音频...", null, null, "");
  syncCoverStyleUI();
  syncGenerateButton();

  ref.readyPromise = (async () => {
    try {
      const data = await uploadWithProgress(file, (loaded, total) => {
        if (state.reference !== ref) return;
        const done = total > 0 && loaded >= total;
        const pct = total > 0 ? Math.min(done ? 100 : 99, Math.floor((100 * loaded) / total)) : 0;
        $("ref-status").textContent = done ? "上传完成，正在解析音频..." : t("comp.uploadingPct", { pct });
        if (state.mode !== "inspire" || state.isRunning) {
          if (done) {
            setProgress("上传完成，正在解析参考音频...", null, null, fmtUploadMB(total), { stage: "upload", indeterminate: true });
          } else {
            setProgress(`正在上传参考音频 (${fmtUploadMB(loaded)} / ${fmtUploadMB(total)})...`, loaded, total, `${pct}%`, { stage: "upload" });
          }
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
        runLocalRefAnalysis(ref);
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
// Use uninitialized `var` so circular ESM init from retake-studio.js neither hits TDZ nor gets overwritten.
var retakeSongDropHandler;
export function registerRetakeDropHandler(fn) {
  retakeSongDropHandler = typeof fn === "function" ? fn : null;
}
function handleDroppedSongForCurrentMode(song) {
  if (!song?.id) return;
  if (state.mode === "retake" && retakeSongDropHandler) {
    retakeSongDropHandler(song);
    return;
  }
  setReference(song, state.mode === "create" ? "create" : "cover");
}
function isJsonDropFile(f) {
  return Boolean(f && (f.type === "application/json" || /\.json$/i.test(f.name || "")));
}
window.addEventListener("dragover", (e) => e.preventDefault());
window.addEventListener("drop", (e) => {
  if (e.defaultPrevented) return;
  e.preventDefault();
  const f = e.dataTransfer?.files?.[0];
  if (isJsonDropFile(f)) importGenerationInputs(f);
});

dropzone.onclick = () => $("cover-file-input").click();
$("cover-file-input").onchange = (e) => {
  const f = e.target.files?.[0];
  e.target.value = "";
  if (f) uploadAudioFile(f, true).catch((err) => showError(err.message));
};

function resolveRefDropTarget(el) {
  if (!el || typeof el.closest !== "function") return "cover";
  if (el.closest("#btn-dock-voice, #singer-ref-card")) return "voice";
  if (el.closest("#btn-dock-style, #style-ref-card")) return "style";
  return "cover";
}
function clearRefDragHighlights() {
  dropzone?.classList.remove("dragover");
  $("retake-dropzone")?.classList.remove("drag-over");
  $("ref-dock")?.classList.remove("dragover");
  $("btn-dock-cover")?.classList.remove("dragover");
  $("btn-dock-voice")?.classList.remove("dragover");
  $("btn-dock-style")?.classList.remove("dragover");
  $("singer-ref-card")?.classList.remove("dragover");
  $("style-ref-card")?.classList.remove("dragover");
  createPanel?.classList.remove("dragover");
}
function applyRefDragHighlight(targetEl) {
  clearRefDragHighlights();
  if (state.mode === "retake") {
    $("retake-dropzone")?.classList.add("drag-over");
  } else {
    dropzone?.classList.add("dragover");
    $("ref-dock")?.classList.add("dragover");
    const kind = resolveRefDropTarget(targetEl);
    if (kind === "voice") {
      $("btn-dock-voice")?.classList.add("dragover");
      $("singer-ref-card")?.classList.add("dragover");
    } else if (kind === "style") {
      $("btn-dock-style")?.classList.add("dragover");
      $("style-ref-card")?.classList.add("dragover");
    } else {
      $("btn-dock-cover")?.classList.add("dragover");
    }
  }
  createPanel?.classList.add("dragover");
}
function handleDroppedSongToKind(song, kind) {
  if (!song?.id) return;
  if (state.mode === "retake") {
    handleDroppedSongForCurrentMode(song);
    return;
  }
  if (kind === "voice") { setSingerRef(song); return; }
  if (kind === "style") { setStyleRef(song); return; }
  handleDroppedSongForCurrentMode(song);
}

function handleCoverDragOver(e) {
  e.preventDefault();
  if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
  applyRefDragHighlight(e.target);
}
function handleCoverDragLeave(e) {
  if (!e.currentTarget.contains(e.relatedTarget)) {
    clearRefDragHighlights();
  }
}
function handleCoverDrop(e) {
  e.preventDefault();
  e.stopPropagation();
  const dropKind = resolveRefDropTarget(e.target);
  clearRefDragHighlights();
  const songRaw = e.dataTransfer?.getData(SONG_DRAG_TYPE);
  const droppedSong = songRaw ? (() => { try { return JSON.parse(songRaw); } catch { return null; } })() : draggingSong;
  draggingSong = null;
  if (droppedSong?.id) {
    handleDroppedSongToKind(droppedSong, dropKind);
    return;
  }
  const f = e.dataTransfer?.files?.[0];
  if (isJsonDropFile(f)) {
    importGenerationInputs(f);
    return;
  }
  if (f && /\.(abc|mid|midi|xml|musicxml|mxl)$/i.test(f.name || "")) {
    handleScoreUploadFile(f);
    return;
  }
  if (f) {
    if (dropKind === "voice" && state.mode !== "retake") {
      uploadExtraRefFile("singer", f);
    } else if (dropKind === "style" && state.mode !== "retake") {
      uploadExtraRefFile("style", f);
    } else {
      uploadAudioFile(f, state.mode !== "retake").catch((err) => showError(err.message));
    }
  }
}

if (createPanel) {
  createPanel.addEventListener("dragover", handleCoverDragOver);
  createPanel.addEventListener("dragleave", handleCoverDragLeave);
  createPanel.addEventListener("drop", handleCoverDrop);
}

// Pointer-based drag for library songs (works reliably in Tauri WebView2 & all browsers)
export const songDrag = { song: null, startX: 0, startY: 0, active: false, ghost: null, suppressClickUntil: 0 };
function isPointInPanel(x, y) {
  if (!createPanel) return false;
  const r = createPanel.getBoundingClientRect();
  return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
}
function endSongPointerDrag(dropX, dropY, shouldDrop) {
  if (songDrag.ghost) { songDrag.ghost.remove(); songDrag.ghost = null; }
  clearRefDragHighlights();
  document.body.classList.remove("is-dragging-song");
  const { song, active } = songDrag;
  songDrag.song = null;
  songDrag.active = false;
  if (active) {
    songDrag.suppressClickUntil = Date.now() + 250;
    if (shouldDrop && song && isPointInPanel(dropX, dropY)) {
      const hitEl = document.elementFromPoint(dropX, dropY);
      handleDroppedSongToKind(song, resolveRefDropTarget(hitEl));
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
    const actionLabel = state.mode === "retake" ? "拖入重绘" : "拖入参考";
    ghost.textContent = `${actionLabel}：${songDrag.song.title || "未命名作品"}`;
    document.body.appendChild(ghost);
    songDrag.ghost = ghost;
  }
  if (songDrag.ghost) {
    songDrag.ghost.style.transform = `translate(${e.clientX + 14}px, ${e.clientY + 14}px)`;
  }
  const over = isPointInPanel(e.clientX, e.clientY);
  if (over) {
    applyRefDragHighlight(document.elementFromPoint(e.clientX, e.clientY));
  } else {
    clearRefDragHighlights();
  }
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

// --- Top Unified Progress Bar & Persistent Per-Stage Timing ---
const GEN_TIMING_KEY = "acemusic_gen_timing_v1";
let _genTiming = null;
let _genTickTimer = null;
let _lastProgressState = { label: "", current: null, total: null, countText: null, stage: null, etaText: null, indeterminate: false, estimator: null };
let _uploadTiming = null;

function readTimingMap() {
  try {
    const raw = localStorage.getItem(GEN_TIMING_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function writeTimingMap(map) {
  try {
    localStorage.setItem(GEN_TIMING_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota/access errors.
  }
}

function saveGenTiming(timing) {
  if (!timing?.id) return;
  const map = readTimingMap();
  map[timing.id] = timing;
  writeTimingMap(map);
}

function loadGenTiming(id) {
  if (!id) return null;
  const entry = readTimingMap()[id];
  return entry && typeof entry === "object" ? entry : null;
}

function clearGenTiming(id) {
  if (!id) return;
  const map = readTimingMap();
  if (id in map) {
    delete map[id];
    writeTimingMap(map);
  }
}

function parseTimestampMs(val) {
  if (val == null || val === "") return null;
  let ms = NaN;
  if (typeof val === "number" && Number.isFinite(val)) {
    ms = val < 1e12 ? val * 1000 : val;
  } else if (typeof val === "string") {
    const num = Number(val);
    ms = Number.isFinite(num) ? (num < 1e12 ? num * 1000 : num) : Date.parse(val);
  }
  if (!Number.isFinite(ms) || ms <= 0 || ms > Date.now() + 300000) return null;
  return ms;
}

function fmtTaskDuration(sec) {
  const s = Math.max(0, Math.floor(sec));
  if (s >= 3600) {
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    return `${h}h${String(m).padStart(2, "0")}m${String(s % 60).padStart(2, "0")}s`;
  }
  if (s >= 60) {
    return `${Math.floor(s / 60)}m${String(s % 60).padStart(2, "0")}s`;
  }
  return `${s}s`;
}

function getGenElapsedSec(timing, now = Date.now()) {
  if (!timing) return 0;
  const ms = (timing.accumulatedMs || 0) + (timing.resumedAt ? Math.max(0, now - timing.resumedAt) : 0);
  return Math.max(0, Math.floor(ms / 1000));
}

function stageEtaPrefix(stage) {
  if (stage === "loading") return "加载剩余";
  if (stage === "dit") return "渲染剩余";
  if (stage === "decoder") return "解码剩余";
  if (stage === "music" || stage === "first_window") return "采样剩余";
  if (stage === "abc") return "编谱剩余";
  if (stage === "upload") return "上传剩余";
  if (stage === "score") return "预计剩余";
  if (stage === "separate") return "分轨剩余";
  if (stage === "export") return "保存剩余";
  if (stage === "infer" || stage === "align") return "对齐剩余";
  if (stage === "plan") return "规划剩余";
  return "本阶段剩余";
}

function formatStageEta(stage, timing, current, total, now = Date.now()) {
  if (!(total > 0) || !stage) return "";
  const prefix = stageEtaPrefix(stage);
  const cur = Math.max(0, current ?? 0);
  if (cur >= total) return "阶段收尾中...";
  const done = Math.max(0, cur - (timing?.stageStartCurrent ?? 0));
  const elapsedMs = timing?.stageStartedAt ? Math.max(0, now - timing.stageStartedAt) : 0;
  if (elapsedMs < 2000 || done <= 0) return `${prefix}估算中...`;
  const remSec = Math.ceil(((total - cur) * elapsedMs) / done / 1000);
  return `${prefix}约 ${fmtTaskDuration(remSec)}`;
}

function ensureTaskTiming(id, backendStartMs = null) {
  const now = Date.now();
  if (_genTiming && _genTiming.id === id) {
    if (backendStartMs && !(_genTiming.accumulatedMs > 0)) {
      _genTiming.resumedAt = Math.min(_genTiming.resumedAt || now, backendStartMs);
      saveGenTiming(_genTiming);
    }
    return _genTiming;
  }
  const saved = loadGenTiming(id);
  if (saved) {
    _genTiming = { ...saved, id, resumedAt: saved.resumedAt || now };
    saveGenTiming(_genTiming);
    return _genTiming;
  }
  if (_genTiming && !_genTiming.id) {
    _genTiming = {
      ..._genTiming,
      id,
      resumedAt: backendStartMs || _genTiming.resumedAt || now,
    };
    saveGenTiming(_genTiming);
    return _genTiming;
  }
  _genTiming = {
    id,
    accumulatedMs: 0,
    resumedAt: backendStartMs || now,
    stage: null,
    stageStartedAt: null,
    stageStartCurrent: 0,
  };
  saveGenTiming(_genTiming);
  return _genTiming;
}

function startGenTick() {
  if (_genTickTimer) return;
  _genTickTimer = setInterval(() => {
    if (!state.isRunning) {
      stopGenTick();
      return;
    }
    renderTaskProgress();
  }, 1000);
}

function stopGenTick() {
  if (_genTickTimer) {
    clearInterval(_genTickTimer);
    _genTickTimer = null;
  }
}

function renderTaskProgress(overrideElapsedSec = null) {
  const bar = $("engine-boot-bar");
  const textEl = $("engine-boot-text");
  const elapsedEl = $("engine-boot-elapsed");
  const etaEl = $("engine-boot-eta");
  const pctEl = $("engine-boot-pct");
  const fillEl = $("engine-boot-fill");
  if (!bar || !textEl || !fillEl) return;

  const now = Date.now();
  const est = typeof _lastProgressState.estimator === "function" ? _lastProgressState.estimator(now) : null;
  const label = est?.label ?? _lastProgressState.label;
  const current = est ? est.current : _lastProgressState.current;
  const total = est ? est.total : _lastProgressState.total;
  const countText = est?.countText !== undefined ? est.countText : _lastProgressState.countText;
  const stage = _lastProgressState.stage;
  const etaText = est?.etaText !== undefined ? est.etaText : _lastProgressState.etaText;
  const indeterminate = est ? Boolean(est.indeterminate) : _lastProgressState.indeterminate;
  bar.dataset.source = "task";
  bar.hidden = false;
  bar.classList.remove("error");
  bar.classList.add("is-task");
  bar.title = label || "任务进行中";
  if (label != null) textEl.textContent = label;

  const elapsedSec = overrideElapsedSec != null
    ? overrideElapsedSec
    : (stage === "upload" && _uploadTiming ? Math.floor((now - _uploadTiming.startedAt) / 1000) : (_genTiming ? getGenElapsedSec(_genTiming, now) : null));
  if (elapsedEl) elapsedEl.textContent = elapsedSec != null ? `已运行 ${fmtTaskDuration(elapsedSec)}` : "";

  const etaTiming = stage === "upload" ? _uploadTiming : _genTiming;
  if (etaEl) {
    etaEl.textContent = etaText != null ? etaText : formatStageEta(stage, etaTiming, current, total, now);
  }

  if (!indeterminate && total > 0) {
    const pct = Math.min(100, Math.floor((100 * (current ?? 0)) / total));
    if (pctEl) pctEl.textContent = countText ?? `${pct}%`;
    fillEl.classList.remove("is-indeterminate");
    fillEl.style.width = `${Math.max(2, pct)}%`;
  } else {
    if (pctEl) pctEl.textContent = countText ?? (current ? String(current) : "");
    fillEl.classList.add("is-indeterminate");
  }
}

function hideTaskProgress() {
  const bar = $("engine-boot-bar");
  if (bar?.dataset.source === "task") {
    bar.hidden = true;
    bar.classList.remove("is-task", "error");
    delete bar.dataset.source;
    const elapsedEl = $("engine-boot-elapsed");
    const etaEl = $("engine-boot-eta");
    const pctEl = $("engine-boot-pct");
    const fillEl = $("engine-boot-fill");
    if (elapsedEl) elapsedEl.textContent = "";
    if (etaEl) etaEl.textContent = "";
    if (pctEl) pctEl.textContent = "";
    if (fillEl) {
      fillEl.classList.remove("is-indeterminate");
      fillEl.style.width = "0%";
    }
  }
}

export function setProgress(label, current = null, total = null, countText = null, opts = null) {
  const stage = opts?.stage ?? (state.isRunning ? _lastProgressState.stage : null);
  if (stage === "upload") {
    if (!_uploadTiming || !(current > 0)) {
      _uploadTiming = { startedAt: Date.now(), stageStartedAt: Date.now(), stageStartCurrent: current ?? 0 };
    }
  } else {
    _uploadTiming = null;
  }
  const etaText = opts?.etaText !== undefined
    ? opts.etaText
    : (opts?.etaSec != null ? `${stageEtaPrefix(stage)}约 ${fmtTaskDuration(opts.etaSec)}` : null);
  _lastProgressState = {
    label: label != null ? label : _lastProgressState.label,
    current,
    total,
    countText,
    stage,
    etaText,
    indeterminate: Boolean(opts?.indeterminate),
    estimator: opts?.estimator ?? null,
  };
  renderTaskProgress(opts?.elapsedSec ?? null);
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
  if (!activePrep) hideTaskProgress();
}

export function setRunningUI(running, statusText = "") {
  const prevId = state.runningId;
  state.isRunning = running;
  state.pendingAction = null;
  if (!running && statusText !== "paused") state.runningId = null;
  syncGenerateButton();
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
    const now = Date.now();
    if (prevId) {
      ensureTaskTiming(prevId);
    } else if (!_genTiming || _genTiming.id) {
      _genTiming = { id: null, accumulatedMs: 0, resumedAt: now, stage: null, stageStartedAt: null, stageStartCurrent: 0 };
    }
    _lastProgressState = { label: "准备中...", current: null, total: null, countText: "", stage: null, etaText: null, indeterminate: true };
    renderTaskProgress();
    startGenTick();
  } else {
    stopGenTick();
    if (statusText === "paused" && _genTiming) {
      const now = Date.now();
      _genTiming = {
        ..._genTiming,
        accumulatedMs: (_genTiming.accumulatedMs || 0) + (_genTiming.resumedAt ? Math.max(0, now - _genTiming.resumedAt) : 0),
        resumedAt: null,
      };
      saveGenTiming(_genTiming);
    } else {
      if (prevId) clearGenTiming(prevId);
      _genTiming = null;
    }
    syncIdleProgress();
  }
}

function createGenObserver() {
  return {
    planSummary: "",
    plannedDurationSec: null,
    abcBars: 0,
    lmStage: null,
    lmTokens: 0,
    lmSeconds: 0,
    endedStages: new Set(),
    ditWindows: 0,
    ditEndSec: 0,
    decoderEndSec: 0,
    audioEndSec: 0,
    firstPcm: false,
    shownWarnings: new Set(),
  };
}

function formatPlanSummary(meta) {
  if (!meta || typeof meta !== "object") return "";
  const parts = [];
  if (Number.isFinite(Number(meta.bpm)) && Number(meta.bpm) > 0) parts.push(`${Math.round(Number(meta.bpm))} BPM`);
  if (meta.keyscale) parts.push(String(meta.keyscale));
  const dur = Number(meta.duration_seconds ?? meta.duration);
  if (Number.isFinite(dur) && dur > 0) parts.push(fmtTaskDuration(dur));
  return parts.join(" · ");
}

function ingestGenEvent(obs, ev) {
  if (!ev || typeof ev !== "object") return;
  switch (ev.event) {
    case "metadata_preview":
    case "metadata": {
      const meta = ev.metadata || {};
      const summary = formatPlanSummary(meta);
      if (summary) obs.planSummary = summary;
      const dur = Number(meta.duration_seconds ?? meta.duration);
      if (Number.isFinite(dur) && dur > 0) obs.plannedDurationSec = dur;
      break;
    }
    case "abc":
    case "abc_final": {
      if (typeof ev.text === "string" && ev.text) {
        const bars = (ev.text.match(/\|/g) || []).length;
        if (bars > obs.abcBars) obs.abcBars = bars;
      }
      if (ev.event === "abc_final") obs.endedStages.add("abc");
      break;
    }
    case "lm_progress": {
      if (ev.stage) obs.lmStage = ev.stage;
      if (Number.isFinite(Number(ev.tokens))) obs.lmTokens = Number(ev.tokens);
      if (Number.isFinite(Number(ev.seconds))) obs.lmSeconds = Number(ev.seconds);
      if (ev.stage) obs.endedStages.delete(ev.stage);
      break;
    }
    case "stage_end": {
      if (ev.stage) obs.endedStages.add(ev.stage);
      if (ev.stage === obs.lmStage && Number.isFinite(Number(ev.tokens))) obs.lmTokens = Number(ev.tokens);
      if (ev.stage === obs.lmStage && Number.isFinite(Number(ev.seconds))) obs.lmSeconds = Number(ev.seconds);
      break;
    }
    case "dit": {
      obs.ditWindows += 1;
      if (Number.isFinite(Number(ev.end))) obs.ditEndSec = Math.max(obs.ditEndSec, Number(ev.end) / 25);
      break;
    }
    case "decoder": {
      if (Number.isFinite(Number(ev.end))) obs.decoderEndSec = Math.max(obs.decoderEndSec, Number(ev.end) / 25);
      break;
    }
    case "audio": {
      if (Number.isFinite(Number(ev.end))) obs.audioEndSec = Math.max(obs.audioEndSec, Number(ev.end) / 48000);
      break;
    }
    case "first_pcm": {
      obs.firstPcm = true;
      break;
    }
    case "warning": {
      const msg = ev.message || ev.warning;
      if (msg && !obs.shownWarnings.has(msg)) {
        obs.shownWarnings.add(msg);
        toast(String(msg), "err");
      }
      break;
    }
    case "error": {
      showError(ev.error || ev.message || "生成出错");
      break;
    }
    default:
      break;
  }
}

function fmtTokRate(tokens, seconds) {
  if (!(tokens > 0) || !(seconds >= 0.5)) return "";
  return `${Math.round(tokens / seconds)} tok/s`;
}

function normalizePrecisionLabel(raw, artifact = "") {
  const s = String(raw || "").trim();
  if (s) {
    if (/^8[- ]?bit$/i.test(s)) return "INT8";
    if (/^4[- ]?bit$/i.test(s)) return "INT4";
    return s.toUpperCase();
  }
  const m = String(artifact || "").match(/(int8|int4|bf16|fp8|mxfp8|fp16)/i);
  return m ? m[1].toUpperCase() : "";
}

function normalizeBackendLabel(raw) {
  const s = String(raw || "").trim().toLowerCase();
  if (!s) return "";
  if (s === "vllm") return "vLLM";
  if (s === "pytorch") return "PyTorch";
  if (s === "cuda") return "CUDA";
  return raw;
}

export function formatModelBadge(info = state.modelInfo, eng = null) {
  const modelKey = info?.model || "flash";
  const modelName = MODEL_LABELS[modelKey] || modelKey || "ACE Music V1 Flash";
  const prec = normalizePrecisionLabel(
    (!info?.model || info.model === "flash") ? (info?.flash_precision || eng?.precision) : eng?.precision,
    eng?.artifact,
  );
  const backend = normalizeBackendLabel(eng?.backend || (eng?.group === "audio" ? info?.audio_backend : info?.lm_backend));
  const tags = [prec, backend].filter(Boolean);
  return tags.length ? `${modelName} (${tags.join(" · ")})` : modelName;
}

export function resolveEngineLoadView(eng, info = state.modelInfo, fallbackStartedAt = null, now = Date.now()) {
  const badge = formatModelBadge(info, eng);
  const phase = eng?.phase && eng.phase !== "idle" ? eng.phase : null;
  const dur = eng?.durations || {};
  const lmSec = Number(dur.lm) > 1 ? Number(dur.lm) : 45;
  const warmupLmSec = Number(dur.warmup_lm) > 0.5 ? Number(dur.warmup_lm) : 8;
  const ditSec = Number(dur.dit) > 0.5 ? Number(dur.dit) : 5;
  const decSec = Number(dur.decoder) > 0.5 ? Number(dur.decoder) : 2;
  const warmupDitSec = Number(dur.warmup_dit) > 0.5 ? Number(dur.warmup_dit) : 6;

  // Map each sub-stage to [startPct, endPct, expectedSec, totalGroupRemAfterSec]
  const PHASE_TABLE = {
    unloading_audio: [4, 10, 2.5, lmSec],
    starting_lm: [10, 15, 2.5, lmSec],
    loading_lm: [15, 92, lmSec, 0],
    warmup_lm: [92, 97, warmupLmSec, 0],
    lm_ready: [98, 98, 0, 0],
    unloading_lm: [5, 14, 2.5, 6 + ditSec + decSec + warmupDitSec],
    starting_audio: [14, 28, 6, ditSec + decSec + warmupDitSec],
    loading_dit: [28, 58, ditSec, decSec + warmupDitSec],
    loading_decoder: [58, 74, decSec, warmupDitSec],
    warmup_dit: [74, 96, warmupDitSec, 0],
    audio_ready: [98, 98, 0, 0],
  };

  const spec = phase ? PHASE_TABLE[phase] : null;
  const elapsedInPhase = Number.isFinite(eng?.phase_elapsed_sec)
    ? Math.max(0, eng.phase_elapsed_sec)
    : (fallbackStartedAt ? Math.max(0, (now - fallbackStartedAt) / 1000) : 0);

  let pct;
  let remSec;
  if (spec) {
    const [p0, p1, expSec, afterSec] = spec;
    if (expSec <= 0 || p1 <= p0) {
      pct = p1;
      remSec = 0;
    } else {
      const ratio = Math.min(0.96, elapsedInPhase / expSec);
      pct = Math.round(p0 + (p1 - p0) * ratio);
      remSec = Math.max(0, Math.ceil((expSec - elapsedInPhase) + afterSec));
    }
  } else {
    const expSec = lmSec;
    const ratio = Math.min(0.92, elapsedInPhase / expSec);
    pct = Math.max(4, Math.round(4 + 88 * ratio));
    remSec = Math.max(0, Math.ceil(expSec - elapsedInPhase));
  }

  const subText = eng?.detail ? ` · ${eng.detail}` : "";
  const label = `正在加载 ${badge}${subText}`;
  const etaText = remSec > 0 ? `加载剩余约 ${fmtTaskDuration(remSec)}` : "即将完成...";
  return {
    label,
    stage: "loading",
    current: pct,
    total: 100,
    countText: `${pct}%`,
    etaText,
    indeterminate: false,
  };
}

function resolveGenProgressView(data, obs, pendingAction, eng = null, timing = null) {
  if (pendingAction === "stop") {
    return { label: "正在停止...", stage: _lastProgressState.stage, current: _lastProgressState.current, total: _lastProgressState.total, countText: null, etaText: "", indeterminate: !(_lastProgressState.total > 0) };
  }
  if (pendingAction === "pause") {
    return { label: "正在暂停...", stage: _lastProgressState.stage, current: _lastProgressState.current, total: _lastProgressState.total, countText: null, etaText: "", indeterminate: !(_lastProgressState.total > 0) };
  }
  if (data.status === "queued") {
    return { label: `任务排队中，等待引擎空闲 · ${formatModelBadge(state.modelInfo, eng)}`, stage: "queued", current: 2, total: 100, countText: "排队中", etaText: "", indeterminate: false };
  }
  if (data.status === "pausing") {
    return { label: "正在暂停...", stage: _lastProgressState.stage, current: _lastProgressState.current, total: _lastProgressState.total, countText: null, etaText: "", indeterminate: !(_lastProgressState.total > 0) };
  }

  const prog = data.progress;
  const rawStage = prog?.stage || obs.lmStage || (obs.audioEndSec > 0 || obs.decoderEndSec > 0 ? "decoder" : obs.ditEndSec > 0 ? "dit" : null);
  const current = prog?.current ?? null;
  const total = prog?.total ?? null;
  const hasRatio = Number.isFinite(total) && total > 0 && Number.isFinite(current);
  const rateTxt = fmtTokRate(obs.lmTokens, obs.lmSeconds);
  const durHint = obs.plannedDurationSec ? ` / ${fmtTaskDuration(obs.plannedDurationSec)}` : "";

  if (rawStage === "loading") {
    const snapAt = Date.now();
    const baseElapsed = Number.isFinite(eng?.phase_elapsed_sec) ? eng.phase_elapsed_sec : null;
    const baseStartedAt = timing?.stageStartedAt || snapAt;
    const calc = (now) => {
      const liveEng = eng && baseElapsed != null
        ? { ...eng, phase_elapsed_sec: baseElapsed + Math.max(0, (now - snapAt) / 1000) }
        : eng;
      return resolveEngineLoadView(liveEng, state.modelInfo, baseStartedAt, now);
    };
    return { ...calc(snapAt), estimator: calc };
  }

  if (rawStage === "dit") {
    const renderedTxt = obs.ditEndSec > 0 ? ` · 已渲染 ${fmtTaskDuration(obs.ditEndSec)}${durHint}` : "";
    const stepTxt = hasRatio ? ` (${current}/${total} 步)` : "";
    const pcmTxt = obs.firstPcm ? " · 可试听" : "";
    if (hasRatio && current >= total) {
      return {
        label: `声学渲染窗口完成，正在解码音频${renderedTxt}${pcmTxt}...`,
        stage: "dit",
        current: 96,
        total: 100,
        countText: "96%",
        etaText: "窗口解码中...",
        indeterminate: false,
      };
    }
    return {
      label: `音频声学渲染 (DiT)${stepTxt}${renderedTxt}${pcmTxt}`,
      stage: "dit",
      current: hasRatio ? current : null,
      total: hasRatio ? total : null,
      countText: null,
      etaText: null,
      indeterminate: !hasRatio,
    };
  }

  // Non-DiT stages: plan / abc / first_window / music / decoder
  const stageEnded = rawStage && obs.endedStages.has(rawStage);
  const saturated = hasRatio && current >= total;

  if (rawStage === "music" || rawStage === "first_window") {
    const isFirst = rawStage === "first_window";
    const metaSuffix = obs.planSummary ? ` · ${obs.planSummary}` : "";
    const rateSuffix = rateTxt ? ` · ${rateTxt}` : "";
    if (stageEnded || saturated) {
      if (eng?.group === "audio" && eng.phase && eng.phase !== "idle") {
        const snapAt = Date.now();
        const baseElapsed = Number.isFinite(eng.phase_elapsed_sec) ? eng.phase_elapsed_sec : 0;
        const calc = (now) => resolveEngineLoadView(
          { ...eng, phase_elapsed_sec: baseElapsed + Math.max(0, (now - snapAt) / 1000) },
          state.modelInfo,
          snapAt,
          now,
        );
        return { ...calc(snapAt), estimator: calc };
      }
      return {
        label: isFirst
          ? `首段音乐采样完成，正在准备声学渲染${metaSuffix}...`
          : `音乐采样完成，正在切换至音频渲染${metaSuffix}...`,
        stage: rawStage,
        current: 95,
        total: 100,
        countText: "95%",
        etaText: "阶段切换中...",
        indeterminate: false,
      };
    }
    return {
      label: `${isFirst ? "首段音乐采样 (LM)" : "音乐语义采样 (LM)"}${metaSuffix}${rateSuffix}`,
      stage: rawStage,
      current: hasRatio ? current : (obs.lmTokens || current),
      total: hasRatio ? total : null,
      countText: hasRatio ? null : (obs.lmTokens > 0 ? `${obs.lmTokens} tok` : (current ? `${current} tok` : "")),
      etaText: null,
      indeterminate: !hasRatio,
    };
  }

  if (rawStage === "abc") {
    const barSuffix = obs.abcBars > 0 ? ` · ${obs.abcBars} 小节` : "";
    const tokSuffix = obs.lmTokens > 0 ? ` · ${obs.lmTokens} tok${rateTxt ? ` (${rateTxt})` : ""}` : "";
    if (stageEnded || saturated) {
      return {
        label: `乐谱编排完成${barSuffix}，正在进入音乐采样...`,
        stage: "abc",
        current: 95,
        total: 100,
        countText: "95%",
        etaText: "阶段切换中...",
        indeterminate: false,
      };
    }
    return {
      label: `旋律与乐谱编排 (ABC)${barSuffix}${tokSuffix}`,
      stage: "abc",
      current: hasRatio ? current : (obs.lmTokens || null),
      total: hasRatio ? total : null,
      countText: hasRatio ? null : (obs.lmTokens > 0 ? `${obs.lmTokens} tok` : ""),
      etaText: null,
      indeterminate: !hasRatio,
    };
  }

  if (rawStage === "plan") {
    const tokSuffix = obs.lmTokens > 0 ? ` · ${obs.lmTokens} tok${rateTxt ? ` (${rateTxt})` : ""}` : "";
    if (stageEnded || saturated) {
      const doneMeta = obs.planSummary ? `（${obs.planSummary}）` : "";
      return {
        label: `结构规划完成${doneMeta}，正在进入下一步...`,
        stage: "plan",
        current: 95,
        total: 100,
        countText: "95%",
        etaText: "阶段切换中...",
        indeterminate: false,
      };
    }
    return {
      label: `结构与参数规划${tokSuffix}...`,
      stage: "plan",
      current: hasRatio ? current : null,
      total: hasRatio ? total : null,
      countText: hasRatio ? null : (obs.lmTokens > 0 ? `${obs.lmTokens} tok` : ""),
      etaText: null,
      indeterminate: !hasRatio,
    };
  }

  if (rawStage === "decoder") {
    const sec = Math.max(obs.decoderEndSec, obs.audioEndSec);
    const secTxt = sec > 0 ? ` · 已输出 ${fmtTaskDuration(sec)}${durHint}` : "";
    return {
      label: `音频波形解码与封装${secTxt}...`,
      stage: "decoder",
      current: obs.plannedDurationSec && sec > 0 ? Math.min(sec, obs.plannedDurationSec) : null,
      total: obs.plannedDurationSec || null,
      countText: sec > 0 && !obs.plannedDurationSec ? fmtTaskDuration(sec) : null,
      etaText: null,
      indeterminate: !(obs.plannedDurationSec && sec > 0),
    };
  }

  if (eng?.phase && eng.phase !== "idle") {
    return resolveEngineLoadView(eng, state.modelInfo, timing?.stageStartedAt || Date.now());
  }
  const fallbackMeta = obs.planSummary ? ` · ${obs.planSummary}` : "";
  return {
    label: `正在准备 ${formatModelBadge(state.modelInfo, eng)}${fallbackMeta}...`,
    stage: "init",
    current: 5,
    total: 100,
    countText: "5%",
    etaText: "",
    indeterminate: false,
  };
}

export async function pollEvents(id, token) {
  let cursor = 0;
  let lastEngStage = null;
  const obs = createGenObserver();
  const sessionItem = state.sessions?.find((s) => s.id === id);
  const sessionStartMs = parseTimestampMs(sessionItem?.started_at ?? sessionItem?.created_at);
  ensureTaskTiming(id, sessionStartMs);
  startGenTick();

  while (token === state.pollToken) {
    try {
      const data = await api(`/api/sessions/${id}/events?since=${cursor}&progress=1`);
      if (token !== state.pollToken) return;
      const evStartMs = parseTimestampMs(data.started_at ?? data.created_at);
      const timing = ensureTaskTiming(id, evStartMs);
      for (const ev of data.events || []) {
        cursor = Math.max(cursor, (ev.seq ?? cursor) + 1);
        ingestGenEvent(obs, ev);
      }
      const pStage = data.progress?.stage;
      const needEngStage = !pStage || pStage === "loading"
        || ((pStage === "music" || pStage === "first_window")
          && (obs.endedStages.has(pStage) || (data.progress?.total > 0 && data.progress?.current >= data.progress?.total)));
      if (needEngStage) {
        lastEngStage = await api("/api/studio/engine/stage").catch(() => lastEngStage);
        if (token !== state.pollToken) return;
      }
      const view = resolveGenProgressView(data, obs, state.pendingAction, lastEngStage, timing);
      if (view.stage && timing.stage !== view.stage) {
        timing.stage = view.stage;
        timing.stageStartedAt = Date.now();
        timing.stageStartCurrent = view.current ?? 0;
        saveGenTiming(timing);
      } else if (view.stage && timing.stageStartedAt == null) {
        timing.stageStartedAt = Date.now();
        timing.stageStartCurrent = view.current ?? 0;
        saveGenTiming(timing);
      }
      setProgress(view.label, view.current, view.total, view.countText, {
        stage: view.stage,
        etaText: view.etaText,
        indeterminate: view.indeterminate,
        estimator: view.estimator ?? null,
      });
      if (["complete", "stopped", "failed", "paused"].includes(data.status)) {
        setRunningUI(false, data.status);
        await loadLibrary();
        if (data.status === "complete") {
          await openDetail(id, true);
          autoAlignDetailLyrics(id);
        }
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

export async function runStudioTask(endpoint, body, opts = {}) {
  const { fallbackLabel = "任务处理中...", onUpdate = null, onTaskId = null } = opts;
  const startedAt = Date.now();
  let stageTiming = { stage: null, stageStartedAt: null, stageStartCurrent: 0 };
  const pushProgress = (task) => {
    const label = task?.label || fallbackLabel;
    const stage = task?.stage || "task";
    const current = Number.isFinite(task?.current) ? task.current : null;
    const total = Number.isFinite(task?.total) && task.total > 0 ? task.total : null;
    const elapsedSec = Math.max(0, Math.floor((Date.now() - startedAt) / 1000));
    if (stageTiming.stage !== stage) {
      stageTiming = { stage, stageStartedAt: Date.now(), stageStartCurrent: current ?? 0 };
    }
    const saturated = total != null && current != null && current >= total;
    const etaText = total != null
      ? (saturated ? "阶段收尾中..." : formatStageEta(stage, stageTiming, current, total))
      : "";
    if (onUpdate) onUpdate({ ...task, label, stage, current, total, elapsedSec, etaText });
    if (!state.isRunning) {
      setProgress(label, saturated ? null : current, saturated ? null : total, null, {
        stage,
        elapsedSec,
        etaText,
        indeterminate: total == null || saturated,
      });
    }
  };

  pushProgress({ status: "running", stage: "init", label: fallbackLabel, current: null, total: null });
  try {
    const initial = await api(endpoint, { ...(body || {}), async: true });
    if (!initial?.task_id) return initial;
    onTaskId?.(initial.task_id);
    pushProgress(initial);
    const tid = initial.task_id;
    while (true) {
      await new Promise((r) => setTimeout(r, 450));
      const snap = await api(`/api/studio/tasks/${encodeURIComponent(tid)}`);
      if (snap.status === "done") return snap.result || {};
      if (snap.status === "error") throw new Error(snap.error || "任务执行失败");
      pushProgress(snap);
    }
  } finally {
    if (!state.isRunning) syncIdleProgress();
  }
}

// --- Batch Stepper, Plan Clear & Sampling Reset ---
$("batch-dec").onclick = () => { $("batch").value = String(Math.max(1, (Number($("batch").value) || 1) - 1)); };
$("batch-inc").onclick = () => { $("batch").value = String(Math.min(8, (Number($("batch").value) || 1) + 1)); };
$("btn-plan-clear").onclick = () => {
  $("plan_caption").value = "";
  $("plan_caption_prompt").checked = false;
  $("language").value = "";
  syncInspireLangUI();
  $("timesignature").value = "";
  $("duration").value = "";
  $("max_duration").value = "";
  setDurationMode("auto");
  $("bpm").value = "";
  $("keyscale").value = "";
};
const SEED_MODE_KEY = "acemusic_seed_mode";
const rollRandomSeed = () => Math.floor(Math.random() * 2147483647);

export function setSeedMode(mode, { preserveInput = false } = {}) {
  const next = mode === "fixed" || mode === "inc" ? mode : "random";
  state.seedMode = next;
  try { localStorage.setItem(SEED_MODE_KEY, next); } catch {}
  document.querySelectorAll("[data-seed-mode]").forEach((btn) => {
    const active = btn.dataset.seedMode === next;
    btn.classList.toggle("on", active);
    btn.setAttribute("aria-pressed", String(active));
  });
  const seedEl = $("seed");
  if (seedEl) {
    seedEl.placeholder = next === "random" ? t("comp.seedPlaceholderRandom") : "0";
    if (!preserveInput && (next === "fixed" || next === "inc")) {
      const raw = seedEl.value.trim();
      const num = Number(raw);
      if (raw === "" || !Number.isFinite(num) || num < 0) {
        seedEl.value = next === "fixed" ? String(rollRandomSeed()) : "0";
      }
    }
  }
}

document.querySelectorAll("[data-seed-mode]").forEach((btn) => {
  btn.addEventListener("click", () => setSeedMode(btn.dataset.seedMode));
});
if ($("btn-seed-roll")) {
  $("btn-seed-roll").addEventListener("click", () => {
    const seedEl = $("seed");
    if (!seedEl) return;
    seedEl.value = String(rollRandomSeed());
    if (state.seedMode === "random") setSeedMode("fixed", { preserveInput: true });
  });
}
if ($("seed")) {
  $("seed").addEventListener("input", () => {
    const raw = $("seed").value.trim();
    if (raw === "" || Number(raw) < 0) {
      setSeedMode("random", { preserveInput: true });
    } else if (Number.isFinite(Number(raw)) && state.seedMode === "random") {
      setSeedMode("fixed", { preserveInput: true });
    }
  });
}
try {
  const savedSeedMode = localStorage.getItem(SEED_MODE_KEY);
  setSeedMode(savedSeedMode, { preserveInput: savedSeedMode !== "fixed" && savedSeedMode !== "inc" });
} catch {
  setSeedMode("random", { preserveInput: true });
}

$("btn-sampling-reset").onclick = () => {
  $("seed").value = "";
  setSeedMode("random");
  $("concurrency").value = "1";
  $("sampler").value = "midpoint";
  $("steps").value = "16";
  $("cfg_scale").value = "1";
  $("redo").value = "16";
  $("score_batch").value = "4";
  if ($("hissyfilter")) {
    $("hissyfilter").value = "0";
    $("hissyfilter").dispatchEvent(new Event("input"));
  }
  document.querySelectorAll("[data-samp]").forEach((el) => { el.value = ""; });
  pendingPresetHissy = null;
  try { localStorage.removeItem(SAMPLING_PRESET_KEY); } catch {}
  syncSamplingPresetUI();
};

const SAMPLING_PRESET_KEY = "acemusic_sampling_preset";
const SAMPLING_PRESETS = {
  low_vram: { steps: 16, redo: 16, cfg_scale: 1, hissyfilter: 0 },
  high_quality: { steps: 28, redo: 32, cfg_scale: 1, hissyfilter: 0.3 },
};
let pendingPresetHissy = null;

function isHissyfilterAvailable(info = state.modelInfo) {
  return Boolean(info?.hissyfilter) || (info?.readiness === "cold" && state.audioEncoderInstalled === true);
}

function syncSamplingPresetUI() {
  const steps = Number($("steps")?.value);
  const redo = Number($("redo")?.value);
  const cfg = Number($("cfg_scale")?.value);
  const hissyAvail = isHissyfilterAvailable();
  const hissy = Number($("hissyfilter")?.value) || 0;
  let active = null;
  for (const [key, p] of Object.entries(SAMPLING_PRESETS)) {
    const hissyOk = !hissyAvail || Math.abs(hissy - p.hissyfilter) < 0.01;
    if (steps === p.steps && redo === p.redo && Math.abs(cfg - p.cfg_scale) < 0.01 && hissyOk) {
      active = key;
      break;
    }
  }
  document.querySelectorAll("[data-sampling-preset]").forEach((btn) => {
    const on = btn.dataset.samplingPreset === active;
    btn.classList.toggle("on", on);
    btn.setAttribute("aria-pressed", String(on));
  });
  const hint = $("sampling-preset-hint");
  if (!hint) return;
  const isWhole = Boolean(state.modelInfo?.model && state.modelInfo.model !== "flash");
  const needDisableHalf = state.launchDecoderHalf === true;
  const addonUnknownCold = state.modelInfo?.readiness === "cold" && state.audioEncoderInstalled === undefined;
  const needInstallAddon = !hissyAvail && state.audioEncoderInstalled !== true && !addonUnknownCold;
  if (!isWhole && active === "high_quality" && (needDisableHalf || needInstallAddon)) {
    const textKey = (needDisableHalf && needInstallAddon)
      ? "comp.presetHqBothHint"
      : (needDisableHalf ? "comp.presetDecoderHalfHint" : "comp.presetHissyUnavailable");
    const btnKey = (needDisableHalf && needInstallAddon)
      ? "comp.presetHqOptimizeBtn"
      : (needDisableHalf ? "comp.presetDisableDecoderHalf" : "comp.installAudioEncoderBtn");
    const fallbackText = t(textKey);
    hint.innerHTML =
      `<div class="preset-hint-row">` +
        `<span class="preset-hint-text"><span class="preset-hint-dot"></span><span id="preset-hq-status">${fallbackText}</span></span>` +
        `<button type="button" class="preset-action-btn" id="btn-preset-hq-optimize">${t(btnKey)}</button>` +
      `</div>`;
    hint.hidden = false;
    $("btn-preset-hq-optimize").onclick = () =>
      runHighQualityOptimize(
        $("btn-preset-hq-optimize"),
        $("preset-hq-status"),
        fallbackText,
        { disableDecoderHalf: needDisableHalf, installAudioEncoder: needInstallAddon }
      );
  } else {
    hint.hidden = true;
    hint.innerHTML = "";
  }
  return active;
}

async function runHighQualityOptimize(btn, statusEl, fallbackText, opts) {
  if (!btn || btn.disabled) return;
  const origLabel = btn.textContent;
  btn.disabled = true;
  btn.textContent = opts.installAudioEncoder ? t("comp.installAudioEncoderInstalling") : t("comp.presetHqOptimizing");
  const ok = await optimizeHighQualityAndRestart({
    ...opts,
    onStatus: (label) => {
      if (statusEl && label) statusEl.textContent = label;
    },
  });
  if (!ok) {
    btn.disabled = false;
    btn.textContent = origLabel;
    if (statusEl && fallbackText) statusEl.textContent = fallbackText;
  }
}

if ($("btn-hissy-install")) {
  $("btn-hissy-install").addEventListener("click", () => {
    const statusEl = $("hissyfilter-hint")?.querySelector("span") || null;
    runHighQualityOptimize($("btn-hissy-install"), statusEl, t("comp.hissyHint"), {
      disableDecoderHalf: false,
      installAudioEncoder: true,
    });
  });
}

function applySamplingPreset(key) {
  const p = SAMPLING_PRESETS[key];
  if (!p) return;
  if ($("steps")) $("steps").value = String(p.steps);
  if ($("redo")) $("redo").value = String(p.redo);
  if ($("cfg_scale")) $("cfg_scale").value = String(p.cfg_scale);
  if ($("hissyfilter")) {
    const avail = isHissyfilterAvailable();
    $("hissyfilter").value = avail ? String(p.hissyfilter) : "0";
    pendingPresetHissy = !avail && p.hissyfilter > 0 ? key : null;
    $("hissyfilter").dispatchEvent(new Event("input"));
  }
  try { localStorage.setItem(SAMPLING_PRESET_KEY, key); } catch {}
  syncSamplingPresetUI();
}

document.querySelectorAll("[data-sampling-preset]").forEach((btn) => {
  btn.addEventListener("click", () => applySamplingPreset(btn.dataset.samplingPreset));
});
const onSamplingInput = (e) => {
  const active = syncSamplingPresetUI();
  if (e.isTrusted) {
    pendingPresetHissy = null;
    try {
      if (active) localStorage.setItem(SAMPLING_PRESET_KEY, active);
      else localStorage.removeItem(SAMPLING_PRESET_KEY);
    } catch {}
  }
};
for (const id of ["steps", "redo", "cfg_scale", "hissyfilter"]) {
  if ($(id)) {
    $(id).addEventListener("input", onSamplingInput);
    $(id).addEventListener("change", onSamplingInput);
  }
}
window.addEventListener("studio-launch-updated", () => {
  if (pendingPresetHissy && isHissyfilterAvailable()) {
    const p = SAMPLING_PRESETS[pendingPresetHissy];
    const steps = Number($("steps")?.value);
    const redo = Number($("redo")?.value);
    const cfg = Number($("cfg_scale")?.value);
    const hissy = Number($("hissyfilter")?.value) || 0;
    if (p && steps === p.steps && redo === p.redo && Math.abs(cfg - p.cfg_scale) < 0.01 && hissy === 0 && $("hissyfilter")) {
      $("hissyfilter").value = String(p.hissyfilter);
      $("hissyfilter").dispatchEvent(new Event("input"));
    }
    pendingPresetHissy = null;
  }
  syncSamplingPresetUI();
});

if ($("hissyfilter")) {
  const syncHissyfilterVal = () => {
    const v = Number($("hissyfilter").value);
    if ($("hissyfilter-val")) {
      $("hissyfilter-val").textContent = Number.isFinite(v) && v > 0 ? v.toFixed(2) : t("comp.hissyOff");
    }
  };
  $("hissyfilter").addEventListener("input", syncHissyfilterVal);
  syncHissyfilterVal();
}
try {
  const savedPreset = localStorage.getItem(SAMPLING_PRESET_KEY);
  if (savedPreset && SAMPLING_PRESETS[savedPreset]) {
    applySamplingPreset(savedPreset);
  } else {
    syncSamplingPresetUI();
  }
} catch {
  syncSamplingPresetUI();
}

function syncYue2PronSubtitle() {
  const sub = $("yue2-pron-subtitle");
  if (!sub) return;
  const enabled = $("yue2-pron-enabled")?.checked ?? true;
  if (!enabled) {
    sub.textContent = t("yue2Pron.stateOff");
    return;
  }
  const customCount = Object.keys(parseYue2PronRules($("yue2-pron-custom")?.value || "")).length;
  sub.textContent = customCount > 0 ? `${t("yue2Pron.stateOn")} · +${customCount}` : t("yue2Pron.stateOn");
}

function saveYue2PronState() {
  try {
    localStorage.setItem(YUE2_PRON_STORAGE_KEY, JSON.stringify({
      enabled: $("yue2-pron-enabled")?.checked ?? true,
      custom: $("yue2-pron-custom")?.value || "",
    }));
  } catch { /* ignore storage quota errors */ }
  syncYue2PronSubtitle();
}

try {
  const saved = JSON.parse(localStorage.getItem(YUE2_PRON_STORAGE_KEY) || "null");
  if (saved && typeof saved === "object") {
    if ($("yue2-pron-enabled") && typeof saved.enabled === "boolean") $("yue2-pron-enabled").checked = saved.enabled;
    if ($("yue2-pron-custom") && typeof saved.custom === "string") $("yue2-pron-custom").value = saved.custom;
  }
} catch { /* ignore corrupt storage */ }
$("yue2-pron-enabled")?.addEventListener("change", saveYue2PronState);
$("yue2-pron-custom")?.addEventListener("input", saveYue2PronState);
window.addEventListener("acemusic:locale-changed", syncYue2PronSubtitle);
syncYue2PronSubtitle();

function renderYue2PronScanResults(showEmptyNotice = false) {
  const box = $("yue2-pron-scan-results");
  if (!box) return;
  const lyrics = $("lyrics")?.value || "";
  const customEl = $("yue2-pron-custom");
  const items = scanPolyphoneContexts(lyrics, customEl?.value || "");
  box.textContent = "";
  if (!items.length) {
    box.hidden = true;
    if (showEmptyNotice) toast(t("yue2Pron.scanEmpty"), "ok");
    return;
  }
  const frag = document.createDocumentFragment();
  for (const item of items) {
    const row = document.createElement("div");
    row.className = "pron-scan-item";
    const wordEl = document.createElement("span");
    wordEl.className = "pron-scan-word";
    wordEl.textContent = item.word;
    const chips = document.createElement("span");
    chips.className = "pron-scan-chips";
    for (const cand of item.candidates) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "pron-chip";
      btn.textContent = `${cand.replacement} (${cand.py})`;
      btn.addEventListener("click", () => {
        if (!customEl) return;
        customEl.value = appendYue2PronRules(customEl.value, [{ from: item.word, to: cand.replacement }]).text;
        saveYue2PronState();
        renderYue2PronScanResults(false);
      });
      chips.appendChild(btn);
    }
    row.append(wordEl, chips);
    frag.appendChild(row);
  }
  box.appendChild(frag);
  box.hidden = false;
}

$("btn-yue2-pron-scan")?.addEventListener("click", () => {
  if (!($("lyrics")?.value || "").trim()) {
    toast(t("yue2Pron.needLyrics"), "warn");
    return;
  }
  renderYue2PronScanResults(true);
});

$("btn-yue2-pron-ai")?.addEventListener("click", async () => {
  const btn = $("btn-yue2-pron-ai");
  const lyrics = ($("lyrics")?.value || "").trim();
  if (!lyrics) {
    toast(t("yue2Pron.needLyrics"), "warn");
    return;
  }
  if (!state.llmConfig?.activeProfileId) {
    toast(t("yue2Pron.needLlm"), "warn");
    return;
  }
  const customEl = $("yue2-pron-custom");
  const existingKeys = Object.keys({ ...YUE2_BUILTIN_PRON_MAP, ...parseYue2PronRules(customEl?.value || "") });
  if (btn) {
    btn.disabled = true;
    btn.textContent = t("yue2Pron.aiRunning");
  }
  try {
    const res = await api("/api/studio/llm/pronunciation-rules", { lyrics, existingKeys });
    const rules = Array.isArray(res?.rules) ? res.rules : [];
    if (!rules.length) {
      toast(t("yue2Pron.aiEmpty"), "ok");
      return;
    }
    if (customEl) {
      customEl.value = appendYue2PronRules(customEl.value, rules).text;
      saveYue2PronState();
      if ($("yue2-pron-scan-results") && !$("yue2-pron-scan-results").hidden) {
        renderYue2PronScanResults(false);
      }
    }
    toast(t("yue2Pron.aiAdded", { count: rules.length }), "ok");
  } catch (err) {
    toast(err.message || t("yue2Pron.aiFailed"), "err");
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = t("yue2Pron.aiBtn");
    }
  }
});

function parseAbcMeterQuarters(raw) {
  const s = String(raw || "").trim();
  if (!s) return null;
  if (s === "C") return 4;
  if (s === "C|") return 2;
  const m = s.match(/^(\d+)\s*\/\s*(\d+)$/);
  if (!m) return null;
  const num = Number(m[1]);
  const den = Number(m[2]);
  return num > 0 && den > 0 ? (num * 4) / den : null;
}

function estimateAbcDurationSeconds(abc) {
  if (!abc || typeof abc !== "string") return 0;
  let bpm = 120;
  let meterQ = 4;
  let inBody = false;
  let primaryVoice = null;
  let curVoice = null;
  let totalQuarters = 0;

  for (const rawLine of abc.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("%")) continue;
    if (!inBody) {
      if (/^Q:/i.test(line)) {
        const q = line.slice(2).trim();
        const mFrac = q.match(/(\d+)\s*\/\s*(\d+)\s*=\s*(\d+(?:\.\d+)?)/);
        const mNum = !mFrac ? q.match(/^(\d+(?:\.\d+)?)/) : null;
        if (mFrac) {
          const unit = Number(mFrac[1]) / Number(mFrac[2]);
          const val = Number(mFrac[3]);
          if (unit > 0 && val > 0) bpm = val * (unit / 0.25);
        } else if (mNum) {
          const val = Number(mNum[1]);
          if (val > 0) bpm = val;
        }
      } else if (/^M:/i.test(line)) {
        const parsed = parseAbcMeterQuarters(line.slice(2));
        if (parsed) meterQ = parsed;
      } else if (/^K:/i.test(line)) {
        inBody = true;
      }
      continue;
    }
    if (/^M:/i.test(line)) {
      const parsed = parseAbcMeterQuarters(line.slice(2));
      if (parsed) meterQ = parsed;
      continue;
    }
    if (/^V:/i.test(line)) {
      const id = line.slice(2).trim().split(/\s+/)[0] || "";
      if (primaryVoice === null) primaryVoice = id;
      curVoice = id;
      continue;
    }
    if (/^[A-Za-z]:/.test(line)) continue;
    if (primaryVoice !== null && curVoice !== primaryVoice) continue;

    const clean = line.replace(/"[^"]*"/g, "");
    for (const part of clean.split(/(\[M:[^\]]+\])/i)) {
      if (!part) continue;
      const im = part.match(/^\[M:([^\]]+)\]$/i);
      if (im) {
        const parsed = parseAbcMeterQuarters(im[1]);
        if (parsed) meterQ = parsed;
        continue;
      }
      const normalized = part.replace(/\|\]|\|\||:\||\|:/g, "|");
      for (const seg of normalized.split("|")) {
        const s = seg.trim();
        if (!s) continue;
        const zm = s.match(/^Z(\d*)$/);
        if (zm) totalQuarters += Number(zm[1] || 1) * meterQ;
        else if (/[A-Ga-gzZx]/.test(s)) totalQuarters += meterQ;
      }
    }
  }
  return totalQuarters > 0 && bpm > 0 ? (totalQuarters * 60) / bpm : 0;
}

function buildGeneratePayload(info, mode, ref, override = null) {
  const caps = getModelCapabilities(info);
  const model = activeModel(info);
  const whole = !caps.planFields;
  const hideTheory = !caps.theoryFields;
  const outMode = document.querySelector('input[name="output_mode"]:checked')?.value || "both";
  const useRef = mode !== "inspire" && Boolean(ref);

  let captionVal = override?.caption ?? $("caption").value;
  if (useRef && !captionVal.trim()) {
    if (ref.origCaption) captionVal = ref.origCaption;
    else if (ref.direct || model === "ace-step-1.5") {
      captionVal = "Preserve the original arrangement, instrumentation, mood, and vocal style of the reference song.";
    }
  }
  const rawLyricsVal = override?.lyrics ?? $("lyrics").value;
  const lyricsVal = applyYue2PronunciationMap(rawLyricsVal, {
    enabled: $("yue2-pron-enabled")?.checked ?? true,
    customText: $("yue2-pron-custom")?.value || "",
  });

  const payload = {
    caption: captionVal,
    lyrics: lyricsVal,
    streaming: caps.streaming && $("streaming").checked,
    abc: !caps.scoreOutput ? false : outMode !== "audio",
    music: !caps.scoreOutput ? true : outMode !== "score",
    workspace: state.workspace || "default",
    batch: Math.max(1, Math.min(8, Number($("batch").value) || 1)),
  };

  const isInspireInst = mode === "inspire" && Boolean(state.inspireInst);
  const langVal = isInspireInst ? "" : ($("language").value || override?.language || "");
  if (langVal) payload.language = langVal;
  // Delegate per-track random seeding to the engine when batch > 1 in random mode to avoid duplicate tracks.
  if (!(state.seedMode === "random" && payload.batch > 1)) {
    const rawSeed = $("seed").value.trim();
    const seedVal = Math.trunc(Number(rawSeed));
    if (rawSeed !== "" && Number.isFinite(seedVal) && seedVal >= 0) payload.seed = seedVal;
  }

  const bpmVal = override?.bpm ?? ($("bpm").value ? Number($("bpm").value) : null);
  const keyVal = override?.keyscale ?? $("keyscale").value.trim();
  const tsVal = $("timesignature").value.trim();
  if (!hideTheory) {
    if (bpmVal) payload.bpm = bpmVal;
    if (keyVal) payload.keyscale = keyVal;
    if (tsVal) payload.timesignature = tsVal;
  }
  applyDurationModeToPayload(payload, {
    lyrics: rawLyricsVal,
    caption: captionVal,
    bpm: hideTheory ? null : bpmVal,
    timesignature: tsVal,
    useRef,
    maxCap: caps.durationMax,
  });

  if (caps.yue2Cot) {
    let cot = document.querySelector('input[name="yue2_cot"]:checked')?.value || "flash_lm";
    if (useRef && (cot === "off" || cot === "flash_lm")) cot = "full";
    payload.yue2_cot = cot;
  }

  if (!whole) {
    payload.concurrency = Math.max(1, Math.min(4, Number($("concurrency").value) || 1));
    payload.sampler = $("sampler").value || "midpoint";
    payload.steps = Number($("steps").value) || 16;
    payload.cfg_scale = model === "flash" ? 1 : (Number($("cfg_scale").value) || 1);
    payload.redo = Number($("redo").value) || 16;
    payload.score_batch = Number($("score_batch").value) || 4;
    const planCap = $("plan_caption").value.trim();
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
    if (caps.hissyfilter && isHissyfilterAvailable(info)) {
      const hfVal = Number($("hissyfilter")?.value);
      if (Number.isFinite(hfVal) && hfVal > 0) payload.hissyfilter = hfVal;
    }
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
      const cap = caps.durationMax;
      if (payload.duration) {
        // Keep manual duration as integer seconds so Flash <think> stays in-distribution and YuE2 accepts it.
        payload.duration = Math.min(cap, Math.max(1, Math.round(payload.duration)));
      } else if (!payload.max_duration) {
        // Let Flash/YuE2 end naturally from the ABC score; only pass a buffered max_duration ceiling.
        const baseSec = Math.max(Number(ref.seconds) || 0, estimateAbcDurationSeconds(ref.abc));
        if (baseSec > 0) {
          payload.max_duration = Math.min(cap, Math.max(1, Math.ceil(baseSec + 20)));
        }
      }
    }
  }
  Object.assign(
    payload,
    buildReferencePayload({
      info,
      useRef,
      ref,
      singerRef: state.singerRef,
      styleRef: state.styleRef,
      coverOpts: {
        speedPct: Number($("ref-score-speed")?.value ?? 100),
        keepChords: $("ref-score-chords") ? $("ref-score-chords").checked : true,
        instrumental: Boolean($("ref-score-instrumental")?.checked),
      },
    }),
  );
  if (payload.voice) {
    payload.abc = true;
    payload.music = true;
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
      showError("未配置 AI 写词模型：请点输入框右下角「未配置 AI 写词」添加本地 Ollama / API，或在左下角下拉选择「纯音乐」直接生成伴奏");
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
            ...buildInspireContext(),
          });
        }
        if (genToken !== state.pendingGenToken || !state.isRunning) return;
        inspireOverride = expanded;
        applyLlmExpansion(expanded, { overwriteCaption: true, fallbackCaption: idea });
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
      showError(t("comp.coverUnsupported", { model: MODEL_LABELS[model] || model }));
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
    if (!direct && ref.abc) {
      const problem = await checkAbcScore(ref.abc);
      if (genToken !== state.pendingGenToken || !state.isRunning || state.reference !== ref) return;
      if (problem) {
        setRunningUI(false);
        ref._scoreProblem = problem;
        renderRefCardVisuals(ref);
        showError(t("score.preflightBlocked", { detail: formatScoreProblemText(problem) }));
        return;
      }
    }
  }

  const batchCount = Math.max(1, Math.min(8, Number($("batch").value) || 1));
  if (state.seedMode === "random" && batchCount === 1) {
    $("seed").value = String(rollRandomSeed());
  } else if (state.seedMode === "inc") {
    const rawSeed = $("seed").value.trim();
    if (rawSeed === "" || !Number.isFinite(Number(rawSeed)) || Number(rawSeed) < 0) {
      $("seed").value = "0";
    }
  }
  const payload = buildGeneratePayload(state.modelInfo, state.mode, needsRef ? state.reference : null, inspireOverride);
  if (payload.voice && !String(payload.lyrics || "").trim()) {
    setRunningUI(false);
    showError(t("ref.singerNeedLyrics"));
    return;
  }
  const okDuration = await confirmDurationBeforeGenerate(payload, {
    lyrics: payload.lyrics || "",
    caption: payload.caption || "",
    bpm: payload.bpm ?? null,
    timesignature: payload.timesignature ?? "",
    useRef: needsRef,
    maxCap: state.modelInfo?.capabilities?.durationMax,
  });
  if (!okDuration || genToken !== state.pendingGenToken) {
    if (genToken === state.pendingGenToken) setRunningUI(false);
    return;
  }
  const unloadLocalOllamaIfNeeded = async () => {
    if (!state.usedLocalOllama) return;
    setProgress(t("llm.unloadingVram"), null, null, "");
    await api("/api/studio/llm/unload", {}).catch(() => null);
  };
  const isYue2AutoFlash = model === "yue2" && !needsRef && payload.yue2_cot === "flash_lm";
  if (isYue2AutoFlash) {
    try {
      await unloadLocalOllamaIfNeeded();
      const res = await runStudioTask("/api/studio/yue2/auto-compose", payload, {
        fallbackLabel: "第 1/2 步：正在切换到 Flash LM...",
        onTaskId: (tid) => { state.activeStudioTaskId = tid; },
        onUpdate: (snap) => {
          if (genToken === state.pendingGenToken) {
            setProgress(snap.label, snap.current, snap.total, null, {
              stage: snap.stage,
              elapsedSec: snap.elapsedSec,
              etaText: snap.etaText,
              indeterminate: snap.total == null,
            });
          }
        },
      });
      const version = res?.session;
      if (!version?.id) throw new Error("YuE2 渲染任务提交失败");
      if (state.seedMode === "inc" && payload.seed != null) {
        $("seed").value = String(payload.seed + 1);
      }
      refreshStatus();
      if (genToken !== state.pendingGenToken) {
        setRunningUI(false);
        return;
      }
      state.runningId = version.id;
      state.pollToken++;
      loadLibrary();
      pollEvents(version.id, state.pollToken);
    } catch (err) {
      setRunningUI(false);
      showError(err.message);
    } finally {
      state.activeStudioTaskId = null;
    }
    return;
  }
  const wasSleeping = isEngineSleeping();
  if (wasSleeping) startEngineBootPoll();
  try {
    if (payload.voice && state.singerRef) await ensureExtraClipPrepared("voice", state.singerRef);
    if (payload.style && state.styleRef) await ensureExtraClipPrepared("style", state.styleRef);
    if (genToken !== state.pendingGenToken || !state.isRunning) return;
    await unloadLocalOllamaIfNeeded();
    if (genToken !== state.pendingGenToken || !state.isRunning) return;
    setProgress(wasSleeping ? t("boot.loading") : "正在提交任务...", null, null, "");
    const scoreRef = (needsRef && state.reference?.id && !payload.reference_id)
      ? { id: state.reference.id, title: state.reference.title || "" }
      : null;
    const version = await api("/api/sessions", payload);
    if (scoreRef && version?.id) {
      api(`/api/studio/sessions/${version.id}/reference`, {
        reference_id: scoreRef.id,
        reference_title: scoreRef.title,
      }).catch(() => {});
    }
    if (state.seedMode === "inc" && payload.seed != null) {
      $("seed").value = String(payload.seed + 1);
    }
    if (wasSleeping) refreshStatus();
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
        if (state.activeStudioTaskId) {
          api(`/api/studio/tasks/${encodeURIComponent(state.activeStudioTaskId)}/cancel`, {}).catch(() => {});
          setProgress("正在停止并恢复 YuE2...", null, null, "");
          state.pendingGenToken++;
          return;
        }
        state.pendingGenToken++;
        setRunningUI(false);
      } else if (action === "pause" && state.isRunning) {
        setProgress("准备阶段暂不支持暂停，可点击停止", null, null, "");
      }
      return;
    }
    state.pendingAction = action;
    if (action === "pause" || action === "stop") {
      $("btn-pause").disabled = true;
      $("btn-stop").disabled = true;
      $(btnId).classList.add("is-pending");
      $(btnId).textContent = action === "pause" ? "暂停中..." : "停止中...";
      setProgress(action === "pause" ? "正在暂停..." : "正在停止...", _lastProgressState.current, _lastProgressState.total);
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
        const ok = await showDialog({ title: t("comp.delPromptTitle"), message: t("comp.delPromptConfirm", { name: r.name || t("comp.thisPrompt") }) });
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

$("btn-plan-preview").onclick = async () => {
  if (isWholeSongModel() || (state.mode === "cover" && state.reference)) return;
  showError("");
  try {
    setRunningUI(true);
    setProgress("正在生成结构规划预览...", null, null, "");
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

export function syncInspireHint() {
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

export function syncInspireLangUI() {
  const src = $("language");
  const dst = $("inspire-language");
  if (!dst) return;
  const val = state.inspireInst ? "instrumental" : (src?.value || "");
  if (dst.value !== val) dst.value = val;
  dst.classList.toggle("active", Boolean(val));
}
export function syncInspireInstUI() {
  syncInspireLangUI();
}
if ($("inspire-language")) {
  $("inspire-language").onchange = (e) => {
    const val = e.target.value;
    if (val === "instrumental") {
      state.inspireInst = true;
    } else {
      state.inspireInst = false;
      if ($("language")) $("language").value = val;
    }
    state.inspireExpanded = null;
    syncInspireLangUI();
  };
}
if ($("language")) {
  $("language").addEventListener("change", () => {
    if ($("language").value) state.inspireInst = false;
    state.inspireExpanded = null;
    syncInspireLangUI();
  });
}
syncInspireLangUI();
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

// --- v0.4.4 Fine Reference Controls (20s clip, Singer/Style, Remix, Instrumental/Speed) ---
const _refPreview = { audio: new Audio(), key: "", endSec: 0 };

function stopRefClipPreview() {
  _refPreview.audio.pause();
  _refPreview.audio.removeAttribute("src");
  _refPreview.key = "";
  _refPreview.endSec = 0;
  for (const id of ["btn-ref-clip-preview", "btn-singer-clip-preview", "btn-style-clip-preview"]) {
    if ($(id)) $(id).textContent = t("ref.clipPreview");
  }
}

_refPreview.audio.addEventListener("timeupdate", () => {
  if (_refPreview.endSec > 0 && _refPreview.audio.currentTime >= _refPreview.endSec) {
    stopRefClipPreview();
  }
});
_refPreview.audio.addEventListener("ended", stopRefClipPreview);

function toggleRefClipPreview(key, songId, startSec, totalSec, btnEl) {
  if (!songId) return;
  if (_refPreview.key === key) {
    stopRefClipPreview();
    return;
  }
  stopRefClipPreview();
  const bounds = getClipBounds(startSec, totalSec, CLIP_DURATION_SEC);
  _refPreview.key = key;
  _refPreview.endSec = bounds.end;
  _refPreview.audio.src = `/api/sessions/${encodeURIComponent(songId)}/mp3`;
  const seekAndPlay = () => {
    if (_refPreview.key !== key) return;
    if (bounds.start > 0) _refPreview.audio.currentTime = bounds.start;
    _refPreview.audio.play().catch(() => stopRefClipPreview());
  };
  if (_refPreview.audio.readyState >= 1) seekAndPlay();
  else _refPreview.audio.addEventListener("loadedmetadata", seekAndPlay, { once: true });
  if (btnEl) btnEl.textContent = t("ref.clipStop");
}

function syncClipRowUI({ refObj, rowEl, sliderEl, labelEl, autoBtn, previewBtn, winEl, previewKey }) {
  if (!rowEl) return;
  const total = Number(refObj?.seconds) || 0;
  const bounds = getClipBounds(refObj?.clipStart, total, CLIP_DURATION_SEC);
  if (sliderEl) {
    sliderEl.max = String(bounds.maxStart);
    sliderEl.value = String(bounds.start);
    sliderEl.disabled = bounds.maxStart <= 0;
  }
  if (labelEl) {
    labelEl.textContent = bounds.auto
      ? t("ref.clipAuto")
      : `${fmtTime(bounds.start)} – ${fmtTime(bounds.end)}`;
  }
  if (autoBtn) autoBtn.hidden = bounds.auto;
  if (previewBtn) {
    previewBtn.disabled = !refObj?.id;
    previewBtn.textContent = _refPreview.key === previewKey ? t("ref.clipStop") : t("ref.clipPreview");
  }
  if (winEl) {
    if (total > 0 && !bounds.auto) {
      winEl.hidden = false;
      winEl.style.left = `${(bounds.start / total) * 100}%`;
      winEl.style.width = `${Math.min(100, ((bounds.end - bounds.start) / total) * 100)}%`;
    } else {
      winEl.hidden = true;
    }
  }
}

export function syncRefControlsUI() {
  const caps = getReferenceCapabilities(state.modelInfo);
  const ref = state.reference;
  const useRef = state.mode !== "inspire" && Boolean(ref);
  const showCoverOpts = Boolean(useRef && ref && !ref.direct && (caps.coverSpeed || caps.scoreInstrumental));
  if ($("ref-cover-opts")) $("ref-cover-opts").hidden = !showCoverOpts;
  if ($("ref-score-inst-wrap")) $("ref-score-inst-wrap").hidden = !caps.scoreInstrumental;
  if ($("ref-score-chords-wrap")) $("ref-score-chords-wrap").hidden = !caps.coverSpeed;
  if ($("ref-score-speed-wrap")) $("ref-score-speed-wrap").hidden = !caps.coverSpeed;
  const speedPct = Number($("ref-score-speed")?.value ?? 100);
  const effBpm = computeEffectiveCoverBpm(ref?.origBpm, speedPct);
  if ($("ref-score-speed-val")) {
    $("ref-score-speed-val").textContent = effBpm ? `${speedPct}% (${effBpm} BPM)` : `${speedPct}%`;
  }
  if ($("ref-bpm-link-hint")) {
    $("ref-bpm-link-hint").hidden = !caps.coverSpeed || speedPct !== 100;
  }

  if ($("ref-clip-row")) {
    $("ref-clip-row").hidden = !(caps.voiceStyleRefs && useRef && ref?.id && !ref.direct);
    if (!$("ref-clip-row").hidden) {
      syncClipRowUI({
        refObj: ref,
        rowEl: $("ref-clip-row"),
        sliderEl: $("ref-clip-start"),
        labelEl: $("ref-clip-range-label"),
        autoBtn: $("btn-ref-clip-auto"),
        previewBtn: $("btn-ref-clip-preview"),
        winEl: $("ref-wave-window"),
        previewKey: "cover",
      });
    }
  }

  const showDock = caps.voiceStyleRefs && (state.mode === "create" || state.mode === "cover");
  document.body.dataset.voiceStyleRefs = caps.voiceStyleRefs ? "1" : "0";
  if ($("ref-dock")) $("ref-dock").hidden = !showDock;
  if ($("cover-dropzone")) {
    $("cover-dropzone").hidden = showDock || Boolean(state.reference);
  }

  const singerBlocked = isSingerBlockedByCover(ref, useRef);
  const hasVoice = Boolean(state.singerRef && !singerBlocked);
  const hasStyle = Boolean(state.styleRef);

  const dockCover = $("btn-dock-cover");
  if (dockCover) {
    dockCover.textContent = useRef ? t("ref.dockCoverDone") : t("ref.dockCoverAdd");
    dockCover.disabled = hasVoice;
    dockCover.classList.toggle("is-blocked", hasVoice);
    dockCover.classList.toggle("is-selected", useRef);
    dockCover.title = hasVoice ? t("ref.coverBlockedByVoice") : "";
  }
  const dockVoice = $("btn-dock-voice");
  if (dockVoice) {
    dockVoice.textContent = hasVoice ? t("ref.dockVoiceDone") : t("ref.dockVoiceAdd");
    dockVoice.disabled = singerBlocked;
    dockVoice.classList.toggle("is-blocked", singerBlocked);
    dockVoice.classList.toggle("is-selected", hasVoice);
    dockVoice.title = singerBlocked ? t("ref.singerBlockedByCover") : "";
  }
  const dockStyle = $("btn-dock-style");
  if (dockStyle) {
    dockStyle.textContent = hasStyle ? t("ref.dockStyleDone") : t("ref.dockStyleAdd");
    dockStyle.classList.toggle("is-selected", hasStyle);
  }

  if ($("ref-extra-section")) $("ref-extra-section").hidden = !(showDock && (hasVoice || hasStyle));
  if (!showDock) return;

  if ($("singer-ref-card")) $("singer-ref-card").hidden = !hasVoice;
  if ($("btn-singer-clear")) $("btn-singer-clear").hidden = !hasVoice;
  if (hasVoice) {
    if ($("singer-ref-title")) $("singer-ref-title").textContent = state.singerRef.title || "—";
    if ($("singer-clip-lyrics") && $("singer-clip-lyrics").value !== (state.singerRef.lyrics || "")) {
      $("singer-clip-lyrics").value = state.singerRef.lyrics || "";
    }
    syncClipRowUI({
      refObj: state.singerRef,
      rowEl: $("singer-clip-row"),
      sliderEl: $("singer-clip-start"),
      labelEl: $("singer-clip-label"),
      autoBtn: $("btn-singer-clip-auto"),
      previewBtn: $("btn-singer-clip-preview"),
      winEl: null,
      previewKey: "singer",
    });
  }

  if ($("style-ref-card")) $("style-ref-card").hidden = !hasStyle;
  if ($("btn-style-clear")) $("btn-style-clear").hidden = !hasStyle;
  if (hasStyle) {
    if ($("style-ref-title")) $("style-ref-title").textContent = state.styleRef.title || "—";
    if ($("style-slot-check")) $("style-slot-check").checked = state.styleRef.styleSlot !== false;
    if ($("style-turn-check")) $("style-turn-check").checked = Boolean(state.styleRef.styleTurn);
    syncClipRowUI({
      refObj: state.styleRef,
      rowEl: $("style-clip-row"),
      sliderEl: $("style-clip-start"),
      labelEl: $("style-clip-label"),
      autoBtn: $("btn-style-clip-auto"),
      previewBtn: $("btn-style-clip-preview"),
      winEl: null,
      previewKey: "style",
    });
  }
}

async function ensureExtraClipPrepared(kind, refObj) {
  if (!refObj?.id) return;
  const start = clampClipStart(refObj.clipStart, refObj.seconds, CLIP_DURATION_SEC);
  const key = `${kind}:${refObj.id}:${start ?? "auto"}:${kind === "voice" ? (refObj.lyrics || "").trim() : ""}`;
  if (refObj.preparedKey === key) return;
  const body = { kind };
  if (start !== null) body.start = start;
  if (kind === "voice" && (refObj.lyrics || "").trim()) body.lyrics = refObj.lyrics.trim();
  setProgress(t("ref.preparingClip", { kind: kind === "voice" ? t("ref.singerLabel") : t("ref.styleLabel") }), null, null, "");
  const res = await api(`/api/sessions/${encodeURIComponent(refObj.id)}/reference`, body);
  refObj.preparedKey = key;
  if (res && Number.isFinite(Number(res.end))) refObj.clipEnd = Number(res.end);
}

export function setSingerRef(song) {
  if (!getReferenceCapabilities(state.modelInfo).voiceStyleRefs) {
    showError(t("ref.featureUnsupported"));
    return;
  }
  const clipStart = state.reference?.id === song?.id ? state.reference.clipStart ?? null : null;
  if (song?.id && isSingerBlockedByCover(state.reference, state.mode !== "inspire" && Boolean(state.reference))) {
    clearReference();
    toast(t("ref.switchedToVoice"));
  }
  state.singerRef = song?.id ? {
    id: song.id,
    title: song.title || "未命名音频",
    seconds: Number(song.seconds) || 0,
    clipStart,
    lyrics: "",
    preparedKey: "",
  } : null;
  if (state.mode === "inspire" || state.mode === "retake" || state.mode === "cover") setMode("create");
  syncRefControlsUI();
}

export function setStyleRef(song) {
  if (!getReferenceCapabilities(state.modelInfo).voiceStyleRefs) {
    showError(t("ref.featureUnsupported"));
    return;
  }
  const clipStart = state.reference?.id === song?.id ? state.reference.clipStart ?? null : null;
  state.styleRef = song?.id ? {
    id: song.id,
    title: song.title || "未命名音频",
    seconds: Number(song.seconds) || 0,
    clipStart,
    styleSlot: true,
    styleTurn: false,
    preparedKey: "",
  } : null;
  if (state.mode === "inspire" || state.mode === "retake") setMode("create");
  syncRefControlsUI();
}

export async function startRemixReference(song) {
  await setReference({ id: song.id, title: song.title, seconds: song.seconds }, "cover");
  if ($("ref-score-chords")) $("ref-score-chords").checked = true;
  if ($("ref-score-speed")) $("ref-score-speed").value = "100";
  if ($("ref-score-instrumental")) $("ref-score-instrumental").checked = false;
  syncRefControlsUI();
  $("caption")?.focus();
}

async function uploadExtraRefFile(kind, file) {
  if (!file) return;
  showError("");
  try {
    setProgress("正在上传参考音频...", null, null, "");
    const data = await uploadWithProgress(file, () => {});
    if (!data?.id) throw new Error("上传失败");
    const song = { id: data.id, title: data.song?.title || file.name, seconds: data.song?.seconds || 0 };
    if (kind === "singer") setSingerRef(song);
    else setStyleRef(song);
    loadLibrary();
  } catch (err) {
    showError(err.message);
  } finally {
    syncIdleProgress();
  }
}

$("ref-score-speed")?.addEventListener("input", syncRefControlsUI);
$("ref-score-chords")?.addEventListener("change", syncRefControlsUI);
$("ref-score-instrumental")?.addEventListener("change", syncRefControlsUI);
$("ref-clip-start")?.addEventListener("input", (e) => {
  if (!state.reference) return;
  state.reference.clipStart = clampClipStart(e.target.value, state.reference.seconds, CLIP_DURATION_SEC);
  syncRefControlsUI();
});
$("btn-ref-clip-auto")?.addEventListener("click", () => {
  if (!state.reference) return;
  state.reference.clipStart = null;
  stopRefClipPreview();
  syncRefControlsUI();
});
$("btn-ref-clip-preview")?.addEventListener("click", (e) => {
  if (!state.reference?.id) return;
  toggleRefClipPreview("cover", state.reference.id, state.reference.clipStart, state.reference.seconds, e.currentTarget);
});

$("btn-dock-cover")?.addEventListener("click", () => openPickSongModal("cover", [], (song) => setReference(song, "cover"), () => $("cover-file-input")?.click()));
$("btn-dock-voice")?.addEventListener("click", () => openPickSongModal("singer", [], setSingerRef, () => $("singer-file-input")?.click()));
$("btn-dock-style")?.addEventListener("click", () => openPickSongModal("style", [], setStyleRef, () => $("style-file-input")?.click()));

$("btn-singer-pick")?.addEventListener("click", () => openPickSongModal("singer", [], setSingerRef, () => $("singer-file-input")?.click()));
$("btn-singer-upload")?.addEventListener("click", () => $("singer-file-input")?.click());
$("singer-file-input")?.addEventListener("change", (e) => {
  const f = e.target.files?.[0];
  e.target.value = "";
  if (f) uploadExtraRefFile("singer", f);
});
$("btn-singer-clear")?.addEventListener("click", () => {
  if (_refPreview.key === "singer") stopRefClipPreview();
  state.singerRef = null;
  syncRefControlsUI();
});
$("singer-clip-start")?.addEventListener("input", (e) => {
  if (!state.singerRef) return;
  state.singerRef.clipStart = clampClipStart(e.target.value, state.singerRef.seconds, CLIP_DURATION_SEC);
  state.singerRef.preparedKey = "";
  syncRefControlsUI();
});
$("btn-singer-clip-auto")?.addEventListener("click", () => {
  if (!state.singerRef) return;
  state.singerRef.clipStart = null;
  state.singerRef.preparedKey = "";
  if (_refPreview.key === "singer") stopRefClipPreview();
  syncRefControlsUI();
});
$("btn-singer-clip-preview")?.addEventListener("click", (e) => {
  if (!state.singerRef?.id) return;
  toggleRefClipPreview("singer", state.singerRef.id, state.singerRef.clipStart, state.singerRef.seconds, e.currentTarget);
});
$("singer-clip-lyrics")?.addEventListener("input", (e) => {
  if (!state.singerRef) return;
  state.singerRef.lyrics = e.target.value;
  state.singerRef.preparedKey = "";
});

$("btn-style-pick")?.addEventListener("click", () => openPickSongModal("style", [], setStyleRef, () => $("style-file-input")?.click()));
$("btn-style-upload")?.addEventListener("click", () => $("style-file-input")?.click());
$("style-file-input")?.addEventListener("change", (e) => {
  const f = e.target.files?.[0];
  e.target.value = "";
  if (f) uploadExtraRefFile("style", f);
});
$("btn-style-clear")?.addEventListener("click", () => {
  if (_refPreview.key === "style") stopRefClipPreview();
  state.styleRef = null;
  syncRefControlsUI();
});
$("style-clip-start")?.addEventListener("input", (e) => {
  if (!state.styleRef) return;
  state.styleRef.clipStart = clampClipStart(e.target.value, state.styleRef.seconds, CLIP_DURATION_SEC);
  state.styleRef.preparedKey = "";
  syncRefControlsUI();
});
$("btn-style-clip-auto")?.addEventListener("click", () => {
  if (!state.styleRef) return;
  state.styleRef.clipStart = null;
  state.styleRef.preparedKey = "";
  if (_refPreview.key === "style") stopRefClipPreview();
  syncRefControlsUI();
});
$("btn-style-clip-preview")?.addEventListener("click", (e) => {
  if (!state.styleRef?.id) return;
  toggleRefClipPreview("style", state.styleRef.id, state.styleRef.clipStart, state.styleRef.seconds, e.currentTarget);
});
$("style-slot-check")?.addEventListener("change", (e) => {
  if (state.styleRef) state.styleRef.styleSlot = e.target.checked;
});
$("style-turn-check")?.addEventListener("change", (e) => {
  if (state.styleRef) state.styleRef.styleTurn = e.target.checked;
});

// --- LED Level Meter Helper ---

onModalClose(() => {
  stopPickPreview();
  stopRefClipPreview();
});

// --- Composer Draft Persistence ---
let _draftSaveTimer = null;

function collectComposerDraft() {
  const sampling = {};
  document.querySelectorAll("[data-samp]").forEach((el) => {
    const key = el.dataset.samp;
    if (key && el.value !== "") sampling[key] = el.value;
  });
  const activeDur = document.querySelector("[data-dur-mode].on")?.dataset.durMode || "auto";
  const outRadio = document.querySelector('input[name="output_mode"]:checked');
  const cotRadio = document.querySelector('input[name="yue2_cot"]:checked');
  return {
    inspirePrompt: $("inspire-prompt")?.value || "",
    inspireInst: Boolean(state.inspireInst),
    lyrics: $("lyrics")?.value || "",
    caption: $("caption")?.value || "",
    planCaption: $("plan_caption")?.value || "",
    planCaptionPrompt: Boolean($("plan_caption_prompt")?.checked),
    language: $("language")?.value || "",
    timesignature: $("timesignature")?.value || "",
    durMode: activeDur,
    duration: $("duration")?.value || "",
    maxDuration: $("max_duration")?.value || "",
    bpm: $("bpm")?.value || "",
    keyscale: $("keyscale")?.value || "",
    seed: $("seed")?.value || "",
    concurrency: $("concurrency")?.value || "",
    sampler: $("sampler")?.value || "",
    steps: $("steps")?.value || "",
    cfgScale: $("cfg_scale")?.value || "",
    redo: $("redo")?.value || "",
    scoreBatch: $("score_batch")?.value || "",
    hissyfilter: $("hissyfilter")?.value || "",
    sampling,
    outputMode: outRadio?.value || "both",
    yue2Cot: cotRadio?.value || "flash_lm",
    streaming: $("streaming") ? Boolean($("streaming").checked) : true,
    batch: $("batch")?.value || "1",
    reference: state.reference?.id ? {
      id: state.reference.id,
      title: state.reference.title || "",
      seconds: state.reference.seconds || 0,
      clipStart: state.reference.clipStart ?? null,
      shift: $("ref-shift")?.value || "0",
      instrumental: Boolean($("ref-score-instrumental")?.checked),
      chords: $("ref-score-chords") ? Boolean($("ref-score-chords").checked) : true,
      speed: $("ref-score-speed")?.value || "100",
    } : null,
    singerRef: state.singerRef?.id ? {
      id: state.singerRef.id,
      title: state.singerRef.title || "",
      seconds: state.singerRef.seconds || 0,
      clipStart: state.singerRef.clipStart ?? null,
      lyrics: state.singerRef.lyrics || "",
    } : null,
    styleRef: state.styleRef?.id ? {
      id: state.styleRef.id,
      title: state.styleRef.title || "",
      seconds: state.styleRef.seconds || 0,
      clipStart: state.styleRef.clipStart ?? null,
      styleSlot: state.styleRef.styleSlot !== false,
      styleTurn: Boolean(state.styleRef.styleTurn),
    } : null,
  };
}

export function saveComposerDraft() {
  clearTimeout(_draftSaveTimer);
  _draftSaveTimer = null;
  writeComposerDraft(collectComposerDraft());
}

function scheduleSaveDraft() {
  clearTimeout(_draftSaveTimer);
  _draftSaveTimer = setTimeout(saveComposerDraft, 250);
}

async function verifyExtraRef(kind, id) {
  const detail = await api(`/api/sessions/${encodeURIComponent(id)}`).catch(() => null);
  if (detail) return;
  if (kind === "singer" && state.singerRef?.id === id) {
    state.singerRef = null;
    syncRefControlsUI();
    saveComposerDraft();
  } else if (kind === "style" && state.styleRef?.id === id) {
    state.styleRef = null;
    syncRefControlsUI();
    saveComposerDraft();
  }
}

export function restoreComposerDraft() {
  const draft = readComposerDraft();
  if (!draft) return;

  const setVal = (id, val) => {
    const el = $(id);
    if (el && typeof val === "string") el.value = val;
  };
  const setNonEmpty = (id, val) => {
    const el = $(id);
    if (el && typeof val === "string" && val !== "") el.value = val;
  };

  setVal("inspire-prompt", draft.inspirePrompt);
  state.inspireInst = draft.inspireInst;
  syncInspireHint();
  syncInspireLangUI();
  setVal("lyrics", draft.lyrics);
  setVal("caption", draft.caption);
  setVal("plan_caption", draft.planCaption);
  if ($("plan_caption_prompt")) $("plan_caption_prompt").checked = draft.planCaptionPrompt;
  setVal("language", draft.language);
  setVal("timesignature", draft.timesignature);
  setVal("duration", draft.duration);
  setVal("max_duration", draft.maxDuration);
  setDurationMode(draft.durMode, { preserveValue: true });
  setVal("bpm", draft.bpm);
  setVal("keyscale", draft.keyscale);

  setVal("seed", draft.seed);
  setSeedMode(state.seedMode, { preserveInput: true });
  setNonEmpty("concurrency", draft.concurrency);
  setNonEmpty("sampler", draft.sampler);
  setNonEmpty("steps", draft.steps);
  setNonEmpty("cfg_scale", draft.cfgScale);
  setNonEmpty("redo", draft.redo);
  setNonEmpty("score_batch", draft.scoreBatch);
  if ($("hissyfilter") && draft.hissyfilter !== "") {
    $("hissyfilter").value = draft.hissyfilter;
    $("hissyfilter").dispatchEvent(new Event("input"));
  }
  document.querySelectorAll("[data-samp]").forEach((el) => {
    const key = el.dataset.samp;
    if (key && Object.prototype.hasOwnProperty.call(draft.sampling, key)) {
      el.value = draft.sampling[key];
    }
  });
  syncSamplingPresetUI();

  const outRadio = document.querySelector(`input[name="output_mode"][value="${draft.outputMode}"]`);
  if (outRadio) outRadio.checked = true;
  const cotRadio = document.querySelector(`input[name="yue2_cot"][value="${draft.yue2Cot}"]`);
  if (cotRadio) cotRadio.checked = true;
  if ($("streaming")) $("streaming").checked = draft.streaming;
  setVal("batch", draft.batch);

  if (draft.singerRef) {
    state.singerRef = {
      id: draft.singerRef.id,
      title: draft.singerRef.title || "未命名音频",
      seconds: draft.singerRef.seconds || 0,
      clipStart: draft.singerRef.clipStart ?? null,
      lyrics: draft.singerRef.lyrics || "",
      preparedKey: "",
    };
    if ($("singer-clip-lyrics")) $("singer-clip-lyrics").value = state.singerRef.lyrics;
    verifyExtraRef("singer", state.singerRef.id);
  }
  if (draft.styleRef) {
    state.styleRef = {
      id: draft.styleRef.id,
      title: draft.styleRef.title || "未命名音频",
      seconds: draft.styleRef.seconds || 0,
      clipStart: draft.styleRef.clipStart ?? null,
      styleSlot: draft.styleRef.styleSlot !== false,
      styleTurn: Boolean(draft.styleRef.styleTurn),
      preparedKey: "",
    };
    if ($("style-slot-check")) $("style-slot-check").checked = state.styleRef.styleSlot;
    if ($("style-turn-check")) $("style-turn-check").checked = state.styleRef.styleTurn;
    verifyExtraRef("style", state.styleRef.id);
  }
  if (draft.reference) {
    const refMode = state.mode === "create" ? "create" : "cover";
    setReference(
      { id: draft.reference.id, title: draft.reference.title, seconds: draft.reference.seconds },
      refMode,
      {
        preserveForm: true,
        clipStart: draft.reference.clipStart ?? null,
        refOpts: {
          shift: draft.reference.shift,
          instrumental: draft.reference.instrumental,
          chords: draft.reference.chords,
          speed: draft.reference.speed,
        },
      }
    );
  } else {
    syncRefControlsUI();
  }
  syncStyleChips();
}

const _createPanel = document.querySelector(".create-panel");
if (_createPanel) {
  _createPanel.addEventListener("input", scheduleSaveDraft);
  _createPanel.addEventListener("change", scheduleSaveDraft);
  _createPanel.addEventListener("click", (e) => {
    if (e.target?.closest?.("button")) scheduleSaveDraft();
  });
}
window.addEventListener("pagehide", saveComposerDraft);
window.addEventListener("beforeunload", saveComposerDraft);
