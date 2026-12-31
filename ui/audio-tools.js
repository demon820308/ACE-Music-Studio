import { $, fmtTime, SVG_PAUSE, SVG_PLAY, audio, showError, openModal, api, closeModal, closeAllModals, onModalClose, state, triggerDownload, toast } from "/core.js";
import { t } from "/i18n.js";
import { uploadAudioFile, setMode, renderRefCardVisuals, syncInspireHint, runStudioTask } from "/composer.js";
import { openStudioTracks, sendAudioUrlAsCoverRef } from "/studio-tracks.js";
import { loadLibrary } from "/library.js";
import { openDetail } from "/player-detail.js";

const mixBackState = { previewUrl: null, instId: "", busy: false };
let mixBackPanelEl = null;

function ensureMixBackPanel() {
  if (mixBackPanelEl) return mixBackPanelEl;
  const body = document.querySelector("#modal-stems .stems-body");
  if (!body) return null;
  mixBackPanelEl = document.createElement("div");
  mixBackPanelEl.id = "mixback-panel";
  mixBackPanelEl.style.cssText = "margin-top:12px;padding:12px;border-radius:10px;background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.08);display:flex;flex-direction:column;gap:8px;";
  mixBackPanelEl.innerHTML = `
    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
      <strong style="font-size:13px;" id="mixback-title"></strong>
      <span class="muted" style="font-size:11px;" id="mixback-hint"></span>
    </div>
    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
      <label for="mixback-inst-select" class="muted" style="font-size:12px;" id="mixback-inst-label"></label>
      <select id="mixback-inst-select" style="flex:1;min-width:180px;padding:5px 8px;border-radius:6px;background:var(--bg-dark,#101010);color:var(--text,#ffffff);color-scheme:dark;border:1px solid rgba(255,255,255,0.12);font-size:12px;"></select>
    </div>
    <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;font-size:12px;">
      <label style="display:flex;align-items:center;gap:6px;">
        <span id="mixback-vocal-db-label" class="muted"></span>
        <input id="mixback-vocal-db" type="range" min="-12" max="6" step="0.5" value="0" style="width:90px;">
        <span id="mixback-vocal-db-val" style="min-width:44px;font-variant-numeric:tabular-nums;">0.0 dB</span>
      </label>
      <label style="display:flex;align-items:center;gap:6px;">
        <span id="mixback-inst-db-label" class="muted"></span>
        <input id="mixback-inst-db" type="range" min="-12" max="6" step="0.5" value="0" style="width:90px;">
        <span id="mixback-inst-db-val" style="min-width:44px;font-variant-numeric:tabular-nums;">0.0 dB</span>
      </label>
      <label style="display:flex;align-items:center;gap:6px;">
        <span id="mixback-offset-label" class="muted"></span>
        <input id="mixback-offset-ms" type="number" min="-2000" max="2000" step="10" value="0" style="width:74px;padding:3px 6px;border-radius:6px;background:rgba(0,0,0,0.28);color:inherit;border:1px solid rgba(255,255,255,0.12);font-size:12px;">
      </label>
    </div>
    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
      <button type="button" class="pill-btn sm" id="btn-mixback-preview"></button>
      <button type="button" class="pill-btn sm" id="btn-mixback-save" hidden></button>
      <span id="mixback-status" class="muted" style="font-size:12px;"></span>
    </div>
    <audio id="mixback-audio" controls hidden style="width:100%;height:34px;"></audio>
  `;
  body.appendChild(mixBackPanelEl);

  const fmtDb = (v) => `${Number(v) > 0 ? "+" : ""}${Number(v).toFixed(1)} dB`;
  mixBackPanelEl.querySelector("#mixback-vocal-db").oninput = (e) => {
    $("mixback-vocal-db-val").textContent = fmtDb(e.target.value);
  };
  mixBackPanelEl.querySelector("#mixback-inst-db").oninput = (e) => {
    $("mixback-inst-db-val").textContent = fmtDb(e.target.value);
  };
  mixBackPanelEl.querySelector("#btn-mixback-preview").onclick = onMixBackPreview;
  mixBackPanelEl.querySelector("#btn-mixback-save").onclick = onMixBackSave;
  return mixBackPanelEl;
}

function refreshMixBackPanel(song) {
  const el = ensureMixBackPanel();
  if (!el) return;
  mixBackState.previewUrl = null;
  mixBackState.busy = false;
  $("mixback-title").textContent = t("mixback.title");
  $("mixback-hint").textContent = t("mixback.hint");
  $("mixback-inst-label").textContent = t("mixback.instLabel");
  $("mixback-vocal-db-label").textContent = t("mixback.vocalDb");
  $("mixback-inst-db-label").textContent = t("mixback.instDb");
  $("mixback-offset-label").textContent = t("mixback.offsetMs");
  $("btn-mixback-preview").textContent = t("mixback.previewBtn");
  $("btn-mixback-preview").disabled = false;
  $("btn-mixback-save").textContent = t("mixback.saveBtn");
  $("btn-mixback-save").disabled = false;
  $("btn-mixback-save").hidden = true;
  $("mixback-status").textContent = "";
  const audioEl = $("mixback-audio");
  audioEl.pause();
  audioEl.removeAttribute("src");
  audioEl.hidden = true;

  const sel = $("mixback-inst-select");
  const sessions = Array.isArray(state.sessions) ? state.sessions.filter((s) => s?.id) : [];
  sel.innerHTML = "";
  const ph = document.createElement("option");
  ph.value = "";
  ph.textContent = t("mixback.instPlaceholder");
  sel.appendChild(ph);
  for (const s of sessions) {
    const opt = document.createElement("option");
    opt.value = s.id;
    opt.textContent = s.title || s.id;
    sel.appendChild(opt);
  }
  const refId = song?.reference_id || (state.activeDetail?.song?.id === song?.id ? state.activeDetail?.options?.reference_id : "") || "";
  if (refId && sessions.some((s) => s.id === refId)) {
    sel.value = refId;
  } else {
    const other = sessions.find((s) => s.id !== song?.id);
    if (other) sel.value = other.id;
  }
}

