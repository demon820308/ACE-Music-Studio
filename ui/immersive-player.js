// Same-origin bridge connecting ACE Music Studio's shared #audio, library, and lyrics
// to YoYo-RVC-Cover's pre-built Folia immersive renderer iframe (/immersive/index.html).
// Entering immersive mode auto-sleeps the inference engine (deferred while generating);
// exiting NEVER wakes the engine.
import { $, state, api, audio, toast, isEngineSleeping, SVG_VOL, SVG_MUTE } from "/core.js";
import { t, getLocale } from "/i18n.js";
import { refreshStatus } from "/settings.js";
import { filteredSessions, loadLibrary } from "/library.js";
import { loadLlmConfig } from "/llm.js";
import { playSession, playAudioSafe, parseLyricsTimeline, loadLyricCal, saveLyricCal } from "/player-detail.js";

const LOOP_KEY = "acemusic_imm_loop";
const FIA_KEY = "acemusic_imm_fia_v1";
const AI_CONFIG_KEY = "yoyo_folia_ai_config_v1";
const STUDIO_LLM_KEY_SENTINEL = "__STUDIO_LLM_KEY__";
const LOOP_MODES = ["all", "one", "shuffle"];
const MAX_FIA_ENTRIES = 64;
const EQ_FREQS = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];

const subscribers = new Set();
const lyricsCache = new Map();
const fiaCache = new Map();
const lyricsFetching = new Set();

let hideTimer = 0;
let frameLoaded = false;
let lastMediaMetaKey = "";
let loopMode = "all";
let pendingAutoSleep = false;
let sleepInFlight = false;
let alignActiveId = "";

let studioLlmSig = "";
let frameLlmSig = "";
let frameNeedsLlmReload = false;
let syncingLlmFromStudio = false;
let syncingLlmFromImmersive = false;

let waveAudioCtx = null;
let waveAnalyser = null;
let waveFreqData = null;
let eqFilters = [];
let eqEnabled = false;
let eqGains = new Array(10).fill(0);

function loadFiaCache() {
  try {
    const raw = localStorage.getItem(FIA_KEY);
    if (!raw) return;
    const obj = JSON.parse(raw);
    if (!obj || typeof obj !== "object") return;
    Object.entries(obj).forEach(([k, v]) => {
      if (typeof v === "string" && v) fiaCache.set(k, v);
    });
  } catch {}
}

function persistFiaCache() {
  try {
    while (fiaCache.size > MAX_FIA_ENTRIES) {
      const oldest = fiaCache.keys().next().value;
      fiaCache.delete(oldest);
    }
    localStorage.setItem(FIA_KEY, JSON.stringify(Object.fromEntries(fiaCache)));
  } catch {}
}

function inferFoliaPreset(protocol, apiUrl) {
  const url = String(apiUrl || "").toLowerCase();
  if (protocol === "gemini" || url.includes("generativelanguage")) return "gemini";
  if (protocol === "anthropic" || url.includes("anthropic")) return "anthropic";
  if (url.includes("deepseek")) return "deepseek";
  if (url.includes("dashscope")) return "qwen";
  if (url.includes("bigmodel")) return "glm";
  if (url.includes("moonshot")) return "kimi";
  if (url.includes("api.openai.com")) return "openai";
  return "custom";
}

function normalizeUrlForFolia(provider, baseUrl) {
  const u = String(baseUrl || "").trim().replace(/\/+$/, "");
  if (provider === "anthropic" && u && !/\/(v1|messages)$/i.test(u)) return `${u}/v1`;
  return u;
}

function computeLlmSig(cfg) {
  if (!cfg) return "";
  return `${cfg.protocol || "openai"}|${String(cfg.apiUrl || "").trim().replace(/\/+$/, "")}|${String(cfg.model || "").trim()}|${cfg.apiKey ? "1" : "0"}`;
}

