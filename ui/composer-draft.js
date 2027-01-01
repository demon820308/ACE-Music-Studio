/** Pure composer draft serialization & storage helpers (DOM-free). */

export const COMPOSER_DRAFT_KEY = "acemusic_composer_draft_v1";
const DRAFT_VERSION = 1;
const VALID_DUR_MODES = new Set(["auto", "about", "at_most"]);
const VALID_OUTPUT_MODES = new Set(["both", "audio", "score"]);
const VALID_YUE2_COT = new Set(["flash_lm", "full", "melody", "off"]);

const str = (v) => (typeof v === "string" ? v : "");
const optClip = (v) => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
};

function sanitizeRefBase(raw) {
  if (!raw || typeof raw !== "object" || typeof raw.id !== "string" || !raw.id.trim()) return null;
  const sec = Number(raw.seconds);
  return {
    id: raw.id.trim(),
    title: str(raw.title),
    seconds: Number.isFinite(sec) && sec > 0 ? sec : 0,
    clipStart: optClip(raw.clipStart),
  };
}

export function sanitizeComposerDraft(raw) {
  if (!raw || typeof raw !== "object" || raw.v !== DRAFT_VERSION) return null;

  const sampling = {};
  if (raw.sampling && typeof raw.sampling === "object") {
    for (const [k, v] of Object.entries(raw.sampling)) {
      if (typeof k === "string" && k && typeof v === "string" && v !== "") sampling[k] = v;
    }
  }

  const refBase = sanitizeRefBase(raw.reference);
  const reference = refBase ? {
    ...refBase,
    shift: str(raw.reference.shift) || "0",
    instrumental: Boolean(raw.reference.instrumental),
    chords: raw.reference.chords !== false,
    speed: str(raw.reference.speed) || "100",
  } : null;

  const singerBase = sanitizeRefBase(raw.singerRef);
  const singerRef = singerBase ? {
    ...singerBase,
    lyrics: str(raw.singerRef.lyrics),
  } : null;

  const styleBase = sanitizeRefBase(raw.styleRef);
  const styleRef = styleBase ? {
    ...styleBase,
    styleSlot: raw.styleRef.styleSlot !== false,
    styleTurn: Boolean(raw.styleRef.styleTurn),
  } : null;

  const batchNum = Number(raw.batch);
  const batch = Number.isFinite(batchNum) && batchNum >= 1 && batchNum <= 8 ? String(Math.round(batchNum)) : "1";

  return {
    v: DRAFT_VERSION,
    inspirePrompt: str(raw.inspirePrompt),
    inspireInst: Boolean(raw.inspireInst),
    lyrics: str(raw.lyrics),
    caption: str(raw.caption),
    planCaption: str(raw.planCaption),
    planCaptionPrompt: Boolean(raw.planCaptionPrompt),
    language: str(raw.language),
    timesignature: str(raw.timesignature),
    durMode: VALID_DUR_MODES.has(raw.durMode) ? raw.durMode : "auto",
    duration: str(raw.duration),
    maxDuration: str(raw.maxDuration),
    bpm: str(raw.bpm),
    keyscale: str(raw.keyscale),
    seed: str(raw.seed),
    concurrency: str(raw.concurrency),
    sampler: str(raw.sampler),
    steps: str(raw.steps),
    cfgScale: str(raw.cfgScale),
    redo: str(raw.redo),
    scoreBatch: str(raw.scoreBatch),
    hissyfilter: str(raw.hissyfilter),
    sampling,
    outputMode: VALID_OUTPUT_MODES.has(raw.outputMode) ? raw.outputMode : "both",
    yue2Cot: VALID_YUE2_COT.has(raw.yue2Cot) ? raw.yue2Cot : "flash_lm",
    streaming: raw.streaming !== false,
    batch,
    reference,
    singerRef,
    styleRef,
  };
}

export function readComposerDraft(storage = globalThis.localStorage) {
  try {
    const raw = storage?.getItem?.(COMPOSER_DRAFT_KEY);
    if (!raw) return null;
    return sanitizeComposerDraft(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function writeComposerDraft(draft, storage = globalThis.localStorage) {
  const clean = sanitizeComposerDraft({ ...draft, v: DRAFT_VERSION });
  if (!clean) return false;
  try {
    storage?.setItem?.(COMPOSER_DRAFT_KEY, JSON.stringify(clean));
    return true;
  } catch {
    return false;
  }
}

export function clearComposerDraft(storage = globalThis.localStorage) {
  try {
    storage?.removeItem?.(COMPOSER_DRAFT_KEY);
  } catch {}
}
