// P2-2 Creative Loop helpers: 3-tier duration mode, Plan/Music Codes save & Re-render, Blind A/B compare.
import { $, api, toast, state, openModal, closeAllModals, onModalClose, showDialog, showError, fmtTime } from "/core.js";
import { t } from "/i18n.js";
import { loadLibrary } from "/library.js";
import { resolveAutoDurationFloor } from "/duration-estimator.js";

const VALID_DUR_MODES = ["auto", "about", "at_most"];
let currentDurMode = "auto";
let lastDurEstimate = null;
let planCodesModalEl = null;
let blindModalEl = null;
let blindAudioA = null;
let blindAudioB = null;
let blindKeyHandler = null;

const blindState = {
  phase: "setup",
  candidates: [],
  slots: { A: null, B: null },
  activeSlot: "A",
  playing: false,
  winner: null,
  qc: { A: null, B: null },
};

export function inferDurationMode(opts = {}) {
  const maxD = Number(opts?.max_duration);
  if (opts?.max_duration !== "" && opts?.max_duration != null && Number.isFinite(maxD) && maxD > 0) {
    return "at_most";
  }
  const dur = Number(opts?.duration);
  if (opts?.duration !== "" && opts?.duration != null && Number.isFinite(dur) && dur > 0) {
    return "about";
  }
  return "auto";
}

export function setDurationMode(mode, { preserveValue = false } = {}) {
  const next = VALID_DUR_MODES.includes(mode) ? mode : "auto";
  currentDurMode = next;
  document.querySelectorAll("[data-dur-mode]").forEach((btn) => {
    const active = btn.dataset.durMode === next;
    btn.classList.toggle("on", active);
    btn.setAttribute("aria-pressed", String(active));
  });
  const fDur = $("field-duration");
  const fMax = $("field-max-duration");
  if (fDur) fDur.hidden = next !== "about";
  if (fMax) fMax.hidden = next !== "at_most";
  if (!preserveValue) {
    if (next !== "about" && $("duration")) $("duration").value = "";
    if (next !== "at_most" && $("max_duration")) $("max_duration").value = "";
  }
  updateDurationEstimateUI();
}

export function updateDurationEstimateUI() {
  const wrap = $("dur-estimate-hint");
  const textEl = $("dur-estimate-text");
  const applyBtn = $("btn-dur-apply");
  if (!wrap || !textEl) return;

  const lyrics = $("lyrics")?.value || "";
  const caption = $("caption")?.value || "";
  const bpm = $("bpm")?.value ? Number($("bpm").value) : null;
  const timesignature = $("timesignature")?.value?.trim() || "";
  const est = resolveAutoDurationFloor({ lyrics, bpm, caption, timesignature });
  lastDurEstimate = est;

  if (!est) {
    wrap.hidden = true;
    return;
  }

  wrap.hidden = false;
  const time = fmtTime(est.recommendedSec);
  const bpmLabel = Math.round(est.bpm);
  if (currentDurMode === "auto" && est.shouldAutoApply) {
    textEl.textContent = t("dur.estAutoFloor", { lines: est.vocalLines, bpm: bpmLabel, time, sec: est.recommendedSec });
    textEl.style.color = "var(--warn)";
  } else if (currentDurMode === "auto" && !est.bpmKnown && est.minSafeSec >= 235) {
    textEl.textContent = t("dur.estWarnNoBpm", { lines: est.vocalLines, bpm: bpmLabel, time });
    textEl.style.color = "var(--warn)";
  } else if (est.bpmKnown) {
    textEl.textContent = t("dur.estHint", { lines: est.vocalLines, bpm: bpmLabel, time, sec: est.recommendedSec });
    textEl.style.color = "";
  } else {
    textEl.textContent = t("dur.estHintApprox", { lines: est.vocalLines, bpm: bpmLabel, time, sec: est.recommendedSec });
    textEl.style.color = "";
  }

  if (applyBtn) {
    const alreadyApplied = currentDurMode === "about" && Math.round(Number($("duration")?.value)) === est.recommendedSec;
    applyBtn.hidden = alreadyApplied;
  }
}

