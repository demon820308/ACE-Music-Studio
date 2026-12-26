import { state, $, activeModel, MODEL_LABELS, supportsReference, isEngineSleeping, startEngineBootPoll, showError, fmtTime, SOURCE_LABEL, closeAllModals, onModalClose, openModal, api, SONG_DRAG_TYPE, isWholeSongModel, supportsStreaming, showDialog, toast, triggerDownload } from "/core.js";
import { t } from "/i18n.js";
import { syncYue2CoverState, openSettingsModal, refreshStatus } from "/settings.js";
import { applyMashupSelection, openScoreUploadModal, renderMashupChips, openMediaSongModal, handleScoreUploadFile } from "/score-tools.js";
import { openRecordModal, makeWaveBars, openKeyboardModal } from "/audio-tools.js";
import { loadLibrary } from "/library.js";
import { openDetail } from "/player-detail.js";
import { runInspireLlmWrite, applyLlmExpansion, buildInspireContext, pushLyricsUndo } from "/llm.js";
import { decodeLyricsBuffer, convertLyricsToModelFormat } from "/lyrics-format.js";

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
  if ($("btn-prompt-save")) $("btn-prompt-save").hidden = isRetake;
  const genRow = document.querySelector(".gen-row");
  if (genRow) genRow.hidden = isRetake;
  if ($("output-mode-row")) $("output-mode-row").hidden = isRetake;
  syncCoverStyleUI();
  syncYue2CoverState();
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

