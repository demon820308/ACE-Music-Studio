import { $, activeModel, state, WHOLE_SONG_MODELS, getModelCapabilities, supportsReference, isEngineSleeping, api, MODEL_LABELS, showError, toast, openModal, audio, showDialog } from "/core.js";
import { t } from "/i18n.js";
import { clearReference, setMode, resolveEngineLoadView, syncRefControlsUI } from "/composer.js";
import { loadLlmConfig } from "/llm.js";
import { initGuide } from "/guide.js";

export function syncYue2CoverState() {
  const group = $("yue2-plan");
  const direct = $("yue2-direct");
  const flashLm = $("yue2-flash-lm");
  if (!group || !direct) return;
  const cover = getModelCapabilities().yue2Cot && state.mode !== "inspire" && Boolean(state.reference);
  const checked = document.querySelector('input[name="yue2_cot"]:checked');
  if (cover && !direct.disabled) {
    group.dataset.original = checked?.value || "flash_lm";
    if (checked?.value === "off" || checked?.value === "flash_lm") {
      const full = document.querySelector('input[name="yue2_cot"][value="full"]');
      if (full) full.checked = true;
    }
  } else if (!cover && direct.disabled && group.dataset.original) {
    const prev = document.querySelector(`input[name="yue2_cot"][value="${group.dataset.original}"]`);
    if (prev) prev.checked = true;
  }
  direct.disabled = cover;
  if (flashLm) flashLm.disabled = cover;
}

export function syncRetakeVisibility() {
  const recordedModel = state.activeDetail?.options?.model;
  const planOnly = state.activeDetail?.options?.music === false;
  const hide = !getModelCapabilities().retake || WHOLE_SONG_MODELS.has(recordedModel) || planOnly;
  if ($("btn-score-retake")) $("btn-score-retake").hidden = hide;
  import("/retake-studio.js").then((m) => m.syncRetakeAiCompatibility?.()).catch(() => {});
}

function syncModelFormUI(info) {
  const caps = getModelCapabilities(info);
  const model = activeModel(info);
  const whole = !caps.planFields;
  const canStream = caps.streaming;
  const canRef = caps.reference;
  const canScoreOut = caps.scoreOutput;
  const hasYue2Cot = caps.yue2Cot;
  const hasHissy = caps.hissyfilter;

  if (whole) {
    const audioRadio = document.querySelector('input[name="output_mode"][value="audio"]');
    if (audioRadio) audioRadio.checked = true;
    if ($("streaming").dataset.model !== model) $("streaming").checked = false;
  } else if ($("streaming").dataset.model) {
    $("streaming").checked = true;
  }
  $("streaming").dataset.model = whole ? model : "";

  if ($("yue2-plan")) $("yue2-plan").hidden = !hasYue2Cot;
  if ($("output-choice-group")) $("output-choice-group").hidden = !canScoreOut;
  if ($("streaming-choice")) $("streaming-choice").hidden = !canStream;
  if ($("output-mode-row")) $("output-mode-row").hidden = !canStream && !hasYue2Cot && !canScoreOut;

  const coverTab = document.querySelector('.seg-tab[data-mode="cover"]');
  if (coverTab) coverTab.hidden = !canRef;
  if ($("quick-cover")) $("quick-cover").hidden = !canRef;
  if (!canRef && state.reference) {
    clearReference();
    if (state.mode === "cover") setMode("create");
  }
  if (!caps.retake && state.mode === "retake") {
    setMode("create");
  }

  if ($("plan-flash-fields")) $("plan-flash-fields").hidden = !caps.planFields;
  if ($("plan-title")) $("plan-title").textContent = whole ? "时长与语言" : "音乐规划";
  const hideTheory = !caps.theoryFields;
  if ($("plan-subtitle")) $("plan-subtitle").textContent = "";
  for (const [fieldId, inputId] of [["field-bpm", "bpm"], ["field-keyscale", "keyscale"], ["field-timesignature", "timesignature"]]) {
    if ($(fieldId)) $(fieldId).hidden = hideTheory;
    if ($(inputId)) $(inputId).disabled = hideTheory;
  }

  const minV = caps.durationMin;
  const maxV = caps.durationMax;
  for (const input of [$("duration"), $("max_duration")]) {
    if (!input) continue;
    input.min = String(minV);
    input.max = String(maxV);
    input.step = whole ? "1" : "0.01";
    const curVal = Number(input.value);
    if (input.value !== "" && Number.isFinite(curVal)) {
      if (!(input.id === "duration" && whole && curVal === -1)) {
        const clamped = Math.min(maxV, Math.max(minV, whole ? Math.round(curVal) : curVal));
        if (clamped !== curVal) input.value = String(clamped);
      }
    }
  }
  if ($("duration")) {
    if (whole) $("duration").min = "-1";
    $("duration").placeholder = whole ? "-1 · 自动" : "自动";
  }

  document.querySelectorAll(".flash-only-field").forEach((el) => { el.hidden = !caps.planFields; });
  if (!caps.planFields && $("sampling-preset-hint")) $("sampling-preset-hint").hidden = true;
  const hissyRow = $("hissyfilter-row");
  if (hissyRow) {
    const hissyReady = Boolean(info?.hissyfilter) || (info?.readiness === "cold" && state.audioEncoderInstalled === true);
    const canHissy = hasHissy && hissyReady;
    const addonUnknownCold = info?.readiness === "cold" && state.audioEncoderInstalled === undefined;
    hissyRow.hidden = !hasHissy;
    if ($("hissyfilter")) {
      $("hissyfilter").disabled = !canHissy;
      if (!canHissy && $("hissyfilter").value !== "0") {
        $("hissyfilter").value = "0";
        $("hissyfilter").dispatchEvent(new Event("input"));
      }
    }
    if ($("hissyfilter-hint")) $("hissyfilter-hint").hidden = canHissy || state.audioEncoderInstalled === true || addonUnknownCold;
  }
  if ($("sampling-table")) $("sampling-table").hidden = !caps.planFields;
  if ($("sampling-title")) $("sampling-title").textContent = whole ? t("ui.j044") : t("ui.h409");
  $("field-seed")?.classList.toggle("span-full", whole);
  if ($("sampling-subtitle")) $("sampling-subtitle").textContent = "";

  syncYue2CoverState();
  syncRefControlsUI();
  syncRetakeVisibility();
}