export function applyDurationModeToPayload(payload) {
  delete payload.duration;
  delete payload.max_duration;
  if (currentDurMode === "about") {
    const v = Number($("duration")?.value);
    if (Number.isFinite(v) && v > 0) payload.duration = v;
  } else if (currentDurMode === "at_most") {
    const v = Number($("max_duration")?.value);
    if (Number.isFinite(v) && v > 0) payload.max_duration = v;
  }
  return payload;
}

export async function confirmDurationBeforeGenerate(payload, ctx = {}) {
  if (currentDurMode !== "auto" || ctx.useRef || payload.duration || payload.max_duration) return true;
  const cap = Number.isFinite(Number(ctx.maxCap)) && Number(ctx.maxCap) > 0 ? Number(ctx.maxCap) : 600;
  const est = resolveAutoDurationFloor({
    lyrics: ctx.lyrics,
    caption: ctx.caption,
    bpm: ctx.bpm,
    timesignature: ctx.timesignature,
    maxCap: cap,
  });
  const suggestedSec = est ? est.recommendedSec : Math.min(cap, 180);
  const message = est
    ? t(est.bpmKnown ? "dur.promptMsg" : "dur.promptMsgApprox", {
      lines: est.vocalLines,
      bpm: Math.round(est.bpm),
      time: fmtTime(suggestedSec),
      sec: suggestedSec,
      cap,
    })
    : t("dur.promptMsgFallback", {
      time: fmtTime(suggestedSec),
      sec: suggestedSec,
      cap,
    });
  const res = await showDialog({
    title: t("dur.promptTitle"),
    message,
    inputDefault: suggestedSec,
    okLabel: t("dur.promptOk"),
  });
  if (res === null || res === false) return false;
  const val = Number(res);
  if (!Number.isFinite(val) || val < 15 || val > cap) {
    toast(t("dur.promptInvalid", { cap }), "err");
    return false;
  }
  // Apply only to this request; keep UI duration mode on "auto".
  payload.duration = Math.round(val * 100) / 100;
  return true;
}

function initDurationModeUI() {
  document.querySelectorAll("[data-dur-mode]").forEach((btn) => {
    btn.onclick = () => setDurationMode(btn.dataset.durMode, { preserveValue: true });
  });
  const applyBtn = $("btn-dur-apply");
  if (applyBtn) {
    applyBtn.onclick = () => {
      if (!lastDurEstimate) return;
      if ($("duration")) $("duration").value = String(lastDurEstimate.recommendedSec);
      setDurationMode("about", { preserveValue: true });
    };
  }
  for (const id of ["lyrics", "bpm", "timesignature", "caption", "duration"]) {
    const el = $(id);
    if (!el) continue;
    el.addEventListener("input", updateDurationEstimateUI);
    el.addEventListener("change", updateDurationEstimateUI);
  }
  setDurationMode(inferDurationMode({ duration: $("duration")?.value, max_duration: $("max_duration")?.value }), { preserveValue: true });
}

function durModeLabel(mode) {
  if (mode === "about") return t("dur.about");
  if (mode === "at_most") return t("dur.atMost");
  return t("dur.auto");
}

export async function refreshDetailPlanCodes(id, detail) {
  if (!id) return;
  const saveBtn = $("btn-save-plan-codes");
  if (saveBtn) {
    saveBtn.onclick = async () => {
      $("detail-create-menu")?.classList.remove("open");
      await openPlanCodesModal(id);
    };
  }
  const rerenderBtn = $("btn-rerender-session");
  if (rerenderBtn) {
    rerenderBtn.onclick = async () => {
      $("detail-create-menu")?.classList.remove("open");
      await rerenderSessionById(id);
    };
  }
  void detail;
}

async function savePlanCodesForSession(id, body = {}) {
  try {
    const snap = await api(`/api/studio/sessions/${encodeURIComponent(id)}/plan-codes`, body);
    toast(t("pc.saved"));
    return snap;
  } catch (err) {
    toast(t("pc.saveFailed", { err: err.message || err }), "err");
    return null;
  }
}

