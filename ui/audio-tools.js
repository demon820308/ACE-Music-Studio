import { $, fmtTime, SVG_PAUSE, SVG_PLAY, audio, showError, openModal, api, closeAllModals, onModalClose, state, triggerDownload } from "/core.js";
import { t } from "/i18n.js";
import { uploadAudioFile, setMode, renderRefCardVisuals, syncInspireHint, runStudioTask } from "/composer.js";
import { openStudioTracks } from "/studio-tracks.js";

const stemsAudio = new Audio();
const stemsState = { song: null, mode: "vocals_inst", stems: [], activeTrack: "full", bars: [] };

export function makeWaveBars(seedStr, count = 110) {
  let h = 2166136261;
  for (let i = 0; i < seedStr.length; i++) h = Math.imul(h ^ seedStr.charCodeAt(i), 16777619);
  const bars = [];
  for (let i = 0; i < count; i++) {
    h = Math.imul(h ^ (i + 1), 16777619);
    const v = ((h >>> 0) % 1000) / 1000;
    bars.push(0.14 + 0.82 * Math.pow(v, 0.85));
  }
  return bars;
}

function drawStemsWaveform() {
  const canvas = $("stems-waveform");
  if (!canvas) return;
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth || 640;
  const h = canvas.clientHeight || 52;
  if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
    canvas.width = w * dpr;
    canvas.height = h * dpr;
  }
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  const bars = stemsState.bars;
  if (!bars.length) return;
  const dur = stemsAudio.duration || stemsState.song?.seconds || 0;
  const ratio = stemsState.activeTrack === "full" && dur > 0 ? Math.min(1, stemsAudio.currentTime / dur) : 0;
  const step = w / bars.length;
  const bw = Math.max(2, step * 0.48);
  for (let i = 0; i < bars.length; i++) {
    const bh = Math.max(4, bars[i] * (h - 6));
    const x = i * step + (step - bw) / 2;
    const y = (h - bh) / 2;
    ctx.fillStyle = (i / bars.length) <= ratio ? "#ffffff" : "rgba(255,255,255,0.28)";
    ctx.fillRect(x, y, bw, bh);
  }
}

function syncStemsPlayerUI() {
  const playing = !stemsAudio.paused && !stemsAudio.ended;
  $("btn-stems-play").innerHTML = playing ? SVG_PAUSE : SVG_PLAY;
  const total = Number.isFinite(stemsAudio.duration) && stemsAudio.duration > 0
    ? stemsAudio.duration
    : (stemsState.song?.seconds || 0);
  $("stems-time").textContent = `${fmtTime(stemsAudio.currentTime || 0)} / ${fmtTime(total)}`;
  drawStemsWaveform();
  if (stemsState.activeTrack !== "full" && total > 0) {
    const activeFill = document.querySelector(`.stem-row[data-stem="${stemsState.activeTrack}"] .stem-row-bar-fill`);
    if (activeFill) activeFill.style.width = `${Math.min(100, (stemsAudio.currentTime / total) * 100)}%`;
  }
}

function playStemsSource(trackKey, url) {
  if (stemsState.activeTrack === trackKey && stemsAudio.src) {
    if (stemsAudio.paused) stemsAudio.play().catch(() => {});
    else stemsAudio.pause();
    return;
  }
  if (!audio.paused) audio.pause();
  stemsState.activeTrack = trackKey;
  stemsAudio.src = url;
  stemsAudio.currentTime = 0;
  stemsAudio.play().catch((err) => showError(err.message));
  renderStemsTracks();
}

