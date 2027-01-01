import { state, api, $, activeModel, fmtShortDate, fmtTime, audio, toast, showError, SVG_PLAY, SVG_LOADING, SVG_PAUSE, SVG_MUTE, SVG_VOL, SVG_LOCK, SVG_UNLOCK, showDialog, triggerDownload, openModal, closeModal } from "/core.js";
import { t } from "/i18n.js";
import { renderLibrary, loadLibrary, filteredSessions, openSongContextMenu, getSongAlbumIds, toggleSongInAlbum, createAlbumWithSong, buildLineageIndex, setFamilyFilter } from "/library.js";
import { syncRetakeVisibility, switchModelTo } from "/settings.js";
import { setReference, setMode, setSeedMode, syncStyleChips, setRunningUI, pollEvents, runStudioTask, startRemixReference, setSingerRef, setStyleRef } from "/composer.js";
import { getReferenceCapabilities } from "/ref-controls.js";
import { openStemsModal, openEvidenceModal } from "/audio-tools.js";
import { openRetakeWorkspace } from "/retake-studio.js";
import { refreshDetailPlanCodes, inferDurationMode, setDurationMode } from "/studio-creative.js";
import { formatLyricsForExport } from "/lyrics-format.js";

async function copyWithFeedback(btn, text) {
  let ok = false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      ok = true;
    } else {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.append(ta);
      ta.select();
      ok = document.execCommand("copy");
      ta.remove();
    }
  } catch {
    ok = false;
  }
  if (!ok || !btn) return;
  if (!btn.dataset.origHtml) btn.dataset.origHtml = btn.innerHTML;
  clearTimeout(btn._copyTimer);
  btn.classList.add("copied");
  btn.textContent = t("ui.j079");
  btn._copyTimer = setTimeout(() => {
    btn.classList.remove("copied");
    if (btn.dataset.origHtml) {
      btn.innerHTML = btn.dataset.origHtml;
      delete btn.dataset.origHtml;
    }
  }, 1400);
}

