// Unified Model Hub view: generation models, addons, audio.cpp, python tools, picture/video models, and LoRAs.
import { $, api, activeModel, showDialog, toast } from "/core.js";
import { t } from "/i18n.js";
import { switchModelTo, refreshStatus } from "/settings.js";

let hubEl = null;
let currentTab = "generation";
let installedOnly = false;
let searchQuery = "";
let picKindFilter = "all"; // all | image | video
let lastSnapshot = null;
let pictureData = null;
let loraData = null;
let loraCatalog = null;
let loraBaseFilter = "all"; // all | flash | ace-step-1.5
let pollTimer = null;
let isOpen = false;
let wasBusy = false;
let dismissedErrorKey = "";
const step15Recipe = { lm: "4B", vae: "official", dit: "xl-sft" };
let selectedSdEngine = null;

const MODEL_DESCRIPTIONS = {
  flash: "综合首选，支持流式生成、局部重绘与 LoRA 挂载。",
  yue2: "中文流行与人声表现突出，支持旋律规划与整曲生成。",
  "ace-step-1.5": "开源模块化整曲模型，支持 0.6B/4B LM 与 2B/4B DiT 组合。",
  "ace-step-1.0": "开源经典整曲模型，轻量稳定。",
};

const AUDIOCPP_GROUPS = [
  { kind: "sep", label: "多轨分离 (Separation)" },
  { kind: "midi", label: "音频转 MIDI (Transcription)" },
  { kind: "asr", label: "歌词识别与对齐 (ASR)" },
  { kind: "svc", label: "歌声转换 (SVC)" },
  { kind: "svs", label: "歌声合成 (SVS)" },
];

