import { Score } from "/score.js";
import { t } from "/i18n.js";
import { MelodyEditor } from "/melody-editor.js";
import { parseMidiToAbc, parseMusicXmlToAbc } from "/score-import.js";
import { triggerDownload } from "/core.js";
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
import { $, fmtTime, showError, state, fmtMeter, closeAllModals, onModalClose, openModal, api, SVG_PAUSE, SVG_PLAY } from "/core.js";
import { renderRefCardVisuals, syncInspireHint, syncStyleChips, openPickSongModal, setMode, setRunningUI, pollEvents } from "/composer.js";
import { ensureKbAudio, kbMidiToAbc } from "/audio-tools.js";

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
    triggerDownload(blob, `${title}-乐谱.svg`);
    return;
  }
  const abc = $("abc-source").value.trim();
  if (!abc) return;
  const blob = new Blob([abc], { type: "text/plain;charset=utf-8" });
  triggerDownload(blob, `${title}.abc`);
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

export function openMediaSongModal() {
  mediaThemeIdx = (mediaThemeIdx + 1) % MEDIA_THEMES.length;
  if ($("media-theme-word")) $("media-theme-word").textContent = MEDIA_THEMES[mediaThemeIdx];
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
  $("ref-status").textContent = t("score.swChordsReady", { bars: swState.bars });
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

export function openScoreUploadModal() {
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

onModalClose(() => { refMelodyEditor?.stop(); scoreMelodyEditor?.stop(); });
