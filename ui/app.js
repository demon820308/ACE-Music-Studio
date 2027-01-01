import { $, state, api, showError } from "/core.js";
import { initI18n, setLocale, getLocale, t } from "/i18n.js";
import { setMode, setSeedMode, syncInspireHint, syncInspireInstUI, restoreComposerDraft } from "/composer.js";
import { loadLlmConfig } from "/llm.js";
import { refreshStatus, reportLaunchIssues } from "/settings.js";
import { syncFilterUI, loadLibrary } from "/library.js";
import "/player-detail.js";
import "/score-tools.js";
import "/audio-tools.js";
import "/retake-studio.js";
import "/rewrite.js";
import { initImmersivePlayer } from "/immersive-player.js";
import { openModelHub, closeModelHub } from "/model-hub.js";
import { initCreativeTools } from "/studio-creative.js";

$("nav-models")?.addEventListener("click", () => openModelHub("generation"));
$("nav-create")?.addEventListener("click", () => closeModelHub());
$("btn-env-open")?.addEventListener("click", () => {
  api("/api/studio/navigate/launcher", undefined, "POST").catch((err) => showError(err?.message || String(err)));
});


// --- Left Rail Collapse Toggle (like acemusic.ai/create/) ---
const RAIL_KEY = "acemusic-rail-collapsed";
if (localStorage.getItem(RAIL_KEY) === "1") {
  $("left-rail")?.classList.add("collapsed");
}
$("btn-rail-toggle").onclick = () => {
  const collapsed = $("left-rail").classList.toggle("collapsed");
  localStorage.setItem(RAIL_KEY, collapsed ? "1" : "0");
};

window.addEventListener("beforeunload", (e) => {
  const prepInFlight = (state.isRunning && !state.runningId)
    || state.reference?.status === "uploading"
    || state.reference?.status === "scoring";
  if (prepInFlight) {
    e.preventDefault();
    e.returnValue = "";
  }
});

