(function () {
  const STORAGE_KEY = "acemusic_locale";
  const SUPPORTED = ["zh-CN", "en-US"];
  let locale = detectLocale();
  let dict = {};
  let fallback = {};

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
    } catch (_) {}
    return normalize(navigator.language) || "zh-CN";
  }

  async function loadJson(path) {
    const res = await fetch(path);
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${path}`);
    return res.json();
  }

  function t(key, vars) {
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

  function applyI18n(root = document) {
    document.documentElement.lang = locale;
    root.querySelectorAll("[data-i18n]").forEach((el) => {
      el.textContent = t(el.dataset.i18n);
    });
    root.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
      el.placeholder = t(el.dataset.i18nPlaceholder);
    });
    root.querySelectorAll("[data-i18n-aria-label]").forEach((el) => {
      el.setAttribute("aria-label", t(el.dataset.i18nAriaLabel));
    });
  }

  async function init(nextLocale) {
    if (nextLocale && SUPPORTED.includes(nextLocale)) {
      locale = nextLocale;
      try { localStorage.setItem(STORAGE_KEY, locale); } catch (_) {}
    }
    const [active, en] = await Promise.all([
      loadJson(`./locales/${locale}.json`),
      locale === "en-US" ? Promise.resolve(null) : loadJson("./locales/en-US.json"),
    ]);
    dict = active;
    fallback = en || active;
    applyI18n();
    return locale;
  }

  window.DesktopI18n = {
    init,
    setLocale: init,
    getLocale: () => locale,
    t,
    applyI18n,
  };
})();
