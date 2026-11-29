// Interface language. French is the page as written; English swaps the texts marked data-i18n
// (text), data-i18n-aria-label and data-i18n-placeholder with i18n/en.json. Choice kept on the device.
// Texts built by app.js and explore.js are read with window.jcbT (same dictionaries).
(() => {
  const KEY = "jcb:lang";
  let lang = "fr";
  try { lang = new URLSearchParams(location.search).get("lang") || localStorage.getItem(KEY) || "fr"; } catch { /* storage blocked */ }
  const pick = (dict, path) => path.split(".").reduce((o, k) => (o == null ? o : o[k]), dict);

  async function apply(code) {
    const dict = await fetch(`/i18n/${code}.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    if (!dict) return;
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
  }

  if (lang === "en") apply("en");
  document.getElementById("langBtn")?.addEventListener("click", () => {
    lang = lang === "en" ? "fr" : "en";
    try { localStorage.setItem(KEY, lang); } catch { /* storage blocked */ }
    apply(lang);
  });
})();