export async function openDetail(id, autoplay = false) {
  if (state.detailLyrics.sessionId !== id) state.heroMode = null;
  state.activeId = id;
  renderLibrary();
  try {
    const detail = await api(`/api/sessions/${id}`);
    state.activeDetail = detail;
    syncRetakeVisibility();
    const song = detail.song || {};
    const opts = detail.options || {};
    $("detail-panel").classList.add("open");
    $("detail-cover").src = `/api/sessions/${id}/cover?v=${Date.now()}`;
    $("detail-cover").style.visibility = "visible";
    $("detail-title").value = song.title || "未命名作品";

    $("detail-like").classList.toggle("active", (song.rating || 0) > 0);
    $("detail-dislike").classList.toggle("active", (song.rating || 0) < 0);
    $("bar-like").classList.toggle("active", (song.rating || 0) > 0);
    $("bar-dislike").classList.toggle("active", (song.rating || 0) < 0);
    const locked = Boolean(song.locked);
    syncLockBtn($("detail-lock"), locked);
    syncLockBtn($("bar-lock"), locked);
    if ($("btn-detail-delete")) {
      $("btn-detail-delete").disabled = locked;
      $("btn-detail-delete").title = locked ? t("song.lockedDeleteBlocked") : "";
    }
    if ($("detail-workspace")) $("detail-workspace").value = song.workspace || "default";

    const src = opts.repaired_from ? "重绘" : (opts.upload ? "上传" : (opts.score ? "翻唱" : "灵感"));
    const dateStr = fmtShortDate(song.updated || detail.updated);
    const meta = [
      src,
      song.seconds ? fmtTime(song.seconds) : null,
      dateStr,
      opts.bpm ? `${opts.bpm} BPM` : null,
      opts.keyscale || null,
      opts.seed != null && opts.seed !== "" ? `Seed ${opts.seed}` : null,
    ].filter(Boolean);
    $("detail-meta").textContent = meta.join(" · ");

    const refId = opts.reference_id || song.reference_id;
    const hasRef = Boolean(refId || opts.reference_title || opts.score);
    $("detail-ref-block").hidden = !hasRef;
    if (hasRef) {
      const refSong = refId ? state.sessions.find((x) => x.id === refId) : null;
      $("detail-ref-title").textContent = opts.reference_title || refSong?.title || "参考音频 / 乐谱";
      $("detail-ref-cover").src = refId ? `/api/sessions/${refId}/cover` : "/logo.jpg";
      $("detail-ref-cover").style.visibility = "visible";
      $("detail-ref-card").onclick = () => {
        if (refId) openDetail(refId, false);
        else $("btn-score-open").click();
      };
    }

    const coversBlock = $("detail-covers-block");
    const treeEl = $("detail-lineage-tree");
    if (coversBlock && treeEl) {
      const lineage = buildLineageIndex(state.sessions);
      const familyIds = lineage.byId.has(id) ? lineage.getFamilyIds(id) : new Set();
      if (familyIds.size > 1) {
        const rootId = lineage.getRootId(id);
        treeEl.replaceChildren();
        const visited = new Set();
        const appendNode = (nid, depth) => {
          if (!nid || visited.has(nid)) return;
          visited.add(nid);
          const nodeSong = lineage.byId.get(nid);
          if (!nodeSong) return;
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = `lineage-node${nid === id ? " is-current" : ""}`;
          btn.style.paddingLeft = `${8 + depth * 14}px`;
          if (depth > 0) {
            const br = document.createElement("span");
            br.className = "lineage-node-branch";
            br.textContent = "└";
            btn.append(br);
          }
          const lbl = document.createElement("span");
          lbl.className = "lineage-node-title";
          lbl.textContent = nodeSong.title || t("lib.untitled");
          btn.append(lbl);
          btn.onclick = () => { if (nid !== id) openDetail(nid, false); };
          treeEl.append(btn);
          for (const ch of lineage.childrenById.get(nid) || []) appendNode(ch, depth + 1);
        };
        appendNode(rootId, 0);
        const famBtn = $("btn-detail-family-filter");
        if (famBtn) famBtn.onclick = () => setFamilyFilter(rootId);
        coversBlock.hidden = false;
      } else {
        coversBlock.hidden = true;
      }
    }

    const planText = (opts.plan_caption || "").trim();
    $("detail-plan-block").hidden = !planText;
    $("detail-plan").textContent = planText;
    refreshDetailPlanCodes(id, detail);

    const cap = (opts.caption || "").trim();
    $("detail-caption-block").hidden = !cap;
    const capEl = $("detail-caption");
    capEl.textContent = cap;
    capEl.classList.remove("clamped");
    const toggleCap = $("toggle-caption");
    if (toggleCap) toggleCap.hidden = true;

    const rawLyrics = (opts.lyrics || "").trim();
    const effectiveLyrics = stripSectionTagsFromLrc((detail.studio_lrc || rawLyrics).trim());
    let currentLyrics = effectiveLyrics;
    $("detail-lyrics").textContent = formatLyricsForDisplay(currentLyrics) || "暂无歌词";
    const heroLyricsInput = $("detail-hero-lyrics-input");
    if (heroLyricsInput) heroLyricsInput.value = currentLyrics;
    const applySavedLyrics = async (text) => {
      const res = await api("/api/studio/save-lyrics", { id, lyrics: text });
      const saved = (res?.lyrics || "").trim();
      currentLyrics = saved;
      $("detail-lyrics").textContent = formatLyricsForDisplay(saved) || "暂无歌词";
      if (heroLyricsInput) heroLyricsInput.value = saved;
      saveLyricCal(id, { offset: 0, anchors: [] });
      state.heroMode = saved ? "lyrics" : "cover";
      renderDetailLyrics(id, saved, song.seconds || (state.playingId === id ? audio.duration : 0), song.title, cap || src);
      window.dispatchEvent(new CustomEvent("studio-lyrics-changed", { detail: { id, lyrics: saved, clearFia: true } }));
      toast(saved ? "歌词已保存，可点击“自动对齐”" : "已清空自定义歌词", "ok");
    };
    if ($("btn-hero-save-lyrics") && heroLyricsInput) {
      $("btn-hero-save-lyrics").onclick = async () => {
        try {
          await applySavedLyrics(heroLyricsInput.value);
        } catch (err) {
          toast(t("detail.saveFailed", { err: err.message || err }), "err");
        }
      };
    }
    if ($("btn-hero-import-lyrics") && $("file-import-lyrics")) {
      const fileInput = $("file-import-lyrics");
      $("btn-hero-import-lyrics").onclick = () => { fileInput.value = ""; fileInput.click(); };
      fileInput.onchange = async () => {
        const f = fileInput.files?.[0];
        if (!f) return;
        try {
          await applySavedLyrics(await f.text());
        } catch (err) {
          toast(t("detail.importFailed", { err: err.message || err }), "err");
        }
      };
    }
    const commentEl = $("detail-comment");
    const commentEditor = $("detail-comment-editor");
    const commentInput = $("detail-comment-input");
    if (commentEl && commentEditor && commentInput) {
      let currentComment = String(song.comment || "").trim();
      commentEl.textContent = currentComment || t("comment.empty");
      commentEl.hidden = false;
      commentEditor.hidden = true;
      $("btn-edit-comment").onclick = () => {
        commentInput.value = currentComment;
        commentEl.hidden = true;
        commentEditor.hidden = false;
        commentInput.focus();
      };
      $("btn-cancel-comment").onclick = () => {
        commentEditor.hidden = true;
        commentEl.hidden = false;
      };
      $("btn-save-comment").onclick = async () => {
        const nextComment = commentInput.value.trim();
        try {
          await api(`/api/sessions/${id}/song`, { comment: nextComment });
          currentComment = nextComment;
          song.comment = nextComment || undefined;
          const idx = state.sessions.findIndex((s) => s.id === id);
          if (idx >= 0) state.sessions[idx].comment = nextComment || undefined;
          commentEl.textContent = currentComment || t("comment.empty");
          commentEditor.hidden = true;
          commentEl.hidden = false;
          toast(t("comment.saved"), "ok");
        } catch (err) {
          toast(t("detail.saveFailed", { err: err.message || err }), "err");
        }
      };
    }

    renderDetailLyrics(id, effectiveLyrics, song.seconds || (state.playingId === id ? audio.duration : 0), song.title, cap || src);
    updateDownloadLink(id);

    renderDetailAlbums(id);
    renderDetailReleaseSummary(detail);

    // Stage Timeline & Trace log
    const evs = detail.events || [];
    const tlWrap = $("detail-timeline");
    tlWrap.replaceChildren();
    const timings = detail.metrics || detail.timings || {};
    const stageEntries = Object.entries(timings).filter(([, v]) => typeof v === "number" && v > 0);
    if (stageEntries.length) {
      const maxT = Math.max(...stageEntries.map(([, v]) => v), 0.1);
      for (const [k, v] of stageEntries) {
        const row = document.createElement("div");
        row.className = "tl-row";
        row.innerHTML = `<span>${k}</span><div class="tl-track"><div class="tl-bar" style="width:${Math.min(100, (v / maxT) * 100)}%"></div></div><span>${v.toFixed(1)}s</span>`;
        tlWrap.append(row);
      }
    }
    $("detail-trace").textContent = evs.length
      ? evs.map((e) => `[${e.event || "log"}] ${e.message || e.stage || JSON.stringify(e)}`).join("\n")
      : t("detail.statusLine", { status: detail.status || "—" });

    $("copy-plan").onclick = () => copyWithFeedback($("copy-plan"), planText);
    $("copy-caption").onclick = () => copyWithFeedback($("copy-caption"), cap);
    $("copy-lyrics").onclick = () => copyWithFeedback($("copy-lyrics"), currentLyrics || "暂无歌词");
    $("detail-share").onclick = () => {
      const text = [song.title || "未命名作品", cap, rawLyrics].filter(Boolean).join("\n\n");
      navigator.clipboard?.writeText(text);
    };
    $("detail-play").onclick = () => {
      if (state.playingId === id && audio.src) {
        if (audio.paused) playAudioSafe();
        else audio.pause();
      } else {
        playSession(id, song.title, cap || src);
      }
    };
    $("detail-cover-btn").onclick = () => setReference({ id, title: song.title, seconds: song.seconds }, "cover");
    const refCaps = getReferenceCapabilities(state.modelInfo);
    if ($("detail-remix-btn")) {
      $("detail-remix-btn").onclick = () => {
        $("detail-create-menu")?.classList.remove("open");
        startRemixReference({ id, title: song.title, seconds: song.seconds });
      };
    }
    if ($("detail-same-singer-btn")) {
      $("detail-same-singer-btn").hidden = !refCaps.voiceStyleRefs;
      $("detail-same-singer-btn").onclick = () => {
        $("detail-create-menu")?.classList.remove("open");
        setSingerRef({ id, title: song.title, seconds: song.seconds });
      };
    }
    if ($("detail-same-style-btn")) {
      $("detail-same-style-btn").hidden = !refCaps.voiceStyleRefs;
      $("detail-same-style-btn").onclick = () => {
        $("detail-create-menu")?.classList.remove("open");
        setStyleRef({ id, title: song.title, seconds: song.seconds });
      };
    }
    if ($("detail-custom-cover-btn")) {
      $("detail-custom-cover-btn").onclick = () => setReference({ id, title: song.title, seconds: song.seconds }, "create");
    }
    $("btn-detail-stems").onclick = () => {
      $("detail-create-menu")?.classList.remove("open");
      openStemsModal(song);
    };
    if ($("btn-song-evidence")) {
      $("btn-song-evidence").onclick = () => {
        $("detail-create-menu")?.classList.remove("open");
        openEvidenceModal({ id, title: song.title || "未命名作品", seconds: song.seconds });
      };
    }

    if (autoplay && ["complete", "paused"].includes(detail.status)) {
      playSession(id, song.title || "未命名作品", opts.caption || src);
    }
  } catch (err) {
    showError(err.message);
  }
}

$("detail-close").onclick = () => {
  $("detail-panel").classList.remove("open");
};

function updateDownloadLink(id) {
  const fmt = $("dl-format").value || "mp3";
  $("btn-download").href = `/api/sessions/${id}/${fmt}`;
}
$("btn-download").addEventListener("click", (e) => {
  e.preventDefault();
  if (!state.activeId) return;
  const fmt = $("dl-format").value || "mp3";
  const title = $("detail-title").value || state.activeDetail?.song?.title || "未命名作品";
  triggerDownload(`/api/sessions/${state.activeId}/${fmt}`, `${title}.${fmt}`);
});
$("dl-format").onchange = () => {
  if (state.activeId) updateDownloadLink(state.activeId);
};

// --- Scrolling Lyrics (Detail Hero) ---
export function loadLyricCal(id) {
  try {
    const raw = localStorage.getItem(`acemusic_lrc_cal_${id}`);
    const parsed = raw ? JSON.parse(raw) : null;
    return {
      offset: Number(parsed?.offset) || 0,
      anchors: Array.isArray(parsed?.anchors) ? parsed.anchors.filter((a) => Number.isInteger(a?.idx) && Number.isFinite(a?.time)) : [],
    };
  } catch {
    return { offset: 0, anchors: [] };
  }
}

