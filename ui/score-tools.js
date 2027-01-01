import { Score } from "/score.js";
import { t, tr } from "/i18n.js";
import { MelodyEditor } from "/melody-editor.js";
import { parseMidiToAbc, parseMusicXmlToAbc } from "/score-import.js";
import { triggerDownload, activeModel } from "/core.js";
import { refreshStatus } from "/settings.js";
import { applyLlmExpansion } from "/llm.js";
// --- Score / Piano Roll / Sheet Modal (reusing /score.js + /abcjs.js) ---
let scoreEngine = null;
let scoreView = "sheet";
function getScoreEngine() {
  if (!scoreEngine) {
    scoreEngine = new Score(
      $("score-canvas"),
      (pos, total, playing) => {
        if ($("seek-score")) {
          $("seek-score").max = String(total || 100);
          $("seek-score").value = String(pos || 0);
        }
        if ($("score-time")) $("score-time").textContent = fmtTime(pos || 0);
        if ($("btn-score-play")) $("btn-score-play").innerHTML = playing ? `${SVG_PAUSE}<span>暂停试听</span>` : `${SVG_PLAY}<span>试听乐谱</span>`;
      },
      (model) => {
        if (model?.source) {
          $("abc-source").value = model.source;
          syncScoreMeterBanner(model.source);
        }
      },
      (err) => showError(err)
    );
  }
  return scoreEngine;
}
import { $, fmtTime, showError, state, fmtMeter, closeAllModals, onModalClose, openModal, api, SVG_PAUSE, SVG_PLAY, toast } from "/core.js";

export function analyzeAbcMeters(abc) {
  if (!abc || typeof abc !== "string") return { mainMeter: null, anomalies: [], count: 0 };
  const lines = abc.replace(/\r\n?/g, "\n").split("\n");
  const kIdx = lines.findIndex((l) => /^\s*K\s*:/.test(l));
  if (kIdx < 0) return { mainMeter: null, anomalies: [], count: 0 };
  let mainMeter = "4/4";
  for (let i = 0; i <= kIdx; i++) {
    const m = lines[i].match(/^\s*M\s*:\s*([^\s%]+)/);
    if (m) mainMeter = m[1].trim();
  }
  const seen = new Set();
  const anomalies = [];
  let count = 0;
  for (let i = kIdx + 1; i < lines.length; i++) {
    const line = lines[i];
    const lineMatch = line.match(/^\s*M\s*:\s*([^\s%]+)/);
    if (lineMatch) {
      const val = lineMatch[1].trim();
      if (val && val !== mainMeter) {
        count++;
        const label = `M:${val}`;
        if (!seen.has(label)) { seen.add(label); anomalies.push(label); }
      }
      continue;
    }
    const inlineRe = /\[M\s*:\s*([^\]]+)\]/g;
    let im;
    while ((im = inlineRe.exec(line)) !== null) {
      const val = im[1].trim();
      if (val && val !== mainMeter) {
        count++;
        const label = `M:${val}`;
        if (!seen.has(label)) { seen.add(label); anomalies.push(label); }
      }
    }
  }
  return { mainMeter, anomalies, count };
}

export function normalizeAbcMeters(abc) {
  const info = analyzeAbcMeters(abc);
  if (!info.count || !info.mainMeter) return { abc: abc || "", changed: 0, mainMeter: info.mainMeter };
  const lines = abc.replace(/\r\n?/g, "\n").split("\n");
  const kIdx = lines.findIndex((l) => /^\s*K\s*:/.test(l));
  const head = lines.slice(0, kIdx + 1);
  const hasHeadMeter = head.some((l) => /^\s*M\s*:/.test(l));
  if (!hasHeadMeter) head.splice(kIdx, 0, `M:${info.mainMeter}`);
  const body = [];
  for (let i = kIdx + 1; i < lines.length; i++) {
    if (/^\s*M\s*:.*$/.test(lines[i])) continue;
    body.push(lines[i].replace(/\[M\s*:[^\]]+\]/g, ""));
  }
  return { abc: [...head, ...body].join("\n"), changed: info.count, mainMeter: info.mainMeter };
}

function syncScoreMeterBanner(abc) {
  const banner = $("score-meter-banner");
  const textEl = $("score-meter-text");
  const btn = $("btn-score-normalize-meter");
  if (banner && textEl && btn) {
    const info = analyzeAbcMeters(abc);
    if (info.count > 0) {
      banner.hidden = false;
      textEl.textContent = t("score.meterWarn", { count: info.count, meters: info.anomalies.join("、") });
      btn.textContent = t("score.meterNormalizeBtn", { main: info.mainMeter });
    } else {
      banner.hidden = true;
    }
  }
  syncScoreCheckBanner(abc);
}

let _scoreCheckTimer = null;
let _scoreCheckSeq = 0;
let _activeScoreProblem = null;

export async function checkAbcScore(abc) {
  if (!abc || typeof abc !== "string") return null;
  try {
    const res = await api("/api/studio/score/check", { abc });
    return res?.problem || null;
  } catch {
    return null;
  }
}

export async function fixAbcScore(abc, code) {
  return api("/api/studio/score/fix", { abc, code });
}

export function formatScoreProblemText(problem) {
  if (!problem) return "";
  if (problem.code === "header_missing") {
    return t("score.checkHeaderMissing", { fields: (problem.fields || []).join(" ") });
  }
  if (problem.code === "stray_colons") {
    return t("score.checkStrayColons", { count: problem.count || 0 });
  }
  if (problem.code === "no_voice_bars") {
    return t("score.checkNoVoiceBars");
  }
  return String(problem.code || "");
}

function syncScoreCheckBanner(abc) {
  const banner = $("score-check-banner");
  const textEl = $("score-check-text");
  const btn = $("btn-score-fix-problem");
  if (!banner || !textEl || !btn) return;
  clearTimeout(_scoreCheckTimer);
  const seq = ++_scoreCheckSeq;
  if (!abc || !abc.trim()) {
    _activeScoreProblem = null;
    banner.hidden = true;
    return;
  }
  _scoreCheckTimer = setTimeout(async () => {
    const problem = await checkAbcScore(abc);
    if (seq !== _scoreCheckSeq) return;
    _activeScoreProblem = problem;
    if (!problem) {
      banner.hidden = true;
      return;
    }
    banner.hidden = false;
    textEl.textContent = formatScoreProblemText(problem);
    if (problem.fixable) {
      btn.hidden = false;
      btn.textContent = t("score.fixBtn");
    } else {
      btn.hidden = true;
    }
  }, 300);
}

