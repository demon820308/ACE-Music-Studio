(function () {
  const invoke = window.__TAURI__?.core?.invoke;
  const dialogOpen = window.__TAURI__?.dialog?.open;
  const listen = window.__TAURI__?.event?.listen;
  const i18n = window.DesktopI18n;
  const t = (key, vars) => i18n.t(key, vars);

  const $ = (id) => document.getElementById(id);
  const ui = {
    platformMeta: $("platformMeta"),
    globalNotice: $("globalNotice"),
    tabSetup: $("tabSetup"),
    tabSettings: $("tabSettings"),
    viewSetup: $("viewSetup"),
    viewSettings: $("viewSettings"),
    appVersionBadge: $("appVersionBadge"),
    activeModelSelect: $("activeModelSelect"),
    installActiveModelBtn: $("installActiveModelBtn"),
    langSelect: $("langSelect"),
    launchBtn: $("launchBtn"),
    dirInput: $("dirInput"),
    diskMeta: $("diskMeta"),
    setupModelsDirInput: $("setupModelsDirInput"),
    modelsDiskMeta: $("modelsDiskMeta"),
    setupBrowseModelsDirBtn: $("setupBrowseModelsDirBtn"),
    setupSwitchModelsDirBtn: $("setupSwitchModelsDirBtn"),
    setupOpenModelsDirBtn: $("setupOpenModelsDirBtn"),
    pathWarnings: $("pathWarnings"),
    browseBtn: $("browseBtn"),
    saveDirBtn: $("saveDirBtn"),
    openDirBtn: $("openDirBtn"),
    probeNetBtn: $("probeNetBtn"),
    dotEngine: $("dotEngine"),
    descEngine: $("descEngine"),
    dotPython: $("dotPython"),
    descPython: $("descPython"),
    dotModels: $("dotModels"),
    descModels: $("descModels"),
    dotUi: $("dotUi"),
    descUi: $("descUi"),
    precisionSelect: $("precisionSelect"),
    installEngineBtn: $("installEngineBtn"),
    installYue2Btn: $("installYue2Btn"),
    installModelsBtn: $("installModelsBtn"),
    progressWrap: $("progressWrap"),
    progressTitle: $("progressTitle"),
    progressStats: $("progressStats"),
    progressFill: $("progressFill"),
    progressLog: $("progressLog"),
    modelsDirInput: $("modelsDirInput"),
    browseModelsDirBtn: $("browseModelsDirBtn"),
    switchModelsDirBtn: $("switchModelsDirBtn"),
    moveModelsDirBtn: $("moveModelsDirBtn"),
    openModelsDirBtn: $("openModelsDirBtn"),
    modelsMoveProgressWrap: $("modelsMoveProgressWrap"),
    modelsMoveTitle: $("modelsMoveTitle"),
    modelsMoveStats: $("modelsMoveStats"),
    modelsMoveFill: $("modelsMoveFill"),
    modelsMoveDetail: $("modelsMoveDetail"),
    modelSourceSelect: $("modelSourceSelect"),
    proxyInput: $("proxyInput"),
    vramInput: $("vramInput"),
    modelLoadModeSelect: $("modelLoadModeSelect"),
    nonFlashLaunchNotice: $("nonFlashLaunchNotice"),
    launchModes: $("launchModes"),
    launchManualFieldset: $("launchManualFieldset"),
    lmPrecisionSelect: $("lmPrecisionSelect"),
    lmPrecisionHintRow: $("lmPrecisionHintRow"),
    lmPrecisionHint: $("lmPrecisionHint"),
    downloadSelectedLmBtn: $("downloadSelectedLmBtn"),
    stagedSelect: $("stagedSelect"),
    lowVramInput: $("lowVramInput"),
    splitVocabInput: $("splitVocabInput"),
    decoderHalfInput: $("decoderHalfInput"),
    gpuUtilInput: $("gpuUtilInput"),
    kvCacheMibInput: $("kvCacheMibInput"),
    backendPortInput: $("backendPortInput"),
    uiPortInput: $("uiPortInput"),
    audiocppGpuModeField: $("audiocppGpuModeField"),
    audiocppGpuModeSelect: $("audiocppGpuModeSelect"),
    closeToTrayInput: $("closeToTrayInput"),
    saveSettingsBtn: $("saveSettingsBtn"),
    appUpdateDesc: $("appUpdateDesc"),
    checkAppUpdateBtn: $("checkAppUpdateBtn"),
    installAppUpdateBtn: $("installAppUpdateBtn"),
    openReleaseBtn: $("openReleaseBtn"),
    cacheDesc: $("cacheDesc"),
    cleanCacheBtn: $("cleanCacheBtn"),
    exportDiagBtn: $("exportDiagBtn"),
    quitBtn: $("quitBtn"),
    hwGpu: $("hwGpu"),
    hwVram: $("hwVram"),
    hwRam: $("hwRam"),
    hwCuda: $("hwCuda"),
    hwDisk: $("hwDisk"),
    hwRec: $("hwRec"),
    hwReason: $("hwReason"),
    applyRecommendedBtn: $("applyRecommendedBtn"),
    recommendedSummaryBadge: $("recommendedSummaryBadge"),
    adoptModelsBtn: $("adoptModelsBtn"),
    adoptFeedback: $("adoptFeedback"),
    networkBanner: $("networkBanner"),
    partialsDetails: $("partialsDetails"),
    partialsSummary: $("partialsSummary"),
    partialsList: $("partialsList"),
    manualDownloadsDetails: $("manualDownloadsDetails"),
    manualSummary: $("manualSummary"),
    manualList: $("manualList"),
  };

  let currentState = null;
  let pendingAppUpdate = null;
  let deferredSeq = 0;
  let isBusy = false;
  let lastNetProbe = null;
  let autoProbedOnce = false;
  let launchLogOpen = true;
  let launchPollTimer = null;

  function renderAppUpdateInfo(info, showNotice) {
    pendingAppUpdate = info && info.update_available ? info : null;
    if (!ui.appUpdateDesc) return;
    if (!info) {
      ui.installAppUpdateBtn.classList.add("hidden");
      ui.openReleaseBtn.classList.add("hidden");
      return;
    }
    ui.appUpdateDesc.textContent = info.message;
    if (info.update_available) {
      const canAutoInstall = info.install_kind === "windows_nsis" || info.install_kind === "macos_dmg";
      ui.installAppUpdateBtn.classList.toggle("hidden", !canAutoInstall);
      ui.openReleaseBtn.classList.toggle("hidden", !info.release_url);
      if (showNotice) setNotice(info.message, "warn");
    } else {
      ui.installAppUpdateBtn.classList.add("hidden");
      ui.openReleaseBtn.classList.add("hidden");
      if (showNotice) setNotice(info.message, "ok");
    }
  }

  async function runCheckAppUpdate() {
    if (!invoke) return;
    setBusy(true);
    ui.appUpdateDesc.textContent = t("tools.appUpdate.checking");
    try {
      const info = await invoke("check_app_update");
      renderAppUpdateInfo(info, true);
    } catch (err) {
      ui.appUpdateDesc.textContent = String(err);
      setNotice(t("tools.appUpdate.failed", { err: String(err) }), "err");
    } finally {
      setBusy(false);
    }
  }

  function fmtBytes(bytes) {
    if (!bytes || bytes <= 0) return "0 MB";
    const gb = bytes / (1024 * 1024 * 1024);
    if (gb >= 1) return `${gb.toFixed(2)} GB`;
    const mb = bytes / (1024 * 1024);
    return `${mb.toFixed(1)} MB`;
  }

  function fmtEta(sec) {
    if (sec == null || !isFinite(sec)) return "--";
    if (sec >= 3600) return `${Math.floor(sec / 3600)}h${String(Math.floor((sec % 3600) / 60)).padStart(2, "0")}m`;
    if (sec >= 60) return `${Math.floor(sec / 60)}m${String(sec % 60).padStart(2, "0")}s`;
    return `${sec}s`;
  }

  let launchTicker = null;
  let launchState = null;

  function stopLaunchPoll() {
    if (launchPollTimer) {
      clearInterval(launchPollTimer);
      launchPollTimer = null;
    }
  }

  function ensureLaunchPoll() {
    if (!invoke || launchPollTimer) return;
    launchPollTimer = setInterval(async () => {
      try {
        const st = await invoke("get_launch_status");
        if (st && st.phase && st.phase !== "idle") {
          applyLaunchProgress(st);
          if (st.phase !== "booting") stopLaunchPoll();
        } else {
          stopLaunchPoll();
        }
      } catch {
        stopLaunchPoll();
      }
    }, 1000);
  }

  function stopLaunchTicker() {
    if (launchTicker) {
      clearInterval(launchTicker);
      launchTicker = null;
    }
    launchState = null;
    stopLaunchPoll();
  }

  function renderLaunchNotice() {
    if (!launchState) return;
    const elapsedSec = Math.max(0, Math.floor((Date.now() - launchState.startedAt) / 1000));
    const pct = Math.min(99, Math.round(launchState.displayPercent));
    ui.globalNotice.className = "notice loading";
    ui.globalNotice.replaceChildren();

    const row = document.createElement("div");
    row.className = "notice-row";

    const main = document.createElement("div");
    main.className = "notice-main";
    const spin = document.createElement("span");
    spin.className = "spinner";
    const title = document.createElement("span");
    title.className = "notice-title";
    title.textContent = launchState.title;
    main.append(spin, title);

    const meta = document.createElement("span");
    meta.className = "notice-meta";
    const baseText = t("launch.elapsed", { pct, elapsed: fmtEta(elapsedSec) });
    if (launchState.etaDeadlineMs) {
      const remSec = Math.ceil((launchState.etaDeadlineMs - Date.now()) / 1000);
      const etaLabel = remSec > 0 ? t("launch.etaRemaining", { eta: fmtEta(remSec) }) : t("launch.etaSoon");
      meta.textContent = `${baseText} · ${etaLabel}`;
    } else {
      meta.textContent = baseText;
    }

    row.append(main, meta);

    const detail = document.createElement("div");
    detail.className = "notice-detail";
    detail.textContent = launchState.detail;

    const track = document.createElement("div");
    track.className = "notice-bar-track";
    const fill = document.createElement("div");
    fill.className = "notice-bar-fill";
    fill.style.width = `${Math.max(4, launchState.displayPercent).toFixed(1)}%`;
    track.append(fill);

    ui.globalNotice.append(row, detail, track);

    if (Array.isArray(launchState.steps) && launchState.steps.length > 0) {
      const stepsRow = document.createElement("div");
      stepsRow.className = "launch-steps";
      for (const s of launchState.steps) {
        const item = document.createElement("span");
        item.className = `launch-step ${s.state || "pending"}`;
        const mark = s.state === "done" ? "✓" : s.state === "active" ? "●" : s.state === "error" ? "✕" : "○";
        item.textContent = `${mark} ${s.label}`;
        stepsRow.append(item);
      }
      ui.globalNotice.append(stepsRow);
    }

    if (Array.isArray(launchState.logLines)) {
      const det = document.createElement("details");
      det.className = "launch-log-details";
      det.open = launchLogOpen;
      det.addEventListener("toggle", () => {
        launchLogOpen = det.open;
      });
      const sum = document.createElement("summary");
      sum.textContent = t("launch.logTitle");
      const pre = document.createElement("pre");
      pre.className = "launch-log-box";
      pre.textContent = launchState.logLines.length > 0
        ? launchState.logLines.join("\n")
        : t("launch.logEmpty");
      det.append(sum, pre);
      ui.globalNotice.append(det);
      pre.scrollTop = pre.scrollHeight;
    }
  }

  function setLaunchProgress(percent, title, detail, etaDeadlineMs, steps, logLines) {
    const nextDeadline = typeof etaDeadlineMs === "number" && etaDeadlineMs > 0 ? etaDeadlineMs : null;
    if (!launchState) {
      launchState = {
        startedAt: Date.now(),
        targetPercent: percent,
        displayPercent: percent,
        title,
        detail,
        etaDeadlineMs: nextDeadline,
        steps: Array.isArray(steps) ? steps : [],
        logLines: Array.isArray(logLines) ? logLines : [],
      };
      launchTicker = setInterval(() => {
        if (!launchState) return;
        const cap = Math.min(94, launchState.targetPercent + 12);
        if (launchState.displayPercent < launchState.targetPercent) {
          launchState.displayPercent = launchState.targetPercent;
        } else if (launchState.displayPercent < cap) {
          launchState.displayPercent = Math.min(cap, launchState.displayPercent + 0.4);
        }
        renderLaunchNotice();
      }, 300);
    } else {
      launchState.targetPercent = Math.max(launchState.targetPercent, percent);
      launchState.displayPercent = Math.max(launchState.displayPercent, percent);
      if (title) launchState.title = title;
      if (detail) launchState.detail = detail;
      if (etaDeadlineMs !== undefined) launchState.etaDeadlineMs = nextDeadline;
      if (Array.isArray(steps)) launchState.steps = steps;
      if (Array.isArray(logLines)) launchState.logLines = logLines;
    }
    renderLaunchNotice();
  }

  function renderLaunchErrorNotice(msg, logLines, foreignPort) {
    stopLaunchTicker();
    ui.globalNotice.className = "notice err";
    ui.globalNotice.replaceChildren();
    const head = document.createElement("div");
    head.textContent = foreignPort || t("launch.failed", { err: msg });
    ui.globalNotice.append(head);
    if (Array.isArray(logLines) && logLines.length > 0) {
      const det = document.createElement("details");
      det.className = "launch-log-details";
      det.open = true;
      const sum = document.createElement("summary");
      sum.textContent = t("launch.logTitle");
      const pre = document.createElement("pre");
      pre.className = "launch-log-box";
      pre.textContent = logLines.join("\n");
      det.append(sum, pre);
      ui.globalNotice.append(det);
    }
  }

  function setNotice(text, kind = "") {
    stopLaunchTicker();
    ui.globalNotice.className = "notice" + (kind ? " " + kind : "");
    if (kind === "loading") {
      ui.globalNotice.replaceChildren();
      const main = document.createElement("div");
      main.className = "notice-main";
      const spin = document.createElement("span");
      spin.className = "spinner";
      const span = document.createElement("span");
      span.className = "notice-title";
      span.textContent = text;
      main.append(spin, span);
      ui.globalNotice.append(main);
      return;
    }
    ui.globalNotice.textContent = text;
  }

  function switchTab(tab) {
    const isSettings = tab === "settings";
    ui.tabSetup.classList.toggle("active", !isSettings);
    ui.tabSettings.classList.toggle("active", isSettings);
    ui.viewSetup.classList.toggle("hidden", isSettings);
    ui.viewSettings.classList.toggle("hidden", !isSettings);
  }

  function setBusy(flag) {
    isBusy = Boolean(flag);
    [
      ui.launchBtn,
      ui.activeModelSelect,
      ui.installActiveModelBtn,
      ui.browseBtn,
      ui.saveDirBtn,
      ui.setupModelsDirInput,
      ui.setupBrowseModelsDirBtn,
      ui.setupSwitchModelsDirBtn,
      ui.setupOpenModelsDirBtn,
      ui.probeNetBtn,
      ui.applyRecommendedBtn,
      ui.adoptModelsBtn,
      ui.installEngineBtn,
      ui.installYue2Btn,
      ui.installModelsBtn,
      ui.downloadSelectedLmBtn,
      ui.modelsDirInput,
      ui.browseModelsDirBtn,
      ui.switchModelsDirBtn,
      ui.moveModelsDirBtn,
      ui.openModelsDirBtn,
      ui.saveSettingsBtn,
      ui.checkAppUpdateBtn,
      ui.installAppUpdateBtn,
      ui.cleanCacheBtn,
      ui.exportDiagBtn,
    ].forEach((b) => {
      if (b) b.disabled = isBusy;
    });
    if (!isBusy && currentState) syncOptionalInstallButtons(currentState);
  }

  function syncOptionalInstallButtons(st) {
    const chk = st?.check || {};
    const engineUpToDate = Boolean(chk.engine_exists && st?.engine_version && !st?.engine_outdated);
    const yue2Installed = Boolean(chk.installed_models?.yue2);

    if (ui.installEngineBtn) {
      const targetVer = (st?.target_engine_version || "").replace(/^v/i, "");
      if (targetVer) {
        const verSpan = document.createElement("span");
        verSpan.className = "engine-ver";
        verSpan.textContent = targetVer;
        ui.installEngineBtn.replaceChildren(
          document.createTextNode(t(engineUpToDate ? "btn.engineUpToDate" : "btn.installEngineVersion")),
          verSpan
        );
      } else {
        ui.installEngineBtn.textContent = t(engineUpToDate ? "btn.engineUpToDate" : "btn.installEngine").trim();
      }
      ui.installEngineBtn.disabled = isBusy || engineUpToDate;
    }

    if (ui.installYue2Btn) {
      ui.installYue2Btn.textContent = t(yue2Installed ? "btn.yue2Installed" : "btn.installYue2");
      ui.installYue2Btn.disabled = isBusy || yue2Installed;
    }
  }

  function appendLog(line) {
    const lines = ui.progressLog.textContent ? ui.progressLog.textContent.split("\n") : [];
    lines.push(line);
    if (lines.length > 80) lines.splice(0, lines.length - 80);
    ui.progressLog.textContent = lines.join("\n");
    ui.progressLog.scrollTop = ui.progressLog.scrollHeight;
  }

  function renderEngineAndCache(st) {
    const chk = st.check || {};
    ui.platformMeta.textContent = `v${st.app_version} · ${st.os} (${st.arch})${st.engine_version ? " · " + st.engine_version : ""}`;
    ui.dotEngine.className = "dot " + (chk.engine_exists ? (st.engine_outdated ? "warn" : "ok") : "err");
    ui.descEngine.textContent = chk.engine_exists
      ? st.engine_outdated
        ? t("components.engine.outdated", {
            current: st.engine_version || "?",
            target: st.target_engine_version || "",
          })
        : (st.engine_version || t("components.engine.installed"))
      : t("components.engine.missing");

    syncOptionalInstallButtons(st);

    if (st.cache_stats == null) {
      ui.cacheDesc.textContent = t("tools.cache.loading");
    } else {
      const cache = st.cache_stats;
      ui.cacheDesc.textContent = t("tools.cache.desc", {
        total: fmtBytes(cache.total_bytes),
        uv: fmtBytes(cache.uv_cache_bytes),
        tmp: fmtBytes(cache.tmp_bytes),
      });
    }
  }

  function refreshDeferredState() {
    if (!invoke) return;
    const seq = ++deferredSeq;
    invoke("get_deferred_state")
      .then((def) => {
        if (seq !== deferredSeq || !currentState || !def) return;
        const curDir = currentState.config?.data_dir || null;
        if (curDir !== (def.data_dir || null)) return;
        currentState.engine_version = def.engine_version;
        currentState.engine_outdated = Boolean(def.engine_outdated);
        currentState.cache_stats = def.cache_stats;
        renderEngineAndCache(currentState);
        const missing = currentState.check?.missing_items || [];
        if (
          currentState.engine_outdated &&
          !currentState.is_ui_running &&
          missing.length === 0 &&
          !ui.globalNotice.classList.contains("loading") &&
          !ui.globalNotice.classList.contains("err")
        ) {
          setNotice(
            t("state.engineOutdated", {
              current: currentState.engine_version || "?",
              target: currentState.target_engine_version || "",
            }),
            "warn"
          );
        }
      })
      .catch(() => {});
  }

  function renderState(st) {
    currentState = st;
    if (ui.appVersionBadge) {
      ui.appVersionBadge.textContent = `v${st.app_version}`;
      ui.appVersionBadge.classList.remove("hidden");
    }
    ui.launchBtn.textContent = st.is_ui_running ? t("btn.return") : t("btn.launch");

    if (st.config?.data_dir) {
      ui.dirInput.value = st.config.data_dir;
    }

    const formatDiskMeta = (health, fallbackKey) => {
      if (!health) return t(fallbackKey);
      const gib = health.available_gib;
      return gib != null
        ? t("dir.diskFree", { gib: gib.toFixed(1), min: health.recommended_min_gib })
        : t("dir.diskDefault");
    };
    ui.diskMeta.textContent = formatDiskMeta(st.path_health, "dir.diskNonSystem");
    if (ui.modelsDiskMeta) {
      ui.modelsDiskMeta.textContent = formatDiskMeta(st.models_path_health, "dir.diskDefault");
    }

    const combinedWarnings = [];
    if (st.path_health?.warnings?.length) {
      combinedWarnings.push(t("dir.warnDataPrefix", { msg: st.path_health.warnings.join(" ") }));
    }
    if (st.models_path_health?.warnings?.length) {
      combinedWarnings.push(
        t("dir.warnModelsPrefix", { msg: st.models_path_health.warnings.join(" ") })
      );
    }
    if (combinedWarnings.length > 0) {
      ui.pathWarnings.textContent = combinedWarnings.join(" ");
      ui.pathWarnings.classList.remove("hidden");
    } else {
      ui.pathWarnings.classList.add("hidden");
    }

    const chk = st.check || {};
    ui.dotPython.className = "dot " + (chk.python_path ? "ok" : "warn");
    ui.descPython.textContent = chk.python_path
      ? t("components.python.ready")
      : t("components.python.missing");

    ui.dotModels.className = "dot " + (chk.models_ready ? "ok" : "warn");
    ui.descModels.textContent = chk.models_ready
      ? t("components.models.ready")
      : t("components.models.missing");

    ui.dotUi.className = "dot " + (chk.ui_server_path ? "ok" : "err");
    ui.descUi.textContent = chk.ui_server_path
      ? t("components.ui.ready")
      : t("components.ui.missing");

    if (ui.setupModelsDirInput) {
      ui.setupModelsDirInput.value = st.resolved_models_dir || "";
    }
    if (ui.modelsDirInput) {
      ui.modelsDirInput.value = st.resolved_models_dir || "";
    }

    ui.modelSourceSelect.value = st.config?.model_source || "auto";
    ui.proxyInput.value = st.config?.http_proxy || "";
    ui.vramInput.value = st.config?.audio_vram_gib || "";
    ui.modelLoadModeSelect.value = st.config?.model_load_mode || "on_demand";
    const launchMode = st.config?.launch_mode === "manual" ? "manual" : "auto";
    const modeRadio = document.querySelector(`input[name="launchMode"][value="${launchMode}"]`);
    if (modeRadio) modeRadio.checked = true;
    ui.lmPrecisionSelect.value = st.config?.lm_precision || "";
    ui.stagedSelect.value = String(st.config?.staged ?? true);
    ui.lowVramInput.checked = Boolean(st.config?.low_vram);
    ui.splitVocabInput.checked = Boolean(st.config?.split_vocab);
    ui.decoderHalfInput.checked = Boolean(st.config?.decoder_half);
    ui.gpuUtilInput.value = st.config?.gpu_memory_utilization || "";
    ui.kvCacheMibInput.value = st.config?.kv_cache_memory_mib ?? "";
    if (ui.activeModelSelect) {
      ui.activeModelSelect.value = st.active_model || "flash";
      renderActiveModelOptions(st);
    }
    renderPrecisionUI(st);
    syncLaunchManualUI();
    ui.backendPortInput.value = st.config?.backend_port ?? 23765;
    ui.uiPortInput.value = st.config?.ui_port ?? 23766;
    const showVulkanOpt = st.os === "windows" || st.os === "linux";
    if (ui.audiocppGpuModeField) ui.audiocppGpuModeField.classList.toggle("hidden", !showVulkanOpt);
    if (ui.audiocppGpuModeSelect) {
      ui.audiocppGpuModeSelect.value = st.config?.audiocpp_gpu_mode === "cpu" ? "cpu" : "auto";
    }
    ui.closeToTrayInput.checked = Boolean(st.config?.close_to_tray);

    renderEngineAndCache(st);
    renderHardware(st.hardware);
    renderNetworkBanner(lastNetProbe, Boolean(st.config?.hf_mirror));

    const missing = chk.missing_items || [];
    if (missing.length === 0) {
      if (st.engine_outdated && !st.is_ui_running) {
        setNotice(
          t("state.engineOutdated", {
            current: st.engine_version || "?",
            target: st.target_engine_version || "",
          }),
          "warn"
        );
      } else {
        setNotice(st.is_ui_running ? t("state.running") : t("state.ready"), "ok");
      }
      return true;
    }
    setNotice(t("state.missing", { count: missing.length, first: missing[0] }), "warn");
    return false;
  }

  function makeCopyButton(value) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "mini-btn";
    btn.textContent = t("manual.copy");
    btn.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(value);
        btn.textContent = t("manual.copied");
        setTimeout(() => { btn.textContent = t("manual.copy"); }, 1800);
      } catch {
        setNotice(String(value), "warn");
      }
    });
    return btn;
  }

  function renderHardware(hw) {
    if (!hw || !ui.hwGpu) return;
    ui.hwGpu.textContent = hw.gpu_name || t("hw.none");
    ui.hwGpu.title = hw.gpu_name || "";
    ui.hwVram.textContent = hw.vram_gib != null ? `${hw.vram_gib.toFixed(1)} GB` : "--";
    ui.hwRam.textContent = hw.ram_gib != null ? `${hw.ram_gib.toFixed(1)} GB` : "--";
    ui.hwCuda.textContent = hw.cuda_available ? (hw.cuda_version ? `CUDA ${hw.cuda_version}` : "OK") : "--";
    ui.hwDisk.textContent = hw.disk_free_gib != null ? `${hw.disk_free_gib.toFixed(1)} GB` : "--";
    ui.hwRec.textContent = `Flash · ${hw.recommended_precision.toUpperCase()}`;
    if (ui.hwReason) ui.hwReason.textContent = hw.reason || "";
    if (ui.recommendedSummaryBadge) {
      ui.recommendedSummaryBadge.textContent = t("hw.recSummary", { prec: hw.recommended_precision.toUpperCase() });
    }
  }

  function renderNetworkBanner(probe, hfMirrorEnabled) {
    if (!ui.networkBanner) return;
    const banner = ui.networkBanner;
    banner.replaceChildren();

    if (!probe && !hfMirrorEnabled) {
      banner.className = "notice hidden";
      return;
    }

    if (probe?.proxy_failed) {
      banner.className = "notice err";
      const row = document.createElement("div");
      row.className = "banner-row";
      const msg = document.createElement("span");
      msg.textContent = probe.summary;
      row.append(msg);
      banner.append(row);
      if (probe.huggingface_error) {
        const det = document.createElement("details");
        det.className = "banner-details";
        const sum = document.createElement("summary");
        sum.textContent = t("net.proxyDetail");
        const body = document.createElement("div");
        body.textContent = probe.huggingface_error;
        det.append(sum, body);
        banner.append(det);
      }
      return;
    }

    if (hfMirrorEnabled) {
      banner.className = "notice ok";
      const row = document.createElement("div");
      row.className = "banner-row";
      const msg = document.createElement("span");
      msg.textContent = t("net.mirrorActive");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "mini-btn";
      btn.textContent = t("net.disableMirror");
      btn.addEventListener("click", () => toggleHfMirror(false));
      row.append(msg, btn);
      banner.append(row);
      return;
    }

    if (probe?.diagnosis === "hf_blocked_mirror_ok") {
      banner.className = "notice warn";
      const row = document.createElement("div");
      row.className = "banner-row";
      const msg = document.createElement("span");
      msg.textContent = probe.summary;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "primary mini-btn";
      btn.textContent = t("net.switchMirror");
      btn.addEventListener("click", () => toggleHfMirror(true));
      row.append(msg, btn);
      banner.append(row);
      if (probe.huggingface_error) {
        const det = document.createElement("details");
        det.className = "banner-details";
        const sum = document.createElement("summary");
        sum.textContent = t("net.proxyDetail");
        const body = document.createElement("div");
        body.textContent = probe.huggingface_error;
        det.append(sum, body);
        banner.append(det);
      }
      return;
    }

    if (probe?.diagnosis === "hf_blocked_mirror_down") {
      banner.className = "notice err";
      banner.textContent = probe.summary;
      const reason = [probe.huggingface_error, probe.hf_mirror_error].filter(Boolean).join(" | ");
      if (reason) {
        const det = document.createElement("details");
        det.className = "banner-details";
        const sum = document.createElement("summary");
        sum.textContent = t("net.proxyDetail");
        const body = document.createElement("div");
        body.textContent = reason;
        det.append(sum, body);
        banner.append(det);
      }
      return;
    }

    banner.className = "notice hidden";
  }

  async function toggleHfMirror(enabled) {
    if (!invoke) return;
    setBusy(true);
    try {
      const st = await invoke("update_settings", { patch: { hf_mirror: enabled } });
      renderState(st);
      setNotice(enabled ? t("net.mirrorSwitched") : t("net.mirrorDisabled"), "ok");
    } catch (err) {
      setNotice(t("settings.saveFailed", { err: String(err) }), "err");
    } finally {
      setBusy(false);
    }
  }

  async function refreshResilienceLists() {
    if (!invoke) return;
    try {
      const [partials, manuals] = await Promise.all([
        invoke("list_partial_files").catch(() => []),
        invoke("list_manual_downloads").catch(() => []),
      ]);
      if (ui.partialsSummary) {
        ui.partialsSummary.textContent = `${t("partials.title")} (${partials.length})`;
      }
      if (ui.partialsList) {
        ui.partialsList.replaceChildren();
        if (!partials.length) {
          const empty = document.createElement("div");
          empty.className = "check-desc";
          empty.textContent = t("partials.empty");
          ui.partialsList.append(empty);
        } else {
          for (const p of partials) {
            const box = document.createElement("div");
            box.className = "resilience-item";
            const head = document.createElement("div");
            head.className = "banner-row";
            const lbl = document.createElement("strong");
            lbl.textContent = p.label;
            const sz = document.createElement("span");
            sz.className = "check-desc";
            sz.textContent = p.expected_bytes
              ? `${fmtBytes(p.bytes)} / ${fmtBytes(p.expected_bytes)}`
              : fmtBytes(p.bytes);
            head.append(lbl, sz);
            const pathEl = document.createElement("code");
            pathEl.style.fontSize = "11px";
            pathEl.style.wordBreak = "break-all";
            pathEl.textContent = p.path;
            const acts = document.createElement("div");
            acts.className = "row";
            if (p.resume_kind === "engine") {
              const rBtn = document.createElement("button");
              rBtn.type = "button";
              rBtn.className = "primary mini-btn";
              rBtn.textContent = t("partials.resume");
              rBtn.addEventListener("click", () => ui.installEngineBtn?.click());
              acts.append(rBtn);
            }
            const dBtn = document.createElement("button");
            dBtn.type = "button";
            dBtn.className = "danger mini-btn";
            dBtn.textContent = t("partials.discard");
            dBtn.addEventListener("click", async () => {
              try {
                const freed = await invoke("discard_partial_file", { path: p.path });
                setNotice(t("partials.discarded", { file: p.label, size: fmtBytes(freed) }), "ok");
                refreshResilienceLists();
              } catch (err) {
                setNotice(String(err), "err");
              }
            });
            acts.append(dBtn);
            box.append(head, pathEl, acts);
            ui.partialsList.append(box);
          }
        }
      }

      const missingManuals = manuals.filter((m) => !m.installed);
      if (ui.manualSummary) {
        ui.manualSummary.textContent = `${t("manual.title")} (${missingManuals.length})`;
      }
      if (ui.manualList) {
        ui.manualList.replaceChildren();
        if (!missingManuals.length) {
          const empty = document.createElement("div");
          empty.className = "check-desc";
          empty.textContent = t("manual.empty");
          ui.manualList.append(empty);
        } else {
          for (const m of missingManuals) {
            const box = document.createElement("div");
            box.className = "resilience-item";
            const head = document.createElement("div");
            head.className = "banner-row";
            const title = document.createElement("strong");
            title.textContent = m.label;
            const meta = document.createElement("span");
            meta.className = "check-desc";
            meta.textContent = m.bytes != null ? `${m.bytes.toLocaleString()} bytes` : m.filename;
            head.append(title, meta);
            box.append(head);

            const kvUrl = document.createElement("div");
            kvUrl.className = "resilience-kv";
            const cUrl = document.createElement("code");
            cUrl.textContent = m.url;
            kvUrl.append(cUrl, makeCopyButton(m.url));
            box.append(kvUrl);

            if (m.mirror_url) {
              const kvM = document.createElement("div");
              kvM.className = "resilience-kv";
              const cM = document.createElement("code");
              cM.textContent = `Mirror: ${m.mirror_url}`;
              kvM.append(cM, makeCopyButton(m.mirror_url));
              box.append(kvM);
            }

            const kvPath = document.createElement("div");
            kvPath.className = "resilience-kv";
            const cPath = document.createElement("code");
            cPath.textContent = `${t("manual.target")}: ${m.target_path}`;
            kvPath.append(cPath, makeCopyButton(m.target_path));
            box.append(kvPath);

            const kvHash = document.createElement("div");
            kvHash.className = "resilience-kv";
            const cHash = document.createElement("code");
            cHash.textContent = m.sha256 ? `SHA-256: ${m.sha256}` : t("manual.noHash");
            kvHash.append(cHash);
            if (m.sha256) kvHash.append(makeCopyButton(m.sha256));
            box.append(kvHash);

            ui.manualList.append(box);
          }
        }
      }
    } catch {
      /* ignore */
    }
  }

  function renderAdoptFeedback(report) {
    if (!ui.adoptFeedback) return;
    ui.adoptFeedback.replaceChildren();
    ui.adoptFeedback.classList.remove("hidden");
    const summary = document.createElement("div");
    summary.className = report.refused?.length ? "notice warn" : "notice ok";
    summary.textContent = t("adopt.summary", {
      adopted: report.adopted?.length || 0,
      skipped: report.skipped_existing?.length || 0,
      refused: report.refused?.length || 0,
    });
    ui.adoptFeedback.append(summary);
    for (const a of report.adopted || []) {
      const row = document.createElement("div");
      row.className = "check-desc";
      row.style.color = "var(--ok)";
      row.textContent = `✓ ${a}`;
      ui.adoptFeedback.append(row);
    }
    for (const r of report.refused || []) {
      const row = document.createElement("div");
      row.className = "resilience-item";
      const head = document.createElement("strong");
      head.textContent = `✕ ${r.file} (${r.kind})`;
      const reason = document.createElement("div");
      reason.className = "check-desc";
      reason.textContent = r.reason;
      row.append(head, reason);
      ui.adoptFeedback.append(row);
    }
  }

  function applyLaunchProgress(p) {
    if (!p) return;
    if (p.phase === "ready") {
      stopLaunchTicker();
      if (currentState) currentState.is_ui_running = Boolean(p.ui_url || currentState.is_ui_running);
      ui.launchBtn.textContent = currentState?.is_ui_running ? t("btn.return") : t("btn.launch");
      setNotice(currentState?.is_ui_running ? t("state.running") : t("state.ready"), "ok");
      return;
    }
    if (p.phase === "error") {
      ui.launchBtn.textContent = currentState?.is_ui_running ? t("btn.return") : t("btn.launch");
      renderLaunchErrorNotice(String(p.detail || p.title || ""), p.log_lines, p.foreign_port);
      return;
    }
    if (typeof p.percent === "number") {
      setLaunchProgress(
        p.percent,
        p.title || t("launch.startingFallback"),
        p.detail || "",
        p.eta_deadline_ms ?? null,
        p.steps,
        p.log_lines
      );
      ensureLaunchPoll();
      if (p.ui_url) {
        if (currentState) currentState.is_ui_running = true;
        ui.launchBtn.textContent = t("btn.return");
      }
    }
  }

  async function tryLaunch() {
    if (!invoke) return;
    const prevBtnText = ui.launchBtn.textContent;
    ui.launchBtn.disabled = true;
    ui.launchBtn.textContent = t("btn.launching");
    try {
      const url = await invoke("launch_studio");
      stopLaunchTicker();
      window.location.replace(url);
    } catch (err) {
      stopLaunchTicker();
      setNotice(t("launch.failed", { err: String(err) }), "err");
      ui.launchBtn.textContent = prevBtnText;
      ui.launchBtn.disabled = false;
    }
  }

  async function saveDir(path) {
    if (!invoke || !path.trim()) return;
    setBusy(true);
    try {
      const st = await invoke("set_data_dir", { path: path.trim() });
      renderState(st);
      refreshDeferredState();
    } catch (err) {
      setNotice(t("dir.saveFailed", { err: String(err) }), "err");
    } finally {
      setBusy(false);
    }
  }

  ui.tabSetup.addEventListener("click", () => switchTab("setup"));
  ui.tabSettings.addEventListener("click", () => switchTab("settings"));

  ui.langSelect?.addEventListener("change", async () => {
    await i18n.setLocale(ui.langSelect.value);
    if (currentState) renderState(currentState);
  });

  ui.browseBtn.addEventListener("click", async () => {
    if (!dialogOpen) return;
    const selected = await dialogOpen({
      directory: true,
      multiple: false,
      title: t("dir.dialogTitle"),
    });
    if (typeof selected === "string" && selected) {
      ui.dirInput.value = selected;
      await saveDir(selected);
    }
  });

  ui.saveDirBtn.addEventListener("click", () => saveDir(ui.dirInput.value));
  ui.openDirBtn.addEventListener("click", () => invoke?.("open_data_dir").catch((e) => setNotice(String(e), "err")));
  ui.launchBtn.addEventListener("click", tryLaunch);
  ui.quitBtn.addEventListener("click", () => invoke?.("quit_and_release_vram"));

  ui.applyRecommendedBtn?.addEventListener("click", async () => {
    const hw = currentState?.hardware;
    if (!invoke || !hw) return;
    setBusy(true);
    try {
      const st = await invoke("update_settings", {
        patch: {
          launch_mode: "manual",
          lm_precision: hw.recommended_precision,
          low_vram: Boolean(hw.recommended_low_vram),
        },
      });
      if (ui.precisionSelect) ui.precisionSelect.value = hw.recommended_precision;
      renderState(st);
      setNotice(t("hw.applied", { prec: hw.recommended_precision.toUpperCase() }), "ok");
    } catch (err) {
      setNotice(t("settings.saveFailed", { err: String(err) }), "err");
    } finally {
      setBusy(false);
    }
  });

  ui.adoptModelsBtn?.addEventListener("click", async () => {
    if (!invoke || !dialogOpen) return;
    const selected = await dialogOpen({
      directory: true,
      multiple: false,
      title: t("adopt.dialogTitle"),
    });
    if (typeof selected !== "string" || !selected) return;
    setBusy(true);
    setNotice(t("adopt.scanning"), "loading");
    try {
      const report = await invoke("adopt_models_from_dir", { path: selected });
      renderAdoptFeedback(report);
      const st = await invoke("get_bootstrap_state");
      renderState(st);
      refreshResilienceLists();
      setNotice(
        t("adopt.summary", {
          adopted: report.adopted?.length || 0,
          skipped: report.skipped_existing?.length || 0,
          refused: report.refused?.length || 0,
        }),
        report.refused?.length ? "warn" : "ok"
      );
    } catch (err) {
      setNotice(t("adopt.failed", { err: String(err) }), "err");
    } finally {
      setBusy(false);
    }
  });

  ui.partialsDetails?.addEventListener("toggle", () => {
    if (ui.partialsDetails.open) refreshResilienceLists();
  });
  ui.manualDownloadsDetails?.addEventListener("toggle", () => {
    if (ui.manualDownloadsDetails.open) refreshResilienceLists();
  });

  ui.probeNetBtn.addEventListener("click", async () => {
    if (!invoke) return;
    setBusy(true);
    setNotice(t("net.probing"), "loading");
    try {
      const res = await invoke("probe_network");
      lastNetProbe = res;
      renderNetworkBanner(res, Boolean(currentState?.config?.hf_mirror));
      setNotice(res.summary, res.proxy_failed ? "err" : res.diagnosis === "ok" ? "ok" : "warn");
    } catch (err) {
      setNotice(t("net.failed", { err: String(err) }), "err");
    } finally {
      setBusy(false);
    }
  });

  ui.installEngineBtn.addEventListener("click", async () => {
    if (!invoke) return;
    switchTab("setup");
    ui.progressWrap.classList.add("visible");
    ui.progressLog.textContent = "";
    ui.progressFill.style.width = "0%";
    setBusy(true);
    setNotice(t("engine.installing"), "loading");
    try {
      const st = await invoke("install_engine");
      renderState(st);
      refreshDeferredState();
      setNotice(t("engine.installed"), "ok");
    } catch (err) {
      setNotice(t("engine.failed", { err: String(err) }), "err");
    } finally {
      setBusy(false);
    }
  });

  async function installModelById(model, label) {
    if (!invoke) return;
    switchTab("setup");
    ui.progressWrap.classList.add("visible");
    ui.progressLog.textContent = "";
    ui.progressTitle.textContent = t("model.installing", { model: label });
    ui.progressStats.textContent = "";
    ui.progressFill.style.width = "0%";
    setBusy(true);
    setNotice(t("model.installing", { model: label }), "loading");
    try {
      const st = await invoke("install_models", { model });
      renderState(st);
      refreshDeferredState();
      setNotice(t("model.installed", { model: label }), "ok");
    } catch (err) {
      setNotice(t("models.failed", { err: String(err) }), "err");
    } finally {
      setBusy(false);
    }
  }

  ui.installYue2Btn?.addEventListener("click", () => installModelById("yue2", "YuE2"));
  ui.installActiveModelBtn?.addEventListener("click", () => {
    const model = ui.activeModelSelect?.value || "flash";
    const opt = ui.activeModelSelect?.selectedOptions?.[0];
    const label = opt?.dataset.baseLabel || opt?.textContent || model;
    installModelById(model, label);
  });

  ui.installModelsBtn.addEventListener("click", async () => {
    if (!invoke) return;
    switchTab("setup");
    ui.progressWrap.classList.add("visible");
    ui.progressLog.textContent = "";
    ui.progressFill.style.width = "15%";
    setBusy(true);
    setNotice(t("models.installing"), "loading");
    try {
      const st = await invoke("install_models", { precision: ui.precisionSelect.value, model: "flash" });
      renderState(st);
      refreshDeferredState();
      setNotice(t("models.installed"), "ok");
    } catch (err) {
      setNotice(t("models.failed", { err: String(err) }), "err");
    } finally {
      setBusy(false);
    }
  });

  async function moveModelsDir(rawPath, moveFiles = true) {
    const trimmed = (rawPath || "").trim();
    if (!invoke || !trimmed) return;
    if (moveFiles) {
      ui.modelsMoveProgressWrap.classList.add("visible");
      ui.modelsMoveTitle.textContent = t("modelsDir.preparing");
      ui.modelsMoveStats.textContent = "--";
      ui.modelsMoveFill.style.width = "0%";
      ui.modelsMoveDetail.textContent = "";
    }
    setBusy(true);
    setNotice(moveFiles ? t("modelsDir.moving") : t("modelsDir.switching"), "loading");
    try {
      const res = await invoke("set_models_dir", { path: trimmed, moveFiles });
      renderState(res.state);
      refreshDeferredState();
      const finalPath = res.state?.resolved_models_dir || trimmed;
      if (res.unchanged) {
        ui.modelsMoveProgressWrap.classList.remove("visible");
        setNotice(t("modelsDir.unchanged"), "ok");
      } else if (res.warning) {
        setNotice(res.warning, "warn");
      } else if (res.moved_files > 0) {
        setNotice(
          t("modelsDir.moved", {
            files: res.moved_files,
            size: fmtBytes(res.moved_bytes),
            path: finalPath,
          }),
          "ok"
        );
      } else if (!moveFiles) {
        setNotice(t("modelsDir.switched", { path: finalPath }), "ok");
      } else {
        setNotice(t("modelsDir.updated", { path: finalPath }), "ok");
      }
    } catch (err) {
      if (moveFiles) ui.modelsMoveTitle.textContent = String(err);
      setNotice(
        moveFiles
          ? t("modelsDir.failed", { err: String(err) })
          : t("modelsDir.switchFailed", { err: String(err) }),
        "err"
      );
    } finally {
      setBusy(false);
    }
  }

  ui.setupBrowseModelsDirBtn?.addEventListener("click", async () => {
    if (!dialogOpen) return;
    const selected = await dialogOpen({
      directory: true,
      multiple: false,
      title: t("modelsDir.dialogTitle"),
    });
    if (typeof selected === "string" && selected) {
      ui.setupModelsDirInput.value = selected;
      if (ui.modelsDirInput) ui.modelsDirInput.value = selected;
    }
  });
  ui.setupSwitchModelsDirBtn?.addEventListener("click", () =>
    moveModelsDir(ui.setupModelsDirInput.value, false)
  );
  ui.setupOpenModelsDirBtn?.addEventListener("click", () =>
    invoke?.("open_models_dir").catch((e) => setNotice(String(e), "err"))
  );

  ui.browseModelsDirBtn?.addEventListener("click", async () => {
    if (!dialogOpen) return;
    const selected = await dialogOpen({
      directory: true,
      multiple: false,
      title: t("modelsDir.dialogTitle"),
    });
    if (typeof selected === "string" && selected) {
      ui.modelsDirInput.value = selected;
      if (ui.setupModelsDirInput) ui.setupModelsDirInput.value = selected;
    }
  });

  ui.switchModelsDirBtn?.addEventListener("click", () => moveModelsDir(ui.modelsDirInput.value, false));
  ui.moveModelsDirBtn?.addEventListener("click", () => moveModelsDir(ui.modelsDirInput.value, true));
  ui.openModelsDirBtn?.addEventListener("click", () =>
    invoke?.("open_models_dir").catch((e) => setNotice(String(e), "err"))
  );

  function getLmPrecisionMap(chk) {
    const map = {};
    for (const item of chk?.lm_precisions || []) {
      map[item.id] = Boolean(item.installed);
    }
    return map;
  }

  function syncInstallModelsBtn() {
    const chk = currentState?.check || {};
    const prec = ui.precisionSelect?.value || "auto";
    if (!chk.python_path || !chk.models_ready || prec === "auto") {
      ui.installModelsBtn.textContent = t("btn.installModels");
      ui.installModelsBtn.classList.add("primary");
      return;
    }
    const map = getLmPrecisionMap(chk);
    const installed = Boolean(map[prec]);
    ui.installModelsBtn.textContent = installed
      ? t("btn.verifyPrecision", { prec: prec.toUpperCase() })
      : t("btn.downloadPrecision", { prec: prec.toUpperCase() });
    ui.installModelsBtn.classList.toggle("primary", !installed);
  }

  function syncLmPrecisionHint() {
    if (!ui.lmPrecisionHintRow || !ui.lmPrecisionHint || !ui.downloadSelectedLmBtn) return;
    const isManual = selectedLaunchMode() === "manual";
    const prec = ui.lmPrecisionSelect?.value || "";
    if (!isManual || !prec) {
      ui.lmPrecisionHintRow.classList.add("hidden");
      return;
    }
    const map = getLmPrecisionMap(currentState?.check);
    const installed = Boolean(map[prec]);
    ui.lmPrecisionHintRow.classList.remove("hidden");
    ui.lmPrecisionHint.textContent = installed
      ? t("settings.lmPrecisionInstalled")
      : t("settings.lmPrecisionMissing");
    ui.lmPrecisionHint.style.color = installed ? "var(--ok, #22c55e)" : "var(--warn, #f59e0b)";
    ui.downloadSelectedLmBtn.classList.toggle("hidden", installed);
  }

  function renderPrecisionUI(st) {
    const map = getLmPrecisionMap(st?.check);
    const installedLabel = t("precision.status.installed");
    const missingLabel = t("precision.status.missing");
    if (ui.precisionSelect) {
      for (const opt of ui.precisionSelect.options) {
        if (!opt.value || opt.value === "auto") continue;
        const base = t(`precision.${opt.value}`);
        const badge = map[opt.value] ? installedLabel : missingLabel;
        opt.textContent = `${base} · ${badge}`;
      }
    }
    if (ui.lmPrecisionSelect) {
      for (const opt of ui.lmPrecisionSelect.options) {
        if (!opt.value) continue;
        const badge = map[opt.value] ? installedLabel : missingLabel;
        opt.textContent = `${opt.value.toUpperCase()}（${badge}）`;
      }
    }
    syncInstallModelsBtn();
    syncLmPrecisionHint();
  }

  ui.precisionSelect?.addEventListener("change", syncInstallModelsBtn);
  ui.lmPrecisionSelect?.addEventListener("change", syncLmPrecisionHint);
  ui.downloadSelectedLmBtn?.addEventListener("click", () => {
    const prec = ui.lmPrecisionSelect?.value;
    if (!prec || !ui.precisionSelect) return;
    ui.precisionSelect.value = prec;
    syncInstallModelsBtn();
    ui.installModelsBtn.click();
  });

  function selectedLaunchMode() {
    return document.querySelector('input[name="launchMode"]:checked')?.value || "auto";
  }

  function syncLaunchManualUI() {
    const activeModel = currentState?.active_model || "flash";
    const isNonFlash = activeModel === "yue2" || activeModel === "ace-step-1.0";
    if (ui.nonFlashLaunchNotice) {
      ui.nonFlashLaunchNotice.classList.toggle("hidden", !isNonFlash);
      if (isNonFlash) {
        const label = activeModel === "yue2" ? "YuE2" : "ACE-Step 1.0";
        ui.nonFlashLaunchNotice.textContent = t("settings.nonFlashLaunchNotice", { model: label });
      }
    }
    if (ui.launchModes) ui.launchModes.classList.toggle("hidden", isNonFlash);
    if (ui.launchManualFieldset) ui.launchManualFieldset.classList.toggle("hidden", isNonFlash);
    const isManual = !isNonFlash && selectedLaunchMode() === "manual";
    if (ui.launchManualFieldset) ui.launchManualFieldset.disabled = !isManual;
    if (ui.vramInput) ui.vramInput.disabled = !isManual || !ui.lowVramInput.checked;
    syncLmPrecisionHint();
  }

  for (const radio of document.querySelectorAll('input[name="launchMode"]')) {
    radio.addEventListener("change", syncLaunchManualUI);
  }
  ui.lowVramInput?.addEventListener("change", syncLaunchManualUI);
  function renderActiveModelOptions(st) {
    if (!ui.activeModelSelect) return;
    const map = st?.check?.installed_models || {};
    const installedLabel = t("model.status.installed");
    const missingLabel = t("model.status.missing");
    for (const opt of ui.activeModelSelect.options) {
      const base = opt.dataset.baseLabel || opt.textContent;
      opt.dataset.baseLabel = base;
      const badge = map[opt.value] ? installedLabel : missingLabel;
      opt.textContent = `${base}（${badge}）`;
    }
    if (ui.installActiveModelBtn) {
      const selectedInstalled = Boolean(map[ui.activeModelSelect.value]);
      ui.installActiveModelBtn.classList.toggle("hidden", selectedInstalled);
      ui.installActiveModelBtn.textContent = t("model.download");
    }
  }

  ui.activeModelSelect?.addEventListener("change", async () => {
    if (!invoke) return;
    const model = ui.activeModelSelect.value;
    const selectedOpt = ui.activeModelSelect.selectedOptions?.[0];
    const label = selectedOpt?.dataset.baseLabel || selectedOpt?.textContent || model;
    const willRestart =
      Boolean(currentState?.is_ui_running) &&
      Boolean(currentState?.check?.installed_models?.[model]);
    setBusy(true);
    if (willRestart) {
      setNotice(t("model.restarting", { model: label }), "loading");
    }
    try {
      const res = await invoke("set_active_model", { model });
      renderState(res.state);
      if (res.restarted) {
        setNotice(t("model.switchedRestarted", { model: label }), "ok");
      } else if (!res.model_installed && res.state.is_ui_running) {
        setNotice(t("model.switchedNotInstalled", { model: label }), "warn");
      } else {
        setNotice(t("model.switched", { model: label }), "ok");
      }
    } catch (err) {
      if (currentState) ui.activeModelSelect.value = currentState.active_model || "flash";
      setNotice(t("model.switchFailed", { err: String(err) }), "err");
    } finally {
      setBusy(false);
    }
  });

  ui.saveSettingsBtn.addEventListener("click", async () => {
    if (!invoke) return;
    setBusy(true);
    try {
      const st = await invoke("update_settings", {
        patch: {
          model_source: ui.modelSourceSelect.value,
          http_proxy: ui.proxyInput.value,
          audio_vram_gib: ui.vramInput.value,
          model_load_mode: ui.modelLoadModeSelect.value,
          launch_mode: selectedLaunchMode(),
          lm_precision: ui.lmPrecisionSelect.value,
          staged: ui.stagedSelect.value === "true",
          low_vram: ui.lowVramInput.checked,
          split_vocab: ui.splitVocabInput.checked,
          decoder_half: ui.decoderHalfInput.checked,
          gpu_memory_utilization: ui.gpuUtilInput.value,
          kv_cache_memory_mib: ui.kvCacheMibInput.value,
          backend_port: Number(ui.backendPortInput.value),
          ui_port: Number(ui.uiPortInput.value),
          close_to_tray: ui.closeToTrayInput.checked,
          ...(ui.audiocppGpuModeField && !ui.audiocppGpuModeField.classList.contains("hidden")
            ? { audiocpp_gpu_mode: ui.audiocppGpuModeSelect.value }
            : {}),
        },
      });
      const sameDir =
        currentState &&
        (currentState.config?.data_dir || null) === (st.config?.data_dir || null);
      if (sameDir && currentState.cache_stats != null) {
        st.cache_stats = currentState.cache_stats;
        st.engine_version = currentState.engine_version;
        st.engine_outdated = currentState.engine_outdated;
        renderState(st);
      } else {
        renderState(st);
        refreshDeferredState();
      }
      setNotice(t("settings.saved"), "ok");
    } catch (err) {
      setNotice(t("settings.saveFailed", { err: String(err) }), "err");
    } finally {
      setBusy(false);
    }
  });

  ui.checkAppUpdateBtn.addEventListener("click", runCheckAppUpdate);

  async function runInstallAppUpdate() {
    if (!invoke) return;
    setBusy(true);
    setNotice(t("tools.appUpdate.downloading"), "warn");
    try {
      await invoke("install_app_update");
    } catch (err) {
      setNotice(t("tools.appUpdate.installFailed", { err: String(err) }), "err");
    } finally {
      setBusy(false);
    }
  }

  ui.installAppUpdateBtn.addEventListener("click", runInstallAppUpdate);

  ui.openReleaseBtn.addEventListener("click", async () => {
    if (!invoke || !pendingAppUpdate || !pendingAppUpdate.release_url) return;
    try {
      await invoke("open_external_url", { url: pendingAppUpdate.release_url });
    } catch (err) {
      setNotice(t("tools.appUpdate.openFailed", { err: String(err) }), "err");
    }
  });

  ui.cleanCacheBtn.addEventListener("click", async () => {
    if (!invoke) return;
    setBusy(true);
    try {
      const res = await invoke("clean_cache");
      const st = await invoke("get_bootstrap_state");
      renderState(st);
      refreshDeferredState();
      setNotice(t("tools.cache.done", { freed: fmtBytes(res.freed_bytes) }), "ok");
    } catch (err) {
      setNotice(t("tools.cache.failed", { err: String(err) }), "err");
    } finally {
      setBusy(false);
    }
  });

  ui.exportDiagBtn.addEventListener("click", async () => {
    if (!invoke) return;
    setBusy(true);
    try {
      const path = await invoke("export_diagnostics");
      setNotice(t("tools.diag.done", { path }), "ok");
    } catch (err) {
      setNotice(t("tools.diag.failed", { err: String(err) }), "err");
    } finally {
      setBusy(false);
    }
  });

  (async () => {
    const activeLocale = await i18n.init();
    if (ui.langSelect) ui.langSelect.value = activeLocale;

    const wantsUpdateCheck = window.location.hash === "#settings-update";
    const wantsUpdateInstall = window.location.hash === "#settings-install";
    if (window.location.hash === "#settings" || wantsUpdateCheck || wantsUpdateInstall) {
      switchTab("settings");
    }
    if (!invoke) {
      setNotice(t("app.previewMode"), "err");
      return;
    }

    if (listen) {
      await listen("app-update-available", (ev) => {
        renderAppUpdateInfo(ev.payload, true);
      });
      await listen("app-update-check-requested", () => {
        switchTab("settings");
        runCheckAppUpdate();
      });
      await listen("launch-progress", (ev) => {
        applyLaunchProgress(ev.payload);
      });
      await listen("installer-progress", (ev) => {
        const p = ev.payload || {};
        ui.progressWrap.classList.add("visible");
        ui.progressTitle.textContent = p.message || p.stage || t("progress.processing");
        if (typeof p.percent === "number") {
          ui.progressFill.style.width = `${Math.max(0, Math.min(100, p.percent)).toFixed(1)}%`;
        }
        const parts = [];
        if (typeof p.percent === "number") parts.push(`${p.percent.toFixed(1)}%`);
        if (typeof p.speed_mb_s === "number") parts.push(`${p.speed_mb_s.toFixed(2)} MB/s`);
        if (p.eta_sec != null) parts.push(t("progress.eta", { eta: fmtEta(p.eta_sec) }));
        ui.progressStats.textContent = parts.join(" · ") || p.stage || "";
        if (p.message) appendLog(p.message);
      });
      await listen("models-move-progress", (ev) => {
        const p = ev.payload || {};
        ui.modelsMoveProgressWrap.classList.add("visible");
        ui.modelsMoveTitle.textContent = p.message || p.stage || t("progress.processing");
        if (typeof p.percent === "number") {
          ui.modelsMoveFill.style.width = `${Math.max(0, Math.min(100, p.percent)).toFixed(1)}%`;
        }
        const parts = [];
        if (typeof p.percent === "number") parts.push(`${p.percent.toFixed(1)}%`);
        if (p.total_bytes > 0) {
          parts.push(`${fmtBytes(p.bytes_done)} / ${fmtBytes(p.total_bytes)}`);
        }
        if (typeof p.speed_mb_s === "number" && p.speed_mb_s > 0) {
          parts.push(`${p.speed_mb_s.toFixed(1)} MB/s`);
        }
        if (p.eta_sec != null && p.stage === "moving" && p.eta_sec > 0) {
          parts.push(t("progress.eta", { eta: fmtEta(p.eta_sec) }));
        }
        ui.modelsMoveStats.textContent = parts.join(" · ") || p.stage || "";
        ui.modelsMoveDetail.textContent = p.current_file || "";
      });
    }

    try {
      const pending = await invoke("get_pending_app_update");
      if (pending && pending.update_available) {
        renderAppUpdateInfo(pending, true);
      }
      const st = await invoke("get_bootstrap_state");
      const ready = renderState(st);
      refreshDeferredState();
      refreshResilienceLists();
      if (!ready && !autoProbedOnce) {
        autoProbedOnce = true;
        invoke("probe_network")
          .then((res) => {
            lastNetProbe = res;
            renderNetworkBanner(res, Boolean(currentState?.config?.hf_mirror));
          })
          .catch(() => {});
      }
      const launchSt = await invoke("get_launch_status").catch(() => null);
      if (launchSt && launchSt.phase && launchSt.phase !== "idle") {
        applyLaunchProgress(launchSt);
      }
      const stayInPanel =
        window.location.hash === "#setup" ||
        window.location.hash === "#settings" ||
        wantsUpdateCheck ||
        wantsUpdateInstall;
      if (wantsUpdateInstall && pending && pending.update_available) {
        await runInstallAppUpdate();
      } else if (wantsUpdateCheck) {
        runCheckAppUpdate();
      } else if (ready && !st.needs_onboarding && !stayInPanel) {
        // Mode B: stay on launcher while prewarming services in the background.
        invoke("prewarm_studio").catch(() => {});
      }
    } catch (err) {
      setNotice(t("app.initFailed", { err: String(err) }), "err");
    }
  })();
})();