export async function rerenderSessionById(id, overrides = {}) {
  try {
    const res = await api(`/api/studio/sessions/${encodeURIComponent(id)}/rerender`, overrides);
    const created = res?.session;
    if (!created?.id) throw new Error(t("pc.rerenderFailed", { err: "no session id" }));
    toast(t("pc.rerenderStarted"));
    await loadLibrary();
    const { setRunningUI, pollEvents } = await import("/composer.js");
    setRunningUI(true);
    state.runningId = created.id;
    state.pollToken++;
    pollEvents(created.id, state.pollToken);
    return created;
  } catch (err) {
    showError(t("pc.rerenderFailed", { err: err.message || err }));
    toast(t("pc.rerenderFailed", { err: err.message || err }), "err");
    return null;
  }
}

function ensurePlanCodesModal() {
  if (planCodesModalEl) return planCodesModalEl;
  planCodesModalEl = document.createElement("div");
  planCodesModalEl.className = "modal-backdrop";
  planCodesModalEl.id = "modal-plan-codes";
  planCodesModalEl.innerHTML = `
    <div class="modal-card" style="width:min(92vw,640px);max-height:86vh;display:flex;flex-direction:column;gap:10px;padding:18px;">
      <div class="modal-head" style="padding:0;">
        <h3 id="pc-modal-title"></h3>
        <button type="button" class="circle-btn modal-close" aria-label="关闭">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>
        </button>
      </div>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;font-size:12px;">
        <span class="muted" id="pc-dur-label"></span>
        <select id="pc-dur-mode" class="compact-select">
          <option value="auto" id="pc-opt-auto"></option>
          <option value="about" id="pc-opt-about"></option>
          <option value="at_most" id="pc-opt-atmost"></option>
        </select>
        <input id="pc-dur-val" type="number" min="0.08" max="600" step="0.01" style="width:96px;padding:4px 8px;border-radius:6px;background:rgba(0,0,0,0.28);color:inherit;border:1px solid rgba(255,255,255,0.12);font-size:12px;">
        <span class="muted" id="pc-npz-hint" style="font-size:11px;"></span>
      </div>
      <label style="display:flex;flex-direction:column;gap:4px;font-size:12px;">
        <span class="muted" id="pc-plan-label"></span>
        <textarea id="pc-plan-input" rows="2" style="width:100%;font-size:12px;"></textarea>
      </label>
      <label style="display:flex;flex-direction:column;gap:4px;font-size:12px;">
        <span class="muted" id="pc-score-label"></span>
        <textarea id="pc-score-input" rows="6" style="width:100%;font-family:ui-monospace,monospace;font-size:11px;"></textarea>
      </label>
      <label style="display:flex;flex-direction:column;gap:4px;font-size:12px;">
        <span class="muted" id="pc-codes-label"></span>
        <textarea id="pc-codes-input" rows="3" style="width:100%;font-family:ui-monospace,monospace;font-size:11px;"></textarea>
      </label>
      <div style="display:flex;justify-content:flex-end;gap:8px;">
        <button type="button" class="pill-btn sm" id="pc-save-btn"></button>
        <button type="button" class="pill-btn sm primary" id="pc-rerender-btn"></button>
      </div>
    </div>
  `;
  document.body.appendChild(planCodesModalEl);
  planCodesModalEl.querySelector(".modal-close").onclick = () => closeAllModals();
  planCodesModalEl.querySelector("#pc-dur-mode").onchange = (e) => {
    planCodesModalEl.querySelector("#pc-dur-val").disabled = e.target.value === "auto";
  };
  return planCodesModalEl;
}