function renderStemsTracks() {
  const list = $("stems-tracks");
  const hasStems = stemsState.stems.length > 0;
  $("stems-preview-card").hidden = hasStems;
  list.hidden = !hasStems;
  if (!hasStems) {
    drawStemsWaveform();
    return;
  }
  const allowed = stemsState.mode === "vocals_inst"
    ? new Set(["vocals", "instrumental"])
    : new Set(["vocals", "drums", "bass", "other"]);
  const filtered = stemsState.stems.filter((st) => allowed.has(st.id));
  list.replaceChildren();
  const sid = stemsState.song?.id;
  for (const st of filtered) {
    const url = `/api/studio/stems/${sid}/${st.id}`;
    const isThis = stemsState.activeTrack === st.id && !stemsAudio.paused && !stemsAudio.ended;
    const row = document.createElement("div");
    row.className = "stem-row";
    row.dataset.stem = st.id;

    const name = document.createElement("span");
    name.className = "stem-row-name";
    name.textContent = st.label;

    const bar = document.createElement("div");
    bar.className = "stem-row-bar";
    const fill = document.createElement("div");
    fill.className = "stem-row-bar-fill";
    bar.append(fill);
    bar.onclick = (e) => {
      if (stemsState.activeTrack !== st.id) return playStemsSource(st.id, url);
      const r = bar.getBoundingClientRect();
      if (stemsAudio.duration > 0) stemsAudio.currentTime = ((e.clientX - r.left) / r.width) * stemsAudio.duration;
    };

    const acts = document.createElement("div");
    acts.className = "stem-row-actions";
    const playBtn = document.createElement("button");
    playBtn.type = "button";
    playBtn.className = "pill-btn sm";
    playBtn.innerHTML = isThis ? SVG_PAUSE : SVG_PLAY;
    playBtn.onclick = () => playStemsSource(st.id, url);

    const dlLink = document.createElement("a");
    const dlName = `${(stemsState.song?.title || sid)}-${st.label}.wav`;
    dlLink.className = "pill-btn sm";
    dlLink.href = url;
    dlLink.download = dlName;
    dlLink.textContent = "下载";
    dlLink.onclick = (e) => {
      e.preventDefault();
      triggerDownload(url, dlName);
    };
    acts.append(playBtn, dlLink);

    row.append(name, bar, acts);
    list.append(row);
  }
}

export async function openStemsModal(song) {
  if (!song?.id) return;
  stemsAudio.pause();
  stemsState.song = song;
  stemsState.mode = "vocals_inst";
  stemsState.stems = [];
  stemsState.activeTrack = "full";
  stemsState.bars = makeWaveBars(song.id);
  stemsAudio.src = `/api/sessions/${song.id}/mp3`;

  $("stems-cover").src = song.cover || `/api/sessions/${song.id}/cover`;
  $("stems-title").textContent = song.title || "未命名作品";
  $("stems-desc").textContent = song.caption || "";
  $("stems-status").hidden = true;
  $("btn-stems-extract").disabled = false;
  $("btn-stems-extract").textContent = "分轨";
  document.querySelectorAll("[data-stem-mode]").forEach((b) => {
    b.classList.toggle("active", b.dataset.stemMode === "vocals_inst");
  });

  renderStemsTracks();
  syncStemsPlayerUI();
  openModal("modal-stems");
  openStudioTracks(song);
  requestAnimationFrame(drawStemsWaveform);

  try {
    const res = await api(`/api/studio/stems/${song.id}`);
    if (stemsState.song?.id === song.id && Array.isArray(res?.stems) && res.stems.length) {
      stemsState.stems = res.stems;
      renderStemsTracks();
    }
  } catch { /* No cached stems yet */ }
}

document.querySelectorAll("[data-stem-mode]").forEach((btn) => {
  btn.onclick = () => {
    stemsState.mode = btn.dataset.stemMode;
    document.querySelectorAll("[data-stem-mode]").forEach((b) => b.classList.toggle("active", b === btn));
    renderStemsTracks();
  };
});

$("btn-stems-play").onclick = () => {
  const sid = stemsState.song?.id;
  if (!sid) return;
  if (!stemsAudio.src) stemsAudio.src = `/api/sessions/${sid}/mp3`;
  if (stemsAudio.paused) {
    if (!audio.paused) audio.pause();
    stemsAudio.play().catch((err) => showError(err.message));
  } else {
    stemsAudio.pause();
  }
};

$("stems-waveform").onclick = (e) => {
  const dur = stemsAudio.duration || stemsState.song?.seconds || 0;
  if (dur <= 0 || stemsState.activeTrack !== "full") return;
  const r = $("stems-waveform").getBoundingClientRect();
  stemsAudio.currentTime = Math.max(0, Math.min(dur, ((e.clientX - r.left) / r.width) * dur));
  syncStemsPlayerUI();
};

