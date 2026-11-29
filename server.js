// Local server: serves the interface and exposes the aggregated events, geocoding and Divia trips.
const http = require("http");
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const { aggregate, readCached } = require("./src/aggregate");
const { CATEGORIES } = require("./src/categories");
const { suggest } = require("./src/geocode");
const divia = require("./src/divia");
const trips = require("./src/trips");
const { get } = require("./src/lib/http");

const PORT = +process.env.PORT || 4021;
const PUBLIC = path.join(__dirname, "public");
const REFRESH_EVERY = 3 * 3600 * 1000;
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

// Text answers are gzipped when the browser accepts it: the agenda weighs ~900 KB raw, ~10x less compressed.
function send(req, res, status, headers, data) {
  const text = /^(text|application\/(json|manifest|xml|javascript))|svg/.test(headers["Content-Type"] || "");
  if (text && data.length > 1024 && /\bgzip\b/.test(req.headers["accept-encoding"] || "")) {
    data = zlib.gzipSync(data);
    headers = { ...headers, "Content-Encoding": "gzip", Vary: "Accept-Encoding" };
  }
  res.writeHead(status, headers);
  res.end(data);
}

const json = (res, status, body) =>
  send(res.req, res, status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }, Buffer.from(JSON.stringify(body)));

const point = (v) => {
  const [lat, lng] = String(v || "").split(",").map(Number);
  return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
};

// robots.txt and sitemap.xml name the address the site is reached at (no public address is fixed yet).
const origin = (req) => `${req.headers["x-forwarded-proto"] || "http"}://${req.headers["x-forwarded-host"] || req.headers.host}`;

const routes = {
  "GET /robots.txt": (req, res) =>
    send(req, res, 200, { "Content-Type": "text/plain; charset=utf-8" }, Buffer.from(`User-agent: *
Disallow: /api/
Sitemap: ${origin(req)}/sitemap.xml
`)),

  "GET /sitemap.xml": (req, res) =>
    send(req, res, 200, { "Content-Type": "application/xml; charset=utf-8" }, Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>${origin(req)}/</loc><changefreq>daily</changefreq></url>
</urlset>
`)),

  "GET /api/events": (req, res) =>
    json(res, 200, {
      generatedAt: payload?.generatedAt || null,
      refreshing: !!refreshing,
      error: lastError,
      categories: CATEGORIES,
      sources: payload?.sources || [],
      events: payload?.events || [],
    }),

  "POST /api/refresh": (req, res) => {
    refresh();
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

function serveStatic(req, res, pathname) {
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
    send(req, res, 200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream", "Cache-Control": "no-cache" }, data);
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
    if (age > REFRESH_EVERY) refresh();
    setInterval(refresh, REFRESH_EVERY);
  });
