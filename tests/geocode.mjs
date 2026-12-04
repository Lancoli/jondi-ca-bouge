#!/usr/bin/env node
// Unit tests for geocoding: slug, venue gazetteer lookup, events already placed (no network involved).
// Run with: node tests/geocode.mjs
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);

const { geocodeEvents, slug } = require("../src/geocode.js");

const failures = [];
const verif = (cond, msg) => { if (!cond) failures.push(msg); };
const eq = (a, b, msg) => verif(JSON.stringify(a) === JSON.stringify(b), `${msg} (got ${JSON.stringify(a)})`);

// slug: lowercase, no accents, single spaces, no punctuation
eq(slug("Espace Mendès-France"), "espace mendes france", "slug strips accents and punctuation");
eq(slug("  Le   Consortium !  "), "le consortium", "slug trims and collapses spaces");
eq(slug(null), "", "slug of null is empty");

// A cache that fails the test if it is ever used: these cases must not reach the network.
const cache = { get: () => { failures.push("cache.get called: unexpected geocoding lookup"); }, set() {}, save() {} };
const gazetteer = [
  { name: "Musée des Beaux-Arts", lat: 47.3223, lng: 5.0419 },
  { name: "La Vapeur", lat: 47.3141, lng: 5.0556 },
];

const events = [
  { venue: "La Vapeur" },                                // exact name
  { venue: "Musée des Beaux-Arts de Dijon" },            // longer name finds the shorter gazetteer entry
  { venue: "X", lat: 1, lng: 2 },                         // already placed: untouched
  {},                                                     // nothing to look up
];

await geocodeEvents(events, { gazetteer, cache });

eq([events[0].lat, events[0].lng], [47.3141, 5.0556], "exact venue name takes gazetteer coordinates");
eq([events[1].lat, events[1].lng], [47.3223, 5.0419], "venue with a city suffix matches the gazetteer");
eq([events[2].lat, events[2].lng], [1, 2], "an event with coordinates is left alone");
verif(events[3].lat === undefined, "an event without venue stays unplaced");
verif(!events.some((e) => e.approxGeo), "gazetteer hits are never flagged approximate");

if (failures.length) { console.error(failures.map((m) => `✗ ${m}`).join("\n")); process.exit(1); }
console.log("✓ geocode: slug and gazetteer lookup ok");
