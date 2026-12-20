// Local server: serves the interface and exposes the aggregated events, geocoding and Divia trips.
const http = require("http");
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const crypto = require("crypto");
const { aggregate, readCached } = require("./src/aggregate");
const { CATEGORIES } = require("./src/categories");
const { suggest } = require("./src/geocode");
const divia = require("./src/divia");
const trips = require("./src/trips");
const { get } = require("./src/lib/http");

const PORT = +process.env.PORT || 4021;
const PUBLIC = path.join(__dirname, "public");
const REFRESH_EVERY = 3 * 3600 * 1000;
// JCB_NO_REFRESH=1: serve the cached agenda only, never run on the sources (tests, second instances)
const NO_REFRESH = process.env.JCB_NO_REFRESH === "1";
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".json": "application/json", ".webmanifest": "application/manifest+json", ".woff2": "font/woff2", ".png": "image/png" };

let payload = readCached();
let refreshing = null;
let lastError = null;

// Adds to each geolocated event its nearest Divia stop (computed once per load).
function withTransit(p) {
  if (!p) return p;
  for (const e of p.events) {
    if (e.lat == null || !e.precise) continue;
    e.stop = divia.nearestStop(e) || undefined;
  }
  return p;
}

function refresh() {
  if (refreshing) return refreshing;
  refreshing = aggregate()
    .then((p) => {
      payload = withTransit(p);
      lastError = null;
    })
    .catch((err) => {
      lastError = err.message;
    })
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

// Security headers on every answer. Scripts only from the site (no inline script); styles allow inline
// attributes (cards set colours per line); images come from the sources and the map tiles.
// Umami (audience, see public/js/audience.js) and the feedback widget (Supabase) are the only outside calls.
const SECURITY = {
  "Content-Security-Policy": [
    "default-src 'self'",
    "script-src 'self' https://cloud.umami.is",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self'",
    "connect-src 'self' https://tile.openstreetmap.org https://cloud.umami.is https://api-gateway.umami.dev https://*.supabase.co",
    "worker-src 'self'",
    "manifest-src 'self'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "object-src 'none'",
  ].join("; "),
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "geolocation=(self), camera=(), microphone=()",
};

// Text answers are gzipped when the browser accepts it: the agenda weighs ~900 KB raw, ~10x less compressed.
// Static files are compressed once per content (ETag), not on every request.
const gzipCache = new Map();
function gzipped(data, key) {
  if (!key) return zlib.gzipSync(data);
  let z = gzipCache.get(key);
  if (!z) {
    if (gzipCache.size > 200) gzipCache.clear();
    z = zlib.gzipSync(data);
    gzipCache.set(key, z);
  }
  return z;
}

function send(req, res, status, headers, data) {
  const text = /^(text|application\/(json|manifest|xml|javascript))|svg/.test(headers["Content-Type"] || "");
  if (text && data.length > 1024 && /\bgzip\b/.test(req.headers["accept-encoding"] || "")) {
    data = gzipped(data, headers.ETag);
    headers = { ...headers, "Content-Encoding": "gzip", Vary: "Accept-Encoding" };
  }
  res.writeHead(status, { ...SECURITY, ...headers });
  res.end(data);
}

const json = (res, status, body) =>
  send(res.req, res, status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }, Buffer.from(JSON.stringify(body)));

const point = (v) => {
  const [lat, lng] = String(v || "").split(",").map(Number);
  return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
};

// robots.txt, sitemap.xml and the page metadata name the public address.
// Public address fixed by PUBLIC_URL (ignored .env, no value in the repo); otherwise the address the request came in on.
const PUBLIC_URL = /^https?:\/\/[^\s/]+/.test(process.env.PUBLIC_URL || "") ? process.env.PUBLIC_URL.trim().replace(/\/+$/, "") : "";
const origin = (req) => PUBLIC_URL || `${req.headers["x-forwarded-proto"] || "http"}://${req.headers["x-forwarded-host"] || req.headers.host}`;