export function saveLyricCal(id, cal) {
  try {
    if (!cal || (cal.offset === 0 && !cal.anchors?.length)) {
      localStorage.removeItem(`acemusic_lrc_cal_${id}`);
    } else {
      localStorage.setItem(`acemusic_lrc_cal_${id}`, JSON.stringify(cal));
    }
  } catch {}
}

function stripSectionTagsFromLrc(text) {
  const raw = String(text || "");
  const hasTs = /\[\d{1,2}:\d{2}(?:\.\d{1,3})?\]/.test(raw);
  if (!hasTs) return raw.trim();
  const lrcPrefixRe = /^(?:\[\d{1,2}:\d{2}(?:\.\d{1,3})?\]\s*)+/;
  const tagOnlyRe = /^\[[^\]]+\]$/;
  const out = [];
  for (const ln of raw.split(/\r?\n/)) {
    const s = ln.trim();
    if (!s) continue;
    const m = s.match(lrcPrefixRe);
    if (m) {
      const body = s.slice(m[0].length).trim();
      if (!body || tagOnlyRe.test(body)) continue;
      out.push(s);
    } else if (!tagOnlyRe.test(s)) {
      out.push(s);
    }
  }
  return out.join("\n").trim();
}

function formatLyricsForDisplay(raw) {
  const out = [];
  for (const line of String(raw || "").split(/\r?\n/)) {
    const clean = line.replace(/^\[\d{1,2}:\d{2}(?:\.\d{1,3})?\]\s*/, "").trimEnd();
    if (/^\[[^\]]+\]$/.test(clean.trim()) && out.length && out[out.length - 1] !== "") out.push("");
    out.push(clean);
  }
  return out.join("\n").trim();
}

export function parseLyricsTimeline(rawLyrics, durationSec, cal = null) {
  const lines = String(rawLyrics || "").split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  if (!lines.length) return [];

  const offset = Number(cal?.offset) || 0;
  const dur = durationSec > 0 ? durationSec : 180;
  const intro = Math.min(4, dur * 0.04);
  const outro = Math.min(4, dur * 0.04);
  const lrcRe = /^\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]\s*(.*)$/;
  const items = [];
  let hasAnyLrc = false;
  for (const line of lines) {
    const m = line.match(lrcRe);
    if (m) {
      const ms = m[3] ? Number(m[3].padEnd(3, "0")) / 1000 : 0;
      const text = (m[4] || "").trim();
      if (!text) continue;
      hasAnyLrc = true;
      const isTag = /^\[[^\]]+\]$/.test(text);
      items.push({
        time: Math.max(0, Number(m[1]) * 60 + Number(m[2]) + ms + offset),
        text,
        isTag,
        w: isTag ? 0.5 : Math.max(3, text.length + 3),
      });
    } else {
      const isTag = /^\[[^\]]+\]$/.test(line);
      items.push({ time: null, text: line, isTag, w: isTag ? 0.5 : Math.max(3, line.length + 3) });
    }
  }
  if (!items.length) return [];

  if (hasAnyLrc) {
    if (items.some((it) => it.time === null)) {
      const knots = [];
      if (items[0].time === null) knots.push({ idx: 0, time: 0 });
      items.forEach((it, idx) => {
        if (it.time !== null) knots.push({ idx, time: it.time });
      });
      if (items[items.length - 1].time === null) {
        const lastT = knots[knots.length - 1]?.time ?? 0;
        knots.push({ idx: items.length, time: Math.max(lastT + 1, dur - outro) });
      }
      for (let k = 0; k < knots.length - 1; k++) {
        const start = knots[k], end = knots[k + 1];
        if (end.idx - start.idx <= 1 && items[start.idx].time !== null) continue;
        let segW = 0;
        for (let i = start.idx; i < end.idx; i++) segW += items[i].w;
        segW = segW || 1;
        let acc = 0;
        const span = Math.max(0, end.time - start.time);
        for (let i = start.idx; i < end.idx; i++) {
          if (items[i].time === null) items[i].time = Math.max(0, start.time + (acc / segW) * span);
          acc += items[i].w;
        }
      }
    }
    return items
      .map((it) => ({ time: it.time, text: it.text, isTag: it.isTag, hasLrc: true }))
      .sort((a, b) => a.time - b.time);
  }

  // Piecewise interpolation across user-pinned anchors (or [0..dur] if none).
  const anchors = [...(cal?.anchors || [])]
    .filter((a) => a.idx >= 0 && a.idx < items.length)
    .sort((a, b) => a.idx - b.idx);

  const knots = [];
  if (!anchors.length || anchors[0].idx > 0) knots.push({ idx: 0, time: intro });
  for (const a of anchors) {
    if (knots.length && knots[knots.length - 1].idx === a.idx) knots[knots.length - 1] = a;
    else knots.push(a);
  }
  knots.push({ idx: items.length, time: Math.max(intro + 1, dur - outro) });

  const times = new Array(items.length).fill(0);
  for (let k = 0; k < knots.length - 1; k++) {
    const start = knots[k], end = knots[k + 1];
    let segW = 0;
    for (let i = start.idx; i < end.idx; i++) segW += items[i].w;
    segW = segW || 1;
    let acc = 0;
    const span = Math.max(0.5, end.time - start.time);
    for (let i = start.idx; i < end.idx; i++) {
      times[i] = Math.max(0, start.time + (acc / segW) * span + offset);
      acc += items[i].w;
    }
  }

  return items.map((it, i) => ({ time: times[i], text: it.text, isTag: it.isTag, hasLrc: false }));
}

function updateLyricBadge(cal, hasLrc) {
  const badge = $("detail-lyrics-badge");
  const resetBtn = $("btn-lyric-reset");
  const alignBtn = $("btn-lyric-align");
  if (alignBtn) {
    alignBtn.textContent = hasLrc ? "已对齐" : "自动对齐";
    alignBtn.classList.toggle("active", Boolean(hasLrc));
    alignBtn.title = hasLrc ? "已完成 LRC 对齐 · 点击可重新对齐" : "使用 MMS_FA 强制对齐歌词";
  }
  if (!badge) return;
  const off = cal?.offset ? ` ${cal.offset > 0 ? "+" : ""}${cal.offset.toFixed(1)}s` : "";
  const hasCal = Boolean(cal && (cal.offset !== 0 || cal.anchors?.length));
  if (resetBtn) resetBtn.hidden = !hasCal;
  if (hasLrc) {
    badge.textContent = `已对齐 · LRC${off}`;
    badge.title = `已完成 LRC 歌词对齐${off}`;
  } else if (cal?.anchors?.length) {
    badge.textContent = `已校准${off}`;
    badge.title = `已校准 (${cal.anchors.length} 锚点${off}) · 双击可再校`;
  } else {
    badge.textContent = off ? `智能估算${off}` : "智能估算 · 双击校准";
    badge.title = `智能估算${off} · 双击正在唱的句子校准`;
  }
}

function syncHeroMode() {
  const box = $("detail-cover-box");
  const card = $("detail-lyrics-card");
  const editor = $("detail-hero-editor");
  if (!box || !card) return;
  const hasLyrics = state.detailLyrics.sessionId === state.activeId && state.detailLyrics.lines.length > 0;
  const isPlayingThis = state.playingId === state.activeId && Boolean(audio.src);
  const mode = state.heroMode || (hasLyrics && isPlayingThis ? "lyrics" : "cover");
  box.classList.toggle("mode-cover", mode === "cover");
  box.classList.toggle("mode-lyrics", mode === "lyrics");
  box.classList.toggle("mode-edit", mode === "edit");
  card.hidden = mode !== "lyrics";
  if (editor) editor.hidden = mode !== "edit";
  document.querySelectorAll("#detail-hero-pills button[data-hmode]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.hmode === mode);
  });
  if (mode === "lyrics" && isPlayingThis) syncLyricScroll(audio.currentTime || 0, true);
}

