// Multi-track Studio (v0.3.3 audio.cpp) panel mounted inside #modal-stems.
import { api, toast } from "/core.js";
import { t } from "/i18n.js";
import { loadLibrary } from "/library.js";

let currentSong = null;
let pollTimer = null;
let trackAudios = new Map();
let soloSet = new Set();
let muteSet = new Set();
let panelEl = null;
const DEFAULT_SEP_MODEL = "bs-roformer";

function fmtMb(bytes) {
  if (!bytes) return "";
  return bytes >= 1e9 ? `${(bytes / 1e9).toFixed(2)} GB` : `${(bytes / 1e6).toFixed(0)} MB`;
}

function stopPoll() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

function stopAllTrackAudio() {
  for (const a of trackAudios.values()) {
    try { a.pause(); } catch {}
  }
  trackAudios.clear();
  soloSet.clear();
  muteSet.clear();
}

function applyGain(name) {
  const a = trackAudios.get(name);
  if (!a) return;
  const muted = muteSet.has(name) || (soloSet.size > 0 && !soloSet.has(name));
  a.muted = muted;
}

function ensurePanel() {
  if (panelEl) return panelEl;
  const body = document.querySelector("#modal-stems .stems-body");
  if (!body) return null;
  panelEl = document.createElement("div");
  panelEl.id = "studio-v3-panel";
  panelEl.style.cssText = "margin-bottom:12px;padding:12px;border-radius:10px;background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.08);display:flex;flex-direction:column;gap:8px;";
  panelEl.innerHTML = `
    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
      <strong style="font-size:13px;" id="st3-title"></strong>
      <span class="muted" style="font-size:12px;" id="st3-badge"></span>
    </div>
    <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;" id="st3-controls">
      <select id="st3-model" style="flex:1;min-width:160px;padding:5px 8px;border-radius:6px;background:rgba(0,0,0,0.28);color:inherit;border:1px solid rgba(255,255,255,0.12);font-size:12px;"></select>
      <button type="button" class="btn-subtle" id="st3-install-btn" style="font-size:12px;padding:5px 10px;"></button>
      <button type="button" class="btn-subtle" id="st3-split-btn" style="font-size:12px;padding:5px 10px;"></button>
      <button type="button" class="btn-subtle" id="st3-cancel-btn" style="font-size:12px;padding:5px 10px;" hidden></button>
      <button type="button" class="btn-subtle" id="st3-save-btn" style="font-size:12px;padding:5px 10px;" hidden></button>
      <button type="button" class="btn-subtle" id="st3-hub-btn" style="font-size:12px;padding:5px 10px;">模型中心</button>
    </div>
    <div id="st3-progress" class="muted" style="font-size:12px;" hidden></div>
    <div id="st3-tracks" style="display:flex;flex-direction:column;gap:6px;"></div>
  `;
  body.insertBefore(panelEl, body.firstChild);

  panelEl.querySelector("#st3-install-btn").onclick = onInstallClick;
  panelEl.querySelector("#st3-split-btn").onclick = onSplitClick;
  panelEl.querySelector("#st3-cancel-btn").onclick = onCancelClick;
  panelEl.querySelector("#st3-save-btn").onclick = onSaveMixClick;
  panelEl.querySelector("#st3-hub-btn").onclick = () => {
    document.querySelectorAll(".modal-backdrop.open").forEach((m) => m.classList.remove("open"));
    window.dispatchEvent(new CustomEvent("studio-open-model-hub", { detail: { tab: "audiotools" } }));
  };
  return panelEl;
}

async function onInstallClick() {
  const modelId = panelEl.querySelector("#st3-model").value || DEFAULT_SEP_MODEL;
  try {
    await api("/api/studio/audiocpp/install", { model_id: modelId });
    startPolling();
  } catch (err) {
    toast(err.message, "err");
  }
}

async function onSplitClick() {
  if (!currentSong) return;
  const modelId = panelEl.querySelector("#st3-model").value || DEFAULT_SEP_MODEL;
  try {
    await api(`/api/sessions/${currentSong.id}/stems`, { model: modelId });
    startPolling();
  } catch (err) {
    toast(err.message, "err");
  }
}