async function openPlanCodesModal(id) {
  const modal = ensurePlanCodesModal();
  $("pc-modal-title").textContent = t("pc.modalTitle");
  $("pc-dur-label").textContent = t("dur.label");
  $("pc-opt-auto").textContent = t("dur.auto");
  $("pc-opt-about").textContent = t("dur.about");
  $("pc-opt-atmost").textContent = t("dur.atMost");
  $("pc-plan-label").textContent = t("pc.planLabel");
  $("pc-score-label").textContent = t("pc.scoreLabel");
  $("pc-codes-label").textContent = t("pc.codesLabel");
  $("pc-save-btn").textContent = t("pc.saveBtn");
  $("pc-rerender-btn").textContent = t("pc.saveAndRerender");
  $("pc-codes-input").placeholder = t("pc.codesPlaceholder");

  try {
    const snap = await api(`/api/studio/sessions/${encodeURIComponent(id)}/plan-codes`);
    const mode = VALID_DUR_MODES.includes(snap?.duration_mode) ? snap.duration_mode : "auto";
    $("pc-dur-mode").value = mode;
    $("pc-dur-val").value = mode === "about" ? (snap.duration ?? "") : (mode === "at_most" ? (snap.max_duration ?? "") : "");
    $("pc-dur-val").disabled = mode === "auto";
    $("pc-plan-input").value = snap?.plan_caption || "";
    $("pc-score-input").value = snap?.score || "";
    $("pc-codes-input").value = snap?.music_codes || "";
    $("pc-npz-hint").textContent = snap?.has_checkpoint_npz ? t("pc.npzDetected") : "";

    const readBody = () => {
      const m = $("pc-dur-mode").value;
      const v = $("pc-dur-val").value;
      const num = v !== "" && Number.isFinite(Number(v)) ? Number(v) : null;
      return {
        duration_mode: m,
        duration: m === "about" ? num : null,
        max_duration: m === "at_most" ? num : null,
        plan_caption: $("pc-plan-input").value.trim(),
        score: $("pc-score-input").value.trim(),
        music_codes: $("pc-codes-input").value.trim() || null,
      };
    };
    $("pc-save-btn").onclick = async () => {
      await savePlanCodesForSession(id, readBody());
    };
    $("pc-rerender-btn").onclick = async () => {
      const body = readBody();
      const saved = await savePlanCodesForSession(id, body);
      if (saved) {
        closeAllModals();
        await rerenderSessionById(id, body);
      }
    };
    openModal("modal-plan-codes");
  } catch (err) {
    toast(t("pc.saveFailed", { err: err.message || err }), "err");
  }
}

// --- Blind A/B Compare Modal ---
function stopBlindAudio() {
  for (const a of [blindAudioA, blindAudioB]) {
    if (a) {
      a.pause();
      a.removeAttribute("src");
    }
  }
  blindState.playing = false;
  if (blindKeyHandler) {
    window.removeEventListener("keydown", blindKeyHandler);
    blindKeyHandler = null;
  }
}

function activeBlindAudio() {
  return blindState.activeSlot === "A" ? blindAudioA : blindAudioB;
}

function otherBlindAudio() {
  return blindState.activeSlot === "A" ? blindAudioB : blindAudioA;
}

function syncBlindTransport() {
  const act = activeBlindAudio();
  const playBtn = $("ab-play-btn");
  const seek = $("ab-seek");
  const timeEl = $("ab-time");
  if (!act || !playBtn || !seek || !timeEl) return;
  const dur = Number.isFinite(act.duration) && act.duration > 0 ? act.duration : 0;
  playBtn.textContent = act.paused ? "▶" : "⏸";
  seek.max = String(dur || 100);
  seek.value = String(act.currentTime || 0);
  timeEl.textContent = `${fmtTime(act.currentTime || 0)} / ${fmtTime(dur)}`;
  for (const s of ["A", "B"]) {
    const card = $(`ab-card-${s}`);
    if (card) card.style.borderColor = blindState.activeSlot === s ? "var(--accent,#60a5fa)" : "rgba(255,255,255,0.12)";
    const btn = $(`ab-listen-${s}`);
    if (btn) btn.classList.toggle("active", blindState.activeSlot === s);
  }
}

function switchBlindSlot(slot, autoplay = null) {
  if (slot !== "A" && slot !== "B") return;
  const prev = activeBlindAudio();
  const wasPlaying = prev ? !prev.paused : false;
  const tPos = prev ? (prev.currentTime || 0) : 0;
  if (prev) prev.pause();
  blindState.activeSlot = slot;
  const next = activeBlindAudio();
  if (next) {
    try {
      if (Number.isFinite(next.duration) && next.duration > 0) {
        next.currentTime = Math.min(tPos, Math.max(0, next.duration - 0.1));
      } else {
        next.currentTime = tPos;
      }
    } catch {}
    if (autoplay === true || (autoplay === null && wasPlaying)) {
      next.play().catch(() => {});
    }
  }
  syncBlindTransport();
}

