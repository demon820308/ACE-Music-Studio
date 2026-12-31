export const YUE2_PRON_STORAGE_KEY = "acemusic.yue2Pron.v1";

export const YUE2_BUILTIN_PRON_MAP = Object.freeze({
  "音乐": "音月", "乐章": "月章", "乐曲": "月取", "乐队": "月队", "乐器": "月器", "乐声": "月声",
  "重来": "虫来", "重逢": "虫逢", "重生": "虫生", "重复": "虫复", "重演": "虫演", "重温": "虫温",
  "重叠": "虫叠", "重聚": "虫聚", "重拾": "虫拾", "重回": "虫回",
  "行走": "形走", "同行": "同形", "前行": "前形", "远行": "远形", "夜行": "夜形", "旅行": "旅形", "飞行": "飞形",
  "长大": "掌大", "成长": "成掌", "生长": "生掌",
  "长夜": "常夜", "长街": "常街", "长路": "常路", "长发": "常发", "长河": "常河",
  "朝阳": "招阳", "朝霞": "招霞", "朝暮": "招暮", "朝露": "招露", "今朝": "今招",
  "弹琴": "谈琴", "弹唱": "谈唱", "弹奏": "谈奏",
  "倔强": "倔匠", "勉强": "勉抢", "强求": "抢求", "星宿": "星秀", "刹那": "岔那",
  "执着": "执卓", "沉着": "沉卓", "着迷": "卓迷",
  "落魄": "落破", "薄雾": "博雾", "单薄": "单博", "微薄": "微博",
  "歌曲": "歌取", "曲调": "取掉", "曲终": "取终", "一曲": "一取",
  "调子": "掉子", "格调": "格掉", "基调": "基掉",
  "传说": "船说", "传递": "船递", "传来": "船来",
});

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function parseYue2PronRules(customText = "") {
  const rules = {};
  if (typeof customText !== "string") return rules;
  for (const rawLine of customText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#") || line.startsWith("//")) continue;
    const m = line.match(/^(.+?)\s*(?:->|→|=|＝|:|：)\s*(.+)$/);
    if (!m) continue;
    const key = m[1].trim();
    const val = m[2].trim();
    if (key && val) rules[key] = val;
  }
  return rules;
}

export function applyYue2PronunciationMap(lyrics, { enabled = true, customText = "" } = {}) {
  if (!enabled || !lyrics || typeof lyrics !== "string") return lyrics;
  const merged = { ...YUE2_BUILTIN_PRON_MAP, ...parseYue2PronRules(customText) };
  const keys = Object.keys(merged).sort((a, b) => b.length - a.length);
  if (!keys.length) return lyrics;
  const re = new RegExp(keys.map(escapeRe).join("|"), "g");
  return lyrics
    .split(/(\[[^\]]*\])/g)
    .map((part) => (part.startsWith("[") && part.endsWith("]") ? part : part.replace(re, (m) => merged[m] ?? m)))
    .join("");
}

export const YUE2_POLYPHONE_CANDIDATES = Object.freeze({
  "重": [{ char: "虫", py: "chóng" }, { char: "众", py: "zhòng" }],
  "行": [{ char: "形", py: "xíng" }, { char: "航", py: "háng" }],
  "长": [{ char: "常", py: "cháng" }, { char: "掌", py: "zhǎng" }],
  "乐": [{ char: "月", py: "yuè" }, { char: "勒", py: "lè" }],
  "朝": [{ char: "招", py: "zhāo" }, { char: "潮", py: "cháo" }],
  "还": [{ char: "孩", py: "hái" }, { char: "环", py: "huán" }],
  "弹": [{ char: "谈", py: "tán" }, { char: "但", py: "dàn" }],
  "调": [{ char: "掉", py: "diào" }, { char: "条", py: "tiáo" }],
  "着": [{ char: "卓", py: "zhuó" }, { char: "招", py: "zhāo" }],
  "强": [{ char: "墙", py: "qiáng" }, { char: "抢", py: "qiǎng" }, { char: "匠", py: "jiàng" }],
  "曲": [{ char: "取", py: "qǔ" }, { char: "区", py: "qū" }],
  "传": [{ char: "船", py: "chuán" }, { char: "赚", py: "zhuàn" }],
  "宿": [{ char: "素", py: "sù" }, { char: "秀", py: "xiù" }],
  "薄": [{ char: "博", py: "bó" }, { char: "雹", py: "báo" }],
  "背": [{ char: "贝", py: "bèi" }, { char: "杯", py: "bēi" }],
  "觉": [{ char: "绝", py: "jué" }, { char: "叫", py: "jiào" }],
  "露": [{ char: "路", py: "lù" }, { char: "漏", py: "lòu" }],
  "落": [{ char: "洛", py: "luò" }, { char: "辣", py: "là" }],
  "系": [{ char: "细", py: "xì" }, { char: "记", py: "jì" }],
  "解": [{ char: "姐", py: "jiě" }, { char: "谢", py: "xiè" }],
  "载": [{ char: "再", py: "zài" }, { char: "宰", py: "zǎi" }],
  "漂": [{ char: "飘", py: "piāo" }, { char: "票", py: "piào" }],
  "差": [{ char: "叉", py: "chā" }, { char: "岔", py: "chà" }, { char: "拆", py: "chāi" }],
  "兴": [{ char: "星", py: "xīng" }, { char: "幸", py: "xìng" }],
  "应": [{ char: "英", py: "yīng" }, { char: "映", py: "yìng" }],
  "相": [{ char: "香", py: "xiāng" }, { char: "向", py: "xiàng" }],
  "分": [{ char: "芬", py: "fēn" }, { char: "份", py: "fèn" }],
  "盛": [{ char: "圣", py: "shèng" }, { char: "成", py: "chéng" }],
  "禁": [{ char: "金", py: "jīn" }, { char: "进", py: "jìn" }],
  "间": [{ char: "肩", py: "jiān" }, { char: "见", py: "jiàn" }],
  "称": [{ char: "撑", py: "chēng" }, { char: "趁", py: "chèn" }],
  "假": [{ char: "甲", py: "jiǎ" }, { char: "架", py: "jià" }],
  "量": [{ char: "良", py: "liáng" }, { char: "亮", py: "liàng" }],
  "数": [{ char: "树", py: "shù" }, { char: "暑", py: "shǔ" }],
});

