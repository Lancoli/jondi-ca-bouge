#!/usr/bin/env node
// Detail-page enrichment (pure parts) and the PWA manifest.
// Run with: node tests/enrich.mjs
import { createRequire } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const require = createRequire(import.meta.url);
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const { readPage, timeNearDate, enrich } = require("../src/enrich.js");

const failures = [], ok = [];
const verif = (cond, msg) => ((cond ? ok : failures).push(msg), cond);
const eq = (a, b, msg) => verif(JSON.stringify(a) === JSON.stringify(b), `${msg} (got ${JSON.stringify(a)})`);

// timeNearDate
eq(timeNearDate("samedi 10 octobre 2026 / 20h30 au theatre", "2026-10-10"), "20:30", "time read after a full date");
eq(timeNearDate("le 1er mars a 19h", "2026-03-01"), "19:00", "time read after '1er mars'");
eq(timeNearDate("samedi 11 octobre 20h", "2026-10-10"), null, "another day's time is ignored");
eq(timeNearDate("rien du tout", "2026-10-10"), null, "no time found");

// readPage: JSON-LD gives time, price and freeness
const ld = {
  "@type": "Event", description: "Un concert.", startDate: "2026-10-10T20:30:00",
  offers: { price: "12.00" },
};
const page = readPage(`<html><head><script type="application/ld+json">${JSON.stringify(ld)}</script></head><body><p>Texte</p></body></html>`);
eq(page.start, "2026-10-10T20:30", "local start time kept without zone");
eq(page.price, "À partir de 12 €", "price formatted");
eq(page.free, undefined, "paid event is not free");

const utc = readPage(`<script type="application/ld+json">${JSON.stringify({ "@type": "Event", startDate: "2026-07-01T18:00:00Z" })}</script>`);
eq(utc.start, "2026-07-01T20:00", "UTC start converted to Paris time");

const free = readPage(`<script type="application/ld+json">${JSON.stringify({ "@type": "Event", offers: { price: 0 } })}</script>`);
eq(free.free, true, "price 0 means free");
eq(free.price, undefined, "no price text for a free event");

const flag = readPage(`<script type="application/ld+json">${JSON.stringify({ "@type": "Event", isAccessibleForFree: true })}</script>`);
eq(flag.free, true, "isAccessibleForFree means free");

// readPage: noise paragraphs are dropped, meta description is used
const long = "Une longue présentation du spectacle, avec beaucoup de mots pour dépasser le seuil de cent caractères exigé.";
const noisy = readPage(`<head><meta name="description" content="Court."></head><body><p>${long}</p><p>${"Inscrivez-vous à la newsletter ".repeat(5)}</p></body>`);
verif(noisy.description.includes("longue présentation"), "real paragraph becomes the description");
verif(!/newsletter/i.test(noisy.description), "newsletter paragraph is dropped");
eq(readPage("<html></html>").description, "", "empty page gives an empty description");

// enrich: no source url -> nothing fetched, cache saved
let saved = 0;
const cache = { get: () => null, set: () => {}, save: () => { saved++; } };
const evt = { sources: [{}], occurrences: [{ start: "2026-10-10" }], description: "" };
await enrich([evt], cache);
verif(saved === 1, "enrich saves the cache even with nothing to do");
eq(evt.description, "", "event without a source url is left alone");

// enrich: cached page completes a thin event (no network)
const cached = { description: long, price: "À partir de 5 €", free: undefined, start: "2026-10-10T21:00" };
const thin = { sources: [{ url: "https://example.org/e" }], occurrences: [{ start: "2026-10-10" }], description: "" };
await enrich([thin], { get: () => cached, set: () => {}, save: () => {} });
eq(thin.description, long, "cached description fills a thin event");
eq(thin.price, "À partir de 5 €", "cached price fills the event");
eq(thin.occurrences[0].start, "2026-10-10T21:00", "cached time fills a single date");

// PWA manifest
const manifest = JSON.parse(readFileSync(join(ROOT, "public/manifest.webmanifest"), "utf8"));
verif(manifest.name && manifest.short_name && manifest.start_url, "manifest has name, short_name, start_url");
verif(/^#[0-9a-f]{6}$/i.test(manifest.theme_color) && /^#[0-9a-f]{6}$/i.test(manifest.background_color), "manifest colours are hex");
verif(manifest.icons.some((i) => i.purpose === "maskable"), "manifest has a maskable icon");
for (const i of manifest.icons) verif(existsSync(join(ROOT, "public", i.src)), `manifest icon exists: ${i.src}`);

for (const m of ok) console.log("✓ " + m);
for (const m of failures) console.log("✗ " + m);
console.log(failures.length ? `\n✗ enrich tests: ${failures.length} failure(s)` : `\n✓ enrich tests: ${ok.length} passed`);
process.exit(failures.length ? 1 : 0);