function fmtBytes(bytes) {
  if (!bytes || bytes <= 0) return "--";
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(2)} GB`;
  if (bytes >= 1e6) return `${(bytes / 1e6).toFixed(0)} MB`;
  return `${Math.round(bytes / 1e3)} KB`;
}

function el(tag, cls = "", text = "") {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== "") node.textContent = text;
  return node;
}

function stopPoll() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

function ensurePoll() {
  const busy = Boolean(lastSnapshot?.job?.active || lastSnapshot?.audiocpp?.job?.active);
  if (busy && isOpen && !pollTimer) {
    pollTimer = setInterval(() => loadHub(false), 1500);
  } else if ((!busy || !isOpen) && pollTimer) {
    stopPoll();
  }
}

function matchesSearch(...fields) {
  const q = searchQuery.trim().toLowerCase();
  if (!q) return true;
  return fields.some((f) => String(f || "").toLowerCase().includes(q));
}

function ensureHubShell() {
  if (hubEl) return hubEl;
  const appMain = document.querySelector(".app-main");
  if (!appMain) return null;

  hubEl = el("section", "model-hub-view");
  hubEl.id = "model-hub-view";
  hubEl.hidden = true;
  hubEl.innerHTML = `
    <header class="mh-header">
      <div class="mh-title-wrap">
        <h2 class="mh-title" data-i18n="hub.title">模型中心</h2>
        <div class="mh-storage-meta">
          <span class="mh-storage-pill"><span id="mh-storage-path" class="mh-storage-path">--</span></span>
          <span id="mh-storage-used" class="mh-storage-pill">已用 --</span>
          <span id="mh-storage-free" class="mh-storage-pill">可用 --</span>
        </div>
      </div>
      <div class="mh-toolbar">
        <select id="mh-source-select" aria-label="下载源">
          <option value="auto">源：自动探测</option>
          <option value="modelscope">源：ModelScope</option>
          <option value="huggingface">源：HuggingFace</option>
        </select>
        <input id="mh-search" type="search" placeholder="搜索模型名称或类型" />
        <label class="mh-filter-toggle">
          <input id="mh-installed-only" type="checkbox" />
          <span>仅看已安装</span>
        </label>
        <button id="mh-refresh-btn" type="button" class="mh-btn">刷新</button>
      </div>
    </header>
    <div id="mh-job-bar" class="mh-job-bar" hidden>
      <div class="mh-job-info">
        <div id="mh-job-msg" class="mh-job-msg"></div>
        <div id="mh-job-track" class="mh-job-track"><div id="mh-job-fill" class="mh-job-fill"></div></div>
      </div>
      <span id="mh-job-pct"></span>
      <button id="mh-job-cancel" type="button" class="mh-btn danger">取消</button>
      <button id="mh-job-dismiss" type="button" class="mh-btn" hidden>关闭</button>
    </div>
    <nav id="mh-tabs" class="mh-tabs" aria-label="模型分类">
      <button type="button" class="mh-tab active" data-tab="generation"><span>核心生成模型</span><span class="mh-tab-count" data-count="generation"></span></button>
      <button type="button" class="mh-tab" data-tab="addons"><span>扒谱与扩展</span><span class="mh-tab-count" data-count="addons"></span></button>
      <button type="button" class="mh-tab" data-tab="audiotools"><span>音频工具</span><span class="mh-tab-count" data-count="audiotools"></span></button>
      <button type="button" class="mh-tab" data-tab="lora"><span>LoRA 微调</span><span class="mh-tab-count" data-count="lora"></span></button>
    </nav>
    <div id="mh-body" class="mh-body"></div>
  `;
  appMain.appendChild(hubEl);

  hubEl.querySelectorAll(".mh-tab").forEach((btn) => {
    btn.onclick = () => {
      currentTab = btn.dataset.tab;
      hubEl.querySelectorAll(".mh-tab").forEach((b) => b.classList.toggle("active", b === btn));
      if (currentTab === "picture" && !pictureData) loadPictureCatalog(false);
      if (currentTab === "lora") {
        if (!loraData) loadLoras();
        if (!loraCatalog) loadLoraCatalog(false);
      }
      renderBody();
    };
  });

  hubEl.querySelector("#mh-search").oninput = (e) => {
    searchQuery = e.target.value || "";
    renderBody();
  };
  hubEl.querySelector("#mh-installed-only").onchange = (e) => {
    installedOnly = Boolean(e.target.checked);
    renderBody();
  };
  hubEl.querySelector("#mh-refresh-btn").onclick = () => {
    if (currentTab === "picture") loadPictureCatalog(true);
    if (currentTab === "lora") {
      loadLoras();
      loadLoraCatalog(true);
    }
    loadHub(currentTab === "picture");
  };
  hubEl.querySelector("#mh-source-select").onchange = async (e) => {
    try {
      await api("/api/studio/models/hub/source", { model_source: e.target.value });
      toast(`下载源已切换为 ${e.target.value}`);
    } catch (err) {
      toast(err.message, "err");
    }
  };
  hubEl.querySelector("#mh-job-cancel").onclick = async () => {
    try {
      await api("/api/studio/models/hub/cancel", {});
      toast("已取消下载");
      loadHub(false);
    } catch (err) {
      toast(err.message, "err");
    }
  };
  hubEl.querySelector("#mh-job-dismiss").onclick = () => {
    const hubJob = lastSnapshot?.job;
    const acJob = lastSnapshot?.audiocpp?.job;
    const errJob = hubJob?.error ? hubJob : (acJob?.error ? acJob : null);
    dismissedErrorKey = errJob ? `${errJob.target_id || errJob.target || ""}:${errJob.error || ""}` : "__dismissed__";
    renderJobBar();
  };

  return hubEl;
}

async function installItem(payload, label) {
  try {
    await api("/api/studio/models/hub/install", payload);
    toast(`已加入下载队列：${label}`);
    await loadHub(false);
    ensurePoll();
  } catch (err) {
    toast(err.message, "err");
  }
}

async function deleteItem(kind, id, label) {
  const ok = await showDialog({
    title: `删除模型：${label}`,
    message: `此操作将永久删除本地模型「${label}」，删除后需重新下载才能使用。请输入 yes 以确认删除。`,
    confirmText: "yes",
    confirmPlaceholder: "输入 yes 确认删除",
    okLabel: "确认删除",
    danger: true,
  });
  if (!ok) return;
  try {
    const res = await api("/api/studio/models/hub/delete", { kind, id });
    toast(`已删除 ${label}，释放 ${fmtBytes(res.freed_bytes || 0)}`);
    await loadHub(currentTab === "picture");
  } catch (err) {
    toast(err.message, "err");
  }
}

function updateTabCounts() {
  if (!hubEl) return;
  const setCount = (tab, text) => {
    const badge = hubEl.querySelector(`.mh-tab-count[data-count="${tab}"]`);
    if (!badge) return;
    badge.textContent = text;
    badge.hidden = !text;
  };
  const gen = lastSnapshot?.generation || [];
  setCount("generation", gen.length ? `${gen.filter((m) => m.installed).length}/${gen.length}` : "");
  const addons = lastSnapshot?.addons || [];
  setCount("addons", addons.length ? `${addons.filter((a) => a.installed).length}/${addons.length}` : "");
  const py = lastSnapshot?.python_tools || [];
  const ac = lastSnapshot?.audiocpp?.models || [];
  const audioTotal = py.length + ac.length;
  const audioInst = py.filter((x) => x.installed).length + ac.filter((x) => x.installed).length;
  setCount("audiotools", audioTotal ? `${audioInst}/${audioTotal}` : "");
  const pic = pictureData?.models || [];
  setCount("picture", pic.length ? `${pic.filter((m) => m.installed).length}/${pic.length}` : "");
  const loras = loraData?.items;
  setCount("lora", Array.isArray(loras) ? String(loras.length) : "");
}

function renderJobBar() {
  if (!hubEl) return;
  const bar = hubEl.querySelector("#mh-job-bar");
  const msg = hubEl.querySelector("#mh-job-msg");
  const track = hubEl.querySelector("#mh-job-track");
  const pctEl = hubEl.querySelector("#mh-job-pct");
  const fill = hubEl.querySelector("#mh-job-fill");
  const cancelBtn = hubEl.querySelector("#mh-job-cancel");
  const dismissBtn = hubEl.querySelector("#mh-job-dismiss");

  const hubJob = lastSnapshot?.job;
  const acJob = lastSnapshot?.audiocpp?.job;
  const activeJob = hubJob?.active ? hubJob : (acJob?.active ? acJob : null);
  if (activeJob) dismissedErrorKey = "";
  const errJob = !activeJob
    ? (hubJob?.error && hubJob.stage !== "cancelled" ? hubJob : (acJob?.error && acJob.stage !== "cancelled" ? acJob : null))
    : null;
  const errKey = errJob ? `${errJob.target_id || errJob.target || ""}:${errJob.error || ""}` : "";
  const job = activeJob || (errJob && errKey !== dismissedErrorKey ? errJob : null);

  if (!job) {
    bar.hidden = true;
    return;
  }
  const isError = Boolean(!job.active && job.error);
  bar.hidden = false;
  bar.classList.toggle("is-error", isError);
  const qLen = lastSnapshot?.queue_len || 0;
  const qSuffix = job.active && qLen > 0 ? `（队列剩余 ${qLen} 项）` : "";
  msg.textContent = `${job.message || job.error || ""}${qSuffix}`;
  track.hidden = isError;
  const pct = typeof job.percent === "number" ? Math.round(job.percent) : null;
  pctEl.textContent = !isError && pct != null ? `${pct}%` : "";
  fill.style.width = isError ? "0%" : `${pct != null ? Math.max(2, pct) : (job.active ? 15 : 0)}%`;
  cancelBtn.hidden = !job.active;
  dismissBtn.hidden = !isError;
}

function renderGenerationTab(body) {
  const models = lastSnapshot?.generation || [];
  const curActive = lastSnapshot?.active_model || activeModel();
  const grid = el("div", "mh-grid mh-grid-wide");
  let shown = 0;

  for (const m of models) {
    if (installedOnly && !m.installed) continue;
    if (!matchesSearch(m.id, m.label, MODEL_DESCRIPTIONS[m.id])) continue;
    shown++;

    const card = el("div", `mh-card${m.id === curActive ? " is-active" : ""}`);
    const head = el("div", "mh-card-head");
    head.appendChild(el("div", "mh-card-title", m.label));
    const badges = el("div", "mh-badges");
    if (m.id === curActive) badges.appendChild(el("span", "mh-badge active", "当前使用"));
    badges.appendChild(el("span", `mh-badge ${m.installed ? "ok" : ""}`, m.installed ? "已安装" : "未安装"));
    head.appendChild(badges);
    card.appendChild(head);
    card.appendChild(el("p", "mh-card-desc", MODEL_DESCRIPTIONS[m.id] || ""));

    if (m.id === "flash" && Array.isArray(m.sub_items) && m.sub_items.length) {
      const subList = el("div", "mh-sub-list");
      for (const s of m.sub_items) {
        if (installedOnly && !s.installed) continue;
        const row = el("div", "mh-sub-row");
        const left = el("div", "mh-sub-left");
        left.appendChild(el("span", `mh-badge ${s.installed ? "ok" : ""}`, s.installed ? "已下" : "未下"));
        left.appendChild(el("span", "mh-sub-name", s.label));
        row.appendChild(left);
        const right = el("div", "mh-card-actions");
        const sz = s.installed ? fmtBytes(s.size_bytes) : `约 ${fmtBytes(s.approx_download_bytes)}`;
        right.appendChild(el("span", "mh-card-meta", sz));
        const btn = el("button", `mh-btn ${s.installed ? "" : "primary"}`, s.installed ? "校验" : "下载");
        btn.onclick = () => installItem(
          s.group === "drafter"
            ? { kind: "drafter", id: "drafter" }
            : { kind: "precision", id: s.id },
          s.label,
        );
        right.appendChild(btn);
        if (s.installed) {
          const del = el("button", "mh-btn danger", "删除");
          del.onclick = () => deleteItem(s.group === "drafter" ? "drafter" : "precision", s.id, s.label);
          right.appendChild(del);
        }
        row.appendChild(right);
        subList.appendChild(row);
      }
      card.appendChild(subList);
    }

    if (m.id === "ace-step-1.5") {
      const rbar = el("div", "mh-recipe-bar");
      const selLm = el("select");
      ["4B", "0.6B"].forEach((v) => {
        const o = el("option", "", `LM ${v}`);
        o.value = v;
        if (v === step15Recipe.lm) o.selected = true;
        selLm.appendChild(o);
      });
      selLm.onchange = () => { step15Recipe.lm = selLm.value; };
      const selVae = el("select");
      [["official", "官方 VAE"], ["scragvae", "ScragVAE"]].forEach(([v, lbl]) => {
        const o = el("option", "", lbl);
        o.value = v;
        if (v === step15Recipe.vae) o.selected = true;
        selVae.appendChild(o);
      });
      selVae.onchange = () => { step15Recipe.vae = selVae.value; };
      const selDit = el("select");
      [["xl-sft", "DiT 4B XL-SFT"], ["xl-turbo", "DiT 4B XL-Turbo"], ["sft", "DiT 2B SFT"], ["turbo", "DiT 2B Turbo"]].forEach(([v, lbl]) => {
        const o = el("option", "", lbl);
        o.value = v;
        if (v === step15Recipe.dit) o.selected = true;
        selDit.appendChild(o);
      });
      selDit.onchange = () => { step15Recipe.dit = selDit.value; };
      const dlRecipeBtn = el("button", "mh-btn primary", "下载所选配方");
      dlRecipeBtn.onclick = () => installItem({
        kind: "generation",
        id: "ace-step-1.5",
        step_lm: selLm.value,
        step_vae: selVae.value,
        step_dit: [selDit.value],
      }, `ACE-Step 1.5 (${selLm.value}/${selDit.value})`);
      rbar.append(selLm, selVae, selDit, dlRecipeBtn);
      card.appendChild(rbar);

      if (Array.isArray(m.sub_items) && m.sub_items.length) {
        const subList = el("div", "mh-sub-list");
        for (const s of m.sub_items) {
          if (installedOnly && !s.installed) continue;
          const row = el("div", "mh-sub-row");
          const left = el("div", "mh-sub-left");
          left.appendChild(el("span", `mh-badge ${s.installed ? "ok" : ""}`, s.installed ? "已下" : "未下"));
          left.appendChild(el("span", "mh-sub-name", s.label));
          row.appendChild(left);
          const right = el("div", "mh-card-actions");
          right.appendChild(el("span", "mh-card-meta", s.installed ? fmtBytes(s.size_bytes) : `约 ${fmtBytes(s.approx_download_bytes)}`));
          if (s.installed && s.group !== "shared") {
            const del = el("button", "mh-btn danger", "删除");
            del.onclick = () => deleteItem("step15_part", s.id, s.label);
            right.appendChild(del);
          }
          row.appendChild(right);
          subList.appendChild(row);
        }
        card.appendChild(subList);
      }
    }

    const foot = el("div", "mh-card-foot");
    foot.appendChild(el("span", "mh-card-meta", m.size_bytes ? `占用 ${fmtBytes(m.size_bytes)}` : "未占用空间"));
    const acts = el("div", "mh-card-actions");
    if (m.installed && m.id !== curActive) {
      const sw = el("button", "mh-btn primary", "切换到此模型");
      sw.onclick = async () => {
        const ok = await switchModelTo(m.id, true);
        if (ok) loadHub(false);
      };
      acts.appendChild(sw);
    }
    if (!m.installed) {
      const dl = el("button", "mh-btn primary", "安装模型");
      dl.onclick = () => installItem({ kind: "generation", id: m.id }, m.label);
      acts.appendChild(dl);
    } else if (m.id !== "flash" && m.id !== curActive) {
      const del = el("button", "mh-btn danger", "删除");
      del.onclick = () => deleteItem("generation", m.id, m.label);
      acts.appendChild(del);
    }
    foot.appendChild(acts);
    card.appendChild(foot);
    grid.appendChild(card);
  }
  body.appendChild(shown ? grid : el("div", "mh-empty", "没有匹配的生成模型"));
}

function renderAddonsTab(body) {
  const addons = lastSnapshot?.addons || [];
  const grid = el("div", "mh-grid");
  let shown = 0;
  for (const a of addons) {
    if (installedOnly && !a.installed) continue;
    if (!matchesSearch(a.id, a.label, a.desc, a.license)) continue;
    shown++;
    const card = el("div", "mh-card");
    const head = el("div", "mh-card-head");
    head.appendChild(el("div", "mh-card-title", a.label));
    const badges = el("div", "mh-badges");
    if (a.non_commercial) badges.appendChild(el("span", "mh-badge warn", "非商用"));
    badges.appendChild(el("span", `mh-badge ${a.installed ? "ok" : ""}`, a.installed ? "已安装" : "未安装"));
    head.appendChild(badges);
    card.appendChild(head);
    card.appendChild(el("p", "mh-card-desc", a.desc));
    if (a.dependency) card.appendChild(el("div", "mh-card-meta", a.dependency));
    card.appendChild(el("div", "mh-card-meta", `许可：${a.license}`));
    const foot = el("div", "mh-card-foot");
    foot.appendChild(el("span", "mh-card-meta", a.installed ? `占用 ${fmtBytes(a.size_bytes)}` : `约 ${fmtBytes(a.approx_download_bytes)}`));
    const acts = el("div", "mh-card-actions");
    const btn = el("button", `mh-btn ${a.installed ? "" : "primary"}`, a.installed ? "校验修复" : "下载安装");
    btn.onclick = () => installItem({ kind: "addon", id: a.id }, a.label);
    acts.appendChild(btn);
    if (a.installed) {
      const del = el("button", "mh-btn danger", "删除");
      del.onclick = () => deleteItem("addon", a.id, a.label);
      acts.appendChild(del);
    }
    foot.appendChild(acts);
    card.appendChild(foot);
    grid.appendChild(card);
  }
  body.appendChild(shown ? grid : el("div", "mh-empty", "没有匹配的扩展组件"));
}

function renderAudioToolsTab(body) {
  const pyTools = lastSnapshot?.python_tools || [];
  const ac = lastSnapshot?.audiocpp;

  const pyHead = el("div", "mh-section-head");
  pyHead.appendChild(el("h3", "mh-section-title", "Python 内置音频模型（随模型目录托管）"));
  body.appendChild(pyHead);

  const pyGrid = el("div", "mh-grid");
  for (const item of pyTools) {
    if (installedOnly && !item.installed) continue;
    if (!matchesSearch(item.id, item.label, item.desc)) continue;
    const card = el("div", "mh-card");
    const head = el("div", "mh-card-head");
    head.appendChild(el("div", "mh-card-title", item.label));
    head.appendChild(el("span", `mh-badge ${item.installed ? "ok" : ""}`, item.installed ? "已安装" : "未安装"));
    card.appendChild(head);
    card.appendChild(el("p", "mh-card-desc", item.desc));
    if (item.path) card.appendChild(el("div", "mh-card-meta mh-storage-path", item.path));
    const foot = el("div", "mh-card-foot");
    foot.appendChild(el("span", "mh-card-meta", item.installed ? fmtBytes(item.size_bytes) : `约 ${fmtBytes(item.approx_download_bytes)}`));
    const acts = el("div", "mh-card-actions");
    const btn = el("button", `mh-btn ${item.installed ? "" : "primary"}`, item.installed ? "重新下载" : "下载");
    btn.onclick = () => installItem({ kind: "python_tool", id: item.id }, item.label);
    acts.appendChild(btn);
    if (item.installed) {
      const del = el("button", "mh-btn danger", "删除");
      del.onclick = () => deleteItem("python_tool", item.id, item.label);
      acts.appendChild(del);
    }
    foot.appendChild(acts);
    card.appendChild(foot);
    pyGrid.appendChild(card);
  }
  body.appendChild(pyGrid);

  const acHead = el("div", "mh-section-head");
  acHead.appendChild(el("h3", "mh-section-title", "audio.cpp 原生音频工具模型"));
  const engWrap = el("div", "mh-card-actions");
  engWrap.appendChild(el("span", `mh-badge ${ac?.server_installed ? "ok" : "warn"}`, ac?.server_installed ? "运行时已安装" : "运行时未安装"));
  if (!ac?.server_installed) {
    const dlSrv = el("button", "mh-btn primary", "下载运行时");
    dlSrv.onclick = () => installItem({ kind: "audiocpp", id: "server" }, "audiocpp_server");
    engWrap.appendChild(dlSrv);
  }
  acHead.appendChild(engWrap);
  body.appendChild(acHead);

  const models = ac?.models || [];
  for (const grp of AUDIOCPP_GROUPS) {
    const items = models.filter((m) => m.kind === grp.kind && (!installedOnly || m.installed) && matchesSearch(m.id, m.family, m.license));
    if (!items.length) continue;
    const gHead = el("div", "mh-section-head");
    gHead.appendChild(el("h4", "mh-section-title", grp.label));
    body.appendChild(gHead);

    const grid = el("div", "mh-grid");
    for (const m of items) {
      const card = el("div", "mh-card");
      const head = el("div", "mh-card-head");
      head.appendChild(el("div", "mh-card-title", m.id));
      const badges = el("div", "mh-badges");
      if (m.slow_on_cpu) badges.appendChild(el("span", "mh-badge warn", "CPU 较慢"));
      badges.appendChild(el("span", `mh-badge ${m.installed ? "ok" : ""}`, m.installed ? "已安装" : "未安装"));
      head.appendChild(badges);
      card.appendChild(head);
      card.appendChild(el("div", "mh-card-meta", `许可：${m.license}`));
      const foot = el("div", "mh-card-foot");
      foot.appendChild(el("span", "mh-card-meta", fmtBytes(m.size_bytes)));
      const acts = el("div", "mh-card-actions");
      if (!m.installed) {
        const dl = el("button", "mh-btn primary", "下载");
        dl.onclick = () => installItem({ kind: "audiocpp", id: m.id }, m.id);
        acts.appendChild(dl);
      } else {
        const del = el("button", "mh-btn danger", "删除");
        del.onclick = () => deleteItem("audiocpp", m.id, m.id);
        acts.appendChild(del);
      }
      foot.appendChild(acts);
      card.appendChild(foot);
      grid.appendChild(card);
    }
    body.appendChild(grid);
  }
}

function renderPictureTab(body) {
  if (!pictureData) {
    body.appendChild(el("div", "mh-empty", "正在加载图像与视频模型清单..."));
    return;
  }
  const head = el("div", "mh-section-head");
  const filterWrap = el("div", "mh-card-actions");
  ["all", "image", "video"].forEach((k) => {
    const lbl = k === "all" ? "全部" : (k === "image" ? "图像" : "视频");
    const b = el("button", `mh-btn ${picKindFilter === k ? "primary" : ""}`, lbl);
    b.onclick = () => { picKindFilter = k; renderBody(); };
    filterWrap.appendChild(b);
  });
  head.appendChild(el("h3", "mh-section-title", "本地图像与视频模型（sd.cpp）"));
  head.appendChild(filterWrap);
  body.appendChild(head);

  const engInfo = pictureData.engines_info;
  if (engInfo) {
    const engBar = el("div", "mh-recipe-bar");
    engBar.style.marginBottom = "12px";
    engBar.appendChild(el("span", "mh-card-meta", `sd.cpp 当前版本：${engInfo.version || "未安装"}（推荐：${engInfo.recommended || "-"}）`));
    const engSel = el("select");
    const targetEng = selectedSdEngine || engInfo.version || engInfo.recommended;
    for (const pub of (engInfo.published || []).slice(0, 12)) {
      const o = el("option", "", `${pub.version} (${fmtBytes(pub.size)})${pub.installed ? " · 已安装" : ""}`);
      o.value = pub.version;
      if (pub.version === targetEng) o.selected = true;
      engSel.appendChild(o);
    }
    engSel.onchange = () => { selectedSdEngine = engSel.value; };
    const instEngBtn = el("button", "mh-btn primary", "安装/切换 sd.cpp");
    instEngBtn.onclick = () => installItem({ kind: "picture_engine", id: engSel.value }, `sd.cpp ${engSel.value}`);
    engBar.append(engSel, instEngBtn);
    body.appendChild(engBar);
  }

  const models = (pictureData.models || []).filter((m) => {
    const isVideo = Boolean(m.video);
    if (picKindFilter === "image" && isVideo) return false;
    if (picKindFilter === "video" && !isVideo) return false;
    if (installedOnly && !m.installed) return false;
    return matchesSearch(m.id, m.name, m.description, m.license, (m.tags || []).join(" "));
  });

  if (!models.length) {
    body.appendChild(el("div", "mh-empty", "没有匹配的图像/视频模型"));
    return;
  }

  const grid = el("div", "mh-grid");
  for (const m of models) {
    const card = el("div", "mh-card");
    const cHead = el("div", "mh-card-head");
    cHead.appendChild(el("div", "mh-card-title", m.name || m.id));
    const badges = el("div", "mh-badges");
    if (m.video) badges.appendChild(el("span", "mh-badge active", "视频"));
    if (m.recommended) badges.appendChild(el("span", "mh-badge ok", "推荐"));
    if (m.ranking?.commercial === "no") badges.appendChild(el("span", "mh-badge warn", "非商用"));
    badges.appendChild(el("span", `mh-badge ${m.installed ? "ok" : ""}`, m.installed ? "已安装" : "未安装"));
    cHead.appendChild(badges);
    card.appendChild(cHead);
    if (m.description) card.appendChild(el("p", "mh-card-desc", m.description));
    card.appendChild(el("div", "mh-card-meta", `ID: ${m.id} · ${m.license || ""}`));
    const foot = el("div", "mh-card-foot");
    foot.appendChild(el("span", "mh-card-meta", fmtBytes(m.download || m.size)));
    const acts = el("div", "mh-card-actions");
    const dl = el("button", `mh-btn ${m.installed ? "" : "primary"}`, m.installed ? "校验" : "下载");
    dl.onclick = () => installItem({ kind: "picture", id: m.id }, m.name || m.id);
    acts.appendChild(dl);
    foot.appendChild(acts);
    card.appendChild(foot);
    grid.appendChild(card);
  }
  body.appendChild(grid);
}

async function openExternalUrl(url) {
  if (!url) return;
  try {
    await api("/api/studio/open-url", { url });
  } catch (err) {
    toast(err.message || "无法打开网页", "err");
  }
}

function renderLoraCatalogCard(item) {
  const card = el("div", "mh-card");

  // Row 1: full-width badge strip so title never wraps awkwardly beside pills.
  const top = el("div", "mh-lora-top");
  const leftBadges = el("div", "mh-badges");
  leftBadges.appendChild(el("span", `mh-badge ${item.curated ? "active" : ""}`, item.curated ? "精选" : "社区"));
  if (item.category) leftBadges.appendChild(el("span", "mh-badge", item.category));
  const rightBadges = el("div", "mh-badges");
  if (item.non_commercial) rightBadges.appendChild(el("span", "mh-badge warn", "非商用"));
  rightBadges.appendChild(el("span", `mh-badge ${item.installed ? "ok" : ""}`, item.installed ? "已安装" : "未安装"));
  top.append(leftBadges, rightBadges);
  card.appendChild(top);

  // Row 2: full-width title.
  card.appendChild(el("div", "mh-card-title", item.label || item.repo_id));

  // Row 3: structured applicability strip (base model, trigger word, license).
  const props = el("div", "mh-lora-props");
  const addProp = (k, v, isCode = false) => {
    const p = el("span", "mh-lora-prop");
    p.appendChild(el("span", "mh-lora-prop-k", k));
    p.appendChild(el(isCode ? "code" : "span", "", v));
    props.appendChild(p);
  };
  if (item.base_model) addProp("适用基座", item.base_model === "flash" ? "Flash" : item.base_model === "ace-step-1.5" ? "ACE-Step 1.5" : item.base_model);
  if (item.trigger) addProp("触发词", `/${item.trigger}`, true);
  if (item.license) addProp("协议", item.license);
  if (item.downloads != null) addProp("下载", String(item.downloads));
  if (item.likes != null) addProp("赞", String(item.likes));
  card.appendChild(props);

  // Row 4: description.
  if (item.desc) card.appendChild(el("p", "mh-card-desc", item.desc));

  // Row 5: single-line repo identifier with full tooltip.
  const repoEl = el("div", "mh-lora-repo", item.repo_id);
  repoEl.title = item.repo_id;
  card.appendChild(repoEl);

  // Row 6: footer actions.
  const foot = el("div", "mh-card-foot");
  foot.appendChild(el("span", "mh-card-meta", item.size_bytes ? fmtBytes(item.size_bytes) : "按仓库自动解析权重"));
  const acts = el("div", "mh-card-actions");
  if (item.url) {
    const link = el("button", "mh-btn", "来源");
    link.type = "button";
    link.onclick = () => openExternalUrl(item.url);
    acts.appendChild(link);
  }
  const dl = el("button", `mh-btn ${item.installed ? "" : "primary"}`, item.installed ? "已安装" : "下载");
  dl.disabled = Boolean(item.installed);
  if (!item.installed) {
    dl.onclick = () => installItem({
      kind: "lora",
      id: item.repo_id,
      repo_id: item.repo_id,
      filename: item.filename || undefined,
      sha256: item.sha256 || undefined,
    }, item.label || item.repo_id);
  }
  acts.appendChild(dl);
  foot.appendChild(acts);
  card.appendChild(foot);
  return card;
}

function matchLoraCatalog(item) {
  if (loraBaseFilter !== "all" && item.base_model && item.base_model !== loraBaseFilter) return false;
  if (installedOnly && !item.installed) return false;
  return matchesSearch(item.label, item.category, item.repo_id, item.desc, item.base_model, item.trigger, item.license);
}

function renderLoraTab(body) {
  const head = el("div", "mh-section-head");
  head.appendChild(el("h3", "mh-section-title", "风格微调 LoRA（统一存放于模型目录/loras）"));
  const acts = el("div", "mh-card-actions");
  const openBtn = el("button", "mh-btn primary", "导入 / 挂载 LoRA");
  openBtn.onclick = () => $("btn-lora-open")?.click();
  acts.appendChild(openBtn);
  head.appendChild(acts);
  body.appendChild(head);

  const items = (loraData?.items || []).filter((x) => matchesSearch(x.name, x.base_model, x.filename));
  if (!items.length) {
    body.appendChild(el("div", "mh-empty", `本地 LoRA 目录（${loraData?.dir || lastSnapshot?.storage?.lora_dir || "loras"}）暂无权重文件，可点击上方按钮导入 .safetensors 文件，或从下方列表下载。`));
  } else {
    const grid = el("div", "mh-grid");
    for (const item of items) {
      const card = el("div", "mh-card");
      const cHead = el("div", "mh-card-head");
      cHead.appendChild(el("div", "mh-card-title", item.name));
      cHead.appendChild(el("span", "mh-badge ok", item.kind === "dir" ? "目录" : "权重"));
      card.appendChild(cHead);
      const meta = [fmtBytes(item.size_bytes), item.rank ? `Rank ${item.rank}` : "", item.base_model || ""].filter(Boolean).join(" · ");
      card.appendChild(el("div", "mh-card-meta", meta || item.path));
      grid.appendChild(card);
    }
    body.appendChild(grid);
  }

  // Curated (pinned) LoRA section
  const curHead = el("div", "mh-section-head");
  curHead.appendChild(el("h3", "mh-section-title", "精选推荐 LoRA（置顶）"));
  const curActs = el("div", "mh-card-actions");
  for (const [val, label] of [["all", "全部"], ["flash", "Flash"], ["ace-step-1.5", "ACE-Step 1.5"]]) {
    const b = el("button", `mh-btn ${loraBaseFilter === val ? "primary" : ""}`, label);
    b.onclick = () => {
      loraBaseFilter = val;
      renderBody();
    };
    curActs.appendChild(b);
  }
  const hubLink = el("button", "mh-btn", "HF 社区");
  hubLink.type = "button";
  hubLink.onclick = () => openExternalUrl(loraCatalog?.source_url || "https://huggingface.co/models?other=ACE-Step/Ace-Step1.5");
  curActs.appendChild(hubLink);
  curHead.appendChild(curActs);
  body.appendChild(curHead);

  if (!loraCatalog) {
    body.appendChild(el("div", "mh-empty", "正在加载精选与社区 LoRA 列表…"));
    return;
  }

  const curated = (loraCatalog.curated || []).filter(matchLoraCatalog);
  if (!curated.length) {
    body.appendChild(el("div", "mh-empty", "当前筛选条件下暂无精选 LoRA。"));
  } else {
    const curGrid = el("div", "mh-grid");
    for (const item of curated) curGrid.appendChild(renderLoraCatalogCard(item));
    body.appendChild(curGrid);
  }

  // Dynamic Hugging Face community list
  const dynHead = el("div", "mh-section-head");
  dynHead.appendChild(el("h3", "mh-section-title", "Hugging Face 社区动态列表"));
  const dynActs = el("div", "mh-card-actions");
  const refreshBtn = el("button", "mh-btn", "刷新社区列表");
  refreshBtn.onclick = () => loadLoraCatalog(true);
  dynActs.appendChild(refreshBtn);
  dynHead.appendChild(dynActs);
  body.appendChild(dynHead);

  const dynamic = (loraCatalog.dynamic || []).filter(matchLoraCatalog);
  if (loraCatalog.dynamic_error && !dynamic.length) {
    body.appendChild(el("div", "mh-empty", `暂无法获取 Hugging Face 动态列表（${loraCatalog.dynamic_error}）。可检查网络/代理或切换下载源后重试。`));
  } else if (!dynamic.length) {
    body.appendChild(el("div", "mh-empty", "暂无匹配的社区动态 LoRA。"));
  } else {
    const dynGrid = el("div", "mh-grid");
    for (const item of dynamic) dynGrid.appendChild(renderLoraCatalogCard(item));
    body.appendChild(dynGrid);
  }
}

function renderBody() {
  if (!hubEl) return;
  const body = hubEl.querySelector("#mh-body");
  const prevScroll = body.scrollTop;
  body.innerHTML = "";
  if (currentTab === "generation") renderGenerationTab(body);
  else if (currentTab === "addons") renderAddonsTab(body);
  else if (currentTab === "audiotools") renderAudioToolsTab(body);
  else if (currentTab === "picture") renderPictureTab(body);
  else if (currentTab === "lora") renderLoraTab(body);
  body.scrollTop = prevScroll;
}

async function loadPictureCatalog(refresh = false) {
  try {
    pictureData = await api(`/api/studio/models/hub/picture${refresh ? "?refresh=1" : ""}`);
    updateTabCounts();
    if (currentTab === "picture") renderBody();
  } catch (err) {
    toast(err.message, "err");
  }
}

async function loadLoras() {
  try {
    loraData = await api("/api/studio/loras");
    updateTabCounts();
    if (currentTab === "lora") renderBody();
  } catch { /* ignore */ }
}

async function loadLoraCatalog(refresh = false) {
  try {
    loraCatalog = await api(`/api/studio/models/hub/loras${refresh ? "?refresh=1" : ""}`);
    if (currentTab === "lora") renderBody();
  } catch (err) {
    if (!loraCatalog) {
      loraCatalog = { curated: [], dynamic: [], dynamic_error: err.message || "请求失败" };
      if (currentTab === "lora") renderBody();
    }
  }
}

export async function loadHub(refreshPicture = false) {
  try {
    const qs = currentTab === "picture" ? `?include_picture=1${refreshPicture ? "&refresh=1" : ""}` : "";
    const snap = await api(`/api/studio/models/hub${qs}`);
    lastSnapshot = snap;
    if (snap.picture) pictureData = snap.picture;
    if (hubEl) {
      const s = snap.storage || {};
      const pathEl = hubEl.querySelector("#mh-storage-path");
      pathEl.textContent = s.models_dir || "未配置";
      pathEl.title = s.models_dir || "";
      hubEl.querySelector("#mh-storage-used").textContent = `已用 ${fmtBytes(s.total_used_bytes)}`;
      hubEl.querySelector("#mh-storage-free").textContent = s.available_bytes != null ? `可用 ${fmtBytes(s.available_bytes)}` : "可用 --";
      if (s.model_source) hubEl.querySelector("#mh-source-select").value = s.model_source;
      updateTabCounts();
      renderJobBar();
      renderBody();
    }
    const isBusy = Boolean(snap.job?.active || snap.audiocpp?.job?.active);
    ensurePoll();
    if (wasBusy && !isBusy) {
      if (currentTab === "picture") loadPictureCatalog(true);
      if (currentTab === "lora") {
        loadLoras();
        loadLoraCatalog(false);
      }
    }
    wasBusy = isBusy;
    if (!isBusy) {
      refreshStatus().catch(() => {});
    }
  } catch (err) {
    if (hubEl) {
      const body = hubEl.querySelector("#mh-body");
      body.innerHTML = "";
      body.appendChild(el("div", "mh-empty", err.message || "无法连接模型中心服务"));
    }
  }
}

export function openModelHub(tab = "generation") {
  const view = ensureHubShell();
  if (!view) return;
  isOpen = true;
  currentTab = tab || "generation";
  view.hidden = false;
  const panes = document.querySelector(".app-main > .panes");
  if (panes) panes.hidden = true;
  $("nav-create")?.classList.remove("active");
  $("nav-models")?.classList.add("active");
  view.querySelectorAll(".mh-tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === currentTab));
  loadHub(false);
  if (currentTab === "picture" && !pictureData) loadPictureCatalog(false);
  if (currentTab === "lora") {
    loadLoras();
    loadLoraCatalog(false);
  }
}

export function closeModelHub() {
  if (!hubEl) return;
  isOpen = false;
  hubEl.hidden = true;
  const panes = document.querySelector(".app-main > .panes");
  if (panes) panes.hidden = false;
  $("nav-models")?.classList.remove("active");
  $("nav-create")?.classList.add("active");
  stopPoll();
}

window.addEventListener("studio-open-model-hub", (e) => {
  openModelHub(e.detail?.tab || "generation");
});
window.addEventListener("focus", () => {
  if (isOpen) loadHub(false);
});
