import { state, $, api, fmtTime, audio, SVG_PAUSE, SVG_PLAY, SOURCE_LABEL, MODEL_LABELS, fmtMeter, SVG_LIKE, SVG_DISLIKE, SVG_SHARE, SVG_LOCK, SVG_UNLOCK, SVG_NOTE, SVG_DL, SVG_MORE, showDialog, showError, toast, triggerDownload, openModal, closeModal } from "/core.js";
import { t } from "/i18n.js";
import { openDetail, playAudioSafe } from "/player-detail.js";
import { setRunningUI, pollEvents, songDrag, setReference, startRemixReference, setSingerRef, setStyleRef } from "/composer.js";
import { getReferenceCapabilities } from "/ref-controls.js";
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

export function buildLineageIndex(sessions = state.sessions) {
  const byId = new Map();
  const childrenById = new Map();
  for (const s of sessions || []) {
    if (!s?.id) continue;
    byId.set(s.id, s);
  }
  for (const s of byId.values()) {
    const pid = s.reference_id;
    if (pid && pid !== s.id && byId.has(pid)) {
      let arr = childrenById.get(pid);
      if (!arr) { arr = []; childrenById.set(pid, arr); }
      arr.push(s.id);
    }
  }
  const getRootId = (id) => {
    let cur = id;
    const seen = new Set([cur]);
    while (cur) {
      const pid = byId.get(cur)?.reference_id;
      if (!pid || !byId.has(pid) || seen.has(pid)) break;
      seen.add(pid);
      cur = pid;
    }
    return cur;
  };
  const getFamilyIds = (id) => {
    const root = getRootId(id);
    const out = new Set();
    const stack = [root];
    while (stack.length) {
      const cid = stack.pop();
      if (!cid || out.has(cid)) continue;
      out.add(cid);
      for (const ch of childrenById.get(cid) || []) {
        if (!out.has(ch)) stack.push(ch);
      }
    }
    return out;
  };
  const getDescendantCount = (id) => Math.max(0, getFamilyIdsFrom(id) - 1);
  const getFamilyIdsFrom = (id) => {
    const out = new Set();
    const stack = [id];
    while (stack.length) {
      const cid = stack.pop();
      if (!cid || out.has(cid)) continue;
      out.add(cid);
      for (const ch of childrenById.get(cid) || []) {
        if (!out.has(ch)) stack.push(ch);
      }
    }
    return out.size;
  };
  return { byId, childrenById, getRootId, getFamilyIds, getDescendantCount };
}

export function setFamilyFilter(songId) {
  if (!songId) {
    state.familyRootId = null;
  } else {
    const idx = buildLineageIndex(state.sessions);
    state.familyRootId = idx.getRootId(songId);
  }
  renderLibrary();
}