function syncStudioLlmToImmersive(llmCfg = state.llmConfig) {
  const profiles = llmCfg?.profiles || [];
  const active = profiles.find((p) => p.id === llmCfg?.activeProfileId);
  if (!active) return;

  let autoApplyCached = true;
  try {
    const prev = JSON.parse(localStorage.getItem(AI_CONFIG_KEY) || "null");
    if (prev && typeof prev.autoApplyCached === "boolean") autoApplyCached = prev.autoApplyCached;
  } catch {}

  const protocol = active.provider === "anthropic" ? "anthropic" : active.provider === "gemini" ? "gemini" : "openai";
  const apiUrl = normalizeUrlForFolia(active.provider, active.baseUrl);
  const next = {
    preset: inferFoliaPreset(protocol, apiUrl),
    protocol,
    apiUrl,
    apiKey: active.hasApiKey ? STUDIO_LLM_KEY_SENTINEL : "",
    model: active.model || "",
    autoApplyCached,
  };
  const nextSig = computeLlmSig(next);
  syncingLlmFromStudio = true;
  try {
    localStorage.setItem(AI_CONFIG_KEY, JSON.stringify(next));
  } catch {} finally {
    syncingLlmFromStudio = false;
  }
  if (frameLoaded && frameLlmSig && nextSig !== frameLlmSig) {
    frameNeedsLlmReload = true;
  }
  studioLlmSig = nextSig;
}

function inferConsoleProvider(protocol, apiUrl) {
  if (protocol === "anthropic") return "anthropic";
  if (protocol === "gemini") return "gemini";
  try {
    const u = new URL(apiUrl);
    const h = u.hostname.toLowerCase();
    if ((h === "localhost" || h === "127.0.0.1" || h === "::1") && (u.port === "11434" || !u.port)) {
      return "ollama";
    }
  } catch {}
  return "openai";
}

async function syncImmersiveLlmToStudio() {
  if (syncingLlmFromStudio || syncingLlmFromImmersive) return;
  let cfg = null;
  try {
    cfg = JSON.parse(localStorage.getItem(AI_CONFIG_KEY) || "null");
  } catch {
    return;
  }
  if (!cfg || typeof cfg !== "object") return;
  const apiUrl = String(cfg.apiUrl || "").trim().replace(/\/+$/, "");
  const model = String(cfg.model || "").trim();
  if (!/^https?:\/\/.+/i.test(apiUrl) || !model) return;

  const curSig = computeLlmSig(cfg);
  if (curSig === studioLlmSig && (!cfg.apiKey || cfg.apiKey === STUDIO_LLM_KEY_SENTINEL)) return;

  const protocol = cfg.protocol === "anthropic" ? "anthropic" : cfg.protocol === "gemini" ? "gemini" : "openai";
  const provider = inferConsoleProvider(protocol, apiUrl);
  const profiles = state.llmConfig?.profiles || [];
  const norm = (p, u) => normalizeUrlForFolia(p, u).toLowerCase();
  const matched = profiles.find((p) => p.provider === provider && norm(p.provider, p.baseUrl) === norm(provider, apiUrl) && p.model === model)
    || (cfg.apiKey === STUDIO_LLM_KEY_SENTINEL ? profiles.find((p) => p.id === state.llmConfig?.activeProfileId) : null);
  const submitKey = cfg.apiKey === STUDIO_LLM_KEY_SENTINEL ? "" : String(cfg.apiKey || "").trim();
  const name = matched?.name || (cfg.preset && cfg.preset !== "custom" ? `${cfg.preset} / ${model}` : model);

  syncingLlmFromImmersive = true;
  try {
    await api("/api/studio/llm/config/save", {
      ...(matched?.id ? { id: matched.id } : {}),
      name,
      provider,
      baseUrl: apiUrl,
      apiKey: submitKey,
      model,
      activate: true,
    });
    // Update frameLlmSig before loadLlmConfig dispatches studio-llm-changed so this iframe won't self-reload.
    frameLlmSig = curSig;
    await loadLlmConfig();
  } catch {
    // Keep immersive UI usable if studio config save fails.
  } finally {
    syncingLlmFromImmersive = false;
  }
}