if ($("detail-hero-pills")) {
  $("detail-hero-pills").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-hmode]");
    if (!btn) return;
    const hmode = btn.dataset.hmode;
    state.heroMode = hmode;
    if (hmode === "edit") {
      const input = $("detail-hero-lyrics-input");
      if (input) {
        input.value = state.detailLyrics.sessionId === state.activeId ? (state.detailLyrics.raw || "") : "";
        input.focus();
      }
    }
    syncHeroMode();
  });
}

(() => {
  const box = $("detail-cover-box");
  const handle = $("detail-lyrics-resize");
  const expandBtn = $("btn-lyric-expand");
  if (!box || !handle) return;
  const KEY = "acemusic_lrc_height";
  const MIN_H = 240;
  const maxHeight = () => Math.max(240, ($("detail-panel")?.clientHeight || window.innerHeight) - 230);

  const syncExpandBtn = (h) => {
    if (!expandBtn) return;
    const expanded = h > MIN_H + 24;
    expandBtn.classList.toggle("active", expanded);
    expandBtn.title = expanded ? "恢复默认高度" : "放大歌词";
  };

  const applyHeight = (h, persist = true) => {
    if (h == null || h <= MIN_H) {
      box.style.removeProperty("--lyric-box-height");
      if (persist) try { localStorage.removeItem(KEY); } catch {}
      syncExpandBtn(MIN_H);
    } else {
      const clamped = Math.round(Math.min(maxHeight(), Math.max(MIN_H, h)));
      box.style.setProperty("--lyric-box-height", `${clamped}px`);
      if (persist) try { localStorage.setItem(KEY, String(clamped)); } catch {}
      syncExpandBtn(clamped);
    }
  };

  const toggleExpand = () => {
    const cur = box.getBoundingClientRect().height;
    applyHeight(cur > MIN_H + 24 ? null : maxHeight());
    if (state.playingId === state.activeId) {
      setTimeout(() => syncLyricScroll(audio.currentTime || 0, true), 260);
    }
  };

  const saved = Number(localStorage.getItem(KEY));
  if (Number.isFinite(saved) && saved >= MIN_H) applyHeight(saved, false);

  if (expandBtn) expandBtn.onclick = toggleExpand;

  let drag = null;
  handle.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    e.preventDefault();
    handle.setPointerCapture(e.pointerId);
    const h = box.getBoundingClientRect().height;
    drag = { id: e.pointerId, startY: e.clientY, startH: h, curH: h, moved: false };
  });
  handle.addEventListener("pointermove", (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    if (!drag.moved && Math.abs(e.clientY - drag.startY) > 4) {
      drag.moved = true;
      box.classList.add("resizing");
    }
    if (!drag.moved) return;
    drag.curH = Math.round(Math.min(maxHeight(), Math.max(MIN_H, drag.startH + (e.clientY - drag.startY))));
    applyHeight(drag.curH, false);
  });
  const endDrag = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const { moved, curH } = drag;
    drag = null;
    box.classList.remove("resizing");
    if (!moved) {
      toggleExpand();
      return;
    }
    applyHeight(curH, true);
    if (state.playingId === state.activeId) syncLyricScroll(audio.currentTime || 0, true);
  };
  handle.addEventListener("pointerup", endDrag);
  handle.addEventListener("pointercancel", endDrag);
})();

export function autoAlignDetailLyrics(id) {
  const dl = state.detailLyrics;
  if (dl.sessionId !== id || !dl.lines.length || dl.lines[0]?.hasLrc || dl.lines.every((l) => l.isTag)) return;
  const alignBtn = $("btn-lyric-align");
  if (!alignBtn || alignBtn.disabled) return;
  alignBtn.click();
}

function renderDetailLyrics(id, rawLyrics, durationSec, title, sub) {
  const card = $("detail-lyrics-card");
  const box = $("detail-lyrics-scroll");
  const track = $("detail-lyrics-track");
  if (!card || !box || !track) return;

  if (state.detailLyrics.sessionId !== id) state.heroMode = null;
  const cal = loadLyricCal(id);
  const parsed = parseLyricsTimeline(rawLyrics, durationSec, cal);
  state.detailLyrics = { sessionId: id, raw: rawLyrics, duration: durationSec || 0, lines: parsed, activeIdx: -1, cal };
  track.replaceChildren();
  if (!parsed.length) {
    const empty = document.createElement("div");
    empty.className = "detail-lyrics-line muted";
    empty.textContent = t("ui.j125");
    track.append(empty);
    syncHeroMode();
    return;
  }
  const hasLrc = Boolean(parsed[0]?.hasLrc);
  updateLyricBadge(cal, hasLrc);

  const rebuildLines = () => {
    const dl = state.detailLyrics;
    dl.lines = parseLyricsTimeline(dl.raw, dl.duration, dl.cal);
    [...track.children].forEach((el, i) => {
      if (dl.lines[i]) el.title = `单击跳转 ${fmtTime(dl.lines[i].time)} · 双击校准到当前播放`;
    });
    updateLyricBadge(dl.cal, Boolean(dl.lines[0]?.hasLrc));
    if (state.playingId === id) syncLyricScroll(audio.currentTime || 0, true);
  };

  if ($("btn-lyric-minus")) $("btn-lyric-minus").onclick = () => {
    state.detailLyrics.cal.offset = Number((state.detailLyrics.cal.offset - 0.5).toFixed(2));
    saveLyricCal(id, state.detailLyrics.cal);
    rebuildLines();
  };
  if ($("btn-lyric-plus")) $("btn-lyric-plus").onclick = () => {
    state.detailLyrics.cal.offset = Number((state.detailLyrics.cal.offset + 0.5).toFixed(2));
    saveLyricCal(id, state.detailLyrics.cal);
    rebuildLines();
  };
  if ($("btn-lyric-reset")) $("btn-lyric-reset").onclick = () => {
    state.detailLyrics.cal = { offset: 0, anchors: [] };
    saveLyricCal(id, state.detailLyrics.cal);
    rebuildLines();
  };
  const alignBtn = $("btn-lyric-align");
  if (alignBtn) alignBtn.onclick = async () => {
    if (alignBtn.disabled) return;
    const prevText = alignBtn.textContent;
    const isCurrent = () => state.detailLyrics.sessionId === id;
    let ok = false;
    alignBtn.disabled = true;
    alignBtn.classList.add("ai-btn-loading");
    alignBtn.textContent = "对齐中...";
    try {
      const res = await runStudioTask("/api/studio/align-lyrics", { id, lyrics: rawLyrics }, {
        fallbackLabel: "正在准备歌词对齐...",
        onUpdate: (tk) => {
          if (!isCurrent()) return;
          const pct = tk.total > 0 && tk.current != null ? ` ${Math.min(100, Math.floor((100 * tk.current) / tk.total))}%` : "";
          alignBtn.textContent = `对齐中${pct}...`;
        },
      });
      if (res?.lrc) {
        ok = true;
        const cleanLrc = stripSectionTagsFromLrc(res.lrc);
        saveLyricCal(id, { offset: 0, anchors: [] });
        if (isCurrent()) {
          if (state.activeDetail?.id === id) state.activeDetail.studio_lrc = cleanLrc;
          renderDetailLyrics(id, cleanLrc, durationSec, title, sub);
        }
        window.dispatchEvent(new CustomEvent("studio-lyrics-changed", { detail: { id, lyrics: cleanLrc, clearFia: true } }));
        toast("歌词自动对齐完成", "ok");
      }
    } catch (err) {
      toast(t("detail.alignFailed", { err: err.message || err }), "err");
    } finally {
      alignBtn.classList.remove("ai-btn-loading");
      alignBtn.disabled = false;
      if (!ok && isCurrent()) alignBtn.textContent = prevText;
    }
  };

  let clickTimer = null;
  parsed.forEach((item, idx) => {
    const row = document.createElement("div");
    row.className = `detail-lyrics-line${item.isTag ? " tag" : ""}`;
    row.textContent = item.text;
    row.title = `单击跳转 ${fmtTime(item.time)} · 双击校准到当前播放`;
    row.onclick = () => {
      clearTimeout(clickTimer);
      clickTimer = setTimeout(() => {
        const targetTime = state.detailLyrics.lines[idx]?.time ?? item.time;
        if (state.playingId !== id || !audio.src) {
          state.pendingSeek = targetTime;
          playSession(id, title, sub);
        } else {
          audio.currentTime = targetTime;
          if (audio.paused) playAudioSafe();
        }
      }, 200);
    };
    row.ondblclick = (e) => {
      e.preventDefault();
      clearTimeout(clickTimer);
      if (state.playingId !== id || !audio.src) return;
      const now = Math.max(0, (audio.currentTime || 0) - (state.detailLyrics.cal.offset || 0));
      const nextAnchors = state.detailLyrics.cal.anchors.filter((a) => a.idx !== idx);
      nextAnchors.push({ idx, time: now });
      state.detailLyrics.cal.anchors = nextAnchors;
      saveLyricCal(id, state.detailLyrics.cal);
      rebuildLines();
    };
    track.append(row);
  });
  box.scrollTop = 0;
  syncHeroMode();
}

