#!/usr/bin/env python3
"""Standalone RVC v2 voice model trainer & full-song cover studio.

Shares output/voice-models/ and output/voice-covers/ directly with ACE Music Studio
so trained models and covers appear immediately in the main app without syncing.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import urllib.parse
import uuid
import webbrowser
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

TOOLS_DIR = Path(__file__).resolve().parent
REPO_ROOT = TOOLS_DIR.parent
if str(TOOLS_DIR) not in sys.path:
    sys.path.insert(0, str(TOOLS_DIR))

import rvc_manager  # noqa: E402

OUT_DIR = Path(os.environ.get("ACEMUSIC_OUT_DIR", str(REPO_ROOT / "output"))).resolve()
MGR = rvc_manager.RvcManager(out_dir=OUT_DIR, update_bridge_url="")

MODEL_DEL_RE = re.compile(r"/api/studio/rvc/models/([A-Za-z0-9_-]{4,64})")
COVER_AUDIO_RE = re.compile(r"/api/studio/rvc/covers/([A-Za-z0-9_-]{4,64})/(audio|vocals|vocals_dry|instrumental|backing)")
COVER_REMIX_RE = re.compile(r"/api/studio/rvc/covers/([A-Za-z0-9_-]{4,64})/remix")
COVER_DEL_RE = re.compile(r"/api/studio/rvc/covers/([A-Za-z0-9_-]{4,64})")
RANGE_RE = re.compile(r"bytes=(\d*)-(\d*)")
MAX_UPLOAD_BYTES = 512 * 1024 * 1024  # 512 MB


def _safe_filename(raw: str) -> str:
    name = urllib.parse.unquote(raw or "").strip().replace("\\", "/").split("/")[-1]
    name = re.sub(r'[<>:"/\\|?*\x00-\x1f]+', "_", name).strip(". ")
    return name[:120] if name else "audio.bin"


def _resolve_upload(upload_id: str) -> Path:
    if not rvc_manager.SAFE_ID_RE.fullmatch(upload_id):
        raise ValueError("无效的上传文件 ID")
    udir = MGR.uploads_dir / upload_id
    if not udir.is_dir():
        raise ValueError("上传文件不存在或已过期")
    files = [p for p in udir.iterdir() if p.is_file() and not p.name.endswith(".part")]
    if not files:
        raise ValueError("上传目录为空")
    return files[0]


INDEX_HTML = r"""<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>YoYo 人声训练与翻唱工作台</title>
<link rel="icon" type="image/x-icon" href="/favicon.ico">
<link rel="icon" type="image/png" href="/favicon.png">
<style>
  :root {
    --bg: #000000;
    --bg-dark: #101010;
    --bg-lite: #1d1d1d;
    --bg-bright: #2c2c2c;
    --hover-dark: #3a3a3a;
    --main: #2950ff;
    --main-light: #94a8ff;
    --panel: var(--bg-dark);
    --panel2: var(--bg-lite);
    --border: rgba(255, 255, 255, 0.12);
    --border-soft: rgba(255, 255, 255, 0.07);
    --text: #ffffff;
    --muted: rgba(255, 255, 255, 0.6);
    --dim: rgba(255, 255, 255, 0.4);
    --accent: var(--main);
    --accent-h: #3b60ff;
    --ok: #10b981;
    --warn: #f59e0b;
    --danger: #ef4444;
    --radius: 24px;
    --font: "Unbounded", -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
  }
  * { box-sizing: border-box; }
  ::-webkit-scrollbar { width: 5px; height: 5px; }
  ::-webkit-scrollbar-track { background: transparent; }
  ::-webkit-scrollbar-thumb { background: var(--bg-bright); border-radius: 999px; }
  body {
    margin: 0;
    font: 300 13px/1.5 var(--font);
    background: var(--bg);
    color: var(--text);
  }
  code {
    background: rgba(255, 255, 255, 0.07);
    padding: 1px 6px;
    border-radius: 6px;
    font-size: 11.5px;
    color: rgba(255, 255, 255, 0.78);
  }
  .wrap { max-width: 960px; margin: 0 auto; padding: 20px 20px 44px; }
  header {
    display: flex; align-items: center; justify-content: space-between; gap: 12px;
    padding: 18px 22px; background: var(--bg-dark); border-radius: 26px; margin-bottom: 12px;
  }
  h1 { margin: 0; font-size: 17px; font-weight: 500; letter-spacing: .2px; }
  .sub { font-size: 12px; color: var(--muted); margin-top: 3px; }
  .badge {
    display: inline-flex; align-items: center; gap: 7px; padding: 6px 13px;
    border-radius: 999px; font-size: 11.5px; background: var(--bg-lite); color: var(--text);
    white-space: nowrap;
  }
  .dot { width: 7px; height: 7px; border-radius: 50%; background: var(--dim); }
  .dot.ok { background: var(--ok); }
  .dot.warn { background: var(--warn); }
  .tip {
    background: rgba(245, 158, 11, 0.1); border: 1px solid rgba(245, 158, 11, 0.28);
    color: #fcd38a; padding: 10px 16px; border-radius: 18px; font-size: 12px; margin-bottom: 12px;
    display: flex; align-items: center; justify-content: space-between; gap: 10px;
  }
  .tabs {
    display: inline-flex; background: var(--bg-dark); border-radius: 22px; padding: 4px;
    gap: 2px; margin-bottom: 14px;
  }
  .tab {
    padding: 8px 18px; border-radius: 18px; border: 0;
    background: transparent; color: rgba(255, 255, 255, 0.72); cursor: pointer;
    font: inherit; font-weight: 400; font-size: 12.5px;
    transition: background-color 0.16s, color 0.16s;
  }
  .tab:hover { color: var(--text); }
  .tab.active { background: var(--bg-lite); color: var(--text); font-weight: 500; }
  .presets { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 10px; align-items: center; }
  .preset {
    height: 30px; padding: 0 13px; border-radius: 20px; border: 1px solid transparent;
    background: var(--bg-lite); color: var(--text); cursor: pointer;
    font: inherit; font-size: 11.5px;
    transition: background-color 0.16s, border-color 0.16s;
  }
  .preset:hover { background: var(--bg-bright); }
  .preset.active { background: var(--main); border-color: var(--main); color: #fff; font-weight: 500; }
  .preset-hint { font-size: 12px; color: var(--muted); margin: -2px 0 14px; }
  .card {
    background: var(--bg-dark); border: none; border-radius: 26px;
    padding: 20px 22px; margin-bottom: 12px;
  }
  .card h2 { margin: 0 0 14px; font-size: 15px; font-weight: 500; }
  .row { display: flex; gap: 12px; flex-wrap: wrap; align-items: flex-end; margin-bottom: 12px; }
  .field { display: flex; flex-direction: column; gap: 5px; flex: 1; min-width: 170px; }
  label { font-size: 11.5px; color: var(--dim); }
  input[type=text], input[type=number], select {
    background: var(--bg); border: 1px solid rgba(255, 255, 255, 0.16); color: var(--text);
    padding: 9px 12px; border-radius: 12px; font: inherit; font-size: 12.5px; outline: none;
    transition: border-color 0.15s, box-shadow 0.15s;
  }
  input[type=text]::placeholder, input[type=number]::placeholder { color: rgba(255, 255, 255, 0.35); }
  input[type=text]:focus, input[type=number]:focus, select:focus {
    border-color: var(--main); box-shadow: 0 0 0 2px rgba(41, 80, 255, 0.35);
  }
  input[type=file] {
    font: inherit; font-size: 12px; color: var(--muted);
  }
  input[type=range] { accent-color: var(--main); cursor: pointer; }
  input[type=checkbox] { accent-color: var(--main); cursor: pointer; }
  input:disabled { opacity: .55; cursor: not-allowed; }
  .drop {
    border: 1.5px dashed rgba(255, 255, 255, 0.16); border-radius: 16px; padding: 20px;
    text-align: center; background: var(--bg); cursor: pointer;
    transition: border-color 0.16s, background-color 0.16s;
  }
  .drop:hover { border-color: rgba(255, 255, 255, 0.3); }
  .drop.over { border-color: var(--main); background: rgba(41, 80, 255, 0.12); }
  .drop.has-file {
    border-style: solid; border-color: rgba(16, 185, 129, 0.55);
    background: rgba(16, 185, 129, 0.08);
  }
  .drop.has-file strong { color: #6ee7b7; }
  .drop small { display: block; color: var(--muted); margin-top: 5px; font-size: 11.5px; }
  .range-bar {
    display: flex; align-items: center; justify-content: space-between; gap: 10px;
    padding: 9px 14px; border: 1px solid var(--border); border-radius: 12px;
    background: rgba(255, 255, 255, 0.025); margin-top: 10px; font-size: 12px; flex-wrap: wrap;
  }
  .chips { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
  .chip {
    display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px;
    background: var(--bg-lite); border: none; border-radius: 999px; font-size: 11.5px;
  }
  .chip button { background: none; border: none; color: var(--muted); cursor: pointer; padding: 0; font-size: 14px; }
  .chip button:hover { color: var(--danger); }
  .btn {
    height: 34px; padding: 0 16px; border-radius: 20px; border: none;
    background: var(--bg-lite); color: var(--text); cursor: pointer;
    font: inherit; font-size: 12px; font-weight: 400;
    display: inline-flex; align-items: center; justify-content: center; gap: 5px;
    transition: background-color 0.16s, filter 0.16s, opacity 0.16s;
  }
  .btn:hover:not(:disabled) { background: var(--bg-bright); }
  .btn.primary { background: var(--main); color: #fff; font-weight: 500; }
  .btn.primary:hover:not(:disabled) { background: var(--main); filter: brightness(1.08); }
  .btn.danger { background: rgba(239, 68, 68, 0.12); color: #fca5a5; }
  .btn.danger:hover:not(:disabled) { background: rgba(239, 68, 68, 0.22); }
  .btn.sm { height: 28px; padding: 0 12px; font-size: 11px; }
  .btn:disabled { opacity: .45; cursor: not-allowed; }
  .checks { display: flex; gap: 16px; flex-wrap: wrap; margin: 10px 0 14px; }
  .checks label { display: inline-flex; align-items: center; gap: 7px; color: rgba(255, 255, 255, 0.82); cursor: pointer; font-size: 12px; }
  .banner {
    background: rgba(41, 80, 255, 0.12); border: 1px solid rgba(41, 80, 255, 0.42);
    padding: 10px 14px; border-radius: 14px; margin-bottom: 12px;
    display: flex; align-items: center; justify-content: space-between; gap: 10px; font-size: 12px;
  }
  .job {
    background: var(--bg-dark); border: 1px solid rgba(41, 80, 255, 0.45); border-radius: 20px;
    padding: 14px 18px; margin-bottom: 12px;
  }
  .job-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 8px; }
  .job-meta {
    display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap;
    margin-top: 7px; font-size: 11.5px; color: var(--muted); font-variant-numeric: tabular-nums;
  }
  .bar { height: 6px; background: rgba(255, 255, 255, 0.08); border-radius: 999px; overflow: hidden; }
  .bar > i { display: block; height: 100%; background: var(--main); transition: width .25s; border-radius: 999px; }
  .list { display: flex; flex-direction: column; gap: 8px; }
  .item {
    display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap;
    padding: 13px 16px; background: rgba(255, 255, 255, 0.03); border: 1px solid var(--border-soft);
    border-radius: 16px;
  }
  .item-main { min-width: 220px; flex: 1; }
  .item-title { font-weight: 500; font-size: 13.5px; }
  .item-meta { font-size: 11.5px; color: var(--muted); margin-top: 3px; }
  .item-actions { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
  audio { height: 34px; width: 100%; margin-top: 8px; border-radius: 999px; }
  .mixer {
    margin-top: 10px; padding: 12px 14px; border-radius: 14px;
    background: var(--bg); border: 1px solid var(--border-soft);
  }
  .mixer-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
  @media (max-width: 600px) { .mixer-grid { grid-template-columns: 1fr; } }
  .mixer-bar { display: flex; align-items: center; gap: 8px; margin-top: 10px; flex-wrap: wrap; }
  .mixer-seek { flex: 1; min-width: 140px; }
  .mixer-time { font-size: 11.5px; color: var(--muted); font-variant-numeric: tabular-nums; min-width: 78px; text-align: right; }
  details { margin-top: 12px; border-top: 1px solid var(--border-soft); padding-top: 12px; }
  summary { cursor: pointer; color: var(--muted); font-size: 12px; user-select: none; }
  summary:hover { color: var(--text); }
  .toast {
    position: fixed; right: 18px; bottom: 18px; padding: 10px 16px; border-radius: 16px;
    background: var(--bg-lite); border: 1px solid var(--border); color: var(--text);
    box-shadow: 0 12px 32px rgba(0, 0, 0, 0.65); z-index: 99; max-width: 380px; font-size: 12px;
  }
  .toast.err { border-color: rgba(239, 68, 68, 0.5); color: #fca5a5; }
  .toast.ok { border-color: rgba(16, 185, 129, 0.5); }
  .empty { color: var(--dim); text-align: center; padding: 20px; font-size: 12.5px; }
  [hidden] { display: none !important; }
  #pane-convert { display: flex; flex-direction: column; }
  @media (min-width: 1180px) {
    .wrap { max-width: 1480px; }
    #pane-convert { display: grid; grid-template-columns: minmax(0, 1.15fr) minmax(380px, 0.85fr); gap: 12px; align-items: start; }
    #pane-convert > .card { margin-bottom: 0; }
    #pane-convert > .card:last-child { position: sticky; top: 16px; max-height: calc(100vh - 32px); overflow-y: auto; }
  }
</style>
</head>
<body>
<div class="wrap">
  <header>
    <div>
      <h1>YoYo 人声训练与翻唱工作台</h1>
      <div class="sub">独立运行 · 与主程序实时共享 <code>output/voice-models/</code> 与 <code>output/voice-covers/</code></div>
    </div>
    <div id="env-badge" class="badge"><span class="dot"></span><span>检测环境中...</span></div>
  </header>

  <div class="tip">
    <span>显存提示：训练和翻唱会占用 GPU 显存，如果 ACE Music 主程序正在运行，请先关闭或让主引擎休眠。</span>
    <button id="btn-install" class="btn sm primary" hidden>安装 RVC 环境与权重</button>
  </div>

  <div id="job-box" class="job" hidden>
    <div class="job-head">
      <div><strong id="job-title">任务进行中</strong> <span id="job-msg" class="sub"></span></div>
      <button id="btn-cancel" class="btn sm danger">取消任务</button>
    </div>
    <div class="bar"><i id="job-bar" style="width:0%"></i></div>
    <div class="job-meta">
      <span id="job-pct">0%</span>
      <span id="job-time"></span>
    </div>
    <div id="job-warn" class="sub" style="color:var(--warn);margin-top:6px" hidden></div>
    <div id="job-err" class="sub" style="color:var(--danger);margin-top:6px" hidden></div>
  </div>

  <div class="tabs">
    <button class="tab active" data-tab="train">音色训练与模型库</button>
    <button class="tab" data-tab="convert">全曲翻唱试听</button>
  </div>

  <!-- TAB 1: TRAIN & MODELS -->
  <section id="pane-train">
    <div class="card">
      <h2 id="train-heading">训练新音色模型</h2>
      <div id="append-banner" class="banner" hidden>
        <span id="append-text"></span>
        <button id="btn-cancel-append" class="btn sm">退出追加模式</button>
      </div>
      <div class="row">
        <div class="field">
          <label for="train-name">模型名称</label>
          <input id="train-name" type="text" placeholder="例如：任然 / 我的声线">
        </div>
        <div class="field" style="max-width:150px">
          <label for="train-epochs">训练轮数（0 = 自动）</label>
          <input id="train-epochs" type="number" min="0" max="500" value="0">
        </div>
        <div class="field" style="max-width:120px">
          <label for="train-sr">采样率</label>
          <select id="train-sr">
            <option value="48000">48k 高清</option>
            <option value="40000">40k 标准</option>
          </select>
        </div>
        <div class="field" style="max-width:235px">
          <label for="train-base">预训练底模</label>
          <select id="train-base">
            <option value="auto">自动推荐（优先 KLM）</option>
            <option value="klm43_x3">KLM 4.3 X3（唱歌/人声优先）</option>
            <option value="titan">TITAN-Medium（通用/多语种）</option>
            <option value="lj1995">官方原版 v2（40k 兼容兜底）</option>
          </select>
        </div>
      </div>
      <div id="train-drop" class="drop">
        <strong>点击选择或拖拽参考歌曲到这里（支持多选）</strong>
        <small>支持 .wav / .mp3 / .flac / .m4a / .ogg · 自动执行 3 阶段人声分离与去混响并缓存干声</small>
        <input id="train-files" type="file" accept=".wav,.mp3,.flac,.m4a,.ogg,audio/*" multiple hidden>
      </div>
      <div id="train-chips" class="chips"></div>
      <div class="checks">
        <label><input id="train-no-karaoke" type="checkbox"> 跳过和声剥离（已是纯单人干声时勾选）</label>
        <label><input id="train-no-dereverb" type="checkbox"> 跳过去混响（已是干棚录音时勾选）</label>
      </div>
      <button id="btn-train" class="btn primary">开始训练</button>

      <details>
        <summary>导入外部 RVC v2 模型（.pth / 可选 .index）</summary>
        <div class="row" style="margin-top:10px">
          <div class="field">
            <label for="imp-name">显示名称</label>
            <input id="imp-name" type="text" placeholder="留空则使用文件名">
          </div>
          <div class="field">
            <label for="imp-pth">.pth 模型文件（必填）</label>
            <input id="imp-pth" type="file" accept=".pth">
          </div>
          <div class="field">
            <label for="imp-idx">.index 检索文件（可选）</label>
            <input id="imp-idx" type="file" accept=".index">
          </div>
        </div>
        <button id="btn-import" class="btn">导入模型</button>
      </details>
    </div>

    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
        <h2 style="margin:0">已有音色模型（与主程序同步）</h2>
        <button id="btn-refresh-models" class="btn sm">刷新列表</button>
      </div>
      <div id="models-list" class="list"></div>
    </div>
  </section>

  <!-- TAB 2: CONVERT & PREVIEW -->
  <section id="pane-convert" hidden>
    <div class="card">
      <h2>全曲翻唱</h2>
      <div class="presets" id="conv-presets">
        <span style="font-size:12px;color:var(--muted)">风格预设：</span>
        <button type="button" class="preset active" data-preset="balanced">自然均衡</button>
        <button type="button" class="preset" data-preset="similar">更像原声</button>
        <button type="button" class="preset" data-preset="airy">清澈抒情</button>
        <button type="button" class="preset" data-preset="dry">干声直出</button>
      </div>
      <div id="conv-preset-hint" class="preset-hint">均衡设置，适合大多数流行歌；不影响上方移调，可随时手动微调。</div>
      <div class="row">
        <div class="field">
          <label for="conv-model">选择音色模型</label>
          <select id="conv-model"></select>
        </div>
        <div class="field" style="max-width:210px">
          <label for="conv-pitch">移调（半音）</label>
          <select id="conv-pitch">
            <option value="auto" hidden disabled>自动甜区移调（推荐）</option>
            <option value="0" selected>原调 (0)</option>
            <option value="custom">自定义半音...</option>
          </select>
        </div>
        <div id="conv-pitch-custom-wrap" class="field" style="max-width:120px" hidden>
          <label for="conv-pitch-custom">半音值</label>
          <input id="conv-pitch-custom" type="number" min="-24" max="24" value="0">
        </div>
        <div class="field" style="max-width:210px">
          <label for="conv-cross-gender" title="开启后启用甜区移调、共振峰预处理、Rubberband 锁相伴奏移调、F0 平滑与默认静音原曲和声">跨性别优化模式</label>
          <select id="conv-cross-gender">
            <option value="off">关闭（通用）</option>
            <option value="f2m">女唱男（共振峰 +2.0）</option>
            <option value="m2f">男唱女（共振峰 -2.0）</option>
          </select>
        </div>
      </div>

      <div id="conv-drop" class="drop">
        <strong id="conv-file-title">点击选择或拖拽目标歌曲到这里</strong>
        <small id="conv-file-label">支持 .wav / .mp3 / .flac / .m4a / .ogg · 自动分离伴奏、转换主唱并混音</small>
        <input id="conv-file" type="file" accept=".wav,.mp3,.flac,.m4a,.ogg,audio/*" hidden>
      </div>

      <div class="range-bar">
        <div id="range-hint" style="flex:1;min-width:180px;color:var(--muted)"></div>
        <div style="display:flex;gap:6px;flex-shrink:0">
          <button id="btn-apply-pitch" class="btn sm" type="button" hidden>应用建议移调</button>
          <button id="btn-analyze-song" class="btn sm" type="button">检测歌曲音域</button>
        </div>
      </div>

      <div class="row" style="margin-top:12px">
        <div class="field">
          <label for="conv-reverb">人声混响：<span id="val-reverb">0.15</span></label>
          <input id="conv-reverb" type="range" min="0" max="0.6" step="0.05" value="0.15">
        </div>
        <div class="field">
          <label for="conv-gain">人声增益 (dB)：<span id="val-gain">0</span></label>
          <input id="conv-gain" type="range" min="-6" max="6" step="0.5" value="0">
        </div>
      </div>

      <details style="margin-bottom:12px">
        <summary>高级参数（索引权重 / 清音保护 / 和声分离）</summary>
        <div class="row" style="margin-top:10px">
          <div class="field">
            <label for="conv-index">索引检索权重：<span id="val-index">0.65</span></label>
            <input id="conv-index" type="range" min="0" max="1" step="0.05" value="0.65">
          </div>
          <div class="field">
            <label for="conv-protect">清音保护：<span id="val-protect">0.33</span></label>
            <input id="conv-protect" type="range" min="0" max="0.5" step="0.01" value="0.33">
          </div>
        </div>
        <div class="row" style="margin-top:10px">
          <div class="field">
            <label for="conv-karaoke-model">去和声模型</label>
            <select id="conv-karaoke-model">
              <option value="gabox" selected>Gabox 新版（默认 · 切得更干净/保高频）</option>
              <option value="aufr33_viperx">aufr33/viperx（经典稳健 · 备选）</option>
            </select>
          </div>
          <div class="field">
            <label for="conv-dereverb-model">去混响模型</label>
            <select id="conv-dereverb-model">
              <option value="less_aggressive" selected>anvuew 保守版（默认 · 护气声/尾音）</option>
              <option value="anvuew">anvuew 标准版（重混响专用）</option>
            </select>
          </div>
        </div>
        <div class="preset-hint" style="margin:-4px 0 10px;line-height:1.6">
          日常推荐：Gabox 新版 + anvuew 保守版（护气声/尾音，大多数歌直接用）<br>
          混响很重：Gabox 新版 + anvuew 标准版（强力去混响）<br>
          和声残留：将去和声换为 aufr33/viperx 对比
        </div>
        <div class="checks">
          <label><input id="conv-smooth-f0" type="checkbox"> F0 平滑（减少原唱颤音过猛或分离毛刺导致的电音破音）</label>
          <label><input id="conv-no-karaoke" type="checkbox"> 跳过和声剥离（保留原曲全部人声一起转换）</label>
          <label><input id="conv-no-dereverb" type="checkbox"> 跳过目标曲去混响（已是干声素材时勾选）</label>
        </div>
      </details>

      <button id="btn-convert" class="btn primary">开始翻唱</button>
    </div>

    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
        <h2 style="margin:0">翻唱试听记录</h2>
        <button id="btn-refresh-covers" class="btn sm">刷新列表</button>
      </div>
      <div id="covers-list" class="list"></div>
    </div>
  </section>
</div>
<div id="toast" class="toast" hidden></div>

<script>
const $ = (id) => document.getElementById(id);
let models = [], covers = [], trainFiles = [], convFile = null, appendModelId = "", lastActive = false;
let songRange = null, suggestedPitch = null, savedModelId = "";
const STORE_KEY = "ace_rvc_studio_state_v1";
const PREF_IDS = [
  "train-name", "train-epochs", "train-sr", "train-base", "train-no-karaoke", "train-no-dereverb",
  "conv-model", "conv-pitch", "conv-pitch-custom",
  "conv-reverb", "conv-gain", "conv-index", "conv-protect", "conv-cross-gender", "conv-smooth-f0", "conv-no-karaoke", "conv-no-dereverb",
  "conv-karaoke-model", "conv-dereverb-model",
];
let activeTab = "train", activePreset = "balanced", _restoringPrefs = false;
function savePrefs() {
  if (_restoringPrefs) return;
  try {
    const data = { tab: activeTab, preset: activePreset };
    for (const id of PREF_IDS) {
      const el = $(id);
      if (!el) continue;
      data[id] = el.type === "checkbox" ? el.checked : el.value;
    }
    if (data["conv-model"]) savedModelId = data["conv-model"];
    else if (savedModelId) data["conv-model"] = savedModelId;
    localStorage.setItem(STORE_KEY, JSON.stringify(data));
  } catch (_) {}
}
function loadPrefs() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return;
    const data = JSON.parse(raw);
    if (!data || typeof data !== "object") return;
    _restoringPrefs = true;
    for (const id of PREF_IDS) {
      const el = $(id);
      if (!el || !(id in data)) continue;
      if (el.type === "checkbox") el.checked = Boolean(data[id]);
      else el.value = String(data[id] ?? "");
    }
    if (data["conv-model"]) savedModelId = String(data["conv-model"]);
    if (data.preset && CONV_PRESETS[data.preset]) {
      setPresetUI(data.preset);
    } else if (data.preset === "custom") {
      setPresetUI("custom");
    } else {
      syncPresetFromInputs();
    }
    if (!$("conv-pitch").value) $("conv-pitch").value = "0";
    syncPitchOptions();
    [["conv-reverb","val-reverb"],["conv-gain","val-gain"],["conv-index","val-index"],["conv-protect","val-protect"]]
      .forEach(([id, out]) => { $(out).textContent = $(id).value; });
    if (data.tab === "convert" || data.tab === "train") switchTab(data.tab);
  } catch (_) {} finally {
    _restoringPrefs = false;
  }
}

const esc = (s) => String(s ?? "").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
const fmtSec = (sec) => {
  const n = Math.round(Number(sec) || 0);
  if (n <= 0) return "--";
  const m = Math.floor(n / 60), s = n % 60;
  return m > 0 ? `${m}分${s}秒` : `${s}秒`;
};
const NOTE_NAMES = ["C","C#","D","D#","E","F","F#","G","G#","A","A#","B"];
const hzToMidi = (hz) => {
  const f = Number(hz) || 0;
  return f < 30 ? 0 : Math.round(69 + 12 * Math.log2(f / 440));
};
const midiToNote = (m) => (m > 0 ? `${NOTE_NAMES[((m % 12) + 12) % 12]}${Math.floor(m / 12) - 1}` : "");
// Calibrated on RMVPE singing-F0 medians (p50): <=D3 low, D#3..A#3 mid-low, B3..D4 mid-high, >=D#4 high
const midiTier = (m) => (!m ? "" : m <= 50 ? "低音" : m <= 58 ? "中低音" : m <= 62 ? "中高音" : "高音");
const fmtShortPitch = (p50) => {
  const m = hzToMidi(p50);
  return m ? `${midiTier(m)} (${midiToNote(m)})` : "";
};
const fmtRange = (p05, p50, p95, tierFirst = false) => {
  const m05 = hzToMidi(p05), m50 = hzToMidi(p50), m95 = hzToMidi(p95);
  const n05 = midiToNote(m05), n50 = midiToNote(m50), n95 = midiToNote(m95), tier = midiTier(m50);
  if (n05 && n95 && n50) {
    return tierFirst ? `${tier} ${n05}–${n95}（中心 ${n50}）` : `${n05}–${n95}（${tier} ${n50}）`;
  }
  if (n50) return tierFirst ? `${tier}（中心 ${n50}, ${Math.round(Number(p50))}Hz）` : `${tier} ${n50}（${Math.round(Number(p50))}Hz）`;
  if (n05 && n95) return `${n05}–${n95}`;
  return "";
};
function updateRangeHint() {
  const hint = $("range-hint"), applyBtn = $("btn-apply-pitch");
  if (!hint) return;
  suggestedPitch = null;
  if (applyBtn) applyBtn.hidden = true;
  const m = models.find((x) => x.id === $("conv-model").value);
  if (!m) { hint.textContent = "请先选择音色模型"; return; }
  const mLead = fmtRange(m.f0_p05_hz, m.median_f0_hz, m.f0_p95_hz, true);
  if (!songRange || !(songRange.f0_p50_hz > 40)) {
    hint.textContent = `${mLead ? "模型音区：" + mLead : "模型音域未标注"} · 可点右侧「检测歌曲音域」自动匹配建议移调`;
    return;
  }
  const sText = fmtRange(songRange.f0_p05_hz, songRange.f0_p50_hz, songRange.f0_p95_hz);
  if (!(m.median_f0_hz > 40)) {
    hint.textContent = `歌曲音区 ${sText} · 模型音域未标注`;
    return;
  }
  const mText = fmtRange(m.f0_p05_hz, m.median_f0_hz, m.f0_p95_hz);
  const shift = Math.max(-12, Math.min(12, Math.round(12 * Math.log2(m.median_f0_hz / songRange.f0_p50_hz))));
  const recShift = Math.abs(shift) <= 1 ? 0 : shift;
  suggestedPitch = recShift;
  const shiftNote = recShift === 0 ? "建议原调（0，伴奏无损）" : `建议 ${recShift > 0 ? "+" + recShift : recShift} 半音（伴奏同步）`;
  let text = `模型 ${mText} vs 歌曲 ${sText} · ${shiftNote}`;
  if (m.f0_p95_hz > 40 && songRange.f0_p95_hz > 40) {
    const over = Math.round(12 * Math.log2((songRange.f0_p95_hz * Math.pow(2, recShift / 12)) / m.f0_p95_hz));
    if (over > 2) text += ` · ⚠ 高音 +${over}`;
  }
  if (m.f0_p05_hz > 40 && songRange.f0_p05_hz > 40) {
    const under = Math.round(12 * Math.log2(m.f0_p05_hz / (songRange.f0_p05_hz * Math.pow(2, recShift / 12))));
    if (under > 2) text += ` · ⚠ 低音 -${under}`;
  }
  hint.textContent = text;
  if (applyBtn) applyBtn.hidden = false;
}

let toastTimer = null;
function showToast(msg, kind = "") {
  const el = $("toast");
  el.textContent = msg;
  el.className = "toast" + (kind ? " " + kind : "");
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 3800);
}

async function api(url, opts = {}) {
  const res = await fetch(url, opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `请求失败 (${res.status})`);
  return data;
}

async function uploadFile(file) {
  const res = await fetch("/api/studio/rvc/upload", {
    method: "POST",
    headers: { "X-Filename": encodeURIComponent(file.name) },
    body: file,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `上传失败 (${res.status})`);
  return data.upload_id;
}

function switchTab(tab) {
  activeTab = tab;
  document.querySelectorAll(".tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
  $("pane-train").hidden = tab !== "train";
  $("pane-convert").hidden = tab !== "convert";
  savePrefs();
}
document.querySelectorAll(".tab").forEach((b) => b.addEventListener("click", () => switchTab(b.dataset.tab)));

function bindDrop(dropEl, inputEl, onFiles) {
  dropEl.addEventListener("click", () => inputEl.click());
  inputEl.addEventListener("change", () => { if (inputEl.files.length) onFiles([...inputEl.files]); inputEl.value = ""; });
  ["dragenter", "dragover"].forEach((ev) => dropEl.addEventListener(ev, (e) => { e.preventDefault(); dropEl.classList.add("over"); }));
  ["dragleave", "drop"].forEach((ev) => dropEl.addEventListener(ev, (e) => { e.preventDefault(); dropEl.classList.remove("over"); }));
  dropEl.addEventListener("drop", (e) => {
    const files = [...(e.dataTransfer?.files || [])];
    if (files.length) onFiles(files);
  });
}

function renderTrainChips() {
  $("train-drop").hidden = trainFiles.length > 0;
  if (!trainFiles.length) {
    $("train-chips").innerHTML = "";
    return;
  }
  const chips = trainFiles.map((f, i) =>
    `<span class="chip">${esc(f.name)} <button data-rm="${i}" title="移除">&times;</button></span>`
  ).join("");
  $("train-chips").innerHTML = chips + `<button type="button" class="btn sm" data-add-more="1">+ 继续添加</button>`;
}
$("train-chips").addEventListener("click", (e) => {
  if (e.target.closest("[data-add-more]")) { $("train-files").click(); return; }
  const idx = e.target.dataset?.rm;
  if (idx !== undefined) { trainFiles.splice(Number(idx), 1); renderTrainChips(); }
});
bindDrop($("train-drop"), $("train-files"), (files) => {
  trainFiles.push(...files);
  renderTrainChips();
});
bindDrop($("conv-drop"), $("conv-file"), (files) => {
  convFile = files[0];
  songRange = null;
  $("conv-drop").classList.add("has-file");
  $("conv-file-title").textContent = `✓ ${convFile.name}`;
  $("conv-file-label").textContent = `${(convFile.size / 1048576).toFixed(1)} MB · 点击或拖拽可更换歌曲`;
  updateRangeHint();
});

function setAppendMode(model) {
  if (!model) {
    appendModelId = "";
    $("append-banner").hidden = true;
    $("train-heading").textContent = "训练新音色模型";
    $("train-name").disabled = false;
    $("btn-train").textContent = "开始训练";
    return;
  }
  appendModelId = model.id;
  $("append-text").textContent = `追加素材模式：将为「${model.name}」合并已有 ${model.dataset_count} 段干声与新歌曲重新训练`;
  $("append-banner").hidden = false;
  $("train-heading").textContent = `为「${model.name}」追加素材`;
  $("train-name").value = model.name;
  $("train-name").disabled = true;
  $("btn-train").textContent = "合并素材并重训";
  window.scrollTo({ top: 0, behavior: "smooth" });
}
$("btn-cancel-append").addEventListener("click", () => setAppendMode(null));

function renderModels() {
  const sel = $("conv-model");
  const prev = sel.value;
  if (!models.length) {
    sel.innerHTML = `<option value="">暂无音色模型，请先训练或导入</option>`;
  } else {
    sel.innerHTML = models.map((m) => {
      const shortP = fmtShortPitch(m.median_f0_hz) || fmtRange(m.f0_p05_hz, 0, m.f0_p95_hz);
      const extra = shortP ? ` · ${shortP}` : (m.clean_vocal_seconds > 0 ? ` · ${fmtSec(m.clean_vocal_seconds)}` : "");
      return `<option value="${esc(m.id)}">${esc(m.name)}${esc(extra)}</option>`;
    }).join("");
    const preferred = prev || savedModelId;
    sel.value = preferred && models.some((m) => m.id === preferred) ? preferred : models[0].id;
    savedModelId = sel.value;
  }
  updateRangeHint();

  const list = $("models-list");
  if (!models.length) {
    list.innerHTML = `<div class="empty">还没有音色模型，在上方拖入几首歌手歌曲即可开始训练。</div>`;
    return;
  }
  list.innerHTML = models.map((m) => {
    const range = fmtRange(m.f0_p05_hz, m.median_f0_hz, m.f0_p95_hz, true);
    const parts = [
      m.source === "imported" ? "导入模型" : `训练 ${m.epochs || "--"} 轮`,
      `${Math.round((m.sr || 40000) / 1000)}k`,
      m.base_model ? `底模 ${m.base_model}` : "",
      m.clean_vocal_seconds > 0 ? `干声 ${fmtSec(m.clean_vocal_seconds)}` : "",
      range || (m.median_f0_hz > 0 ? `基频 ${Math.round(m.median_f0_hz)} Hz` : "音域未标注"),
      m.dataset_count > 0 ? `已缓存 ${m.dataset_count} 段干声` : "",
      m.has_index ? "含索引" : "",
    ].filter(Boolean).join(" · ");
    const appendBtn = m.dataset_count > 0
      ? `<button class="btn sm" data-append="${esc(m.id)}">追加素材</button>` : "";
    return `<div class="item">
      <div class="item-main">
        <div class="item-title">${esc(m.name)}</div>
        <div class="item-meta">${esc(parts)}</div>
      </div>
      <div class="item-actions">
        <button class="btn sm primary" data-use="${esc(m.id)}">去翻唱</button>
        ${appendBtn}
        <button class="btn sm danger" data-del-model="${esc(m.id)}">删除</button>
      </div>
    </div>`;
  }).join("");
}

$("models-list").addEventListener("click", async (e) => {
  const btn = e.target.closest("button");
  if (!btn) return;
  if (btn.dataset.use) {
    $("conv-model").value = btn.dataset.use;
    savePrefs();
    switchTab("convert");
  } else if (btn.dataset.append) {
    const m = models.find((x) => x.id === btn.dataset.append);
    if (m) setAppendMode(m);
  } else if (btn.dataset.delModel) {
    const id = btn.dataset.delModel;
    const m = models.find((x) => x.id === id);
    if (!confirm(`确定删除音色模型「${m?.name || id}」吗？此操作不可恢复。`)) return;
    try {
      await api(`/api/studio/rvc/models/${encodeURIComponent(id)}`, { method: "DELETE" });
      if (appendModelId === id) setAppendMode(null);
      showToast("模型已删除", "ok");
      await refreshLists();
    } catch (err) { showToast(err.message, "err"); }
  }
});

function fmtDb(v) {
  const n = Number(v) || 0;
  return `${n > 0 ? "+" : ""}${n.toFixed(1)} dB`;
}

let activeMixer = null;

function stopActiveMixer() {
  if (!activeMixer) return;
  try { activeMixer.vocAudio.pause(); } catch {}
  try { activeMixer.instAudio.pause(); } catch {}
  if (activeMixer.raf) cancelAnimationFrame(activeMixer.raf);
  const btn = document.querySelector(`[data-mix-play="${activeMixer.id}"]`);
  if (btn) btn.textContent = "双轨试听";
  activeMixer = null;
}

function getOrCreateMixer(cover) {
  if (activeMixer && activeMixer.id === cover.id) return activeMixer;
  stopActiveMixer();
  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  const vocAudio = new Audio(cover.vocals_url);
  const instAudio = new Audio(cover.inst_url);
  vocAudio.preload = "auto";
  instAudio.preload = "auto";
  const vocGain = ctx.createGain();
  const instGain = ctx.createGain();
  ctx.createMediaElementSource(vocAudio).connect(vocGain).connect(ctx.destination);
  ctx.createMediaElementSource(instAudio).connect(instGain).connect(ctx.destination);
  const vEl = $(`mix-voc-${cover.id}`);
  const iEl = $(`mix-inst-${cover.id}`);
  vocGain.gain.value = Math.pow(10, (Number(vEl?.value ?? cover.vocal_gain_db ?? 0)) / 20);
  instGain.gain.value = Math.pow(10, (Number(iEl?.value ?? cover.inst_gain_db ?? 0)) / 20);
  const state = { id: cover.id, ctx, vocAudio, instAudio, vocGain, instGain, raf: 0 };
  const onEnded = () => {
    if (activeMixer === state) stopActiveMixer();
  };
  vocAudio.addEventListener("ended", onEnded);
  instAudio.addEventListener("ended", onEnded);
  activeMixer = state;
  return state;
}

function tickMixer() {
  if (!activeMixer) return;
  const { id, vocAudio, instAudio } = activeMixer;
  const dur = Math.max(vocAudio.duration || 0, instAudio.duration || 0);
  const cur = vocAudio.currentTime || 0;
  const seek = $(`mix-seek-${id}`);
  const timeEl = $(`mix-time-${id}`);
  if (seek && dur > 0) seek.value = String((cur / dur) * 100);
  if (timeEl) timeEl.textContent = `${fmtSec(cur)} / ${fmtSec(dur)}`;
  if (!vocAudio.paused || !instAudio.paused) {
    activeMixer.raf = requestAnimationFrame(tickMixer);
  }
}

function renderCovers() {
  stopActiveMixer();
  const list = $("covers-list");
  if (!covers.length) {
    list.innerHTML = `<div class="empty">还没有翻唱记录。</div>`;
    return;
  }
  list.innerHTML = covers.map((c) => {
    const pitch = c.pitch_shift > 0 ? `+${c.pitch_shift}` : `${c.pitch_shift}`;
    const inst = c.inst_pitch_shift ? `伴奏 ${c.inst_pitch_shift > 0 ? "+" : ""}${c.inst_pitch_shift}` : "";
    const songR = fmtRange(c.song_f0_p05_hz, c.song_f0_p50_hz, c.song_f0_p95_hz);
    const ratio = (c.has_inst && (c.vocal_gain_db || c.inst_gain_db))
      ? `混音 人声${fmtDb(c.vocal_gain_db)} / 伴奏${fmtDb(c.inst_gain_db)}` : "";
    const meta = [
      c.model_name ? `音色：${c.model_name}` : "",
      `移调 ${pitch}`,
      inst,
      songR ? `原曲 ${songR}` : "",
      ratio,
      c.duration_seconds > 0 ? fmtSec(c.duration_seconds) : "",
    ].filter(Boolean).join(" · ");
    const vocalsBtn = c.has_vocals
      ? `<button class="btn sm" data-play-src="${esc(c.vocals_url)}" data-cid="${esc(c.id)}">听纯人声</button>` : "";
    const mixBtn = (c.has_vocals && c.has_inst)
      ? `<button class="btn sm" data-toggle-mixer="${esc(c.id)}">调音 / 合并</button>` : "";
    const vDb = Number(c.vocal_gain_db || 0);
    const iDb = Number(c.inst_gain_db || 0);
    const bDb = Number(c.backing_gain_db || 0);
    const rev = Number(c.reverb ?? 0.15);
    const pres = Number(c.presence_db || 0);
    const bLabel = bDb <= -23.5 ? "静音" : fmtDb(bDb);
    const backingCtrl = c.has_backing ? `
          <div class="field" style="margin:0">
            <label for="mix-back-${esc(c.id)}">原曲和声：<span id="mix-back-val-${esc(c.id)}">${bLabel}</span></label>
            <input id="mix-back-${esc(c.id)}" data-mix-slider="back" data-cid="${esc(c.id)}" type="range" min="-24" max="6" step="0.5" value="${bDb}">
          </div>` : "";
    const dryCtrl = c.has_vocals_dry ? `
          <div class="field" style="margin:0">
            <label for="mix-rev-${esc(c.id)}">后期混响（合并生效）：<span id="mix-rev-val-${esc(c.id)}">${rev.toFixed(2)}</span></label>
            <input id="mix-rev-${esc(c.id)}" data-mix-slider="rev" data-cid="${esc(c.id)}" type="range" min="0" max="0.6" step="0.05" value="${rev}">
          </div>
          <div class="field" style="margin:0">
            <label for="mix-pres-${esc(c.id)}">人声明亮度（合并生效）：<span id="mix-pres-val-${esc(c.id)}">${fmtDb(pres)}</span></label>
            <input id="mix-pres-${esc(c.id)}" data-mix-slider="pres" data-cid="${esc(c.id)}" type="range" min="-4" max="4" step="0.5" value="${pres}">
          </div>` : "";
    const mixerHtml = (c.has_vocals && c.has_inst) ? `
      <div class="mixer" id="mixer-${esc(c.id)}" hidden>
        <div class="mixer-grid">
          <div class="field" style="margin:0">
            <label for="mix-voc-${esc(c.id)}">人声音量：<span id="mix-voc-val-${esc(c.id)}">${fmtDb(vDb)}</span></label>
            <input id="mix-voc-${esc(c.id)}" data-mix-slider="voc" data-cid="${esc(c.id)}" type="range" min="-12" max="6" step="0.5" value="${vDb}">
          </div>
          <div class="field" style="margin:0">
            <label for="mix-inst-${esc(c.id)}">伴奏音量：<span id="mix-inst-val-${esc(c.id)}">${fmtDb(iDb)}</span></label>
            <input id="mix-inst-${esc(c.id)}" data-mix-slider="inst" data-cid="${esc(c.id)}" type="range" min="-12" max="6" step="0.5" value="${iDb}">
          </div>
          ${backingCtrl}
          ${dryCtrl}
        </div>
        <div class="mixer-bar">
          <button class="btn sm" data-mix-play="${esc(c.id)}">双轨试听</button>
          <input class="mixer-seek" id="mix-seek-${esc(c.id)}" data-mix-seek="${esc(c.id)}" type="range" min="0" max="100" step="0.2" value="0">
          <span class="mixer-time" id="mix-time-${esc(c.id)}">0:00 / ${fmtSec(c.duration_seconds)}</span>
          <button class="btn sm" data-mix-reset="${esc(c.id)}">重置参数</button>
          <button class="btn sm primary" data-mix-save="${esc(c.id)}">按当前比例合并</button>
        </div>
      </div>` : "";
    return `<div class="item" style="flex-direction:column;align-items:stretch">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
        <div class="item-main">
          <div class="item-title">${esc(c.title)}</div>
          <div class="item-meta">${esc(meta)}</div>
        </div>
        <div class="item-actions">
          <button class="btn sm" data-play-src="${esc(c.audio_url)}" data-cid="${esc(c.id)}">听成品</button>
          ${vocalsBtn}
          ${mixBtn}
          <a class="btn sm" id="dl-${esc(c.id)}" href="${esc(c.audio_url)}?download=1" download style="text-decoration:none">下载 WAV</a>
          <button class="btn sm danger" data-del-cover="${esc(c.id)}">删除</button>
        </div>
      </div>
      <audio id="audio-${esc(c.id)}" controls preload="none" src="${esc(c.audio_url)}"></audio>
      ${mixerHtml}
    </div>`;
  }).join("");
}

$("covers-list").addEventListener("input", (e) => {
  const el = e.target;
  if (el.dataset.mixSlider && el.dataset.cid) {
    const id = el.dataset.cid;
    const kind = el.dataset.mixSlider;
    const val = Number(el.value) || 0;
    const lbl = $(`mix-${kind}-val-${id}`);
    if (lbl) {
      if (kind === "rev") lbl.textContent = val.toFixed(2);
      else if (kind === "back" && val <= -23.5) lbl.textContent = "静音";
      else lbl.textContent = fmtDb(val);
    }
    if (activeMixer && activeMixer.id === id && (kind === "voc" || kind === "inst")) {
      const node = kind === "voc" ? activeMixer.vocGain : activeMixer.instGain;
      node.gain.value = Math.pow(10, val / 20);
    }
  } else if (el.dataset.mixSeek && activeMixer && activeMixer.id === el.dataset.mixSeek) {
    const dur = Math.max(activeMixer.vocAudio.duration || 0, activeMixer.instAudio.duration || 0);
    if (dur > 0) {
      const t = (Number(el.value) / 100) * dur;
      activeMixer.vocAudio.currentTime = t;
      activeMixer.instAudio.currentTime = t;
    }
  }
});

$("covers-list").addEventListener("click", async (e) => {
  const btn = e.target.closest("button");
  if (!btn) return;
  if (btn.dataset.playSrc && btn.dataset.cid) {
    stopActiveMixer();
    const audio = $(`audio-${btn.dataset.cid}`);
    if (audio) {
      if (audio.getAttribute("src") !== btn.dataset.playSrc) {
        audio.src = btn.dataset.playSrc;
      }
      audio.play().catch(() => {});
    }
  } else if (btn.dataset.toggleMixer) {
    const panel = $(`mixer-${btn.dataset.toggleMixer}`);
    if (panel) panel.hidden = !panel.hidden;
  } else if (btn.dataset.mixPlay) {
    const id = btn.dataset.mixPlay;
    const c = covers.find((x) => x.id === id);
    if (!c) return;
    const single = $(`audio-${id}`);
    if (single) single.pause();
    if (activeMixer && activeMixer.id === id && !activeMixer.vocAudio.paused) {
      activeMixer.vocAudio.pause();
      activeMixer.instAudio.pause();
      if (activeMixer.raf) cancelAnimationFrame(activeMixer.raf);
      btn.textContent = "双轨试听";
      return;
    }
    const m = getOrCreateMixer(c);
    try {
      if (m.ctx.state === "suspended") await m.ctx.resume();
      m.instAudio.currentTime = m.vocAudio.currentTime;
      await Promise.all([m.vocAudio.play(), m.instAudio.play()]);
      btn.textContent = "暂停试听";
      m.raf = requestAnimationFrame(tickMixer);
    } catch (err) {
      showToast(`试听失败：${err.message || err}`, "err");
    }
  } else if (btn.dataset.mixReset) {
    const id = btn.dataset.mixReset;
    [["voc", "0"], ["inst", "0"], ["back", "0"], ["rev", "0.15"], ["pres", "0"]].forEach(([k, def]) => {
      const el = $(`mix-${k}-${id}`);
      if (el) { el.value = def; el.dispatchEvent(new Event("input", { bubbles: true })); }
    });
  } else if (btn.dataset.mixSave) {
    const id = btn.dataset.mixSave;
    const vDb = Number($(`mix-voc-${id}`)?.value ?? 0);
    const iDb = Number($(`mix-inst-${id}`)?.value ?? 0);
    const bEl = $(`mix-back-${id}`);
    const rEl = $(`mix-rev-${id}`);
    const pEl = $(`mix-pres-${id}`);
    const payload = { vocal_gain_db: vDb, inst_gain_db: iDb };
    if (bEl) payload.backing_gain_db = Number(bEl.value ?? 0);
    if (rEl) payload.reverb = Number(rEl.value ?? 0.15);
    if (pEl) payload.presence_db = Number(pEl.value ?? 0);
    btn.disabled = true;
    try {
      const res = await api(`/api/studio/rvc/covers/${encodeURIComponent(id)}/remix`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const c = covers.find((x) => x.id === id);
      if (c) {
        c.vocal_gain_db = res.vocal_gain_db;
        c.inst_gain_db = res.inst_gain_db;
        if (res.backing_gain_db !== undefined) c.backing_gain_db = res.backing_gain_db;
        if (res.reverb !== undefined) c.reverb = res.reverb;
        if (res.presence_db !== undefined) c.presence_db = res.presence_db;
        const freshUrl = `${c.audio_url}?v=${Date.now()}`;
        const audio = $(`audio-${id}`);
        if (audio) { audio.src = freshUrl; audio.load(); }
        const dl = $(`dl-${id}`);
        if (dl) dl.href = `${freshUrl}&download=1`;
      }
      const extras = [
        res.backing_gain_db !== undefined && bEl ? `和声 ${res.backing_gain_db <= -23.5 ? "静音" : fmtDb(res.backing_gain_db)}` : "",
        res.reverb !== undefined && rEl ? `混响 ${Number(res.reverb).toFixed(2)}` : "",
        res.presence_db !== undefined && pEl ? `明亮 ${fmtDb(res.presence_db)}` : "",
      ].filter(Boolean).join(" / ");
      showToast(`已重新合并：人声 ${fmtDb(vDb)} / 伴奏 ${fmtDb(iDb)}${extras ? " / " + extras : ""}`, "ok");
    } catch (err) {
      showToast(err.message, "err");
    } finally {
      btn.disabled = false;
    }
  } else if (btn.dataset.delCover) {
    const id = btn.dataset.delCover;
    if (!confirm("确定删除这条翻唱记录吗？")) return;
    stopActiveMixer();
    try {
      await api(`/api/studio/rvc/covers/${encodeURIComponent(id)}`, { method: "DELETE" });
      showToast("翻唱记录已删除", "ok");
      await refreshLists();
    } catch (err) { showToast(err.message, "err"); }
  }
});

async function refreshLists() {
  const [mRes, cRes] = await Promise.all([
    api("/api/studio/rvc/models"),
    api("/api/studio/rvc/covers"),
  ]);
  models = mRes.models || [];
  covers = cRes.covers || [];
  if (appendModelId && !models.some((m) => m.id === appendModelId && m.dataset_count > 0)) {
    setAppendMode(null);
  }
  renderModels();
  renderCovers();
}

const JOB_STAGES = {
  train:   { total: 4, map: { separate: [1, "分离干声"], preprocess: [2, "提取特征"], extract: [2, "提取特征"], index: [3, "构建索引"], train: [4, "模型训练"] } },
  convert: { total: 3, map: { separate: [1, "分离人声"], convert: [2, "音色转换"], mix: [3, "混音合成"] } },
  analyze: { total: 2, map: { separate: [1, "分离人声"], analyze: [2, "音域分析"] } },
};

function formatJobStage(job, pct) {
  const cfg = JOB_STAGES[job.kind];
  if (!cfg) return `${pct}%`;
  if (!job.active && job.stage === "done") return `已完成 ${cfg.total}/${cfg.total} 阶段 · 100%`;
  const hit = cfg.map[job.stage];
  if (hit) return `阶段 ${hit[0]}/${cfg.total}（${hit[1]}）· ${pct}%`;
  if (job.stage === "sleep") return `准备中（释放主引擎显存）· ${pct}%`;
  if (job.active) return `准备中 · ${pct}%`;
  return `${pct}%`;
}

let jobTimer = { active: false, elapsed: 0, eta: null, etaScope: "", syncedAt: 0 };

function fmtClock(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const pad = (n) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(r)}` : `${pad(m)}:${pad(r)}`;
}

function renderJobTimer() {
  const el = $("job-time");
  if (!el || $("job-box").hidden) return;
  if (jobTimer.active) {
    const dt = jobTimer.syncedAt ? Math.max(0, (Date.now() - jobTimer.syncedAt) / 1000) : 0;
    const elapsed = jobTimer.elapsed + dt;
    let etaText = "预计剩余 估算中...";
    if (jobTimer.eta !== null && Number.isFinite(jobTimer.eta)) {
      const rem = Math.max(1, jobTimer.eta - dt);
      const label = jobTimer.etaScope === "stage" ? "本阶段预计剩余" : "预计剩余";
      etaText = `${label} ${fmtClock(rem)}`;
    }
    el.textContent = `已用时 ${fmtClock(elapsed)} · ${etaText}`;
  } else if (jobTimer.elapsed > 0) {
    el.textContent = `总耗时 ${fmtClock(jobTimer.elapsed)}`;
  } else {
    el.textContent = "";
  }
}

async function pollStatus() {
  try {
    const st = await api("/api/studio/rvc/status");
    const badge = $("env-badge");
    if (st.ready) {
      badge.innerHTML = `<span class="dot ok"></span><span>RVC 环境与权重就绪</span>`;
      $("btn-install").hidden = true;
    } else {
      badge.innerHTML = `<span class="dot warn"></span><span>缺少 RVC 环境或权重</span>`;
      $("btn-install").hidden = false;
    }
    if (st.separator_models) {
      const sepMap = {
        "conv-karaoke-model": ["karaoke", { gabox: "Gabox 新版（默认 · 切得更干净/保高频，", aufr33_viperx: "aufr33/viperx（经典稳健 · 备选，" }],
        "conv-dereverb-model": ["dereverb", { less_aggressive: "anvuew 保守版（默认 · 护气声/尾音，", anvuew: "anvuew 标准版（重混响专用，" }],
      };
      for (const [id, [group, prefixes]] of Object.entries(sepMap)) {
        const state = st.separator_models[group] || {};
        for (const opt of $(id).options) {
          if (prefixes[opt.value]) {
            const next = `${prefixes[opt.value]}${state[opt.value] ? "已下载" : "首次自动下载"}）`;
            if (opt.textContent !== next) opt.textContent = next;
          }
        }
      }
    }
    if (st.pretrained_bases) {
      window._pretrainedBases = st.pretrained_bases;
      syncTrainBaseOptions();
    }
    const job = st.job || {};
    const busy = Boolean(job.active);
    const srReady = hasAvailableBaseForSr();
    $("btn-train").disabled = busy || !st.ready || !srReady;
    $("btn-convert").disabled = busy || !st.ready;
    $("btn-analyze-song").disabled = busy || !st.ready;
    $("btn-install").disabled = busy;

    const showBox = busy || Boolean(job.error) || Boolean(job.warning) || (job.finished_at && job.progress >= 1);
    $("job-box").hidden = !showBox;
    if (showBox) {
      const kindMap = { train: "模型训练", convert: "全曲翻唱", install: "环境安装", analyze: "音域检测" };
      const pct = Math.round(Math.max(0, Math.min(1, Number(job.progress) || 0)) * 100);
      $("job-title").textContent = (kindMap[job.kind] || "任务") + (busy ? "进行中" : job.error ? "失败" : "已完成");
      $("job-msg").textContent = job.message || "";
      $("job-bar").style.width = `${pct}%`;
      $("job-pct").textContent = formatJobStage(job, pct);
      $("btn-cancel").hidden = !busy;
      $("job-warn").hidden = !job.warning;
      $("job-warn").textContent = job.warning || "";
      $("job-err").hidden = !job.error;
      $("job-err").textContent = job.error || "";
      jobTimer = {
        active: busy,
        elapsed: Number(job.elapsed_sec) || 0,
        eta: (typeof job.eta_sec === "number" && Number.isFinite(job.eta_sec)) ? job.eta_sec : null,
        etaScope: String(job.eta_scope || ""),
        syncedAt: Date.now(),
      };
      renderJobTimer();
    } else {
      jobTimer.active = false;
    }
    if (lastActive && !busy) {
      if (job.kind === "analyze" && !job.error && job.result) {
        songRange = job.result;
      }
      await refreshLists();
      if (!job.error) {
        const doneDur = job.elapsed_sec > 0 ? `（耗时 ${fmtClock(job.elapsed_sec)}）` : "";
        showToast((job.kind === "convert" ? "翻唱完成，可直接试听！" : job.kind === "analyze" ? "歌曲音域检测完成！" : "任务已完成！") + doneDur, "ok");
        if (job.kind === "train") { trainFiles = []; renderTrainChips(); setAppendMode(null); }
      }
    }
    lastActive = busy;
  } catch (_) {}
}

$("btn-train").addEventListener("click", async () => {
  const name = $("train-name").value.trim();
  if (!appendModelId && !name) return showToast("请先输入模型名称", "err");
  if (!trainFiles.length) return showToast("请至少选择一首参考歌曲", "err");
  $("btn-train").disabled = true;
  try {
    showToast(`正在上传 ${trainFiles.length} 个音频文件...`);
    const uploadIds = [];
    for (const f of trainFiles) uploadIds.push(await uploadFile(f));
    await api("/api/studio/rvc/models/train", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name,
        upload_ids: uploadIds,
        epochs: Number($("train-epochs").value) || 0,
        sample_rate: Number($("train-sr").value) || 0,
        base_model: $("train-base").value || "auto",
        no_karaoke: $("train-no-karaoke").checked,
        no_dereverb: $("train-no-dereverb").checked,
        append_model_id: appendModelId,
      }),
    });
    showToast("已开始训练，请留意上方进度条", "ok");
    await pollStatus();
  } catch (err) {
    showToast(err.message, "err");
    $("btn-train").disabled = false;
  }
});

$("btn-import").addEventListener("click", async () => {
  const pth = $("imp-pth").files[0];
  if (!pth) return showToast("请选择 .pth 模型文件", "err");
  $("btn-import").disabled = true;
  try {
    const pthId = await uploadFile(pth);
    const idx = $("imp-idx").files[0];
    const idxId = idx ? await uploadFile(idx) : "";
    await api("/api/studio/rvc/models/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: $("imp-name").value.trim(), pth_upload_id: pthId, index_upload_id: idxId }),
    });
    $("imp-name").value = ""; $("imp-pth").value = ""; $("imp-idx").value = "";
    showToast("模型导入成功", "ok");
    await refreshLists();
  } catch (err) { showToast(err.message, "err"); }
  finally { $("btn-import").disabled = false; }
});

const CONV_PRESETS = {
  balanced: { index: 0.65, protect: 0.33, reverb: 0.15, gain: 0,   noKaraoke: false, hint: "均衡设置，适合大多数流行歌；不影响上方移调，可随时手动微调。" },
  similar:  { index: 0.80, protect: 0.33, reverb: 0.15, gain: 0,   noKaraoke: false, hint: "提高索引检索权重，音色相似度优先（适合训练素材较干的模型）。" },
  airy:     { index: 0.55, protect: 0.42, reverb: 0.25, gain: 0.5, noKaraoke: false, hint: "提高清音保护与混响，适合慢歌/气声多的曲目，减少电音与破音。" },
  dry:      { index: 0.65, protect: 0.33, reverb: 0,    gain: 0,   noKaraoke: false, hint: "关闭内置混响，输出干声，方便导出后自己后期混音。" },
};
const CUSTOM_PRESET_HINT = "已手动微调参数（仍可点选上方预设一键重置）。";
function setPresetUI(key) {
  activePreset = key;
  document.querySelectorAll("#conv-presets .preset").forEach((b) => b.classList.toggle("active", b.dataset.preset === key));
  $("conv-preset-hint").textContent = CONV_PRESETS[key] ? CONV_PRESETS[key].hint : CUSTOM_PRESET_HINT;
}
function syncPresetFromInputs() {
  const idx = Number($("conv-index").value);
  const prot = Number($("conv-protect").value);
  const rev = Number($("conv-reverb").value);
  const gain = Number($("conv-gain").value);
  const noK = $("conv-no-karaoke").checked;
  const hit = Object.keys(CONV_PRESETS).find((k) => {
    const p = CONV_PRESETS[k];
    return p.index === idx && p.protect === prot && p.reverb === rev && p.gain === gain && p.noKaraoke === noK;
  });
  setPresetUI(hit || "custom");
}
function applyConvPreset(key) {
  const p = CONV_PRESETS[key];
  if (!p) return;
  $("conv-index").value = String(p.index);     $("val-index").textContent = String(p.index);
  $("conv-protect").value = String(p.protect); $("val-protect").textContent = String(p.protect);
  $("conv-reverb").value = String(p.reverb);   $("val-reverb").textContent = String(p.reverb);
  $("conv-gain").value = String(p.gain);       $("val-gain").textContent = String(p.gain);
  $("conv-no-karaoke").checked = p.noKaraoke;
  setPresetUI(key);
  savePrefs();
}
document.querySelectorAll("#conv-presets .preset").forEach((b) => {
  b.addEventListener("click", () => applyConvPreset(b.dataset.preset));
});

$("conv-model").addEventListener("change", () => { updateRangeHint(); savePrefs(); });
$("btn-apply-pitch").addEventListener("click", () => {
  if (suggestedPitch === null) return;
  if (suggestedPitch === 0) {
    $("conv-pitch").value = "0";
    $("conv-pitch-custom-wrap").hidden = true;
  } else {
    $("conv-pitch").value = "custom";
    $("conv-pitch-custom").value = String(suggestedPitch);
    $("conv-pitch-custom-wrap").hidden = false;
  }
  savePrefs();
});
$("btn-analyze-song").addEventListener("click", async () => {
  if (!convFile) return showToast("请先选择或拖入目标歌曲", "err");
  $("btn-analyze-song").disabled = true;
  try {
    showToast("正在上传歌曲以检测音域...");
    const uploadId = await uploadFile(convFile);
    await api("/api/studio/rvc/analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ upload_id: uploadId, title: convFile.name.replace(/\.[^.]+$/, "") }),
    });
    showToast("已开始检测歌曲音域", "ok");
    await pollStatus();
  } catch (err) {
    showToast(err.message, "err");
    $("btn-analyze-song").disabled = false;
  }
});
$("conv-pitch").addEventListener("change", () => {
  $("conv-pitch-custom-wrap").hidden = $("conv-pitch").value !== "custom";
  savePrefs();
});
[["conv-reverb","val-reverb"],["conv-gain","val-gain"],["conv-index","val-index"],["conv-protect","val-protect"]]
  .forEach(([id, out]) => $(id).addEventListener("input", () => { $(out).textContent = $(id).value; syncPresetFromInputs(); savePrefs(); }));
function hasAvailableBaseForSr() {
  const bases = window._pretrainedBases;
  if (!bases) return true;
  const srTag = Number($("train-sr").value) === 48000 ? "48k" : "40k";
  return Object.values(bases).some((m) => Boolean(m && m[srTag]));
}
function syncPitchOptions(autoSelectOnCross = false) {
  const sel = $("conv-pitch"), autoOpt = sel && sel.querySelector('option[value="auto"]');
  if (!sel || !autoOpt) return;
  const isCross = $("conv-cross-gender").value !== "off";
  autoOpt.hidden = !isCross;
  autoOpt.disabled = !isCross;
  if (!isCross && sel.value === "auto") sel.value = "0";
  else if (isCross && autoSelectOnCross && sel.value === "0") sel.value = "auto";
  $("conv-pitch-custom-wrap").hidden = sel.value !== "custom";
}
function syncTrainBaseOptions() {
  const bases = window._pretrainedBases;
  if (!bases) return;
  const srTag = Number($("train-sr").value) === 48000 ? "48k" : "40k";
  const labels = {
    klm43_x3: "KLM 4.3 X3（唱歌/人声优先",
    titan: "TITAN-Medium（通用/多语种",
    lj1995: "官方原版 v2（40k 兼容兜底",
  };
  const sel = $("train-base");
  for (const opt of sel.options) {
    if (opt.value === "auto") {
      opt.textContent = hasAvailableBaseForSr() ? "自动推荐（优先 KLM）" : `自动推荐（${srTag} 暂无可用底模）`;
      continue;
    }
    const baseState = bases[opt.value];
    const prefix = labels[opt.value];
    if (!baseState || !prefix) continue;
    const supported = Object.prototype.hasOwnProperty.call(baseState, srTag);
    const installed = Boolean(baseState[srTag]);
    opt.disabled = !installed;
    opt.textContent = !supported
      ? `${prefix} · 不支持 ${srTag}）`
      : installed ? `${prefix}）` : `${prefix} · 未下载）`;
  }
  if (sel.selectedOptions[0] && sel.selectedOptions[0].disabled) {
    sel.value = "auto";
  }
}
["train-name","train-epochs","train-sr","train-base","train-no-karaoke","train-no-dereverb","conv-pitch-custom","conv-cross-gender","conv-smooth-f0","conv-no-karaoke","conv-no-dereverb","conv-karaoke-model","conv-dereverb-model"]
  .forEach((id) => {
    const el = $(id);
    if (!el) return;
    const onChange = () => {
      if (id === "train-sr") syncTrainBaseOptions();
      if (id === "conv-cross-gender") syncPitchOptions(true);
      if (id === "conv-no-karaoke") syncPresetFromInputs();
      savePrefs();
    };
    el.addEventListener("input", onChange);
    el.addEventListener("change", onChange);
  });

$("btn-convert").addEventListener("click", async () => {
  const modelId = $("conv-model").value;
  if (!modelId) return showToast("请先选择一个音色模型", "err");
  if (!convFile) return showToast("请先选择或拖入目标歌曲", "err");
  const pitch = $("conv-pitch").value === "custom" ? String($("conv-pitch-custom").value || "0") : $("conv-pitch").value;
  $("btn-convert").disabled = true;
  try {
    showToast("正在上传目标歌曲...");
    const uploadId = await uploadFile(convFile);
    await api("/api/studio/rvc/convert", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model_id: modelId,
        upload_id: uploadId,
        title: convFile.name.replace(/\.[^.]+$/, ""),
        pitch,
        index_rate: Number($("conv-index").value),
        protect: Number($("conv-protect").value),
        reverb: Number($("conv-reverb").value),
        vocal_gain_db: Number($("conv-gain").value),
        no_karaoke: $("conv-no-karaoke").checked,
        no_dereverb: $("conv-no-dereverb").checked,
        karaoke_model: $("conv-karaoke-model").value,
        dereverb_model: $("conv-dereverb-model").value,
        cross_gender: $("conv-cross-gender").value,
        smooth_f0: $("conv-smooth-f0").checked,
      }),
    });
    showToast("已开始全曲翻唱", "ok");
    await pollStatus();
  } catch (err) {
    showToast(err.message, "err");
    $("btn-convert").disabled = false;
  }
});

$("btn-install").addEventListener("click", async () => {
  try {
    await api("/api/studio/rvc/install", { method: "POST" });
    showToast("已开始安装 RVC 环境与权重", "ok");
    await pollStatus();
  } catch (err) { showToast(err.message, "err"); }
});
$("btn-cancel").addEventListener("click", async () => {
  try { await api("/api/studio/rvc/cancel", { method: "POST" }); showToast("已发送取消请求"); }
  catch (err) { showToast(err.message, "err"); }
});
$("btn-refresh-models").addEventListener("click", refreshLists);
$("btn-refresh-covers").addEventListener("click", refreshLists);

loadPrefs();
syncPitchOptions();
refreshLists();
pollStatus();
setInterval(pollStatus, 1500);
setInterval(renderJobTimer, 1000);
</script>
</body>
</html>
"""


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt: str, *args: Any) -> None:
        return  # keep console clean

    def _send_json(self, status: int, data: Any) -> None:
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _read_json(self) -> Any:
        try:
            length = int(self.headers.get("Content-Length") or "0")
            raw = self.rfile.read(length) if length > 0 else b"{}"
            return json.loads(raw.decode("utf-8"))
        except Exception:
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": "无效的 JSON 请求"})
            return None

    def _serve_audio(self, path: Path, download_name: str, as_attachment: bool) -> None:
        size = path.stat().st_size
        disp = "attachment" if as_attachment else "inline"
        range_hdr = self.headers.get("Range")
        start, end = 0, size - 1
        status = HTTPStatus.OK
        if range_hdr and not as_attachment:
            m = RANGE_RE.fullmatch(range_hdr.strip())
            if m:
                if m[1]:
                    start = int(m[1])
                if m[2]:
                    end = min(int(m[2]), size - 1)
                if start >= size or start > end:
                    self.send_response(HTTPStatus.REQUESTED_RANGE_NOT_SATISFIABLE)
                    self.send_header("Content-Range", f"bytes */{size}")
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return
                status = HTTPStatus.PARTIAL_CONTENT
        length = end - start + 1
        self.send_response(status)
        self.send_header("Content-Type", "audio/wav")
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Disposition", f'{disp}; filename="{download_name}"')
        self.send_header("Content-Length", str(length))
        if status == HTTPStatus.PARTIAL_CONTENT:
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.end_headers()
        with path.open("rb") as fh:
            fh.seek(start)
            remaining = length
            while remaining > 0:
                chunk = fh.read(min(65536, remaining))
                if not chunk:
                    break
                try:
                    self.wfile.write(chunk)
                except (BrokenPipeError, ConnectionResetError):
                    break
                remaining -= len(chunk)

    def do_GET(self) -> None:
        parsed = urllib.parse.urlsplit(self.path)
        p = parsed.path
        if p in ("/", "/index.html"):
            body = INDEX_HTML.encode("utf-8")
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if p in ("/favicon.ico", "/favicon.png"):
            icon_name, mime = ("icon.ico", "image/x-icon") if p.endswith(".ico") else ("icon.png", "image/png")
            icon_path = REPO_ROOT / "src-tauri" / "icons" / icon_name
            if not icon_path.is_file():
                return self._send_json(HTTPStatus.NOT_FOUND, {"error": "Icon not found"})
            body = icon_path.read_bytes()
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", mime)
            self.send_header("Cache-Control", "public, max-age=3600")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if p == "/api/studio/rvc/status":
            return self._send_json(HTTPStatus.OK, MGR.get_status())
        if p == "/api/studio/rvc/models":
            return self._send_json(HTTPStatus.OK, {"models": MGR.list_models()})
        if p == "/api/studio/rvc/covers":
            return self._send_json(HTTPStatus.OK, {"covers": MGR.list_covers()})
        m = COVER_AUDIO_RE.fullmatch(p)
        if m:
            wav = MGR.get_cover_audio_path(m[1], m[2])
            if wav is None:
                return self._send_json(HTTPStatus.NOT_FOUND, {"error": "翻唱音频不存在"})
            qs = urllib.parse.parse_qs(parsed.query)
            return self._serve_audio(wav, f"{m[1]}-{m[2]}.wav", qs.get("download") == ["1"])
        self._send_json(HTTPStatus.NOT_FOUND, {"error": "Not Found"})

    def do_POST(self) -> None:
        p = urllib.parse.urlsplit(self.path).path
        if p == "/api/studio/rvc/upload":
            return self._handle_upload()
        if p == "/api/studio/rvc/install":
            try:
                MGR.start_install()
                return self._send_json(HTTPStatus.OK, {"ok": True})
            except Exception as err:
                return self._send_json(HTTPStatus.CONFLICT, {"error": str(err)})
        if p == "/api/studio/rvc/cancel":
            return self._send_json(HTTPStatus.OK, {"ok": MGR.cancel_job()})

        body = self._read_json()
        if body is None:
            return
        if p == "/api/studio/rvc/models/import":
            try:
                pth_file = _resolve_upload(str(body.get("pth_upload_id") or "").strip())
                idx_id = str(body.get("index_upload_id") or "").strip()
                idx_bytes, idx_dir = None, None
                if idx_id:
                    idx_file = _resolve_upload(idx_id)
                    idx_bytes, idx_dir = idx_file.read_bytes(), idx_file.parent
                item = MGR.import_model(str(body.get("name") or "").strip() or pth_file.stem, pth_file.read_bytes(), idx_bytes)
                shutil.rmtree(pth_file.parent, ignore_errors=True)
                if idx_dir:
                    shutil.rmtree(idx_dir, ignore_errors=True)
                return self._send_json(HTTPStatus.OK, {"ok": True, "model": item})
            except Exception as err:
                return self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(err)})

        if p == "/api/studio/rvc/models/train":
            try:
                upload_ids = body.get("upload_ids") or []
                if not isinstance(upload_ids, list) or not upload_ids:
                    return self._send_json(HTTPStatus.BAD_REQUEST, {"error": "请至少上传一段参考音频"})
                batch_dir = MGR.uploads_dir / f"batch_{uuid.uuid4().hex[:8]}"
                batch_dir.mkdir(parents=True, exist_ok=True)
                inputs: list[Path] = []
                for uid in upload_ids:
                    src = _resolve_upload(str(uid))
                    dst = batch_dir / f"{len(inputs)}_{src.name}"
                    shutil.move(str(src), str(dst))
                    shutil.rmtree(src.parent, ignore_errors=True)
                    inputs.append(dst)
                model_id = MGR.start_train(
                    str(body.get("name") or "").strip() or "未命名音色",
                    inputs,
                    epochs=int(body.get("epochs") or 0),
                    sample_rate=int(body.get("sample_rate") or 0),
                    base_model=str(body.get("base_model") or "auto").strip(),
                    no_karaoke=bool(body.get("no_karaoke")),
                    no_dereverb=bool(body.get("no_dereverb")),
                    append_model_id=str(body.get("append_model_id") or "").strip(),
                    cleanup_dir=batch_dir,
                )
                return self._send_json(HTTPStatus.OK, {"ok": True, "model_id": model_id})
            except Exception as err:
                return self._send_json(HTTPStatus.CONFLICT, {"error": str(err)})

        if p == "/api/studio/rvc/analyze":
            try:
                upload_id = str(body.get("upload_id") or "").strip()
                if not upload_id:
                    return self._send_json(HTTPStatus.BAD_REQUEST, {"error": "请先上传目标歌曲"})
                target_path = _resolve_upload(upload_id)
                MGR.start_analyze_song(
                    target_path=target_path,
                    title=str(body.get("title") or "").strip() or target_path.stem,
                    cleanup_dir=target_path.parent,
                )
                return self._send_json(HTTPStatus.OK, {"ok": True})
            except Exception as err:
                return self._send_json(HTTPStatus.CONFLICT, {"error": str(err)})

        if p == "/api/studio/rvc/convert":
            try:
                upload_id = str(body.get("upload_id") or "").strip()
                if not upload_id:
                    return self._send_json(HTTPStatus.BAD_REQUEST, {"error": "请先上传目标歌曲"})
                target_path = _resolve_upload(upload_id)
                cover_id = MGR.start_convert(
                    model_id=str(body.get("model_id") or "").strip(),
                    target_path=target_path,
                    title=str(body.get("title") or "").strip() or target_path.stem,
                    pitch=str(body.get("pitch") if body.get("pitch") is not None else "auto"),
                    index_rate=float(body.get("index_rate") if body.get("index_rate") is not None else 0.65),
                    protect=float(body.get("protect") if body.get("protect") is not None else 0.33),
                    reverb=float(body.get("reverb") if body.get("reverb") is not None else 0.15),
                    vocal_gain_db=float(body.get("vocal_gain_db") or 0.0),
                    no_karaoke=bool(body.get("no_karaoke")),
                    no_dereverb=bool(body.get("no_dereverb")),
                    karaoke_model=str(body.get("karaoke_model") or "gabox"),
                    dereverb_model=str(body.get("dereverb_model") or "less_aggressive"),
                    cross_gender=str(body.get("cross_gender") or "off"),
                    smooth_f0=bool(body.get("smooth_f0")),
                    cleanup_dir=target_path.parent,
                )
                return self._send_json(HTTPStatus.OK, {"ok": True, "cover_id": cover_id})
            except Exception as err:
                return self._send_json(HTTPStatus.CONFLICT, {"error": str(err)})

        m_remix = COVER_REMIX_RE.fullmatch(p)
        if m_remix:
            try:
                res = MGR.remix_cover(
                    m_remix[1],
                    vocal_gain_db=float(body.get("vocal_gain_db") or 0.0),
                    inst_gain_db=float(body.get("inst_gain_db") or 0.0),
                    reverb=float(body["reverb"]) if body.get("reverb") is not None else None,
                    presence_db=float(body.get("presence_db") or 0.0),
                    backing_gain_db=float(body.get("backing_gain_db") or 0.0),
                )
                return self._send_json(HTTPStatus.OK, res)
            except FileNotFoundError as err:
                return self._send_json(HTTPStatus.NOT_FOUND, {"error": str(err)})
            except Exception as err:
                return self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(err)})

        self._send_json(HTTPStatus.NOT_FOUND, {"error": "Not Found"})

    def _handle_upload(self) -> None:
        try:
            length = int(self.headers.get("Content-Length") or "0")
        except ValueError:
            return self._send_json(HTTPStatus.BAD_REQUEST, {"error": "无效的 Content-Length"})
        if length <= 0 or length > MAX_UPLOAD_BYTES:
            return self._send_json(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, {"error": "文件为空或超过 512 MB 限制"})
        safe_name = _safe_filename(self.headers.get("X-Filename", ""))
        upload_id = f"up_{uuid.uuid4().hex[:10]}"
        udir = MGR.uploads_dir / upload_id
        udir.mkdir(parents=True, exist_ok=True)
        dest = udir / safe_name
        tmp = dest.with_name(dest.name + ".part")
        try:
            remaining = length
            with tmp.open("wb") as fh:
                while remaining > 0:
                    chunk = self.rfile.read(min(131072, remaining))
                    if not chunk:
                        raise IOError("上传连接中断")
                    fh.write(chunk)
                    remaining -= len(chunk)
            os.replace(tmp, dest)
            return self._send_json(HTTPStatus.OK, {"ok": True, "upload_id": upload_id, "filename": safe_name, "size": length})
        except Exception as err:
            shutil.rmtree(udir, ignore_errors=True)
            return self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": f"上传失败：{err}"})

    def do_DELETE(self) -> None:
        p = urllib.parse.urlsplit(self.path).path
        m = MODEL_DEL_RE.fullmatch(p)
        if m:
            try:
                ok = MGR.delete_model(m[1])
                return self._send_json(HTTPStatus.OK if ok else HTTPStatus.NOT_FOUND, {"ok": ok})
            except Exception as err:
                return self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(err)})
        m = COVER_DEL_RE.fullmatch(p)
        if m:
            try:
                ok = MGR.delete_cover(m[1])
                return self._send_json(HTTPStatus.OK if ok else HTTPStatus.NOT_FOUND, {"ok": ok})
            except Exception as err:
                return self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(err)})
        self._send_json(HTTPStatus.NOT_FOUND, {"error": "Not Found"})


def _open_window(url: str) -> None:
    if os.name == "nt":
        edge_candidates = [
            Path(os.environ.get("PROGRAMFILES(X86)", r"C:\Program Files (x86)")) / "Microsoft/Edge/Application/msedge.exe",
            Path(os.environ.get("PROGRAMFILES", r"C:\Program Files")) / "Microsoft/Edge/Application/msedge.exe",
        ]
        for exe in edge_candidates:
            if exe.is_file():
                try:
                    subprocess.Popen([str(exe), f"--app={url}", "--window-size=1040,860"])
                    return
                except Exception:
                    break
    webbrowser.open(url)


def main() -> int:
    ap = argparse.ArgumentParser(description="YoYo 独立人声训练与翻唱工作台")
    ap.add_argument("--port", type=int, default=0, help="监听端口（默认 0 自动分配空闲端口）")
    ap.add_argument("--no-browser", action="store_true", help="仅启动服务，不自动打开窗口")
    args = ap.parse_args()

    srv = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    port = srv.server_address[1]
    url = f"http://127.0.0.1:{port}"
    print(f"YoYo 人声训练与翻唱工作台已启动：{url}", flush=True)
    print(f"模型目录：{MGR.voice_models_dir}", flush=True)
    print(f"翻唱目录：{MGR.voice_covers_dir}", flush=True)
    print("按 Ctrl+C 或关闭本窗口可退出。", flush=True)

    if not args.no_browser:
        _open_window(url)

    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        srv.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
