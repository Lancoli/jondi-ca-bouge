#!/usr/bin/env node
// Checks the i18n dictionaries: fr.json and en.json have the same keys, and every
// key referenced by the HTML (data-i18n*) exists in both.
// Run with: node tests/i18n.mjs
// Exit code 1 if a key is missing.

import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PUBLIC = join(ROOT, "public");

function flatten(obj, prefix = "", out = new Set()) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === "object" && !Array.isArray(v)) flatten(v, key, out);
    else out.add(key);
  }
  return out;
}

const load = (lang) => flatten(JSON.parse(readFileSync(join(ROOT, "i18n", `${lang}.json`), "utf8")));
const fr = load("fr");
const en = load("en");

const failures = [];
for (const k of fr) if (!en.has(k)) failures.push(`en.json is missing "${k}"`);
for (const k of en) if (!fr.has(k)) failures.push(`fr.json is missing "${k}"`);

// Keys used in HTML pages
const used = new Map();
for (const f of readdirSync(PUBLIC).filter((n) => n.endsWith(".html"))) {
  const html = readFileSync(join(PUBLIC, f), "utf8");
  for (const m of html.matchAll(/data-i18n[a-z-]*="([^"]+)"/g)) {
    if (!used.has(m[1])) used.set(m[1], f);
  }
}
for (const [k, f] of used) if (!fr.has(k)) failures.push(`${f}: key "${k}" is not in fr.json`);

if (failures.length) {
  failures.forEach((m) => console.log(`✗ ${m}`));
  console.log(`\n✗ ${failures.length} i18n problem(s)`);
  process.exit(1);
}
console.log(`✓ ${fr.size} keys identical in fr/en · ${used.size} HTML keys all defined`);
