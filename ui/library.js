import { state, $, api, fmtTime, audio, SVG_PAUSE, SVG_PLAY, SOURCE_LABEL, fmtMeter, SVG_LIKE, SVG_DISLIKE, SVG_SHARE, SVG_NOTE, SVG_DL, SVG_MORE, showDialog, showError, toast, triggerDownload } from "/core.js";
import { t } from "/i18n.js";
import { openDetail, playAudioSafe } from "/player-detail.js";
import { setRunningUI, pollEvents, songDrag, setReference } from "/composer.js";
import { openStemsModal, openEvidenceModal } from "/audio-tools.js";
import { openRetakeWorkspace, syncRetakeSessionState } from "/retake-studio.js";

export function syncFilterUI() {
  document.querySelectorAll(".flt-rating").forEach((el) => {
    el.checked = state.ratingFilter.has(el.value);
  });
  document.querySelectorAll(".flt-source").forEach((el) => {
    el.checked = state.sourceFilter.has(el.value);
  });
  const isOnlyLiked = state.ratingFilter.size === 1 && state.ratingFilter.has("liked");
  const isOnlyUpload = state.sourceFilter.size === 1 && state.sourceFilter.has("upload");
  $("quick-liked").classList.toggle("active", isOnlyLiked);
  $("quick-upload").classList.toggle("active", isOnlyUpload);
  const modified = state.ratingFilter.size < 2 || state.sourceFilter.size < 3;
  $("filter-dot").hidden = !modified;
}

$("btn-filter-pop").onclick = (e) => {
  e.stopPropagation();
  $("filter-popover").classList.toggle("open");
};
document.addEventListener("click", (e) => {
  if ($("filter-popover").classList.contains("open") && !e.target.closest(".filter-anchor")) {
    $("filter-popover").classList.remove("open");
  }
});

document.querySelectorAll(".flt-rating").forEach((el) => {
  el.onchange = () => {
    if (el.checked) state.ratingFilter.add(el.value);
    else state.ratingFilter.delete(el.value);
    syncFilterUI();
    renderLibrary();
  };
});
document.querySelectorAll(".flt-source").forEach((el) => {
  el.onchange = () => {
    if (el.checked) state.sourceFilter.add(el.value);
    else state.sourceFilter.delete(el.value);
    syncFilterUI();
    renderLibrary();
  };
});
$("btn-filter-reset").onclick = () => {
  state.ratingFilter = new Set(["liked", "unrated"]);
  state.sourceFilter = new Set(["generated", "cover", "upload"]);
  syncFilterUI();
  renderLibrary();
};

$("quick-liked").onclick = () => {
  const active = state.ratingFilter.size === 1 && state.ratingFilter.has("liked");
  state.ratingFilter = active ? new Set(["liked", "unrated"]) : new Set(["liked"]);
  syncFilterUI();
  renderLibrary();
};
$("quick-upload").onclick = () => {
  const active = state.sourceFilter.size === 1 && state.sourceFilter.has("upload");
  state.sourceFilter = active ? new Set(["generated", "cover", "upload"]) : new Set(["upload"]);
  syncFilterUI();
  renderLibrary();
};
$("lib-search").oninput = (e) => {
  state.search = e.target.value;
  renderLibrary();
};

// --- Library Rendering ---
function dayLabel(ts) {
  if (!ts) return "更早";
  const d = new Date(ts * 1000);
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startDay = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((startToday - startDay) / 86400000);
  if (diffDays === 0) return "今天";
  if (diffDays === 1) return "昨天";
  return d.toLocaleDateString("zh-CN", { month: "short", day: "numeric" });
}