let _loadingPollTimer = null;
let _readinessStartedAt = null;
async function syncLoadingBootBar(isLoading, readiness, info = null) {
  const bar = $("engine-boot-bar");
  const textEl = $("engine-boot-text");
  const elapsedEl = $("engine-boot-elapsed");
  const etaEl = $("engine-boot-eta");
  const pctEl = $("engine-boot-pct");
  const fillEl = $("engine-boot-fill");
  if (!isLoading) {
    _readinessStartedAt = null;
    if (_loadingPollTimer) { clearTimeout(_loadingPollTimer); _loadingPollTimer = null; }
    if (bar?.dataset.source === "readiness") {
      bar.hidden = true;
      bar.classList.remove("is-task");
      delete bar.dataset.source;
    }
    return;
  }
  if (!_readinessStartedAt) _readinessStartedAt = Date.now();
  if (bar && bar.dataset.source === "task") return;
  if (bar && textEl && pctEl && fillEl && (bar.hidden || bar.dataset.source === "readiness")) {
    const eng = await api("/api/studio/engine/stage").catch(() => null);
    if (bar.dataset.source === "task") return;
    const view = resolveEngineLoadView(eng, info || state.modelInfo, _readinessStartedAt, Date.now());
    const elapsedSec = Math.max(0, Math.floor((Date.now() - _readinessStartedAt) / 1000));
    bar.dataset.source = "readiness";
    bar.hidden = false;
    bar.classList.remove("error", "is-task");
    bar.title = view.label;
    textEl.textContent = view.label;
    if (elapsedEl) elapsedEl.textContent = elapsedSec > 0 ? `已运行 ${elapsedSec}s` : "";
    if (etaEl) etaEl.textContent = view.etaText || "";
    pctEl.textContent = view.countText || `${view.current}%`;
    fillEl.classList.remove("is-indeterminate");
    fillEl.style.width = `${Math.max(2, view.current)}%`;
  }
  if (!_loadingPollTimer) {
    _loadingPollTimer = setTimeout(() => { _loadingPollTimer = null; refreshStatus(); }, 1500);
  }
}

