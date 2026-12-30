import { $, state, api, openModal, closeAllModals, activeModel } from "/core.js";
import { t, getLocale } from "/i18n.js";
import { openPickSongModal, setReference, setMode } from "/composer.js";
import { applyLlmExpansion } from "/llm.js";

const rw = {
  refSong: null,
  mode: "polish",
  selectedSectionIdx: -1,
  newCaption: "",
  newLanguage: "",
  undo: [],
  abort: null,
};

export function parseLyricSections(text) {
  const lines = String(text || "").split(/\r?\n/);
  const sections = [];
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (/^\[[^\[\]\n]{1,80}\]$/.test(trimmed)) {
      if (sections.length) sections[sections.length - 1].endLine = i;
      sections.push({ tag: trimmed, index: sections.length, startLine: i, endLine: lines.length });
    }
  }
  return sections;
}

export function replaceLyricSection(baseText, targetIdx, replacement) {
  const lines = String(baseText || "").split(/\r?\n/);
  const sections = parseLyricSections(baseText);
  const sec = sections[targetIdx];
  if (!sec) return String(replacement || "").trim();
  const repLines = String(replacement || "").trim().split(/\r?\n/);
  let end = sec.endLine;
  while (end > sec.startLine + 1 && lines[end - 1].trim() === "") end--;
  const before = lines.slice(0, sec.startLine);
  const after = lines.slice(end);
  return [...before, ...repLines, ...after].join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

function getSectionSliceText(text, sec) {
  if (!sec) return "";
  const lines = String(text || "").split(/\r?\n/);
  let end = sec.endLine;
  while (end > sec.startLine + 1 && lines[end - 1].trim() === "") end--;
  return lines.slice(sec.startLine, end).join("\n").trim();
}

function sectionsCompatible(a, b) {
  const sa = parseLyricSections(a);
  const sb = parseLyricSections(b);
  if (sa.length !== sb.length) return false;
  return sa.every((s, i) => s.tag.toLowerCase() === sb[i].tag.toLowerCase());
}

function countLyricUnits(line) {
  const text = String(line || "").trim();
  if (!text || /^\[[^\[\]\n]{1,80}\]$/.test(text)) return 0;
  const cjk = (text.match(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g) || []).length;
  let latinSyl = 0;
  for (const w of text.match(/[A-Za-z]+/g) || []) {
    const lw = w.toLowerCase();
    let groups = (lw.match(/[aeiouy]+/g) || []).length;
    if (lw.endsWith("e") && lw.length > 2 && groups > 1) groups -= 1;
    latinSyl += Math.max(1, groups);
  }
  return cjk + latinSyl;
}

function syncAlignBadge() {
  const badge = $("rw-align-badge");
  if (!badge) return;
  const matchOn = Boolean($("rw-match-syl")?.checked);
  const srcRaw = $("rw-source")?.value || "";
  const resRaw = $("rw-result")?.value || "";
  if (!matchOn || !srcRaw.trim() || !resRaw.trim()) {
    badge.hidden = true;
    badge.className = "rw-align-badge";
    badge.textContent = "";
    badge.title = "";
    return;
  }
  const lyricLines = (s) =>
    String(s || "")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !/^\[[^\[\]\n]{1,80}\]$/.test(l));
  const sl = lyricLines(srcRaw);
  const rl = lyricLines(resRaw);
  if (!sl.length || !rl.length) {
    badge.hidden = true;
    return;
  }
  if (sl.length !== rl.length) {
    badge.hidden = false;
    badge.className = "rw-align-badge warn";
    badge.textContent = (t("rewrite.alignLineDiff") || "行数 {src}→{res}").replace("{src}", sl.length).replace("{res}", rl.length);
    badge.title = badge.textContent;
    return;
  }
  const diffs = [];
  let maxDiff = 0;
  for (let i = 0; i < sl.length; i++) {
    const sc = countLyricUnits(sl[i]);
    const rc = countLyricUnits(rl[i]);
    const d = Math.abs(rc - sc);
    if (d > maxDiff) maxDiff = d;
    if (d > 2) diffs.push({ line: i + 1, sc, rc, d });
  }
  diffs.sort((a, b) => b.d - a.d);
  badge.hidden = false;
  if (maxDiff <= 2) {
    badge.className = "rw-align-badge ok";
    badge.textContent = t("rewrite.alignExact") || "字数对齐";
    badge.title = maxDiff === 0 ? badge.textContent : `${badge.textContent} (Δ≤${maxDiff})`;
  } else {
    badge.className = "rw-align-badge warn";
    badge.textContent = (t("rewrite.alignDelta") || "最大差 {max} 字").replace("{max}", maxDiff);
    badge.title = diffs.slice(0, 5).map((x) => `L${x.line}: ${x.sc}→${x.rc}`).join("\n");
  }
}