$("btn-stems-extract").onclick = async () => {
  const sid = stemsState.song?.id;
  if (!sid) return;
  const btn = $("btn-stems-extract");
  const stEl = $("stems-status");
  btn.disabled = true;
  btn.textContent = "分轨中...";
  stEl.hidden = false;
  stEl.textContent = "正在准备音轨分离...";
  try {
    const res = await runStudioTask("/api/studio/stems", { id: sid }, {
      fallbackLabel: "正在准备音轨分离...",
      onUpdate: (tk) => {
        if (stemsState.song?.id !== sid) return;
        const pct = tk.total > 0 && tk.current != null ? ` · ${Math.min(100, Math.floor((100 * tk.current) / tk.total))}%` : "";
        const eta = tk.etaText ? ` · ${tk.etaText}` : "";
        stEl.textContent = `${tk.label}${pct}${eta}`;
      },
    });
    if (stemsState.song?.id === sid && Array.isArray(res?.stems)) {
      stemsState.stems = res.stems;
      stEl.hidden = true;
      renderStemsTracks();
    }
  } catch (err) {
    stEl.textContent = t("audio.stemsFailed", { err: err.message });
  } finally {
    btn.disabled = false;
    btn.textContent = stemsState.stems.length ? "重新分轨" : "分轨";
  }
};

stemsAudio.addEventListener("timeupdate", syncStemsPlayerUI);
stemsAudio.addEventListener("loadedmetadata", syncStemsPlayerUI);
stemsAudio.addEventListener("play", () => { syncStemsPlayerUI(); renderStemsTracks(); });
stemsAudio.addEventListener("pause", () => { syncStemsPlayerUI(); renderStemsTracks(); });
stemsAudio.addEventListener("ended", () => { syncStemsPlayerUI(); renderStemsTracks(); });

function initLedMeter(el, rows = 9) {
  if (!el || el.childElementCount) return;
  for (let i = 0; i < rows * 2; i++) {
    const cell = document.createElement("span");
    cell.className = "led-cell";
    el.appendChild(cell);
  }
}
function updateLedMeter(el, level01) {
  if (!el) return;
  initLedMeter(el);
  const cells = el.children;
  const rows = Math.floor(cells.length / 2);
  const lit = Math.round(Math.max(0, Math.min(1, level01)) * rows);
  for (let r = 0; r < rows; r++) {
    const fromBottom = rows - 1 - r;
    const on = fromBottom < lit;
    const peak = on && fromBottom >= rows - 2;
    for (let c = 0; c < 2; c++) {
      const cell = cells[r * 2 + c];
      cell.classList.toggle("on", on && !peak);
      cell.classList.toggle("peak", peak);
    }
  }
}

// --- Studio Microphone Recording Modal (Online parity) ---
const recState = {
  recorder: null, stream: null, chunks: [], blob: null, timer: null, startedAt: 0,
  audioCtx: null, analyser: null, monitorGain: null, monitorOn: false, rafId: null,
};

function stopRecorderStream() {
  if (recState.timer) { clearInterval(recState.timer); recState.timer = null; }
  if (recState.rafId) { cancelAnimationFrame(recState.rafId); recState.rafId = null; }
  if (recState.stream) { recState.stream.getTracks().forEach((t) => t.stop()); recState.stream = null; }
  if (recState.audioCtx) { recState.audioCtx.close().catch(() => {}); recState.audioCtx = null; }
  recState.analyser = null;
  recState.monitorGain = null;
  recState.recorder = null;
  $("btn-rec-toggle")?.classList.remove("recording");
  updateLedMeter($("rec-meter-l"), 0);
  updateLedMeter($("rec-meter-r"), 0);
}

async function populateMicDevices() {
  const sel = $("rec-device-select");
  if (!sel || !navigator.mediaDevices?.enumerateDevices) return;
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const mics = devices.filter((d) => d.kind === "audioinput");
    const prev = sel.value;
    sel.innerHTML = '<option value="">默认麦克风</option>';
    mics.forEach((d, i) => {
      const opt = document.createElement("option");
      opt.value = d.deviceId;
      opt.textContent = d.label || t("audio.micInput", { n: i + 1 });
      sel.appendChild(opt);
    });
    if (prev && mics.some((m) => m.deviceId === prev)) sel.value = prev;
  } catch { /* ignore */ }
}

function resetRecordModalUI() {
  stopRecorderStream();
  recState.blob = null;
  recState.chunks = [];
  $("record-timer").hidden = true;
  $("record-timer").textContent = "00:00";
  $("record-status").hidden = false;
  $("record-status").innerHTML = '按 <kbd class="kbd-tag">R</kbd> 开始';
  $("record-preview").hidden = true;
  $("record-preview").src = "";
  $("btn-rec-use").hidden = true;
  initLedMeter($("rec-meter-l"));
  initLedMeter($("rec-meter-r"));
}