function setAudioEqualizer(enabled, gains) {
  eqEnabled = Boolean(enabled);
  if (Array.isArray(gains) && gains.length === 10) {
    eqGains = gains.map((g) => Math.max(-12, Math.min(12, Number(g) || 0)));
  }
  if (eqFilters.length === 10 && waveAudioCtx) {
    const now = waveAudioCtx.currentTime;
    eqFilters.forEach((f, i) => {
      f.gain.setTargetAtTime(eqEnabled ? eqGains[i] : 0, now, 0.015);
    });
  }
}

function ensureWaveAnalyser() {
  if (waveAnalyser) {
    if (waveAudioCtx?.state === "suspended") waveAudioCtx.resume().catch(() => {});
    return waveAnalyser;
  }
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx || !audio) return null;
    waveAudioCtx = new AudioCtx();
    waveAnalyser = waveAudioCtx.createAnalyser();
    waveAnalyser.fftSize = 256;
    waveAnalyser.minDecibels = -75;
    waveAnalyser.maxDecibels = -12;
    waveAnalyser.smoothingTimeConstant = 0.52;
    const src = waveAudioCtx.createMediaElementSource(audio);
    eqFilters = EQ_FREQS.map((freq, idx) => {
      const f = waveAudioCtx.createBiquadFilter();
      f.type = idx === 0 ? "lowshelf" : idx === 9 ? "highshelf" : "peaking";
      f.frequency.value = freq;
      if (idx > 0 && idx < 9) f.Q.value = 1.4;
      f.gain.value = eqEnabled ? eqGains[idx] : 0;
      return f;
    });
    let node = src;
    eqFilters.forEach((f) => { node.connect(f); node = f; });
    node.connect(waveAnalyser);
    waveAnalyser.connect(waveAudioCtx.destination);
    waveFreqData = new Uint8Array(waveAnalyser.frequencyBinCount);
    if (waveAudioCtx.state === "suspended") waveAudioCtx.resume().catch(() => {});
  } catch {
    waveAudioCtx = null;
    waveAnalyser = null;
    waveFreqData = null;
  }
  return waveAnalyser;
}

function getAudioEnergy() {
  if (!audio || audio.paused || audio.ended || !waveAnalyser || !waveFreqData) {
    return { power: 0, bass: 0, lowMid: 0, mid: 0, vocal: 0, treble: 0, active: false, spectrum: null };
  }
  waveAnalyser.getByteFrequencyData(waveFreqData);
  const avg = (start, end) => {
    let sum = 0;
    const hi = Math.min(end, waveFreqData.length);
    for (let k = start; k < hi; k++) sum += waveFreqData[k];
    return sum / (Math.max(1, hi - start) * 255);
  };
  const bass = avg(0, 4);
  const lowMid = avg(4, 11);
  const mid = avg(11, 29);
  const vocal = avg(29, 65);
  const treble = avg(65, 128);
  const power = Math.min(1, bass * 0.4 + lowMid * 0.25 + mid * 0.2 + vocal * 0.1 + treble * 0.05);
  return {
    power,
    bass,
    lowMid,
    mid,
    vocal,
    treble,
    active: (bass + mid + vocal) > 0.008,
    spectrum: waveFreqData,
  };
}

function getCurrentTrackId() {
  return state.playingId || state.activeId || "";
}

function getTrackSession(id) {
  if (!id) return null;
  return state.sessions.find((s) => s.id === id) || null;
}

function getCoverUrl(id) {
  return id ? `/api/sessions/${encodeURIComponent(id)}/cover?v=final` : "";
}

const LRC_TS_PREFIX_RE = /^(?:\s*\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\])+/;
const LRC_META_LINE_RE = /^\s*\[(?:ti|ar|al|au|by|re|ve|length|offset):[^\]]*\]\s*$/i;
// Match bracketed structure/arrangement tags like [Intro - ...] without stripping inline LRC/YRC timestamps.
const SECTION_TAG_RE = /\[(?!\d{1,3}:\d{2}(?:[.:]\d{1,3})?\]|\d+,\d+\])[^\]]+\]/g;