export function openPickSongModal(mode = "cover", initialIds = [], onSelect = null) {
  pickModalState.mode = mode === "mashup" ? "mashup" : (mode === "retake" ? "retake" : "cover");
  pickModalState.filter = "all";
  pickModalState.selectedIds = [...initialIds];
  pickModalState.onSelect = typeof onSelect === "function" ? onSelect : null;
  if ($("pick-song-title")) {
    $("pick-song-title").textContent = pickModalState.mode === "mashup"
      ? "选择要混搭的歌曲"
      : (pickModalState.mode === "retake" ? "选择要重绘 / 修复的作品" : "选择要翻唱的歌曲");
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

const LORA_TRIGGERS = [
  {
    trigger: "hoppouai",
    insert: "hoppouai, ",
    desc: "HoppouAI Flash LM LoRA 触发词（自动置于风格描述开头）",
  },
];

function toggleLeadingTrigger(trigger) {
  const box = $("caption");
  if (!box || box.readOnly) return;
  const parts = box.value.split(/[,，]/).map((s) => s.trim()).filter(Boolean);
  const idx = parts.findIndex((p) => p.toLowerCase() === trigger.toLowerCase());
  if (idx >= 0) {
    parts.splice(idx, 1);
    box.value = parts.join(", ");
  } else {
    box.value = parts.length ? `${trigger}, ${parts.join(", ")}` : `${trigger}, `;
  }
  syncStyleChips();
}

$("style-chips").onclick = (e) => {
  const triggerBtn = e.target.closest("[data-trigger]");
  if (triggerBtn) {
    toggleLeadingTrigger(triggerBtn.dataset.trigger);
    return;
  }
  const btn = e.target.closest(".mini-tag[data-tag]");
  if (!btn) return;
  const tag = btn.dataset.tag;
  const box = $("caption");
  if (box.readOnly) return;
  const parts = box.value.split(/[,，]/).map((s) => s.trim()).filter(Boolean);
  const idx = parts.indexOf(tag);
  if (idx >= 0) parts.splice(idx, 1);
  else parts.push(tag);
  box.value = parts.join(", ");
  syncStyleChips();
};

const styleChipsEl = $("style-chips");
const styleChipsPrev = $("style-chips-prev");
const styleChipsNext = $("style-chips-next");
function syncStyleChipsNav() {
  if (!styleChipsEl || !styleChipsPrev || !styleChipsNext) return;
  styleChipsPrev.hidden = styleChipsEl.scrollLeft <= 1;
  styleChipsNext.hidden = styleChipsEl.scrollLeft + styleChipsEl.clientWidth >= styleChipsEl.scrollWidth - 1;
}
if (styleChipsEl) {
  styleChipsEl.addEventListener("scroll", syncStyleChipsNav, { passive: true });
  styleChipsPrev?.addEventListener("click", () => styleChipsEl.scrollBy({ left: -180, behavior: "smooth" }));
  styleChipsNext?.addEventListener("click", () => styleChipsEl.scrollBy({ left: 180, behavior: "smooth" }));
  if (typeof ResizeObserver !== "undefined") new ResizeObserver(syncStyleChipsNav).observe(styleChipsEl);
  requestAnimationFrame(syncStyleChipsNav);
}

export function syncStyleChips() {
  const parts = $("caption").value.split(/[,，]/).map((s) => s.trim()).filter(Boolean);
  const partSet = new Set(parts);
  const lowerSet = new Set(parts.map((p) => p.toLowerCase()));
  document.querySelectorAll("#style-chips .mini-tag[data-tag]").forEach((c) => {
    c.classList.toggle("active", partSet.has(c.dataset.tag));
  });
  document.querySelectorAll("#style-chips .mini-tag[data-trigger]").forEach((c) => {
    const trig = c.dataset.trigger.toLowerCase();
    const loadedName = (state.modelInfo?.lora?.name || "").toLowerCase();
    c.hidden = !loadedName.includes(trig);
    c.classList.toggle("active", !c.hidden && lowerSet.has(trig));
  });
  requestAnimationFrame(syncStyleChipsNav);
}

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

$("lyric-tags").onclick = (e) => {
  const btn = e.target.closest(".mini-tag");
  if (!btn || !btn.dataset.insert) return;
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

export function clearReference() {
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
    const waking = isEngineSleeping();
    $("ref-status").textContent = waking ? `${t("engine.waking")}${secTxt}` : `SheetSage2 扒谱中...${secTxt}`;
    if (state.mode !== "inspire" || state.isRunning) {
      $("progress-wrap").hidden = false;
      setProgress(waking ? t("engine.waking") : "SheetSage2 正在扒谱...", null, null, secTxt.trim());
    }
  };
  updateScoringText();
  syncGenerateButton();
  const timer = setInterval(updateScoringText, 1000);

  ref.scorePromise = (async () => {
    const wasSleeping = isEngineSleeping();
    if (wasSleeping) startEngineBootPoll();
    try {
      const scored = await api(`/api/sessions/${ref.id}/score`, {});
      if (wasSleeping) refreshStatus();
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

export async function setReference(song, targetMode = "cover") {
  if (!supportsReference()) {
    showError(t("comp.coverUnsupported", { model: MODEL_LABELS[activeModel()] || activeModel() }));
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

export async function uploadAudioFile(file, useAsCover = false, forcedMode = null) {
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
      return data;
    } finally {
      syncIdleProgress();
    }
  }

  const targetMode = forcedMode || (state.mode === "create" ? "create" : "cover");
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
        $("ref-status").textContent = t("comp.uploadingPct", { pct });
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

function handleCoverDragOver(e) {
  e.preventDefault();
  if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
  if (state.mode === "retake") {
    $("retake-dropzone")?.classList.add("drag-over");
  } else {
    dropzone.classList.add("dragover");
  }
  createPanel?.classList.add("dragover");
}
function handleCoverDragLeave(e) {
  if (!e.currentTarget.contains(e.relatedTarget)) {
    dropzone.classList.remove("dragover");
    $("retake-dropzone")?.classList.remove("drag-over");
    createPanel?.classList.remove("dragover");
  }
}
function handleCoverDrop(e) {
  e.preventDefault();
  e.stopPropagation();
  dropzone.classList.remove("dragover");
  $("retake-dropzone")?.classList.remove("drag-over");
  createPanel?.classList.remove("dragover");
  const songRaw = e.dataTransfer?.getData(SONG_DRAG_TYPE);
  const droppedSong = songRaw ? (() => { try { return JSON.parse(songRaw); } catch { return null; } })() : draggingSong;
  draggingSong = null;
  if (droppedSong?.id) {
    handleDroppedSongForCurrentMode(droppedSong);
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
    uploadAudioFile(f, state.mode !== "retake").catch((err) => showError(err.message));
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
  dropzone.classList.remove("dragover");
  $("retake-dropzone")?.classList.remove("drag-over");
  createPanel?.classList.remove("dragover");
  document.body.classList.remove("is-dragging-song");
  const { song, active } = songDrag;
  songDrag.song = null;
  songDrag.active = false;
  if (active) {
    songDrag.suppressClickUntil = Date.now() + 250;
    if (shouldDrop && song && isPointInPanel(dropX, dropY)) {
      handleDroppedSongForCurrentMode(song);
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
    const actionLabel = state.mode === "retake" ? "拖入重绘" : "拖入翻唱";
    ghost.textContent = `${actionLabel}：${songDrag.song.title || "未命名作品"}`;
    document.body.appendChild(ghost);
    songDrag.ghost = ghost;
  }
  if (songDrag.ghost) {
    songDrag.ghost.style.transform = `translate(${e.clientX + 14}px, ${e.clientY + 14}px)`;
  }
  const over = isPointInPanel(e.clientX, e.clientY);
  if (state.mode === "retake") {
    $("retake-dropzone")?.classList.toggle("drag-over", over);
    dropzone.classList.remove("dragover");
  } else {
    dropzone.classList.toggle("dragover", over);
  }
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

export function setRunningUI(running, statusText = "") {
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

export async function pollEvents(id, token) {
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
        if (data.status === "complete") openDetail(id, true);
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
  if ($("hissyfilter")) {
    $("hissyfilter").value = "0";
    $("hissyfilter").dispatchEvent(new Event("input"));
  }
  document.querySelectorAll("[data-samp]").forEach((el) => { el.value = ""; });
};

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
    if (model === "flash" && Boolean(info?.hissyfilter)) {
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
  }

  const payload = buildGeneratePayload(state.modelInfo, state.mode, needsRef ? state.reference : null, inspireOverride);
  const wasSleeping = isEngineSleeping();
  if (wasSleeping) startEngineBootPoll();
  try {
    setProgress(wasSleeping ? t("engine.waking") : "正在提交任务...", null, null, "");
    const version = await api("/api/sessions", payload);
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
  triggerDownload(blob, "acemusic-inputs.json");
};
async function importGenerationInputs(f) {
  if (!f) return;
  try {
    if (f.size > 65536) throw new Error("size");
    const data = JSON.parse(await f.text());
    if (data.caption !== undefined) $("caption").value = data.caption;
    if (data.lyrics !== undefined) $("lyrics").value = data.lyrics;
    if (data.language !== undefined) $("language").value = data.language || "";
    if (data.duration !== undefined) $("duration").value = data.duration || "";
    if (data.bpm !== undefined) $("bpm").value = data.bpm || "";
    if (data.keyscale !== undefined) $("keyscale").value = data.keyscale || "";
    if (data.plan_caption !== undefined) $("plan_caption").value = data.plan_caption || "";
    syncStyleChips();
    showError("");
    toast("已导入创作参数");
  } catch { showError("导入 JSON 失败，请检查文件格式"); }
}
$("btn-import-inputs").onclick = () => $("inputs-file").click();
$("inputs-file").onchange = (e) => {
  const f = e.target.files?.[0];
  e.target.value = "";
  if (f) importGenerationInputs(f);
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

export function syncInspireInstUI() {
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

onModalClose(stopPickPreview);
