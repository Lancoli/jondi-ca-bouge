#!/usr/bin/env node
// SEO basics of the public pages: title ≤ 60, description ≤ 155, one h1, lang, Open Graph, alt on images.
// Run with: node tests/seo.mjs
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const PUBLIC = join(dirname(fileURLToPath(import.meta.url)), "..", "public");
const failures = [];
const verif = (cond, msg) => { if (!cond) failures.push(msg); };

const pages = readdirSync(PUBLIC).filter((f) => f.endsWith(".html"));
const titles = new Set(), descs = new Set();
for (const f of pages) {
  const h = readFileSync(join(PUBLIC, f), "utf8");
  const title = h.match(/<title[^>]*>([^<]*)</)?.[1] || "";
  const desc = h.match(/name="description"[^>]*content="([^"]*)"/)?.[1] || "";
  verif(title && title.length <= 60, `${f}: title present and ≤ 60 (${title.length})`);
  verif(desc && desc.length <= 155, `${f}: description present and ≤ 155 (${desc.length})`);
  verif(!titles.has(title), `${f}: title is unique`);
  verif(!descs.has(desc), `${f}: description is unique`);
  titles.add(title); descs.add(desc);
  verif(/<html[^>]*\blang="/.test(h), `${f}: html lang`);
  verif((h.match(/<h1[\s>]/g) || []).length === 1, `${f}: exactly one h1`);
  for (const p of ["og:title", "og:description", "og:image"]) verif(h.includes(`property="${p}"`), `${f}: ${p}`);
  for (const img of h.match(/<img\b[^>]*>/g) || []) verif(/\salt=/.test(img), `${f}: img has alt (${img.slice(0, 50)})`);
}

if (failures.length) { console.error(failures.map((m) => `✗ ${m}`).join("\n")); process.exit(1); }
console.log(`✓ SEO basics ok on ${pages.length} pages`);