function syncLyricScroll(curTime, instant = false) {
  const dl = state.detailLyrics;
  const card = $("detail-lyrics-card");
  const box = $("detail-lyrics-scroll");
  const track = $("detail-lyrics-track");
  if (!card || !box || !track || card.hidden || !dl.lines.length) return;
  if (state.playingId !== dl.sessionId) return;

  if (audio.duration > 0 && !dl.lines[0].hasLrc && Math.abs((dl.duration || 0) - audio.duration) > 1.5) {
    dl.duration = audio.duration;
    dl.lines = parseLyricsTimeline(dl.raw, audio.duration, dl.cal);
    [...track.children].forEach((el, i) => {
      if (dl.lines[i]) el.title = `单击跳转 ${fmtTime(dl.lines[i].time)} · 双击校准到当前播放`;
    });
  }

  let idx = 0;
  for (let i = 0; i < dl.lines.length; i++) {
    if (curTime + 0.15 >= dl.lines[i].time) idx = i;
    else break;
  }
  if (idx === dl.activeIdx && !instant) return;
  if (dl.activeIdx >= 0 && track.children[dl.activeIdx]) {
    track.children[dl.activeIdx].classList.remove("active");
  }
  dl.activeIdx = idx;
  const activeEl = track.children[idx];
  if (!activeEl) return;
  activeEl.classList.add("active");
  const boxRect = box.getBoundingClientRect();
  const elRect = activeEl.getBoundingClientRect();
  const targetTop = Math.max(0, box.scrollTop + (elRect.top - boxRect.top) - box.clientHeight / 2 + elRect.height / 2);
  box.scrollTo({ top: targetTop, behavior: instant ? "auto" : "smooth" });
}

// --- Bottom Audio Player ---
function updatePlayerGlow(img) {
  const bar = $("player-bar");
  if (!bar || !img || !img.naturalWidth) return;
  try {
    const cv = document.createElement("canvas");
    cv.width = 16;
    cv.height = 16;
    const ctx = cv.getContext("2d");
    ctx.drawImage(img, 0, 0, 16, 16);
    const data = ctx.getImageData(0, 0, 16, 16).data;
    let bestR = 120, bestG = 120, bestB = 140, bestScore = -1;
    let sumR = 0, sumG = 0, sumB = 0, count = 0;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i], g = data[i + 1], b = data[i + 2];
      const max = Math.max(r, g, b), min = Math.min(r, g, b);
      const lum = (max + min) / 2;
      if (lum < 24 || lum > 235) continue;
      const sat = max - min;
      sumR += r; sumG += g; sumB += b; count++;
      const score = sat * (1 - Math.abs(lum - 128) / 140);
      if (score > bestScore) { bestScore = score; bestR = r; bestG = g; bestB = b; }
    }
    const r = bestScore > 25 ? bestR : (count ? Math.round(sumR / count) : 110);
    const g = bestScore > 25 ? bestG : (count ? Math.round(sumG / count) : 110);
    const b = bestScore > 25 ? bestB : (count ? Math.round(sumB / count) : 130);
    bar.style.setProperty("--player-glow", `rgba(${r}, ${g}, ${b}, 0.30)`);
  } catch {}
}
$("player-cover").onload = () => updatePlayerGlow($("player-cover"));

function setPlayButtonsState(iconSvg) {
  $("btn-play").innerHTML = iconSvg;
  if ($("detail-play")) {
    $("detail-play").innerHTML = state.playingId === state.activeId ? iconSvg : SVG_PLAY;
  }
}

function ensurePlayingLyricsVisible() {
  if (!state.playingId) return;
  state.heroMode = null;
  if (state.activeId !== state.playingId || state.detailLyrics.sessionId !== state.playingId || !$("detail-panel").classList.contains("open")) {
    openDetail(state.playingId, false);
    return;
  }
  syncHeroMode();
}

export function playAudioSafe() {
  ensurePlayingLyricsVisible();
  audio.play().catch((err) => {
    if (err?.name !== "AbortError") {
      showError(t("detail.playFailed", { err: err?.message || t("detail.audioLoadErr") }));
      setPlayButtonsState(SVG_PLAY);
    }
  });
}

export function playSession(id, title, sub, fmt = "mp3") {
  state.playingId = id;
  state.playingTitle = title || "未命名作品";
  state.playingSub = sub || "本地音频";
  state.playFormat = fmt;
  $("player-title").textContent = state.playingTitle;
  $("player-sub").textContent = state.playingSub;
  $("player-cover").src = `/api/sessions/${id}/cover?v=final`;
  $("player-cover").style.visibility = "visible";
  $("seek-bar").value = "0";
  $("seek-bar").style.setProperty("--seek-pct", "0%");
  setPlayButtonsState(SVG_LOADING);
  audio.src = `/api/sessions/${id}/${fmt}`;
  playAudioSafe();
  renderLibrary();
  window.dispatchEvent(new CustomEvent("studio-track-changed", {
    detail: { id, title: state.playingTitle, sub: state.playingSub },
  }));
}

$("btn-play").onclick = () => {
  if (!audio.src) {
    const targetId = state.activeId || filteredSessions()[0]?.id || state.sessions[0]?.id;
    if (!targetId) return;
    const item = state.sessions.find((s) => s.id === targetId);
    playSession(targetId, item?.title, item?.caption);
    return;
  }
  if (audio.paused) playAudioSafe();
  else audio.pause();
};

function stepTrack(delta) {
  const items = filteredSessions();
  if (!items.length) return;
  const idx = items.findIndex((s) => s.id === (state.playingId || state.activeId));
  const next = items[(idx + delta + items.length) % items.length];
  if (next) openDetail(next.id, true);
}
$("btn-prev").onclick = () => stepTrack(-1);
$("btn-next").onclick = () => stepTrack(1);