function sanitizeLyricsForImmersive(raw) {
  const text = String(raw || "").trim();
  if (!text) return "";
  if ((text.startsWith("{") && text.includes('"lines"')) || /<tt(?:\s|>)/i.test(text)) {
    return text;
  }
  const out = [];
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (LRC_META_LINE_RE.test(trimmed)) {
      out.push(trimmed);
      continue;
    }
    const tsMatch = trimmed.match(LRC_TS_PREFIX_RE);
    const tsPrefix = tsMatch ? tsMatch[0] : "";
    const rest = tsPrefix ? trimmed.slice(tsPrefix.length) : trimmed;
    if (!rest.trim()) {
      if (tsPrefix) out.push(tsPrefix);
      continue;
    }
    const cleanedRest = rest.replace(SECTION_TAG_RE, "").trim();
    if (!cleanedRest) continue;
    out.push(tsPrefix ? `${tsPrefix}${cleanedRest}` : cleanedRest);
  }
  return out.join("\n");
}

// Folia's LRC worker returns a truthy { lines: [] } for untimed text, shadowing snap.lyrics.
function isFoliaTimedLyrics(text) {
  const s = String(text || "").trim();
  if (!s) return false;
  return (
    /\[\d{2,3}:\d{2}[.:]\d{2,3}\]/.test(s)
    || /<\d{2,3}:\d{2}[.:]\d{2,3}>/.test(s)
    || /<tt(?:\s|>)/i.test(s)
    || (s.startsWith("{") && s.includes('"lines"'))
  );
}

async function ensureTrackLyrics(id, { force = false } = {}) {
  if (!id) return;
  if (!force && state.detailLyrics?.sessionId === id) {
    lyricsCache.set(id, (state.detailLyrics.raw || "").trim());
    return;
  }
  if (!force && (lyricsCache.has(id) || lyricsFetching.has(id))) return;
  if (lyricsFetching.has(id)) return;
  if (state.detailLyrics?.sessionId === id && !lyricsCache.has(id)) {
    lyricsCache.set(id, (state.detailLyrics.raw || "").trim());
  }
  lyricsFetching.add(id);
  try {
    const data = await api(`/api/sessions/${encodeURIComponent(id)}`);
    const raw = (data?.studio_lrc || data?.options?.lyrics || data?.lyrics || "").trim();
    lyricsCache.set(id, raw);
    if (getCurrentTrackId() === id) notifySubscribers();
  } catch {
    // Keep cache empty so a later retry can succeed.
  } finally {
    lyricsFetching.delete(id);
  }
}

function getTrackDuration(s) {
  if (audio && Number.isFinite(audio.duration) && audio.duration > 0) return audio.duration;
  return Number(s?.seconds || s?.duration || 0);
}

function hasBusyGeneration() {
  return Boolean(state.isRunning) || state.sessions.some((s) => s.status === "running" || s.status === "queued");
}

async function requestAutoSleep() {
  if (hasBusyGeneration()) {
    if (!pendingAutoSleep) {
      pendingAutoSleep = true;
      toast(t("immersive.sleepPendingToast"), "info");
    }
    return;
  }
  pendingAutoSleep = false;
  if (isEngineSleeping() || sleepInFlight) return;
  sleepInFlight = true;
  try {
    await api("/api/studio/engine/sleep", {});
    await refreshStatus();
    toast(t("immersive.sleepDoneToast"), "ok");
  } catch {
    // Pure local mode or sleep bridge unavailable; stay silently usable.
  } finally {
    sleepInFlight = false;
  }
}

