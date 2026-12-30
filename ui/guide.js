import { $, openModal, showError } from "/core.js";
import { getLocale, t } from "/i18n.js";

const GUIDE_DATA = {
  "zh-CN": {
    models: `
      <div class="guide-section">
        <h4>四大模型快速对比</h4>
        <div class="guide-table-wrap">
          <table class="guide-table">
            <thead>
              <tr>
                <th>模型</th>
                <th>核心优势</th>
                <th>流式 / 局部重绘</th>
                <th>ABC 乐谱</th>
                <th>适用场景</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td><strong>ACE Music V1 Flash</strong></td>
                <td>综合均衡、指令遵循强</td>
                <td><span class="guide-badge ok">支持</span></td>
                <td>支持生成与参考</td>
                <td>日常创作首选、精细修补、续写</td>
              </tr>
              <tr>
                <td><strong>YuE2</strong></td>
                <td>中文流行与人声质感最佳</td>
                <td><span class="guide-badge">整曲模式</span></td>
                <td>支持 3 种规划模式</td>
                <td>中文抒情/流行、人声翻唱重渲染</td>
              </tr>
              <tr>
                <td><strong>ACE-Step 1.5</strong></td>
                <td>开源整曲、组合灵活</td>
                <td><span class="guide-badge">整曲模式</span></td>
                <td>按配置支持</td>
                <td>2B/4B (XL) 换味、Turbo 快速试听</td>
              </tr>
              <tr>
                <td><strong>ACE-Step 1.0</strong></td>
                <td>轻量经典、显存友好</td>
                <td><span class="guide-badge">整曲模式</span></td>
                <td>不支持</td>
                <td>低显存稳定出歌、经典怀旧风格</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div class="guide-grid">
        <div class="guide-card">
          <h5>ACE Music V1 Flash</h5>
          <ul>
            <li><strong>流式 vs 分阶段</strong>：流式边生成边听；分阶段先规划整首再渲染，结构更连贯。</li>
            <li><strong>核心循环次数</strong>：<code>1</code> 最快试灵感，<code>2</code> 推荐默认（平衡速度与质量），<code>3</code> 细节更好但更慢。</li>
            <li><strong>精度选择</strong>：显存充裕选 <code>BF16 / MXFP8</code>；紧张选 <code>FP8 / INT8 / INT4</code>。</li>
            <li><strong>局部重绘 / 续写</strong>：不满意某一段可直接选中重绘，无需整首重来。</li>
          </ul>
        </div>
        <div class="guide-card">
          <h5>YuE2</h5>
          <ul>
            <li><strong>整曲流水线</strong>：采用 AR + NAR + VAE 整曲生成，不支持流式边听。</li>
            <li><strong>BPM / 调性 / 拍号</strong>：原生 YuE2 <strong>不读</strong>独立理论参数框，请直接写在风格描述（Caption）里，如 <code>62 BPM, F# major, 4/4</code>。</li>
            <li><strong>乐谱联动</strong>：可在作品菜单点「送 YuE2 渲染」复用 ABC 乐谱重新演绎人声与编曲。</li>
          </ul>
        </div>
        <div class="guide-card">
          <h5>ACE-Step 1.5</h5>
          <ul>
            <li><strong>LM 规模</strong>：<code>0.6B</code> 轻快；<code>4B</code> 编曲规划和长结构更好。</li>
            <li><strong>DiT 规模</strong>：<code>2B</code> 省显存；<code>4B (XL)</code> 细节与质感更强。</li>
            <li><strong>变体选择</strong>：<code>SFT</code> 音质上限更高；<code>Turbo</code> 步数少、出歌快。</li>
            <li><strong>VAE</strong>：默认用官方；想换听感可试社区 <code>ScragVAE</code>。</li>
          </ul>
        </div>
        <div class="guide-card">
          <h5>ACE-Step 1.0</h5>
          <ul>
            <li>经典开源整曲模型，资源占用低、运行稳定。</li>
            <li><strong>标签差异</strong>：它的词表收录的是 <code>[inst]</code> 而不是 <code>[Interlude]</code>，纯器乐间奏请改用 <code>[inst]</code>。</li>
            <li>其余段落标签（<code>[intro]</code>、<code>[verse]</code>、<code>[chorus]</code>）建议用小写。</li>
          </ul>
        </div>
      </div>
    `,
    lyrics: `
      <div class="guide-section">
        <h4>常用段落标签</h4>
        <p>方括号标签用于告诉模型曲式结构、情绪起伏和人声进出时机：</p>
        <div class="guide-tag-list">
          <code>[Intro]</code><code>[Verse]</code><code>[Pre-Chorus]</code><code>[Chorus]</code><code>[Bridge]</code><code>[Interlude]</code><code>[Outro]</code><code>[Instrumental]</code>
        </div>
        <ul>
          <li><strong>标签独占一行</strong>：不要把歌词和标签写在同一行。</li>
          <li><strong>段落之间留一个空行</strong>：模型更容易识别段落边界；不要连续空很多行。</li>
          <li><strong>纯器乐段留空</strong>：<code>[Intro]</code>、<code>[Interlude]</code> 下面直接留空，再空一行接下一个段落。</li>
          <li><strong>中文句内空格</strong>：不是必须，但留一个空格可做轻微断句/停顿提示。</li>
          <li><strong>纯音乐生成</strong>：歌词框完全留空，或只写 <code>[Instrumental]</code>。</li>
        </ul>
      </div>

      <div class="guide-callout">
        <strong>高频踩坑：YuE2 在 [Intro] 下写歌词会延迟到 [Verse] 才唱</strong>
        <p>在 YuE2 的训练分布里，<code>[Intro]</code> 强烈倾向于<strong>纯器乐前奏（不开口）</strong>。如果把开头要唱的句子写在 <code>[Intro]</code> 下面，模型会跳过开头，等进入 <code>[Verse]</code> 才开始按顺序消耗歌词队列的第一句，导致整段错位。</p>
        <p><strong>正确写法</strong>（开头先唱一句钩子 → 停顿一段纯音乐间奏 → 再进主歌）：不要用 <code>[Intro]</code> 包住要唱的词，改用 <code>[Verse]</code>（或开口意愿更强的 <code>[Chorus]</code>）+ 空 <code>[Interlude]</code>：</p>
        <div class="guide-code-wrap">
          <button type="button" class="guide-copy-btn" data-copy-target="guide-tpl-intro">复制示例</button>
          <pre class="guide-code" id="guide-tpl-intro">[Verse]
我知道你很难过

[Interlude]

[Verse]
爱一个人 需要缘份
你何苦让自己 越陷越深</pre>
        </div>
      </div>

      <div class="guide-section">
        <h4>跨模型标签兼容性</h4>
        <div class="guide-table-wrap">
          <table class="guide-table">
            <thead>
              <tr>
                <th>模型</th>
                <th>间奏标签</th>
                <th>空行 + 标签写法</th>
                <th>备注</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>ACE Music V1 Flash</td>
                <td><code>[Interlude]</code></td>
                <td>通用</td>
                <td>歌词原样传入 <code># Lyric</code></td>
              </tr>
              <tr>
                <td>YuE2</td>
                <td><code>[Interlude]</code></td>
                <td>通用</td>
                <td>尽量避免在 <code>[Intro]</code> 下放人声词</td>
              </tr>
              <tr>
                <td>ACE-Step 1.5</td>
                <td><code>[Interlude]</code></td>
                <td>通用</td>
                <td>歌词原样传入 <code># Lyric</code></td>
              </tr>
              <tr>
                <td>ACE-Step 1.0</td>
                <td><code>[inst]</code></td>
                <td>通用</td>
                <td>词表无 <code>[Interlude]</code>，请改用 <code>[inst]</code></td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    `,
    yue2: `
      <div class="guide-section">
        <h4>YuE2 规划模式（yue2_cot）怎么选</h4>
        <div class="guide-table-wrap">
          <table class="guide-table">
            <thead>
              <tr>
                <th>模式</th>
                <th>行为说明</th>
                <th>适用场景</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td><strong>Flash 作曲 (flash_lm)</strong></td>
                <td>纯创作默认：自动切到 Flash LM 生成 ABC 乐谱并保留到作品库，再自动切回 YuE2 以 <code>full</code> 模式渲染音频</td>
                <td>一站式「Flash 作曲 + YuE2 渲染」（翻唱参考模式下自动切换为 <code>full</code>）</td>
              </tr>
              <tr>
                <td><strong>旋律+和弦 (full)</strong></td>
                <td>同时保留 ABC 乐谱中的旋律与和弦约束</td>
                <td>忠实翻唱、从「送 YuE2 渲染」承接完整编配</td>
              </tr>
              <tr>
                <td><strong>仅旋律 (melody)</strong></td>
                <td>自动去掉 ABC 里的引号和弦，只保留主旋律，让 YuE2 自由重新配和声与编曲</td>
                <td>想换曲风/换伴奏但保留原旋律线</td>
              </tr>
              <tr>
                <td><strong>无 ABC (off)</strong></td>
                <td>不走符号乐谱规划，直接由文本描述 + 歌词生成音频</td>
                <td>纯文字抽卡灵感（翻唱有参考乐谱时不可选）</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div class="guide-section">
        <h4>ABC 乐谱与歌词对齐技巧</h4>
        <ul>
          <li><strong>段落注释一致</strong>：参考 ABC 里通常包含 <code>% intro</code>、<code>% verse</code>、<code>% chorus</code>、<code>% interlude</code>、<code>% bridge</code>、<code>% outro</code>，歌词的标签顺序尽量与其一一对应。</li>
          <li><strong>警惕休止符 <code>Z</code></strong>：如果 ABC 某一段全是整小节休止（<code>Z</code>），不要在该段对应位置放歌词，否则人声会顺延到下一段。</li>
          <li><strong>开场钩子强化</strong>：若前奏有少量旋律音符后接长休止，可在 ABC 的休止前补一行 <code>% interlude</code> 注释，同时把歌词改为 <code>[Verse]</code> / <code>[Chorus]</code> + 空 <code>[Interlude]</code>。</li>
          <li><strong>速度/调性/拍号写在描述里</strong>：例如：</li>
        </ul>
        <div class="guide-code-wrap">
          <button type="button" class="guide-copy-btn" data-copy-target="guide-tpl-yue2cap">复制示例</button>
          <pre class="guide-code" id="guide-tpl-yue2cap">62 BPM, F# major, 4/4. Warm, polished female vocal leads a restrained acoustic-pop ballad, sparse intimate verses building into a wide emotional chorus, soft atmospheric outro.</pre>
        </div>
      </div>

      <div class="guide-section">
        <h4>Flash / 扒谱 → YuE2 渲染工作流</h4>
        <ol>
          <li><strong>一站式自动（默认）</strong>：在 YuE2 纯创作模式下直接选中「<strong>Flash 作曲</strong>」点生成，后台会自动切换 Flash LM 作曲并保留乐谱到作品库，再自动切回 YuE2 完成音频渲染。</li>
          <li><strong>手动挑选</strong>：也可先用 <strong>ACE Music V1 Flash</strong> 生成结构满意的 Demo（或通过 <strong>SheetSage2</strong> 对参考音频扒谱），在作品菜单点击「<strong>送 YuE2 渲染</strong>」回填 ABC 乐谱（默认 <code>full</code>）。</li>
          <li>想保留旋律但换编曲时，切到「仅旋律（<code>melody</code>）」再生成。</li>
        </ol>
      </div>
    `,
    workflow: `
      <div class="guide-section">
        <h4>风格描述（Caption）万能公式</h4>
        <p>按 <strong>「曲风 + 情绪 + 人声特征 + 主奏乐器 + 动态起伏」</strong> 组合最稳定，尽量避免自相矛盾的标签（例如同时写极简原声和重金属失真）：</p>
        <div class="guide-code-wrap">
          <button type="button" class="guide-copy-btn" data-copy-target="guide-tpl-cap">复制示例</button>
          <pre class="guide-code" id="guide-tpl-cap">Mandarin acoustic pop ballad, 72 BPM, warm airy female vocal, fingerpicked guitar and soft piano in intimate verses, fuller drums and strings blooming in the chorus, gentle reflective outro.</pre>
        </div>
      </div>

      <div class="guide-grid">
        <div class="guide-card">
          <h5>翻唱、修补与续写</h5>
          <ul>
            <li><strong>局部重绘 / 修复</strong>：仅 Flash 支持，适合替换唱疵、换某一段歌词或重新编排尾奏。</li>
            <li><strong>音频扒谱翻唱</strong>：通过 SheetSage2 提取旋律与和弦，再交给 YuE2 或 Flash 重新演绎。</li>
            <li><strong>多抽卡对比</strong>：同歌词换 1–2 个随机种子（seed）往往比疯狂改词更有效。</li>
          </ul>
        </div>
        <div class="guide-card">
          <h5>LoRA 挂载</h5>
          <ul>
            <li>点击左侧栏「<strong>LoRA 挂载</strong>」，选择或导入 <code>.safetensors</code> 权重文件。</li>
            <li>权重缩放合法范围为 <code>0.05 ~ 2.0</code>，常规推荐 <code>0.6 ~ 1.0</code>（过大容易过拟合或破音）。</li>
            <li>应用或卸载后会<strong>自动重启</strong>推理服务使其生效。</li>
          </ul>
        </div>
        <div class="guide-card">
          <h5>AI 辅助模型（LLM）</h5>
          <ul>
            <li>在「<strong>系统设置 → AI 辅助模型</strong>」可配置本地 Ollama 或 OpenAI / Anthropic 兼容接口。</li>
            <li>用于灵感写词、重写歌词、风格反推；可独立配置音频分析专用模型。</li>
            <li>配置独立保存，<strong>无需重启音乐引擎</strong>即可生效。</li>
          </ul>
        </div>
        <div class="guide-card">
          <h5>显存与性能优化</h5>
          <ul>
            <li>优先使用「<strong>使用推荐配置</strong>」自动匹配硬件。</li>
            <li>显存吃紧时：开启<strong>低显存模式</strong>、把语言模型量化调到 <code>INT8 / INT4</code>、将生成方式改为「分阶段」。</li>
            <li>必要时可开启 <code>Split Vocab</code>（词表拆分）和 <code>Decoder Half</code>（半精度解码器）进一步压显存。</li>
          </ul>
        </div>
      </div>
    `,
  },
  "en-US": {
    models: `
      <div class="guide-section">
        <h4>Model Comparison</h4>
        <div class="guide-table-wrap">
          <table class="guide-table">
            <thead>
              <tr>
                <th>Model</th>
                <th>Strengths</th>
                <th>Streaming / Retake</th>
                <th>ABC Score</th>
                <th>Best For</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td><strong>ACE Music V1 Flash</strong></td>
                <td>Best all-around, strong prompt adherence</td>
                <td><span class="guide-badge ok">Supported</span></td>
                <td>Generate &amp; reference</td>
                <td>Daily creation, local repair, continuation</td>
              </tr>
              <tr>
                <td><strong>YuE2</strong></td>
                <td>Top Chinese pop &amp; vocal expressiveness</td>
                <td><span class="guide-badge">Whole song</span></td>
                <td>3 planning modes</td>
                <td>Mandarin pop/ballads, vocal re-rendering</td>
              </tr>
              <tr>
                <td><strong>ACE-Step 1.5</strong></td>
                <td>Open-source whole song, flexible combos</td>
                <td><span class="guide-badge">Whole song</span></td>
                <td>Config-dependent</td>
                <td>2B/4B (XL) variety, fast Turbo drafts</td>
              </tr>
              <tr>
                <td><strong>ACE-Step 1.0</strong></td>
                <td>Lightweight classic, low VRAM</td>
                <td><span class="guide-badge">Whole song</span></td>
                <td>No</td>
                <td>Low-VRAM stability, classic vibes</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div class="guide-grid">
        <div class="guide-card">
          <h5>ACE Music V1 Flash</h5>
          <ul>
            <li><strong>Streaming vs Staged</strong>: Streaming plays as it generates; Staged plans the full song first for tighter structure.</li>
            <li><strong>Loop Depth</strong>: <code>1</code> fastest draft, <code>2</code> recommended balance, <code>3</code> higher detail (slower).</li>
            <li><strong>Precision</strong>: Use <code>BF16 / MXFP8</code> with plenty of VRAM, or <code>FP8 / INT8 / INT4</code> when tight.</li>
            <li><strong>Retake / Repair</strong>: Regenerate only a section instead of re-rolling the entire track.</li>
          </ul>
        </div>
        <div class="guide-card">
          <h5>YuE2</h5>
          <ul>
            <li><strong>Whole-song pipeline</strong>: AR + NAR + VAE without streaming playback.</li>
            <li><strong>BPM / Key / Meter</strong>: Native YuE2 <strong>rejects</strong> separate theory fields — write them in the Caption (e.g. <code>62 BPM, F# major, 4/4</code>).</li>
            <li><strong>Score handoff</strong>: Use "Render with YuE2" from a track menu to re-render vocals and arrangement from its ABC score.</li>
          </ul>
        </div>
        <div class="guide-card">
          <h5>ACE-Step 1.5</h5>
          <ul>
            <li><strong>LM Size</strong>: <code>0.6B</code> fast; <code>4B</code> stronger arrangement &amp; long structure.</li>
            <li><strong>DiT Size</strong>: <code>2B</code> lighter; <code>4B (XL)</code> richer detail.</li>
            <li><strong>Variant</strong>: <code>SFT</code> higher quality; <code>Turbo</code> fewer steps and faster output.</li>
            <li><strong>VAE</strong>: Official by default; try community <code>ScragVAE</code> for an alternate texture.</li>
          </ul>
        </div>
        <div class="guide-card">
          <h5>ACE-Step 1.0</h5>
          <ul>
            <li>Classic lightweight open-source model with modest VRAM footprint.</li>
            <li><strong>Tag difference</strong>: Its vocab includes <code>[inst]</code>, not <code>[Interlude]</code> — use <code>[inst]</code> for instrumental breaks.</li>
            <li>Lowercase tags (<code>[intro]</code>, <code>[verse]</code>, <code>[chorus]</code>) are safest here.</li>
          </ul>
        </div>
      </div>
    `,
    lyrics: `
      <div class="guide-section">
        <h4>Common Section Tags</h4>
        <p>Bracketed labels guide song structure, dynamics, and vocal entries:</p>
        <div class="guide-tag-list">
          <code>[Intro]</code><code>[Verse]</code><code>[Pre-Chorus]</code><code>[Chorus]</code><code>[Bridge]</code><code>[Interlude]</code><code>[Outro]</code><code>[Instrumental]</code>
        </div>
        <ul>
          <li><strong>One tag per line</strong>: Never put lyrics on the same line as a section tag.</li>
          <li><strong>One blank line between sections</strong>: Keeps boundaries clear without adding excessive empty lines.</li>
          <li><strong>Leave instrumental sections empty</strong>: Keep nothing under <code>[Intro]</code> / <code>[Interlude]</code>, then add a blank line before the next tag.</li>
          <li><strong>Spaces inside Chinese lines</strong>: Optional; acts as a light phrasing/pause cue.</li>
          <li><strong>Instrumental tracks</strong>: Leave lyrics blank or write <code>[Instrumental]</code>.</li>
        </ul>
      </div>

      <div class="guide-callout">
        <strong>Common Pitfall: Lyrics under [Intro] in YuE2 get delayed into [Verse]</strong>
        <p>YuE2 strongly treats <code>[Intro]</code> as an <strong>instrumental opening</strong>. Lyrics placed under <code>[Intro]</code> are often skipped at the start and consumed only once <code>[Verse]</code> begins, shifting every line after it.</p>
        <p><strong>Recommended pattern</strong> (opening sung hook → instrumental pause → verse): avoid wrapping sung lines in <code>[Intro]</code>; use <code>[Verse]</code> (or <code>[Chorus]</code> for a stronger entry cue) plus an empty <code>[Interlude]</code>:</p>
        <div class="guide-code-wrap">
          <button type="button" class="guide-copy-btn" data-copy-target="guide-tpl-intro">Copy</button>
          <pre class="guide-code" id="guide-tpl-intro">[Verse]
我知道你很难过

[Interlude]

[Verse]
爱一个人 需要缘份
你何苦让自己 越陷越深</pre>
        </div>
      </div>

      <div class="guide-section">
        <h4>Cross-Model Tag Compatibility</h4>
        <div class="guide-table-wrap">
          <table class="guide-table">
            <thead>
              <tr>
                <th>Model</th>
                <th>Break Tag</th>
                <th>Blank-line Format</th>
                <th>Notes</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>ACE Music V1 Flash</td>
                <td><code>[Interlude]</code></td>
                <td>Supported</td>
                <td>Passed verbatim into <code># Lyric</code></td>
              </tr>
              <tr>
                <td>YuE2</td>
                <td><code>[Interlude]</code></td>
                <td>Supported</td>
                <td>Avoid putting sung lines under <code>[Intro]</code></td>
              </tr>
              <tr>
                <td>ACE-Step 1.5</td>
                <td><code>[Interlude]</code></td>
                <td>Supported</td>
                <td>Passed verbatim into <code># Lyric</code></td>
              </tr>
              <tr>
                <td>ACE-Step 1.0</td>
                <td><code>[inst]</code></td>
                <td>Supported</td>
                <td>Use <code>[inst]</code> instead of <code>[Interlude]</code></td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    `,
    yue2: `
      <div class="guide-section">
        <h4>YuE2 Planning Modes (yue2_cot)</h4>
        <div class="guide-table-wrap">
          <table class="guide-table">
            <thead>
              <tr>
                <th>Mode</th>
                <th>Behavior</th>
                <th>Best For</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td><strong>Flash Compose (flash_lm)</strong></td>
                <td>Pure-creation default: switches to Flash LM to compose and save an ABC score in the library, then switches back to YuE2 to render in <code>full</code> mode</td>
                <td>One-stop Flash compose + YuE2 render (auto-switches to <code>full</code> in cover/reference mode)</td>
              </tr>
              <tr>
                <td><strong>Melody + Chords (full)</strong></td>
                <td>Conditions on both melody and chords from the ABC score</td>
                <td>Faithful covers &amp; "Render with YuE2" handoffs</td>
              </tr>
              <tr>
                <td><strong>Melody Only (melody)</strong></td>
                <td>Strips quoted guitar chords so YuE2 re-harmonizes and re-arranges around the vocal melody</td>
                <td>Fresh arrangement while keeping the melody</td>
              </tr>
              <tr>
                <td><strong>No ABC (off)</strong></td>
                <td>Direct text + lyrics generation without symbolic score planning</td>
                <td>Free-form drafting (disabled when a cover score is attached)</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div class="guide-section">
        <h4>ABC Score &amp; Lyrics Alignment</h4>
        <ul>
          <li><strong>Match section comments</strong>: Align lyric tags with <code>% intro</code>, <code>% verse</code>, <code>% chorus</code>, <code>% interlude</code>, <code>% bridge</code>, and <code>% outro</code> in the ABC score.</li>
          <li><strong>Watch out for full-bar rests (<code>Z</code>)</strong>: Do not put sung lines under sections where the vocal track is all rests.</li>
          <li><strong>Opening hook tip</strong>: Add a <code>% interlude</code> comment right before a long post-hook rest, and pair it with <code>[Verse]</code>/<code>[Chorus]</code> + empty <code>[Interlude]</code>.</li>
          <li><strong>Put tempo, key &amp; meter in Caption</strong>:</li>
        </ul>
        <div class="guide-code-wrap">
          <button type="button" class="guide-copy-btn" data-copy-target="guide-tpl-yue2cap">Copy</button>
          <pre class="guide-code" id="guide-tpl-yue2cap">62 BPM, F# major, 4/4. Warm, polished female vocal leads a restrained acoustic-pop ballad, sparse intimate verses building into a wide emotional chorus, soft atmospheric outro.</pre>
        </div>
      </div>

      <div class="guide-section">
        <h4>Flash / Transcription → YuE2 Workflow</h4>
        <ol>
          <li><strong>One-stop auto (default)</strong>: In YuE2 pure creation, keep <strong>Flash Compose</strong> selected and click Generate to run Flash LM composition (saving the score in your library) and automatically render with YuE2.</li>
          <li><strong>Manual curation</strong>: Draft a strong structure in <strong>ACE Music V1 Flash</strong> (or transcribe reference audio via <strong>SheetSage2</strong>), then click <strong>Render with YuE2</strong> in the track menu to pre-fill the ABC score (defaults to <code>full</code>).</li>
          <li>Switch to <code>melody</code> mode if you want to keep the melody line while changing chords and backing arrangement.</li>
        </ol>
      </div>
    `,
    workflow: `
      <div class="guide-section">
        <h4>Caption Formula</h4>
        <p>Combine <strong>Genre + Mood + Vocal timbre + Lead instruments + Dynamic arc</strong>, and avoid conflicting style tags:</p>
        <div class="guide-code-wrap">
          <button type="button" class="guide-copy-btn" data-copy-target="guide-tpl-cap">Copy</button>
          <pre class="guide-code" id="guide-tpl-cap">Mandarin acoustic pop ballad, 72 BPM, warm airy female vocal, fingerpicked guitar and soft piano in intimate verses, fuller drums and strings blooming in the chorus, gentle reflective outro.</pre>
        </div>
      </div>

      <div class="guide-grid">
        <div class="guide-card">
          <h5>Covers, Retakes &amp; Continuation</h5>
          <ul>
            <li><strong>Retake / Repair</strong>: Available on Flash to fix a vocal flaw or swap a single section without regenerating the whole song.</li>
            <li><strong>Transcription covers</strong>: Extract melody and chords with SheetSage2, then render with YuE2 or Flash.</li>
            <li><strong>Seed rolling</strong>: Trying 1–2 different seeds often beats heavily rewriting good lyrics.</li>
          </ul>
        </div>
        <div class="guide-card">
          <h5>LoRA Mounting</h5>
          <ul>
            <li>Open <strong>LoRA</strong> in the left rail and pick or import a <code>.safetensors</code> file.</li>
            <li>Valid scale is <code>0.05 ~ 2.0</code>; <code>0.6 ~ 1.0</code> is usually the sweet spot.</li>
            <li>Applying or unloading restarts the inference engine automatically.</li>
          </ul>
        </div>
        <div class="guide-card">
          <h5>AI Assistant (LLM)</h5>
          <ul>
            <li>Configure local Ollama or OpenAI/Anthropic-compatible APIs in <strong>Settings → AI Assistant</strong>.</li>
            <li>Powers lyric inspiration, rewriting, and audio style reverse-prompting (with an optional audio-analysis profile).</li>
            <li>Saves independently without restarting the music engine.</li>
          </ul>
        </div>
        <div class="guide-card">
          <h5>VRAM &amp; Performance</h5>
          <ul>
            <li>Start with <strong>Recommended</strong> auto configuration for your hardware.</li>
            <li>When VRAM is tight: enable <strong>Low VRAM Mode</strong>, quantize LM to <code>INT8 / INT4</code>, and switch to Staged generation.</li>
            <li>Enable <code>Split Vocab</code> and <code>Decoder Half</code> if you need extra headroom.</li>
          </ul>
        </div>
      </div>
    `,
  },
};

