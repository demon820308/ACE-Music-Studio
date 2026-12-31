import { $, openModal, showError } from "/core.js";
import { getLocale, t } from "/i18n.js";

const TAB_KEYS = [
  { id: "quickstart", labelKey: "guide.tabQuickstart" },
  { id: "models", labelKey: "guide.tabModels" },
  { id: "lyrics", labelKey: "guide.tabLyrics" },
  { id: "score", labelKey: "guide.tabScore" },
  { id: "post", labelKey: "guide.tabPost" },
];

const GUIDE_DATA = {
  "zh-CN": {
    quickstart: `
      <div class="guide-section">
        <h4>三步完成一首歌</h4>
        <div class="guide-steps">
          <div class="guide-step">
            <span class="guide-step-num">1</span>
            <div>
              <strong>选模式与模型</strong>
              <span>日常首选 <code>ACE Music V1 Flash</code>；中文抒情与人声表现推荐 <code>YuE2</code>。</span>
            </div>
          </div>
          <div class="guide-step">
            <span class="guide-step-num">2</span>
            <div>
              <strong>填风格与歌词</strong>
              <span>描述曲风/情绪/人声/乐器，写好段落歌词，或直接导入参考音频与乐谱。</span>
            </div>
          </div>
          <div class="guide-step">
            <span class="guide-step-num">3</span>
            <div>
              <strong>生成、对比与母带导出</strong>
              <span>试听多组种子，用盲听 A/B 挑选最佳版本，再做母带质检与导出证据包。</span>
            </div>
          </div>
        </div>
      </div>

      <div class="guide-section">
        <h4>四种创作模式</h4>
        <div class="guide-grid">
          <div class="guide-card">
            <h5>灵感 (Inspire)</h5>
            <p>只需一句话描述想要的氛围、主题或场景，快速抽卡出灵感 Demo。</p>
          </div>
          <div class="guide-card">
            <h5>翻唱 (Cover)</h5>
            <p>上传或选择参考音频，可通过 SheetSage2 扒谱提取旋律与和弦，再换音色/曲风重新演绎。</p>
          </div>
          <div class="guide-card">
            <h5>自定义 (Custom)</h5>
            <p>完整控制歌词、风格描述、BPM、调性、拍号、ABC 乐谱与采样参数，适合精细打磨。</p>
          </div>
          <div class="guide-card">
            <h5>重绘 (Retake)</h5>
            <p>打开宽屏精剪工作台，进行 AI 局部重绘、同曲克隆修错字、切分轨与导出参考音频。</p>
          </div>
        </div>
      </div>

      <div class="guide-section">
        <h4>左侧工具栏速览</h4>
        <div class="guide-table-wrap">
          <table class="guide-table">
            <thead>
              <tr>
                <th>入口</th>
                <th>作用</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td><strong>沉浸听歌</strong></td>
                <td>全屏歌词秀、自动歌词对齐、时间偏移微调与外观/背景主题自定义</td>
              </tr>
              <tr>
                <td><strong>重写歌词</strong></td>
                <td>独立歌词改写弹窗：润色、换主题、填词翻唱、换风格、可唱译配与字数对齐</td>
              </tr>
              <tr>
                <td><strong>提示词库</strong></td>
                <td>收藏和一键复用常用的风格描述、结构模板与优质 Prompt</td>
              </tr>
              <tr>
                <td><strong>LoRA 挂载</strong></td>
                <td>导入或卸载 <code>.safetensors</code> 权重，支持标准 PEFT 与 HoppouAI Flash LM LoRA</td>
              </tr>
              <tr>
                <td><strong>模型中心</strong></td>
                <td>下载、切换、删除生成模型，并管理去嘶声滤镜、扒谱与分轨等可选组件</td>
              </tr>
              <tr>
                <td><strong>系统设置</strong></td>
                <td>切换界面语言、硬件推荐配置、低显存开关、AI 辅助模型 (LLM) 与检查更新</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div class="guide-callout info">
        <strong>关键生成控制</strong>
        <ul>
          <li><strong>音质预设</strong>：<code>省显存</code>（16 步 / 16 帧 / 关闭去嘶声）出歌更快；<code>高音质</code>（28 步 / 32 帧 / 去嘶声 0.30）细节更清晰，若半精度解码器已开启或缺少 Hissyfilter 组件，支持一键优化并重启。</li>
          <li><strong>时长模式</strong>：支持 <code>自动</code>、<code>大约</code> 与 <code>不超过</code> 三种时长控制方式。</li>
          <li><strong>种子模式</strong>：<code>随机</code> 每次抽新卡、<code>固定</code> 复现结果微调参数、<code>递增</code> 批量对比相邻种子。</li>
        </ul>
      </div>
    `,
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
                <td>支持多种规划模式</td>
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

      <div class="guide-section">
        <h4>模型中心 (Model Hub)</h4>
        <ul>
          <li>统一管理生成模型的下载、切换与清理，删除前会自动校验是否存在共享依赖，避免误删。</li>
          <li><strong>可选扩展组件</strong>：按需安装「音频编码器与去嘶声滤镜 (Hissyfilter，约 450 MB)」、<code>SheetSage2 / MERT</code> 扒谱翻唱组件（上游标注仅限非商用）以及多轨分离组件。</li>
        </ul>
      </div>
    `,
    lyrics: `
      <div class="guide-section">
        <h4>常用段落标签与字数预算</h4>
        <p>方括号标签用于告诉模型曲式结构、情绪起伏和人声进出时机：</p>
        <div class="guide-tag-list">
          <code>[Intro]</code><code>[Verse]</code><code>[Pre-Chorus]</code><code>[Chorus]</code><code>[Bridge]</code><code>[Interlude]</code><code>[Outro]</code><code>[Instrumental]</code>
        </div>
        <ul>
          <li><strong>标签独占一行</strong>：不要把歌词和标签写在同一行。</li>
          <li><strong>段落之间留一个空行</strong>：模型更容易识别段落边界；不要连续空很多行。</li>
          <li><strong>纯器乐段留空</strong>：<code>[Intro]</code>、<code>[Interlude]</code> 下面直接留空，再空一行接下一个段落。</li>
          <li><strong>中文句内空格</strong>：不是必须，但留一个空格可做轻微断句/停顿提示。</li>
          <li><strong>纯音乐与字符预算</strong>：歌词留空或只写 <code>[Instrumental]</code> 可生成纯音乐；风格描述 + 歌词总字符上限为 <code>4096</code>。</li>
        </ul>
      </div>

      <div class="guide-callout">
        <strong>高频踩坑：YuE2 在 [Intro] 下写歌词会延迟到 [Verse] 才唱</strong>
        <p>在 YuE2 的训练分布里，<code>[Intro]</code> 强烈倾向于<strong>纯器乐前奏（不开口）</strong>。如果把开头要唱的句子写在 <code>[Intro]</code> 下面，模型会跳过开头，等进入 <code>[Verse]</code> 才开始按顺序消耗歌词队列的第一句，导致整段错位。</p>
        <p><strong>正确写法</strong>（开头先唱一句钩子 → 停顿一段纯音乐间奏 → 再进主歌）：不要用 <code>[Intro]</code> 包住要唱的词，改用 <code>[Verse]</code>（或开口意愿更强的 <code>[Chorus]</code>）+ 空 <code>[Interlude]</code>：</p>
        <div class="guide-code-wrap">
          <button type="button" class="guide-copy-btn">复制示例</button>
          <pre class="guide-code">[Verse]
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

      <div class="guide-section">
        <h4>风格描述 (Caption) 万能公式</h4>
        <p>按 <strong>「曲风 + 情绪 + 人声特征 + 主奏乐器 + 动态起伏」</strong> 组合最稳定，尽量避免自相矛盾的标签（例如同时写极简原声和重金属失真）：</p>
        <div class="guide-code-wrap">
          <button type="button" class="guide-copy-btn">复制示例</button>
          <pre class="guide-code">Mandarin acoustic pop ballad, 72 BPM, warm airy female vocal, fingerpicked guitar and soft piano in intimate verses, fuller drums and strings blooming in the chorus, gentle reflective outro.</pre>
        </div>
      </div>

      <div class="guide-grid">
        <div class="guide-card">
          <h5>歌词导入与格式化</h5>
          <ul>
            <li>支持导入 <code>.txt / .lrc / .srt / .vtt / .ass / .ssa / .md</code>（≤ 1 MB）。</li>
            <li>一键「<strong>转为模型格式</strong>」自动补全段落并去除双语翻译行。</li>
            <li>支持「<strong>优化演唱标签</strong>」与「<strong>对齐乐谱段落</strong>」。</li>
          </ul>
        </div>
        <div class="guide-card">
          <h5>重写歌词弹窗</h5>
          <ul>
            <li>提供 <code>润色优化</code>、<code>换主题</code>、<code>填词翻唱</code>、<code>换风格</code>、<code>可唱译配</code> 五种模式。</li>
            <li>可选保留段落结构、对齐字数/音节，支持撤回与「带去翻唱」。</li>
          </ul>
        </div>
        <div class="guide-card">
          <h5>AI 优化与换风格</h5>
          <ul>
            <li>「<strong>AI 优化提示词</strong>」减少齿音毛刺、湿混响与塑料感。</li>
            <li>「<strong>AI 换风格</strong>」按演唱者、曲风、情绪、配器重写描述，可选同步更新演唱标签。</li>
          </ul>
        </div>
        <div class="guide-card">
          <h5>AI 辅助模型 (LLM)</h5>
          <ul>
            <li>在「<strong>系统设置 → AI 辅助模型</strong>」配置本地 <code>Ollama</code> 或 <code>OpenAI / Anthropic / Google Gemini</code> 接口。</li>
            <li>配置独立保存，<strong>无需重启音乐引擎</strong>即可生效；可单独指定音频分析模型。</li>
          </ul>
        </div>
      </div>
    `,
    score: `
      <div class="guide-section">
        <h4>YuE2 规划模式 (yue2_cot) 怎么选</h4>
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

      <div class="guide-callout info">
        <strong>ABC 乐谱预检与一键修复</strong>
        <p>提交生成前会自动检查乐谱健康度：若缺少必要头部字段、存在孤立冒号，或检测到 SheetSage2 扒谱误识别的<strong>中途变拍</strong>（容易导致翻唱节奏错乱或人声发虚），界面会给出警告并提供「<strong>一键修复</strong>」与「<strong>一键统一为主拍号 <code>M:</code></strong>」。</p>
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
          <button type="button" class="guide-copy-btn">复制示例</button>
          <pre class="guide-code">62 BPM, F# major, 4/4. Warm, polished female vocal leads a restrained acoustic-pop ballad, sparse intimate verses building into a wide emotional chorus, soft atmospheric outro.</pre>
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

      <div class="guide-grid">
        <div class="guide-card">
          <h5>乐谱编辑与导入</h5>
          <ul>
            <li>零依赖导入 <code>MIDI (.mid/.midi)</code> 与 <code>MusicXML (.xml/.musicxml/.mxl)</code>。</li>
            <li>内置钢琴卷帘编辑器，支持麦克风、QWERTY 键盘与 Web MIDI 实时录音。</li>
          </ul>
        </div>
        <div class="guide-card">
          <h5>多格式导出与简谱</h5>
          <ul>
            <li>支持导出 <code>ABC</code>、<code>五线谱 (SVG)</code>、<code>MIDI</code> 与 <code>简谱</code>。</li>
            <li>简谱视图支持移调、变调夹、吉他/尤克里里指法显示与打印 / PDF。</li>
          </ul>
        </div>
        <div class="guide-card">
          <h5>Plan / 乐谱 / Codes 快照</h5>
          <ul>
            <li>在作品详情或菜单可查看/编辑 Plan 规划描述、ABC 乐谱与 Music Codes（支持检测本地 compute NPZ 潜变量）。</li>
            <li>修改后可保存快照并「<strong>保存并重渲染</strong>」。</li>
          </ul>
        </div>
      </div>
    `,
    post: `
      <div class="guide-grid">
        <div class="guide-card">
          <h5>宽屏精剪与局部重绘 (Retake)</h5>
          <ul>
            <li><strong>AI 局部重绘</strong>：仅 Flash 支持，适合替换唱疵、换某一段歌词或重编尾奏。</li>
            <li><strong>同曲克隆修错字 / 切分轨</strong>：打开宽屏精剪工作台修补错字、提取 5 轨干声或导出参考音频。</li>
          </ul>
        </div>
        <div class="guide-card">
          <h5>母带处理与声学质检</h5>
          <ul>
            <li>支持响度归一化 (<code>LUFS</code>)、True-Peak 上限 (<code>dBTP</code>)、去嘶声与单轨处理重混 (Remix)。</li>
            <li>声学质检自动检测削波、真峰值过高、反相风险、动态偏压缩、底噪/嘶声、高频金属感与切词伪影；处理后可保存为新作品。</li>
          </ul>
        </div>
        <div class="guide-card">
          <h5>盲听 A/B 对比</h5>
          <ul>
            <li>隐藏标题、封面与全部参数盲选两首已完成作品。</li>
            <li>快捷键：<kbd class="guide-kbd">1</kbd> 切 A · <kbd class="guide-kbd">2</kbd> 切 B · <kbd class="guide-kbd">Space</kbd> 同步进度播放/暂停；揭晓后对比参数与质检。</li>
          </ul>
        </div>
        <div class="guide-card">
          <h5>沉浸听歌与歌词对齐</h5>
          <ul>
            <li>全屏播放界面支持自动对齐歌词、时间微调、字体/字号/上下文行数与背景主题自定义。</li>
            <li>右侧抽屉可快速切换全部、喜欢与歌单。</li>
          </ul>
        </div>
        <div class="guide-card">
          <h5>权属证据包 (.zip)</h5>
          <ul>
            <li>打包可打印 <code>.html</code> / <code>.txt</code> 摘要、脱敏创作参数、歌词/ABC/简谱/五线谱/MIDI 及成品音频 SHA-256 指纹（不含音频本体与封面）。</li>
            <li>可选附带 <strong>RFC 3161 在线可信时间戳 (.tsr)</strong>（仅上传哈希）与已缓存的 5 轨 WAV 干声。</li>
          </ul>
        </div>
        <div class="guide-card">
          <h5>LoRA 挂载</h5>
          <ul>
            <li>支持标准 PEFT 与 HoppouAI Flash LM LoRA（无需手动合并）。</li>
            <li>权重缩放范围 <code>0.05 ~ 2.0</code>，常规推荐 <code>0.6 ~ 1.0</code>；应用或卸载会<strong>自动重启</strong>推理引擎。</li>
          </ul>
        </div>
      </div>

      <div class="guide-section">
        <h4>显存与性能调优</h4>
        <ul>
          <li>优先使用「<strong>使用推荐配置</strong>」自动匹配硬件，或在生成区直接切换「<strong>省显存 / 高音质</strong>」快速预设。</li>
          <li>显存吃紧时：开启<strong>低显存模式</strong>、将语言模型量化调到 <code>INT8 / INT4</code>、改为「分阶段」生成。</li>
          <li>必要时可开启 <code>Split Vocab</code>（词表拆分）与 <code>Decoder Half</code>（半精度解码器）；注意关闭半精度解码器通常能提升高频与人声清晰度。</li>
        </ul>
      </div>
    `,
  },
  "en-US": {
    quickstart: `
      <div class="guide-section">
        <h4>Create a Song in 3 Steps</h4>
        <div class="guide-steps">
          <div class="guide-step">
            <span class="guide-step-num">1</span>
            <div>
              <strong>Pick Mode &amp; Model</strong>
              <span>Start with <code>ACE Music V1 Flash</code> for all-around creation, or <code>YuE2</code> for expressive Mandarin vocals.</span>
            </div>
          </div>
          <div class="guide-step">
            <span class="guide-step-num">2</span>
            <div>
              <strong>Write Style &amp; Lyrics</strong>
              <span>Describe genre, mood, vocals, and instruments, add structured lyrics, or attach a reference track/score.</span>
            </div>
          </div>
          <div class="guide-step">
            <span class="guide-step-num">3</span>
            <div>
              <strong>Generate, Compare &amp; Master</strong>
              <span>Roll a few seeds, pick winners via blind A/B listening, then run mastering QC and export an evidence pack.</span>
            </div>
          </div>
        </div>
      </div>

      <div class="guide-section">
        <h4>Four Creation Modes</h4>
        <div class="guide-grid">
          <div class="guide-card">
            <h5>Inspire</h5>
            <p>Describe the vibe, story, or scene in one short prompt for rapid idea demos.</p>
          </div>
          <div class="guide-card">
            <h5>Cover</h5>
            <p>Upload or pick reference audio, transcribe melody &amp; chords via SheetSage2, and re-render in a new voice or style.</p>
          </div>
          <div class="guide-card">
            <h5>Custom</h5>
            <p>Full control over lyrics, caption, BPM, key, meter, ABC score, and sampling parameters for fine-tuned results.</p>
          </div>
          <div class="guide-card">
            <h5>Retake</h5>
            <p>Open the widescreen studio for AI local repair, same-song clone fixes, stem slicing, and reference export.</p>
          </div>
        </div>
      </div>

      <div class="guide-section">
        <h4>Left Rail Overview</h4>
        <div class="guide-table-wrap">
          <table class="guide-table">
            <thead>
              <tr>
                <th>Entry</th>
                <th>What It Does</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td><strong>Immersive Player</strong></td>
                <td>Full-screen lyric view, auto lyric alignment, timing offset, and theme/background customization</td>
              </tr>
              <tr>
                <td><strong>Lyric Rewriter</strong></td>
                <td>Dedicated modal for polish, re-theme, cover-fit lyrics, restyle, singable translation, and syllable matching</td>
              </tr>
              <tr>
                <td><strong>Prompt Library</strong></td>
                <td>Save and reuse favorite style captions, templates, and strong prompts</td>
              </tr>
              <tr>
                <td><strong>LoRA</strong></td>
                <td>Load or unload <code>.safetensors</code> adapters (standard PEFT and HoppouAI Flash LM LoRA)</td>
              </tr>
              <tr>
                <td><strong>Model Hub</strong></td>
                <td>Download, switch, or delete models and manage optional components (Hissyfilter, transcription, stems)</td>
              </tr>
              <tr>
                <td><strong>Settings</strong></td>
                <td>Language, hardware recommendation, low-VRAM toggles, AI Assistant (LLM) profiles, and app updates</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div class="guide-callout info">
        <strong>Key Generation Controls</strong>
        <ul>
          <li><strong>Quality Preset</strong>: <code>Low VRAM</code> (16 steps / 16 frames / de-hiss off) is faster; <code>High Quality</code> (28 steps / 32 frames / de-hiss 0.30) improves detail and offers one-click optimization if <code>decoder_half</code> is on or Hissyfilter is missing.</li>
          <li><strong>Duration Mode</strong>: Choose <code>Auto</code>, <code>About</code>, or <code>At Most</code>.</li>
          <li><strong>Seed Mode</strong>: <code>Random</code> for fresh rolls, <code>Fixed</code> to reproduce while tuning, <code>Increment</code> to sweep adjacent seeds.</li>
        </ul>
      </div>
    `,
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
                <td>Multiple planning modes</td>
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

      <div class="guide-section">
        <h4>Model Hub</h4>
        <ul>
          <li>Download, switch, and delete generation models with shared-dependency guards to prevent accidental removal.</li>
          <li><strong>Optional components</strong>: Audio Encoder &amp; Hissyfilter (~450 MB), <code>SheetSage2 / MERT</code> transcription (marked non-commercial upstream), and stem separation models.</li>
        </ul>
      </div>
    `,
    lyrics: `
      <div class="guide-section">
        <h4>Section Tags &amp; Character Budget</h4>
        <p>Bracketed labels guide song structure, dynamics, and vocal entries:</p>
        <div class="guide-tag-list">
          <code>[Intro]</code><code>[Verse]</code><code>[Pre-Chorus]</code><code>[Chorus]</code><code>[Bridge]</code><code>[Interlude]</code><code>[Outro]</code><code>[Instrumental]</code>
        </div>
        <ul>
          <li><strong>One tag per line</strong>: Never put lyrics on the same line as a section tag.</li>
          <li><strong>One blank line between sections</strong>: Keeps boundaries clear without adding excessive empty lines.</li>
          <li><strong>Leave instrumental sections empty</strong>: Keep nothing under <code>[Intro]</code> / <code>[Interlude]</code>, then add a blank line before the next tag.</li>
          <li><strong>Spaces inside Chinese lines</strong>: Optional; acts as a light phrasing/pause cue.</li>
          <li><strong>Instrumental &amp; budget</strong>: Leave lyrics blank or write <code>[Instrumental]</code> for instrumental tracks; combined caption + lyrics budget is <code>4096</code> characters.</li>
        </ul>
      </div>

      <div class="guide-callout">
        <strong>Common Pitfall: Lyrics under [Intro] in YuE2 get delayed into [Verse]</strong>
        <p>YuE2 strongly treats <code>[Intro]</code> as an <strong>instrumental opening</strong>. Lyrics placed under <code>[Intro]</code> are often skipped at the start and consumed only once <code>[Verse]</code> begins, shifting every line after it.</p>
        <p><strong>Recommended pattern</strong> (opening sung hook → instrumental pause → verse): avoid wrapping sung lines in <code>[Intro]</code>; use <code>[Verse]</code> (or <code>[Chorus]</code> for a stronger entry cue) plus an empty <code>[Interlude]</code>:</p>
        <div class="guide-code-wrap">
          <button type="button" class="guide-copy-btn">Copy</button>
          <pre class="guide-code">[Verse]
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

      <div class="guide-section">
        <h4>Caption Formula</h4>
        <p>Combine <strong>Genre + Mood + Vocal timbre + Lead instruments + Dynamic arc</strong>, and avoid conflicting style tags:</p>
        <div class="guide-code-wrap">
          <button type="button" class="guide-copy-btn">Copy</button>
          <pre class="guide-code">Mandarin acoustic pop ballad, 72 BPM, warm airy female vocal, fingerpicked guitar and soft piano in intimate verses, fuller drums and strings blooming in the chorus, gentle reflective outro.</pre>
        </div>
      </div>

      <div class="guide-grid">
        <div class="guide-card">
          <h5>Lyric Import &amp; Formatting</h5>
          <ul>
            <li>Import <code>.txt / .lrc / .srt / .vtt / .ass / .ssa / .md</code> (up to 1 MB).</li>
            <li>One-click <strong>Convert to Model Format</strong> adds missing section tags and strips bilingual translation lines.</li>
            <li>Includes <strong>Optimize Vocal Tags</strong> and <strong>Align Score Sections</strong>.</li>
          </ul>
        </div>
        <div class="guide-card">
          <h5>Lyric Rewriter Modal</h5>
          <ul>
            <li>Five modes: <code>Polish</code>, <code>Re-theme</code>, <code>Cover Fit</code>, <code>Restyle</code>, and <code>Singable Translate</code>.</li>
            <li>Supports keeping structure, matching syllable counts, undo, and sending directly to Cover mode.</li>
          </ul>
        </div>
        <div class="guide-card">
          <h5>AI Optimize &amp; Restyle</h5>
          <ul>
            <li><strong>AI Optimize Prompt</strong> reduces sibilance, muddy reverb, and synthetic sheen.</li>
            <li><strong>AI Restyle</strong> rewrites singer, genre, mood, and instrumentation with optional vocal-tag sync.</li>
          </ul>
        </div>
        <div class="guide-card">
          <h5>AI Assistant (LLM)</h5>
          <ul>
            <li>Configure local <code>Ollama</code> or <code>OpenAI / Anthropic / Google Gemini</code> in <strong>Settings → AI Assistant</strong>.</li>
            <li>Saves independently without restarting the music engine; supports a dedicated audio-analysis profile.</li>
          </ul>
        </div>
      </div>
    `,
    score: `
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

      <div class="guide-callout info">
        <strong>ABC Preflight &amp; One-Click Fix</strong>
        <p>Before generation starts, the app checks for missing required headers, stray colons, and <strong>mid-song meter changes</strong> misdetected by SheetSage2 (which can cause drift or weak vocals), offering one-click fixes and normalization to the main meter <code>M:</code>.</p>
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
          <button type="button" class="guide-copy-btn">Copy</button>
          <pre class="guide-code">62 BPM, F# major, 4/4. Warm, polished female vocal leads a restrained acoustic-pop ballad, sparse intimate verses building into a wide emotional chorus, soft atmospheric outro.</pre>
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

      <div class="guide-grid">
        <div class="guide-card">
          <h5>Score Editing &amp; Import</h5>
          <ul>
            <li>Zero-dependency import for <code>MIDI (.mid/.midi)</code> and <code>MusicXML (.xml/.musicxml/.mxl)</code>.</li>
            <li>Built-in piano roll with microphone, QWERTY keyboard, and Web MIDI live recording.</li>
          </ul>
        </div>
        <div class="guide-card">
          <h5>Export &amp; Jianpu View</h5>
          <ul>
            <li>Export <code>ABC</code>, <code>Staff (SVG)</code>, <code>MIDI</code>, and <code>Jianpu</code> numbered notation.</li>
            <li>Jianpu supports transpose, capo, guitar/ukulele chord diagrams, and print / PDF.</li>
          </ul>
        </div>
        <div class="guide-card">
          <h5>Plan / Score / Codes Snapshot</h5>
          <ul>
            <li>View or edit Plan text, ABC score, and Music Codes (with local compute NPZ detection) from track details.</li>
            <li>Save snapshots and trigger <strong>Save &amp; Re-render</strong> in one click.</li>
          </ul>
        </div>
      </div>
    `,
    post: `
      <div class="guide-grid">
        <div class="guide-card">
          <h5>Widescreen Retake &amp; Repair</h5>
          <ul>
            <li><strong>AI Local Retake</strong>: Available on Flash to fix a vocal flaw or swap a single section without regenerating the whole song.</li>
            <li><strong>Clone Repair &amp; Stems</strong>: Open the widescreen studio to patch wrong lyrics, split 5 stems, or export reference audio.</li>
          </ul>
        </div>
        <div class="guide-card">
          <h5>Mastering &amp; Acoustic QC</h5>
          <ul>
            <li>Loudness normalization (<code>LUFS</code>), True-Peak ceiling (<code>dBTP</code>), de-hiss, and per-stem remixing.</li>
            <li>Acoustic QC flags clipping, hot true peaks, phase inversion risk, low dynamic range, hiss, metallic highs, and word-cut artifacts. Save processed output as a new track.</li>
          </ul>
        </div>
        <div class="guide-card">
          <h5>Blind A/B Comparison</h5>
          <ul>
            <li>Compare two finished tracks with title, cover, and all parameters hidden.</li>
            <li>Shortcuts: <kbd class="guide-kbd">1</kbd> for A · <kbd class="guide-kbd">2</kbd> for B · <kbd class="guide-kbd">Space</kbd> for synced play/pause; reveal parameters &amp; QC afterward.</li>
          </ul>
        </div>
        <div class="guide-card">
          <h5>Immersive Player &amp; Alignment</h5>
          <ul>
            <li>Full-screen listening with auto lyric alignment, timing offset, font/size/context toggles, and custom backgrounds.</li>
            <li>Switch between All, Liked, and Playlists in the queue drawer.</li>
          </ul>
        </div>
        <div class="guide-card">
          <h5>Evidence Pack (.zip)</h5>
          <ul>
            <li>Bundles printable <code>.html</code> / <code>.txt</code> summaries, sanitized parameters, lyrics/ABC/Jianpu/SVG/MIDI, and audio SHA-256 fingerprints (no audio/cover files).</li>
            <li>Optionally attach an <strong>RFC 3161 trusted timestamp (.tsr)</strong> (hash-only) and cached 5-stem WAVs.</li>
          </ul>
        </div>
        <div class="guide-card">
          <h5>LoRA Mounting</h5>
          <ul>
            <li>Supports standard PEFT and HoppouAI Flash LM LoRA (no manual merge needed).</li>
            <li>Valid scale is <code>0.05 ~ 2.0</code> (sweet spot <code>0.6 ~ 1.0</code>); apply/unload restarts the engine automatically.</li>
          </ul>
        </div>
      </div>

      <div class="guide-section">
        <h4>VRAM &amp; Performance Tuning</h4>
        <ul>
          <li>Start with <strong>Recommended</strong> auto settings, or toggle the <strong>Low VRAM / High Quality</strong> presets in the composer.</li>
          <li>When VRAM is tight: enable <strong>Low VRAM Mode</strong>, quantize LM to <code>INT8 / INT4</code>, and switch to Staged generation.</li>
          <li>Enable <code>Split Vocab</code> and <code>Decoder Half</code> for extra headroom; disabling <code>decoder_half</code> generally improves high-frequency and vocal clarity.</li>
        </ul>
      </div>
    `,
  },
};