function syncCaptionBox() {
  const box = $("rw-caption-box");
  const prev = $("rw-caption-preview");
  if (!box || !prev) return;
  const cap = (rw.newCaption || "").trim();
  if (!cap) {
    box.hidden = true;
    prev.textContent = "";
    prev.title = "";
    return;
  }
  box.hidden = false;
  prev.textContent = cap;
  prev.title = cap;
}

function setStatus(msg, isErr = false) {
  const el = $("rw-status");
  if (!el) return;
  el.textContent = msg || "";
  el.classList.toggle("err", isErr);
}

function formatLyricStat(text) {
  const trimmed = String(text || "").trim();
  if (!trimmed) return "";
  const lines = trimmed.split(/\r?\n/).filter((l) => l.trim()).length;
  return (t("rewrite.stat") || "{lines}行 · {chars}字").replace("{lines}", lines).replace("{chars}", trimmed.length);
}

function syncSubbar() {
  const bar = $("rw-subbar");
  if (!bar) return;
  bar.hidden = !rw.refSong && !($("rw-sections")?.childElementCount > 0);
}

function syncLangAttention() {
  const sel = $("rw-lang");
  if (!sel) return;
  sel.classList.toggle("attention", rw.mode === "translate" && !sel.value);
}

function syncActionStates() {
  const hasSource = Boolean(($("rw-source")?.value || "").trim());
  const hasResult = Boolean(($("rw-result")?.value || "").trim());
  if ($("rw-clear-btn")) $("rw-clear-btn").disabled = !hasSource && !hasResult && !rw.refSong;
  if ($("rw-run-btn")) $("rw-run-btn").disabled = !hasSource && !rw.abort;
  if ($("rw-copy-btn")) $("rw-copy-btn").disabled = !hasResult;
  if ($("rw-apply-btn")) $("rw-apply-btn").disabled = !hasResult;
  if ($("rw-cover-btn")) $("rw-cover-btn").disabled = !hasResult;
  if ($("rw-use-result-btn")) $("rw-use-result-btn").hidden = !hasResult;
}

function syncBudget() {
  const cap = rw.newCaption || rw.refSong?.caption || $("caption")?.value.trim() || "";
  const srcRaw = $("rw-source")?.value || "";
  const resRaw = $("rw-result")?.value || "";
  const lyr = (resRaw || srcRaw).trim();
  const total = cap.length + lyr.length;
  const el = $("rw-budget");
  if (el) {
    el.textContent = `${total} / 4096`;
    el.classList.toggle("warn", total > 4096);
  }
  if ($("rw-source-stat")) $("rw-source-stat").textContent = formatLyricStat(srcRaw);
  if ($("rw-result-stat")) $("rw-result-stat").textContent = formatLyricStat(resRaw);
  syncAlignBadge();
  syncActionStates();
}

function syncModelLabel() {
  const el = $("rw-model-label");
  if (!el) return;
  const activeId = state.llmConfig?.activeProfileId;
  const prof = (state.llmConfig?.profiles || []).find((p) => p.id === activeId);
  el.textContent = prof ? `LLM: ${prof.model}` : "";
}

function syncRefChip() {
  const chip = $("rw-ref-chip");
  if (!chip) return;
  if (!rw.refSong) {
    chip.hidden = true;
    syncSubbar();
    syncActionStates();
    return;
  }
  chip.hidden = false;
  if ($("rw-ref-title")) $("rw-ref-title").textContent = rw.refSong.title || "未命名作品";
  const meta = [rw.refSong.bpm ? `${rw.refSong.bpm} BPM` : "", rw.refSong.keyscale || ""].filter(Boolean).join(" · ");
  if ($("rw-ref-meta")) $("rw-ref-meta").textContent = meta;
  syncSubbar();
  syncActionStates();
}

function syncUndoBtn() {
  if ($("rw-undo-btn")) $("rw-undo-btn").hidden = rw.undo.length === 0;
}