// --- Service & Cover Health ---
export async function refreshStatus() {
  const epoch = state.modelEpoch || 0;
  let serviceState = "err";
  let serviceLabel = "服务未连接";
  try {
    const info = await api("/api/info");
    if ((state.modelEpoch || 0) !== epoch) return;
    state.modelInfo = info;
    const modelName = MODEL_LABELS[info.model || "flash"] || info.model || "ACE Music V1 Flash";
    const prec = (!info.model || info.model === "flash") && info.flash_precision ? ` (${info.flash_precision})` : "";
    const isReady = info.readiness === "ready";
    const isSleeping = isEngineSleeping(info);
    const isLoading = !isReady && !isSleeping && Boolean(info.readiness) && info.readiness !== "idle" && info.readiness !== "failed";
    const isBusy = Boolean(info.busy || info.running?.length || info.queued?.length || state.isRunning);
    syncLoadingBootBar(isLoading, info.readiness, info);
    serviceState = isReady ? "ok" : "warn";
    serviceLabel = isReady
      ? "引擎就绪"
      : (isSleeping ? "按需待命（未加载模型）" : (info.readiness === "idle" ? "待加载模型" : (info.readiness || "启动中")));
    $("dot-service").className = `dot ${serviceState}`;
    $("txt-service").textContent = isReady ? "就绪" : (isSleeping ? "待加载" : (info.readiness || "启动中"));
    $("txt-device").textContent = `${modelName}${prec} · ${info.audio_device || ""}`.trim();
    if ($("txt-rail-model")) $("txt-rail-model").textContent = `${modelName}${prec}`.trim();
    if ($("btn-rail-model")) $("btn-rail-model").title = t("settings.currentModelTitle", { model: `${modelName}${prec}`.trim() });
    syncLoraBadge(info.lora);
    syncModelFormUI(info);
    if (state.launchDecoderHalf === undefined) {
      api("/api/launch").then(syncLaunchDecoderHalf).catch(() => {});
    }
    if (state.audioEncoderInstalled === undefined) {
      api("/api/studio/addons/status").then(syncAddonStatus).catch(() => {});
    }
    if (info.model === "yue2" && sessionStorage.getItem("yue2_handoff")) {
      window.dispatchEvent(new CustomEvent("studio-yue2-handoff"));
    }
    if (isSleeping) {
      $("dot-cover").className = "dot warn";
      $("txt-cover").textContent = "待加载";
      $("dot-overall").className = "dot warn";
      $("txt-overall").textContent = serviceLabel;
      $("btn-status-pill").title = t("settings.engineStatusTitle", { status: serviceLabel });
      window.dispatchEvent(new CustomEvent("studio-engine-status", { detail: { info, isReady, isSleeping, isBusy } }));
      return;
    }
    window.dispatchEvent(new CustomEvent("studio-engine-status", { detail: { info, isReady, isSleeping, isBusy } }));
  } catch {
    $("dot-service").className = "dot err";
    $("txt-service").textContent = "未连接";
    syncLoraBadge(null);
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
  $("btn-status-pill").title = t("settings.engineStatusTitle", { status: overallText });
}

function positionStatusPopover() {
  const pop = $("status-popover");
  const btn = $("btn-status-pill");
  if (!pop || !btn) return;
  const r = btn.getBoundingClientRect();
  const collapsed = $("left-rail")?.classList.contains("collapsed");
  if (collapsed) {
    pop.style.left = `${Math.max(12, r.right + 10)}px`;
    pop.style.width = "";
  } else {
    pop.style.left = `${r.left}px`;
    pop.style.width = `${r.width}px`;
  }
  pop.style.bottom = `${window.innerHeight - r.top + 8}px`;
}

let _metricsTimer = null;
let _metricsInFlight = false;

function setMetricBar(barEl, pct) {
  if (!barEl) return;
  const clamped = Number.isFinite(pct) ? Math.max(0, Math.min(100, pct)) : 0;
  barEl.style.width = `${clamped}%`;
  barEl.classList.toggle("err", clamped >= 90);
  barEl.classList.toggle("warn", clamped >= 75 && clamped < 90);
}

function fmtGb(v) {
  if (!Number.isFinite(v)) return "--";
  if (v >= 100 || Math.abs(v - Math.round(v)) < 0.05) return `${Math.round(v)}`;
  return v.toFixed(1);
}

async function refreshSystemMetrics() {
  if (_metricsInFlight) return;
  _metricsInFlight = true;
  try {
    const m = await api("/api/studio/system/metrics");
    const cpuTxt = $("txt-metric-cpu");
    const memTxt = $("txt-metric-mem");
    const gpuTxt = $("txt-metric-gpu");
    if (cpuTxt) {
      cpuTxt.textContent = Number.isFinite(m.cpu_percent) ? `${Math.round(m.cpu_percent)}%` : "--";
      setMetricBar($("bar-metric-cpu"), m.cpu_percent);
    }
    if (memTxt) {
      if (Number.isFinite(m.mem_percent) && Number.isFinite(m.mem_used_gb) && Number.isFinite(m.mem_total_gb)) {
        memTxt.textContent = `${Math.round(m.mem_percent)}% · ${fmtGb(m.mem_used_gb)}/${fmtGb(m.mem_total_gb)}G`;
        $("row-metric-mem").title = `${m.mem_used_gb.toFixed(1)} / ${m.mem_total_gb.toFixed(1)} GB (${m.mem_percent.toFixed(1)}%)`;
      } else {
        memTxt.textContent = "--";
      }
      setMetricBar($("bar-metric-mem"), m.mem_percent);
    }
    if (gpuTxt) {
      const g = m.gpu;
      if (g && (Number.isFinite(g.percent) || Number.isFinite(g.vram_percent))) {
        const utilStr = Number.isFinite(g.percent) ? `${Math.round(g.percent)}%` : "--";
        const hasVram = Number.isFinite(g.vram_used_mb) && Number.isFinite(g.vram_total_mb) && g.vram_total_mb > 0;
        const usedGb = hasVram ? g.vram_used_mb / 1024 : null;
        const totalGb = hasVram ? g.vram_total_mb / 1024 : null;
        gpuTxt.textContent = hasVram ? `${utilStr} · ${fmtGb(usedGb)}/${fmtGb(totalGb)}G` : utilStr;
        $("row-metric-gpu").title = hasVram
          ? t("status.gpuTooltip", { name: g.name || "GPU", util: Number.isFinite(g.percent) ? Math.round(g.percent) : "--", used: usedGb.toFixed(1), total: totalGb.toFixed(1) })
          : (g.name || "GPU");
        setMetricBar($("bar-metric-gpu"), Number.isFinite(g.percent) ? g.percent : g.vram_percent);
      } else {
        gpuTxt.textContent = "--";
        $("row-metric-gpu").title = t("status.gpuUnavailable");
        setMetricBar($("bar-metric-gpu"), 0);
      }
    }
  } catch {
    // Keep last displayed metrics if transient poll fails.
  } finally {
    _metricsInFlight = false;
  }
}

function syncMetricsPolling() {
  const shouldPoll = $("status-popover")?.classList.contains("open") && !document.hidden;
  if (shouldPoll && !_metricsTimer) {
    refreshSystemMetrics();
    _metricsTimer = setInterval(refreshSystemMetrics, 2000);
  } else if (!shouldPoll && _metricsTimer) {
    clearInterval(_metricsTimer);
    _metricsTimer = null;
  }
}

function setStatusPopoverOpen(open) {
  const pop = $("status-popover");
  const btn = $("btn-status-pill");
  if (open) positionStatusPopover();
  pop.classList.toggle("open", open);
  btn.setAttribute("aria-expanded", String(open));
  syncMetricsPolling();
}
document.addEventListener("visibilitychange", syncMetricsPolling);
window.addEventListener("resize", () => {
  if ($("status-popover")?.classList.contains("open")) positionStatusPopover();
});
$("btn-status-pill").onclick = (e) => {
  e.stopPropagation();
  setStatusPopoverOpen(!$("status-popover").classList.contains("open"));
};
document.addEventListener("click", (e) => {
  const pop = $("status-popover");
  if (pop.classList.contains("open") && !pop.contains(e.target) && !$("btn-status-pill").contains(e.target)) {
    setStatusPopoverOpen(false);
  }
  const mPop = $("model-popover");
  if (mPop?.classList.contains("open") && !mPop.contains(e.target) && !$("btn-rail-model").contains(e.target)) {
    setModelPopoverOpen(false);
  }
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    if ($("status-popover").classList.contains("open")) setStatusPopoverOpen(false);
    if ($("model-popover")?.classList.contains("open")) setModelPopoverOpen(false);
  }
});

