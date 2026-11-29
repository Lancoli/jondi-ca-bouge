// Interface language. French is the page as written; English swaps the texts marked data-i18n
// (text), data-i18n-aria-label and data-i18n-placeholder with i18n/en.json. Choice kept on the device.
// Texts built by app.js and explore.js (section "js" of the dictionaries) are read with window.jcbI18n.t().
(() => {
  const KEY = "jcb:lang";
  let lang = "fr";
  try { lang = new URLSearchParams(location.search).get("lang") || localStorage.getItem(KEY) || "fr"; } catch { /* storage blocked */ }
  if (lang !== "en") lang = "fr";
  const pick = (dict, path) => path.split(".").reduce((o, k) => (o == null ? o : o[k]), dict);
  let current = {};

  // t("key", { n: 2, name: "x" }): "{name}" is replaced; "one|many" picks the plural form from n (n > 1 = many).
  function t(key, vars = {}) {
    let v = pick(current, key);
    if (typeof v !== "string") return key;
    if (v.includes("|")) {
      const parts = v.split("|");
      v = parts[vars.n > 1 ? 1 : 0];
    }
    return v.replace(/\{(\w+)\}/g, (m, k) => (vars[k] == null ? m : vars[k]));
  }
  const load = (code) => fetch(`/i18n/${code}.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  // Texts built by scripts (app.js, explore.js) read the dictionary through window.jcbI18n; they wait for `ready`.
  const api = (window.jcbI18n = { t, get lang() { return lang; }, locale: () => (lang === "en" ? "en-GB" : "fr-FR"), ready: null });

  async function apply(code) {
    const dict = await load(code);
    if (!dict) return;
    current = dict;
    document.documentElement.lang = code;
    for (const el of document.querySelectorAll("[data-i18n]")) {
      const v = pick(dict, el.dataset.i18n);
      if (typeof v === "string") el.textContent = v;
    }
    for (const el of document.querySelectorAll("[data-i18n-html]")) {
      const v = pick(dict, el.dataset.i18nHtml); // own dictionary, trusted markup (<strong>)
      if (typeof v === "string") el.innerHTML = v;
    }
    for (const [attr, data] of [["aria-label", "i18nAriaLabel"], ["placeholder", "i18nPlaceholder"], ["content", "i18nContent"]]) {
      for (const el of document.querySelectorAll(`[data-i18n-${attr}]`)) {
        const v = pick(dict, el.dataset[data]);
        if (typeof v === "string") el.setAttribute(attr, v);
      }
    }
    const btn = document.getElementById("langBtn");
    if (btn) btn.lang = code === "en" ? "fr" : "en";
    document.dispatchEvent(new CustomEvent("jcb:lang", { detail: code }));
  }

  api.ready = apply(lang === "en" ? "en" : "fr");
  document.getElementById("langBtn")?.addEventListener("click", () => {
    lang = lang === "en" ? "fr" : "en";
    try { localStorage.setItem(KEY, lang); } catch { /* storage blocked */ }
    apply(lang);
  });
})();