function syncMediaSession() {
  if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
  const ms = navigator.mediaSession;
  const id = getCurrentTrackId();
  const s = getTrackSession(id);
  if (id) {
    const title = s?.title || state.playingTitle || "";
    const artist = s?.caption || state.playingSub || "";
    const rawCover = getCoverUrl(id);
    let coverUrl = "";
    try { coverUrl = new URL(rawCover, window.location.origin).href; } catch { coverUrl = rawCover; }
    const metaKey = `${id}|${title}|${artist}|${coverUrl}`;
    if (metaKey !== lastMediaMetaKey && typeof MediaMetadata !== "undefined") {
      lastMediaMetaKey = metaKey;
      try {
        ms.metadata = new MediaMetadata({
          title,
          artist,
          album: "ACE Music Studio",
          artwork: coverUrl ? [{ src: coverUrl, sizes: "512x512" }] : [],
        });
      } catch {}
    }
  } else if (lastMediaMetaKey !== "") {
    lastMediaMetaKey = "";
    try { ms.metadata = null; } catch {}
  }
  try {
    ms.playbackState = !audio || audio.paused || audio.ended ? "paused" : "playing";
  } catch {}
  if (typeof ms.setPositionState === "function" && audio && Number.isFinite(audio.duration) && audio.duration > 0) {
    try {
      ms.setPositionState({
        duration: audio.duration,
        playbackRate: audio.playbackRate || 1,
        position: Math.min(Math.max(0, audio.currentTime || 0), audio.duration),
      });
    } catch {}
  }
}

function buildSnapshot() {
  const id = getCurrentTrackId();
  const s = getTrackSession(id);
  const items = filteredSessions();
  const dur = getTrackDuration(s);
  const raw = id
    ? ((lyricsCache.has(id) ? lyricsCache.get(id) : (state.detailLyrics?.sessionId === id ? state.detailLyrics.raw : "")) || "")
    : "";
  const cleanRaw = sanitizeLyricsForImmersive(raw);
  const cal = id ? loadLyricCal(id) : { offset: 0, anchors: [] };
  const hasAnchors = Boolean(cal.anchors?.length);
  const hasCal = Boolean(cal.offset) || hasAnchors;
  const parsed = hasAnchors
    ? parseLyricsTimeline(raw, dur, cal).filter((item) => !item.isTag)
    : (cleanRaw ? parseLyricsTimeline(cleanRaw, dur, cal) : []);
  const lyrics = parsed.map((item) => ({ t: Number(item.time) || 0, text: item.text || "" }));

  return {
    open: Boolean(state.immersiveOpen),
    lang: getLocale() || "zh-CN",
    trackId: id,
    title: id ? (s?.title || state.playingTitle || "未命名作品") : t("immersive.noTrack"),
    artist: id ? (s?.caption || state.playingSub || "") : t("immersive.noTrackHint"),
    coverUrl: getCoverUrl(id),
    liked: Boolean((s?.rating || 0) > 0),
    paused: !audio || audio.paused || audio.ended,
    duration: dur,
    currentTime: Number(audio?.currentTime || 0),
    volume: Number(audio?.volume ?? 1),
    muted: !audio || audio.volume <= 0 || audio.muted,
    loopMode: LOOP_MODES.includes(loopMode) ? loopMode : "all",
    stemMode: "mix",
    stems: [],
    lyrics,
    rawLyrics: !hasCal && isFoliaTimedLyrics(cleanRaw) ? cleanRaw : "",
    fiaLyrics: id ? (fiaCache.get(id) || "") : "",
    aligning: Boolean(alignActiveId && id && alignActiveId === id),
    alignBusyOther: Boolean(alignActiveId && (!id || alignActiveId !== id)),
    playlist: items.map((item) => ({
      id: item.id,
      title: item.title || "未命名作品",
      artist: item.caption || "",
      coverUrl: getCoverUrl(item.id),
      liked: Boolean((item.rating || 0) > 0),
    })),
  };
}

function notifySubscribers() {
  syncMediaSession();
  if (!subscribers.size) return;
  const snap = buildSnapshot();
  subscribers.forEach((cb) => {
    try { cb(snap); } catch {}
  });
}

