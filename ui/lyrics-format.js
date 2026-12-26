export const LYRICS_FILE_ACCEPT = ".txt,.lrc,.srt,.vtt,.ass,.ssa,.md,text/plain";

export function decodeLyricsBuffer(arrayBuffer) {
  const bytes = arrayBuffer instanceof Uint8Array ? arrayBuffer : new Uint8Array(arrayBuffer);
  let text;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    text = new TextDecoder("gb18030").decode(bytes);
  }
  return text.replace(/^\uFEFF/, "").replace(/\r\n?|\u2028|\u2029/g, "\n");
}

const CREDIT_RE = /^(作词|作曲|编曲|演唱|词|曲|制作人|混音|母带|录音|吉他|钢琴|贝斯|鼓|原唱|翻唱|和声|统筹|出品|监制|Lyrics|Composed|Arranged|Produced|Vocal|Music|Mixing|Mastering)(\s*by)?\s*[:：]/i;
const LRC_META_RE = /^\[(ti|ar|al|by|offset|re|ve|length|tool):[^\]]*\]$/i;
const LRC_TIME_RE = /\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
const LRC_WORD_TIME_RE = /<\d{1,2}:\d{2}(?:[.:]\d{1,3})?>/g;
const SUB_TIME_RE = /^\d{1,2}:\d{2}(?::\d{2})?[.,]\d{3}\s*-->/;

const SECTION_RULES = [
  [/^(?:前奏|引子|intro)$/i, "Intro"],
  [/^(?:预副歌|导歌|pre-?chorus)$/i, "Pre-Chorus"],
  [/^(?:主歌|verse)(?:\s*([0-9]+))?$/i, "Verse"],
  [/^(?:副歌|高潮|chorus)(?:\s*([0-9]+))?$/i, "Chorus"],
  [/^(?:桥段|过渡|bridge)$/i, "Bridge"],
  [/^(?:间奏|纯音乐|伴奏|instrumental|interlude)$/i, "Instrumental"],
  [/^(?:尾声|尾奏|结尾|outro)$/i, "Outro"],
];

function normalizeSectionHeader(line) {
  let s = line.trim();
  if (!s) return null;
  // Strip outer markdown bold/heading markers first
  s = s.replace(/^\*{1,2}(.+?)\*{1,2}$/, "$1").replace(/^#{1,6}\s*/, "").trim();
  if (/^\[[^\[\]\n]{1,80}\]$/.test(s)) {
    const inner = s.slice(1, -1).trim();
    const matched = matchSectionName(inner);
    return matched || `[${inner}]`;
  }
  const unwrapped = s
    .replace(/^[\[【(（]\s*(.+?)\s*[\]】)）]\s*[:：]?$/, "$1")
    .replace(/[:：]\s*$/, "")
    .trim();
  return matchSectionName(unwrapped);
}

function matchSectionName(text) {
  const clean = text.trim();
  if (!clean) return null;
  for (const [re, canonical] of SECTION_RULES) {
    const m = clean.match(re);
    if (m) {
      return m[1] ? `[${canonical} ${m[1]}]` : `[${canonical}]`;
    }
  }
  return null;
}

function parseLrcTimeSec(minStr, secStr, fracStr) {
  const mins = Number(minStr);
  const secs = Number(secStr);
  const frac = fracStr ? Number(fracStr.padEnd(3, "0").slice(0, 3)) / 1000 : 0;
  return mins * 60 + secs + frac;
}

function scriptSignature(text) {
  const hasCjk = /[\u4e00-\u9fff]/.test(text);
  const hasLatin = /[A-Za-z]{2,}/.test(text);
  const hasKana = /[\u3040-\u30ff]/.test(text);
  const hasHangul = /[\uac00-\ud7af]/.test(text);
  return { hasCjk, hasLatin, hasKana, hasHangul };
}

function isBilingualPair(a, b) {
  const sa = scriptSignature(a);
  const sb = scriptSignature(b);
  const aNonCjk = sa.hasLatin || sa.hasKana || sa.hasHangul;
  const bNonCjk = sb.hasLatin || sb.hasKana || sb.hasHangul;
  if (aNonCjk && !sa.hasCjk && sb.hasCjk && !bNonCjk) return true;
  if (sa.hasCjk && !aNonCjk && bNonCjk && !sb.hasCjk) return true;
  return false;
}

function parseAssLines(raw) {
  const out = [];
  for (const line of raw.split("\n")) {
    if (!/^Dialogue:\s*/i.test(line)) continue;
    const body = line.replace(/^Dialogue:\s*/i, "");
    const parts = body.split(",");
    if (parts.length < 10) continue;
    const text = parts
      .slice(9)
      .join(",")
      .replace(/\{[^}]*\}/g, "")
      .replace(/\\[Nn]/g, "\n");
    for (const sub of text.split("\n")) {
      out.push(sub.trim());
    }
  }
  return out;
}