let _guideTab = "quickstart";

function bindCopyButtons(container) {
  container.querySelectorAll(".guide-copy-btn").forEach((btn) => {
    btn.textContent = t("guide.copy");
    btn.onclick = async () => {
      const target = btn.closest(".guide-code-wrap")?.querySelector(".guide-code");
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
}

function collectSearchBlocks(html, queryLower) {
  const tpl = document.createElement("div");
  tpl.innerHTML = html;
  const hits = [];

  for (const child of tpl.children) {
    if (child.classList.contains("guide-grid")) {
      for (const card of child.children) {
        if ((card.textContent || "").toLowerCase().includes(queryLower)) {
          hits.push(card.outerHTML);
        }
      }
    } else if ((child.textContent || "").toLowerCase().includes(queryLower)) {
      hits.push(child.outerHTML);
    }
  }
  return hits;
}

function syncTabButtons(tabsWrap) {
  tabsWrap.querySelectorAll(".guide-tab-btn").forEach((btn) => {
    const active = btn.dataset.tab === _guideTab;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-selected", String(active));
  });
}

function renderGuideContent() {
  const container = $("guide-content");
  if (!container) return;
  const lang = getLocale() === "en-US" ? "en-US" : "zh-CN";
  const sections = GUIDE_DATA[lang] || GUIDE_DATA["zh-CN"];
  const searchInput = $("guide-search");
  const query = (searchInput?.value || "").trim();

  if (!query) {
    container.innerHTML = sections[_guideTab] || sections.quickstart;
    bindCopyButtons(container);
    container.scrollTop = 0;
    return;
  }

  const queryLower = query.toLowerCase();
  const frag = document.createDocumentFragment();
  let totalHits = 0;

  for (const tab of TAB_KEYS) {
    const html = sections[tab.id];
    if (!html) continue;
    const matched = collectSearchBlocks(html, queryLower);
    for (const blockHtml of matched) {
      totalHits += 1;
      const wrap = document.createElement("div");
      wrap.className = "guide-hit";
      const badge = document.createElement("span");
      badge.className = "guide-hit-tab";
      badge.textContent = t(tab.labelKey);
      const body = document.createElement("div");
      body.innerHTML = blockHtml;
      wrap.appendChild(badge);
      while (body.firstChild) wrap.appendChild(body.firstChild);
      frag.appendChild(wrap);
    }
  }

  container.innerHTML = "";
  if (totalHits === 0) {
    const empty = document.createElement("div");
    empty.className = "guide-empty";
    empty.textContent = t("guide.searchEmpty", { q: query });
    container.appendChild(empty);
  } else {
    container.appendChild(frag);
    bindCopyButtons(container);
  }
  container.scrollTop = 0;
}

export function initGuide() {
  const openBtn = $("btn-guide-open");
  const tabsWrap = $("guide-tabs");
  const searchInput = $("guide-search");
  if (!openBtn || !tabsWrap) return;

  openBtn.onclick = () => {
    if (searchInput) searchInput.value = "";
    syncTabButtons(tabsWrap);
    openModal("modal-guide");
    renderGuideContent();
  };

  tabsWrap.onclick = (e) => {
    const btn = e.target.closest(".guide-tab-btn");
    if (!btn) return;
    _guideTab = btn.dataset.tab || "quickstart";
    if (searchInput && searchInput.value) searchInput.value = "";
    syncTabButtons(tabsWrap);
    renderGuideContent();
  };

  if (searchInput) {
    searchInput.addEventListener("input", () => {
      renderGuideContent();
    });
  }
}