export function openMatchSectionsModal(proposal, onApply) {
  let modal = $("modal-match-sections");
  if (!modal) {
    modal = document.createElement("div");
    modal.id = "modal-match-sections";
    modal.className = "modal-backdrop";
    modal.hidden = true;
    modal.innerHTML = `
      <div class="modal-card section-match-card">
        <div class="modal-head">
          <h3 id="match-sections-title"></h3>
          <button type="button" class="circle-btn modal-close" aria-label="Close">&times;</button>
        </div>
        <div class="modal-body section-match-body">
          <div class="section-match-list" id="match-sections-list"></div>
          <textarea class="abc-editor section-match-preview" id="match-sections-preview" readonly rows="10"></textarea>
        </div>
        <div class="modal-foot">
          <button type="button" class="pill-btn modal-close" id="btn-match-sections-cancel"></button>
          <button type="button" class="pill-btn primary" id="btn-match-sections-apply"></button>
        </div>
      </div>`;
    document.body.appendChild(modal);
    modal.querySelectorAll(".modal-close").forEach((el) => {
      el.addEventListener("click", () => { modal.hidden = true; });
    });
  }
  const titleEl = $("match-sections-title");
  const listEl = $("match-sections-list");
  const previewEl = $("match-sections-preview");
  const cancelBtn = $("btn-match-sections-cancel");
  const applyBtn = $("btn-match-sections-apply");
  if (titleEl) titleEl.textContent = t("score.matchSectionsTitle");
  if (cancelBtn) cancelBtn.textContent = t("common.cancel");
  if (applyBtn) applyBtn.textContent = t("score.matchSectionsApply");
  if (previewEl) previewEl.value = proposal?.lyrics || "";

  const statusLabels = {
    kept: t("score.matchStatusKept"),
    renamed: t("score.matchStatusRenamed"),
    merged: t("score.matchStatusMerged"),
    unsure: t("score.matchStatusUnsure"),
    dropped: t("score.matchStatusDropped"),
    filled: t("score.matchStatusFilled"),
  };
  if (listEl) {
    listEl.innerHTML = "";
    const appendRow = (status, text) => {
      const row = document.createElement("div");
      row.className = "section-match-row";
      const badge = document.createElement("span");
      badge.className = `section-match-badge is-${status}`;
      badge.textContent = statusLabels[status] || status;
      const desc = document.createElement("span");
      desc.className = "section-match-desc";
      desc.textContent = text;
      row.append(badge, desc);
      listEl.appendChild(row);
    };
    for (const blk of proposal?.blocks || []) {
      const fromTag = blk.tag ? `[${blk.tag}]` : "(—)";
      const toTag = blk.new_tag ? `[${blk.new_tag}]` : "";
      const secText = blk.section ? ` #${blk.section}` : "";
      const timeText = typeof blk.first_line_seconds === "number" ? ` · ${blk.first_line_seconds.toFixed(1)}s` : "";
      appendRow(blk.status, `${fromTag}${toTag && toTag !== fromTag ? ` → ${toTag}` : ""}${secText}${timeText}`);
    }
    for (const f of proposal?.filled || []) {
      const src = f.copied_from ? ` ← #${f.copied_from}` : "";
      appendRow("filled", `[${f.tag}] #${f.section}${src}`);
    }
  }
  if (applyBtn) {
    applyBtn.onclick = () => {
      modal.hidden = true;
      if (typeof onApply === "function") onApply(proposal?.lyrics || "");
    };
  }
  modal.hidden = false;
  openModal("modal-match-sections");
}
import { renderRefCardVisuals, syncInspireHint, syncStyleChips, openPickSongModal, setMode, setRunningUI, setProgress, pollEvents } from "/composer.js";
import { ensureKbAudio, kbMidiToAbc, engravedScore } from "/audio-tools.js";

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
  window.ABCJS.renderAbc(sheet, engravedScore(abc), {
    responsive: "resize",
    add_classes: true,
    paddingtop: 4,
    paddingbottom: 4,
    paddingleft: 4,
    paddingright: 4,
    staffwidth: 740,
    wrap: { minSpacing: 1.6, maxSpacing: 2.8, preferredMeasuresPerLine: 4 },
    foregroundColor: "currentColor",
    selectionColor: "currentColor",
  });
}