async function onMixBackPreview() {
  const sid = stemsState.song?.id;
  const instId = ($("mixback-inst-select")?.value || "").trim();
  if (!sid || mixBackState.busy) return;
  if (!instId) {
    toast(t("mixback.needInst"), "err");
    return;
  }
  mixBackState.busy = true;
  mixBackState.instId = instId;
  const btn = $("btn-mixback-preview");
  const stEl = $("mixback-status");
  btn.disabled = true;
  btn.textContent = t("mixback.mixingBtn");
  stEl.textContent = "";
  try {
    const res = await runStudioTask("/api/studio/audio/mix-back", {
      vocal_id: sid,
      inst_id: instId,
      vocal_db: Number($("mixback-vocal-db").value) || 0,
      inst_db: Number($("mixback-inst-db").value) || 0,
      offset_ms: Number($("mixback-offset-ms").value) || 0,
    }, {
      fallbackLabel: t("mixback.mixingBtn"),
      onUpdate: (tk) => {
        if (stemsState.song?.id !== sid) return;
        stEl.textContent = tk.label || "";
      },
    });
    if (stemsState.song?.id !== sid || !res?.url) return;
    mixBackState.previewUrl = res.url;
    const audioEl = $("mixback-audio");
    stemsAudio.pause();
    audioEl.src = res.url;
    audioEl.hidden = false;
    $("btn-mixback-save").hidden = false;
    stEl.textContent = `${res.duration ?? ""}s · ${res.limited ? "Limited" : `Peak ${res.peak ?? ""}`}`;
  } catch (err) {
    stEl.textContent = t("mixback.failed", { err: err.message });
  } finally {
    mixBackState.busy = false;
    btn.disabled = false;
    btn.textContent = t("mixback.previewBtn");
  }
}