audio.onwaiting = () => setPlayButtonsState(SVG_LOADING);
audio.onplaying = () => { setPlayButtonsState(SVG_PAUSE); renderLibrary(); };
audio.onplay = () => { setPlayButtonsState(SVG_PAUSE); renderLibrary(); };
audio.onpause = () => { setPlayButtonsState(SVG_PLAY); renderLibrary(); };
audio.onerror = () => {
  if (state.playingId && state.playFormat === "mp3") {
    // Fallback once to wav if mp3 export is unavailable.
    playSession(state.playingId, state.playingTitle, state.playingSub, "wav");
    return;
  }
  setPlayButtonsState(SVG_PLAY);
  showError("音频加载失败，请确认本地 ACE Music 服务正常运行");
};
audio.onloadedmetadata = () => {
  if (state.pendingSeek != null) {
    audio.currentTime = Math.min(state.pendingSeek, audio.duration || state.pendingSeek);
    state.pendingSeek = null;
  }
  syncLyricScroll(audio.currentTime || 0, true);
};
audio.ontimeupdate = () => {
  const cur = audio.currentTime || 0;
  const dur = audio.duration || 0;
  $("time-cur").textContent = fmtTime(cur);
  $("time-dur").textContent = fmtTime(dur);
  if (dur > 0) {
    const pct = (cur / dur) * 100;
    $("seek-bar").value = String(pct);
    $("seek-bar").style.setProperty("--seek-pct", `${pct.toFixed(2)}%`);
  }
  syncLyricScroll(cur);
};
audio.onseeked = () => syncLyricScroll(audio.currentTime || 0, true);
$("seek-bar").oninput = (e) => {
  if (audio.duration > 0) {
    const pct = Number(e.target.value);
    const sec = (pct / 100) * audio.duration;
    audio.currentTime = sec;
    $("seek-bar").style.setProperty("--seek-pct", `${pct.toFixed(2)}%`);
    syncLyricScroll(sec, true);
  }
};
$("bar-share").onclick = () => {
  const id = state.playingId || state.activeId;
  if (!id) return;
  const item = state.sessions.find((s) => s.id === id);
  const text = [item?.title || state.playingTitle, item?.caption || ""].filter(Boolean).join("\n");
  navigator.clipboard?.writeText(text);
};
$("bar-more").onclick = (e) => {
  e.stopPropagation();
  const id = state.playingId || state.activeId;
  if (!id) return;
  const item = state.sessions.find((s) => s.id === id);
  if (item) openSongContextMenu(item, $("bar-more"));
};
$("bar-detail").onclick = () => {
  const id = state.playingId || state.activeId;
  if (!id) return;
  const panel = $("detail-panel");
  if (panel.classList.contains("open") && state.activeId === id) {
    panel.classList.remove("open");
  } else {
    openDetail(id, false);
  }
};
$("vol-bar").oninput = (e) => {
  audio.volume = Number(e.target.value);
  audio.muted = audio.volume === 0;
  $("btn-mute").innerHTML = audio.muted ? SVG_MUTE : SVG_VOL;
};
$("btn-mute").onclick = () => {
  audio.muted = !audio.muted;
  $("btn-mute").innerHTML = audio.muted ? SVG_MUTE : SVG_VOL;
};
audio.volume = Number($("vol-bar").value);

// --- Generation & Polling ---
$("btn-song-prompt-save").onclick = async () => {
  const opts = state.activeDetail?.options;
  if (!opts) return;
  const name = await showDialog({ title: "存为提示词", message: "输入提示词名称：", inputDefault: $("detail-title").value || "作品提示词" });
  if (!name) return;
  try {
    await api("/api/prompts", { name, caption: opts.caption || "", lyrics: opts.lyrics || "" });
    state.promptMine = [];
  } catch (err) { showError(err.message); }
};

// --- Detail Drawer Actions: Rename, Rate, Cover, Reuse, Delete, Retake, Trace ---
$("detail-title").onchange = async () => {
  if (!state.activeId) return;
  try {
    await api(`/api/sessions/${state.activeId}/song`, { title: $("detail-title").value.trim() });
    await loadLibrary();
  } catch (err) { showError(err.message); }
};
$("detail-title").onkeydown = (e) => { if (e.key === "Enter") $("detail-title").blur(); };

for (const [btnId, val] of [["detail-like", 1], ["detail-dislike", -1], ["bar-like", 1], ["bar-dislike", -1]]) {
  $(btnId).onclick = async () => {
    const id = btnId.startsWith("bar-") ? (state.playingId || state.activeId) : state.activeId;
    if (!id) return;
    const item = state.sessions.find((s) => s.id === id);
    const cur = (state.activeId === id ? state.activeDetail?.song?.rating : item?.rating) || 0;
    try {
      await api(`/api/sessions/${id}/song`, { rating: cur === val ? 0 : val });
      if (state.activeId === id) await openDetail(id, false);
      await loadLibrary();
    } catch (err) { showError(err.message); }
  };
}

function syncLockBtn(btn, locked) {
  if (!btn) return;
  btn.classList.toggle("is-locked", locked);
  btn.innerHTML = locked ? SVG_LOCK : SVG_UNLOCK;
  btn.title = locked ? t("song.unlock") : t("song.lock");
  btn.setAttribute("aria-pressed", String(locked));
}

for (const btnId of ["detail-lock", "bar-lock"]) {
  const btn = $(btnId);
  if (!btn) continue;
  btn.onclick = async () => {
    const id = btnId.startsWith("bar-") ? (state.playingId || state.activeId) : state.activeId;
    if (!id) return;
    const item = state.sessions.find((s) => s.id === id);
    const cur = Boolean(state.activeId === id ? state.activeDetail?.song?.locked : item?.locked);
    const next = !cur;
    try {
      await api(`/api/studio/sessions/${id}/lock`, { locked: next });
      toast(next ? t("song.locked") : t("song.unlocked"), "ok");
      if (state.activeId === id) await openDetail(id, false);
      else syncLockBtn($("bar-lock"), next);
      await loadLibrary();
    } catch (err) { showError(err.message); }
  };
}

$("detail-workspace").onchange = async (e) => {
  if (!state.activeId) return;
  try {
    await api(`/api/sessions/${state.activeId}/song`, { workspace: e.target.value });
    await loadLibrary();
  } catch (err) { showError(err.message); }
};

function renderDetailAlbums(songId) {
  const plWrap = $("detail-playlists");
  if (!plWrap) return;
  plWrap.replaceChildren();
  const songAlbums = getSongAlbumIds(songId);
  for (const pl of state.collections.playlists || []) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `mini-tag${songAlbums.has(pl.id) ? " active" : ""}`;
    btn.textContent = pl.name || pl.id;
    btn.onclick = async () => {
      if (getSongAlbumIds(songId).has(pl.id)) {
        const ok = await showDialog({
          title: t("album.removeConfirmTitle"),
          message: t("album.removeConfirmMsg", { name: pl.name || pl.id }),
          okLabel: t("album.removeConfirmOk"),
          danger: true,
        });
        if (!ok) return;
      }
      try {
        await toggleSongInAlbum(pl.id, songId);
      } catch (err) {
        showError(err.message);
      }
    };
    plWrap.append(btn);
  }
  if (!plWrap.children.length) {
    const empty = document.createElement("span");
    empty.className = "muted";
    empty.style.fontSize = "11px";
    empty.textContent = t("ui.j128");
    plWrap.append(empty);
  }
}

$("btn-detail-new-album")?.addEventListener("click", async () => {
  if (!state.activeId) return;
  try {
    await createAlbumWithSong(state.activeId);
  } catch (err) {
    showError(err.message);
  }
});

