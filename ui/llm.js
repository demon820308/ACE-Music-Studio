import { $, state, activeModel, api, openModal, showError } from "/core.js";
import { t } from "/i18n.js";
import { syncStyleChips, syncInspireHint } from "/composer.js";
import { openSettingsModal } from "/settings.js";

const LLM_DEFAULTS = {
  ollama: { baseUrl: "http://127.0.0.1:11434/v1", model: "qwen2.5:7b", keyLabel: "API Key（本地 Ollama 可留空）" },
  lmstudio: { baseUrl: "http://127.0.0.1:1234/v1", model: "", keyLabel: "API Key（LM Studio 可留空）" },
  openai: { baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini", keyLabel: "API Key" },
  anthropic: { baseUrl: "https://api.anthropic.com", model: "claude-sonnet-4-20250514", keyLabel: "API Key" },
  gemini: { baseUrl: "https://generativelanguage.googleapis.com/v1beta", model: "gemini-2.5-flash", keyLabel: "API Key" },
};
const llmUi = { editingId: null, editingMaskedKey: "", fetchSeq: 0 };

function resolveLlmSubmitKey(raw) {
  const s = (raw || "").trim();
  return llmUi.editingId && llmUi.editingMaskedKey && s === llmUi.editingMaskedKey ? "" : s;
}

function showLlmTestResult(res) {
  const el = $("llm-test-result");
  if (!el) return;
  if (!res) { el.hidden = true; return; }
  el.hidden = false;
  el.className = `llm-test-banner ${res.ok ? "ok" : "err"}`;
  el.textContent = res.ok
    ? `${res.message || t("llm.connected")}${res.latencyMs != null ? ` (${res.latencyMs}ms)` : ""}`
    : t("llm.connectFailed", { err: res.error || t("llm.unknownErr") });
}

function syncLlmSummaryUI() {
  const cfg = state.llmConfig || { activeProfileId: "", audioProfileId: "", profiles: [] };
  const active = (cfg.profiles || []).find((p) => p.id === cfg.activeProfileId) || null;
  const audioProf = (cfg.profiles || []).find((p) => p.id === cfg.audioProfileId) || null;
  if ($("llm-settings-summary")) {
    if (active && audioProf && audioProf.id !== active.id) {
      $("llm-settings-summary").textContent = `${active.model || active.name} · 音频:${audioProf.model || audioProf.name}`;
    } else {
      $("llm-settings-summary").textContent = active ? `${active.model || active.name} (${active.provider})` : "未配置";
    }
  }
  const audioRow = $("llm-audio-row");
  const audioSel = $("llm-audio-profile-select");
  if (audioRow && audioSel) {
    audioRow.hidden = !(cfg.profiles || []).length;
    audioSel.innerHTML = "";
    const defOpt = document.createElement("option");
    defOpt.value = "";
    defOpt.textContent = "跟随当前主模型（不支持音频时自动降级）";
    audioSel.appendChild(defOpt);
    for (const p of cfg.profiles || []) {
      const opt = document.createElement("option");
      opt.value = p.id;
      opt.textContent = `${p.model || p.name} (${p.provider})`;
      audioSel.appendChild(opt);
    }
    audioSel.value = cfg.audioProfileId || "";
  }
  const pill = $("inspire-llm-pill");
  if (pill) {
    pill.title = active
      ? t("llm.activeHint", { model: active.model || active.name })
      : t("llm.unconfiguredHint");
    pill.classList.toggle("ready", Boolean(active));
  }
  window.dispatchEvent(new CustomEvent("studio-llm-changed", { detail: cfg }));
}

function renderLlmProfiles() {
  const list = $("llm-profile-list");
  if (!list) return;
  const cfg = state.llmConfig || { activeProfileId: "", profiles: [] };
  list.innerHTML = "";
  if (!cfg.profiles.length) {
    const empty = document.createElement("div");
    empty.className = "muted";
    empty.style.cssText = "font-size:11.5px;padding:6px 2px;";
    empty.textContent = "尚未添加 AI 辅助模型。添加本地 Ollama 或兼容 API 后，即可在「灵感」模式一句话自动写词，或在「原风翻唱」反推外部音频风格。";
    list.appendChild(empty);
    return;
  }
  for (const p of cfg.profiles) {
    const active = p.id === cfg.activeProfileId;
    const card = document.createElement("div");
    card.className = `llm-profile-card${active ? " active" : ""}`;
    const main = document.createElement("div");
    main.className = "llm-profile-main";
    const row = document.createElement("div");
    row.className = "llm-profile-title-row";
    const title = document.createElement("span");
    title.className = "llm-profile-title";
    title.textContent = p.model || p.name;
    const provTag = document.createElement("span");
    provTag.className = "llm-tag";
    provTag.textContent = p.provider;
    row.append(title, provTag);
    if (active) {
      const cur = document.createElement("span");
      cur.className = "llm-tag current";
      cur.textContent = "当前";
      row.appendChild(cur);
    }
    if (cfg.audioProfileId && p.id === cfg.audioProfileId) {
      const aud = document.createElement("span");
      aud.className = "llm-tag";
      aud.textContent = "音频分析";
      row.appendChild(aud);
    }
    const sub = document.createElement("div");
    sub.className = "llm-profile-sub";
    sub.textContent = `${p.name && p.name !== p.model ? `${p.name} · ` : ""}${p.baseUrl}${p.hasApiKey ? ` · ${p.apiKeyMasked}` : ""}`;
    main.append(row, sub);

    const acts = document.createElement("div");
    acts.className = "llm-profile-actions";
    const btnTest = document.createElement("button");
    btnTest.type = "button";
    btnTest.className = "llm-mini-btn";
    btnTest.textContent = "测试";
    btnTest.onclick = () => runLlmTest({ id: p.id, provider: p.provider });
    acts.appendChild(btnTest);

    if (!active) {
      const btnUse = document.createElement("button");
      btnUse.type = "button";
      btnUse.className = "llm-mini-btn use";
      btnUse.textContent = "使用";
      btnUse.onclick = async () => {
        try {
          state.llmConfig = await api("/api/studio/llm/config/activate", { id: p.id });
          syncLlmSummaryUI();
          renderLlmProfiles();
        } catch (err) { showLlmTestResult({ ok: false, error: err.message }); }
      };
      acts.appendChild(btnUse);
    }

    const btnEdit = document.createElement("button");
    btnEdit.type = "button";
    btnEdit.className = "llm-mini-btn";
    btnEdit.textContent = "编辑";
    btnEdit.onclick = () => openLlmForm(p);
    const btnDel = document.createElement("button");
    btnDel.type = "button";
    btnDel.className = "llm-mini-btn danger";
    btnDel.textContent = "删除";
    btnDel.onclick = async () => {
      try {
        state.llmConfig = await api("/api/studio/llm/config/delete", { id: p.id });
        if (llmUi.editingId === p.id) closeLlmForm();
        syncLlmSummaryUI();
        renderLlmProfiles();
      } catch (err) { showLlmTestResult({ ok: false, error: err.message }); }
    };
    acts.append(btnEdit, btnDel);
    card.append(main, acts);
    list.appendChild(card);
  }
}

export async function loadLlmConfig() {
  try {
    state.llmConfig = await api("/api/studio/llm/config");
    syncLlmSummaryUI();
    renderLlmProfiles();
  } catch { /* ignore if server does not expose llm config */ }
}

function closeLlmForm() {
  llmUi.editingId = null;
  llmUi.editingMaskedKey = "";
  if ($("llm-form")) $("llm-form").hidden = true;
  if ($("llm-models-error")) $("llm-models-error").hidden = true;
}

function resetLlmModelSelect() {
  const sel = $("llm-model-select");
  const inp = $("llm-model");
  if (sel) {
    sel.innerHTML = "";
    sel.hidden = true;
  }
  if (inp) inp.hidden = false;
}

function openLlmForm(profile = null) {
  showLlmTestResult(null);
  $("llm-models-error").hidden = true;
  resetLlmModelSelect();
  if (profile) {
    llmUi.editingId = profile.id;
    llmUi.editingMaskedKey = profile.apiKeyMasked || "";
    $("llm-form-title").textContent = "编辑模型配置";
    $("llm-name").value = profile.name || "";
    $("llm-provider").value = profile.provider || "openai";
    $("llm-base-url").value = profile.baseUrl || "";
    $("llm-api-key").type = profile.apiKeyMasked ? "text" : "password";
    $("llm-api-key").value = profile.apiKeyMasked || "";
    $("llm-api-key-label").textContent = "API Key（留空或保持不变则保留原 Key）";
    $("llm-model").value = profile.model || "";
  } else {
    llmUi.editingId = null;
    llmUi.editingMaskedKey = "";
    $("llm-form-title").textContent = "添加模型配置";
    $("llm-name").value = "";
    $("llm-provider").value = "ollama";
    $("llm-base-url").value = LLM_DEFAULTS.ollama.baseUrl;
    $("llm-api-key").type = "password";
    $("llm-api-key").value = "";
    $("llm-api-key-label").textContent = LLM_DEFAULTS.ollama.keyLabel;
    $("llm-model").value = LLM_DEFAULTS.ollama.model;
  }
  $("llm-form").hidden = false;
  scheduleAutoFetchModels(60);
}

let llmAutoFetchTimer = null;
function scheduleAutoFetchModels(delayMs = 450) {
  clearTimeout(llmAutoFetchTimer);
  llmAutoFetchTimer = setTimeout(() => {
    if ($("llm-form")?.hidden) return;
    const baseUrl = $("llm-base-url")?.value.trim() || "";
    const provider = $("llm-provider")?.value || "openai";
    const key = resolveLlmSubmitKey($("llm-api-key")?.value || "");
    if (!/^https?:\/\/.+/i.test(baseUrl)) return;
    if (provider !== "ollama" && provider !== "lmstudio" && !key && !llmUi.editingId) return;
    fetchLlmModels({ silent: true });
  }, delayMs);
}

async function fetchLlmModels(opts = {}) {
  const baseUrl = $("llm-base-url").value.trim();
  if (!/^https?:\/\/.+/i.test(baseUrl)) {
    if (!opts.silent) {
      $("llm-models-error").textContent = "请先填写有效的 http(s):// Base URL";
      $("llm-models-error").hidden = false;
    }
    return;
  }
  const seq = ++llmUi.fetchSeq;
  const btn = $("btn-llm-fetch-models");
  btn.disabled = true;
  btn.textContent = "拉取中...";
  $("llm-models-error").hidden = true;
  try {
    const data = await api("/api/studio/llm/models", {
      ...(llmUi.editingId ? { id: llmUi.editingId } : {}),
      provider: $("llm-provider").value,
      baseUrl,
      apiKey: resolveLlmSubmitKey($("llm-api-key").value),
    });
    if (seq !== llmUi.fetchSeq) return;
    const models = Array.isArray(data.models) ? data.models : [];
    const sel = $("llm-model-select");
    const inp = $("llm-model");
    if (models.length && sel && inp) {
      sel.innerHTML = "";
      for (const m of models) {
        const opt = document.createElement("option");
        opt.value = m;
        opt.textContent = m;
        sel.appendChild(opt);
      }
      const customOpt = document.createElement("option");
      customOpt.value = "__custom__";
      customOpt.textContent = "手动输入模型名...";
      sel.appendChild(customOpt);
      const cur = inp.value.trim();
      const picked = cur && models.includes(cur) ? cur : models[0];
      sel.value = picked;
      inp.value = picked;
      sel.hidden = false;
      inp.hidden = true;
    } else {
      resetLlmModelSelect();
      if (!opts.silent) {
        $("llm-models-error").textContent = "未拉取到模型，可手动输入模型名称";
        $("llm-models-error").hidden = false;
      }
    }
  } catch (err) {
    if (seq !== llmUi.fetchSeq) return;
    resetLlmModelSelect();
    if (!opts.silent) {
      $("llm-models-error").textContent = err.message;
      $("llm-models-error").hidden = false;
    }
  } finally {
    if (seq === llmUi.fetchSeq) {
      btn.disabled = false;
      btn.textContent = "刷新列表";
    }
  }
}

async function runLlmTest(payload) {
  showLlmTestResult({ ok: true, message: "正在测试连接..." });
  try {
    const res = await api("/api/studio/llm/test", payload);
    showLlmTestResult(res);
  } catch (err) {
    showLlmTestResult({ ok: false, error: err.message });
  }
}

if ($("btn-llm-add")) $("btn-llm-add").onclick = () => openLlmForm(null);
if ($("btn-llm-cancel")) $("btn-llm-cancel").onclick = closeLlmForm;
if ($("llm-audio-profile-select")) {
  $("llm-audio-profile-select").onchange = async () => {
    try {
      state.llmConfig = await api("/api/studio/llm/config/audio-profile", { id: $("llm-audio-profile-select").value });
      syncLlmSummaryUI();
      renderLlmProfiles();
    } catch (err) {
      showLlmTestResult({ ok: false, error: err.message });
    }
  };
}
if ($("llm-model-select")) {
  $("llm-model-select").onchange = () => {
    const val = $("llm-model-select").value;
    if (val === "__custom__") {
      $("llm-model-select").hidden = true;
      $("llm-model").hidden = false;
      $("llm-model").focus();
    } else {
      $("llm-model").value = val;
    }
  };
}
if ($("llm-provider")) {
  $("llm-provider").onchange = () => {
    const p = $("llm-provider").value;
    const def = LLM_DEFAULTS[p] || LLM_DEFAULTS.openai;
    resetLlmModelSelect();
    if (!llmUi.editingId) {
      $("llm-base-url").value = def.baseUrl;
      $("llm-model").value = def.model;
      $("llm-api-key-label").textContent = def.keyLabel;
    }
    scheduleAutoFetchModels(120);
  };
}
if ($("llm-base-url")) {
  $("llm-base-url").addEventListener("input", () => scheduleAutoFetchModels(500));
  $("llm-base-url").addEventListener("change", () => scheduleAutoFetchModels(50));
}
if ($("llm-api-key")) {
  $("llm-api-key").addEventListener("input", () => {
    if (llmUi.editingMaskedKey && $("llm-api-key").value !== llmUi.editingMaskedKey) {
      $("llm-api-key").type = "password";
    }
    scheduleAutoFetchModels(500);
  });
  $("llm-api-key").addEventListener("change", () => scheduleAutoFetchModels(50));
}
if ($("btn-llm-fetch-models")) $("btn-llm-fetch-models").onclick = () => fetchLlmModels({ silent: false });
if ($("btn-llm-test")) {
  $("btn-llm-test").onclick = () => runLlmTest({
    ...(llmUi.editingId ? { id: llmUi.editingId } : {}),
    provider: $("llm-provider").value,
    baseUrl: $("llm-base-url").value.trim(),
    apiKey: resolveLlmSubmitKey($("llm-api-key").value),
    model: $("llm-model").value.trim(),
  });
}
if ($("btn-llm-save")) {
  $("btn-llm-save").onclick = async () => {
    const btn = $("btn-llm-save");
    btn.disabled = true;
    try {
      state.llmConfig = await api("/api/studio/llm/config/save", {
        ...(llmUi.editingId ? { id: llmUi.editingId } : {}),
        name: $("llm-name").value.trim(),
        provider: $("llm-provider").value,
        baseUrl: $("llm-base-url").value.trim(),
        apiKey: resolveLlmSubmitKey($("llm-api-key").value),
        model: $("llm-model").value.trim(),
        activate: true,
      });
      closeLlmForm();
      syncLlmSummaryUI();
      renderLlmProfiles();
      showLlmTestResult({ ok: true, message: "模型配置已保存并设为当前" });
    } catch (err) {
      showLlmTestResult({ ok: false, error: err.message });
    } finally {
      btn.disabled = false;
    }
  };
}

// Inline AI lyrics writer (Custom / Cover lyrics editor)
const lyricsAi = { undo: [], redo: [], abort: null };

function syncLyricsHistoryBtns() {
  if ($("btn-lyrics-undo")) $("btn-lyrics-undo").hidden = lyricsAi.undo.length === 0;
  if ($("btn-lyrics-redo")) $("btn-lyrics-redo").hidden = lyricsAi.redo.length === 0;
}

export function pushLyricsUndo(prevText) {
  lyricsAi.undo.push(prevText);
  if (lyricsAi.undo.length > 20) lyricsAi.undo.shift();
  lyricsAi.redo = [];
  syncLyricsHistoryBtns();
}

function setLyricsAiLoading(loading) {
  if ($("lyrics-ai-skeleton")) $("lyrics-ai-skeleton").hidden = !loading;
  if ($("btn-lyrics-ai-send")) $("btn-lyrics-ai-send").classList.toggle("loading", loading);
}

function toggleLyricsAiBar(forceOpen) {
  const bar = $("lyrics-ai-bar");
  const fab = $("btn-lyrics-ai");
  if (!bar || !fab) return;
  const open = typeof forceOpen === "boolean" ? forceOpen : bar.hidden;
  if (open && !state.llmConfig?.activeProfileId) {
    openModal("modal-settings");
    if (!state.llmConfig?.profiles?.length) openLlmForm(null);
    showLlmTestResult({ ok: false, error: "请先配置并启用一个 AI 写词模型" });
    return;
  }
  bar.hidden = !open;
  fab.classList.toggle("active", open);
  if (open) $("lyrics-ai-prompt")?.focus();
}

export function buildInspireContext() {
  const durInput = Number($("duration")?.value);
  const refSec = state.mode !== "inspire" && state.reference?.seconds ? Number(state.reference.seconds) : NaN;
  const durationSec = Number.isFinite(durInput) && durInput > 0 ? durInput : (Number.isFinite(refSec) && refSec > 0 ? refSec : null);
  const bpmInput = Number($("bpm")?.value);
  const bpmHint = Number.isFinite(bpmInput) && bpmInput > 0 ? bpmInput : null;
  return {
    language: (state.mode === "inspire" && state.inspireInst) ? "" : ($("language")?.value || ""),
    durationSec,
    bpmHint,
    targetModel: activeModel(),
  };
}

export function applyLlmExpansion(res, { overwriteCaption = false, overwriteLanguage = false, fallbackCaption = "" } = {}) {
  const prevLyrics = $("lyrics")?.value ?? "";
  if ($("lyrics") && res.lyrics) {
    if (prevLyrics !== res.lyrics) {
      lyricsAi.undo.push(prevLyrics);
      if (lyricsAi.undo.length > 20) lyricsAi.undo.shift();
      lyricsAi.redo = [];
      syncLyricsHistoryBtns();
    }
    $("lyrics").value = res.lyrics;
  }
  const nextCaption = res.caption || fallbackCaption;
  if ($("caption") && nextCaption && (overwriteCaption || !$("caption").value.trim())) {
    $("caption").value = nextCaption;
    syncStyleChips();
  }
  if ($("bpm") && !$("bpm").value && res.bpm) $("bpm").value = String(res.bpm);
  if ($("keyscale") && !$("keyscale").value && res.keyscale) $("keyscale").value = res.keyscale;
  if (overwriteLanguage && res.language && $("language")) {
    const hasOpt = Array.from($("language").options || []).some((opt) => opt.value === res.language);
    if (hasOpt) $("language").value = res.language;
  }
}

export async function runInspireLlmWrite() {
  if (!state.llmConfig?.activeProfileId) {
    openSettingsModal(true);
    return;
  }
  const promptEl = $("inspire-prompt");
  const idea = (promptEl?.value || "").trim();
  if (!idea) {
    showError("请先描述你想创作的音乐灵感（或按 Tab 采纳示例），再点击 AI 写词");
    promptEl?.focus();
    return;
  }
  const pill = $("inspire-llm-pill");
  const skel = $("inspire-ai-skeleton");
  if (pill?.classList.contains("loading")) return;
  showError("");
  if (pill) {
    pill.disabled = true;
    pill.classList.add("loading");
  }
  if (skel) skel.hidden = false;
  try {
    const res = await api("/api/studio/llm/inspire", {
      prompt: idea,
      instrumental: state.inspireInst,
      ...buildInspireContext(),
    });
    const nextText = [res.caption, res.lyrics].filter(Boolean).join("\n\n") || idea;
    if (promptEl) {
      promptEl.value = nextText;
      syncInspireHint();
      promptEl.focus();
    }
    state.inspireExpanded = { text: nextText, data: res };
    applyLlmExpansion(res, { overwriteCaption: true, fallbackCaption: idea });
  } catch (err) {
    showError(err.message);
  } finally {
    if (skel) skel.hidden = true;
    if (pill) {
      pill.disabled = false;
      pill.classList.remove("loading");
    }
    syncLlmSummaryUI();
  }
}

export async function expandStylePrompt({ caption = "", lyrics = "", targetModel = activeModel() } = {}) {
  if (!state.llmConfig?.activeProfileId) {
    openSettingsModal(true);
    return null;
  }
  const cap = String(caption || "").trim();
  const lyr = String(lyrics || "").trim();
  // Reuse /api/studio/llm/rewrite-style so LoRA triggers, English style rules, and Stage 3B Ollama unload all apply.
  const customNote = cap
    ? "Expand this brief style description into a rich, cohesive English ACE Music style caption (genre, mood, vocal style if implied, key instruments, groove/tempo feel, clean close-mic mix). Keep original intent and any LoRA trigger words. Do not add choir unless requested."
    : `Create a rich, cohesive English ACE Music style caption matching these lyrics: ${lyr.replace(/\s+/g, " ").slice(0, 220)}`;
  return api("/api/studio/llm/rewrite-style", {
    caption: cap,
    lyrics: "",
    options: { custom_note: customNote },
    syncLyrics: false,
    targetModel,
  });
}

async function runInlineLyricsAi(customPrompt) {
  if (lyricsAi.abort) {
    lyricsAi.abort.abort();
    return;
  }
  const promptEl = $("lyrics-ai-prompt");
  const idea = (customPrompt ?? promptEl?.value ?? "").trim();
  if (!idea) {
    promptEl?.focus();
    return;
  }
  if (promptEl && customPrompt !== undefined) promptEl.value = customPrompt;
  if (!state.llmConfig?.activeProfileId) {
    toggleLyricsAiBar(true);
    return;
  }
  const ac = new AbortController();
  lyricsAi.abort = ac;
  setLyricsAiLoading(true);
  showError("");
  try {
    const res = await api(
      "/api/studio/llm/inspire",
      {
        prompt: idea,
        instrumental: false,
        styleHint: $("caption")?.value.trim() || "",
        existingLyrics: $("lyrics")?.value.trim() || "",
        ...buildInspireContext(),
      },
      "POST",
      ac.signal,
    );
    applyLlmExpansion(res);
    toggleLyricsAiBar(false);
  } catch (err) {
    if (err?.name !== "AbortError") showError(err.message);
  } finally {
    if (lyricsAi.abort === ac) lyricsAi.abort = null;
    setLyricsAiLoading(false);
  }
}

if ($("btn-lyrics-ai")) $("btn-lyrics-ai").onclick = () => toggleLyricsAiBar();
if ($("btn-lyrics-ai-send")) $("btn-lyrics-ai-send").onclick = () => runInlineLyricsAi();
if ($("lyrics-ai-prompt")) {
  $("lyrics-ai-prompt").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      runInlineLyricsAi();
    }
  });
}
document.querySelectorAll(".lyrics-ai-chip").forEach((btn) => {
  btn.onclick = () => runInlineLyricsAi(btn.dataset.prompt || btn.textContent.trim());
});
if ($("btn-lyrics-undo")) {
  $("btn-lyrics-undo").onclick = () => {
    if (!lyricsAi.undo.length || !$("lyrics")) return;
    lyricsAi.redo.push($("lyrics").value);
    $("lyrics").value = lyricsAi.undo.pop();
    syncLyricsHistoryBtns();
  };
}
if ($("btn-lyrics-redo")) {
  $("btn-lyrics-redo").onclick = () => {
    if (!lyricsAi.redo.length || !$("lyrics")) return;
    lyricsAi.undo.push($("lyrics").value);
    $("lyrics").value = lyricsAi.redo.pop();
    syncLyricsHistoryBtns();
  };
}