export function filteredSessions() {
  const q = state.search.trim().toLowerCase();
  const list = state.sessions.filter((s) => {
    if (s.status !== "complete") return false;
    const ratingKey = s.rating > 0 ? "liked" : "unrated";
    if (!state.ratingFilter.has(ratingKey)) return false;
    const src = s.source || "generated";
    const filterSrc = src === "retake" ? "generated" : src;
    if (!state.sourceFilter.has(filterSrc)) return false;
    if (q) {
      const hay = `${s.title || ""} ${s.caption || ""} ${s.comment || ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
  if (state.sort === "oldest") return [...list].sort((a, b) => (a.updated || 0) - (b.updated || 0));
  if (state.sort === "title") return [...list].sort((a, b) => String(a.title || "").localeCompare(String(b.title || ""), "zh-CN"));
  return list;
}

function syncCollectionSelects() {
  const wss = state.collections.workspaces || [];
  const pls = state.collections.playlists || [];
  for (const selId of ["workspace-select", "detail-workspace"]) {
    const sel = $(selId);
    if (!sel) continue;
    const prev = sel.value || "default";
    sel.replaceChildren();
    const defOpt = document.createElement("option");
    defOpt.value = "default";
    defOpt.textContent = "默认工作区";
    sel.append(defOpt);
    for (const w of wss) {
      if (w.id === "default") continue;
      const opt = document.createElement("option");
      opt.value = w.id;
      opt.textContent = w.name || w.id;
      sel.append(opt);
    }
    sel.value = [...sel.options].some((o) => o.value === prev) ? prev : "default";
  }
  const pf = $("playlist-filter");
  if (pf) {
    const prev = pf.value || "";
    pf.replaceChildren();
    const allOpt = document.createElement("option");
    allOpt.value = "";
    allOpt.textContent = "全部";
    pf.append(allOpt);
    for (const p of pls) {
      const opt = document.createElement("option");
      opt.value = p.id;
      opt.textContent = p.name || p.id;
      pf.append(opt);
    }
    pf.value = [...pf.options].some((o) => o.value === prev) ? prev : "";
  }
}

export async function loadLibrary() {
  const seen = new Set();
  const sessions = [];
  let firstData = null;
  let offset = 0;
  // shortcut: caps client-side paging at 50 pages; switch to server-side search/paging for multi-thousand-song libraries
  for (let pageIdx = 0; pageIdx < 50; pageIdx++) {
    const qs = new URLSearchParams({ limit: "100", offset: String(offset), workspace: state.workspace || "default" });
    if (state.playlist) qs.set("playlist", state.playlist);
    const data = await api(`/api/sessions?${qs.toString()}`);
    if (!firstData) firstData = data;
    const page = data.sessions || [];
    for (const s of page) {
      if (s && s.id && !seen.has(s.id)) {
        seen.add(s.id);
        sessions.push(s);
      }
    }
    if (!data.more || !page.length) break;
    offset += page.length;
  }
  state.sessions = sessions;
  if (firstData?.workspaces || firstData?.playlists) {
    state.collections = { workspaces: firstData.workspaces || [], playlists: firstData.playlists || [] };
    syncCollectionSelects();
  }
  renderLibrary();
  syncActiveSession(state.sessions);
  syncRetakeSessionState();
  const visible = filteredSessions();
  if (!state.activeId && visible.length) {
    openDetail(visible[0].id, false);
  }
}

function syncActiveSession(sessions) {
  if (state.runningId || state.isRunning) return;
  const active = sessions.find((s) => s.status === "running" || s.status === "queued");
  if (active) {
    state.runningId = active.id;
    setRunningUI(true);
    state.pollToken++;
    pollEvents(active.id, state.pollToken);
    return;
  }
  const paused = sessions.find((s) => s.status === "paused");
  if (paused) {
    state.runningId = paused.id;
    setRunningUI(false, "paused");
  }
}

export function renderLibrary() {
  const list = $("lib-list");
  list.replaceChildren();
  const items = filteredSessions();
  const countEl = $("lib-count");
  if (countEl) {
    const total = state.sessions.filter((s) => s.status === "complete").length;
    countEl.textContent = total ? (items.length === total ? String(total) : `${items.length} / ${total}`) : "";
  }
  if (!items.length) {
    const empty = document.createElement("div");
    empty.style.cssText = "padding:32px;text-align:center;color:var(--dim);font-size:13px;";
    empty.textContent = "暂无符合条件的作品";
    list.append(empty);
    return;
  }

  let lastDay = "";
  for (const s of items) {
    const day = dayLabel(s.updated);
    if (day !== lastDay) {
      lastDay = day;
      const pill = document.createElement("div");
      pill.className = "day-pill";
      pill.textContent = day;
      list.append(pill);
    }

    const src = s.source || "generated";
    const row = document.createElement("div");
    row.className = `song-item${s.id === state.activeId ? " active" : ""}${s.id === state.playingId ? " playing" : ""}`;
    row.onpointerdown = (e) => {
      if (e.button !== 0 || e.target.closest("button, a, input, select, .play-overlay")) return;
      songDrag.song = { id: s.id, title: s.title, seconds: s.seconds };
      songDrag.startX = e.clientX;
      songDrag.startY = e.clientY;
      songDrag.active = false;
    };
    row.onclick = () => {
      if (Date.now() < songDrag.suppressClickUntil) return;
      openDetail(s.id, false);
    };

    const coverWrap = document.createElement("div");
    coverWrap.className = "cover-wrap";
    const img = document.createElement("img");
    img.draggable = false;
    img.src = s.cover || "/logo.jpg";
    img.onerror = () => { img.src = "/logo.jpg"; };
    const dur = document.createElement("span");
    dur.className = "dur-badge";
    dur.textContent = s.seconds ? fmtTime(s.seconds) : (s.status || "—");
    const overlay = document.createElement("div");
    overlay.className = "play-overlay";
    overlay.innerHTML = s.id === state.playingId && !audio.paused ? SVG_PAUSE : SVG_PLAY;
    overlay.onclick = (e) => {
      e.stopPropagation();
      if (state.playingId === s.id && audio.src) {
        if (audio.paused) playAudioSafe();
        else audio.pause();
      } else {
        openDetail(s.id, true);
      }
    };
    coverWrap.append(img, dur, overlay);

    const info = document.createElement("div");
    info.className = "song-info";
    const titleRow = document.createElement("div");
    titleRow.className = "song-title-row";
    const title = document.createElement("div");
    title.className = "song-title";
    title.textContent = s.title || "未命名作品";
    const badge = document.createElement("span");
    badge.className = `src-badge ${src}`;
    badge.textContent = SOURCE_LABEL[src] || "原创";
    titleRow.append(title, badge);

    const metaParts = [
      src === "upload" ? "上传音频" : (s.caption || (src === "retake" ? "重绘修复" : (src === "cover" ? "翻唱作品" : "原创作品"))),
      s.bpm ? `${s.bpm} BPM` : null,
      s.keyscale || null,
      fmtMeter(s.timesignature),
      s.has_lyrics ? "歌词" : null,
    ].filter(Boolean);
    const sub = document.createElement("div");
    sub.className = "song-sub";
    sub.textContent = metaParts.join(" · ");

    const reactions = document.createElement("div");
    reactions.className = "song-reactions";

    const likeBtn = document.createElement("button");
    likeBtn.type = "button";
    likeBtn.className = `react-btn${(s.rating || 0) > 0 ? " active" : ""}`;
    likeBtn.innerHTML = SVG_LIKE;
    likeBtn.title = "喜欢";
    likeBtn.onclick = async (e) => {
      e.stopPropagation();
      await api(`/api/sessions/${s.id}/song`, { rating: (s.rating || 0) > 0 ? 0 : 1 });
      if (state.activeId === s.id) await openDetail(s.id, false);
      await loadLibrary();
    };

    const dislikeBtn = document.createElement("button");
    dislikeBtn.type = "button";
    dislikeBtn.className = `react-btn${(s.rating || 0) < 0 ? " active" : ""}`;
    dislikeBtn.innerHTML = SVG_DISLIKE;
    dislikeBtn.title = "不喜欢";
    dislikeBtn.onclick = async (e) => {
      e.stopPropagation();
      await api(`/api/sessions/${s.id}/song`, { rating: (s.rating || 0) < 0 ? 0 : -1 });
      if (state.activeId === s.id) await openDetail(s.id, false);
      await loadLibrary();
    };

    const shareBtn = document.createElement("button");
    shareBtn.type = "button";
    shareBtn.className = "react-btn";
    shareBtn.innerHTML = SVG_SHARE;
    shareBtn.title = "复制作品信息";
    shareBtn.onclick = (e) => {
      e.stopPropagation();
      const text = [s.title || "未命名作品", s.caption || ""].filter(Boolean).join("\n");
      navigator.clipboard?.writeText(text);
    };

    reactions.append(likeBtn, dislikeBtn, shareBtn);
    info.append(titleRow, sub, reactions);

    const actionsCol = document.createElement("div");
    actionsCol.className = "song-actions-col";

    const actionsTop = document.createElement("div");
    actionsTop.className = "song-actions-top";
    const coverBtn = document.createElement("button");
    coverBtn.type = "button";
    coverBtn.className = "cover-pill";
    coverBtn.innerHTML = `${SVG_NOTE}<span>翻唱</span>`;
    coverBtn.onclick = (e) => {
      e.stopPropagation();
      setReference({ id: s.id, title: s.title, seconds: s.seconds });
    };
    actionsTop.append(coverBtn);

    const actionsBot = document.createElement("div");
    actionsBot.className = "song-actions-bot";

    const stemsBtn = document.createElement("button");
    stemsBtn.type = "button";
    stemsBtn.className = "secondary-pill";
    stemsBtn.textContent = "提取分轨";
    stemsBtn.onclick = (e) => {
      e.stopPropagation();
      openStemsModal(s);
    };

    const dlBtn = document.createElement("button");
    dlBtn.type = "button";
    dlBtn.className = "icon-only";
    dlBtn.innerHTML = SVG_DL;
    dlBtn.title = "下载";
    dlBtn.onclick = (e) => {
      e.stopPropagation();
      openDownloadFormatMenu(s, dlBtn);
    };

    const moreBtn = document.createElement("button");
    moreBtn.type = "button";
    moreBtn.className = "icon-only";
    moreBtn.innerHTML = SVG_MORE;
    moreBtn.title = "更多操作";
    moreBtn.onclick = (e) => {
      e.stopPropagation();
      openSongContextMenu(s, moreBtn);
    };

    actionsBot.append(stemsBtn, dlBtn, moreBtn);
    actionsCol.append(actionsTop, actionsBot);
    row.append(coverWrap, info, actionsCol);
    list.append(row);
  }
}

let ctxSong = null;
let dlMenuSongId = null;
function positionFloatingMenu(menu, anchorEl) {
  const r = anchorEl.getBoundingClientRect();
  menu.classList.add("open");
  const mw = menu.offsetWidth || 184;
  const mh = menu.offsetHeight || 240;
  const left = Math.min(window.innerWidth - mw - 12, Math.max(12, r.right - mw));
  const top = r.bottom + 6 + mh > window.innerHeight ? Math.max(12, r.top - mh - 6) : r.bottom + 6;
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
}
function closeDownloadFormatMenu() {
  $("song-dl-menu")?.classList.remove("open");
  dlMenuSongId = null;
}
let dlMenuSong = null;
function openDownloadFormatMenu(song, anchorEl) {
  const menu = $("song-dl-menu");
  if (!menu) return;
  if (dlMenuSongId === song.id && menu.classList.contains("open")) {
    closeDownloadFormatMenu();
    return;
  }
  closeSongContextMenu();
  dlMenuSongId = song.id;
  dlMenuSong = song;
  menu.querySelectorAll("[data-dl-fmt]").forEach((a) => {
    a.href = `/api/sessions/${song.id}/${a.dataset.dlFmt}`;
    a.download = `${(song.title || "未命名作品").replace(/[\\/:*?"<>|]/g, "_")}.${a.dataset.dlFmt}`;
  });
  positionFloatingMenu(menu, anchorEl);
}
$("song-dl-menu")?.addEventListener("click", (e) => {
  const evBtn = e.target.closest("[data-dl-evidence]");
  if (evBtn) {
    e.preventDefault();
    const song = dlMenuSong;
    closeDownloadFormatMenu();
    if (song) openEvidenceModal(song);
    return;
  }
  const link = e.target.closest("[data-dl-fmt]");
  if (!link) return;
  e.preventDefault();
  const url = link.getAttribute("href");
  const filename = link.getAttribute("download") || `${dlMenuSong?.title || "acemusic"}.${link.dataset.dlFmt}`;
  closeDownloadFormatMenu();
  triggerDownload(url, filename);
});
function closeSongContextMenu() {
  $("song-ctx-menu")?.classList.remove("open");
  ctxSong = null;
}
export function openSongContextMenu(song, anchorEl) {
  const menu = $("song-ctx-menu");
  if (ctxSong?.id === song.id && menu.classList.contains("open")) {
    closeSongContextMenu();
    return;
  }
  closeDownloadFormatMenu();
  ctxSong = song;
  positionFloatingMenu(menu, anchorEl);
}

$("song-ctx-menu")?.addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-ctx]");
  if (!btn || !ctxSong) return;
  const action = btn.dataset.ctx;
  if (action === "create") return;
  const song = ctxSong;
  closeSongContextMenu();
  if (action === "stems") {
    openStemsModal(song);
  } else if (action === "retake") {
    openRetakeWorkspace(song);
  } else if (action === "score") {
    await openDetail(song.id, false);
    $("btn-score-open").click();
  } else if (action === "cover") {
    setReference({ id: song.id, title: song.title, seconds: song.seconds }, "cover");
  } else if (action === "custom-cover") {
    setReference({ id: song.id, title: song.title, seconds: song.seconds }, "create");
  } else if (action === "reuse") {
    await openDetail(song.id, false);
    $("btn-reuse-inputs").click();
  } else if (action === "save-prompt") {
    await openDetail(song.id, false);
    $("btn-song-prompt-save").click();
  } else if (action === "download") {
    const fmt = $("dl-format").value || "mp3";
    triggerDownload(`/api/sessions/${song.id}/${fmt}`, `${song.title || "未命名作品"}.${fmt}`);
  } else if (action === "evidence") {
    openEvidenceModal(song);
  } else if (action === "detail") {
    await openDetail(song.id, false);
  } else if (action === "delete") {
    const ok = await showDialog({ title: t("lib.deleteTitle"), message: t("lib.deleteConfirm", { name: song.title || t("lib.untitled") }) });
    if (!ok) return;
    try {
      await api("/api/library", { action: "delete_song", id: song.id });
      if (state.playingId === song.id) { audio.pause(); state.playingId = null; }
      if (state.activeId === song.id) {
        state.activeId = null;
        state.activeDetail = null;
        $("detail-panel").classList.remove("open");
      }
      await loadLibrary();
    } catch (err) { showError(err.message); toast(err.message, "err"); }
  }
});

// --- Right Detail Drawer ---
// --- Workspace, Playlist, Sort & View Mode ---
$("workspace-select").onchange = (e) => {
  state.workspace = e.target.value;
  loadLibrary().catch((err) => showError(err.message));
};
$("playlist-filter").onchange = (e) => {
  state.playlist = e.target.value;
  loadLibrary().catch((err) => showError(err.message));
};
$("lib-sort").onchange = (e) => {
  state.sort = e.target.value;
  renderLibrary();
};
$("btn-lib-menu").onclick = (e) => {
  e.stopPropagation();
  $("lib-mgr-pop").classList.toggle("open");
};
$("detail-create-menu-btn").onclick = (e) => {
  e.stopPropagation();
  $("detail-create-menu").classList.toggle("open");
};
$("detail-create-menu").addEventListener("click", (e) => {
  if (e.target.closest(".ctx-item") || e.target.closest("#btn-download")) {
    $("detail-create-menu").classList.remove("open");
  }
});

document.addEventListener("click", (e) => {
  if ($("lib-mgr-pop").classList.contains("open") && !e.target.closest(".lib-menu-anchor")) {
    $("lib-mgr-pop").classList.remove("open");
  }
  if ($("detail-create-menu")?.classList.contains("open") && !e.target.closest(".detail-create-anchor")) {
    $("detail-create-menu").classList.remove("open");
  }
  if ($("song-ctx-menu")?.classList.contains("open") && !e.target.closest("#song-ctx-menu")) {
    closeSongContextMenu();
  }
  if ($("song-dl-menu")?.classList.contains("open") && !e.target.closest("#song-dl-menu")) {
    closeDownloadFormatMenu();
  }
});

async function runLibraryAction(action) {
  $("lib-mgr-pop").classList.remove("open");
  try {
    if (action === "create_workspace") {
      const name = await showDialog({ title: "新建工作区", message: "输入新工作区名称：", inputDefault: "" });
      if (!name) return;
      await api("/api/library", { action, name });
    } else if (action === "rename_workspace") {
      if (state.workspace === "default") return showError("默认工作区不能重命名");
      const cur = state.collections.workspaces.find((w) => w.id === state.workspace);
      const name = await showDialog({ title: "重命名工作区", message: "输入新名称：", inputDefault: cur?.name || "" });
      if (!name) return;
      await api("/api/library", { action, id: state.workspace, name });
    } else if (action === "delete_workspace") {
      if (state.workspace === "default") return showError("默认工作区不能删除");
      const ok = await showDialog({ title: "删除工作区", message: "确定删除当前工作区吗？" });
      if (!ok) return;
      await api("/api/library", { action, id: state.workspace });
      state.workspace = "default";
    } else if (action === "create_playlist") {
      const name = await showDialog({ title: "新建播放列表", message: "输入新播放列表名称：", inputDefault: "" });
      if (!name) return;
      await api("/api/library", { action, name });
    } else if (action === "rename_playlist") {
      if (!state.playlist) return showError("请先在筛选器中选择一个播放列表");
      const cur = state.collections.playlists.find((p) => p.id === state.playlist);
      const name = await showDialog({ title: "重命名播放列表", message: "输入新名称：", inputDefault: cur?.name || "" });
      if (!name) return;
      await api("/api/library", { action, id: state.playlist, name });
    } else if (action === "delete_playlist") {
      if (!state.playlist) return showError("请先在筛选器中选择一个播放列表");
      const ok = await showDialog({ title: "删除播放列表", message: "确定删除当前播放列表吗？" });
      if (!ok) return;
      await api("/api/library", { action, id: state.playlist });
      state.playlist = "";
    }
    await loadLibrary();
  } catch (err) { showError(err.message); }
}
document.querySelectorAll("[data-libact]").forEach((b) => { b.onclick = () => runLibraryAction(b.dataset.libact); });
$("btn-new-playlist").onclick = () => runLibraryAction("create_playlist");

$("btn-song-export").onclick = () => {
  const opts = state.activeDetail?.options;
  if (!opts) return;
  const blob = new Blob([JSON.stringify({ format: "acemusic-generation-inputs", ...opts }, null, 2)], { type: "application/json" });
  const name = `${($("detail-title").value || "song").replace(/[\\/:*?"<>|]/g, "_")}-inputs.json`;
  triggerDownload(blob, name);
};