$("btn-sheet-download").onclick = () => {
  const title = ($("sheet-paper-title").textContent || "sheet-music").replace(/[\\/:*?"<>|]/g, "_");
  const svg = $("sheet-paper-notation").querySelector("svg");
  if (svg) {
    const blob = new Blob([svg.outerHTML], { type: "image/svg+xml;charset=utf-8" });
    triggerDownload(blob, `${title}-乐谱.svg`);
    return;
  }
  const abc = $("abc-source").value.trim();
  if (!abc) return;
  const blob = new Blob([abc], { type: "text/plain;charset=utf-8" });
  triggerDownload(blob, `${title}.abc`);
};
let _lastJianpuStandalone = "";
let _lastJianpuVoice = "";
const _jpOpts = { transpose: 0, capo: 0, instrument: "guitar", show_notes: true, show_lyrics: true, show_bars: true };
async function drawJianpuView(voice = _lastJianpuVoice) {
  const host = $("jianpu-paper-notation");
  const titleEl = $("jianpu-paper-title");
  const metaEl = $("jianpu-paper-meta");
  const sel = $("jianpu-voice-select");
  if (!host) return;
  const abc = ($("abc-source")?.value || "").trim();
  const title = ($("sheet-paper-title")?.textContent || "未命名作品").trim();
  if (titleEl) titleEl.textContent = title;
  if (!abc) {
    host.innerHTML = `<div class="jp-empty">${t("score.jianpuEmpty")}</div>`;
    if (metaEl) metaEl.textContent = "";
    _lastJianpuStandalone = "";
    return;
  }
  const lyrics = state.activeDetail?.options?.lyrics || state.activeDetail?.input?.lyrics || "";
  try {
    const res = await api("/api/studio/score/jianpu", { abc, title, voice, lyrics, ..._jpOpts });
    _lastJianpuStandalone = res?.standalone_html || "";
    _lastJianpuVoice = res?.voice || "";
    host.innerHTML = res?.html || `<div class="jp-empty">${t("score.jianpuEmpty")}</div>`;
    if (metaEl) {
      metaEl.textContent = [
        res?.key_label,
        res?.meter,
        res?.bpm ? `♩ = ${res.bpm}` : "",
        _jpOpts.capo > 0 ? `Capo ${_jpOpts.capo}` : "",
      ].filter(Boolean).join("  ·  ");
    }
    if (sel && Array.isArray(res?.voices)) {
      sel.innerHTML = "";
      for (const v of res.voices) {
        const opt = document.createElement("option");
        opt.value = v.id;
        opt.textContent = v.label || v.id;
        opt.selected = v.id === res.voice;
        sel.appendChild(opt);
      }
      sel.disabled = res.voices.length <= 1;
    }
  } catch (err) {
    host.innerHTML = `<div class="jp-empty">${err?.message || t("score.jianpuEmpty")}</div>`;
  }
}

function _syncJpStepper(valId, value, signed) {
  const el = $(valId);
  if (el) el.textContent = signed && value > 0 ? `+${value}` : String(value);
}
if ($("jianpu-voice-select")) {
  $("jianpu-voice-select").onchange = () => {
    drawJianpuView($("jianpu-voice-select").value || "");
  };
}
if ($("btn-jp-tr-dec")) $("btn-jp-tr-dec").onclick = () => { _jpOpts.transpose = Math.max(-12, _jpOpts.transpose - 1); _syncJpStepper("jp-tr-val", _jpOpts.transpose, true); drawJianpuView(); };
if ($("btn-jp-tr-inc")) $("btn-jp-tr-inc").onclick = () => { _jpOpts.transpose = Math.min(12, _jpOpts.transpose + 1); _syncJpStepper("jp-tr-val", _jpOpts.transpose, true); drawJianpuView(); };
if ($("btn-jp-capo-dec")) $("btn-jp-capo-dec").onclick = () => { _jpOpts.capo = Math.max(0, _jpOpts.capo - 1); _syncJpStepper("jp-capo-val", _jpOpts.capo, false); drawJianpuView(); };
if ($("btn-jp-capo-inc")) $("btn-jp-capo-inc").onclick = () => { _jpOpts.capo = Math.min(12, _jpOpts.capo + 1); _syncJpStepper("jp-capo-val", _jpOpts.capo, false); drawJianpuView(); };
if ($("jianpu-instrument-select")) $("jianpu-instrument-select").onchange = (e) => { _jpOpts.instrument = e.target.value === "ukulele" ? "ukulele" : "guitar"; drawJianpuView(); };
if ($("jianpu-show-notes")) $("jianpu-show-notes").onchange = (e) => { _jpOpts.show_notes = !!e.target.checked; drawJianpuView(); };
if ($("jianpu-show-lyrics")) $("jianpu-show-lyrics").onchange = (e) => { _jpOpts.show_lyrics = !!e.target.checked; drawJianpuView(); };
if ($("jianpu-show-bars")) $("jianpu-show-bars").onchange = (e) => { _jpOpts.show_bars = !!e.target.checked; drawJianpuView(); };
if ($("btn-jianpu-print")) {
  $("btn-jianpu-print").onclick = async () => {
    if (!_lastJianpuStandalone) await drawJianpuView(_lastJianpuVoice);
    if (!_lastJianpuStandalone) return;
    const win = window.open("", "_blank");
    if (win) {
      win.document.open();
      win.document.write(_lastJianpuStandalone);
      win.document.close();
      win.focus();
      setTimeout(() => win.print(), 250);
    } else {
      const title = ($("sheet-paper-title").textContent || "sheet-music").replace(/[\\/:*?"<>|]/g, "_");
      triggerDownload(new Blob([_lastJianpuStandalone], { type: "text/html;charset=utf-8" }), `${title}-简谱.html`);
    }
  };
}
if ($("btn-sheet-download-jianpu")) {
  $("btn-sheet-download-jianpu").onclick = async () => {
    const title = ($("sheet-paper-title").textContent || "sheet-music").replace(/[\\/:*?"<>|]/g, "_");
    const abc = ($("abc-source")?.value || "").trim();
    if (!abc) return;
    try {
      const lyrics = state.activeDetail?.options?.lyrics || state.activeDetail?.input?.lyrics || "";
      const res = await api("/api/studio/score/jianpu", { abc, title, voice: _lastJianpuVoice, lyrics });
      if (!res?.standalone_html) return;
      _lastJianpuStandalone = res.standalone_html;
      triggerDownload(new Blob([res.standalone_html], { type: "text/html;charset=utf-8" }), `${title}-简谱.html`);
    } catch (err) {
      showError(err?.message || String(err));
    }
  };
}
if ($("btn-sheet-download-midi")) {
  $("btn-sheet-download-midi").onclick = async () => {
    const title = ($("sheet-paper-title").textContent || "sheet-music").replace(/[\\/:*?"<>|]/g, "_");
    const abc = ($("abc-source")?.value || "").trim();
    if (!abc) return;
    try {
      const resp = await fetch("/api/studio/score/midi", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ abc, title }),
      });
      if (!resp.ok) {
        let msg = `MIDI 导出失败 (${resp.status})`;
        try { msg = (await resp.json()).error || msg; } catch {}
        throw new Error(msg);
      }
      triggerDownload(await resp.blob(), `${title}.mid`);
    } catch (err) {
      showError(err?.message || String(err));
    }
  };
}

if ($("btn-sheet-download-abc")) {
  $("btn-sheet-download-abc").onclick = () => {
    const title = ($("sheet-paper-title").textContent || "sheet-music").replace(/[\\/:*?"<>|]/g, "_");
    const abc = $("abc-source").value.trim();
    if (!abc) return;
    triggerDownload(new Blob([abc], { type: "text/plain;charset=utf-8" }), `${title}.abc`);
  };
}

let scoreMelodyEditor = null;
let scoreModalMode = "detail"; // "detail" | "ref"

function commitRefScoreEdit(newAbc, model) {
  if (!state.reference) return;
  state.reference.abc = newAbc;
  state.reference.melodyEdited = true;
  const bpm = model?.bpm || (newAbc.match(/^Q:\s*(?:\d+\/\d+=)?(\d+)/m)?.[1] ?? "");
  const meter = model?.meter || (newAbc.match(/^M:\s*(\d+\/\d+)/m)?.[1] ?? "");
  const sec = Math.round(state.reference.seconds || 0);
  const meta = [bpm ? `${bpm} BPM` : "", meter].filter(Boolean).join(" · ");
  $("ref-status").textContent = `已编辑旋律${meta ? ` (${meta})` : ""}${sec ? ` · ${sec}s` : ""}`;
  renderRefCardVisuals(state.reference);
}

function getScoreMelodyEditor() {
  if (!scoreMelodyEditor) {
    scoreMelodyEditor = new MelodyEditor($("score-melody-host"), {
      embedded: true,
      onChange: (newAbc) => {
        $("abc-source").value = newAbc;
        syncScoreMeterBanner(newAbc);
      },
      onDone: (newAbc, model) => {
        $("abc-source").value = newAbc;
        syncScoreMeterBanner(newAbc);
        getScoreEngine().update(newAbc, true, true);
        if (scoreModalMode === "ref") {
          commitRefScoreEdit(newAbc, model);
          closeAllModals();
          return;
        }
        if (scoreView === "sheet") drawSheetView();
      },
    });
  }
  return scoreMelodyEditor;
}

function openRefScoreModal(abc, title) {
  scoreModalMode = "ref";
  openModal("modal-score");
  if ($("score-modal-title")) $("score-modal-title").textContent = title || "编辑旋律";
  $("abc-source").value = abc || "";
  const eng = getScoreEngine();
  if (abc) eng.update(abc, true);
  else eng.reset();
  syncScoreMeterBanner($("abc-source").value);
  setScoreView("roll");
}

$("btn-ref-edit-melody").onclick = () => {
  const ref = state.reference;
  if (!ref || ref.direct || !ref.abc) return;
  openRefScoreModal(ref.abc, ref.title || "编辑旋律");
};

function setScoreView(v) {
  scoreView = v;
  document.querySelectorAll("[data-sview]").forEach((b) => b.classList.toggle("active", b.dataset.sview === v));
  $("roll-view").hidden = v !== "roll";
  $("sheet-view").hidden = v !== "sheet";
  if ($("jianpu-view")) $("jianpu-view").hidden = v !== "jianpu";
  $("source-view").hidden = v !== "source";
  if ($("score-export-menu")) $("score-export-menu").hidden = true;
  if (v === "roll") {
    const ed = getScoreMelodyEditor();
    const title = $("score-modal-title")?.textContent || $("sheet-paper-title")?.textContent || "查看乐谱";
    ed.loadAbc($("abc-source").value || "", title);
    requestAnimationFrame(() => ed.resize());
  } else if (scoreMelodyEditor) {
    scoreMelodyEditor.stop();
  }
  if (v === "sheet") drawSheetView();
  if (v === "jianpu") drawJianpuView(_lastJianpuVoice);
}
document.querySelectorAll("[data-sview]").forEach((b) => { b.onclick = () => setScoreView(b.dataset.sview); });
if ($("btn-score-export-toggle") && $("score-export-menu")) {
  $("btn-score-export-toggle").onclick = (e) => {
    e.stopPropagation();
    $("score-export-menu").hidden = !$("score-export-menu").hidden;
  };
  $("score-export-menu").addEventListener("click", () => { $("score-export-menu").hidden = true; });
  document.addEventListener("click", () => { if ($("score-export-menu")) $("score-export-menu").hidden = true; });
}

$("btn-score-full").onclick = () => {
  $("score-modal-card").classList.toggle("fullscreen");
  if (scoreView === "roll" && scoreMelodyEditor) setTimeout(() => scoreMelodyEditor.resize(), 40);
};

if ($("btn-score-play")) $("btn-score-play").onclick = () => {
  if (scoreView === "roll") {
    getScoreMelodyEditor().togglePlay();
    return;
  }
  getScoreEngine().toggle().catch((err) => showError(err.message));
};
if ($("seek-score")) $("seek-score").oninput = (e) => {
  getScoreEngine().seek(Number(e.target.value));
};

$("btn-score-open").onclick = async () => {
  if (!state.activeId) return;
  scoreModalMode = "detail";
  openModal("modal-score");
  if ($("score-modal-title")) $("score-modal-title").textContent = state.activeDetail?.title || t("ui.h300");
  setScoreView("roll");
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
  syncScoreMeterBanner($("abc-source").value);
  if (scoreView === "roll") {
    const ed = getScoreMelodyEditor();
    ed.loadAbc($("abc-source").value || "", state.activeDetail?.title || $("sheet-paper-title")?.textContent || "查看乐谱");
    requestAnimationFrame(() => ed.resize());
  }
  if (scoreView === "sheet") drawSheetView();
  if (scoreView === "jianpu") drawJianpuView(_lastJianpuVoice);
};
if ($("btn-apply-abc")) $("btn-apply-abc").onclick = () => {
  const abc = $("abc-source").value;
  syncScoreMeterBanner(abc);
  getScoreEngine().update(abc, true, true);
  if (scoreModalMode === "ref") {
    commitRefScoreEdit(abc);
    closeAllModals();
    return;
  }
  if (scoreView === "roll") getScoreMelodyEditor().loadAbc(abc, $("score-modal-title")?.textContent || "");
  if (scoreView === "sheet") drawSheetView();
  if (scoreView === "jianpu") drawJianpuView(_lastJianpuVoice);
};
if ($("abc-source")) {
  $("abc-source").addEventListener("input", () => syncScoreMeterBanner($("abc-source").value));
}
if ($("btn-score-normalize-meter")) {
  $("btn-score-normalize-meter").onclick = () => {
    const res = normalizeAbcMeters($("abc-source").value);
    if (!res.changed) return;
    $("abc-source").value = res.abc;
    getScoreEngine().update(res.abc, true, true);
    if (scoreView === "roll") getScoreMelodyEditor().loadAbc(res.abc, $("sheet-paper-title")?.textContent || "");
    if (scoreView === "sheet") drawSheetView();
    if (scoreView === "jianpu") drawJianpuView(_lastJianpuVoice);
    syncScoreMeterBanner(res.abc);
    if (state.reference && !state.reference.direct && state.reference.id === state.activeId) {
      state.reference.abc = res.abc;
      renderRefCardVisuals(state.reference);
    }
    toast(t("score.meterNormalized", { main: res.mainMeter, count: res.changed }), "ok");
  };
}
if ($("btn-score-fix-problem")) {
  $("btn-score-fix-problem").onclick = async () => {
    const prob = _activeScoreProblem;
    const abc = $("abc-source")?.value || "";
    if (!prob || !prob.fixable || !abc) return;
    try {
      const res = await fixAbcScore(abc, prob.code);
      if (!res?.abc) return;
      $("abc-source").value = res.abc;
      getScoreEngine().update(res.abc, true, true);
      if (scoreView === "roll") getScoreMelodyEditor().loadAbc(res.abc, $("sheet-paper-title")?.textContent || "");
      if (scoreView === "sheet") drawSheetView();
      if (scoreView === "jianpu") drawJianpuView(_lastJianpuVoice);
      syncScoreMeterBanner(res.abc);
      if (state.reference && !state.reference.direct && state.reference.id === state.activeId) {
        state.reference.abc = res.abc;
        renderRefCardVisuals(state.reference);
      }
      const msg = prob.code === "header_missing"
        ? t("score.fixedHeader", { fields: (res.added || []).join(" ") })
        : t("score.fixedColons", { count: res.removed || 0 });
      toast(msg, "ok");
    } catch (err) {
      showError(err.message);
    }
  };
}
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

function syncMediaThemeWidth(el) {
  if (!el) return;
  const text = el.value || el.placeholder || "";
  const w = Array.from(text).reduce((sum, ch) => sum + (/[^\x00-\xff]/.test(ch) ? 1.02 : 0.6), 0);
  el.style.width = `${Math.max(2.5, w + 0.15).toFixed(2)}em`;
}

export function openMediaSongModal() {
  mediaThemeIdx = (mediaThemeIdx + 1) % MEDIA_THEMES.length;
  const themeEl = $("media-theme-word");
  if (themeEl) {
    themeEl.value = tr(MEDIA_THEMES[mediaThemeIdx]);
    syncMediaThemeWidth(themeEl);
  }
  if ($("media-upload-status")) $("media-upload-status").textContent = "把视频或图片拖到这里";
  $("media-upload-dropzone")?.classList.remove("loading");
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
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error(t("score.err.readImage", { name: file.name }))); };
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
    v.onerror = () => { URL.revokeObjectURL(url); reject(new Error(t("score.err.readVideo", { name: file.name }))); };
    v.src = url;
  });
}

async function handleMediaUploadFiles(fileList) {
  const files = Array.from(fileList || []).slice(0, 4);
  if (!files.length) return;
  const dz = $("media-upload-dropzone");
  const statusEl = $("media-upload-status");
  try {
    showError("");
    dz?.classList.add("loading");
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
      hint: ($("media-theme-word")?.value || "").trim(),
      targetModel: activeModel(),
    });
    closeAllModals();
    if (state.mode === "inspire" && $("inspire-prompt")) {
      $("inspire-prompt").value = res.prompt || `${res.title ? `《${res.title}》：` : ""}${res.caption || ""}`;
      syncInspireHint();
    }
    applyLlmExpansion(res, { overwriteCaption: true });
    if (state.mode !== "inspire") $("caption")?.focus();
    else $("inspire-prompt")?.focus();
  } catch (err) {
    if (statusEl) statusEl.textContent = "把视频或图片拖到这里";
    showError(err.message);
  } finally {
    dz?.classList.remove("loading");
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
if ($("media-theme-word")) {
  const themeInput = $("media-theme-word");
  syncMediaThemeWidth(themeInput);
  themeInput.addEventListener("input", () => syncMediaThemeWidth(themeInput));
  // Empty theme reads as broken UI; fall back to the current preset on blur.
  themeInput.addEventListener("blur", () => {
    if (!themeInput.value.trim()) themeInput.value = tr(MEDIA_THEMES[mediaThemeIdx]);
    syncMediaThemeWidth(themeInput);
  });
  themeInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); themeInput.blur(); }
  });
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