// Health probe for monitoring: the server answers, and says how fresh the agenda is.
// "fresh" turns false when the last run on the sources is older than 26 h (runs every 3 h).
const STALE_AFTER = 26 * 3600 * 1000;
function health(req, res) {
  const at = payload?.generatedAt ? Date.parse(payload.generatedAt) : null;
  const age = at ? Date.now() - at : null;
  const sources = payload?.sources || [];
  json(res, 200, {
    status: "ok",
    fresh: age != null && age < STALE_AFTER,
    generatedAt: payload?.generatedAt || null,
    ageHours: age != null ? Math.round(age / 360000) / 10 : null,
    events: payload?.events?.length || 0,
    sources: { total: sources.length, answering: sources.filter((s) => s.fetched > 0 && !s.error).length },
    refreshing: !!refreshing,
    lastError,
    uptime: Math.round(process.uptime()),
  });
}

// The agenda list carries the start of each description (enough for search and cards); the sheet asks
// /api/event for the full text. It halves what the first paint downloads and parses.
const SHORT = 220;
function lite(e) {
  const d = e.description || "";
  if (d.length <= SHORT) return e;
  const cut = d.slice(0, SHORT);
  return { ...e, description: cut.slice(0, cut.lastIndexOf(" ") > 120 ? cut.lastIndexOf(" ") : SHORT) + "…", partial: true };
}

const routes = {
  "GET /health": health,
  "GET /api/health": health,

  "GET /robots.txt": (req, res) =>
    send(req, res, 200, { "Content-Type": "text/plain; charset=utf-8" }, Buffer.from(`User-agent: *
Disallow: /api/
Sitemap: ${origin(req)}/sitemap.xml
`)),

  "GET /sitemap.xml": (req, res) =>
    send(req, res, 200, { "Content-Type": "application/xml; charset=utf-8" }, Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>${origin(req)}/</loc><changefreq>daily</changefreq></url>
  <url><loc>${origin(req)}/confidentialite.html</loc><changefreq>yearly</changefreq></url>
</urlset>
`)),

  "GET /api/events": (req, res) =>
    json(res, 200, {
      generatedAt: payload?.generatedAt || null,
      refreshing: !!refreshing,
      error: lastError,
      categories: CATEGORIES,
      sources: payload?.sources || [],
      events: (payload?.events || []).map(lite),
    }),

  // One event in full (the agenda carries a short description only).
  "GET /api/event": (req, res, q) => {
    const e = (payload?.events || []).find((x) => String(x.id) === q.get("id"));
    return e ? json(res, 200, e) : json(res, 404, { error: "introuvable" });
  },

  "POST /api/refresh": (req, res) => {
    if (!NO_REFRESH) refresh();
    json(res, 202, { refreshing: true });
  },

  "GET /api/geocode": async (req, res, q) => {
    const text = (q.get("q") || "").trim();
    if (text.length < 3) return json(res, 200, []);
    json(res, 200, await suggest(text));
  },

  // Readable name of a GPS position (Base Adresse Nationale).
  "GET /api/reverse": async (req, res, q) => {
    const p = point(q.get("at"));
    if (!p) return json(res, 400, { error: "position invalide" });
    const data = await get(`https://data.geopf.fr/geocodage/reverse?lon=${p.lng}&lat=${p.lat}&limit=1`, { as: "json", timeout: 8000 });
    json(res, 200, { label: data.features?.[0]?.properties?.label || null });
  },

  "GET /api/route": async (req, res, q) => {
    const from = point(q.get("from"));
    const to = point(q.get("to"));
    if (!from || !to) return json(res, 400, { error: "from et to attendus sous la forme lat,lng" });
    json(res, 200, await divia.plan({ from, to, arriveBy: q.get("arriveBy") || undefined }));
  },

  // Mode comparison (walk, bike, bus/tram, car) and their costs.
  // ?modes=walk,car to ask for some only; ?consumption=6.5&price=1.85 to cost the fuel.
  "GET /api/trips": async (req, res, q) => {
    const from = point(q.get("from"));
    const to = point(q.get("to"));
    if (!from || !to) return json(res, 400, { error: "from and to expected as lat,lng" });
    const modes = (q.get("modes") || "").split(",").filter(Boolean);
    const consumption = +q.get("consumption");
    const price = +q.get("price");
    const profile = consumption && price ? { vehicle: { consumption, price } } : null;
    json(res, 200, await trips.compare({ from, to, arriveBy: q.get("arriveBy") || undefined, modes, profile }));
  },
};