function stepTrack(delta) {
  const items = filteredSessions();
  if (!items.length) return;
  const curId = getCurrentTrackId();
  const idx = items.findIndex((s) => s.id === curId);
  const next = items[(idx + delta + items.length) % items.length];
  if (next) {
    playSession(next.id, next.title, next.caption);
    void ensureTrackLyrics(next.id);
  }
}

function pickRandomTrack() {
  const items = filteredSessions();
  if (!items.length) return;
  const curId = getCurrentTrackId();
  const others = items.length > 1 ? items.filter((s) => s.id !== curId) : items;
  const pick = others[Math.floor(Math.random() * others.length)];
  if (pick) {
    playSession(pick.id, pick.title, pick.caption);
    void ensureTrackLyrics(pick.id);
  }
}

function installBridge() {
  window.__YOYO_IMMERSIVE_BRIDGE__ = {
    getSnapshot: buildSnapshot,
    getFrame() {
      const energy = getAudioEnergy();
      return {
        currentTime: Number(audio?.currentTime || 0),
        paused: !audio || audio.paused || audio.ended,
        power: energy.power,
        bass: energy.bass,
        lowMid: energy.lowMid,
        mid: energy.mid,
        vocal: energy.vocal,
        treble: energy.treble,
        spectrum: energy.spectrum,
      };
    },
    subscribe(cb) {
      if (typeof cb !== "function") return () => {};
      subscribers.add(cb);
      return () => subscribers.delete(cb);
    },
    close: closeImmersive,
    togglePlay() {
      if (!audio) return;
      if (!audio.src) {
        const target = getTrackSession(getCurrentTrackId()) || filteredSessions()[0] || state.sessions[0];
        if (!target) return;
        playSession(target.id, target.title, target.caption);
        void ensureTrackLyrics(target.id);
      } else if (audio.paused) {
        playAudioSafe();
      } else {
        audio.pause();
      }
      notifySubscribers();
    },
    prev: () => stepTrack(-1),
    next: () => stepTrack(1),
    seek(sec) {
      if (!audio) return;
      const d = Number.isFinite(audio.duration) ? audio.duration : 0;
      const target = Math.max(0, Number(sec) || 0);
      audio.currentTime = d > 0 ? Math.min(d, target) : target;
      notifySubscribers();
    },
    setVolume(v) {
      if (!audio) return;
      const vol = Math.max(0, Math.min(1, Number(v) || 0));
      audio.muted = false;
      audio.volume = vol;
      const bar = $("vol-bar");
      if (bar) bar.value = String(vol);
      const muteBtn = $("btn-mute");
      if (muteBtn) muteBtn.innerHTML = vol === 0 ? SVG_MUTE : SVG_VOL;
      notifySubscribers();
    },
    toggleMute() {
      if (!audio) return;
      audio.muted = !audio.muted;
      const muteBtn = $("btn-mute");
      if (muteBtn) muteBtn.innerHTML = audio.muted ? SVG_MUTE : SVG_VOL;
      notifySubscribers();
    },
    cycleLoop() {
      const idx = LOOP_MODES.indexOf(loopMode);
      loopMode = LOOP_MODES[(idx + 1) % LOOP_MODES.length];
      try { localStorage.setItem(LOOP_KEY, loopMode); } catch {}
      notifySubscribers();
    },
    setStem() {
      // Stems switch is not exposed in immersive mode for ACE Music.
    },
    async toggleLike() {
      const id = getCurrentTrackId();
      if (!id) return;
      const s = getTrackSession(id);
      const nextRating = (s?.rating || 0) > 0 ? 0 : 1;
      if (s) s.rating = nextRating;
      notifySubscribers();
      try {
        await api(`/api/sessions/${encodeURIComponent(id)}/song`, { rating: nextRating });
        await loadLibrary();
        notifySubscribers();
      } catch (err) {
        if (s) s.rating = nextRating === 1 ? 0 : 1;
        notifySubscribers();
        toast(err?.message || "操作失败", "err");
      }
    },
    selectTrack(id) {
      if (!id) return;
      const s = getTrackSession(id);
      playSession(id, s?.title, s?.caption);
      void ensureTrackLyrics(id);
      notifySubscribers();
    },
    setEqualizer(enabled, gains) {
      setAudioEqualizer(enabled, gains);
    },
    shuffle: pickRandomTrack,
    async saveLyrics(lrcText, fiaText) {
      const id = getCurrentTrackId();
      if (!id) return false;
      const lrc = String(lrcText || "").trim();
      const fia = String(fiaText || "");
      await api("/api/studio/save-lyrics", { id, lyrics: lrc });
      lyricsCache.set(id, lrc);
      if (fia) {
        fiaCache.delete(id);
        fiaCache.set(id, fia);
        persistFiaCache();
      }
      saveLyricCal(id, { offset: 0, anchors: [] });
      if (state.detailLyrics?.sessionId === id) {
        state.detailLyrics.raw = lrc;
        state.detailLyrics.cal = { offset: 0, anchors: [] };
      }
      notifySubscribers();
      return true;
    },
    async alignLyrics() {
      const id = getCurrentTrackId();
      if (!id) return { ok: false, error: "no_track" };
      if (alignActiveId) return { ok: false, error: "busy" };
      const raw = (lyricsCache.get(id) ?? (state.detailLyrics?.sessionId === id ? state.detailLyrics.raw : "") ?? "").trim();
      if (!raw) return { ok: false, error: "empty" };
      alignActiveId = id;
      notifySubscribers();
      try {
        const res = await api("/api/studio/align-lyrics", { id, lyrics: raw });
        if (res?.lrc) {
          lyricsCache.set(id, res.lrc);
          if (fiaCache.delete(id)) persistFiaCache();
          saveLyricCal(id, { offset: 0, anchors: [] });
          if (state.detailLyrics?.sessionId === id) {
            state.detailLyrics.raw = res.lrc;
            state.detailLyrics.cal = { offset: 0, anchors: [] };
          }
          toast(t("immersive.alignDone"), "ok");
          return { ok: true, status: "done" };
        }
        return { ok: false, error: "empty_result" };
      } catch (err) {
        return { ok: false, error: err?.message || "failed" };
      } finally {
        alignActiveId = "";
        notifySubscribers();
      }
    },
  };
}

