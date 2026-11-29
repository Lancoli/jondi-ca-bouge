// First visit: the welcome shows with the first paint, not after the scripts (explore.js keeps it in sync).
try {
  const p = JSON.parse(localStorage.getItem("jcb:v1") || "{}");
  const known = (p.places && p.places.length) || p.home || p.useGps || p.mode === "list" || sessionStorage.getItem("jcb-onboard-seen");
  if (!known) document.getElementById("exOnboard").hidden = false;
} catch { /* storage blocked: explore.js decides */ }