const MODEL_CATALOG = [
  { id: "flash", label: "ACE Music V1 Flash", desc: "综合首选，支持流式生成与局部重绘，风格均衡、指令遵循强。" },
  { id: "yue2", label: "YuE2", desc: "中文流行与人声表现首选，支持旋律规划与整曲生成。" },
  { id: "ace-step-1.5", label: "ACE-Step 1.5", desc: "开源整曲生成模型，支持 2B / 4B (XL) 与 Turbo 加速。" },
  { id: "ace-step-1.0", label: "ACE-Step 1.0", desc: "开源经典整曲模型，轻量稳定。" },
];
let _installedModelsCache = null;

function isModelInstalled(id, installed) {
  if (!installed) return null;
  if (id === "ace-step-1.5") return Array.isArray(installed.step15) && installed.step15.length > 0;
  if (id === "ace-step-1.0") return Boolean(installed.step10);
  return Boolean(installed[id]);
}

function renderModelPopover(installed) {
  const list = $("model-pop-list");
  if (!list) return;
  const cur = activeModel();
  list.innerHTML = "";
  for (const item of MODEL_CATALOG) {
    const isActive = item.id === cur;
    const ok = isModelInstalled(item.id, installed);
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `model-pop-item${isActive ? " active" : ""}`;
    btn.innerHTML = `
      <div class="model-pop-head">
        <span class="model-pop-title-wrap">
          <span class="model-pop-title">${item.label}</span>
          ${isActive ? '<span class="model-pop-check" aria-label="当前使用"><svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg></span>' : ""}
        </span>
        ${ok !== null ? `<span class="model-pop-tag${ok ? " ok" : ""}">${ok ? "已安装" : "未安装"}</span>` : ""}
      </div>
      <div class="model-pop-desc">${item.desc}</div>
    `;
    btn.onclick = () => switchModelFromRail(item, ok);
    list.appendChild(btn);
  }
}

function resetWorkspaceForModel(targetModel) {
  state.modelEpoch = (state.modelEpoch || 0) + 1;
  state.pollToken = (state.pollToken || 0) + 1;
  state.pendingGenToken = (state.pendingGenToken || 0) + 1;
  state.inspireExpanded = null;
  state.launchDecoderHalf = undefined;

  if (state.reference) {
    if (!supportsReference(targetModel)) {
      clearReference();
    } else if (targetModel === "ace-step-1.5") {
      state.reference.direct = true;
      state.reference.styleSource = "direct";
      if ($("ref-shift-row")) $("ref-shift-row").hidden = true;
    } else if (state.reference.direct) {
      state.reference.direct = false;
      state.reference.styleSource = "external";
      if (!state.reference.abc) state.reference.status = "idle";
      if ($("ref-shift-row")) $("ref-shift-row").hidden = false;
    }
  }
  const nextInfo = { model: targetModel, readiness: "cold", lora: null, flash_precision: null, hissyfilter: false };
  state.modelInfo = nextInfo;
  syncLoraBadge(null);
  syncModelFormUI(nextInfo);
}

export async function switchModelTo(modelId, installed = null) {
  if (modelId === activeModel()) return false;
  const item = MODEL_CATALOG.find((m) => m.id === modelId) || { id: modelId, label: MODEL_LABELS[modelId] || modelId };
  if (installed === false) {
    toast(`${item.label} 尚未安装，已打开模型中心`, "err");
    window.dispatchEvent(new CustomEvent("studio-open-model-hub", { detail: { tab: "generation" } }));
    return false;
  }
  try {
    const launch = launchPlanCache || await api("/api/launch").catch(() => null);
    if (launch?.model_source === "cli") {
      showError("当前以命令行参数固定了模型，需修改启动参数后切换。");
      return false;
    }
    const ok = await showDialog({
      title: t("settings.switchModelTitle", { label: item.label }),
      message: t("settings.switchModelMsg", { warn: "" }),
    });
    if (!ok) return false;
    const payload = { model: item.id };
    toast(t("settings.switchingModel", { label: item.label }));
    await api("/api/studio/models/hub/switch", payload);
    resetWorkspaceForModel(item.id);
    launchPlanCache = null;
    await refreshStatus();
    if (item.id === "yue2" && sessionStorage.getItem("yue2_handoff")) {
      window.dispatchEvent(new CustomEvent("studio-yue2-handoff"));
    }
    toast(`已切换至 ${item.label}`);
    return true;
  } catch (err) {
    showError(err.message);
    return false;
  }
}

const RECOMMENDED_LAUNCH_KEYS = [
  "precision",
  "staged",
  "low_vram",
  "split_vocab",
  "audio_vram_gib",
  "gpu_memory_utilization",
  "kv_cache_memory_bytes",
];

function buildCleanLaunchPayload(launchData, overrides = {}) {
  const saved = launchData?.saved || {};
  const rec = launchData?.recommended || {};
  const out = { ...saved };
  if ((overrides.mode || out.mode) === "manual") {
    for (const key of RECOMMENDED_LAUNCH_KEYS) {
      if (out[key] === undefined && rec[key] !== undefined) out[key] = rec[key];
    }
  }
  Object.assign(out, overrides);
  delete out.runtime;
  delete out.lora;
  delete out.lora_scale;
  return out;
}