window.addEventListener("studio-collections-updated", () => {
  if (state.activeId) renderDetailAlbums(state.activeId);
});

function renderDetailReleaseSummary(detail) {
  const el = $("detail-release-summary");
  if (!el) return;
  const rel = detail?.studio_release || {};
  const metaParts = [
    rel.artist ? `${t("release.artist")}: ${rel.artist}` : "",
    rel.lyricist ? `${t("release.lyricist")}: ${rel.lyricist}` : "",
    rel.composer ? `${t("release.composer")}: ${rel.composer}` : "",
    rel.genre || "",
    rel.release_date || "",
  ].filter(Boolean);
  const lines = [];
  if (metaParts.length) lines.push(metaParts.join(" · "));
  if (rel.description) {
    lines.push(rel.description.length > 120 ? `${rel.description.slice(0, 120)}…` : rel.description);
  }
  el.textContent = lines.length ? lines.join("\n") : t("release.emptyHint");
}

function _latestCleanLyricsForRelease(detail) {
  return stripSectionTagsFromLrc((detail?.studio_lrc || detail?.options?.lyrics || "").trim());
}

function _updateRelLyricsHint(text) {
  const hint = $("rel-lyrics-hint");
  if (!hint) return;
  const hasTs = /\[\d{1,2}:\d{2}(?:\.\d{1,3})?\]/.test(String(text || ""));
  hint.textContent = hasTs ? t("release.lyricsHintLrc") : t("release.lyricsHintPlain");
}

function openSongReleaseModal() {
  if (!state.activeId || !state.activeDetail) return;
  const id = state.activeId;
  const detail = state.activeDetail;
  const song = detail.song || {};
  const opts = detail.options || {};
  const rel = detail.studio_release || {};
  const albumIds = getSongAlbumIds(id);
  const albumNames = (state.collections.playlists || [])
    .filter((p) => albumIds.has(p.id))
    .map((p) => p.name || p.id);
  const defaultDate = song.updated ? new Date(song.updated * 1000).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10);
  const autoLyrics = _latestCleanLyricsForRelease(detail);
  const lyricsVal = rel.lyrics ? stripSectionTagsFromLrc(rel.lyrics) : autoLyrics;

  $("rel-cover").src = `/api/sessions/${id}/cover?v=${Date.now()}`;
  $("rel-title").value = song.title || "";
  $("rel-artist").value = rel.artist || "";
  $("rel-lyricist").value = rel.lyricist || "";
  $("rel-composer").value = rel.composer || "";
  $("rel-arranger").value = rel.arranger || "";
  $("rel-album").value = albumNames.length ? albumNames.join(" / ") : t("release.noAlbum");
  $("rel-genre").value = rel.genre || "";
  $("rel-language").value = rel.language || opts.vocal_language || opts.language || "";
  $("rel-date").value = rel.release_date || defaultDate;
  $("rel-desc").value = rel.description || "";
  $("rel-lyrics").value = lyricsVal;
  _updateRelLyricsHint(lyricsVal);
  openModal("modal-song-release");
}

