import assert from "node:assert/strict";
import { LYRICS_EXPORT_FORMATS, formatLyricsForExport } from "../ui/lyrics-format.js";

assert.deepEqual(LYRICS_EXPORT_FORMATS, ["lrc", "srt", "vtt", "ass", "txt", "json"]);

// Empty input
for (const fmt of LYRICS_EXPORT_FORMATS) {
  const res = formatLyricsForExport("   \n  ", fmt, { title: "Empty" });
  assert.equal(res.content, "", `${fmt} should return empty content for blank input`);
  assert.equal(res.ext, fmt);
}

// LRC with metadata, multi-timestamp, word timestamps, section tag, and rounding boundary (59.999s)
const rawLrc = [
  "[ti:Old Title]",
  "[Verse 1]",
  "[00:01.00][00:10.50]<00:01.00>Hello world",
  "[00:59.999]Almost a minute",
  "[01:20.00]After a gap",
].join("\n");

const lrcRes = formatLyricsForExport(rawLrc, "lrc", {
  title: "My Song [Demo]",
  artist: "Alice",
  album: "First Album",
  durationSec: 100,
});
assert.equal(lrcRes.ext, "lrc");
assert.equal(lrcRes.mime, "text/plain;charset=utf-8");
assert.match(lrcRes.content, /^\[ti:My Song \[Demo\)\]/m);
assert.match(lrcRes.content, /^\[ar:Alice\]/m);
assert.match(lrcRes.content, /^\[al:First Album\]/m);
assert.match(lrcRes.content, /^\[00:01\.00\] Hello world$/m);
assert.match(lrcRes.content, /^\[00:10\.50\] Hello world$/m);
assert.match(lrcRes.content, /^\[01:00\.00\] Almost a minute$/m, "59.999s must round to 01:00.00, not 00:60.00");
assert.ok(!lrcRes.content.includes("[Verse 1]"), "section tag should be omitted when lyric lines exist");

const srtRes = formatLyricsForExport(rawLrc, "srt", { durationSec: 100 });
assert.equal(srtRes.ext, "srt");
assert.equal(srtRes.mime, "application/x-subrip;charset=utf-8");
assert.match(srtRes.content, /^1\n00:00:01,000 --> 00:00:10,500\nHello world$/m);
assert.match(srtRes.content, /^3\n00:00:59,999 --> 00:01:05,999\nAlmost a minute$/m);
assert.match(srtRes.content, /^4\n00:01:20,000 --> 00:01:28,000\nAfter a gap$/m);

const vttRes = formatLyricsForExport(rawLrc, "vtt", { durationSec: 100 });
assert.equal(vttRes.ext, "vtt");
assert.equal(vttRes.mime, "text/vtt;charset=utf-8");
assert.ok(vttRes.content.startsWith("WEBVTT\n\n"));
assert.match(vttRes.content, /^00:00:01\.000 --> 00:00:10\.500\nHello world$/m);
assert.match(vttRes.content, /^00:00:59\.999 --> 00:01:05\.999\nAlmost a minute$/m);

const assRes = formatLyricsForExport(rawLrc, "ass", { title: "Demo\nSong", durationSec: 100 });
assert.equal(assRes.ext, "ass");
assert.match(assRes.content, /^Title: Demo Song$/m);
assert.match(assRes.content, /^\[Script Info\]/m);
assert.match(assRes.content, /^\[V4\+ Styles\]/m);
assert.match(assRes.content, /^\[Events\]/m);
assert.match(assRes.content, /^Dialogue: 0,0:00:01\.00,0:00:10\.50,Default,,0,0,0,,Hello world$/m);
assert.match(assRes.content, /^Dialogue: 0,0:01:00\.00,0:01:06\.00,Default,,0,0,0,,Almost a minute$/m);

const txtRes = formatLyricsForExport(
  "[ti:Title]\n[00:01.00]<00:01.00>Line one\n\n\n[00:05.00]Line two\n",
  "txt"
);
assert.equal(txtRes.ext, "txt");
assert.equal(txtRes.content, "Line one\n\nLine two");

const txtStripTags = formatLyricsForExport(
  "[Intro]\n\n[Verse 1]\nLine one\n[Chorus]\nLine two",
  "txt"
);
assert.equal(txtStripTags.content, "Line one\n\nLine two", "txt export must strip section tags");

const plainLrcStripTags = formatLyricsForExport(
  "[Intro]\n\n[Verse 1]\nLine one\n[Chorus]\nLine two",
  "lrc",
  { durationSec: 20 }
);
assert.ok(!plainLrcStripTags.content.includes("[Intro]"), "lrc export must strip [Intro]");
assert.ok(!plainLrcStripTags.content.includes("[Verse 1]"), "lrc export must strip [Verse 1]");
assert.ok(!plainLrcStripTags.content.includes("[Chorus]"), "lrc export must strip [Chorus]");

const jsonRes = formatLyricsForExport(rawLrc, "json", {
  title: "T",
  artist: "A",
  album: "B",
  durationSec: 100,
});
assert.equal(jsonRes.ext, "json");
assert.equal(jsonRes.mime, "application/json;charset=utf-8");
const parsedJson = JSON.parse(jsonRes.content);
assert.equal(parsedJson.format, "acemusic-lyrics");
assert.equal(parsedJson.title, "T");
assert.equal(parsedJson.artist, "A");
assert.equal(parsedJson.album, "B");
assert.equal(parsedJson.lines.length, 4);
assert.deepEqual(parsedJson.lines[0], { start: 1, end: 10.5, text: "Hello world" });

// Plain text auto-timing
const plainRes = formatLyricsForExport("First line\nSecond line\nThird line", "srt", { durationSec: 30 });
assert.match(plainRes.content, /^1\n00:00:00,900 --> /m);
assert.match(plainRes.content, /Third line$/m);

// Explicit calibrated timeline overrides raw text parsing
const timelineRes = formatLyricsForExport("ignored text", "lrc", {
  timeline: [
    { time: 2.5, text: "[Intro]", isTag: true },
    { time: 5.25, text: "Calibrated line", isTag: false },
  ],
  durationSec: 20,
});
assert.equal(timelineRes.content, "[00:05.25] Calibrated line");

// Unsupported format falls back to lrc
const fallbackRes = formatLyricsForExport("[00:02.00]Hi", "xyz");
assert.equal(fallbackRes.ext, "lrc");
assert.equal(fallbackRes.content, "[00:02.00] Hi");

console.log("test_lyrics_export.mjs passed");
