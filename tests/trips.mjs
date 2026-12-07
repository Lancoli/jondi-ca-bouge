#!/usr/bin/env node
// Tests for the navigator (Valhalla client, compare) and the visitor i18n helper t(): no network (fetch is faked).
// Run with: node tests/trips.mjs
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
const require = createRequire(import.meta.url);
const ICI = dirname(fileURLToPath(import.meta.url));

const failures = [];
const verif = (cond, msg) => { if (!cond) failures.push(msg); };
const eq = (a, b, msg) => verif(JSON.stringify(a) === JSON.stringify(b), `${msg} (got ${JSON.stringify(a)})`);

// Fake fetch: counts calls, answers a Valhalla trip (or an HTTP error when `fail` is set).
let calls = 0, fail = false;
globalThis.fetch = async () => {
  calls++;
  if (fail) return { ok: false, status: 500, text: async () => "" };
  const body = { trip: { summary: { time: 601, length: 1.234 }, legs: [{ shape: "abc" }] } };
  return { ok: true, status: 200, text: async () => JSON.stringify(body) };
};

const { route } = require("../src/trips/valhalla.js");
const { compare } = require("../src/trips/index.js");

const A = { lat: 47.3, lng: 5.04 }, B = { lat: 47.33, lng: 5.05 };

const r = await route("pedestrian", A, B);
eq(r, { seconds: 601, meters: 1234, shape: "abc" }, "route rounds seconds and converts km to metres");
await route("pedestrian", A, B);
eq(calls, 1, "the same route is served from the cache the second time");
await route("bicycle", A, B);
eq(calls, 2, "another costing is a new call");

fail = true;
eq(await route("auto", A, B), null, "a server error gives null, no invented figure");
fail = false;

// compare: only the requested modes, minutes at least 1, costs attached
const out = await compare({ from: { lat: 47.35, lng: 5.02 }, to: { lat: 47.36, lng: 5.03 }, modes: ["walk", "car"], profile: { vehicle: { consumption: 6, price: 1.8 } } });
eq(out.modes.map((m) => m.mode), ["walk", "car"], "compare returns only the requested modes");
verif(out.modes.every((m) => m.ok && m.minutes === 10 && m.meters === 1234), "compare converts seconds to minutes");
eq(out.modes.map((m) => m.costs.length), [0, 1], "compare attaches fuel cost to the car only");
fail = true;
const down = await compare({ from: { lat: 47.31, lng: 5.01 }, to: { lat: 47.34, lng: 5.07 }, modes: ["bike"] });
eq(down.modes.map((m) => m.ok), [false], "a mode with no route is reported ok:false");
fail = false;

// i18n.js t(): variables and plural forms, run in a sandbox standing in for the browser
const sandbox = {
  window: {}, location: { search: "" }, localStorage: { getItem: () => null, setItem() {} },
  document: { querySelectorAll: () => [], getElementById: () => null, documentElement: {}, dispatchEvent() {}, addEventListener() {} },
  CustomEvent: class {}, URLSearchParams,
  fetch: async () => ({ ok: true, json: async () => ({ a: { hello: "Hi {name}", ev: "{n} event|{n} events" } }) }),
};
sandbox.window = sandbox;
vm.createContext(sandbox);
vm.runInContext(readFileSync(join(ICI, "../public/js/i18n.js"), "utf8"), sandbox);
const i18n = sandbox.jcbI18n;
await i18n.ready;
eq(i18n.t("a.hello", { name: "Zoé" }), "Hi Zoé", "t replaces {name}");
eq(i18n.t("a.ev", { n: 1 }), "1 event", "t picks the singular form");
eq(i18n.t("a.ev", { n: 3 }), "3 events", "t picks the plural form");
eq(i18n.t("a.hello"), "Hi {name}", "t keeps a placeholder with no value");
eq(i18n.t("a.missing"), "a.missing", "t returns the key when missing");
eq(i18n.locale(), "fr-FR", "default locale is fr-FR");

if (failures.length) {
  console.error(`✗ ${failures.length} failure(s):\n` + failures.map((f) => "  - " + f).join("\n"));
  process.exit(1);
}
console.log("✓ trips and i18n helper tests passed");