// Bottom drag-resize handles for all composer input boxes
document.querySelectorAll(".box-resize-handle").forEach((handle) => {
  handle.addEventListener("pointerdown", (e) => {
    const target = $(handle.dataset.resizeTarget);
    if (!target) return;
    e.preventDefault();
    const startY = e.clientY;
    const startH = target.getBoundingClientRect().height;
    handle.classList.add("dragging");
    handle.setPointerCapture?.(e.pointerId);
    const onMove = (ev) => {
      const nextH = Math.max(64, Math.min(560, startH + (ev.clientY - startY)));
      target.style.height = `${Math.round(nextH)}px`;
      target.style.flex = "none";
      const box = target.closest(".inspire-box, .composer-section");
      if (box) {
        box.style.flex = "none";
        target.parentElement.style.flex = "none";
      }
      const fold = target.closest(".create-fold");
      if (fold) fold.style.minHeight = "0";
    };
    const onUp = () => {
      handle.classList.remove("dragging");
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  });
});

// Init i18n first so DOM and dynamic modules render in the active locale.
(async () => {
  await initI18n();
  setSeedMode(state.seedMode, { preserveInput: true });
  initCreativeTools();
  initImmersivePlayer();
  const langSelect = $("ui-lang-select");
  if (langSelect) {
    langSelect.value = getLocale();
    langSelect.addEventListener("change", async () => {
      await setLocale(langSelect.value);
      setSeedMode(state.seedMode, { preserveInput: true });
    });
  }
  api("/api/studio-config")
    .then((cfg) => {
      state.updateBridge = Boolean(cfg?.update_bridge);
      if (state.updateBridge) {
        const envBtn = $("btn-env-open");
        if (envBtn) envBtn.hidden = false;
        refreshStatus();
        initEngineBootBar();
      }
      if (cfg?.backend_url) {
        document.querySelectorAll("a[data-backend-link]").forEach((a) => {
          a.href = cfg.backend_url.replace(/\/+$/, "") + "/";
        });
      }
      const verEl = $("ui-app-version");
      if (verEl && cfg?.app_version) {
        verEl.textContent = `v${cfg.app_version}`;
        verEl.hidden = false;
      }
      const checkBtn = $("btn-ui-check-update");
      const installBtn = $("btn-ui-install-update");
      const releaseBtn = $("btn-ui-open-release");
      const statusEl = $("ui-app-update-status");
      if (cfg?.update_bridge && checkBtn && installBtn && releaseBtn && statusEl) {
        checkBtn.hidden = false;
        checkBtn.addEventListener("click", async () => {
          checkBtn.disabled = true;
          installBtn.hidden = true;
          releaseBtn.hidden = true;
          statusEl.hidden = false;
          statusEl.textContent = t("update.checking");
          try {
            const info = await api("/api/studio/app-update/check");
            statusEl.textContent = info?.message || "";
            if (info?.update_available) {
              const canAuto = info.install_kind === "windows_nsis" || info.install_kind === "macos_dmg";
              installBtn.hidden = !canAuto;
              releaseBtn.hidden = !info.release_url;
            }
          } catch (err) {
            statusEl.textContent = t("update.failed", { err: err?.message || String(err) });
          } finally {
            checkBtn.disabled = false;
          }
        });
        installBtn.addEventListener("click", async () => {
          installBtn.disabled = true;
          statusEl.hidden = false;
          statusEl.textContent = t("update.startingInstall");
          try {
            await api("/api/studio/app-update/install", { method: "POST" });
          } catch (err) {
            statusEl.textContent = t("update.failed", { err: err?.message || String(err) });
            installBtn.disabled = false;
          }
        });
        releaseBtn.addEventListener("click", async () => {
          try {
            await api("/api/studio/app-update/open-release", { method: "POST" });
          } catch (err) {
            statusEl.hidden = false;
            statusEl.textContent = t("update.failed", { err: err?.message || String(err) });
          }
        });
      }
    })
    .catch(() => {});
  const savedMode = (() => { try { return localStorage.getItem("acemusic_mode"); } catch { return null; } })();
  setMode(["inspire", "create", "cover", "retake"].includes(savedMode) ? savedMode : "inspire");
  restoreComposerDraft();
  syncInspireHint();
  syncInspireInstUI();
  loadLlmConfig();
  refreshStatus();
  api("/api/launch").then(reportLaunchIssues).catch(() => {});
  syncFilterUI();
  loadLibrary().catch((err) => showError(err.message));
  setInterval(refreshStatus, 15000);
})();

function initEngineBootBar() {
  const bar = $("engine-boot-bar");
  const textEl = $("engine-boot-text");
  const elapsedEl = $("engine-boot-elapsed");
  const etaEl = $("engine-boot-eta");
  const pctEl = $("engine-boot-pct");
  const fillEl = $("engine-boot-fill");
  if (!bar || !textEl || !pctEl || !fillEl) return;

  let timer = null;
  let wasBooting = false;
  let shownPct = 0;

  let wakeGraceUntil = 0;

  const stop = () => {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  };

  const poll = async () => {
    try {
      const st = await api("/api/studio/launch/status");
      if (bar.dataset.source === "task") return;
      if (!st || st.phase === "idle" || st.phase === "ready") {
        bar.hidden = true;
        bar.classList.remove("error", "is-task");
        delete bar.dataset.source;
        if (wasBooting || Date.now() >= wakeGraceUntil) stop();
        if (wasBooting && st?.phase === "ready") {
          refreshStatus();
          loadLibrary().catch(() => {});
        }
        wasBooting = false;
        return;
      }
      if (st.phase === "error") {
        bar.dataset.source = "boot";
        bar.hidden = false;
        bar.classList.remove("is-task");
        bar.classList.add("error");
        bar.title = "";
        textEl.textContent = st.detail ? `${st.title || t("boot.failed")}: ${st.detail}` : (st.title || t("boot.failed"));
        if (elapsedEl) elapsedEl.textContent = "";
        if (etaEl) etaEl.textContent = "";
        pctEl.textContent = "";
        fillEl.classList.remove("is-indeterminate");
        fillEl.style.width = "100%";
        stop();
        wasBooting = false;
        return;
      }
      wasBooting = true;
      bar.dataset.source = "boot";
      bar.hidden = false;
      bar.classList.remove("error", "is-task");
      bar.title = "";
      if (elapsedEl) elapsedEl.textContent = "";
      if (etaEl) etaEl.textContent = "";
      fillEl.classList.remove("is-indeterminate");
      const rawPct = typeof st.percent === "number" ? st.percent : 0;
      const capPct = Math.min(95, rawPct + 12);
      shownPct = Math.min(capPct, Math.max(shownPct + (shownPct < capPct ? 1.5 : 0), rawPct));
      const displayPct = Math.round(shownPct);
      textEl.textContent = st.detail ? `${st.title} · ${st.detail}` : (st.title || t("boot.loading"));
      if (typeof st.eta_deadline_ms === "number" && st.eta_deadline_ms > 0) {
        const rem = Math.ceil((st.eta_deadline_ms - Date.now()) / 1000);
        const etaStr = rem > 0
          ? t("boot.etaRemaining", { eta: rem >= 60 ? `${Math.floor(rem / 60)}m${String(rem % 60).padStart(2, "0")}s` : `${rem}s` })
          : t("boot.etaSoon");
        pctEl.textContent = `${displayPct}% · ${etaStr}`;
      } else {
        pctEl.textContent = `${displayPct}%`;
      }
      fillEl.style.width = `${Math.max(4, shownPct).toFixed(1)}%`;
    } catch {
      // Keep current state across transient polling errors.
    }
  };

  const startPolling = (isWake = false) => {
    shownPct = 0;
    if (isWake) wakeGraceUntil = Date.now() + 2500;
    poll();
    if (!timer) timer = setInterval(poll, 1000);
  };

  window.addEventListener("studio-engine-boot", () => startPolling(true));
  startPolling(false);
}