export function openRecordModal() {
  resetRecordModalUI();
  openModal("modal-record");
  populateMicDevices();
}

async function toggleMicRecording() {
  if (recState.recorder && recState.recorder.state === "recording") {
    recState.recorder.stop();
    return;
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    $("record-status").textContent = "当前环境不支持麦克风录音";
    return;
  }
  try {
    const devId = $("rec-device-select")?.value;
    const constraints = {
      audio: devId ? { deviceId: { exact: devId }, echoCancellation: false } : { echoCancellation: false },
    };
    const stream = await navigator.mediaDevices.getUserMedia(constraints);
    populateMicDevices();
    recState.stream = stream;
    recState.chunks = [];
    recState.blob = null;

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (AudioCtx) {
      const ctx = new AudioCtx();
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      const gain = ctx.createGain();
      gain.gain.value = recState.monitorOn ? 0.85 : 0;
      src.connect(analyser);
      src.connect(gain);
      gain.connect(ctx.destination);
      recState.audioCtx = ctx;
      recState.analyser = analyser;
      recState.monitorGain = gain;
      const buf = new Uint8Array(analyser.frequencyBinCount);
      const tickMeter = () => {
        if (!recState.analyser) return;
        recState.analyser.getByteTimeDomainData(buf);
        let sum = 0;
        for (let i = 0; i < buf.length; i++) {
          const v = (buf[i] - 128) / 128;
          sum += v * v;
        }
        const rms = Math.min(1, Math.sqrt(sum / buf.length) * 3.4);
        updateLedMeter($("rec-meter-l"), rms);
        updateLedMeter($("rec-meter-r"), rms * 0.94);
        recState.rafId = requestAnimationFrame(tickMeter);
      };
      recState.rafId = requestAnimationFrame(tickMeter);
    }

    const mime = MediaRecorder.isTypeSupported("audio/webm;codecs=opus") ? "audio/webm;codecs=opus" : "";
    const mr = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
    recState.recorder = mr;
    mr.ondataavailable = (ev) => { if (ev.data?.size) recState.chunks.push(ev.data); };
    mr.onstop = () => {
      stopRecorderStream();
      recState.blob = new Blob(recState.chunks, { type: mr.mimeType || "audio/webm" });
      $("record-preview").src = URL.createObjectURL(recState.blob);
      $("record-preview").hidden = false;
      $("btn-rec-use").hidden = false;
      $("record-status").hidden = false;
      $("record-status").textContent = "录音完成，可试听或直接用于翻唱";
    };
    mr.start();
    recState.startedAt = Date.now();
    $("record-preview").hidden = true;
    $("btn-rec-use").hidden = true;
    $("record-status").hidden = true;
    $("record-timer").hidden = false;
    $("btn-rec-toggle")?.classList.add("recording");
    recState.timer = setInterval(() => {
      const sec = Math.floor((Date.now() - recState.startedAt) / 1000);
      $("record-timer").textContent = `${String(Math.floor(sec / 60)).padStart(2, "0")}:${String(sec % 60).padStart(2, "0")}`;
    }, 200);
  } catch (err) {
    $("record-status").hidden = false;
    $("record-status").textContent = t("audio.micOpenFailed", { err: err.message });
  }
}

if ($("quick-record")) $("quick-record").onclick = openRecordModal;
if ($("btn-rec-toggle")) $("btn-rec-toggle").onclick = toggleMicRecording;
if ($("btn-rec-reset")) $("btn-rec-reset").onclick = resetRecordModalUI;
if ($("btn-rec-monitor")) {
  $("btn-rec-monitor").onclick = () => {
    recState.monitorOn = !recState.monitorOn;
    $("btn-rec-monitor").classList.toggle("active", recState.monitorOn);
    if (recState.monitorGain) recState.monitorGain.gain.value = recState.monitorOn ? 0.85 : 0;
  };
}
if ($("btn-rec-use")) {
  $("btn-rec-use").onclick = async () => {
    if (!recState.blob) return;
    const ext = (recState.blob.type || "").includes("ogg") ? "ogg" : "webm";
    const file = new File([recState.blob], `录音灵感-${Date.now()}.${ext}`, { type: recState.blob.type || "audio/webm" });
    closeAllModals();
    await uploadAudioFile(file, true);
  };
}