export async function optimizeHighQualityAndRestart({ disableDecoderHalf = false, installAudioEncoder = false, onStatus } = {}) {
  if (!disableDecoderHalf && !installAudioEncoder) return false;
  try {
    let titleKey = "comp.presetHqOptimizeTitle";
    let msgKey = "comp.presetHqOptimizeMsg";
    if (disableDecoderHalf && !installAudioEncoder) {
      titleKey = "comp.presetDisableDecoderHalfTitle";
      msgKey = "comp.presetDisableDecoderHalfMsg";
    } else if (!disableDecoderHalf && installAudioEncoder) {
      titleKey = "comp.installAudioEncoderTitle";
      msgKey = "comp.installAudioEncoderMsg";
    }
    const ok = await showDialog({
      title: t(titleKey),
      message: t(msgKey),
    });
    if (!ok) return false;

    if (installAudioEncoder) {
      const snap = await api("/api/studio/addons/audio-encoder", {});
      if (!snap?.task_id) throw new Error(t("comp.installAudioEncoderFailed"));
      while (true) {
        await new Promise((r) => setTimeout(r, 1200));
        const cur = await api(`/api/studio/tasks/${encodeURIComponent(snap.task_id)}`);
        if (cur?.label && onStatus) onStatus(cur.label);
        if (cur?.status === "done") break;
        if (cur?.status === "error") {
          throw new Error(cur.error || t("comp.installAudioEncoderFailed"));
        }
      }
      state.audioEncoderInstalled = true;
    }

    const [settings, launchData] = await Promise.all([
      api("/api/settings"),
      api("/api/launch").catch(() => null),
    ]);
    const nextLaunch = buildCleanLaunchPayload(
      launchData,
      disableDecoderHalf ? { mode: "manual", decoder_half: false } : {}
    );
    await api("/api/settings", {
      models: settings?.models || "",
      audio: settings?.audio || "",
      launch: nextLaunch,
    });
    const toastKey = disableDecoderHalf && installAudioEncoder
      ? "comp.presetHqRestarting"
      : (disableDecoderHalf ? "comp.presetRestartingEngine" : "comp.installAudioEncoderRestarting");
    toast(t(toastKey), "ok");
    waitForServiceRestart();
    return true;
  } catch (err) {
    showError(err.message);
    return false;
  }
}

async function switchModelFromRail(item, installed) {
  setModelPopoverOpen(false);
  await switchModelTo(item.id, installed);
}

function setModelPopoverOpen(open) {
  const pop = $("model-popover");
  const btn = $("btn-rail-model");
  if (!pop || !btn) return;
  if (open) {
    const r = btn.getBoundingClientRect();
    const collapsed = $("left-rail")?.classList.contains("collapsed");
    pop.style.left = `${Math.max(12, collapsed ? r.right + 10 : r.left)}px`;
    pop.style.top = `${Math.max(12, collapsed ? r.top : r.bottom + 8)}px`;
    renderModelPopover(_installedModelsCache);
    Promise.all([
      api("/api/models/installed").catch(() => null),
      api("/api/launch").catch(() => null),
    ]).then(([installed, launch]) => {
      if (installed) _installedModelsCache = installed;
      if (launch) launchPlanCache = launch;
      if (pop.classList.contains("open")) renderModelPopover(_installedModelsCache);
    });
  }
  pop.classList.toggle("open", open);
  btn.setAttribute("aria-expanded", String(open));
}

if ($("btn-rail-model")) {
  $("btn-rail-model").onclick = (e) => {
    e.stopPropagation();
    setStatusPopoverOpen(false);
    setModelPopoverOpen(!$("model-popover").classList.contains("open"));
  };
}

let _lastLaunchWarning = "";
export function reportLaunchIssues(launch) {
  if (!launch) return;
  const parts = [];
  if (launch.lora_error) parts.push(`LoRA 加载失败：${launch.lora_error}`);
  if (launch.model_restored) {
    const logNote = launch.log ? `（日志：${launch.log}）` : "";
    parts.push(`模型切换失败，已自动恢复原模型${logNote}`);
  }
  const msg = parts.join("；");
  if (msg && msg !== _lastLaunchWarning) {
    _lastLaunchWarning = msg;
    showError(msg);
  }
}

function syncLoraBadge(lora) {
  const dot = $("dot-lora-active");
  const btn = $("btn-lora-open");
  if (dot) dot.hidden = !lora;
  if (btn) {
    btn.title = lora
      ? `LoRA 已挂载：${lora.name} (缩放 ${lora.scale ?? 1})`
      : "LoRA 挂载";
  }
  const loadedName = (lora?.name || "").toLowerCase();
  document.querySelectorAll("#style-chips .mini-tag[data-trigger]").forEach((c) => {
    c.hidden = !loadedName.includes(c.dataset.trigger.toLowerCase());
  });
}