async function onMixBackSave() {
  const sid = stemsState.song?.id;
  if (!sid || !mixBackState.previewUrl || mixBackState.busy) return;
  mixBackState.busy = true;
  const btn = $("btn-mixback-save");
  btn.disabled = true;
  btn.textContent = t("mixback.savingBtn");
  try {
    const res = await fetch(mixBackState.previewUrl);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const blob = await res.blob();
    const safeTitle = (stemsState.song?.title || sid).replace(/[\\/:*?"<>|]+/g, "_");
    const file = new File([blob], `${safeTitle} (原曲伴奏版).wav`, { type: "audio/wav" });
    closeAllModals();
    const created = await uploadAudioFile(file, false);
    if (created?.id) {
      try {
        await api("/api/studio/clone-metadata", { src_id: sid, dst_id: created.id });
        await loadLibrary();
        await openDetail(created.id, false);
      } catch (metaErr) {
        console.warn("clone-metadata failed:", metaErr);
      }
    }
    toast(t("mixback.saved"));
  } catch (err) {
    toast(err.message, "err");
  } finally {
    mixBackState.busy = false;
    btn.disabled = false;
    btn.textContent = t("mixback.saveBtn");
  }
}

const masterState = { previewUrl: null, busy: false, beforeQc: null, afterQc: null };
let masterPanelEl = null;

function formatQcLine(label, qc) {
  if (!qc) return "";
  const clip = qc.clipping || {};
  const dr = qc.dynamic_range || {};
  const st = qc.stereo || {};
  const art = qc.artifacts || {};
  const issues = Array.isArray(qc.issues) && qc.issues.length
    ? qc.issues.map((k) => t(`master.issue.${k}`)).join(" · ")
    : t("master.qcClean");
  const clipTxt = clip.clipped_samples > 0 ? t("master.qcClipping", { n: clip.clipped_samples }) : "0 clip";
  return `${label}: ${dr.integrated_lufs} LUFS · TP ${clip.true_peak_db} dBTP · ${clipTxt} · Crest ${dr.crest_factor_db} dB · LRA ${dr.loudness_range_lu} LU · PLR ${dr.plr_db} dB · Corr ${st.correlation} (M/S ${st.mid_side_ratio_db} dB) · Q=${art.score} (Met ${art.metallic}/Cut ${art.word_cuts}/Noise ${art.noise}) [${issues}]`;
}

function refreshMasterTrackOptions() {
  const sel = $("master-track-select");
  if (!sel) return;
  const prev = sel.value || "full";
  sel.replaceChildren();
  const fullOpt = document.createElement("option");
  fullOpt.value = "full";
  fullOpt.textContent = t("master.fullTrack");
  sel.appendChild(fullOpt);
  for (const st of stemsState.stems || []) {
    const opt = document.createElement("option");
    opt.value = st.id;
    opt.textContent = st.label || st.id;
    sel.appendChild(opt);
  }
  sel.value = [...sel.options].some((o) => o.value === prev) ? prev : "full";
  const remixEl = $("master-remix");
  if (remixEl) {
    const isStem = sel.value !== "full";
    remixEl.disabled = !isStem;
    if (!isStem) remixEl.checked = false;
  }
}

function ensureMasterPanel() {
  if (masterPanelEl) return masterPanelEl;
  const body = document.querySelector("#modal-stems .stems-body");
  if (!body) return null;
  masterPanelEl = document.createElement("div");
  masterPanelEl.id = "master-panel";
  masterPanelEl.style.cssText = "margin-top:12px;padding:12px;border-radius:10px;background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.08);display:flex;flex-direction:column;gap:8px;";
  masterPanelEl.innerHTML = `
    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
      <strong style="font-size:13px;" id="master-title"></strong>
      <span class="muted" style="font-size:11px;" id="master-hint"></span>
    </div>
    <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;font-size:12px;">
      <label style="display:flex;align-items:center;gap:6px;">
        <span class="muted" id="master-track-label"></span>
        <select id="master-track-select" style="padding:4px 8px;border-radius:6px;background:var(--bg-dark,#101010);color:var(--text,#ffffff);color-scheme:dark;border:1px solid rgba(255,255,255,0.12);font-size:12px;"></select>
      </label>
      <label class="chk-row" style="font-size:12px;">
        <input id="master-remix" type="checkbox">
        <span id="master-remix-label"></span>
      </label>
    </div>
    <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;font-size:12px;">
      <label class="chk-row" style="font-size:12px;">
        <input id="master-norm" type="checkbox" checked>
        <span id="master-norm-label"></span>
      </label>
      <label style="display:flex;align-items:center;gap:5px;">
        <span class="muted" id="master-lufs-label"></span>
        <input id="master-lufs" type="number" min="-30" max="-5" step="0.5" value="-14" style="width:62px;padding:3px 6px;border-radius:6px;background:rgba(0,0,0,0.28);color:inherit;border:1px solid rgba(255,255,255,0.12);font-size:12px;">
      </label>
      <label style="display:flex;align-items:center;gap:5px;">
        <span class="muted" id="master-tp-label"></span>
        <input id="master-tp" type="number" min="-6" max="-0.1" step="0.1" value="-1.0" style="width:62px;padding:3px 6px;border-radius:6px;background:rgba(0,0,0,0.28);color:inherit;border:1px solid rgba(255,255,255,0.12);font-size:12px;">
      </label>
      <label style="display:flex;align-items:center;gap:6px;">
        <span class="muted" id="master-dehiss-label"></span>
        <input id="master-dehiss" type="range" min="0" max="1" step="0.05" value="0.3" style="width:80px;">
        <span id="master-dehiss-val" style="min-width:34px;font-variant-numeric:tabular-nums;">0.30</span>
      </label>
    </div>
    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
      <button type="button" class="pill-btn sm" id="btn-master-qc"></button>
      <button type="button" class="pill-btn sm primary" id="btn-master-run"></button>
      <button type="button" class="pill-btn sm" id="btn-master-save" hidden></button>
      <span id="master-status" class="muted" style="font-size:12px;"></span>
    </div>
    <pre id="master-qc-report" class="trace-box" hidden style="margin:0;font-size:11px;white-space:pre-wrap;"></pre>
    <audio id="master-audio" controls hidden style="width:100%;height:34px;"></audio>
  `;
  body.appendChild(masterPanelEl);
  masterPanelEl.querySelector("#master-dehiss").oninput = (e) => {
    $("master-dehiss-val").textContent = Number(e.target.value).toFixed(2);
  };
  masterPanelEl.querySelector("#master-track-select").onchange = (e) => {
    const isStem = e.target.value !== "full";
    const remixEl = $("master-remix");
    remixEl.disabled = !isStem;
    remixEl.checked = isStem;
  };
  masterPanelEl.querySelector("#btn-master-qc").onclick = onMasterQc;
  masterPanelEl.querySelector("#btn-master-run").onclick = onMasterRun;
  masterPanelEl.querySelector("#btn-master-save").onclick = onMasterSave;
  return masterPanelEl;
}

function refreshMasterPanel() {
  const el = ensureMasterPanel();
  if (!el) return;
  masterState.previewUrl = null;
  masterState.busy = false;
  masterState.beforeQc = null;
  masterState.afterQc = null;
  $("master-title").textContent = t("master.title");
  $("master-hint").textContent = t("master.hint");
  $("master-track-label").textContent = t("master.trackLabel");
  $("master-remix-label").textContent = t("master.remixLabel");
  $("master-norm-label").textContent = t("master.normLabel");
  $("master-lufs-label").textContent = t("master.lufsLabel");
  $("master-tp-label").textContent = t("master.tpLabel");
  $("master-dehiss-label").textContent = t("master.dehissLabel");
  $("btn-master-qc").textContent = t("master.qcBtn");
  $("btn-master-run").textContent = t("master.runBtn");
  $("btn-master-run").disabled = false;
  $("btn-master-save").textContent = t("master.saveBtn");
  $("btn-master-save").disabled = false;
  $("btn-master-save").hidden = true;
  $("master-status").textContent = "";
  const rep = $("master-qc-report");
  rep.hidden = true;
  rep.textContent = "";
  const audioEl = $("master-audio");
  audioEl.pause();
  audioEl.removeAttribute("src");
  audioEl.hidden = true;
  refreshMasterTrackOptions();
}

async function onMasterQc() {
  const sid = stemsState.song?.id;
  if (!sid || masterState.busy) return;
  const track = $("master-track-select")?.value || "full";
  const stEl = $("master-status");
  const repEl = $("master-qc-report");
  masterState.busy = true;
  stEl.textContent = t("master.runningBtn");
  try {
    const qc = await api("/api/studio/audio/qc", { id: sid, track });
    if (stemsState.song?.id !== sid) return;
    masterState.beforeQc = qc;
    repEl.textContent = formatQcLine(t("master.qcBefore"), qc);
    repEl.hidden = false;
    stEl.textContent = "";
  } catch (err) {
    stEl.textContent = t("master.failed", { err: err.message });
  } finally {
    masterState.busy = false;
  }
}

async function onMasterRun() {
  const sid = stemsState.song?.id;
  if (!sid || masterState.busy) return;
  const track = $("master-track-select")?.value || "full";
  const btn = $("btn-master-run");
  const stEl = $("master-status");
  const repEl = $("master-qc-report");
  masterState.busy = true;
  btn.disabled = true;
  btn.textContent = t("master.runningBtn");
  stEl.textContent = "";
  try {
    const res = await runStudioTask("/api/studio/audio/master", {
      id: sid,
      track,
      normalize: Boolean($("master-norm")?.checked),
      target_lufs: Number($("master-lufs")?.value) || -14.0,
      true_peak_db: Number($("master-tp")?.value) || -1.0,
      dehiss: Number($("master-dehiss")?.value) || 0.0,
      remix: Boolean($("master-remix")?.checked && track !== "full"),
    }, {
      fallbackLabel: t("master.runningBtn"),
      onUpdate: (tk) => {
        if (stemsState.song?.id !== sid) return;
        stEl.textContent = tk.label || "";
      },
    });
    if (stemsState.song?.id !== sid || !res?.url) return;
    masterState.previewUrl = res.url;
    masterState.beforeQc = res.before_qc;
    masterState.afterQc = res.after_qc;
    stemsAudio.pause();
    const audioEl = $("master-audio");
    audioEl.src = res.url;
    audioEl.hidden = false;
    $("btn-master-save").hidden = false;
    repEl.textContent = [
      formatQcLine(t("master.qcBefore"), res.before_qc),
      formatQcLine(t("master.qcAfter"), res.after_qc),
    ].filter(Boolean).join("\n");
    repEl.hidden = false;
    const ap = res.applied || {};
    stEl.textContent = `${res.duration ?? ""}s · Gain ${ap.gain_db > 0 ? "+" : ""}${ap.gain_db ?? 0} dB${ap.limited ? " · TP Limited" : ""}${ap.remixed ? " · Remixed" : ""}`;
  } catch (err) {
    stEl.textContent = t("master.failed", { err: err.message });
  } finally {
    masterState.busy = false;
    btn.disabled = false;
    btn.textContent = t("master.runBtn");
  }
}

async function onMasterSave() {
  const sid = stemsState.song?.id;
  if (!sid || !masterState.previewUrl || masterState.busy) return;
  masterState.busy = true;
  const btn = $("btn-master-save");
  btn.disabled = true;
  btn.textContent = t("master.savingBtn");
  try {
    const res = await fetch(masterState.previewUrl);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const blob = await res.blob();
    const safeTitle = (stemsState.song?.title || sid).replace(/[\\/:*?"<>|]+/g, "_");
    const file = new File([blob], `${safeTitle} (Master).wav`, { type: "audio/wav" });
    closeAllModals();
    const created = await uploadAudioFile(file, false);
    if (created?.id) {
      try {
        await api("/api/studio/clone-metadata", { src_id: sid, dst_id: created.id });
        await loadLibrary();
        await openDetail(created.id, false);
      } catch (metaErr) {
        console.warn("clone-metadata failed:", metaErr);
      }
    }
    toast(t("master.saved"));
  } catch (err) {
    toast(err.message, "err");
  } finally {
    masterState.busy = false;
    btn.disabled = false;
    btn.textContent = t("master.saveBtn");
  }
}

const rvcBridgeState = {
  url: localStorage.getItem("ace_rvc_bridge_url") || "http://127.0.0.1:18765",
  models: [],
  online: false,
  previewUrl: null,
  modelName: "",
  busy: false,
};
let rvcBridgePanelEl = null;

function ensureRvcBridgePanel() {
  if (rvcBridgePanelEl) return rvcBridgePanelEl;
  const body = document.querySelector("#modal-stems .stems-body");
  if (!body) return null;
  rvcBridgePanelEl = document.createElement("div");
  rvcBridgePanelEl.id = "rvc-bridge-panel";
  rvcBridgePanelEl.style.cssText = "margin-top:12px;padding:12px 14px;border-radius:10px;background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.08);display:flex;flex-direction:column;gap:10px;";
  rvcBridgePanelEl.innerHTML = `
    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
      <strong style="font-size:13px;" id="rvc-bridge-title"></strong>
      <span class="muted" style="font-size:11px;" id="rvc-bridge-badge"></span>
    </div>
    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
      <input id="rvc-bridge-url" type="text" style="flex:1;min-width:180px;height:32px;padding:0 10px;border-radius:8px;background:var(--bg-dark,#101010);color:var(--text,#ffffff);border:1px solid rgba(255,255,255,0.12);font-size:12px;">
      <button type="button" class="pill-btn sm" id="btn-rvc-bridge-refresh" style="height:32px;padding:0 12px;border-radius:8px;background:var(--bg-bright,#2c2c2c);border:1px solid rgba(255,255,255,0.14);font-size:12px;white-space:nowrap;flex-shrink:0;"></button>
    </div>
    <div style="display:flex;align-items:center;gap:10px 14px;flex-wrap:wrap;font-size:12px;">
      <label style="display:flex;align-items:center;gap:6px;flex:1 1 200px;min-width:180px;">
        <span id="rvc-bridge-model-label" class="muted" style="white-space:nowrap;flex-shrink:0;"></span>
        <select id="rvc-bridge-model" style="width:auto;flex:1;min-width:120px;height:30px;padding:0 8px;border-radius:6px;background:var(--bg-dark,#101010);color:var(--text,#ffffff);color-scheme:dark;border:1px solid rgba(255,255,255,0.12);font-size:12px;"></select>
      </label>
      <label style="display:flex;align-items:center;gap:6px;flex:0 0 auto;white-space:nowrap;">
        <span id="rvc-bridge-pitch-label" class="muted" style="white-space:nowrap;flex-shrink:0;"></span>
        <select id="rvc-bridge-pitch" style="width:auto;min-width:96px;height:30px;padding:0 8px;border-radius:6px;background:var(--bg-dark,#101010);color:var(--text,#ffffff);color-scheme:dark;border:1px solid rgba(255,255,255,0.12);font-size:12px;"></select>
      </label>
      <label style="display:flex;align-items:center;gap:6px;flex:0 0 auto;white-space:nowrap;">
        <span id="rvc-bridge-gender-label" class="muted" style="white-space:nowrap;flex-shrink:0;"></span>
        <select id="rvc-bridge-gender" style="width:auto;min-width:96px;height:30px;padding:0 8px;border-radius:6px;background:var(--bg-dark,#101010);color:var(--text,#ffffff);color-scheme:dark;border:1px solid rgba(255,255,255,0.12);font-size:12px;"></select>
      </label>
    </div>
    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
      <button type="button" class="pill-btn sm primary" id="btn-rvc-bridge-convert" style="height:30px;padding:0 14px;font-size:12px;"></button>
      <button type="button" class="pill-btn sm" id="btn-rvc-bridge-save" style="height:30px;padding:0 12px;background:var(--bg-bright,#2c2c2c);border:1px solid rgba(255,255,255,0.14);font-size:12px;" hidden></button>
      <span id="rvc-bridge-status" class="muted" style="font-size:12px;"></span>
    </div>
    <audio id="rvc-bridge-audio" controls hidden style="width:100%;height:34px;"></audio>
  `;
  body.appendChild(rvcBridgePanelEl);

  const urlInput = rvcBridgePanelEl.querySelector("#rvc-bridge-url");
  urlInput.value = rvcBridgeState.url;
  urlInput.onchange = () => {
    rvcBridgeState.url = urlInput.value.trim() || "http://127.0.0.1:18765";
    try { localStorage.setItem("ace_rvc_bridge_url", rvcBridgeState.url); } catch {}
  };
  rvcBridgePanelEl.querySelector("#btn-rvc-bridge-refresh").onclick = () => refreshRvcBridgeStatus();
  rvcBridgePanelEl.querySelector("#btn-rvc-bridge-convert").onclick = onRvcBridgeConvert;
  rvcBridgePanelEl.querySelector("#btn-rvc-bridge-save").onclick = onRvcBridgeSave;
  return rvcBridgePanelEl;
}

function populateRvcBridgeStaticLabels() {
  $("rvc-bridge-title").textContent = t("rvcBridge.title");
  $("rvc-bridge-url").placeholder = t("rvcBridge.urlPlaceholder");
  $("btn-rvc-bridge-refresh").textContent = t("rvcBridge.refreshBtn");
  $("rvc-bridge-model-label").textContent = t("rvcBridge.modelLabel");
  $("rvc-bridge-pitch-label").textContent = t("rvcBridge.pitchLabel");
  $("rvc-bridge-gender-label").textContent = t("rvcBridge.genderLabel");
  $("btn-rvc-bridge-convert").textContent = t("rvcBridge.convertBtn");
  $("btn-rvc-bridge-save").textContent = t("rvcBridge.saveBtn");

  const pitchSel = $("rvc-bridge-pitch");
  if (!pitchSel.options.length) {
    const pitches = ["auto", "0", "+2", "+4", "+6", "+12", "-2", "-4", "-6", "-12"];
    pitchSel.innerHTML = pitches
      .map((p) => `<option value="${p}">${p === "auto" ? t("rvcBridge.pitchAuto") : `${p} st`}</option>`)
      .join("");
  }
  const genderSel = $("rvc-bridge-gender");
  if (!genderSel.options.length) {
    const genders = [
      ["off", "rvcBridge.genderOff"],
      ["f2m", "rvcBridge.genderF2m"],
      ["m2f", "rvcBridge.genderM2f"],
      ["f2m_strong", "rvcBridge.genderF2mStrong"],
      ["m2f_strong", "rvcBridge.genderM2fStrong"],
    ];
    genderSel.innerHTML = genders.map(([v, k]) => `<option value="${v}">${t(k)}</option>`).join("");
  }
}

async function refreshRvcBridgeStatus() {
  const el = ensureRvcBridgePanel();
  if (!el) return;
  const rawUrl = ($("rvc-bridge-url").value || "").trim() || "http://127.0.0.1:18765";
  rvcBridgeState.url = rawUrl;
  try { localStorage.setItem("ace_rvc_bridge_url", rawUrl); } catch {}
  const badge = $("rvc-bridge-badge");
  const modelSel = $("rvc-bridge-model");
  const prevId = modelSel.value;
  try {
    const res = await api(`/api/studio/rvc-bridge/status?url=${encodeURIComponent(rawUrl)}`);
    if (!res?.online) {
      rvcBridgeState.online = false;
      rvcBridgeState.models = [];
      badge.textContent = t("rvcBridge.offline");
      modelSel.innerHTML = `<option value="">${t("rvcBridge.modelEmpty")}</option>`;
      return;
    }
    const models = Array.isArray(res.models) ? res.models : [];
    if (res.url && typeof res.url === "string") {
      $("rvc-bridge-url").value = res.url;
      rvcBridgeState.url = res.url;
      try { localStorage.setItem("ace_rvc_bridge_url", res.url); } catch {}
    }
    rvcBridgeState.online = true;
    rvcBridgeState.models = models;
    badge.textContent = t("rvcBridge.online", { n: models.length });
    if (!models.length) {
      modelSel.innerHTML = `<option value="">${t("rvcBridge.modelEmpty")}</option>`;
      return;
    }
    modelSel.innerHTML = models
      .map((m) => `<option value="${m.id}">${m.name || m.id} (${Math.round((m.sr || 40000) / 1000)}k)</option>`)
      .join("");
    if (prevId && models.some((m) => m.id === prevId)) modelSel.value = prevId;
  } catch {
    rvcBridgeState.online = false;
    rvcBridgeState.models = [];
    badge.textContent = t("rvcBridge.offline");
    modelSel.innerHTML = `<option value="">${t("rvcBridge.modelEmpty")}</option>`;
  }
}

function refreshRvcBridgePanel() {
  if (!ensureRvcBridgePanel()) return;
  rvcBridgeState.previewUrl = null;
  rvcBridgeState.busy = false;
  populateRvcBridgeStaticLabels();
  $("btn-rvc-bridge-convert").disabled = false;
  $("btn-rvc-bridge-save").disabled = false;
  $("btn-rvc-bridge-save").hidden = true;
  $("rvc-bridge-status").textContent = "";
  const audioEl = $("rvc-bridge-audio");
  audioEl.pause();
  audioEl.removeAttribute("src");
  audioEl.hidden = true;
  refreshRvcBridgeStatus();
}

async function onRvcBridgeConvert() {
  const sid = stemsState.song?.id;
  const modelId = ($("rvc-bridge-model")?.value || "").trim();
  if (!sid || rvcBridgeState.busy) return;
  if (!rvcBridgeState.online || !modelId) {
    toast(t("rvcBridge.needModel"), "err");
    return;
  }
  const picked = rvcBridgeState.models.find((m) => m.id === modelId);
  rvcBridgeState.modelName = picked?.name || modelId;
  rvcBridgeState.busy = true;
  const btn = $("btn-rvc-bridge-convert");
  const stEl = $("rvc-bridge-status");
  btn.disabled = true;
  btn.textContent = t("rvcBridge.convertingBtn");
  stEl.textContent = "";
  try {
    const res = await runStudioTask("/api/studio/rvc-bridge/convert", {
      id: sid,
      model_id: modelId,
      url: rvcBridgeState.url,
      pitch: $("rvc-bridge-pitch").value || "auto",
      cross_gender: $("rvc-bridge-gender").value || "off",
      title: stemsState.song?.title || sid,
    }, {
      fallbackLabel: t("rvcBridge.convertingBtn"),
      onUpdate: (tk) => {
        if (stemsState.song?.id !== sid) return;
        const pct = tk.total > 0 && tk.current != null ? ` · ${Math.min(100, Math.floor((100 * tk.current) / tk.total))}%` : "";
        stEl.textContent = `${tk.label || ""}${pct}`;
      },
    });
    if (stemsState.song?.id !== sid || !res?.url) return;
    rvcBridgeState.previewUrl = res.url;
    const audioEl = $("rvc-bridge-audio");
    stemsAudio.pause();
    audioEl.src = res.url;
    audioEl.hidden = false;
    $("btn-rvc-bridge-save").hidden = false;
    stEl.textContent = `${rvcBridgeState.modelName} ✓`;
  } catch (err) {
    stEl.textContent = t("rvcBridge.failed", { err: err.message });
  } finally {
    rvcBridgeState.busy = false;
    btn.disabled = false;
    btn.textContent = t("rvcBridge.convertBtn");
  }
}

async function onRvcBridgeSave() {
  const sid = stemsState.song?.id;
  if (!sid || !rvcBridgeState.previewUrl || rvcBridgeState.busy) return;
  rvcBridgeState.busy = true;
  const btn = $("btn-rvc-bridge-save");
  btn.disabled = true;
  btn.textContent = t("rvcBridge.savingBtn");
  try {
    const res = await fetch(rvcBridgeState.previewUrl);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const blob = await res.blob();
    const safeTitle = (stemsState.song?.title || sid).replace(/[\\/:*?"<>|]+/g, "_");
    const safeModel = (rvcBridgeState.modelName || "RVC").replace(/[\\/:*?"<>|]+/g, "_");
    const file = new File([blob], `${safeTitle} (RVC-${safeModel}).wav`, { type: "audio/wav" });
    closeAllModals();
    const created = await uploadAudioFile(file, false);
    if (created?.id) {
      try {
        await api("/api/studio/clone-metadata", { src_id: sid, dst_id: created.id });
        await loadLibrary();
        await openDetail(created.id, false);
      } catch (metaErr) {
        console.warn("clone-metadata failed:", metaErr);
      }
    }
    toast(t("rvcBridge.saved"));
  } catch (err) {
    toast(err.message, "err");
  } finally {
    rvcBridgeState.busy = false;
    btn.disabled = false;
    btn.textContent = t("rvcBridge.saveBtn");
  }
}

const stemsAudio = new Audio();
const stemsState = { song: null, mode: "vocals_inst", stems: [], activeTrack: "full", bars: [] };

export function makeWaveBars(seedStr, count = 110) {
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
    const dlName = `${(stemsState.song?.title || sid)}-${st.label}.wav`;
    dlLink.className = "pill-btn sm";
    dlLink.href = url;
    dlLink.download = dlName;
    dlLink.textContent = "下载";
    dlLink.onclick = (e) => {
      e.preventDefault();
      triggerDownload(url, dlName);
    };
    const refBtn = document.createElement("button");
    refBtn.type = "button";
    refBtn.className = "pill-btn sm";
    refBtn.textContent = t("studio.useAsRef");
    refBtn.onclick = () => {
      stemsAudio.pause();
      sendAudioUrlAsCoverRef(url, dlName, refBtn).catch((err) => showError(err.message));
    };
    acts.append(playBtn, dlLink, refBtn);

    row.append(name, bar, acts);
    list.append(row);
  }
}

export async function openStemsModal(song) {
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
  openStudioTracks(song);
  refreshMixBackPanel(song);
  refreshMasterPanel();
  refreshRvcBridgePanel();
  requestAnimationFrame(drawStemsWaveform);

  try {
    const res = await api(`/api/studio/stems/${song.id}`);
    if (stemsState.song?.id === song.id && Array.isArray(res?.stems) && res.stems.length) {
      stemsState.stems = res.stems;
      renderStemsTracks();
      refreshMasterTrackOptions();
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
  stEl.textContent = "正在准备音轨分离...";
  try {
    const res = await runStudioTask("/api/studio/stems", { id: sid }, {
      fallbackLabel: "正在准备音轨分离...",
      onUpdate: (tk) => {
        if (stemsState.song?.id !== sid) return;
        const pct = tk.total > 0 && tk.current != null ? ` · ${Math.min(100, Math.floor((100 * tk.current) / tk.total))}%` : "";
        const eta = tk.etaText ? ` · ${tk.etaText}` : "";
        stEl.textContent = `${tk.label}${pct}${eta}`;
      },
    });
    if (stemsState.song?.id === sid && Array.isArray(res?.stems)) {
      stemsState.stems = res.stems;
      stEl.hidden = true;
      renderStemsTracks();
      refreshMasterTrackOptions();
    }
  } catch (err) {
    stEl.textContent = t("audio.stemsFailed", { err: err.message });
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
      opt.textContent = d.label || t("audio.micInput", { n: i + 1 });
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

export function openRecordModal() {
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
    $("record-status").textContent = t("audio.micOpenFailed", { err: err.message });
  }
}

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

export function ensureKbAudio() {
  if (!kbRecState.audioCtx) {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (AudioCtx) kbRecState.audioCtx = new AudioCtx();
  }
  if (kbRecState.audioCtx?.state === "suspended") kbRecState.audioCtx.resume().catch(() => {});
  return kbRecState.audioCtx;
}

export function kbMidiToAbc(midi) {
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
    if ($("kb-rec-notes-info")) $("kb-rec-notes-info").textContent = t("audio.recordedNotes", { n: kbRecState.notes.length });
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

export function openKeyboardModal() {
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
  $("ref-status").textContent = t("audio.kbMelodyReady", { n: kbRecState.notes.length, sec: durSec });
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

onModalClose(() => { stemsAudio.pause(); $("mixback-audio")?.pause(); $("rvc-bridge-audio")?.pause(); stopRecorderStream(); stopKbRecorder(); });

// --- Ownership Evidence Pack Modal ---
let evActiveSong = null;
let evWired = false;
const EV_STORE_KEYS = {
  author: "acemusic_ev_author",
  lyricist: "acemusic_ev_lyricist",
  composer: "acemusic_ev_composer",
};

function _detectEvSource(opts) {
  if (!opts || typeof opts !== "object") return { mode: "original", isDerived: false };
  if (opts.repaired_from) return { mode: "repaired", isDerived: true };
  if (opts.score || opts.reference_id || opts.reference_title) return { mode: "cover", isDerived: true };
  if (opts.upload) return { mode: "upload", isDerived: true };
  return { mode: "original", isDerived: false };
}

function _abcFraction(text) {
  const m = /^\s*(\d+)\s*\/\s*(\d+)/.exec(text || "");
  if (!m) return null;
  const v = Number(m[1]) / Number(m[2]);
  return v > 0 ? v : null;
}

export function engravedScore(abc) {
  const meterLine = /^M:(.*)$/m.exec(abc)?.[1].trim();
  const lengthLine = /^L:(.*)$/m.exec(abc)?.[1];
  const meter = meterLine === "C" || meterLine === "C|" ? 1 : _abcFraction(meterLine);
  const length = _abcFraction(lengthLine);
  if (!meter || !length) return abc;
  const units = meter / length;
  if (!Number.isInteger(units) || units <= 0) return abc;
  return abc
    .split("\n")
    .map((line) => (/^[A-Za-z]:/.test(line) || line.startsWith("%")
      ? line
      : line.replace(/(^|[|\s\]])Z(\d*)(?=\s*(\||$))/g, (_, before, count) => {
          const bars = count ? Number(count) : 1;
          return `${before}${Array.from({ length: bars }, () => `z${units}`).join("|")}`;
        })))
    .join("\n");
}

async function _renderStaffSvgForSession(sid) {
  if (typeof window.ABCJS === "undefined") return "";
  let abc = "";
  try {
    const res = await api(`/api/sessions/${sid}/score`);
    abc = String(res?.abc || res?.score || "").trim();
  } catch {
    return "";
  }
  if (!abc) return "";
  const host = document.createElement("div");
  host.style.cssText = "position:fixed;left:-99999px;top:0;width:760px;visibility:hidden;pointer-events:none;";
  document.body.appendChild(host);
  try {
    window.ABCJS.renderAbc(host, engravedScore(abc), {
      oneSvgPerLine: true,
      staffwidth: 700,
      paddingtop: 0,
      paddingbottom: 8,
      paddingleft: 0,
      paddingright: 0,
      wrap: { minSpacing: 1.6, maxSpacing: 2.8, preferredMeasuresPerLine: 4 },
      foregroundColor: "#000000",
    });
    return Array.from(host.querySelectorAll("svg")).map((s) => s.outerHTML).join("\n");
  } catch {
    return "";
  } finally {
    host.remove();
  }
}

function wireEvidenceModal() {
  if (evWired) return;
  const btn = $("btn-ev-export");
  if (!btn) return;
  evWired = true;
  btn.addEventListener("click", async () => {
    if (!evActiveSong?.id) return;
    const author = ($("ev-author")?.value || "").trim();
    const lyricist = ($("ev-lyricist")?.value || "").trim();
    const composer = ($("ev-composer")?.value || "").trim();
    try {
      localStorage.setItem(EV_STORE_KEYS.author, author);
      localStorage.setItem(EV_STORE_KEYS.lyricist, lyricist);
      localStorage.setItem(EV_STORE_KEYS.composer, composer);
    } catch {}
    const safeTitle = (evActiveSong.title || "未命名作品").replace(/[\\/:*?"<>|]/g, "_").trim() || "evidence";
    const suggestedName = `${safeTitle}-权属证据.zip`;
    let fileHandle = null;
    if (typeof window.showSaveFilePicker === "function") {
      try {
        fileHandle = await window.showSaveFilePicker({
          suggestedName,
          types: [{ description: "ZIP", accept: { "application/zip": [".zip"] } }],
        });
      } catch (err) {
        if (err?.name === "AbortError") return;
        fileHandle = null;
      }
    }
    const statusEl = $("ev-status");
    const origText = btn.textContent;
    btn.disabled = true;
    btn.textContent = t("ev.exporting");
    if (statusEl) {
      statusEl.hidden = false;
      statusEl.textContent = t("ev.exporting");
    }
    try {
      const staffSvg = await _renderStaffSvgForSession(evActiveSong.id);
      const payload = {
        author,
        lyricist,
        composer,
        staff_svg: staffSvg,
        include_tsa: Boolean($("ev-include-tsa")?.checked),
        include_stems: Boolean($("ev-include-stems")?.checked && !$("ev-include-stems")?.disabled),
      };
      if (fileHandle) {
        const resp = await fetch(`/api/studio/sessions/${evActiveSong.id}/evidence-pack`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...payload, stream: true }),
        });
        if (!resp.ok) {
          const errData = await resp.json().catch(() => ({}));
          throw new Error(errData.error || `HTTP ${resp.status}`);
        }
        const ct = resp.headers.get("content-type") || "";
        if (ct.includes("application/zip")) {
          const writable = await fileHandle.createWritable();
          try {
            if (resp.body && writable.write) {
              await resp.body.pipeTo(writable);
            } else {
              await writable.write(await resp.blob());
              await writable.close();
            }
          } catch (err) {
            await writable.abort().catch(() => {});
            throw err;
          }
          const tsaStatus = resp.headers.get("X-Evidence-Tsa-Status") || "";
          const tsaErr = decodeURIComponent(resp.headers.get("X-Evidence-Tsa-Error") || "");
          if (tsaStatus === "failed") {
            toast(t("ev.savedTsaWarn", { name: fileHandle.name, err: tsaErr || "TSA" }), "err");
          } else {
            toast(t("ev.saved", { name: fileHandle.name }));
          }
          closeModal("modal-evidence");
        } else {
          const res = await resp.json().catch(() => ({}));
          const savedPath = res?.path || res?.filename || suggestedName;
          const msg = t("ev.savedFolder", { path: savedPath });
          if (statusEl) {
            statusEl.hidden = false;
            statusEl.textContent = msg;
          }
          if (res?.tsa_status === "failed") {
            toast(t("ev.savedTsaWarn", { name: res.filename || suggestedName, err: res.tsa_error || "TSA" }), "err");
          } else {
            toast(msg);
          }
        }
      } else {
        const res = await api(`/api/studio/sessions/${evActiveSong.id}/evidence-pack`, payload);
        const savedPath = res?.path || res?.filename || suggestedName;
        const msg = t("ev.savedFolder", { path: savedPath });
        if (statusEl) {
          statusEl.hidden = false;
          statusEl.textContent = msg;
        }
        if (res?.tsa_status === "failed") {
          toast(t("ev.savedTsaWarn", { name: res.filename || suggestedName, err: res.tsa_error || "TSA" }), "err");
        } else {
          toast(msg);
        }
      }
    } catch (err) {
      const msg = t("ev.failed", { err: err?.message || String(err) });
      if (statusEl) statusEl.textContent = msg;
      toast(msg, "err");
    } finally {
      btn.disabled = false;
      btn.textContent = origText;
    }
  });
}

export async function openEvidenceModal(song) {
  if (!song?.id) return;
  wireEvidenceModal();
  evActiveSong = song;
  const titleEl = $("ev-song-title");
  const badgeEl = $("ev-source-badge");
  const warnEl = $("ev-derived-warn");
  const infoEl = $("ev-self-derived-info");
  const stemsCb = $("ev-include-stems");
  const stemsHint = $("ev-stems-hint");
  const statusEl = $("ev-status");
  if (titleEl) titleEl.textContent = song.title || t("lib.untitled");
  if (badgeEl) {
    badgeEl.textContent = t("ev.source.original");
    badgeEl.classList.remove("warn");
  }
  if (warnEl) warnEl.hidden = true;
  if (infoEl) {
    infoEl.hidden = true;
    infoEl.textContent = "";
  }
  if (statusEl) {
    statusEl.hidden = true;
    statusEl.textContent = "";
  }
  try {
    if ($("ev-author")) $("ev-author").value = localStorage.getItem(EV_STORE_KEYS.author) || "";
    if ($("ev-lyricist")) $("ev-lyricist").value = localStorage.getItem(EV_STORE_KEYS.lyricist) || "";
    if ($("ev-composer")) $("ev-composer").value = localStorage.getItem(EV_STORE_KEYS.composer) || "";
  } catch {}
  if (stemsCb) {
    stemsCb.checked = false;
    stemsCb.disabled = true;
  }
  if (stemsHint) stemsHint.textContent = t("ev.stemsChecking");
  openModal("modal-evidence");

  const [detailRes, stemsRes] = await Promise.allSettled([
    api(`/api/sessions/${song.id}`),
    api(`/api/studio/stems/${song.id}`),
  ]);
  if (evActiveSong?.id !== song.id) return;
  if (detailRes.status === "fulfilled") {
    const opts = detailRes.value?.options || {};
    const prov = detailRes.value?.studio_provenance;
    const mode = prov?.source_mode || _detectEvSource(opts).mode;
    const isDerived = prov ? Boolean(prov.is_derived) : _detectEvSource(opts).isDerived;
    const selfDerived = Boolean(prov?.self_derived);
    if (badgeEl) {
      badgeEl.textContent = t(`ev.source.${mode}`);
      badgeEl.classList.toggle("warn", isDerived);
    }
    if (warnEl) warnEl.hidden = !isDerived;
    if (infoEl) {
      infoEl.hidden = !selfDerived;
      if (selfDerived) {
        infoEl.textContent = t("ev.selfDerivedInfo", { title: prov?.root_title || prov?.root_id || "" });
      }
    }
  }
  const hasStems = stemsRes.status === "fulfilled" && Array.isArray(stemsRes.value?.stems) && stemsRes.value.stems.length > 0;
  if (stemsCb) stemsCb.disabled = !hasStems;
  if (stemsHint) stemsHint.textContent = hasStems ? t("ev.stemsAvailable") : t("ev.stemsMissing");
}