function parseSubtitleLines(raw) {
  const out = [];
  for (const line of raw.split("\n")) {
    const t = line.trim();
    if (!t) {
      out.push("");
      continue;
    }
    if (/^WEBVTT(?:\s|$)/i.test(t) || /^NOTE(?:\s|$)/i.test(t)) continue;
    if (/^\d+$/.test(t)) continue;
    if (SUB_TIME_RE.test(t)) continue;
    const cleaned = t.replace(/<\/?[a-z][^>]*>/gi, "").trim();
    if (cleaned) out.push(cleaned);
  }
  return out;
}

function parseLrcLines(raw) {
  const timed = [];
  const untimed = [];
  let seq = 0;

  for (const line of raw.split("\n")) {
    const t = line.trim();
    if (!t || LRC_META_RE.test(t)) continue;
    LRC_TIME_RE.lastIndex = 0;
    const stamps = [];
    let m;
    while ((m = LRC_TIME_RE.exec(t)) !== null) {
      stamps.push(parseLrcTimeSec(m[1], m[2], m[3]));
    }
    if (!stamps.length) {
      untimed.push(t);
      continue;
    }
    const content = t
      .replace(LRC_TIME_RE, "")
      .replace(LRC_WORD_TIME_RE, "")
      .trim();
    if (!content) continue;
    for (const timeSec of stamps) {
      timed.push({ timeSec, seq: seq++, text: content });
    }
  }

  if (!timed.length) return { lines: untimed, strippedBilingual: false };

  timed.sort((a, b) => a.timeSec - b.timeSec || a.seq - b.seq);
  const lines = [];
  let prev = null;
  let strippedBilingual = false;

  for (const item of timed) {
    if (prev && Math.abs(item.timeSec - prev.timeSec) <= 0.05 && isBilingualPair(prev.text, item.text)) {
      strippedBilingual = true;
      continue;
    }
    if (prev && item.timeSec - prev.timeSec >= 10) {
      lines.push("");
    }
    lines.push(item.text);
    prev = item;
  }
  return { lines, strippedBilingual };
}

export function convertLyricsToModelFormat(rawText, { targetModel = "flash" } = {}) {
  const normalized = String(rawText || "").replace(/^\uFEFF/, "").replace(/\r\n?|\u2028|\u2029/g, "\n");
  const trimmedRaw = normalized.trim();
  if (!trimmedRaw) {
    return { text: "", format: "txt", hasSectionTags: false, changed: false, strippedBilingual: false };
  }

  let format = "txt";
  let lines;
  let strippedBilingual = false;

  if (/^Dialogue:\s*/im.test(normalized)) {
    format = "ass";
    lines = parseAssLines(normalized);
  } else if (normalized.split("\n").some((l) => SUB_TIME_RE.test(l.trim()))) {
    format = /^WEBVTT(?:\s|$)/im.test(normalized) ? "vtt" : "srt";
    lines = parseSubtitleLines(normalized);
  } else if (/\[\d{1,2}:\d{2}(?:[.:]\d{1,3})?\]/.test(normalized)) {
    format = "lrc";
    const parsed = parseLrcLines(normalized);
    lines = parsed.lines;
    strippedBilingual = parsed.strippedBilingual;
  } else {
    lines = normalized.split("\n");
  }

  const out = [];
  for (const rawLine of lines) {
    const s = rawLine.trim();
    if (!s) {
      if (out.length && out[out.length - 1] !== "") out.push("");
      continue;
    }
    if (CREDIT_RE.test(s)) continue;

    const sectionTag = normalizeSectionHeader(s);
    if (sectionTag) {
      // Non-flash models do not use arrangement cues after dashes; keep standard tag clean if needed.
      const finalTag =
        targetModel && targetModel !== "flash" && /^\[[^\]-]+-\s*[^\]]+\]$/.test(sectionTag)
          ? `[${sectionTag.slice(1, -1).split("-")[0].trim()}]`
          : sectionTag;
      if (out.length && out[out.length - 1] !== "") out.push("");
      out.push(finalTag);
      continue;
    }

    const cleanLine = s.replace(/^\d+[\.\)、]\s*/, "").trim();
    if (!cleanLine) continue;
    out.push(cleanLine);
  }

  while (out.length && out[out.length - 1] === "") out.pop();
  const text = out.join("\n").trim();
  const hasSectionTags = /^\[[^\[\]\n]{1,80}\]$/m.test(text);
  return {
    text,
    format,
    hasSectionTags,
    changed: text !== trimmedRaw,
    strippedBilingual,
  };
}