export function openImmersive() {
  const view = $("immersive-view");
  if (!view) return;
  clearTimeout(hideTimer);
  syncStudioLlmToImmersive();
  ensureWaveAnalyser();
  installBridge();

  const frame = $("imm-frame");
  if (frame && !frameLoaded) {
    frameLoaded = true;
    frameLlmSig = studioLlmSig;
    frameNeedsLlmReload = false;
    frame.addEventListener("load", () => {
      if (state.immersiveOpen) frame.contentWindow?.focus();
    }, { once: true });
    frame.src = "/immersive/index.html";
  } else if (frame && frameNeedsLlmReload) {
    frameNeedsLlmReload = false;
    frameLlmSig = studioLlmSig;
    try {
      frame.contentWindow?.location.reload();
    } catch {
      frame.src = "/immersive/index.html";
    }
  }

  state.immersiveOpen = true;
  view.hidden = false;
  view.setAttribute("aria-hidden", "false");
  document.body.classList.add("immersive-open");
  $("nav-immersive")?.classList.add("active");
  $("bar-immersive")?.classList.add("active");

  requestAnimationFrame(() => {
    view.classList.add("open");
    frame?.contentWindow?.focus();
  });

  if (!getCurrentTrackId()) {
    const first = filteredSessions()[0] || state.sessions[0];
    if (first) {
      state.activeId = first.id;
      void ensureTrackLyrics(first.id, { force: true });
    }
  } else {
    void ensureTrackLyrics(getCurrentTrackId(), { force: true });
  }

  void requestAutoSleep();
  notifySubscribers();
}