// --- Lightweight Virtual Keyboard & MIDI Recorder Modal ---
const KB_KEY_SEMI = { a: 0, w: 1, s: 2, e: 3, d: 4, f: 5, t: 6, g: 7, y: 8, h: 9, u: 10, j: 11, k: 12, o: 13, l: 14, p: 15, ";": 16 };
const kbRecState = {
  octave: 4, isRecording: false, startedAt: 0, timer: null,
  notes: [], activeOsc: new Map(), activeRec: new Map(), audioCtx: null, midiReady: false,
};

export function ensureKbAudio() {
  if (!kbRecState.audioCtx) {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (AudioCtx) kbRecState.audioCtx = new AudioCtx();
  }
  if (kbRecState.audioCtx?.state === "suspended") kbRecState.audioCtx.resume().catch(() => {});
  return kbRecState.audioCtx;
}

export function kbMidiToAbc(midi) {
  const names = ["C", "^C", "D", "^D", "E", "F", "^F", "G", "^G", "A", "^A", "B"];
  const oct = Math.floor(midi / 12) - 1;
  const n = names[((midi % 12) + 12) % 12];
  if (oct === 4) return n;
  if (oct === 5) return n.toLowerCase();
  if (oct > 5) return n.toLowerCase() + "'".repeat(oct - 5);
  return n + ",".repeat(4 - oct);
}

function kbNotesToAbc(notes) {
  if (!notes.length) return "";
  const sorted = [...notes].sort((a, b) => a.startMs - b.startMs);
  const eighthMs = 250;
  let cursor = 0;
  const tokens = [];
  for (const n of sorted) {
    const startStep = Math.round(n.startMs / eighthMs);
    if (startStep > cursor) {
      const rest = Math.min(16, startStep - cursor);
      tokens.push(rest === 1 ? "z" : `z${rest}`);
      cursor += rest;
    }
    const durSteps = Math.max(1, Math.min(16, Math.round(n.durMs / eighthMs)));
    tokens.push(`${kbMidiToAbc(n.midi)}${durSteps === 1 ? "" : durSteps}`);
    cursor += durSteps;
  }
  const bars = [];
  for (let i = 0; i < tokens.length; i += 8) bars.push(tokens.slice(i, i + 8).join(" "));
  return `X:1\nT:键盘弹奏灵感\nM:4/4\nL:1/8\nQ:1/4=120\nK:C\n${bars.join(" | ")} |]`;
}

function kbNoteOn(midi, keyChar = null) {
  if (midi < 24 || midi > 108 || kbRecState.activeOsc.has(midi)) return;
  const ctx = ensureKbAudio();
  if (ctx) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.value = 440 * Math.pow(2, (midi - 69) / 12);
    gain.gain.setValueAtTime(0.001, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.18, ctx.currentTime + 0.015);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    kbRecState.activeOsc.set(midi, { osc, gain });
  }
  if (keyChar) {
    document.querySelector(`.kb-piano-wrap [data-kb-key="${keyChar}"]`)?.classList.add("active");
  }
  updateLedMeter($("kb-meter-l"), 0.72);
  updateLedMeter($("kb-meter-r"), 0.68);
  if (kbRecState.isRecording) {
    kbRecState.activeRec.set(midi, { midi, startMs: Date.now() - kbRecState.startedAt });
  }
}

function kbNoteOff(midi, keyChar = null) {
  const voice = kbRecState.activeOsc.get(midi);
  if (voice && kbRecState.audioCtx) {
    const t = kbRecState.audioCtx.currentTime;
    voice.gain.gain.cancelScheduledValues(t);
    voice.gain.gain.setValueAtTime(Math.max(0.001, voice.gain.gain.value), t);
    voice.gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.08);
    voice.osc.stop(t + 0.09);
    kbRecState.activeOsc.delete(midi);
  }
  if (keyChar) {
    document.querySelector(`.kb-piano-wrap [data-kb-key="${keyChar}"]`)?.classList.remove("active");
  }
  if (!kbRecState.activeOsc.size) {
    updateLedMeter($("kb-meter-l"), 0);
    updateLedMeter($("kb-meter-r"), 0);
  }
  if (kbRecState.isRecording && kbRecState.activeRec.has(midi)) {
    const rec = kbRecState.activeRec.get(midi);
    kbRecState.activeRec.delete(midi);
    kbRecState.notes.push({ midi: rec.midi, startMs: rec.startMs, durMs: Math.max(120, (Date.now() - kbRecState.startedAt) - rec.startMs) });
    if ($("kb-rec-notes-info")) $("kb-rec-notes-info").textContent = t("audio.recordedNotes", { n: kbRecState.notes.length });
  }
}