$("btn-edit-release")?.addEventListener("click", openSongReleaseModal);
$("btn-rel-cover")?.addEventListener("click", () => $("cover-upload-input")?.click());
$("btn-rel-sync-lyrics")?.addEventListener("click", () => {
  const clean = _latestCleanLyricsForRelease(state.activeDetail);
  $("rel-lyrics").value = clean;
  _updateRelLyricsHint(clean);
});
$("btn-rel-copy-lyrics")?.addEventListener("click", async () => {
  await navigator.clipboard?.writeText($("rel-lyrics").value || "");
  toast(t("release.copied"), "ok");
});
function exportLyricsText(rawText, format = "lrc", meta = {}) {
  const result = formatLyricsForExport(rawText, format, meta);
  if (!result.content.trim()) {
    toast(t("lyrics.exportEmpty"), "err");
    return;
  }
  const safeTitle = (String(meta.title || "").trim() || "lyrics").replace(/[\\/:*?"<>|]/g, "_");
  const blob = new Blob([result.content], { type: result.mime });
  triggerDownload(blob, `${safeTitle}.${result.ext}`);
}

$("btn-detail-export-lyrics")?.addEventListener("click", () => {
  if (!state.activeId || !state.activeDetail) return;
  const id = state.activeId;
  const detail = state.activeDetail;
  const isSame = state.detailLyrics.sessionId === id;
  const raw = isSame ? (state.detailLyrics.raw || "") : _latestCleanLyricsForRelease(detail);
  const albumIds = getSongAlbumIds(id);
  const albumNames = (state.collections.playlists || [])
    .filter((p) => albumIds.has(p.id))
    .map((p) => p.name || p.id);
  exportLyricsText(raw, $("detail-lyrics-export-fmt")?.value || "lrc", {
    title: detail.song?.title || "",
    artist: detail.studio_release?.artist || "",
    album: albumNames.join(" / "),
    durationSec: detail.song?.seconds || state.detailLyrics.duration || 0,
    timeline: isSame ? state.detailLyrics.lines : null,
  });
});

$("btn-rel-download-lrc")?.addEventListener("click", () => {
  const text = $("rel-lyrics").value || "";
  const albumVal = $("rel-album").value.trim();
  exportLyricsText(text, $("rel-lyrics-export-fmt")?.value || "lrc", {
    title: $("rel-title").value.trim(),
    artist: $("rel-artist").value.trim(),
    album: albumVal === t("release.noAlbum") ? "" : albumVal,
    durationSec: state.activeDetail?.song?.seconds || state.detailLyrics.duration || 0,
  });
});
$("btn-rel-copy-all")?.addEventListener("click", async () => {
  const lines = [
    `${t("release.songTitle")}: ${$("rel-title").value.trim()}`,
    `${t("release.artist")}: ${$("rel-artist").value.trim()}`,
    `${t("release.lyricist")}: ${$("rel-lyricist").value.trim()}`,
    `${t("release.composer")}: ${$("rel-composer").value.trim()}`,
    `${t("release.arranger")}: ${$("rel-arranger").value.trim()}`,
    `${t("release.album")}: ${$("rel-album").value.trim()}`,
    `${t("release.genre")}: ${$("rel-genre").value.trim()}`,
    `${t("release.language")}: ${$("rel-language").value.trim()}`,
    `${t("release.releaseDate")}: ${$("rel-date").value.trim()}`,
    `${t("release.desc")}: ${$("rel-desc").value.trim()}`,
    "",
    $("rel-lyrics").value.trim(),
  ].filter((ln, i, arr) => i >= arr.length - 1 || !ln.endsWith(": "));
  await navigator.clipboard?.writeText(lines.join("\n"));
  toast(t("release.copied"), "ok");
});
$("btn-rel-save")?.addEventListener("click", async () => {
  if (!state.activeId || !state.activeDetail) return;
  const id = state.activeId;
  const nextTitle = $("rel-title").value.trim();
  const prevTitle = state.activeDetail.song?.title || "";
  const payload = {
    artist: $("rel-artist").value.trim(),
    lyricist: $("rel-lyricist").value.trim(),
    composer: $("rel-composer").value.trim(),
    arranger: $("rel-arranger").value.trim(),
    genre: $("rel-genre").value.trim(),
    language: $("rel-language").value.trim(),
    release_date: $("rel-date").value.trim(),
    description: $("rel-desc").value.trim(),
    lyrics: $("rel-lyrics").value,
  };
  try {
    if (nextTitle && nextTitle !== prevTitle) {
      await api(`/api/sessions/${id}/song`, { title: nextTitle });
      if (state.activeDetail.song) state.activeDetail.song.title = nextTitle;
      $("detail-title").value = nextTitle;
    }
    const res = await api(`/api/studio/sessions/${id}/release`, payload);
    state.activeDetail.studio_release = res?.release || payload;
    renderDetailReleaseSummary(state.activeDetail);
    closeModal("modal-song-release");
    if (nextTitle && nextTitle !== prevTitle) await loadLibrary();
    toast(t("release.saved"), "ok");
  } catch (err) {
    showError(err.message);
  }
});

$("btn-change-cover").onclick = () => $("cover-upload-input").click();
$("cover-upload-input").onchange = async (e) => {
  const file = e.target.files?.[0];
  e.target.value = "";
  if (!file || !state.activeId) return;
  try {
    const res = await fetch(`/api/sessions/${state.activeId}/cover`, {
      method: "POST",
      headers: { "Content-Type": file.type || "image/png" },
      body: file,
    });
    if (!res.ok) throw new Error(t("detail.coverUploadFailed", { status: res.status }));
    await openDetail(state.activeId, false);
    await loadLibrary();
  } catch (err) { showError(err.message); }
};

$("btn-reuse-inputs").onclick = () => {
  const opts = state.activeDetail?.options;
  const song = state.activeDetail?.song;
  if (!opts) return;
  $("caption").value = opts.caption || "";
  $("lyrics").value = opts.lyrics || "";
  $("language").value = opts.language || "";
  $("duration").value = opts.duration || "";
  $("max_duration").value = opts.max_duration || "";
  setDurationMode(inferDurationMode(opts), { preserveValue: true });
  $("bpm").value = opts.bpm || "";
  $("keyscale").value = opts.keyscale || "";
  if (opts.seed != null && opts.seed !== "" && Number.isFinite(Number(opts.seed)) && Number(opts.seed) >= 0) {
    $("seed").value = String(opts.seed);
    setSeedMode("fixed", { preserveInput: true });
  } else {
    $("seed").value = "";
    setSeedMode("random");
  }
  $("plan_caption").value = opts.plan_caption || "";
  if ($("hissyfilter")) {
    const hf = Number(opts.hissyfilter);
    $("hissyfilter").value = Number.isFinite(hf) && hf > 0 ? String(Math.min(1, hf)) : "0";
    $("hissyfilter").dispatchEvent(new Event("input"));
  }
  if (opts.score) {
    setMode("cover");
    state.reference = {
      id: state.activeId,
      title: song?.title || "参考乐谱",
      abc: opts.score,
      seconds: song?.seconds || opts.duration,
    };
    $("ref-title").textContent = state.reference.title;
    $("ref-status").textContent = "已复用原翻唱参考乐谱";
    $("ref-active").hidden = false;
    $("ref-shift-row").hidden = false;
  } else {
    setMode("create");
  }
  syncStyleChips();
  showError("");
};

const YUE2_HANDOFF_KEY = "yue2_handoff";

function buildYue2Caption(opts) {
  const base = (opts?.caption || "").trim();
  const lower = base.toLowerCase();
  const extras = [];
  if (opts?.bpm && !/\bbpm\b/.test(lower)) extras.push(`${opts.bpm} BPM`);
  if (opts?.keyscale && !lower.includes(String(opts.keyscale).toLowerCase())) extras.push(String(opts.keyscale));
  if (opts?.timesignature && !lower.includes(String(opts.timesignature).toLowerCase())) extras.push(String(opts.timesignature));
  return [base, ...extras].filter(Boolean).join(", ");
}

function applyYue2Handoff(data) {
  $("caption").value = data.caption || "";
  $("lyrics").value = data.lyrics || "";
  $("language").value = data.language || "";
  $("duration").value = data.duration ? String(Math.min(360, Math.max(1, Math.ceil(Number(data.duration))))) : "";
  $("seed").value = "";
  setSeedMode("random");
  setMode("cover");
  state.reference = {
    id: data.id,
    title: data.title || "ABC 乐谱",
    abc: data.abc,
    seconds: data.seconds || data.duration || undefined,
  };
  $("ref-title").textContent = state.reference.title;
  $("ref-status").textContent = t("detail.yue2RefStatus");
  $("ref-active").hidden = false;
  $("ref-shift-row").hidden = false;
  const full = document.querySelector('input[name="yue2_cot"][value="full"]');
  if (full) full.checked = true;
  syncStyleChips();
  showError("");
  toast(t("detail.yue2Ready"), "ok");
}

function consumeYue2Handoff() {
  const raw = sessionStorage.getItem(YUE2_HANDOFF_KEY);
  if (!raw) return;
  sessionStorage.removeItem(YUE2_HANDOFF_KEY);
  try {
    const data = JSON.parse(raw);
    if (data?.abc) applyYue2Handoff(data);
  } catch { /* ignore malformed handoff */ }
}

window.addEventListener("studio-yue2-handoff", consumeYue2Handoff);

if ($("btn-render-with-yue2")) {
  $("btn-render-with-yue2").onclick = async () => {
    const id = state.activeId;
    const opts = state.activeDetail?.options;
    const song = state.activeDetail?.song;
    if (!id || !opts) return;
    let abc = "";
    try {
      const res = await api(`/api/sessions/${id}/score`);
      abc = (res?.abc || res?.score || opts.score || "").trim();
    } catch {
      abc = (opts.score || "").trim();
    }
    // YuE2 native backend rejects scores without a K: header.
    if (!abc || !/^K:/m.test(abc)) {
      toast(t("detail.yue2NoScore"), "err");
      return;
    }
    const handoff = {
      id,
      title: song?.title || "ABC 乐谱",
      caption: buildYue2Caption(opts),
      lyrics: opts.lyrics || "",
      language: opts.language || "",
      duration: song?.seconds || opts.duration || 0,
      seconds: song?.seconds || opts.duration || 0,
      abc,
    };
    if (activeModel() === "yue2") {
      applyYue2Handoff(handoff);
      return;
    }
    sessionStorage.setItem(YUE2_HANDOFF_KEY, JSON.stringify(handoff));
    const started = await switchModelTo("yue2");
    if (!started) sessionStorage.removeItem(YUE2_HANDOFF_KEY);
  };
}

$("btn-detail-delete").onclick = async () => {
  if (!state.activeId) return;
  if (state.activeDetail?.song?.locked) {
    toast(t("song.lockedDeleteBlocked"), "err");
    return;
  }
  const ok = await showDialog({ title: "删除作品", message: "确定删除这首作品吗？删除后无法恢复。" });
  if (!ok) return;
  try {
    await api("/api/library", { action: "delete_song", id: state.activeId });
    if (state.playingId === state.activeId) { audio.pause(); state.playingId = null; }
    state.activeId = null;
    state.activeDetail = null;
    $("detail-panel").classList.remove("open");
    await loadLibrary();
  } catch (err) { showError(err.message); toast(err.message, "err"); }
};

if ($("btn-open-retake-tab")) {
  $("btn-open-retake-tab").onclick = () => {
    if (!state.activeId) return;
    const song = state.sessions.find((s) => s.id === state.activeId) || {
      id: state.activeId,
      title: state.activeDetail?.song?.title || "未命名作品",
      seconds: state.activeDetail?.seconds || 0,
    };
    openRetakeWorkspace(song, { startSec: state.playingId === song.id ? (audio.currentTime || 0) : undefined });
  };
}

$("btn-copy-trace").onclick = () => navigator.clipboard?.writeText($("detail-trace").textContent);

// --- Prompts Library, Random, Save, Import/Export & Plan Preview ---
