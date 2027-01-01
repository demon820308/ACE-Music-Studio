import assert from "node:assert/strict";
import {
  COMPOSER_DRAFT_KEY,
  sanitizeComposerDraft,
  readComposerDraft,
  writeComposerDraft,
  clearComposerDraft,
} from "../ui/composer-draft.js";

function makeMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

const storage = makeMemoryStorage();

// Round-trip full draft including references and sampling table.
const ok = writeComposerDraft({
  inspirePrompt: "rainy night jazz",
  inspireInst: true,
  lyrics: "[Verse]\nhello world",
  caption: "acoustic ballad, warm vocal",
  planCaption: "soft intro",
  planCaptionPrompt: true,
  language: "zh",
  timesignature: "3/4",
  durMode: "about",
  duration: "180",
  maxDuration: "",
  bpm: "92",
  keyscale: "A minor",
  seed: "424242",
  concurrency: "2",
  sampler: "ab3",
  steps: "28",
  cfgScale: "1.5",
  redo: "32",
  scoreBatch: "8",
  hissyfilter: "0.3",
  sampling: { "plan.temperature": "0.85", "abc.top_k": "", "audio.top_p": "0.95" },
  outputMode: "audio",
  yue2Cot: "melody",
  streaming: false,
  batch: "3",
  reference: {
    id: "sess_cover_1",
    title: "Original Song",
    seconds: 215.4,
    clipStart: 30,
    shift: "s2",
    instrumental: true,
    chords: false,
    speed: "110",
  },
  singerRef: {
    id: "sess_voice_1",
    title: "Singer Ref",
    seconds: 120,
    clipStart: 12.5,
    lyrics: "sample line",
  },
  styleRef: {
    id: "sess_style_1",
    title: "Style Ref",
    seconds: 95,
    clipStart: null,
    styleSlot: false,
    styleTurn: true,
  },
}, storage);

assert.equal(ok, true);
const restored = readComposerDraft(storage);
assert.equal(restored.v, 1);
assert.equal(restored.lyrics, "[Verse]\nhello world");
assert.equal(restored.caption, "acoustic ballad, warm vocal");
assert.equal(restored.durMode, "about");
assert.equal(restored.duration, "180");
assert.equal(restored.seed, "424242");
assert.equal(restored.streaming, false);
assert.equal(restored.batch, "3");
assert.equal(restored.outputMode, "audio");
assert.equal(restored.yue2Cot, "melody");
assert.deepEqual(restored.sampling, { "plan.temperature": "0.85", "audio.top_p": "0.95" });
assert.deepEqual(restored.reference, {
  id: "sess_cover_1",
  title: "Original Song",
  seconds: 215.4,
  clipStart: 30,
  shift: "s2",
  instrumental: true,
  chords: false,
  speed: "110",
});
assert.deepEqual(restored.singerRef, {
  id: "sess_voice_1",
  title: "Singer Ref",
  seconds: 120,
  clipStart: 12.5,
  lyrics: "sample line",
});
assert.deepEqual(restored.styleRef, {
  id: "sess_style_1",
  title: "Style Ref",
  seconds: 95,
  clipStart: null,
  styleSlot: false,
  styleTurn: true,
});

// Invalid / corrupt / wrong-version storage returns null safely.
storage.setItem(COMPOSER_DRAFT_KEY, "{not-json");
assert.equal(readComposerDraft(storage), null);
assert.equal(sanitizeComposerDraft({ v: 99, lyrics: "old" }), null);

// Out-of-range / invalid enum values fall back to safe defaults, invalid refs drop to null.
const sanitized = sanitizeComposerDraft({
  v: 1,
  durMode: "bogus",
  outputMode: "bogus",
  yue2Cot: "bogus",
  batch: "99",
  reference: { id: "   " },
  singerRef: { id: "" },
  styleRef: { id: "ok_style", clipStart: -5 },
});
assert.equal(sanitized.durMode, "auto");
assert.equal(sanitized.outputMode, "both");
assert.equal(sanitized.yue2Cot, "flash_lm");
assert.equal(sanitized.batch, "1");
assert.equal(sanitized.reference, null);
assert.equal(sanitized.singerRef, null);
assert.deepEqual(sanitized.styleRef, {
  id: "ok_style",
  title: "",
  seconds: 0,
  clipStart: null,
  styleSlot: true,
  styleTurn: false,
});

// Clear removes key.
writeComposerDraft({ lyrics: "keep" }, storage);
assert.equal(readComposerDraft(storage)?.lyrics, "keep");
clearComposerDraft(storage);
assert.equal(readComposerDraft(storage), null);

console.log("test_composer_draft: OK");
