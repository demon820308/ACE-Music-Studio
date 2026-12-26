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
    langSelect: $("langSelect"),
    launchBtn: $("launchBtn"),
    dirInput: $("dirInput"),
    diskMeta: $("diskMeta"),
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
    installModelsBtn: $("installModelsBtn"),
    progressWrap: $("progressWrap"),
    progressTitle: $("progressTitle"),
    progressStats: $("progressStats"),
    progressFill: $("progressFill"),
    progressLog: $("progressLog"),
    modelSourceSelect: $("modelSourceSelect"),
    proxyInput: $("proxyInput"),
    vramInput: $("vramInput"),
    backendPortInput: $("backendPortInput"),
    uiPortInput: $("uiPortInput"),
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
  };

  let currentState = null;
  let pendingAppUpdate = null;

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

  function stopLaunchTicker() {
    if (launchTicker) {
      clearInterval(launchTicker);
      launchTicker = null;
    }
    launchState = null;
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
  }

  function setLaunchProgress(percent, title, detail, etaDeadlineMs) {
    const nextDeadline = typeof etaDeadlineMs === "number" && etaDeadlineMs > 0 ? etaDeadlineMs : null;
    if (!launchState) {
      launchState = {
        startedAt: Date.now(),
        targetPercent: percent,
        displayPercent: percent,
        title,
        detail,
        etaDeadlineMs: nextDeadline,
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
    }
    renderLaunchNotice();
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
    [
      ui.launchBtn,
      ui.browseBtn,
      ui.saveDirBtn,
      ui.probeNetBtn,
      ui.installEngineBtn,
      ui.installModelsBtn,
      ui.saveSettingsBtn,
      ui.checkAppUpdateBtn,
      ui.installAppUpdateBtn,
      ui.cleanCacheBtn,
      ui.exportDiagBtn,
    ].forEach((b) => (b.disabled = flag));
  }

  function appendLog(line) {
    const lines = ui.progressLog.textContent ? ui.progressLog.textContent.split("\n") : [];
    lines.push(line);
    if (lines.length > 80) lines.splice(0, lines.length - 80);
    ui.progressLog.textContent = lines.join("\n");
    ui.progressLog.scrollTop = ui.progressLog.scrollHeight;
  }

  function renderState(st) {
    currentState = st;
    ui.platformMeta.textContent = `v${st.app_version} · ${st.os} (${st.arch})${st.engine_version ? " · " + st.engine_version : ""}`;
    if (ui.appVersionBadge) {
      ui.appVersionBadge.textContent = `v${st.app_version}`;
      ui.appVersionBadge.classList.remove("hidden");
    }
    ui.launchBtn.textContent = st.is_ui_running ? t("btn.return") : t("btn.launch");

    if (st.config?.data_dir) {
      ui.dirInput.value = st.config.data_dir;
    }

    if (st.path_health) {
      const gib = st.path_health.available_gib;
      ui.diskMeta.textContent =
        gib != null
          ? t("dir.diskFree", { gib: gib.toFixed(1), min: st.path_health.recommended_min_gib })
          : t("dir.diskDefault");
      if (st.path_health.warnings && st.path_health.warnings.length > 0) {
        ui.pathWarnings.textContent = st.path_health.warnings.join(" ");
        ui.pathWarnings.classList.remove("hidden");
      } else {
        ui.pathWarnings.classList.add("hidden");
      }
    } else {
      ui.diskMeta.textContent = t("dir.diskNonSystem");
      ui.pathWarnings.classList.add("hidden");
    }

    const chk = st.check || {};
    ui.dotEngine.className = "dot " + (chk.engine_exists ? (st.engine_outdated ? "warn" : "ok") : "err");
    ui.descEngine.textContent = chk.engine_exists
      ? st.engine_outdated
        ? t("components.engine.outdated", {
            current: st.engine_version || "?",
            target: st.target_engine_version || "",
          })
        : (st.engine_version || t("components.engine.installed"))
      : t("components.engine.missing");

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

    ui.modelSourceSelect.value = st.config?.model_source || "auto";
    ui.proxyInput.value = st.config?.http_proxy || "";
    ui.vramInput.value = st.config?.audio_vram_gib || "";
    ui.backendPortInput.value = st.config?.backend_port ?? 23765;
    ui.uiPortInput.value = st.config?.ui_port ?? 23766;
    ui.closeToTrayInput.checked = Boolean(st.config?.close_to_tray);

    const cache = st.cache_stats || { uv_cache_bytes: 0, tmp_bytes: 0, total_bytes: 0 };
    ui.cacheDesc.textContent = t("tools.cache.desc", {
      total: fmtBytes(cache.total_bytes),
      uv: fmtBytes(cache.uv_cache_bytes),
      tmp: fmtBytes(cache.tmp_bytes),
    });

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
      stopLaunchTicker();
      ui.launchBtn.textContent = currentState?.is_ui_running ? t("btn.return") : t("btn.launch");
      setNotice(t("launch.failed", { err: String(p.detail || p.title || "") }), "err");
      return;
    }
    if (typeof p.percent === "number") {
      setLaunchProgress(p.percent, p.title || t("launch.startingFallback"), p.detail || "", p.eta_deadline_ms ?? null);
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

  ui.probeNetBtn.addEventListener("click", async () => {
    if (!invoke) return;
    setBusy(true);
    setNotice(t("net.probing"), "loading");
    try {
      const res = await invoke("probe_network");
      setNotice(res.summary, "ok");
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
      setNotice(t("engine.installed"), "ok");
    } catch (err) {
      setNotice(t("engine.failed", { err: String(err) }), "err");
    } finally {
      setBusy(false);
    }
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
      const st = await invoke("install_models", { precision: ui.precisionSelect.value });
      renderState(st);
      setNotice(t("models.installed"), "ok");
    } catch (err) {
      setNotice(t("models.failed", { err: String(err) }), "err");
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
          backend_port: Number(ui.backendPortInput.value),
          ui_port: Number(ui.uiPortInput.value),
          close_to_tray: ui.closeToTrayInput.checked,
        },
      });
      renderState(st);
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
    }

    try {
      const pending = await invoke("get_pending_app_update");
      if (pending && pending.update_available) {
        renderAppUpdateInfo(pending, true);
      }
      const st = await invoke("get_bootstrap_state");
      const ready = renderState(st);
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
