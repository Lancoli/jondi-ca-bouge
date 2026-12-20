#!/usr/bin/env node
// HTTP API checks: own server on a free port, cached agenda only (JCB_NO_REFRESH=1, no run on the sources).
// Covers health, robots/sitemap, argument validation, 404s, i18n files, ETag/304, path traversal, security headers.
// Run with: node tests/api.mjs
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const APP = join(dirname(fileURLToPath(import.meta.url)), "..");
const failures = [], ok = [];
const verif = (cond, msg) => ((cond ? ok : failures).push(msg), cond);

const port = await new Promise((r) => { const s = createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); });
const server = spawn(process.execPath, [join(APP, "server.js")], {
  cwd: APP, env: { ...process.env, PORT: String(port), JCB_NO_REFRESH: "1" }, stdio: "ignore", windowsHide: true,
});
const base = `http://127.0.0.1:${port}`;
const get = (p, opts) => fetch(base + p, opts);

try {
  let up = false;
  for (let i = 0; i < 160 && !up; i++) {
    up = !!(await get("/health").catch(() => null))?.ok;
    if (!up) await new Promise((r) => setTimeout(r, 250));
  }
  if (!verif(up, "server answers /health")) throw new Error("server did not start");

  // health
  const h = await get("/api/health").then((r) => r.json());
  verif(h.status === "ok" && typeof h.events === "number" && h.sources && "fresh" in h, "/api/health has status, events, sources, fresh");

  // events + one event in full
  const ev = await get("/api/events").then((r) => r.json());
  verif(Array.isArray(ev.events) && Array.isArray(ev.categories), "/api/events has events and categories");
  verif(ev.events.every((e) => !e.partial || e.description.endsWith("…")), "shortened descriptions end with an ellipsis");
  const first = ev.events[0];
  if (first) {
    const full = await get("/api/event?id=" + encodeURIComponent(first.id));
    verif(full.status === 200 && (await full.json()).id === first.id, "/api/event returns the event asked");
  }
  verif((await get("/api/event?id=does-not-exist")).status === 404, "/api/event unknown id → 404");

  // validation
  verif((await get("/api/trips")).status === 400, "/api/trips without points → 400");
  verif((await get("/api/trips?from=abc&to=1,2")).status === 400, "/api/trips with a bad point → 400");
  verif((await get("/api/route?from=47.3,5.0")).status === 400, "/api/route without destination → 400");
  verif((await get("/api/reverse?at=nope")).status === 400, "/api/reverse with a bad position → 400");
  verif((await get("/api/geocode?q=ab").then((r) => r.json())).length === 0, "/api/geocode under 3 characters → []");

  // robots + sitemap use the address served (and the forwarded one behind a proxy)
  const robots = await get("/robots.txt").then((r) => r.text());
  verif(robots.includes("Disallow: /api/") && robots.includes(`${base}/sitemap.xml`), "robots.txt hides /api/ and names the sitemap");
  const sm = await get("/sitemap.xml", { headers: { "x-forwarded-host": "exemple.test", "x-forwarded-proto": "https" } }).then((r) => r.text());
  verif(sm.includes("<loc>https://exemple.test/</loc>"), "sitemap.xml honours x-forwarded-host/proto");

  // i18n files
  for (const code of ["fr", "en"]) {
    const r = await get(`/i18n/${code}.json`);
    verif(r.status === 200 && typeof (await r.json()) === "object", `/i18n/${code}.json is served as JSON`);
  }
  verif((await get("/i18n/zz.json")).status === 404, "unknown language file → 404");
  verif((await get("/i18n/..%2Fserver.js")).status === 404, "i18n path traversal → 404");

  // static: 404 page, missing asset, traversal, ETag
  const nf = await get("/nope.html");
  verif(nf.status === 404 && (nf.headers.get("content-type") || "").includes("text/html"), "unknown page → 404 HTML page");
  verif((await get("/js/missing.js")).status === 404, "missing script → 404");
  verif((await get("/%2e%2e/server.js")).status !== 200, "static path traversal is refused");
  const home = await get("/");
  const etag = home.headers.get("etag");
  verif(home.status === 200 && !!etag, "home page carries an ETag");
  verif((await get("/", { headers: { "if-none-match": etag } })).status === 304, "unchanged home page → 304");
  verif((await home.text()).includes('rel="canonical"'), "home page gets a canonical link");

  // security headers
  const hd = home.headers;
  verif((hd.get("content-security-policy") || "").includes("frame-ancestors 'none'"), "CSP forbids framing");
  verif(hd.get("x-content-type-options") === "nosniff", "nosniff header");
  verif(!!hd.get("strict-transport-security"), "HSTS header");

  // gzip on large text
  const gz = await get("/api/events", { headers: { "accept-encoding": "gzip" } });
  if (JSON.stringify(ev).length > 1024) verif(gz.headers.get("content-encoding") === "gzip", "large JSON is gzipped when accepted");

  // og:image is absolute on both pages: the served address without PUBLIC_URL, PUBLIC_URL when set
  for (const page of ["/", "/confidentialite.html"]) {
    const html = await get(page).then((r) => r.text());
    verif(html.includes(`property="og:image" content="${base}/assets/icons/icon-512.png"`), `${page}: og:image absolute without PUBLIC_URL`);
  }
  const port2 = await new Promise((r) => { const s = createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); });
  const server2 = spawn(process.execPath, [join(APP, "server.js")], {
    cwd: APP, env: { ...process.env, PORT: String(port2), JCB_NO_REFRESH: "1", PUBLIC_URL: "https://exemple.test/" }, stdio: "ignore", windowsHide: true,
  });
  try {
    let up2 = false;
    for (let i = 0; i < 160 && !up2; i++) {
      up2 = !!(await fetch(`http://127.0.0.1:${port2}/health`).catch(() => null))?.ok;
      if (!up2) await new Promise((r) => setTimeout(r, 250));
    }
    for (const page of ["/", "/confidentialite.html"]) {
      const html = await fetch(`http://127.0.0.1:${port2}${page}`).then((r) => r.text());
      verif(html.includes('property="og:image" content="https://exemple.test/assets/icons/icon-512.png"'), `${page}: og:image uses PUBLIC_URL`);
      verif(html.includes(`property="og:url" content="https://exemple.test${page}"`), `${page}: og:url uses PUBLIC_URL`);
    }
  } finally { server2.kill(); }
} catch (e) {
  failures.push(String(e.message || e));
} finally {
  server.kill();
}

for (const m of ok) console.log("✓ " + m);
for (const m of failures) console.log("✗ " + m);
console.log(failures.length ? `\n✗ api: ${failures.length} failure(s)` : `\n✓ api: ${ok.length} checks passed`);
process.exit(failures.length ? 1 : 0);