let _guideTab = "models";

function renderGuideContent() {
  const container = $("guide-content");
  if (!container) return;
  const lang = getLocale() === "en-US" ? "en-US" : "zh-CN";
  const sections = GUIDE_DATA[lang] || GUIDE_DATA["zh-CN"];
  container.innerHTML = sections[_guideTab] || sections.models;

  container.querySelectorAll(".guide-copy-btn").forEach((btn) => {
    btn.textContent = t("guide.copy");
    btn.onclick = async () => {
      const target = $(btn.dataset.copyTarget);
      if (!target) return;
      try {
        await navigator.clipboard.writeText(target.textContent);
        btn.textContent = t("guide.copied");
        setTimeout(() => { btn.textContent = t("guide.copy"); }, 1200);
      } catch (err) {
        showError(t("settings.copyFailed", { err: err.message }));
      }
    };
  });

  container.scrollTop = 0;
}

export function initGuide() {
  const openBtn = $("btn-guide-open");
  const tabsWrap = $("guide-tabs");
  if (!openBtn || !tabsWrap) return;

  openBtn.onclick = () => {
    openModal("modal-guide");
    renderGuideContent();
  };

  tabsWrap.onclick = (e) => {
    const btn = e.target.closest(".guide-tab-btn");
    if (!btn) return;
    _guideTab = btn.dataset.tab || "models";
    tabsWrap.querySelectorAll(".guide-tab-btn").forEach((b) => {
      const active = b === btn;
      b.classList.toggle("active", active);
      b.setAttribute("aria-selected", String(active));
    });
    renderGuideContent();
  };
}