function formatRevealInfo(detail, qc) {
  const song = detail?.song || {};
  const opts = detail?.options || {};
  const lines = [
    `${song.title || detail?.id || "—"}`,
    `Seed: ${opts.seed ?? "—"} · Steps: ${opts.steps ?? "—"} · CFG: ${opts.cfg_scale ?? "—"}`,
    `Sampler: ${opts.sampler || "—"} · ${opts.bpm ? `${opts.bpm} BPM` : "BPM —"} · ${opts.keyscale || "Key —"}`,
    `${t("dur.label")}: ${durModeLabel(inferDurationMode(opts))} (${fmtTime(song.seconds || opts.duration || 0)})`,
  ];
  if (opts.plan_caption) lines.push(`Plan: ${String(opts.plan_caption).slice(0, 120)}`);
  if (qc?.dynamic_range) {
    lines.push(
      `QC: ${qc.dynamic_range.integrated_lufs} LUFS · TP ${qc.clipping.true_peak_db} dBTP · Crest ${qc.dynamic_range.crest_factor_db} dB · Corr ${qc.stereo.correlation} · Score ${qc.artifacts.score}`
    );
  }
  return lines.join("\n");
}

function renderBlindBody() {
  const body = $("ab-body");
  if (!body) return;
  if (blindState.phase === "setup") {
    const optsHtml = blindState.candidates
      .map((s) => `<option value="${s.id}">${(s.title || s.id).replace(/[<>]/g, "")}</option>`)
      .join("");
    const defA = blindState.candidates.find((s) => s.id === state.activeId)?.id || blindState.candidates[0]?.id || "";
    const defB = blindState.candidates.find((s) => s.id !== defA)?.id || defA;
    body.innerHTML = `
      <div class="muted" style="font-size:12px;">${t("ab.setupHint")}</div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
        <label style="display:flex;flex-direction:column;gap:4px;font-size:12px;">
          <span class="muted">${t("ab.track1")}</span>
          <select id="ab-pick-1" class="compact-select">${optsHtml}</select>
        </label>
        <label style="display:flex;flex-direction:column;gap:4px;font-size:12px;">
          <span class="muted">${t("ab.track2")}</span>
          <select id="ab-pick-2" class="compact-select">${optsHtml}</select>
        </label>
      </div>
      <label class="chk-row" style="font-size:12px;">
        <input type="checkbox" id="ab-shuffle" checked>
        <span>${t("ab.shuffleLabel")}</span>
      </label>
      <div style="display:flex;justify-content:flex-end;">
        <button type="button" class="pill-btn sm primary" id="ab-start-btn">${t("ab.startBtn")}</button>
      </div>
    `;
    $("ab-pick-1").value = defA;
    $("ab-pick-2").value = defB;
    $("ab-start-btn").onclick = async () => {
      const id1 = $("ab-pick-1").value;
      const id2 = $("ab-pick-2").value;
      if (!id1 || !id2 || id1 === id2) {
        toast(t("ab.needTwo"), "err");
        return;
      }
      const shuffle = $("ab-shuffle").checked;
      const pair = shuffle && Math.random() >= 0.5 ? [id2, id1] : [id1, id2];
      blindState.slots = { A: { id: pair[0], detail: null }, B: { id: pair[1], detail: null } };
      blindState.winner = null;
      blindState.qc = { A: null, B: null };
      blindState.phase = "blind";
      blindState.activeSlot = "A";
      blindAudioA.src = `/api/sessions/${pair[0]}/mp3`;
      blindAudioB.src = `/api/sessions/${pair[1]}/mp3`;
      blindAudioA.load();
      blindAudioB.load();
      renderBlindBody();
      bindBlindKeys();
    };
    return;
  }

  const revealed = blindState.phase === "reveal";
  const badgeA = blindState.winner === "A" ? ` · ★ ${t("ab.picked")}` : "";
  const badgeB = blindState.winner === "B" ? ` · ★ ${t("ab.picked")}` : "";
  body.innerHTML = `
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
      <div id="ab-card-A" style="padding:14px;border-radius:10px;background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.12);display:flex;flex-direction:column;gap:8px;">
        <div style="display:flex;align-items:center;justify-content:space-between;">
          <strong style="font-size:15px;">A${badgeA}</strong>
          <button type="button" class="pill-btn sm" id="ab-listen-A">${t("ab.listenBtn", { slot: "A" })}</button>
        </div>
        <pre id="ab-info-A" class="muted" style="margin:0;white-space:pre-wrap;font-size:11px;font-family:ui-monospace,monospace;">${revealed ? t("ab.loadingMeta") : t("ab.hiddenMeta")}</pre>
      </div>
      <div id="ab-card-B" style="padding:14px;border-radius:10px;background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.12);display:flex;flex-direction:column;gap:8px;">
        <div style="display:flex;align-items:center;justify-content:space-between;">
          <strong style="font-size:15px;">B${badgeB}</strong>
          <button type="button" class="pill-btn sm" id="ab-listen-B">${t("ab.listenBtn", { slot: "B" })}</button>
        </div>
        <pre id="ab-info-B" class="muted" style="margin:0;white-space:pre-wrap;font-size:11px;font-family:ui-monospace,monospace;">${revealed ? t("ab.loadingMeta") : t("ab.hiddenMeta")}</pre>
      </div>
    </div>
    <div style="display:flex;align-items:center;gap:10px;padding:8px 10px;border-radius:8px;background:rgba(0,0,0,0.22);">
      <button type="button" class="pill-btn sm" id="ab-play-btn">▶</button>
      <input id="ab-seek" type="range" min="0" max="100" step="0.1" value="0" style="flex:1;">
      <span id="ab-time" class="muted" style="font-size:12px;font-variant-numeric:tabular-nums;min-width:86px;text-align:right;">0:00 / 0:00</span>
    </div>
    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
      <span class="muted" style="font-size:11px;">${t("ab.shortcutHint")}</span>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        ${revealed ? `
          <button type="button" class="pill-btn sm" id="ab-open-A">${t("ab.openDetail", { slot: "A" })}</button>
          <button type="button" class="pill-btn sm" id="ab-open-B">${t("ab.openDetail", { slot: "B" })}</button>
          <button type="button" class="pill-btn sm primary" id="ab-restart-btn">${t("ab.restartBtn")}</button>
        ` : `
          <button type="button" class="pill-btn sm primary" id="ab-pick-A">${t("ab.pickWinner", { slot: "A" })}</button>
          <button type="button" class="pill-btn sm primary" id="ab-pick-B">${t("ab.pickWinner", { slot: "B" })}</button>
          <button type="button" class="pill-btn sm" id="ab-reveal-btn">${t("ab.revealTieBtn")}</button>
        `}
      </div>
    </div>
  `;
  $("ab-listen-A").onclick = () => switchBlindSlot("A", true);
  $("ab-listen-B").onclick = () => switchBlindSlot("B", true);
  $("ab-play-btn").onclick = () => {
    const act = activeBlindAudio();
    if (!act) return;
    if (act.paused) {
      otherBlindAudio()?.pause();
      act.play().catch(() => {});
    } else {
      act.pause();
    }
    syncBlindTransport();
  };
  $("ab-seek").oninput = (e) => {
    const pos = Number(e.target.value) || 0;
    for (const a of [blindAudioA, blindAudioB]) {
      if (a) {
        try { a.currentTime = pos; } catch {}
      }
    }
    syncBlindTransport();
  };
  if (revealed) {
    $("ab-restart-btn").onclick = () => {
      stopBlindAudio();
      blindState.phase = "setup";
      renderBlindBody();
    };
    $("ab-open-A").onclick = async () => {
      const sid = blindState.slots.A?.id;
      closeAllModals();
      if (sid) (await import("/player-detail.js")).openDetail(sid, false);
    };
    $("ab-open-B").onclick = async () => {
      const sid = blindState.slots.B?.id;
      closeAllModals();
      if (sid) (await import("/player-detail.js")).openDetail(sid, false);
    };
    revealBlindMetadata();
  } else {
    $("ab-pick-A").onclick = () => { blindState.winner = "A"; blindState.phase = "reveal"; renderBlindBody(); };
    $("ab-pick-B").onclick = () => { blindState.winner = "B"; blindState.phase = "reveal"; renderBlindBody(); };
    $("ab-reveal-btn").onclick = () => { blindState.winner = "tie"; blindState.phase = "reveal"; renderBlindBody(); };
  }
  syncBlindTransport();
}