function renderSectionPills() {
  const wrap = $("rw-sections");
  if (!wrap) return;
  const sections = parseLyricSections($("rw-source")?.value || "");
  if (rw.selectedSectionIdx >= sections.length) rw.selectedSectionIdx = -1;
  wrap.innerHTML = "";
  if (!sections.length) {
    syncSubbar();
    return;
  }

  const allBtn = document.createElement("button");
  allBtn.type = "button";
  allBtn.className = "rw-sec-pill" + (rw.selectedSectionIdx < 0 ? " active" : "");
  allBtn.textContent = t("rewrite.allSections") || "整首";
  allBtn.onclick = () => {
    rw.selectedSectionIdx = -1;
    renderSectionPills();
  };
  wrap.append(allBtn);

  for (const s of sections) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "rw-sec-pill" + (rw.selectedSectionIdx === s.index ? " active" : "");
    btn.textContent = s.tag;
    btn.title = "仅重写该段落";
    btn.onclick = () => {
      rw.selectedSectionIdx = s.index;
      renderSectionPills();
    };
    wrap.append(btn);
  }
  syncSubbar();
}

function importFromEditor() {
  const lyr = $("lyrics")?.value || "";
  if ($("rw-source")) $("rw-source").value = lyr;
  rw.newCaption = "";
  rw.newLanguage = "";
  if (state.reference?.id) {
    rw.refSong = {
      id: state.reference.id,
      title: state.reference.title || "当前参考歌曲",
      seconds: state.reference.seconds || 0,
      caption: state.reference.origCaption || $("caption")?.value.trim() || "",
      bpm: state.reference.origBpm || Number($("bpm")?.value) || null,
      keyscale: state.reference.origKeyscale || $("keyscale")?.value.trim() || "",
      language: state.reference.origLanguage || $("language")?.value || "",
    };
  } else {
    rw.refSong = null;
  }
  rw.selectedSectionIdx = -1;
  syncCaptionBox();
  syncRefChip();
  renderSectionPills();
  syncBudget();
  setStatus(lyr.trim() ? "已从编辑区导入" : "当前编辑区暂无歌词");
}

function importFromLibrary() {
  openPickSongModal("cover", [], async (song) => {
    openModal("modal-rewrite");
    setStatus("正在读取歌曲歌词与信息...");
    const detail = await api(`/api/sessions/${song.id}`).catch(() => null);
    const opts = detail?.options || {};
    const cache = detail?.studio_style_cache || {};
    const origLyrics = (opts.lyrics || "").trim();
    rw.refSong = {
      id: song.id,
      title: song.title || "未命名作品",
      seconds: song.seconds || 0,
      caption: (opts.caption || cache.caption || "").trim(),
      bpm: opts.bpm || cache.bpm || null,
      keyscale: (opts.keyscale || cache.keyscale || "").trim(),
      language: (opts.language || "").trim(),
    };
    rw.newCaption = "";
    rw.newLanguage = "";
    rw.selectedSectionIdx = -1;
    if ($("rw-source")) $("rw-source").value = origLyrics;
    syncCaptionBox();
    syncRefChip();
    renderSectionPills();
    syncBudget();
    setStatus(origLyrics ? `已导入《${rw.refSong.title}》` : `已关联《${rw.refSong.title}》，但该作品无保存歌词，可手动粘贴`);
  });
}