function stopKbRecorder() {
  if (kbRecState.timer) { clearInterval(kbRecState.timer); kbRecState.timer = null; }
  for (const midi of [...kbRecState.activeOsc.keys()]) kbNoteOff(midi);
  kbRecState.isRecording = false;
  $("btn-kb-rec")?.classList.remove("recording");
  updateLedMeter($("kb-meter-l"), 0);
  updateLedMeter($("kb-meter-r"), 0);
}

function resetKbModalUI() {
  stopKbRecorder();
  kbRecState.notes = [];
  kbRecState.activeRec.clear();
  $("kb-rec-timer").hidden = true;
  $("kb-rec-timer").textContent = "00:00";
  $("kb-rec-status").hidden = false;
  $("kb-rec-status").innerHTML = '按 <kbd class="kbd-tag">R</kbd> 开始';
  $("kb-rec-notes-info").textContent = "支持电脑键盘弹奏或连接 MIDI 键盘";
  $("btn-kb-play").hidden = true;
  $("btn-kb-use").hidden = true;
  initLedMeter($("kb-meter-l"));
  initLedMeter($("kb-meter-r"));
}

async function initKbWebMidi() {
  if (kbRecState.midiReady || !navigator.requestMIDIAccess) return;
  try {
    const access = await navigator.requestMIDIAccess();
    kbRecState.midiReady = true;
    const bind = () => {
      const inputs = Array.from(access.inputs.values());
      $("kb-midi-status").textContent = inputs.length ? `MIDI: ${inputs[0].name}` : "未找到 MIDI 设备";
      inputs.forEach((inp) => {
        inp.onmidimessage = (msg) => {
          if (!$("modal-keyboard-record")?.classList.contains("open")) return;
          const [st, d1, d2] = msg.data;
          const cmd = st & 0xf0;
          if (cmd === 0x90 && d2 > 0) kbNoteOn(d1);
          else if (cmd === 0x80 || (cmd === 0x90 && d2 === 0)) kbNoteOff(d1);
        };
      });
    };
    bind();
    access.onstatechange = bind;
  } catch { /* ignore */ }
}

export function openKeyboardModal() {
  resetKbModalUI();
  $("kb-oct-val").textContent = String(kbRecState.octave);
  openModal("modal-keyboard-record");
  initKbWebMidi();
}

function toggleKbRecording() {
  if (kbRecState.isRecording) {
    for (const midi of [...kbRecState.activeRec.keys()]) kbNoteOff(midi);
    stopKbRecorder();
    $("kb-rec-status").hidden = false;
    $("kb-rec-status").textContent = kbRecState.notes.length ? "录制完成，可试听或直接生成灵感" : "未录到音符，请弹奏后再试";
    $("btn-kb-play").hidden = !kbRecState.notes.length;
    $("btn-kb-use").hidden = !kbRecState.notes.length;
    return;
  }
  kbRecState.notes = [];
  kbRecState.activeRec.clear();
  kbRecState.isRecording = true;
  kbRecState.startedAt = Date.now();
  $("kb-rec-status").hidden = true;
  $("kb-rec-timer").hidden = false;
  $("btn-kb-play").hidden = true;
  $("btn-kb-use").hidden = true;
  $("kb-rec-notes-info").textContent = "正在录制，请用键盘或 MIDI 弹奏...";
  $("btn-kb-rec")?.classList.add("recording");
  kbRecState.timer = setInterval(() => {
    const sec = Math.floor((Date.now() - kbRecState.startedAt) / 1000);
    $("kb-rec-timer").textContent = `${String(Math.floor(sec / 60)).padStart(2, "0")}:${String(sec % 60).padStart(2, "0")}`;
  }, 200);
}

