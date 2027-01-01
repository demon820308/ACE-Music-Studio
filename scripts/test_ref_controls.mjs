import assert from "node:assert/strict";
import {
  getReferenceCapabilities,
  clampClipStart,
  getClipBounds,
  computeEffectiveCoverBpm,
  isSingerBlockedByCover,
  buildReferencePayload,
} from "../ui/ref-controls.js";

// Capability gating: old engine (0.4.2), missing version, non-flash vs 0.4.4 Flash vs explicit flags.
assert.deepEqual(getReferenceCapabilities({ model: "flash", engine_version: "0.4.2" }), {
  coverSpeed: false,
  scoreInstrumental: false,
  voiceStyleRefs: false,
});
assert.deepEqual(getReferenceCapabilities({ model: "flash" }), {
  coverSpeed: false,
  scoreInstrumental: false,
  voiceStyleRefs: false,
});
assert.deepEqual(getReferenceCapabilities({ model: "flash", engine_version: "0.4.4" }), {
  coverSpeed: true,
  scoreInstrumental: true,
  voiceStyleRefs: true,
});
assert.deepEqual(getReferenceCapabilities({ model: "yue2", engine_version: "0.4.4" }), {
  coverSpeed: false,
  scoreInstrumental: false,
  voiceStyleRefs: false,
});
assert.deepEqual(
  getReferenceCapabilities({
    model: "flash",
    engine_version: "0.4.2",
    capabilities: { cover_speed: true, score_instrumental: false, voice_style_refs: true },
  }),
  { coverSpeed: true, scoreInstrumental: false, voiceStyleRefs: true },
);

// 20s clip bounds & clamping.
assert.equal(clampClipStart(null, 120), null);
assert.equal(clampClipStart(45.24, 120), 45);
assert.equal(clampClipStart(110, 120), 100);
assert.equal(clampClipStart(-5, 120), 0);
assert.equal(clampClipStart(12, 15), 0);
assert.deepEqual(getClipBounds(null, 90), { auto: true, start: 0, end: 20, maxStart: 70 });
assert.deepEqual(getClipBounds(30, 90), { auto: false, start: 30, end: 50, maxStart: 70 });

// Effective BPM display.
assert.equal(computeEffectiveCoverBpm(120, 125), 150);
assert.equal(computeEffectiveCoverBpm(120, 75), 90);
assert.equal(computeEffectiveCoverBpm(null, 120), null);

// Cover/Singer mutual exclusion.
assert.equal(isSingerBlockedByCover({ id: "s1", abc: "X:1" }, true), true);
assert.equal(isSingerBlockedByCover({ id: "s1", direct: true }, true), false);
assert.equal(isSingerBlockedByCover({ id: "s1", abc: "X:1" }, false), false);

const flash044 = { model: "flash", engine_version: "0.4.4" };

// Cover payload: 100% speed omits score_speed (so BPM/caption controls tempo); keepChords=true omits score_chords.
assert.deepEqual(
  buildReferencePayload({
    info: flash044,
    useRef: true,
    ref: { id: "r1", abc: "X:1" },
    singerRef: { id: "v1" },
    styleRef: { id: "st1", styleSlot: true, styleTurn: true },
    coverOpts: { speedPct: 100, keepChords: true, instrumental: true },
  }),
  { score_instrumental: true, style: "st1", style_slot: true, style_turn: true },
);

// Cover payload: non-100% speed & melody-only set score_speed and score_chords=false; Singer still omitted.
assert.deepEqual(
  buildReferencePayload({
    info: flash044,
    useRef: true,
    ref: { id: "r1", abc: "X:1" },
    singerRef: { id: "v1" },
    coverOpts: { speedPct: 125, keepChords: false, instrumental: false },
  }),
  { score_speed: 1.25, score_chords: false },
);

// Standalone Singer + Style payload (no cover melody reference).
assert.deepEqual(
  buildReferencePayload({
    info: flash044,
    useRef: false,
    ref: null,
    singerRef: { id: "v1" },
    styleRef: { id: "st1", styleSlot: false, styleTurn: true },
  }),
  { voice: "v1", style: "st1", style_slot: false, style_turn: true },
);

// Old engine (0.4.2) omits all new v0.4.4 fields.
assert.deepEqual(
  buildReferencePayload({
    info: { model: "flash", engine_version: "0.4.2" },
    useRef: true,
    ref: { id: "r1", abc: "X:1" },
    singerRef: { id: "v1" },
    styleRef: { id: "st1" },
    coverOpts: { speedPct: 130, keepChords: false, instrumental: true },
  }),
  {},
);

console.log("ref-controls tests PASSED");