export function closeImmersive() {
  const view = $("immersive-view");
  if (!view || !state.immersiveOpen) return;
  void syncImmersiveLlmToStudio();
  pendingAutoSleep = false;
  state.immersiveOpen = false;
  view.classList.remove("open");
  view.setAttribute("aria-hidden", "true");
  document.body.classList.remove("immersive-open");
  $("nav-immersive")?.classList.remove("active");
  $("bar-immersive")?.classList.remove("active");
  notifySubscribers();
  clearTimeout(hideTimer);
  hideTimer = setTimeout(() => {
    if (!state.immersiveOpen) view.hidden = true;
  }, 320);
  // Intentionally never wakes the inference engine on exit.
}

export function toggleImmersive() {
  if (state.immersiveOpen) closeImmersive();
  else openImmersive();
}

export function initImmersivePlayer() {
  try {
    const savedLoop = localStorage.getItem(LOOP_KEY);
    if (savedLoop && LOOP_MODES.includes(savedLoop)) loopMode = savedLoop;
  } catch {}
  loadFiaCache();
  installBridge();

  $("nav-immersive")?.addEventListener("click", toggleImmersive);
  $("bar-immersive")?.addEventListener("click", toggleImmersive);

  if (audio) {
    ["play", "pause", "volumechange", "durationchange", "seeked"].forEach((ev) => {
      audio.addEventListener(ev, notifySubscribers);
    });
    audio.addEventListener("ended", () => {
      if (!state.immersiveOpen) return;
      if (loopMode === "one") {
        audio.currentTime = 0;
        audio.play().catch(() => {});
      } else if (loopMode === "shuffle") {
        pickRandomTrack();
      } else {
        stepTrack(1);
      }
    });
  }

  window.addEventListener("studio-track-changed", (e) => {
    const id = e?.detail?.id;
    if (id) void ensureTrackLyrics(id);
    notifySubscribers();
  });

  window.addEventListener("studio-lyrics-changed", (e) => {
    const id = e?.detail?.id;
    if (!id) return;
    lyricsCache.set(id, String(e.detail.lyrics || "").trim());
    if (e.detail.clearFia && fiaCache.delete(id)) persistFiaCache();
    if (getCurrentTrackId() === id) notifySubscribers();
  });

  window.addEventListener("studio-engine-status", () => {
    if (state.immersiveOpen && pendingAutoSleep && !hasBusyGeneration()) {
      void requestAutoSleep();
    }
  });

  window.addEventListener("studio-llm-changed", (e) => {
    syncStudioLlmToImmersive(e?.detail);
  });

  window.addEventListener("storage", (e) => {
    if (e.key === AI_CONFIG_KEY) void syncImmersiveLlmToStudio();
  });

  if (state.llmConfig) syncStudioLlmToImmersive(state.llmConfig);

  if (typeof navigator !== "undefined" && "mediaSession" in navigator) {
    const ms = navigator.mediaSession;
    const bind = (action, handler) => {
      try { ms.setActionHandler(action, handler); } catch {}
    };
    bind("play", () => { audio?.play().catch(() => {}); });
    bind("pause", () => { audio?.pause(); });
    bind("previoustrack", () => { stepTrack(-1); });
    bind("nexttrack", () => { stepTrack(1); });
    bind("seekbackward", (details) => {
      if (!audio) return;
      const offset = details?.seekOffset || 5;
      audio.currentTime = Math.max(0, (audio.currentTime || 0) - offset);
    });
    bind("seekforward", (details) => {
      if (!audio) return;
      const offset = details?.seekOffset || 5;
      const dur = Number.isFinite(audio.duration) ? audio.duration : 0;
      const target = (audio.currentTime || 0) + offset;
      audio.currentTime = dur > 0 ? Math.min(dur, target) : target;
    });
    bind("seekto", (details) => {
      if (audio && typeof details?.seekTime === "number") {
        audio.currentTime = details.seekTime;
      }
    });
  }
}