async function runRewrite() {
  if (rw.abort) {
    rw.abort.abort();
    return;
  }
  if (!state.llmConfig?.activeProfileId) {
    closeAllModals();
    openModal("modal-settings");
    return;
  }
  const sourceText = ($("rw-source")?.value || "").trim();
  if (!sourceText) {
    setStatus("请先导入或粘贴原文歌词", true);
    $("rw-source")?.focus();
    return;
  }
  const targetLang = $("rw-lang")?.value || "";
  if (rw.mode === "translate" && !targetLang) {
    setStatus(t("rewrite.translateNeedLang") || "可唱译配请先选择目标语言", true);
    $("rw-lang")?.focus();
    syncLangAttention();
    return;
  }
  const prev = $("rw-result")?.value ?? "";
  const isPartial = rw.selectedSectionIdx >= 0;
  const workingBase = isPartial && prev.trim() && sectionsCompatible(sourceText, prev) ? prev : sourceText;
  const workingSections = parseLyricSections(workingBase);
  const workingTarget = isPartial ? workingSections[rw.selectedSectionIdx] : null;
  const runBtn = $("rw-run-btn");
  const skel = $("rw-ai-skeleton");
  const ac = new AbortController();
  rw.abort = ac;
  if (runBtn) {
    runBtn.disabled = false;
    runBtn.textContent = "停止";
    runBtn.classList.add("loading");
  }
  if (skel) skel.hidden = false;
  setStatus(workingTarget ? `正在重写 ${workingTarget.tag} ...` : "正在重写整首歌词...");

  try {
    const res = await api(
      "/api/studio/llm/rewrite",
      {
        lyrics: workingTarget ? workingBase : sourceText,
        mode: rw.mode,
        instruction: ($("rw-instruction")?.value || "").trim(),
        targetLanguage: targetLang,
        styleHint: rw.refSong?.caption || $("caption")?.value.trim() || "",
        keepStructure: Boolean($("rw-keep-struct")?.checked),
        matchSyllables: Boolean($("rw-match-syl")?.checked),
        selectedSection: workingTarget ? workingTarget.tag : "",
        selectedSectionIndex: workingTarget ? workingTarget.index : -1,
        selectedSectionText: workingTarget ? getSectionSliceText(workingBase, workingTarget) : "",
        bpmHint: rw.refSong?.bpm || (Number($("bpm")?.value) || null),
        durationSec: rw.refSong?.seconds || (Number($("duration")?.value) || null),
        uiLanguage: getLocale(),
        targetModel: activeModel(),
      },
      "POST",
      ac.signal,
    );

    let next = res.lyrics || "";
    if (workingTarget) {
      next = replaceLyricSection(workingBase, workingTarget.index, next);
    }
    if ($("rw-result") && next && prev !== next) {
      rw.undo.push(prev);
      if (rw.undo.length > 20) rw.undo.shift();
      syncUndoBtn();
    }
    if ($("rw-result")) $("rw-result").value = next;
    if (workingTarget) {
      if (res.caption) rw.newCaption = res.caption;
    } else {
      rw.newCaption = res.caption || "";
    }
    syncCaptionBox();
    if (res.language) rw.newLanguage = res.language;
    const notesEl = $("rw-notes");
    if (notesEl) {
      notesEl.textContent = res.notes || "";
      notesEl.hidden = !res.notes;
    }
    syncBudget();
    setStatus(workingTarget ? `已更新 ${workingTarget.tag}` : "重写完成");
  } catch (err) {
    if (err?.name === "AbortError") setStatus("已取消");
    else setStatus(err?.message || "重写失败", true);
  } finally {
    if (rw.abort === ac) rw.abort = null;
    if (skel) skel.hidden = true;
    if (runBtn) {
      runBtn.textContent = t("rewrite.run") || "开始重写";
      runBtn.classList.remove("loading");
    }
    syncActionStates();
  }
}

function getEffectiveNewLyrics() {
  return ($("rw-result")?.value || "").trim();
}

function applyToEditor() {
  const lyrics = getEffectiveNewLyrics();
  if (!lyrics) {
    setStatus("还没有可回填的新词", true);
    return;
  }
  const applyCap = Boolean(rw.newCaption && $("rw-apply-caption")?.checked);
  const targetLang = $("rw-lang")?.value || "";
  const effectiveLang = targetLang || rw.newLanguage || "";
  const overwriteLang = Boolean(targetLang || (rw.mode === "translate" && rw.newLanguage));
  applyLlmExpansion(
    {
      lyrics,
      caption: applyCap ? rw.newCaption : "",
      language: effectiveLang,
      bpm: rw.refSong?.bpm || null,
      keyscale: rw.refSong?.keyscale || "",
    },
    { overwriteCaption: applyCap, overwriteLanguage: overwriteLang },
  );
  closeAllModals();
}

function sendToCover() {
  const lyrics = getEffectiveNewLyrics();
  if (!lyrics) {
    setStatus("请先生成或填写新词", true);
    return;
  }
  const ref = rw.refSong;
  const applyCap = Boolean(rw.newCaption && $("rw-apply-caption")?.checked);
  const caption = applyCap ? rw.newCaption : "";
  const targetLang = $("rw-lang")?.value || "";
  const effectiveLang = targetLang || rw.newLanguage || "";
  const overwriteLang = Boolean(targetLang || (rw.mode === "translate" && rw.newLanguage));
  closeAllModals();
  if (ref?.id) {
    setReference({ id: ref.id, title: ref.title, seconds: ref.seconds }, "cover");
  } else {
    setMode("cover");
  }
  applyLlmExpansion(
    {
      lyrics,
      caption,
      language: effectiveLang,
      bpm: ref?.bpm || null,
      keyscale: ref?.keyscale || "",
    },
    { overwriteCaption: applyCap, overwriteLanguage: overwriteLang },
  );
}