async function revealBlindMetadata() {
  for (const slot of ["A", "B"]) {
    const sid = blindState.slots[slot]?.id;
    const el = $(`ab-info-${slot}`);
    if (!sid || !el) continue;
    try {
      const detail = await api(`/api/sessions/${encodeURIComponent(sid)}`);
      blindState.slots[slot].detail = detail;
      el.textContent = formatRevealInfo(detail, null);
      api("/api/studio/audio/qc", { id: sid, track: "full" })
        .then((qc) => {
          if (blindState.phase === "reveal" && blindState.slots[slot]?.id === sid) {
            blindState.qc[slot] = qc;
            el.textContent = formatRevealInfo(detail, qc);
          }
        })
        .catch(() => {});
    } catch {
      el.textContent = sid;
    }
  }
}

function bindBlindKeys() {
  if (blindKeyHandler) window.removeEventListener("keydown", blindKeyHandler);
  blindKeyHandler = (e) => {
    if (!blindModalEl?.classList.contains("open") || blindState.phase === "setup") return;
    if (["INPUT", "SELECT", "TEXTAREA"].includes(document.activeElement?.tagName)) return;
    if (e.key === "1") { e.preventDefault(); switchBlindSlot("A", true); }
    else if (e.key === "2") { e.preventDefault(); switchBlindSlot("B", true); }
    else if (e.key === " ") { e.preventDefault(); $("ab-play-btn")?.click(); }
  };
  window.addEventListener("keydown", blindKeyHandler);
}