export function filteredSessions() {
  if (state.familyRootId) {
    const idx = buildLineageIndex(state.sessions);
    const family = idx.getFamilyIds(state.familyRootId);
    const list = state.sessions.filter((s) => s.status === "complete" && family.has(s.id));
    if (list.length) {
      if (state.sort === "oldest") return [...list].sort((a, b) => (a.updated || 0) - (b.updated || 0));
      if (state.sort === "title") return [...list].sort((a, b) => String(a.title || "").localeCompare(String(b.title || ""), "zh-CN"));
      return list;
    }
    state.familyRootId = null;
  }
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

let albumMetaMap = {};
let editingAlbumId = null;

export function getAlbumMeta(albumId) {
  return albumMetaMap[albumId] || {};
}

export function renderAlbumBanner() {
  const banner = $("album-banner");
  if (!banner) return;
  if (!state.playlist) {
    banner.hidden = true;
    return;
  }
  const pl = (state.collections.playlists || []).find((p) => p.id === state.playlist);
  if (!pl) {
    banner.hidden = true;
    return;
  }
  const meta = getAlbumMeta(pl.id);
  const cover = $("album-banner-cover");
  if (cover) {
    cover.src = meta.has_cover && meta.cover_url ? `${meta.cover_url}?v=${Date.now()}` : "/logo.jpg";
  }
  $("album-banner-name").textContent = pl.name || pl.id;
  const count = Array.isArray(pl.songs) ? pl.songs.length : 0;
  const metaParts = [meta.artist, meta.genre, meta.release_date, t("album.trackCount", { count })].filter(Boolean);
  $("album-banner-meta").textContent = metaParts.join(" · ");
  const descEl = $("album-banner-desc");
  descEl.textContent = meta.description || "";
  descEl.hidden = !meta.description;
  banner.hidden = false;
}

export function openAlbumMetaModal(albumId) {
  const pl = (state.collections.playlists || []).find((p) => p.id === albumId);
  if (!pl) return showError(t("ui.j019"));
  editingAlbumId = albumId;
  const meta = getAlbumMeta(albumId);
  $("album-meta-cover").src = meta.has_cover && meta.cover_url ? `${meta.cover_url}?v=${Date.now()}` : "/logo.jpg";
  $("album-meta-name").value = pl.name || "";
  $("album-meta-artist").value = meta.artist || "";
  $("album-meta-genre").value = meta.genre || "";
  $("album-meta-date").value = meta.release_date || "";
  $("album-meta-desc").value = meta.description || "";
  openModal("modal-album-meta");
}

export function applyCollections(data) {
  const workspaces = Array.isArray(data?.workspaces) ? data.workspaces : [];
  const playlists = Array.isArray(data?.playlists) ? data.playlists : [];
  state.collections = { workspaces, playlists };
  if (state.workspace && state.workspace !== "default" && !workspaces.some((w) => w.id === state.workspace)) {
    state.workspace = "default";
  }
  if (state.playlist && !playlists.some((p) => p.id === state.playlist)) {
    state.playlist = "";
  }
  syncCollectionSelects();
  renderAlbumBanner();
  window.dispatchEvent(new CustomEvent("studio-collections-updated"));
}

export async function loadCollections() {
  const [data, metaRes] = await Promise.all([
    api("/api/library"),
    api("/api/studio/albums").catch(() => null),
  ]);
  if (metaRes?.albums && typeof metaRes.albums === "object") {
    albumMetaMap = metaRes.albums;
  }
  applyCollections(data);
  return data;
}

export async function mutateLibrary(payload) {
  const data = await api("/api/library", payload);
  if (data?.workspaces || data?.playlists) applyCollections(data);
  return data;
}

export function getSongAlbumIds(songId) {
  const ids = new Set();
  for (const pl of state.collections.playlists || []) {
    if (Array.isArray(pl.songs) && pl.songs.includes(songId)) ids.add(pl.id);
  }
  return ids;
}

export async function toggleSongInAlbum(albumId, songId) {
  if (!albumId || !songId) return;
  const pl = (state.collections.playlists || []).find((p) => p.id === albumId);
  const albumName = pl?.name || albumId;
  const inAlbum = getSongAlbumIds(songId).has(albumId);
  await mutateLibrary({ action: inAlbum ? "remove_song" : "add_song", id: albumId, song: songId });
  toast(t(inAlbum ? "album.removed" : "album.added", { name: albumName }));
  if (state.playlist === albumId) {
    await loadLibrary();
  }
}

export async function createAlbumWithSong(songId) {
  const name = await showDialog({ title: t("ui.h275"), message: t("ui.j018"), inputDefault: "" });
  if (!name) return;
  const res = await mutateLibrary({ action: "create_playlist", name });
  const pls = Array.isArray(res?.playlists) ? res.playlists : [];
  const created = [...pls].reverse().find((p) => p.name === name) || pls.at(-1);
  if (created?.id && songId) {
    await mutateLibrary({ action: "add_song", id: created.id, song: songId });
    toast(t("album.added", { name: created.name || name }));
  }
}

function syncCollectionSelects() {
  const wss = state.collections.workspaces || [];
  const pls = state.collections.playlists || [];
  for (const selId of ["workspace-select", "detail-workspace"]) {
    const sel = $(selId);
    if (!sel) continue;
    sel.replaceChildren();
    const defOpt = document.createElement("option");
    defOpt.value = "default";
    defOpt.textContent = t("ui.h448");
    sel.append(defOpt);
    for (const w of wss) {
      if (w.id === "default") continue;
      const opt = document.createElement("option");
      opt.value = w.id;
      opt.textContent = w.name || w.id;
      sel.append(opt);
    }
    const target = state.workspace || "default";
    sel.value = [...sel.options].some((o) => o.value === target) ? target : "default";
  }
  const pf = $("playlist-filter");
  if (pf) {
    pf.replaceChildren();
    const allOpt = document.createElement("option");
    allOpt.value = "";
    allOpt.textContent = t("album.all");
    pf.append(allOpt);
    for (const p of pls) {
      const opt = document.createElement("option");
      opt.value = p.id;
      const count = Array.isArray(p.songs) ? p.songs.length : 0;
      opt.textContent = `${p.name || p.id} (${count})`;
      pf.append(opt);
    }
    const target = state.playlist || "";
    pf.value = [...pf.options].some((o) => o.value === target) ? target : "";
  }
}

export async function loadLibrary() {
  await loadCollections().catch(() => null);
  const seen = new Set();
  const sessions = [];
  let offset = 0;
  // shortcut: caps client-side paging at 50 pages; switch to server-side search/paging for multi-thousand-song libraries
  for (let pageIdx = 0; pageIdx < 50; pageIdx++) {
    const qs = new URLSearchParams({ limit: "100", offset: String(offset), workspace: state.workspace || "default" });
    if (state.playlist) qs.set("playlist", state.playlist);
    const data = await api(`/api/sessions?${qs.toString()}`);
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
  const lineage = buildLineageIndex(state.sessions);
  const items = filteredSessions();
  const famBanner = $("family-banner");
  if (famBanner) {
    if (state.familyRootId && lineage.byId.has(state.familyRootId)) {
      const rootSong = lineage.byId.get(state.familyRootId);
      $("family-banner-text").textContent = t("lineage.familyBanner", { name: rootSong.title || t("lib.untitled"), n: items.length });
      famBanner.hidden = false;
    } else {
      famBanner.hidden = true;
    }
  }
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
    row.dataset.songId = s.id;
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
    const coverCount = lineage.getDescendantCount(s.id);
    if (coverCount > 0) {
      const ccBtn = document.createElement("button");
      ccBtn.type = "button";
      ccBtn.className = "cover-count-badge";
      ccBtn.textContent = t("lineage.coverCount", { n: coverCount });
      ccBtn.title = t("lineage.filterFamily");
      ccBtn.onclick = (e) => {
        e.stopPropagation();
        setFamilyFilter(state.familyRootId === lineage.getRootId(s.id) ? null : s.id);
      };
      titleRow.append(ccBtn);
    }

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

    let lineageRow = null;
    if (s.reference_id || s.reference_title) {
      const refSong = s.reference_id ? lineage.byId.get(s.reference_id) : null;
      const parentName = refSong?.title || s.reference_title || t("lib.untitled");
      const lineageLink = document.createElement("button");
      lineageLink.type = "button";
      lineageLink.className = "song-lineage-link";
      lineageLink.textContent = t("lineage.from", { name: parentName });
      if (s.reference_id) {
        lineageLink.onmouseenter = () => {
          document.querySelector(`.song-item[data-song-id="${s.reference_id}"]`)?.classList.add("lineage-highlight");
        };
        lineageLink.onmouseleave = () => {
          document.querySelector(`.song-item[data-song-id="${s.reference_id}"]`)?.classList.remove("lineage-highlight");
        };
      }
      lineageLink.onclick = (e) => {
        e.stopPropagation();
        if (s.reference_id && lineage.byId.has(s.reference_id)) {
          openDetail(s.reference_id, false);
        } else {
          toast(t("lineage.missingOriginal"), "err");
        }
      };
      lineageRow = document.createElement("div");
      lineageRow.className = "song-lineage-row";
      lineageRow.append(lineageLink);
      if (s.model) {
        const modelTag = document.createElement("span");
        modelTag.className = "song-model-tag";
        modelTag.textContent = `· ${MODEL_LABELS[s.model] || s.model}`;
        lineageRow.append(modelTag);
      }
    }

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

    const lockBtn = document.createElement("button");
    lockBtn.type = "button";
    const isLocked = Boolean(s.locked);
    lockBtn.className = `react-btn${isLocked ? " is-locked" : ""}`;
    lockBtn.innerHTML = isLocked ? SVG_LOCK : SVG_UNLOCK;
    lockBtn.title = isLocked ? t("song.unlock") : t("song.lock");
    lockBtn.setAttribute("aria-pressed", String(isLocked));
    lockBtn.onclick = async (e) => {
      e.stopPropagation();
      const next = !Boolean(s.locked);
      try {
        await api(`/api/studio/sessions/${s.id}/lock`, { locked: next });
        toast(next ? t("song.locked") : t("song.unlocked"), "ok");
        if (state.activeId === s.id) await openDetail(s.id, false);
        await loadLibrary();
      } catch (err) {
        showError(err.message);
      }
    };

    reactions.append(likeBtn, dislikeBtn, shareBtn, lockBtn);
    if (lineageRow) info.append(titleRow, sub, lineageRow, reactions);
    else info.append(titleRow, sub, reactions);

    const actionsCol = document.createElement("div");
    actionsCol.className = "song-actions-col";

    const actionsTop = document.createElement("div");
    actionsTop.className = "song-actions-top";
    const segGroup = document.createElement("div");
    segGroup.className = "ref-seg-group";

    const coverBtn = document.createElement("button");
    coverBtn.type = "button";
    coverBtn.className = "ref-seg-btn primary";
    coverBtn.title = t("ref.btnCoverTip");
    coverBtn.innerHTML = `${SVG_NOTE}<span>${t("ref.btnCoverShort")}</span>`;
    coverBtn.onclick = (e) => {
      e.stopPropagation();
      setReference({ id: s.id, title: s.title, seconds: s.seconds });
    };

    const voiceBtn = document.createElement("button");
    voiceBtn.type = "button";
    voiceBtn.className = "ref-seg-btn ref-seg-vs";
    voiceBtn.title = t("ref.btnVoiceTip");
    voiceBtn.textContent = t("ref.btnVoiceShort");
    voiceBtn.onclick = (e) => {
      e.stopPropagation();
      setSingerRef({ id: s.id, title: s.title, seconds: s.seconds });
    };

    const div = document.createElement("span");
    div.className = "ref-seg-div ref-seg-vs";
    div.setAttribute("aria-hidden", "true");

    const styleBtn = document.createElement("button");
    styleBtn.type = "button";
    styleBtn.className = "ref-seg-btn ref-seg-vs";
    styleBtn.title = t("ref.btnStyleTip");
    styleBtn.textContent = t("ref.btnStyleShort");
    styleBtn.onclick = (e) => {
      e.stopPropagation();
      setStyleRef({ id: s.id, title: s.title, seconds: s.seconds });
    };

    segGroup.append(coverBtn, voiceBtn, div, styleBtn);
    actionsTop.append(segGroup);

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
  const menu = $("song-ctx-menu");
  menu?.classList.remove("open");
  menu?.querySelectorAll(".ctx-sub-wrap.open").forEach((el) => el.classList.remove("open"));
  ctxSong = null;
}
function renderSongCtxAlbums(song) {
  const wrap = $("song-ctx-albums");
  if (!wrap) return;
  wrap.replaceChildren();
  const pls = state.collections.playlists || [];
  const songAlbums = getSongAlbumIds(song.id);
  for (const pl of pls) {
    const item = document.createElement("button");
    item.type = "button";
    const active = songAlbums.has(pl.id);
    item.className = `ctx-item${active ? " is-active" : ""}`;
    const name = document.createElement("span");
    name.textContent = pl.name || pl.id;
    item.append(name);
    if (active) {
      const check = document.createElement("span");
      check.className = "ctx-check";
      check.textContent = "✓";
      item.append(check);
    }
    item.onclick = async (e) => {
      e.stopPropagation();
      closeSongContextMenu();
      try {
        await toggleSongInAlbum(pl.id, song.id);
      } catch (err) {
        showError(err.message);
      }
    };
    wrap.append(item);
  }
  if (pls.length) {
    const sep = document.createElement("hr");
    sep.className = "pop-sep";
    wrap.append(sep);
  }
  const addNew = document.createElement("button");
  addNew.type = "button";
  addNew.className = "ctx-item";
  addNew.textContent = `+ ${t("album.newAndAdd")}`;
  addNew.onclick = async (e) => {
    e.stopPropagation();
    closeSongContextMenu();
    try {
      await createAlbumWithSong(song.id);
    } catch (err) {
      showError(err.message);
    }
  };
  wrap.append(addNew);
  const removeTargets = state.playlist && songAlbums.has(state.playlist)
    ? [state.playlist]
    : [...songAlbums];
  if (removeTargets.length) {
    const removeBtn = document.createElement("button");
    removeBtn.type = "button";
    removeBtn.className = "ctx-item danger";
    removeBtn.textContent = t("album.removeFromCurrent");
    removeBtn.onclick = async (e) => {
      e.stopPropagation();
      closeSongContextMenu();
      try {
        for (const albumId of removeTargets) {
          if (getSongAlbumIds(song.id).has(albumId)) {
            await toggleSongInAlbum(albumId, song.id);
          }
        }
      } catch (err) {
        showError(err.message);
      }
    };
    wrap.append(removeBtn);
  }
}

export function openSongContextMenu(song, anchorEl) {
  const menu = $("song-ctx-menu");
  if (ctxSong?.id === song.id && menu.classList.contains("open")) {
    closeSongContextMenu();
    return;
  }
  closeDownloadFormatMenu();
  ctxSong = song;
  const ctxDelBtn = menu?.querySelector('[data-ctx="delete"]');
  if (ctxDelBtn) {
    ctxDelBtn.disabled = Boolean(song.locked);
    ctxDelBtn.title = song.locked ? t("song.lockedDeleteBlocked") : "";
  }
  const caps = getReferenceCapabilities(state.modelInfo);
  const ctxSinger = menu?.querySelector('[data-ctx="same-singer"]');
  const ctxStyle = menu?.querySelector('[data-ctx="same-style"]');
  if (ctxSinger) ctxSinger.hidden = !caps.voiceStyleRefs;
  if (ctxStyle) ctxStyle.hidden = !caps.voiceStyleRefs;
  renderSongCtxAlbums(song);
  positionFloatingMenu(menu, anchorEl);
}

$("song-ctx-menu")?.addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-ctx]");
  if (!btn || !ctxSong) return;
  const action = btn.dataset.ctx;
  if (action === "create" || action === "album") {
    const wrap = btn.closest(".ctx-sub-wrap");
    if (wrap) {
      const willOpen = !wrap.classList.contains("open");
      $("song-ctx-menu")?.querySelectorAll(".ctx-sub-wrap.open").forEach((el) => el.classList.remove("open"));
      wrap.classList.toggle("open", willOpen);
    }
    return;
  }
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
  } else if (action === "remix") {
    startRemixReference(song);
  } else if (action === "same-singer") {
    setSingerRef({ id: song.id, title: song.title, seconds: song.seconds });
  } else if (action === "same-style") {
    setStyleRef({ id: song.id, title: song.title, seconds: song.seconds });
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
    if (song.locked) {
      toast(t("song.lockedDeleteBlocked"), "err");
      return;
    }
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
  renderAlbumBanner();
  loadLibrary().catch((err) => showError(err.message));
};
$("btn-album-banner-edit")?.addEventListener("click", () => {
  if (state.playlist) openAlbumMetaModal(state.playlist);
});
$("album-banner-cover")?.addEventListener("click", () => {
  if (state.playlist) openAlbumMetaModal(state.playlist);
});
$("btn-album-cover-upload")?.addEventListener("click", () => $("album-cover-input")?.click());
$("album-cover-input")?.addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  e.target.value = "";
  if (!file || !editingAlbumId) return;
  try {
    const res = await fetch(`/api/studio/albums/${editingAlbumId}/cover`, {
      method: "POST",
      headers: { "Content-Type": file.type || "image/jpeg" },
      body: file,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    const cur = albumMetaMap[editingAlbumId] || { id: editingAlbumId };
    cur.has_cover = true;
    cur.cover_url = data.cover_url || `/api/studio/albums/${editingAlbumId}/cover`;
    albumMetaMap[editingAlbumId] = cur;
    $("album-meta-cover").src = `${cur.cover_url}?v=${Date.now()}`;
    renderAlbumBanner();
    toast(t("album.coverSaved"), "ok");
  } catch (err) {
    showError(err.message);
  }
});
$("btn-album-meta-save")?.addEventListener("click", async () => {
  if (!editingAlbumId) return;
  const aid = editingAlbumId;
  const pl = (state.collections.playlists || []).find((p) => p.id === aid);
  const nextName = $("album-meta-name").value.trim();
  const payload = {
    artist: $("album-meta-artist").value.trim(),
    genre: $("album-meta-genre").value.trim(),
    release_date: $("album-meta-date").value.trim(),
    description: $("album-meta-desc").value.trim(),
  };
  try {
    if (nextName && pl && nextName !== pl.name) {
      await mutateLibrary({ action: "rename_playlist", id: aid, name: nextName });
    }
    const res = await api(`/api/studio/albums/${aid}`, payload);
    if (res?.album) albumMetaMap[aid] = res.album;
    renderAlbumBanner();
    closeModal("modal-album-meta");
    toast(t("album.saved"), "ok");
  } catch (err) {
    showError(err.message);
  }
});
$("lib-sort").onchange = (e) => {
  state.sort = e.target.value;
  renderLibrary();
};
$("btn-exit-family")?.addEventListener("click", () => setFamilyFilter(null));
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
      const name = await showDialog({ title: t("ui.h274"), message: t("ui.j011"), inputDefault: "" });
      if (!name) return;
      const res = await mutateLibrary({ action, name });
      const created = res?.workspaces?.at(-1);
      if (created?.id) state.workspace = created.id;
    } else if (action === "rename_workspace") {
      if (state.workspace === "default") return showError(t("ui.j012"));
      const cur = state.collections.workspaces.find((w) => w.id === state.workspace);
      const name = await showDialog({ title: t("ui.j013"), message: t("ui.j014"), inputDefault: cur?.name || "" });
      if (!name) return;
      await mutateLibrary({ action, id: state.workspace, name });
    } else if (action === "delete_workspace") {
      if (state.workspace === "default") return showError(t("ui.j015"));
      const ok = await showDialog({ title: t("ui.j016"), message: t("ui.j017") });
      if (!ok) return;
      await mutateLibrary({ action, id: state.workspace });
      state.workspace = "default";
    } else if (action === "create_playlist") {
      const name = await showDialog({ title: t("ui.h275"), message: t("ui.j018"), inputDefault: "" });
      if (!name) return;
      const res = await mutateLibrary({ action, name });
      const created = res?.playlists?.at(-1);
      if (created?.id) state.playlist = created.id;
    } else if (action === "edit_playlist") {
      if (!state.playlist) return showError(t("ui.j019"));
      openAlbumMetaModal(state.playlist);
      return;
    } else if (action === "rename_playlist") {
      if (!state.playlist) return showError(t("ui.j019"));
      const cur = state.collections.playlists.find((p) => p.id === state.playlist);
      const name = await showDialog({ title: t("ui.j020"), message: t("ui.j014"), inputDefault: cur?.name || "" });
      if (!name) return;
      await mutateLibrary({ action, id: state.playlist, name });
    } else if (action === "delete_playlist") {
      if (!state.playlist) return showError(t("ui.j021"));
      const ok = await showDialog({ title: t("ui.j021"), message: t("ui.j022") });
      if (!ok) return;
      await mutateLibrary({ action, id: state.playlist });
      state.playlist = "";
    }
    await loadLibrary();
  } catch (err) { showError(err.message); }
}
document.querySelectorAll("[data-libact]").forEach((b) => { b.onclick = () => runLibraryAction(b.dataset.libact); });

$("btn-song-export").onclick = () => {
  const opts = state.activeDetail?.options;
  if (!opts) return;
  const blob = new Blob([JSON.stringify({ format: "acemusic-generation-inputs", ...opts }, null, 2)], { type: "application/json" });
  const name = `${($("detail-title").value || "song").replace(/[\\/:*?"<>|]/g, "_")}-inputs.json`;
  triggerDownload(blob, name);
};