// Wire DOM events
if ($("btn-rewrite-open")) {
  $("btn-rewrite-open").onclick = () => {
    syncModelLabel();
    if (!$("rw-source")?.value.trim() && $("lyrics")?.value.trim()) {
      importFromEditor();
    } else {
      syncRefChip();
      renderSectionPills();
      syncBudget();
    }
    syncLangAttention();
    syncActionStates();
    openModal("modal-rewrite");
  };
}
if ($("rw-model-label")) {
  $("rw-model-label").onclick = () => {
    closeAllModals();
    openModal("modal-settings");
  };
}
if ($("rw-import-editor")) $("rw-import-editor").onclick = importFromEditor;
if ($("rw-import-library")) $("rw-import-library").onclick = importFromLibrary;
if ($("rw-clear-btn")) {
  $("rw-clear-btn").onclick = () => {
    if ($("rw-source")) $("rw-source").value = "";
    if ($("rw-result")) $("rw-result").value = "";
    if ($("rw-notes")) { $("rw-notes").textContent = ""; $("rw-notes").hidden = true; }
    rw.refSong = null;
    rw.newCaption = "";
    rw.newLanguage = "";
    rw.selectedSectionIdx = -1;
    syncCaptionBox();
    syncRefChip();
    renderSectionPills();
    syncBudget();
    setStatus("");
  };
}
if ($("rw-ref-unlink")) {
  $("rw-ref-unlink").onclick = () => {
    rw.refSong = null;
    syncRefChip();
    syncBudget();
  };
}
if ($("rw-source")) {
  $("rw-source").addEventListener("input", () => {
    renderSectionPills();
    syncBudget();
  });
}
if ($("rw-result")) $("rw-result").addEventListener("input", syncBudget);
if ($("rw-modes")) {
  $("rw-modes").onclick = (e) => {
    const btn = e.target.closest("[data-rw-mode]");
    if (!btn) return;
    rw.mode = btn.dataset.rwMode;
    document.querySelectorAll("#rw-modes [data-rw-mode]").forEach((b) => {
      b.classList.toggle("active", b === btn);
    });
    syncLangAttention();
  };
}
if ($("rw-lang")) $("rw-lang").addEventListener("change", syncLangAttention);
if ($("rw-match-syl")) $("rw-match-syl").addEventListener("change", syncAlignBadge);
if ($("rw-use-result-btn")) {
  $("rw-use-result-btn").onclick = () => {
    const text = getEffectiveNewLyrics();
    if (!text) return;
    if ($("rw-source")) $("rw-source").value = text;
    if ($("rw-result")) $("rw-result").value = "";
    if ($("rw-notes")) { $("rw-notes").textContent = ""; $("rw-notes").hidden = true; }
    rw.newCaption = "";
    rw.selectedSectionIdx = -1;
    syncCaptionBox();
    renderSectionPills();
    syncBudget();
    setStatus("已将新词设为原文，可继续迭代改写");
  };
}
if ($("modal-rewrite")) {
  $("modal-rewrite").addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      runRewrite();
    }
  });
}
if ($("rw-instruction")) {
  $("rw-instruction").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      runRewrite();
    }
  });
}
if ($("rw-run-btn")) $("rw-run-btn").onclick = runRewrite;
if ($("rw-undo-btn")) {
  $("rw-undo-btn").onclick = () => {
    if (!rw.undo.length || !$("rw-result")) return;
    $("rw-result").value = rw.undo.pop();
    syncUndoBtn();
    syncBudget();
  };
}
if ($("rw-copy-btn")) {
  $("rw-copy-btn").onclick = async () => {
    const text = getEffectiveNewLyrics();
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setStatus("已复制到剪贴板");
    } catch {
      setStatus("复制失败，请手动选中复制", true);
    }
  };
}
if ($("rw-apply-btn")) $("rw-apply-btn").onclick = applyToEditor;
if ($("rw-cover-btn")) $("rw-cover-btn").onclick = sendToCover;