async function onCancelClick() {
  try { await api("/api/studio/audiocpp/cancel", {}); } catch {}
  if (currentSong) {
    try { await api(`/api/sessions/${currentSong.id}/stems/cancel`, {}); } catch {}
  }
}

async function onSaveMixClick() {
  if (!currentSong) return;
  try {
    await api(`/api/sessions/${currentSong.id}/stems/save`, {});
    toast(t("studio.savedMix"));
    await loadLibrary();
  } catch (err) {
    toast(err.message, "err");
  }
}

function renderTracks(sid, tracks) {
  const wrap = panelEl.querySelector("#st3-tracks");
  wrap.innerHTML = "";
  const saveBtn = panelEl.querySelector("#st3-save-btn");
  saveBtn.hidden = !tracks.length;
  if (!tracks.length) return;

  for (const tr of tracks) {
    const name = tr.name || tr.id || "";
    if (!name) continue;
    const row = document.createElement("div");
    row.style.cssText = "display:flex;align-items:center;gap:6px;padding:6px 8px;border-radius:6px;background:rgba(0,0,0,0.2);font-size:12px;";
    const label = document.createElement("span");
    label.style.cssText = "min-width:74px;font-weight:500;";
    label.textContent = tr.label || name;
    row.appendChild(label);

    const playBtn = document.createElement("button");
    playBtn.type = "button";
    playBtn.className = "btn-subtle";
    playBtn.textContent = "▶";
    playBtn.style.cssText = "padding:2px 7px;font-size:11px;";
    playBtn.onclick = () => {
      let a = trackAudios.get(name);
      if (!a) {
        a = new Audio(`/api/sessions/${sid}/stems/${encodeURIComponent(name)}.opus`);
        trackAudios.set(name, a);
      }
      applyGain(name);
      if (a.paused) {
        a.play().catch((e) => toast(e.message, "err"));
        playBtn.textContent = "⏸";
      } else {
        a.pause();
        playBtn.textContent = "▶";
      }
    };
    row.appendChild(playBtn);

    const soloBtn = document.createElement("button");
    soloBtn.type = "button";
    soloBtn.className = "btn-subtle";
    soloBtn.textContent = "S";
    soloBtn.style.cssText = "padding:2px 6px;font-size:11px;";
    soloBtn.onclick = () => {
      if (soloSet.has(name)) soloSet.delete(name); else soloSet.add(name);
      soloBtn.classList.toggle("active", soloSet.has(name));
      for (const k of trackAudios.keys()) applyGain(k);
    };
    row.appendChild(soloBtn);

    const muteBtn = document.createElement("button");
    muteBtn.type = "button";
    muteBtn.className = "btn-subtle";
    muteBtn.textContent = "M";
    muteBtn.style.cssText = "padding:2px 6px;font-size:11px;";
    muteBtn.onclick = () => {
      if (muteSet.has(name)) muteSet.delete(name); else muteSet.add(name);
      muteBtn.classList.toggle("active", muteSet.has(name));
      applyGain(name);
    };
    row.appendChild(muteBtn);

    const vol = document.createElement("input");
    vol.type = "range";
    vol.min = "0";
    vol.max = "1";
    vol.step = "0.05";
    vol.value = "1";
    vol.style.cssText = "width:68px;";
    vol.oninput = () => {
      const a = trackAudios.get(name);
      if (a) a.volume = Number(vol.value);
    };
    row.appendChild(vol);

    const dl = document.createElement("a");
    dl.href = `/api/sessions/${sid}/stems/${encodeURIComponent(name)}/audio.wav`;
    dl.textContent = "WAV";
    dl.className = "btn-subtle";
    dl.style.cssText = "padding:2px 6px;font-size:11px;text-decoration:none;";
    row.appendChild(dl);

    const midiBtn = document.createElement("button");
    midiBtn.type = "button";
    midiBtn.className = "btn-subtle";
    midiBtn.textContent = t("studio.transcribe");
    midiBtn.style.cssText = "padding:2px 6px;font-size:11px;";
    midiBtn.onclick = async () => {
      try {
        await api(`/api/sessions/${sid}/stems/${encodeURIComponent(name)}/notes`, {});
        toast(`${name} → MIDI`);
        refresh();
      } catch (err) { toast(err.message, "err"); }
    };
    row.appendChild(midiBtn);

    if (/vocal/i.test(name)) {
      const lyrBtn = document.createElement("button");
      lyrBtn.type = "button";
      lyrBtn.className = "btn-subtle";
      lyrBtn.textContent = t("studio.lyrics");
      lyrBtn.style.cssText = "padding:2px 6px;font-size:11px;";
      lyrBtn.onclick = async () => {
        try {
          await api(`/api/sessions/${sid}/stems/${encodeURIComponent(name)}/lyrics`, {});
          toast(`${name} ASR`);
          refresh();
        } catch (err) { toast(err.message, "err"); }
      };
      row.appendChild(lyrBtn);
    }

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "btn-subtle";
    delBtn.textContent = t("studio.delete");
    delBtn.style.cssText = "padding:2px 6px;font-size:11px;margin-left:auto;";
    delBtn.onclick = async () => {
      try {
        await api(`/api/sessions/${sid}/stems/${encodeURIComponent(name)}/delete`, {});
        refresh();
      } catch (err) { toast(err.message, "err"); }
    };
    row.appendChild(delBtn);

    wrap.appendChild(row);
  }
}

