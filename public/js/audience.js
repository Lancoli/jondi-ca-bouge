// Audience: Umami (no cookie, aggregate counts), loaded after the page and never for a visitor who sends
// Do Not Track. Stays off while the site id is empty: fill it in with the id given by Umami Cloud.
(() => {
  const UMAMI = { src: "https://cloud.umami.is/script.js", id: "" };
  const dnt = navigator.doNotTrack === "1" || window.doNotTrack === "1" || navigator.msDoNotTrack === "1";
  if (!UMAMI.id || dnt) return;
  const load = () => {
    const s = document.createElement("script");
    s.src = UMAMI.src;
    s.defer = true;
    s.dataset.websiteId = UMAMI.id;
    s.dataset.doNotTrack = "true";
    document.head.append(s);
  };
  if (document.readyState === "complete") load();
  else addEventListener("load", load, { once: true });
})();
