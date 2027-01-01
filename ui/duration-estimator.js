// Pure lyrics-based duration estimator (zero DOM/external imports).

const INTRO_RE = /^\[(?:intro|前奏)\b/i;
const INTERLUDE_RE = /^\[(?:interlude|instrumental|solo|guitar\s*solo|piano\s*solo|break|间奏|过门|器乐)\b/i;
const OUTRO_RE = /^\[(?:outro|ending|尾奏|尾声)\b/i;
const RAP_RE = /^\[(?:rap|spoken|念白|说唱)\b/i;
const INSTRUMENTAL_RE = /^\[(?:instrumental|纯音乐)\b/i;
const SECTION_TAG_RE = /^\[[^\]]+\]$/;
const CAPTION_BPM_RE = /\b(\d{2,3}(?:\.\d+)?)\s*bpm\b|\bbpm\s*[:=]?\s*(\d{2,3}(?:\.\d+)?)\b/i;

export function parseBeatsPerBar(timesignature) {
  const raw = String(timesignature ?? "").trim();
  if (!raw) return 4;
  const frac = raw.match(/^(\d+)\s*\/\s*(\d+)$/);
  if (frac) {
    const num = Number(frac[1]);
    const den = Number(frac[2]);
    if (Number.isFinite(num) && Number.isFinite(den) && num > 0 && den > 0) {
      return Math.min(16, Math.max(1, num * (4 / den)));
    }
    return 4;
  }
  const bare = raw.match(/^(\d+)$/);
  if (bare) {
    const n = Number(bare[1]);
    if (Number.isFinite(n) && n > 0) {
      return Math.min(16, Math.max(1, n));
    }
  }
  return 4;
}

export function extractBpmFromCaption(caption) {
  const m = String(caption ?? "").match(CAPTION_BPM_RE);
  if (!m) return null;
  const val = Number(m[1] ?? m[2]);
  if (!Number.isFinite(val) || val < 30 || val > 260) return null;
  return val;
}

function classifySection(tag) {
  if (INTRO_RE.test(tag)) return "intro";
  if (INTERLUDE_RE.test(tag)) return "interlude";
  if (OUTRO_RE.test(tag)) return "outro";
  if (RAP_RE.test(tag)) return "rap";
  return "vocal";
}

export function estimateLyricsDuration({ lyrics, bpm, caption, timesignature, maxCap = 600 } = {}) {
  const text = String(lyrics ?? "");
  if (!text.trim()) return null;

  const sections = [];
  let current = { kind: "vocal", vocalLines: 0 };
  let totalVocalLines = 0;
  let hasInstrumentalTag = false;
  let hasIntro = false;
  let hasOutro = false;

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (SECTION_TAG_RE.test(line)) {
      if (current.vocalLines > 0 || sections.length > 0 || current.kind !== "vocal") {
        sections.push(current);
      }
      if (INSTRUMENTAL_RE.test(line)) hasInstrumentalTag = true;
      const kind = classifySection(line);
      if (kind === "intro") hasIntro = true;
      if (kind === "outro") hasOutro = true;
      current = { kind, vocalLines: 0 };
      continue;
    }
    current.vocalLines += 1;
    totalVocalLines += 1;
  }
  sections.push(current);

  if (hasInstrumentalTag && totalVocalLines < 4) return null;
  if (totalVocalLines < 4) return null;

  const inputBpm = bpm === "" || bpm == null ? NaN : Number(bpm);
  let effBpm;
  let bpmKnown;
  let bpmSource;
  if (Number.isFinite(inputBpm) && inputBpm >= 30 && inputBpm <= 260) {
    effBpm = inputBpm;
    bpmKnown = true;
    bpmSource = "input";
  } else {
    const capBpm = extractBpmFromCaption(caption);
    if (capBpm != null) {
      effBpm = capBpm;
      bpmKnown = true;
      bpmSource = "caption";
    } else {
      effBpm = 90;
      bpmKnown = false;
      bpmSource = "default";
    }
  }

  const beatsPerBar = parseBeatsPerBar(timesignature);
  const barSec = (beatsPerBar * 60) / effBpm;

  // Slow ballads typically take ~1.8-2.0 bars/line; keep 83-105 BPM at 1.5-1.65.
  const baseMin = effBpm <= 82 ? 1.8 : effBpm <= 105 ? 1.5 : 1.75;
  const baseRec = effBpm <= 82 ? 2.0 : effBpm <= 105 ? 1.65 : 1.95;

  let minBars = 0;
  let recBars = 0;
  for (const sec of sections) {
    if (sec.vocalLines === 0) {
      if (sec.kind === "intro") {
        minBars += 4;
        recBars += 5;
      } else if (sec.kind === "interlude") {
        minBars += 4;
        recBars += 6;
      } else if (sec.kind === "outro") {
        minBars += 4;
        recBars += 6;
      }
      continue;
    }
    const kMin = sec.kind === "rap" ? 0.7 : baseMin;
    const kRec = sec.kind === "rap" ? 0.85 : baseRec;
    minBars += sec.vocalLines * kMin;
    recBars += sec.vocalLines * kRec;
    if (sec.kind === "outro") {
      minBars += 2;
      recBars += 3;
    }
  }

  if (!hasIntro) {
    minBars += 2;
    recBars += 4;
  }
  if (!hasOutro) {
    minBars += 2;
    recBars += 3;
  }

  const capNum = Number(maxCap);
  const cap = Number.isFinite(capNum) && capNum > 0 ? capNum : 600;
  const minSafeSec = Math.min(cap, Math.max(15, Math.round(minBars * barSec)));
  const recommendedSec = Math.min(cap, Math.max(15, Math.round(recBars * barSec)));

  return {
    vocalLines: totalVocalLines,
    bpm: effBpm,
    bpmKnown,
    bpmSource,
    beatsPerBar,
    minSafeSec,
    recommendedSec,
  };
}

export function resolveAutoDurationFloor(opts = {}) {
  const est = estimateLyricsDuration(opts);
  if (!est) return null;
  const shouldAutoApply = Boolean(est.bpmKnown && est.minSafeSec >= 235);
  return { ...est, shouldAutoApply };
}
