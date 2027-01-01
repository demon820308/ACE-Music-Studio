import assert from "node:assert/strict";
import {
  parseBeatsPerBar,
  extractBpmFromCaption,
  estimateLyricsDuration,
  resolveAutoDurationFloor,
} from "../ui/duration-estimator.js";

function makeLines(prefix, count) {
  return Array.from({ length: count }, (_, i) => `${prefix} ${i + 1}`).join("\n");
}

// parseBeatsPerBar
assert.equal(parseBeatsPerBar("4/4"), 4);
assert.equal(parseBeatsPerBar("3/4"), 3);
assert.equal(parseBeatsPerBar("6/8"), 3);
assert.equal(parseBeatsPerBar("12/8"), 6);
assert.equal(parseBeatsPerBar(""), 4);
assert.equal(parseBeatsPerBar("invalid"), 4);

// extractBpmFromCaption
assert.equal(extractBpmFromCaption("indie pop at 92 BPM"), 92);
assert.equal(extractBpmFromCaption("BPM: 128.5"), 128.5);
assert.equal(extractBpmFromCaption("no tempo here"), null);
assert.equal(extractBpmFromCaption("999 BPM"), null);

// 58-line song at 92 BPM with Intro, Interlude, Outro (4 lines)
const longSong = [
  "[Intro]",
  "[Verse 1]",
  makeLines("第一段主歌歌词", 16),
  "[Chorus]",
  makeLines("副歌歌词", 16),
  "[Interlude]",
  "[Verse 2]",
  makeLines("第二段主歌歌词", 16),
  "[Bridge]",
  makeLines("桥段歌词", 6),
  "[Outro]",
  makeLines("尾奏歌词", 4),
].join("\n");

const estLong = resolveAutoDurationFloor({
  lyrics: longSong,
  bpm: 92,
  timesignature: "4/4",
});
assert.ok(estLong);
assert.equal(estLong.vocalLines, 58);
assert.equal(estLong.bpmKnown, true);
assert.equal(estLong.bpmSource, "input");
assert.equal(estLong.shouldAutoApply, true);
assert.ok(estLong.minSafeSec >= 235, `expected minSafeSec >= 235, got ${estLong.minSafeSec}`);
assert.ok(
  estLong.recommendedSec >= 270 && estLong.recommendedSec <= 300,
  `expected recommendedSec in [270, 300], got ${estLong.recommendedSec}`
);

// Short song (36 lines at 90 BPM)
const shortSong = `[Verse]\n${makeLines("短歌歌词", 36)}`;
const estShort = resolveAutoDurationFloor({ lyrics: shortSong, bpm: 90 });
assert.ok(estShort);
assert.equal(estShort.shouldAutoApply, false);

// Fast song (48 lines at 125 BPM -> below 235s safe floor)
const fastSong = `[Verse]\n${makeLines("快歌歌词", 48)}`;
const estFast = resolveAutoDurationFloor({ lyrics: fastSong, bpm: 125 });
assert.ok(estFast);
assert.ok(estFast.minSafeSec < 235, `expected fast minSafeSec < 235, got ${estFast.minSafeSec}`);
assert.equal(estFast.shouldAutoApply, false);

// Unknown BPM (58 lines, no bpm, no caption BPM)
const estUnknown = resolveAutoDurationFloor({ lyrics: longSong, caption: "warm acoustic indie pop" });
assert.ok(estUnknown);
assert.equal(estUnknown.bpmKnown, false);
assert.equal(estUnknown.shouldAutoApply, false);

// Caption BPM extraction works
const estCapBpm = resolveAutoDurationFloor({ lyrics: longSong, caption: "indie pop at 92 BPM" });
assert.ok(estCapBpm);
assert.equal(estCapBpm.bpmKnown, true);
assert.equal(estCapBpm.bpmSource, "caption");
assert.equal(estCapBpm.shouldAutoApply, true);

// Instrumental returns null
assert.equal(estimateLyricsDuration({ lyrics: "[Instrumental]", bpm: 92 }), null);
assert.equal(estimateLyricsDuration({ lyrics: "[纯音乐]\n", bpm: 92 }), null);

// [Rap] section lowers bar count compared to normal verse
const rapLyrics = `[Rap]\n${makeLines("快速说唱歌词", 16)}`;
const verseLyrics = `[Verse]\n${makeLines("普通主歌歌词", 16)}`;
const estRap = estimateLyricsDuration({ lyrics: rapLyrics, bpm: 92 });
const estVerse = estimateLyricsDuration({ lyrics: verseLyrics, bpm: 92 });
assert.ok(estRap && estVerse);
assert.ok(estRap.recommendedSec < estVerse.recommendedSec);

// maxCap: 360 clamps very long lyrics
const hugeSong = `[Verse]\n${makeLines("超长歌词", 120)}`;
const estClamped = estimateLyricsDuration({ lyrics: hugeSong, bpm: 90, maxCap: 360 });
assert.ok(estClamped);
assert.equal(estClamped.minSafeSec, 360);
assert.equal(estClamped.recommendedSec, 360);

// Slow ballad (41 lines at 74 BPM from caption) triggers warning with ~311s estimate
const slowBallad = [
  "[Intro]",
  "[Verse 1]",
  makeLines("主歌一", 6),
  "[Pre-Chorus 1]",
  makeLines("预副歌一", 2),
  "[Chorus]",
  makeLines("副歌", 6),
  "[Interlude]",
  "[Verse 2]",
  makeLines("主歌二", 6),
  "[Pre-Chorus 2]",
  makeLines("预副歌二", 2),
  "[Chorus]",
  makeLines("副歌", 6),
  "[Bridge]",
  makeLines("桥段", 4),
  "(Mmm)",
  "[Chorus]",
  makeLines("副歌", 6),
  "[Outro]",
  makeLines("尾奏", 2),
].join("\n");
const estBallad = resolveAutoDurationFloor({
  lyrics: slowBallad,
  caption: "Warm Chinese indie folk-pop ballad at 74 BPM.",
});
assert.ok(estBallad);
assert.equal(estBallad.vocalLines, 41);
assert.equal(estBallad.bpmKnown, true);
assert.equal(estBallad.shouldAutoApply, true);
assert.ok(estBallad.minSafeSec >= 235, `expected ballad minSafeSec >= 235, got ${estBallad.minSafeSec}`);
assert.ok(
  estBallad.recommendedSec >= 300 && estBallad.recommendedSec <= 325,
  `expected ballad recommendedSec in [300, 325], got ${estBallad.recommendedSec}`
);

console.log("duration-estimator tests PASSED");