function formatBytes(bytes) {
  if (!bytes) return "";
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${bytes} B`;
}

function setLoraScaleValue(val) {
  const num = Math.min(2, Math.max(0.05, Number(val) || 1));
  const rounded = Math.round(num * 20) / 20;
  $("lora-scale").value = String(rounded);
  $("lora-scale-num").value = String(rounded);
  for (const b of document.querySelectorAll("[data-lora-preset]")) {
    b.classList.toggle("active", Math.abs(Number(b.dataset.loraPreset) - rounded) < 0.001);
  }
}

function renderLoraActiveCard(info, launch) {
  const active = info?.lora || null;
  const saved = launch?.saved || {};
  const dot = $("lora-active-dot");
  const title = $("lora-active-title");
  const sub = $("lora-active-sub");
  if (launch?.lora_error) {
    dot.className = "dot err";
    title.textContent = "LoRA 加载失败";
    sub.textContent = launch.lora_error;
    return;
  }
  if (active) {
    dot.className = "dot ok";
    title.textContent = `当前生效：${active.name}`;
    const sha = active.sha256 ? ` · SHA256 ${String(active.sha256).slice(0, 8)}` : "";
    sub.textContent = `缩放 ${active.scale ?? 1}${sha}`;
  } else if (saved.lora) {
    dot.className = "dot warn";
    title.textContent = "已保存 LoRA 配置（待重启生效）";
    sub.textContent = `${saved.lora}（缩放 ${saved.lora_scale ?? 1}）`;
  } else {
    dot.className = "dot";
    title.textContent = "当前未挂载 LoRA";
    sub.textContent = "正在使用原版基础模型生成";
  }
}

function renderLoraLibrary(lib) {
  const list = $("lora-list");
  if (!list) return;
  if (lib?.dir && $("lora-dir-hint")) {
    $("lora-dir-hint").textContent = lib.dir;
    $("lora-dir-hint").title = lib.dir;
  }
  const items = lib?.items || [];
  const curPath = ($("lora-path").value || "").trim().toLowerCase();
  list.innerHTML = "";
  if (!items.length) {
    const empty = document.createElement("div");
    empty.className = "lora-empty muted";
    empty.textContent = "未在本地 LoRA 目录发现权重。可点击右上角「导入文件」，或直接将 .safetensors 放入该目录后点「刷新」。";
    list.appendChild(empty);
    return;
  }
  for (const item of items) {
    const row = document.createElement("button");
    row.type = "button";
    const isSelected = curPath && (curPath === item.path.toLowerCase() || curPath.endsWith(`/${item.filename.toLowerCase()}`) || curPath.endsWith(`\\${item.filename.toLowerCase()}`));
    row.className = `lora-item${isSelected ? " selected" : ""}`;

    const main = document.createElement("div");
    main.className = "lora-item-main";
    const name = document.createElement("div");
    name.className = "lora-item-name";
    name.textContent = item.name;
    const metaParts = [];
    if (item.size_bytes) metaParts.push(formatBytes(item.size_bytes));
    if (item.rank) metaParts.push(`Rank ${item.rank}`);
    if (item.alpha) metaParts.push(`Alpha ${item.alpha}`);
    if (item.base_model) metaParts.push(item.base_model.split("/").pop());
    const meta = document.createElement("div");
    meta.className = "lora-item-meta muted";
    meta.textContent = metaParts.join(" · ") || item.path;
    main.append(name, meta);

    const badge = document.createElement("span");
    badge.className = "lora-item-tag";
    badge.textContent = isSelected ? "已选" : (item.kind === "dir" ? "目录" : "权重");

    row.append(main, badge);
    row.onclick = () => {
      $("lora-path").value = item.path;
      renderLoraLibrary(lib);
    };
    list.appendChild(row);
  }
}

let _loraLibCache = null;
async function loadLoraModalData() {
  const [launch, info, lib] = await Promise.all([
    api("/api/launch"),
    api("/api/info").catch(() => null),
    api("/api/studio/loras").catch(() => null),
  ]);
  reportLaunchIssues(launch);
  if (info) {
    state.modelInfo = info;
    syncLoraBadge(info.lora);
  }
  const saved = launch.saved || {};
  if (!$("lora-path").value.trim() || saved.lora) {
    $("lora-path").value = saved.lora || $("lora-path").value || "";
  }
  setLoraScaleValue(saved.lora_scale ?? info?.lora?.scale ?? 1);
  renderLoraActiveCard(info, launch);
  _loraLibCache = lib;
  renderLoraLibrary(lib);
  if (launch.model_source === "cli") {
    $("lora-status").textContent = "当前以命令行 --models 启动，修改 LoRA 需重启服务生效。";
  }
}

$("btn-lora-open").onclick = async () => {
  openModal("modal-lora");
  $("lora-status").textContent = "";
  $("lora-path").value = "";
  try {
    await loadLoraModalData();
  } catch (err) { $("lora-status").textContent = err.message; }
};
$("btn-lora-refresh").onclick = async () => {
  $("lora-status").textContent = "正在扫描本地 LoRA 目录…";
  try {
    _loraLibCache = await api("/api/studio/loras");
    renderLoraLibrary(_loraLibCache);
    $("lora-status").textContent = t("settings.loraRefreshed", { n: _loraLibCache.items?.length || 0 });
  } catch (err) { $("lora-status").textContent = err.message; }
};
$("btn-lora-import").onclick = () => $("lora-file-input")?.click();
$("lora-file-input").onchange = async (e) => {
  const file = e.target.files?.[0];
  e.target.value = "";
  if (!file) return;
  const btn = $("btn-lora-import");
  btn.disabled = true;
  $("lora-status").textContent = `正在导入 ${file.name} (${formatBytes(file.size)})…`;
  try {
    const res = await fetch("/api/studio/loras/import", {
      method: "POST",
      headers: { "X-Filename": encodeURIComponent(file.name) },
      body: file,
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    $("lora-path").value = data.path;
    _loraLibCache = await api("/api/studio/loras").catch(() => _loraLibCache);
    renderLoraLibrary(_loraLibCache);
    $("lora-status").textContent = t("settings.loraImported", { path: data.path });
  } catch (err) {
    $("lora-status").textContent = err.message;
  } finally {
    btn.disabled = false;
  }
};
$("btn-lora-clear-path").onclick = () => {
  $("lora-path").value = "";
  renderLoraLibrary(_loraLibCache);
};
$("lora-path").oninput = () => renderLoraLibrary(_loraLibCache);
$("lora-scale").oninput = () => setLoraScaleValue($("lora-scale").value);
$("lora-scale-num").onchange = () => setLoraScaleValue($("lora-scale-num").value);
for (const b of document.querySelectorAll("[data-lora-preset]")) {
  b.onclick = () => setLoraScaleValue(b.dataset.loraPreset);
}
$("btn-lora-insert-trigger").onclick = () => {
  const cap = $("caption");
  if (!cap) return;
  const val = cap.value.trimStart();
  if (!val.toLowerCase().startsWith("hoppouai,")) {
    cap.value = val ? `hoppouai, ${val}` : "hoppouai, ";
    cap.dispatchEvent(new Event("input", { bubbles: true }));
  }
  $("lora-status").textContent = "已在风格提示词开头加入触发词 hoppouai, ";
};

initGuide();

async function applyLora(unload) {
  const applyBtn = $("btn-lora-apply");
  const removeBtn = $("btn-lora-remove");
  const pathVal = $("lora-path").value.trim();
  const scaleVal = Number($("lora-scale").value);
  if (!unload && !pathVal) {
    $("lora-status").textContent = "请先选择或输入 LoRA 路径";
    return;
  }
  if (!unload && !(scaleVal > 0 && scaleVal <= 2)) {
    $("lora-status").textContent = "权重缩放需在 0.05 ~ 2.0 之间";
    return;
  }
  applyBtn.disabled = true;
  removeBtn.disabled = true;
  try {
    const [launch, settings] = await Promise.all([api("/api/launch"), api("/api/settings")]);
    const next = { mode: "auto", ...(launch.saved || {}), lora: unload ? null : pathVal };
    if (unload) delete next.lora_scale;
    else next.lora_scale = scaleVal;
    await api("/api/settings", { models: settings.models, audio: settings.audio, launch: next });
    if (unload) {
      if (state.modelInfo) state.modelInfo.lora = null;
      syncLoraBadge(null);
    }
    $("lora-status").textContent = unload ? "已卸载 LoRA，正在重启推理服务…" : "已保存并应用 LoRA，正在重启推理服务…";
    setTimeout(() => {
      refreshStatus().catch(() => {});
      if ($("modal-lora")?.classList.contains("open")) {
        loadLoraModalData().catch(() => {});
      }
    }, 2500);
  } catch (err) {
    $("lora-status").textContent = err.message;
  } finally {
    applyBtn.disabled = false;
    removeBtn.disabled = false;
  }
}
$("btn-lora-apply").onclick = () => applyLora(false);
$("btn-lora-remove").onclick = () => applyLora(true);

const LAUNCH_SWITCH_LABELS = {
  low_vram: "低显存模式",
  split_vocab: "词表拆分",
  decoder_half: "半精度解码器",
};
let launchPlanCache = null;
let lmPrecisionStatusMap = null;

function syncCfgPrecisionHint() {
  const wrap = $("cfg-precision-status");
  const textEl = $("cfg-precision-status-text");
  const btn = $("btn-cfg-precision-download");
  if (!wrap || !textEl || !btn) return;
  const prec = $("cfg-precision")?.value || "";
  if (!lmPrecisionStatusMap || selectedLaunchMode() !== "manual" || !prec) {
    wrap.hidden = true;
    return;
  }
  const installed = Boolean(lmPrecisionStatusMap[prec]);
  wrap.hidden = false;
  textEl.textContent = installed ? "已下载，可直接切换使用" : "未下载该精度模型";
  textEl.style.color = installed ? "var(--ok, #22c55e)" : "var(--warn, #f59e0b)";
  btn.hidden = installed;
}

function renderLmPrecisionStatuses(data) {
  const list = data?.precisions;
  if (!Array.isArray(list)) {
    lmPrecisionStatusMap = null;
    syncCfgPrecisionHint();
    return;
  }
  lmPrecisionStatusMap = {};
  for (const item of list) lmPrecisionStatusMap[item.id] = Boolean(item.installed);
  const sel = $("cfg-precision");
  if (sel) {
    for (const opt of sel.options) {
      if (!opt.value) continue;
      const badge = lmPrecisionStatusMap[opt.value] ? "已下载" : "未下载";
      opt.textContent = `${opt.value.toUpperCase()}（${badge}）`;
    }
  }
  syncCfgPrecisionHint();
}

function pickPrimaryGpu(gpus = []) {
  return gpus.find((g) => ["nvidia", "apple", "amd", "musa"].includes(g.vendor)) || gpus[0] || null;
}
function selectedSettingsModel() {
  return document.querySelector('input[name="cfg-model"]:checked')?.value || "flash";
}
function selectedLaunchMode() {
  return document.querySelector('input[name="cfg-launch-mode"]:checked')?.value || "auto";
}
function syncLaunchDecoderHalf(launch) {
  if (!launch) return;
  state.launchDecoderHalf = Boolean(launch?.applied?.decoder_half);
  window.dispatchEvent(new Event("studio-launch-updated"));
}
function syncAddonStatus(status) {
  if (!status) return;
  state.audioEncoderInstalled = Boolean(status.audio_encoder);
  if (state.modelInfo) syncModelFormUI(state.modelInfo);
  window.dispatchEvent(new Event("studio-launch-updated"));
}
function syncLaunchPresetUI() {
  const row = $("cfg-launch-preset-row");
  if (!row) return;
  const mlx = launchPlanCache?.recommended?.runtime === "mlx";
  row.hidden = mlx;
  const low = Boolean($("cfg-low-vram")?.checked);
  const split = Boolean($("cfg-split-vocab")?.checked);
  const half = Boolean($("cfg-decoder-half")?.checked);
  const active = (low && split && half) ? "low_vram" : (!half ? "high_quality" : null);
  document.querySelectorAll("[data-launch-preset]").forEach((btn) => {
    const on = btn.dataset.launchPreset === active;
    btn.classList.toggle("on", on);
    btn.setAttribute("aria-pressed", String(on));
  });
}
function applyLaunchPreset(key) {
  const manualRadio = document.querySelector('input[name="cfg-launch-mode"][value="manual"]');
  if (manualRadio && !manualRadio.checked) {
    manualRadio.checked = true;
    syncLaunchModeUI();
  }
  if (key === "low_vram") {
    $("cfg-low-vram").checked = true;
    $("cfg-split-vocab").checked = true;
    $("cfg-decoder-half").checked = true;
    $("cfg-audio-vram").disabled = false;
    if (!$("cfg-audio-vram").value) {
      $("cfg-audio-vram").value = String(launchPlanCache?.recommended?.audio_vram_gib ?? 4);
    }
  } else if (key === "high_quality") {
    $("cfg-decoder-half").checked = false;
  }
  syncLaunchPresetUI();
}
function fillManualFields(choices) {
  $("cfg-precision").value = choices.precision ?? "";
  $("cfg-staged").value = String(choices.staged ?? true);
  $("cfg-low-vram").checked = Boolean(choices.low_vram);
  $("cfg-split-vocab").checked = Boolean(choices.split_vocab);
  $("cfg-decoder-half").checked = Boolean(choices.decoder_half);
  $("cfg-audio-vram").value = choices.audio_vram_gib ?? "";
  $("cfg-gpu-util").value = choices.gpu_memory_utilization ?? "";
  $("cfg-kv-mib").value = choices.kv_cache_memory_bytes ? String(choices.kv_cache_memory_bytes / (1024 * 1024)) : "";
  $("cfg-audio-vram").disabled = !$("cfg-low-vram").checked;
  syncLaunchPresetUI();
}
function syncLaunchModeUI() {
  const isManual = selectedLaunchMode() === "manual";
  if (!isManual && launchPlanCache?.recommended) {
    fillManualFields({
      ...launchPlanCache.recommended,
      staged: true,
      precision: "",
      gpu_memory_utilization: null,
      kv_cache_memory_bytes: null,
    });
  }
  $("cfg-manual-fieldset").disabled = !isManual;
  if (isManual) $("cfg-audio-vram").disabled = !$("cfg-low-vram").checked;
  syncCfgPrecisionHint();
  syncLaunchPresetUI();
}
function syncModelSectionUI() {
  const model = selectedSettingsModel();
  $("cfg-step15-box").hidden = model !== "ace-step-1.5";
  $("cfg-flash-box").hidden = model !== "flash";
}

function renderRuntimeSummary(info, launch) {
  const gpu = pickPrimaryGpu(launch?.hardware?.gpus);
  const appliedPrec = (launch?.applied?.precision || info?.flash_precision || "").toUpperCase();
  const modelName = MODEL_LABELS[info?.model || launch?.model || "flash"] || info?.model || "ACE Music V1 Flash";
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

export async function openSettingsModal(expandLlm = false) {
  openModal("modal-settings");
  $("settings-status").textContent = "";
  $("settings-status").classList.remove("is-error");
  $("btn-settings-save").disabled = false;
  if ($("llm-settings-details")) $("llm-settings-details").open = Boolean(expandLlm);
  loadLlmConfig();
  try {
    const [cfg, launch, info, installed, precisions, addonStatus] = await Promise.all([
      api("/api/settings"),
      api("/api/launch"),
      api("/api/info").catch(() => null),
      api("/api/models/installed").catch(() => null),
      api("/api/studio/models/precisions").catch(() => null),
      api("/api/studio/addons/status").catch(() => null),
    ]);
    launchPlanCache = launch;
    syncLaunchDecoderHalf(launch);
    syncAddonStatus(addonStatus);
    reportLaunchIssues(launch);
    renderRuntimeSummary(info, launch);
    renderInstalledBadges(installed);
    renderLmPrecisionStatuses(precisions);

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
      const mode = launch.mode === "manual" ? "manual" : "auto";
      const recStaged = mode === "auto" ? (launch.applied?.staged ?? true) : true;
      const recParts = [
        ...(mlx ? [] : [String(plan.precision || "").toUpperCase()]),
        recStaged ? "分阶段" : "流式",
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

      document.querySelector(`input[name="cfg-launch-mode"][value="${mode}"]`).checked = true;
      const saved = launch.saved || {};
      fillManualFields(mode === "manual"
        ? {
            ...plan,
            ...saved,
            staged: saved.staged ?? true,
            precision: saved.precision ?? "",
            gpu_memory_utilization: saved.gpu_memory_utilization ?? "",
            kv_cache_memory_bytes: saved.kv_cache_memory_bytes ?? null,
          }
        : { ...plan, staged: true, precision: "", gpu_memory_utilization: null, kv_cache_memory_bytes: null });
      syncLaunchModeUI();
    }
    syncModelSectionUI();
  } catch (err) {
    $("settings-status").textContent = err.message;
    $("settings-status").classList.add("is-error");
  }
}

$("btn-settings-open").onclick = openSettingsModal;
for (const radio of document.querySelectorAll('input[name="cfg-model"]')) {
  radio.onchange = syncModelSectionUI;
}
for (const radio of document.querySelectorAll('input[name="cfg-launch-mode"]')) {
  radio.onchange = syncLaunchModeUI;
}
$("cfg-precision").onchange = syncCfgPrecisionHint;
if ($("btn-cfg-precision-download")) {
  $("btn-cfg-precision-download").onclick = () => {
    document.querySelectorAll(".modal-backdrop.open").forEach((m) => m.classList.remove("open"));
    window.dispatchEvent(new CustomEvent("studio-open-model-hub", { detail: { tab: "generation" } }));
  };
}
$("cfg-low-vram").onchange = () => {
  $("cfg-audio-vram").disabled = !$("cfg-low-vram").checked;
  syncLaunchPresetUI();
};
if ($("cfg-split-vocab")) $("cfg-split-vocab").onchange = syncLaunchPresetUI;
if ($("cfg-decoder-half")) $("cfg-decoder-half").onchange = syncLaunchPresetUI;
document.querySelectorAll("[data-launch-preset]").forEach((btn) => {
  btn.addEventListener("click", () => applyLaunchPreset(btn.dataset.launchPreset));
});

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
    $("settings-status").classList.remove("is-error");
    waitForServiceRestart();
  } catch (err) {
    $("settings-status").textContent = err.message;
    $("settings-status").classList.add("is-error");
  }
};

$("btn-stop-service").onclick = async () => {
  const ok = await showDialog({ title: "停止后台服务", message: "确定停止本地 ACE Music 后台推理服务吗？" });
  if (!ok) return;
  try {
    await api("/api/shutdown", {});
    $("settings-status").textContent = "已发送停止服务指令";
    $("settings-status").classList.remove("is-error");
  } catch (err) {
    $("settings-status").textContent = err.message;
    $("settings-status").classList.add("is-error");
  }
};