export function renderMashupChips() {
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

export async function applyMashupSelection(picked) {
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

// --- Inline Songwriting Assistant (Chords -> ABC & MelodyEditor, online parity) ---
const CHORD_NOTES = {
  C: [60, 64, 67], Cm: [60, 63, 67], Cmaj7: [60, 64, 67, 71], Cm7: [60, 63, 67, 70], C7: [60, 64, 67, 70], Cadd9: [60, 64, 67, 74], Csus4: [60, 65, 67],
  "C#m": [61, 64, 68], "C#m7": [61, 64, 68, 71],
  D: [62, 66, 69], Dm: [62, 65, 69], Dmaj7: [62, 66, 69, 73], Dm7: [62, 65, 69, 72], D7: [62, 66, 69, 72], Dadd9: [62, 66, 69, 76], Dsus2: [62, 64, 69],
  Eb: [63, 67, 70], Ebmaj7: [63, 67, 70, 74],
  E: [64, 68, 71], Em: [64, 67, 71], Emaj7: [64, 68, 71, 75], Em7: [64, 67, 71, 74], E7: [64, 68, 71, 74],
  F: [65, 69, 72], Fm: [65, 68, 72], Fmaj7: [65, 69, 72, 76], Fm7: [65, 68, 72, 75], F7: [65, 69, 72, 75],
  "F#m": [66, 69, 73], "F#m7": [66, 69, 73, 76],
  G: [67, 71, 74], Gm: [67, 70, 74], Gmaj7: [67, 71, 74, 78], Gm7: [67, 70, 74, 77], G7: [67, 71, 74, 77], Gadd9: [67, 71, 74, 79], Gsus4: [67, 72, 74],
  Ab: [68, 72, 75], Abmaj7: [68, 72, 75, 79],
  A: [69, 73, 76], Am: [69, 72, 76], Amaj7: [69, 73, 76, 80], Am7: [69, 72, 76, 79], A7: [69, 73, 76, 79], Asus2: [69, 71, 76],
  Bb: [70, 74, 77], Bbmaj7: [70, 74, 77, 81],
  B: [71, 75, 78], Bm: [71, 74, 78], Bm7: [71, 74, 78, 81], B7: [71, 75, 78, 81], Bdim: [71, 74, 77],
};
const SW_POOLS = {
  simple: [["C", "G", "Am", "F"], ["G", "D", "Em", "C"], ["D", "A", "Bm", "G"]],
  energetic: [["Am", "F", "C", "G"], ["Em", "C", "G", "D"], ["A", "E", "F#m", "D"]],
  cinematic: [["Dm", "Bb", "F", "C"], ["Am", "Fmaj7", "C", "G"], ["Em", "Cmaj7", "G", "D"]],
  uplifting: [["D", "A", "Bm", "G"], ["C", "G", "Am", "F"], ["F", "C", "Dm", "Bb"]],
  retro: [["C", "Am", "F", "G"], ["Fmaj7", "G7", "Em7", "Am7"], ["G", "Em", "C", "D7"]],
  campfire: [["G", "Em", "C", "D"], ["C", "Am", "F", "G"], ["D", "Bm", "G", "A"]],
  calm: [["Dmaj7", "Em7", "F#m7", "Gmaj7"], ["Fmaj7", "Cmaj7", "Dm7", "G7"], ["Cmaj7", "Am7", "Fmaj7", "Gmaj7"]],
  epic: [["Am", "F", "G", "Em"], ["Dm", "Bb", "C", "Am"], ["Em", "C", "D", "Bm"]],
  dark: [["Am", "Fm", "C", "E7"], ["Dm", "Gm", "Bb", "A7"], ["Em", "C", "Am", "B7"]],
  lofi: [["Fmaj7", "Em7", "Dm7", "Cmaj7"], ["Dm7", "G7", "Cmaj7", "Am7"], ["Am7", "Dm7", "G7", "Cmaj7"]],
  romantic: [["Cmaj7", "Am7", "Fmaj7", "G7"], ["Fmaj7", "G", "Em7", "Am7"], ["Dmaj7", "Bm7", "Em7", "A7"]],
  dreamy: [["Dmaj7", "Gmaj7", "Em7", "A7"], ["Cmaj7", "Fmaj7", "Ebmaj7", "Abmaj7"], ["Amaj7", "Dmaj7", "C#m7", "F#m7"]],
  bittersweet: [["Am7", "Fmaj7", "Cmaj7", "G"], ["F#m7", "Dmaj7", "A", "E"], ["Em7", "Cmaj7", "G", "D"]],
  coastal: [["G", "Dadd9", "Em7", "Cadd9"], ["Dmaj7", "Gmaj7", "Bm7", "Asus2"], ["F", "C", "G", "Am"]],
  sunday: [["Dmaj7", "Em7", "F#m7", "Gmaj7"], ["Gmaj7", "Am7", "Bm7", "Cmaj7"], ["Cmaj7", "Dm7", "Em7", "Fmaj7"]],
};
const SW_BOLDNESS_MAX = 30;
const swState = {
  mood: "",
  bars: 4,
  boldness: 9,
  chords: ["Dmaj7", "Em7", "F#m7", "Gmaj7"],
  locked: new Set(),
  playing: false,
  playTimers: [],
  activeIdx: -1,
  pickerIdx: -1,
};
const ALL_CHORD_NAMES = Object.keys(CHORD_NOTES);

function upgradeChordByBoldness(ch, boldness) {
  if (boldness <= 8) {
    return ch.replace(/maj7|add9|sus2|sus4|7$/g, "");
  }
  if (boldness >= 22) {
    const extMap = { C: "Cmaj7", Dm: "Dm7", Em: "Em7", F: "Fmaj7", G: "Gmaj7", Am: "Am7", D: "Dmaj7", A: "Amaj7", E: "Emaj7", Bm: "Bm7", "F#m": "F#m7", "C#m": "C#m7" };
    if (extMap[ch] && Math.random() > 0.25) return extMap[ch];
    if (Math.random() > 0.72) {
      const spicy = ["Ebmaj7", "Abmaj7", "Bbmaj7", "Fm7", "Gm7", "Cm7", "A7", "B7", "E7", "Dadd9", "Gadd9"];
      return spicy[Math.floor(Math.random() * spicy.length)];
    }
  } else if (boldness >= 13 && !ch.includes("7") && Math.random() > 0.5) {
    const cand = CHORD_NOTES[`${ch}maj7`] ? `${ch}maj7` : `${ch}7`;
    if (CHORD_NOTES[cand]) return cand;
  }
  return CHORD_NOTES[ch] ? ch : "C";
}

function stopSwPlayback() {
  swState.playTimers.forEach((id) => clearTimeout(id));
  swState.playTimers = [];
  swState.playing = false;
  swState.activeIdx = -1;
  syncSwPlayBtn();
  document.querySelectorAll("#sw-chord-slots .sw-chord-card.playing").forEach((el) => el.classList.remove("playing"));
}

function syncSwPlayBtn() {
  const btn = $("btn-sw-play");
  const icon = $("sw-play-icon");
  if (!btn || !icon) return;
  btn.classList.toggle("playing", swState.playing);
  const label = t(swState.playing ? "sw.stopTitle" : "sw.playTitle");
  btn.title = label;
  btn.setAttribute("aria-label", label);
  icon.innerHTML = swState.playing
    ? '<rect x="6.5" y="6.5" width="11" height="11" rx="2"/>'
    : '<path d="M7 5.5v13a1 1 0 0 0 1.5.86l11-6.5a1 1 0 0 0 0-1.72l-11-6.5A1 1 0 0 0 7 5.5Z"/>';
}

function closeSwChordPopover() {
  swState.pickerIdx = -1;
  const pop = $("sw-chord-popover");
  if (pop) pop.hidden = true;
}

function openSwChordPopover(idx, anchorEl) {
  const pop = $("sw-chord-popover");
  const panel = $("sw-panel");
  if (!pop || !panel) return;
  if (swState.pickerIdx === idx && !pop.hidden) {
    closeSwChordPopover();
    return;
  }
  swState.pickerIdx = idx;
  pop.innerHTML = "";
  const grid = document.createElement("div");
  grid.className = "sw-chord-pop-grid";
  ALL_CHORD_NAMES.forEach((name) => {
    const item = document.createElement("button");
    item.type = "button";
    item.className = `sw-chord-pop-item${swState.chords[idx] === name ? " active" : ""}`;
    item.textContent = name;
    item.onclick = (e) => {
      e.stopPropagation();
      swState.chords[idx] = name;
      closeSwChordPopover();
      renderSwChords();
      playSwChord(name, 0, 0.75);
    };
    grid.appendChild(item);
  });
  pop.appendChild(grid);
  pop.hidden = false;
  const pr = panel.getBoundingClientRect();
  const ar = anchorEl.getBoundingClientRect();
  const popW = Math.min(320, Math.max(180, pr.width - 24));
  const left = Math.max(12, Math.min(pr.width - popW - 12, ar.left - pr.left + (ar.width - popW) / 2));
  pop.style.left = `${left}px`;
  pop.style.top = `${ar.bottom - pr.top + 6}px`;
}

function pickSwChords() {
  stopSwPlayback();
  closeSwChordPopover();
  const pool = SW_POOLS[swState.mood] || SW_POOLS.calm;
  const base = pool[Math.floor(Math.random() * pool.length)];
  const out = [];
  for (let i = 0; i < swState.bars; i++) {
    if (swState.locked.has(i) && swState.chords[i]) {
      out.push(swState.chords[i]);
      continue;
    }
    const raw = base[i % base.length];
    out.push(upgradeChordByBoldness(raw, swState.boldness));
  }
  swState.chords = out;
  for (const idx of [...swState.locked]) {
    if (idx >= swState.bars) swState.locked.delete(idx);
  }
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
    g.gain.exponentialRampToValueAtTime(0.1, t0 + 0.02);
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

function renderSwBoldnessBar() {
  const bar = $("sw-boldness-bar");
  if (!bar) return;
  if (bar.children.length !== SW_BOLDNESS_MAX) {
    bar.innerHTML = "";
    for (let i = 0; i < SW_BOLDNESS_MAX; i++) {
      const tick = document.createElement("span");
      tick.className = "sw-seg-tick";
      bar.appendChild(tick);
    }
  }
  bar.setAttribute("aria-valuenow", String(swState.boldness));
  Array.from(bar.children).forEach((el, i) => {
    el.classList.toggle("active", i < swState.boldness);
  });
}

function syncSwBarsUI() {
  document.querySelectorAll("#sw-bars-tags .sw-bar-opt").forEach((el) => {
    el.classList.toggle("active", Number(el.dataset.swBars) === swState.bars);
  });
}

function renderSwChords() {
  const wrap = $("sw-chord-slots");
  if (!wrap) return;
  wrap.className = `sw-chord-slots bars-${swState.chords.length <= 2 ? 2 : swState.chords.length <= 4 ? 4 : 8}`;
  wrap.innerHTML = "";
  swState.chords.forEach((ch, idx) => {
    const isLocked = swState.locked.has(idx);
    const card = document.createElement("div");
    card.className = `sw-chord-card${isLocked ? " locked" : ""}${swState.activeIdx === idx ? " playing" : ""}`;
    card.onclick = () => {
      playSwChord(ch);
      card.classList.add("playing");
      setTimeout(() => { if (swState.activeIdx !== idx) card.classList.remove("playing"); }, 420);
    };

    const tools = document.createElement("div");
    tools.className = "sw-chord-tools";

    const lockBtn = document.createElement("button");
    lockBtn.type = "button";
    lockBtn.className = `sw-chord-tool${isLocked ? " active" : ""}`;
    lockBtn.title = t(isLocked ? "sw.unlockTitle" : "sw.lockTitle");
    lockBtn.innerHTML = isLocked
      ? '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>'
      : '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.6-1.6"/></svg>';
    lockBtn.onclick = (e) => {
      e.stopPropagation();
      if (swState.locked.has(idx)) swState.locked.delete(idx);
      else swState.locked.add(idx);
      renderSwChords();
    };
    tools.appendChild(lockBtn);

    if (swState.chords.length > 2) {
      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "sw-chord-tool";
      delBtn.title = t("sw.removeTitle");
      delBtn.innerHTML = '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>';
      delBtn.onclick = (e) => {
        e.stopPropagation();
        swState.chords.splice(idx, 1);
        const nextLocked = new Set();
        swState.locked.forEach((l) => {
          if (l < idx) nextLocked.add(l);
          else if (l > idx) nextLocked.add(l - 1);
        });
        swState.locked = nextLocked;
        swState.bars = swState.chords.length <= 2 ? 2 : swState.chords.length <= 4 ? 4 : 8;
        syncSwBarsUI();
        renderSwChords();
      };
      tools.appendChild(delBtn);
    }

    const nameEl = document.createElement("div");
    nameEl.className = "sw-chord-name";
    nameEl.textContent = ch;

    const caretBtn = document.createElement("button");
    caretBtn.type = "button";
    caretBtn.className = "sw-chord-caret";
    caretBtn.title = t("sw.pickChordTitle");
    caretBtn.innerHTML = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>';
    caretBtn.onclick = (e) => {
      e.stopPropagation();
      openSwChordPopover(idx, card);
    };

    card.append(tools, nameEl, caretBtn);

    if (swState.chords.length < 8 && idx < swState.chords.length - 1) {
      const addBtn = document.createElement("button");
      addBtn.type = "button";
      addBtn.className = "sw-chord-add";
      addBtn.title = t("sw.addChordTitle");
      addBtn.textContent = "+";
      addBtn.onclick = (e) => {
        e.stopPropagation();
        swState.chords.splice(idx + 1, 0, upgradeChordByBoldness("Am", swState.boldness));
        swState.bars = swState.chords.length <= 2 ? 2 : swState.chords.length <= 4 ? 4 : 8;
        syncSwBarsUI();
        renderSwChords();
      };
      card.appendChild(addBtn);
    }

    wrap.appendChild(card);
  });
}

function openSongwritingHelper() {
  const panel = $("sw-panel");
  if (!panel) return;
  const opening = panel.hidden;
  panel.hidden = !opening;
  if ($("quick-bar")) $("quick-bar").hidden = opening;
  if (opening) {
    $("detail-panel")?.classList.remove("open");
    renderSwBoldnessBar();
    syncSwBarsUI();
    renderSwChords();
    syncSwPlayBtn();
  } else {
    stopSwPlayback();
    closeSwChordPopover();
  }
}

function closeSongwritingHelper() {
  const panel = $("sw-panel");
  if (!panel) return;
  stopSwPlayback();
  closeSwChordPopover();
  panel.hidden = true;
  if ($("quick-bar") && state.mode === "create") $("quick-bar").hidden = false;
}

if ($("quick-songwriting")) $("quick-songwriting").onclick = openSongwritingHelper;
if ($("btn-sw-skip")) $("btn-sw-skip").onclick = closeSongwritingHelper;
if ($("btn-sw-close")) $("btn-sw-close").onclick = closeSongwritingHelper;

document.querySelectorAll(".seg-tab[data-mode]").forEach((btn) => {
  btn.addEventListener("click", () => {
    stopSwPlayback();
    closeSwChordPopover();
  });
});

document.addEventListener("click", (e) => {
  const pop = $("sw-chord-popover");
  if (!pop || pop.hidden) return;
  if (!e.target.closest("#sw-chord-popover") && !e.target.closest(".sw-chord-caret")) {
    closeSwChordPopover();
  }
});

if ($("sw-mood-tags")) {
  $("sw-mood-tags").onclick = (e) => {
    const b = e.target.closest("[data-sw-mood]");
    if (!b) return;
    swState.mood = b.dataset.swMood;
    document.querySelectorAll("#sw-mood-tags .sw-mood-pill").forEach((el) => el.classList.toggle("active", el === b));
    pickSwChords();
  };
}
if ($("btn-sw-refresh")) $("btn-sw-refresh").onclick = pickSwChords;
if ($("sw-bars-tags")) {
  $("sw-bars-tags").onclick = (e) => {
    const b = e.target.closest("[data-sw-bars]");
    if (!b) return;
    swState.bars = Number(b.dataset.swBars) || 4;
    syncSwBarsUI();
    pickSwChords();
  };
}

if ($("sw-boldness-bar")) {
  const bar = $("sw-boldness-bar");
  let dragging = false;
  const setFromClientX = (clientX) => {
    const rect = bar.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    const next = Math.round(ratio * SW_BOLDNESS_MAX);
    if (next !== swState.boldness) {
      swState.boldness = next;
      renderSwBoldnessBar();
    }
  };
  bar.onpointerdown = (e) => {
    dragging = true;
    bar.setPointerCapture?.(e.pointerId);
    setFromClientX(e.clientX);
  };
  bar.onpointermove = (e) => {
    if (dragging) setFromClientX(e.clientX);
  };
  bar.onpointerup = () => {
    if (!dragging) return;
    dragging = false;
    pickSwChords();
  };
  bar.onpointercancel = () => { dragging = false; };
  bar.onkeydown = (e) => {
    if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
      e.preventDefault();
      swState.boldness = Math.max(0, swState.boldness - 1);
      renderSwBoldnessBar();
      pickSwChords();
    } else if (e.key === "ArrowRight" || e.key === "ArrowUp") {
      e.preventDefault();
      swState.boldness = Math.min(SW_BOLDNESS_MAX, swState.boldness + 1);
      renderSwBoldnessBar();
      pickSwChords();
    }
  };
}

if ($("btn-sw-shuffle")) $("btn-sw-shuffle").onclick = pickSwChords;
if ($("btn-sw-play")) {
  $("btn-sw-play").onclick = () => {
    if (swState.playing) {
      stopSwPlayback();
      return;
    }
    swState.playing = true;
    syncSwPlayBtn();
    const stepMs = 820;
    swState.chords.forEach((ch, i) => {
      playSwChord(ch, (i * stepMs) / 1000, 0.76);
      const tId = setTimeout(() => {
        swState.activeIdx = i;
        document.querySelectorAll("#sw-chord-slots .sw-chord-card").forEach((el, idx) => {
          el.classList.toggle("playing", idx === i);
        });
      }, i * stepMs);
      swState.playTimers.push(tId);
    });
    const endId = setTimeout(() => stopSwPlayback(), swState.chords.length * stepMs + 80);
    swState.playTimers.push(endId);
  };
}
function applySwChordsToRef(openEditor = false) {
  const abc = swChordsToAbc();
  closeSongwritingHelper();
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
  $("ref-status").textContent = t("score.swChordsReady", { bars: swState.bars });
  $("ref-shift-row").hidden = false;
  renderMashupChips();
  renderRefCardVisuals(state.reference);
  if (openEditor) {
    openRefScoreModal(abc, state.reference.title);
  }
}
if ($("btn-sw-melody")) $("btn-sw-melody").onclick = () => applySwChordsToRef(true);

export function openScoreUploadModal() {
  openModal("modal-score-upload");
}

export async function handleScoreUploadFile(file) {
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

if ($("btn-import-abc")) $("btn-import-abc").onclick = () => $("abc-import-file")?.click();
if ($("abc-import-file")) $("abc-import-file").onchange = async (e) => {
  const f = e.target.files?.[0];
  e.target.value = "";
  if (!f) return;
  try {
    const txt = await parseScoreFileToAbc(f);
    $("abc-source").value = txt;
    syncScoreMeterBanner(txt);
    getScoreEngine().update(txt, true, true);
    if (scoreView === "roll") getScoreMelodyEditor().loadAbc(txt, f.name);
    if (scoreView === "sheet") drawSheetView();
  } catch (err) {
    showError(err.message);
  }
};
if ($("btn-score-audio")) $("btn-score-audio").onclick = async () => {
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
if ($("btn-score-retake")) $("btn-score-retake").onclick = async () => {
  if (!state.activeId) return;
  try {
    const prefix = getScoreEngine().retakePrefix();
    closeAllModals();
    setRunningUI(true);
    setProgress("正在按乐谱重绘...", null, null, "");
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

onModalClose(() => { scoreMelodyEditor?.stop(); });