// Interface texts (i18n/fr.json, i18n/en.json) live at the project root, next to the code that uses them.
const I18N = path.join(__dirname, "i18n");
function serveI18n(req, res, pathname) {
  const code = pathname.match(/^\/i18n\/([a-z]{2})\.json$/)?.[1];
  if (!code) return json(res, 404, { error: "introuvable" });
  fs.readFile(path.join(I18N, `${code}.json`), (err, data) =>
    err ? json(res, 404, { error: "introuvable" }) : send(req, res, 200, { "Content-Type": MIME[".json"], "Cache-Control": "no-cache" }, data));
}

// Third-party bundles (Leaflet, the font) and icons never change under the same name: cached a month.
// Everything else is revalidated on each visit (no-cache), so a deploy shows up at once.
function cacheFor(rel) {
  return /^(vendor|assets)\//.test(rel) ? "public, max-age=2592000, immutable" : "no-cache";
}

// Crawlers need absolute addresses: og:image is made absolute and og:url / canonical added, from the address served.
function absoluteMeta(html, req, rel) {
  const base = origin(req);
  const page = rel === "index.html" ? "/" : `/${rel}`;
  html = html.replace(/(<meta property="og:image" content=")\/?([^"]+)"/, (_, a, p) => `${a}${base}/${p}"`);
  return html.replace("</head>", `  <meta property="og:url" content="${base}${page}">
  <link rel="canonical" href="${base}${page}">
</head>`);
}

function serveStatic(req, res, pathname) {
  if (pathname.startsWith("/i18n/")) return serveI18n(req, res, pathname);
  const rel = pathname === "/" ? "index.html" : decodeURIComponent(pathname.slice(1));
  const file = path.join(PUBLIC, rel);
  if (!file.startsWith(PUBLIC)) return json(res, 403, { error: "interdit" });
  fs.readFile(file, (err, data) => {
    if (err) {
      // a page that does not exist gets the 404 page; a missing file or API call, a short JSON answer
      if (pathname.startsWith("/api/") || (path.extname(rel) && path.extname(rel) !== ".html")) return json(res, 404, { error: "introuvable" });
      return fs.readFile(path.join(PUBLIC, "404.html"), (e, page) =>
        e ? json(res, 404, { error: "introuvable" }) : send(req, res, 404, { "Content-Type": MIME[".html"], "Cache-Control": "no-cache" }, page));
    }
    if (path.extname(file) === ".html") data = Buffer.from(absoluteMeta(data.toString("utf8"), req, rel));
    // Revalidated files carry an ETag: an unchanged file answers 304, nothing is downloaded again.
    const headers = { "Content-Type": MIME[path.extname(file)] || "application/octet-stream", "Cache-Control": cacheFor(rel) };
    if (headers["Cache-Control"] === "no-cache") {
      headers.ETag = `"${crypto.createHash("sha1").update(data).digest("base64url")}"`;
      if (req.headers["if-none-match"] === headers.ETag) return send(req, res, 304, { ETag: headers.ETag, "Cache-Control": "no-cache" }, Buffer.alloc(0));
    }
    send(req, res, 200, headers, data);
  });
}

http
  .createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    const handler = routes[`${req.method} ${url.pathname}`];
    if (!handler) return serveStatic(req, res, url.pathname);
    try {
      await handler(req, res, url.searchParams);
    } catch (err) {
      json(res, 502, { error: err.message });
    }
  })
  .listen(PORT, () => {
    console.log(`Jondi ça bouge → http://localhost:${PORT}`);
    divia
      .load()
      .then(() => withTransit(payload))
      .catch((err) => console.warn("Réseau Divia indisponible :", err.message));
    const age = payload ? Date.now() - Date.parse(payload.generatedAt) : Infinity;
    if (NO_REFRESH) return;
    if (age > REFRESH_EVERY) refresh();
    setInterval(refresh, REFRESH_EVERY);
  });
