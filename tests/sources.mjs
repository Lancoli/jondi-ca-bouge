#!/usr/bin/env node
// Source registry: every module loads offline and respects the contract { id, name, site, kind?, fetch }.
// No network: fetch() is never called. Also checks the shape of the cached agenda when present.
// Run with: node tests/sources.mjs
import { createRequire } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const failures = [], ok = [];
const verif = (cond, msg) => ((cond ? ok : failures).push(msg), cond);

const sources = require("../src/sources/index.js");
verif(Array.isArray(sources) && sources.length >= 10, `registry lists the sources (${sources.length})`);

const ids = new Set();
for (const s of sources) {
  const label = s && s.id ? s.id : "(no id)";
  verif(typeof s.id === "string" && /^[a-z0-9-]+$/.test(s.id), `${label}: id is a lowercase slug`);
  verif(!ids.has(s.id), `${label}: id is unique`);
  ids.add(s.id);
  verif(typeof s.name === "string" && s.name.length > 0, `${label}: has a name`);
  verif(typeof s.site === "string" && /^https:\/\//.test(s.site), `${label}: site is an https link (link back to the source)`);
  verif(typeof s.fetch === "function", `${label}: has a fetch function`);
  if (s.kind !== undefined) verif(typeof s.kind === "string" && s.kind.length > 0, `${label}: kind is a non-empty string`);
}

// Cached agenda (optional: absent on a fresh clone)
const file = join(ROOT, "data", "events.json");
if (existsSync(file)) {
  let data = null;
  try { data = JSON.parse(readFileSync(file, "utf8")); } catch { /* reported below */ }
  const list = Array.isArray(data) ? data : data && Array.isArray(data.events) ? data.events : null;
  if (verif(list, "data/events.json is valid JSON with an event list") && list.length) {
    const bad = list.filter((e) => !e.title || !e.id).length;
    verif(bad === 0, `every cached event has an id and a title (${bad} without)`);
    const noRoute = list.filter((e) => e.lat != null && (typeof e.lat !== "number" || typeof e.lng !== "number" || Math.abs(e.lat) > 90 || Math.abs(e.lng) > 180)).length;
    verif(noRoute === 0, `coordinates, when present, are valid numbers (${noRoute} invalid)`);
  }
}

if (failures.length) {
  console.error(`✗ ${failures.length} failure(s):`);
  for (const f of failures) console.error("  - " + f);
  process.exit(1);
}
console.log(`✓ ${ok.length} source checks passed`);