$("kb-oct-down").onclick = () => {
  kbRecState.octave = Math.max(2, kbRecState.octave - 1);
  $("kb-oct-val").textContent = String(kbRecState.octave);
};
$("kb-oct-up").onclick = () => {
  kbRecState.octave = Math.min(6, kbRecState.octave + 1);
  $("kb-oct-val").textContent = String(kbRecState.octave);
};
$("btn-kb-rec").onclick = toggleKbRecording;
$("btn-kb-reset").onclick = resetKbModalUI;
$("btn-kb-play").onclick = () => {
  if (!kbRecState.notes.length) return;
  const ctx = ensureKbAudio();
  if (!ctx) return;
  const t0 = ctx.currentTime + 0.04;
  for (const n of kbRecState.notes) {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.value = 440 * Math.pow(2, (n.midi - 69) / 12);
    const s = t0 + n.startMs / 1000;
    const d = Math.max(0.08, n.durMs / 1000);
    g.gain.setValueAtTime(0.001, s);
    g.gain.exponentialRampToValueAtTime(0.16, s + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, s + d);
    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(s);
    osc.stop(s + d + 0.02);
  }
};
$("btn-kb-use").onclick = () => {
  const abc = kbNotesToAbc(kbRecState.notes);
  if (!abc) return;
  const durSec = Math.max(4, Math.ceil((Math.max(...kbRecState.notes.map((n) => n.startMs + n.durMs)) || 4000) / 1000));
  closeAllModals();
  setMode("cover");
  state.reference = {
    id: `kb-${Date.now()}`,
    title: "键盘弹奏灵感",
    abc,
    seconds: durSec,
    status: "ready",
    direct: false,
  };
  $("cover-section").hidden = false;
  $("cover-dropzone").hidden = true;
  $("ref-active").hidden = false;
  $("ref-title").textContent = state.reference.title;
  $("ref-status").textContent = t("audio.kbMelodyReady", { n: kbRecState.notes.length, sec: durSec });
  $("ref-shift-row").hidden = false;
  renderRefCardVisuals(state.reference);
  if ($("inspire-prompt") && !$("inspire-prompt").value.trim()) {
    $("inspire-prompt").value = "把我录下的灵感发展成一首完整的歌。";
    syncInspireHint();
  }
};

document.querySelectorAll("#kb-piano-wrap [data-kb-key]").forEach((btn) => {
  const key = btn.dataset.kbKey;
  const semi = Number(btn.dataset.semi);
  btn.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    kbNoteOn((kbRecState.octave + 1) * 12 + semi, key);
  });
  const off = () => kbNoteOff((kbRecState.octave + 1) * 12 + semi, key);
  btn.addEventListener("pointerup", off);
  btn.addEventListener("pointerleave", off);
});
document.querySelectorAll("#kb-piano-wrap [data-kb-shift]").forEach((btn) => {
  btn.onclick = () => {
    kbRecState.octave = Math.max(2, Math.min(6, kbRecState.octave + Number(btn.dataset.kbShift)));
    $("kb-oct-val").textContent = String(kbRecState.octave);
  };
});

document.addEventListener("keydown", (e) => {
  if (e.target && ["INPUT", "TEXTAREA", "SELECT"].includes(e.target.tagName)) return;
  const recOpen = $("modal-record")?.classList.contains("open");
  const kbOpen = $("modal-keyboard-record")?.classList.contains("open");
  if (!recOpen && !kbOpen) return;
  const k = e.key.toLowerCase();
  if (k === "r" && !e.repeat) {
    e.preventDefault();
    if (recOpen) toggleMicRecording();
    else if (kbOpen) toggleKbRecording();
    return;
  }
  if (!kbOpen || e.repeat) return;
  if (k === "z") { $("kb-oct-down").click(); return; }
  if (k === "x") { $("kb-oct-up").click(); return; }
  if (k in KB_KEY_SEMI) {
    e.preventDefault();
    kbNoteOn((kbRecState.octave + 1) * 12 + KB_KEY_SEMI[k], k);
  }
});
document.addEventListener("keyup", (e) => {
  if (!$("modal-keyboard-record")?.classList.contains("open")) return;
  const k = e.key.toLowerCase();
  if (k in KB_KEY_SEMI) kbNoteOff((kbRecState.octave + 1) * 12 + KB_KEY_SEMI[k], k);
});

// Full LLM Multi-Profile Settings Controller (YoYo-Local-For-Muse parity)

onModalClose(() => { stemsAudio.pause(); stopRecorderStream(); stopKbRecorder(); });