function ensureBlindModal() {
  if (blindModalEl) return blindModalEl;
  blindModalEl = document.createElement("div");
  blindModalEl.className = "modal-backdrop";
  blindModalEl.id = "modal-blind-ab";
  blindModalEl.innerHTML = `
    <div class="modal-card" style="width:min(94vw,660px);padding:18px;display:flex;flex-direction:column;gap:12px;">
      <div class="modal-head" style="padding:0;">
        <h3 id="ab-modal-title"></h3>
        <button type="button" class="circle-btn modal-close" aria-label="关闭">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>
        </button>
      </div>
      <div id="ab-body" style="display:flex;flex-direction:column;gap:12px;"></div>
    </div>
  `;
  document.body.appendChild(blindModalEl);
  blindAudioA = new Audio();
  blindAudioB = new Audio();
  for (const a of [blindAudioA, blindAudioB]) {
    a.preload = "auto";
    a.ontimeupdate = () => { if (a === activeBlindAudio()) syncBlindTransport(); };
    a.onloadedmetadata = () => { if (a === activeBlindAudio()) syncBlindTransport(); };
    a.onended = () => syncBlindTransport();
    a.onplay = () => syncBlindTransport();
    a.onpause = () => syncBlindTransport();
  }
  blindModalEl.querySelector(".modal-close").onclick = () => closeAllModals();
  onModalClose("modal-blind-ab", stopBlindAudio);
  return blindModalEl;
}

export function openBlindCompareModal() {
  const candidates = (Array.isArray(state.sessions) ? state.sessions : []).filter(
    (s) => s?.id && (!s.status || ["complete", "paused"].includes(s.status))
  );
  if (candidates.length < 2) {
    toast(t("ab.needTwo"), "err");
    return;
  }
  ensureBlindModal();
  stopBlindAudio();
  blindState.candidates = candidates;
  blindState.phase = "setup";
  $("ab-modal-title").textContent = t("ab.title");
  renderBlindBody();
  openModal("modal-blind-ab");
}

export function initCreativeTools() {
  initDurationModeUI();
  const abBtn = $("btn-blind-compare");
  if (abBtn) abBtn.onclick = openBlindCompareModal;
}