async function refresh() {
  if (!panelEl || !currentSong) return;
  const sid = currentSong.id;
  panelEl.querySelector("#st3-title").textContent = t("studio.title");
  panelEl.querySelector("#st3-install-btn").textContent = t("studio.installBtn");
  panelEl.querySelector("#st3-split-btn").textContent = t("studio.separateBtn");
  panelEl.querySelector("#st3-cancel-btn").textContent = t("studio.cancelBtn");
  panelEl.querySelector("#st3-save-btn").textContent = t("studio.saveMixBtn");

  let acpp = null;
  try {
    acpp = await api("/api/studio/audiocpp/status");
  } catch { /* desktop bridge absent */ }

  const sel = panelEl.querySelector("#st3-model");
  const prevVal = sel.value;
  if (acpp && Array.isArray(acpp.models)) {
    const sepModels = acpp.models.filter((m) => m.kind === "sep");
    sel.innerHTML = sepModels.map((m) => {
      const slow = m.slow_on_cpu ? ` · ${t("studio.slowHint")}` : "";
      const tag = m.installed ? "✓ " : "";
      return `<option value="${m.id}">${tag}${m.id} (${fmtMb(m.size_bytes)} · ${m.license.split(" ")[0]}${slow})</option>`;
    }).join("");
    if (prevVal) sel.value = prevVal;
    panelEl.querySelector("#st3-badge").textContent = acpp.server_installed
      ? t("studio.engineReady")
      : t("studio.engineMissing");
    panelEl.querySelector("#st3-install-btn").hidden = false;
  } else {
    panelEl.querySelector("#st3-install-btn").hidden = true;
    panelEl.querySelector("#st3-badge").textContent = "";
  }

  let busy = Boolean(acpp?.job?.active);
  const progEl = panelEl.querySelector("#st3-progress");
  if (acpp?.job?.active) {
    progEl.hidden = false;
    const pct = typeof acpp.job.percent === "number" ? ` ${Math.round(acpp.job.percent)}%` : "";
    progEl.textContent = `${acpp.job.message || ""}${pct}`;
  } else if (acpp?.job?.error) {
    progEl.hidden = false;
    progEl.textContent = acpp.job.error;
  } else {
    progEl.hidden = true;
  }

  try {
    const stems = await api(`/api/sessions/${sid}/stems`);
    if (stems?.progress?.active || stems?.status === "running") {
      busy = true;
      progEl.hidden = false;
      progEl.textContent = stems.progress?.message || "正在分轨处理中…";
    }
    const list = Array.isArray(stems?.stems) ? stems.stems : Array.isArray(stems?.tracks) ? stems.tracks : [];
    renderTracks(sid, list);
  } catch (err) {
    if (String(err.message || "").includes("404")) {
      panelEl.querySelector("#st3-badge").textContent = t("studio.needUpgrade");
    }
    renderTracks(sid, []);
  }

  panelEl.querySelector("#st3-cancel-btn").hidden = !busy;
  if (!busy) stopPoll();
}

function startPolling() {
  stopPoll();
  refresh();
  pollTimer = setInterval(refresh, 1500);
}

export function openStudioTracks(song) {
  stopAllTrackAudio();
  currentSong = song;
  if (!ensurePanel()) return;
  refresh();
}
