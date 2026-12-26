// Lightweight i18n module shared across Ace-Music-Studio WebUI.
const STORAGE_KEY = "acemusic_locale";
const SUPPORTED = ["zh-CN", "en-US"];

let locale = detectLocale();
let dict = {};
let fallback = {};
let initPromise = null;

function normalize(raw) {
  if (!raw) return null;
  const s = String(raw).toLowerCase();
  if (s.startsWith("zh")) return "zh-CN";
  if (s.startsWith("en")) return "en-US";
  return null;
}

function detectLocale() {
  try {
    const saved = normalize(localStorage.getItem(STORAGE_KEY));
    if (saved) return saved;
  } catch {}
  return normalize(navigator.language) || "zh-CN";
}

async function fetchLocale(code) {
  const res = await fetch(`/locales/${code}.json`);
  if (!res.ok) throw new Error(`Failed to load locale ${code}: HTTP ${res.status}`);
  return res.json();
}

export function getLocale() {
  return locale;
}

export function getSupportedLocales() {
  return [...SUPPORTED];
}

export function t(key, vars) {
  let text = Object.prototype.hasOwnProperty.call(dict, key)
    ? dict[key]
    : Object.prototype.hasOwnProperty.call(fallback, key)
      ? fallback[key]
      : key;
  if (vars && typeof text === "string") {
    text = text.replace(/\{(\w+)\}/g, (_, k) => (vars[k] != null ? String(vars[k]) : `{${k}}`));
  }
  return text;
}

export function applyI18n(root = document) {
  if (root === document && document.documentElement) {
    document.documentElement.lang = locale;
  }
  root.querySelectorAll("[data-i18n]").forEach((el) => {
    const val = t(el.dataset.i18n);
    if (val !== el.dataset.i18n) el.textContent = val;
  });
  root.querySelectorAll("[data-i18n-html]").forEach((el) => {
    const val = t(el.dataset.i18nHtml);
    if (val !== el.dataset.i18nHtml) el.innerHTML = val;
  });
  root.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
    const val = t(el.dataset.i18nPlaceholder);
    if (val !== el.dataset.i18nPlaceholder) el.placeholder = val;
  });
  root.querySelectorAll("[data-i18n-title]").forEach((el) => {
    const val = t(el.dataset.i18nTitle);
    if (val !== el.dataset.i18nTitle) el.title = val;
  });
  root.querySelectorAll("[data-i18n-aria-label]").forEach((el) => {
    const val = t(el.dataset.i18nAriaLabel);
    if (val !== el.dataset.i18nAriaLabel) el.setAttribute("aria-label", val);
  });
  root.querySelectorAll("[data-i18n-tooltip]").forEach((el) => {
    const val = t(el.dataset.i18nTooltip);
    if (val !== el.dataset.i18nTooltip) el.setAttribute("data-tooltip", val);
  });
}

// Lookup-based translation helper for legacy inline/dynamic strings:
// resolves exact Chinese source text when a key exists in the active catalog.
let reverseZh = null;
function ensureReverseIndex() {
  if (reverseZh || !fallback) return;
  reverseZh = new Map();
  for (const [k, v] of Object.entries(fallback)) {
    if (typeof v === "string" && !reverseZh.has(v)) {
      reverseZh.set(v, k);
    }
  }
}

export function tr(text) {
  if (locale === "zh-CN" || typeof text !== "string" || !text) return text;
  ensureReverseIndex();
  const key = reverseZh?.get(text);
  return key ? t(key) : text;
}

// Dynamic DOM translation observer (active only for non-zh-CN locales).
let observer = null;
const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "CODE", "PRE", "TEXTAREA"]);
const OBS_ATTRS = ["title", "placeholder", "aria-label"];

function translateTextNode(node) {
  const raw = node.nodeValue;
  if (!raw) return;
  const trimmed = raw.trim();
  if (!trimmed) return;
  const translated = tr(trimmed);
  if (translated !== trimmed) {
    const lead = raw.match(/^\s*/)?.[0] || "";
    const trail = raw.match(/\s*$/)?.[0] || "";
    node.nodeValue = `${lead}${translated}${trail}`;
  }
}

function translateElementSubtree(root) {
  if (locale === "zh-CN" || !root) return;
  ensureReverseIndex();
  if (root.nodeType === 3) {
    const p = root.parentElement;
    if (p && !SKIP_TAGS.has(p.tagName)) translateTextNode(root);
    return;
  }
  if (root.nodeType !== 1 || SKIP_TAGS.has(root.tagName)) return;
  for (const attr of OBS_ATTRS) {
    const val = root.getAttribute?.(attr);
    if (val) {
      const next = tr(val.trim());
      if (next !== val.trim()) root.setAttribute(attr, next);
    }
  }
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  let cur;
  while ((cur = walker.nextNode())) {
    if (cur.nodeType === 3) {
      const p = cur.parentElement;
      if (p && !SKIP_TAGS.has(p.tagName)) translateTextNode(cur);
    } else if (cur.nodeType === 1 && !SKIP_TAGS.has(cur.tagName)) {
      for (const attr of OBS_ATTRS) {
        const val = cur.getAttribute?.(attr);
        if (val) {
          const next = tr(val.trim());
          if (next !== val.trim()) cur.setAttribute(attr, next);
        }
      }
    }
  }
}

function ensureObserver() {
  if (locale === "zh-CN") {
    observer?.disconnect();
    observer = null;
    return;
  }
  if (observer || typeof MutationObserver === "undefined" || !document.body) return;
  observer = new MutationObserver((mutations) => {
    if (locale === "zh-CN") return;
    for (const m of mutations) {
      if (m.type === "characterData") {
        translateElementSubtree(m.target);
      } else if (m.type === "attributes" && OBS_ATTRS.includes(m.attributeName)) {
        const val = m.target.getAttribute?.(m.attributeName);
        if (val) {
          const next = tr(val.trim());
          if (next !== val.trim()) m.target.setAttribute(m.attributeName, next);
        }
      } else if (m.type === "childList") {
        for (const node of m.addedNodes) translateElementSubtree(node);
      }
    }
  });
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: OBS_ATTRS,
  });
}

export async function initI18n(nextLocale) {
  if (nextLocale && SUPPORTED.includes(nextLocale)) {
    const prev = locale;
    locale = nextLocale;
    try {
      localStorage.setItem(STORAGE_KEY, locale);
    } catch {}
    // shortcut: reload when returning to zh-CN so dynamic JS text reverts cleanly without caching originals.
    if (prev !== "zh-CN" && nextLocale === "zh-CN") {
      window.location.reload();
      return locale;
    }
    initPromise = null;
  }
  if (!initPromise) {
    initPromise = (async () => {
      try {
        const [active, zh] = await Promise.all([
          fetchLocale(locale),
          locale === "zh-CN" ? Promise.resolve(null) : fetchLocale("zh-CN"),
        ]);
        dict = active;
        fallback = zh || active;
        reverseZh = null;
      } catch (err) {
        console.warn("[i18n] locale load failed:", err);
      }
      applyI18n();
      if (locale !== "zh-CN") {
        translateElementSubtree(document.body);
      }
      ensureObserver();
      window.dispatchEvent(new CustomEvent("acemusic:locale-changed", { detail: { locale } }));
      return locale;
    })();
  }
  return initPromise;
}

export async function setLocale(nextLocale) {
  return initI18n(nextLocale);
}

window.StudioI18n = {
  t,
  tr,
  getLocale,
  setLocale,
  initI18n,
  applyI18n,
};
