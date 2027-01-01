/** Pure capability, 20s clip window, and v0.4.4 reference payload helpers (DOM-free). */

export const CLIP_DURATION_SEC = 20;
export const MIN_REF_FEATURE_VERSION = [0, 4, 4];

export function parseEngineVersion(version) {
  const m = String(version || "").trim().match(/(\d+)\.(\d+)(?:\.(\d+))?/);
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3] || 0)];
}

export function isVersionAtLeast(version, minTuple = MIN_REF_FEATURE_VERSION) {
  const parsed = parseEngineVersion(version);
  if (!parsed) return false;
  for (let i = 0; i < 3; i++) {
    if (parsed[i] !== minTuple[i]) return parsed[i] > minTuple[i];
  }
  return true;
}

export function getReferenceCapabilities(info) {
  const model = info?.model || "flash";
  if (model !== "flash") {
    return { coverSpeed: false, scoreInstrumental: false, voiceStyleRefs: false };
  }
  const explicit = info?.capabilities && typeof info.capabilities === "object" ? info.capabilities : null;
  const verOk = isVersionAtLeast(info?.engine_version);
  return {
    coverSpeed: typeof explicit?.cover_speed === "boolean" ? explicit.cover_speed : verOk,
    scoreInstrumental: typeof explicit?.score_instrumental === "boolean" ? explicit.score_instrumental : verOk,
    voiceStyleRefs: typeof explicit?.voice_style_refs === "boolean" ? explicit.voice_style_refs : verOk,
  };
}

export function clampClipStart(start, totalSec, clipSec = CLIP_DURATION_SEC) {
  if (start === null || start === undefined || start === "") return null;
  const num = Number(start);
  const total = Number(totalSec);
  if (!Number.isFinite(num)) return null;
  const maxStart = Number.isFinite(total) && total > clipSec ? Math.floor((total - clipSec) * 2) / 2 : 0;
  return Math.max(0, Math.min(maxStart, Math.round(num * 2) / 2));
}

export function getClipBounds(start, totalSec, clipSec = CLIP_DURATION_SEC) {
  const total = Number.isFinite(Number(totalSec)) && Number(totalSec) > 0 ? Number(totalSec) : 0;
  const clamped = clampClipStart(start, total, clipSec);
  if (clamped === null) {
    return { auto: true, start: 0, end: total > 0 ? Math.min(total, clipSec) : clipSec, maxStart: Math.max(0, total - clipSec) };
  }
  return {
    auto: false,
    start: clamped,
    end: total > 0 ? Math.min(total, clamped + clipSec) : clamped + clipSec,
    maxStart: total > clipSec ? Math.floor((total - clipSec) * 2) / 2 : 0,
  };
}

export function computeEffectiveCoverBpm(origBpm, speedPct) {
  const bpm = Number(origBpm);
  const pct = Number(speedPct);
  if (!Number.isFinite(bpm) || bpm <= 0 || !Number.isFinite(pct) || pct <= 0) return null;
  return Math.round(bpm * (pct / 100));
}

export function isSingerBlockedByCover(ref, useRef) {
  // Upstream v0.4.4: voice reference cannot follow a supplied melody/score cover.
  return Boolean(useRef && ref && !ref.direct && (ref.abc || ref.id));
}

export function buildReferencePayload({ info, useRef, ref, singerRef, styleRef, coverOpts } = {}) {
  const caps = getReferenceCapabilities(info);
  const out = {};

  if (useRef && ref && !ref.direct && ref.abc) {
    if (caps.coverSpeed) {
      const rawPct = Number(coverOpts?.speedPct ?? 100);
      const speedPct = Number.isFinite(rawPct) ? Math.max(50, Math.min(150, Math.round(rawPct))) : 100;
      if (speedPct !== 100) out.score_speed = speedPct / 100;
      if (coverOpts?.keepChords === false) out.score_chords = false;
    }
    if (caps.scoreInstrumental && coverOpts?.instrumental === true) {
      out.score_instrumental = true;
    }
  }

  if (caps.voiceStyleRefs) {
    if (singerRef?.id && !isSingerBlockedByCover(ref, useRef)) {
      out.voice = singerRef.id;
    }
    if (styleRef?.id) {
      out.style = styleRef.id;
      out.style_slot = styleRef.styleSlot !== false;
      out.style_turn = Boolean(styleRef.styleTurn);
    }
  }

  return out;
}