const CJK_RE = /[\u4e00-\u9fff]/;

export function scanPolyphoneContexts(lyrics, customText = "") {
  if (!lyrics || typeof lyrics !== "string") return [];
  const coveredKeys = Object.keys({ ...YUE2_BUILTIN_PRON_MAP, ...parseYue2PronRules(customText) })
    .sort((a, b) => b.length - a.length);
  const coveredRe = coveredKeys.length ? new RegExp(coveredKeys.map(escapeRe).join("|"), "g") : null;
  const seen = new Set();
  const results = [];

  for (const part of lyrics.split(/(\[[^\]]*\])/g)) {
    if (part.startsWith("[") && part.endsWith("]")) continue;
    const coveredIdx = new Set();
    if (coveredRe) {
      coveredRe.lastIndex = 0;
      let match;
      while ((match = coveredRe.exec(part)) !== null) {
        for (let k = 0; k < match[0].length; k++) coveredIdx.add(match.index + k);
      }
    }
    for (let i = 0; i < part.length; i++) {
      const ch = part[i];
      const cands = YUE2_POLYPHONE_CANDIDATES[ch];
      if (!cands || coveredIdx.has(i)) continue;
      let word = ch;
      let pos = 0;
      if (i + 1 < part.length && CJK_RE.test(part[i + 1]) && !coveredIdx.has(i + 1)) {
        word = ch + part[i + 1];
        pos = 0;
      } else if (i - 1 >= 0 && CJK_RE.test(part[i - 1]) && !coveredIdx.has(i - 1)) {
        word = part[i - 1] + ch;
        pos = 1;
      }
      if (seen.has(word)) continue;
      seen.add(word);
      results.push({
        word,
        polyChar: ch,
        candidates: cands.map(({ char, py }) => ({
          replacement: word.slice(0, pos) + char + word.slice(pos + 1),
          char,
          py,
        })),
      });
      if (results.length >= 24) return results;
    }
  }
  return results;
}

export function appendYue2PronRules(customText = "", pairs = []) {
  const lines = typeof customText === "string" && customText.length > 0 ? customText.split(/\r?\n/) : [];
  const lineIndexByKey = new Map();
  lines.forEach((rawLine, idx) => {
    const line = rawLine.trim();
    if (!line || line.startsWith("#") || line.startsWith("//")) return;
    const m = line.match(/^(.+?)\s*(?:->|→|=|＝|:|：)\s*(.+)$/);
    if (m && m[1].trim()) lineIndexByKey.set(m[1].trim(), idx);
  });
  let added = 0;
  let updated = 0;
  for (const item of Array.isArray(pairs) ? pairs : []) {
    const from = typeof item?.from === "string" ? item.from.trim() : "";
    const to = typeof item?.to === "string" ? item.to.trim() : "";
    if (!from || !to || from === to) continue;
    const entry = `${from}=${to}`;
    if (lineIndexByKey.has(from)) {
      const idx = lineIndexByKey.get(from);
      if (lines[idx].trim() !== entry) {
        lines[idx] = entry;
        updated++;
      }
    } else {
      lineIndexByKey.set(from, lines.length);
      lines.push(entry);
      added++;
    }
  }
  while (lines.length && lines[0] === "") lines.shift();
  return { text: lines.join("\n"), added, updated };
}
