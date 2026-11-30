#!/usr/bin/env node
// Unit tests for normalize.js: shape, dedupe, finalize, unifyVenues (pure functions).
// Run with: node tests/normalize.mjs
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);

const { shape, dedupe, finalize, unifyVenues } = require("../src/normalize.js");
const { today, addDays } = require("../src/lib/dates.js");

const failures = [], ok = [];
const verif = (cond, msg) => ((cond ? ok : failures).push(msg), cond);
const eq = (a, b, msg) => verif(JSON.stringify(a) === JSON.stringify(b), `${msg} (got ${JSON.stringify(a)})`);

const A = { id: "a", name: "Source A" };
const B = { id: "b", name: "Source B" };
const D = (n) => addDays(today(), n); // YYYY-MM-DD, n days from today

// shape: rejected input
eq(shape({ title: "", start: "2030-01-01" }, A), null, "shape: no title is rejected");
eq(shape({ title: "Concert" }, A), null, "shape: no start is rejected");

// shape: a single session
const one = shape({ title: "  Concert   de  jazz ", start: "2030-05-04T20:00", end: "2030-05-04T22:00", url: "http://x" }, A);
eq(one.title, "Concert de jazz", "shape: title spaces collapsed");
eq(one.period, null, "shape: a one-evening event has no period");
eq(one.occurrences, [{ start: "2030-05-04T20:00", end: "2030-05-04T22:00" }], "shape: one occurrence");
eq(one.sources[0].id, "a", "shape: source recorded");
eq(one.sources[0].url, "http://x", "shape: source url recorded");

// shape: midnight crossing is not a period, a multi-day span is
verif(shape({ title: "Nuit", start: "2030-05-04T23:00", end: "2030-05-05T05:00" }, A).period === null, "shape: 11 pm to 5 am is not a period");
eq(shape({ title: "Expo", start: "2030-05-01", end: "2030-06-01" }, A).period, { start: "2030-05-01", end: "2030-06-01" }, "shape: a month is a period");
verif(shape({ title: "Expo", start: "2030-05-01", end: "2030-05-02" }, A).period !== null, "shape: two whole days are a period");

// shape: coordinates and free flag
const geoShaped = shape({ title: "Lieu", start: "2030-05-04T20:00", lat: "47.3", lng: "abc", price: "Entrée libre" }, A);
eq(geoShaped.lat, 47.3, "shape: numeric string lat is parsed");
eq(geoShaped.lng, undefined, "shape: invalid lng is dropped");
eq(geoShaped.free, true, "shape: 'Entrée libre' means free");
eq(shape({ title: "X", start: "2030-05-04T20:00", free: false }, A).free, false, "shape: explicit free=false kept");
eq(shape({ title: "X", start: "2030-05-04T20:00" }, A).free, null, "shape: unknown price is null");

// shape: title key ignores filler words
eq(shape({ title: "JOK'AIR au Zénith de Dijon", start: "2030-05-04T20:00" }, A).key, shape({ title: "JOK'AIR", start: "2030-05-04T20:00" }, A).key, "shape: key drops trailing filler words");

// dedupe: same event from two sources is merged
const e1 = shape({ title: "Ghinzu", start: "2030-05-04T20:00", venue: "La Vapeur", url: "http://a" }, A);
const e2 = shape({ title: "Ghinzu", start: "2030-05-04T20:00", venue: "La Vapeur", url: "http://b", image: "http://img", lat: 47.3, lng: 5.0 }, B);
const merged = dedupe([e1, e2]);
eq(merged.length, 1, "dedupe: same title, same day, same place merge");
eq(merged[0].sources.map((s) => s.id), ["a", "b"], "dedupe: both sources kept");
eq(merged[0].image, "http://img", "dedupe: richest field kept");
eq(merged[0].lat, 47.3, "dedupe: coordinates filled from the twin");

// dedupe: same title, different days stays two events
const far1 = shape({ title: "Ghinzu", start: "2030-05-04T20:00", venue: "La Vapeur" }, A);
const far2 = shape({ title: "Ghinzu", start: "2030-09-04T20:00", venue: "La Vapeur" }, B);
eq(dedupe([far1, far2]).length, 2, "dedupe: non-overlapping dates stay separate");

// dedupe: same source, same title, two places stays two events
const p1 = shape({ title: "Visite", start: "2030-05-04T10:00", venue: "Musée des Beaux-Arts" }, A);
const p2 = shape({ title: "Visite", start: "2030-05-04T10:00", venue: "Palais des Ducs" }, A);
eq(dedupe([p1, p2]).length, 2, "dedupe: one source, two places, two events");

// dedupe: title variants across sources
const v1 = shape({ title: "Ghinzu", start: "2030-05-04T20:00", venue: "La Vapeur" }, A);
const v2 = shape({ title: "Concert – Ghinzu, Dévore", start: "2030-05-04T20:30", venue: "La Vapeur" }, B);
const variants = dedupe([v1, v2]);
eq(variants.length, 1, "dedupe: 'Ghinzu' and 'Concert – Ghinzu, Dévore' merge");
eq(variants[0].title, "Ghinzu, Dévore", "dedupe: longest title wins, 'Concert –' prefix removed");

// finalize
eq(finalize(shape({ title: "Passé", start: "2020-01-01T20:00" }, A)), null, "finalize: a past event disappears");
const fut = finalize(shape({ title: "Futur", start: `${D(10)}T20:00`, venue: "La Vapeur", address: "5 rue Pierre", url: "http://u" }, A));
eq(fut.start, `${D(10)}T20:00`, "finalize: next session is the start");
eq(fut.allDay, false, "finalize: timed session is not all-day");
verif(/^[0-9a-f]{12}$/.test(fut.id), "finalize: id is a 12-char hash");
eq(fut.url, "http://u", "finalize: url is the first source");
verif(fut.precise === true, "finalize: a named street makes the place precise");
verif(Array.isArray(fut.categories) && fut.categories.length > 0, "finalize: categories filled");
const idA = finalize(shape({ title: "Futur", start: `${D(10)}T20:00`, venue: "La Vapeur" }, A)).id;
const idB = finalize(shape({ title: "Futur", start: `${D(10)}T20:00`, venue: "La Vapeur" }, B)).id;
eq(idA, idB, "finalize: id is stable across sources");

// finalize: precision rule (no route to an imprecise place)
verif(finalize(shape({ title: "Fête", start: `${D(3)}T20:00`, venue: "Dijon" }, A)).precise === false, "finalize: 'Dijon' alone is not precise");
verif(finalize(shape({ title: "Fête", start: `${D(3)}T20:00`, venue: "La Vapeur", lat: 47.3, lng: 5.0 }, A)).precise === true, "finalize: named venue with coordinates is precise");
verif(finalize({ ...shape({ title: "Fête", start: `${D(3)}T20:00`, venue: "La Vapeur", lat: 47.3, lng: 5.0 }, A), approxGeo: true }).precise === false, "finalize: approximate coordinates are not precise");

// finalize: periods
const ongoing = finalize(shape({ title: "Expo", start: D(-5), end: D(20) }, A));
verif(ongoing.ongoing === true && ongoing.allDay === true, "finalize: a running period is ongoing and all-day");
eq(ongoing.start, today(), "finalize: an ongoing period starts today");
verif(finalize(shape({ title: "Expo", start: D(-30), end: D(-10) }, A)) === null, "finalize: an ended period disappears");
verif(finalize(shape({ title: "Visite", start: D(-5), end: D(300) }, A)).permanent === true, "finalize: more than 150 days is permanent");

// unifyVenues: one spelling per place
const u = [
  { venue: "MUSEE DES BEAUX ARTS", venueKey: "musee des beaux arts", lat: 47.3, lng: 5.04 },
  { venue: "Musée des Beaux-Arts", venueKey: "musee des beaux arts", lat: 47.3, lng: 5.04 },
  { venue: "Musée des Beaux-Arts", venueKey: "musee des beaux arts", lat: 47.3, lng: 5.04 },
];
unifyVenues(u);
eq(u.map((e) => e.venue), ["Musée des Beaux-Arts", "Musée des Beaux-Arts", "Musée des Beaux-Arts"], "unifyVenues: best spelling kept");
const n = [
  { venue: "Auditorium", venueKey: "auditorium", lat: 47.3, lng: 5.04 },
  { venue: "Auditorium", venueKey: "auditorium", lat: 47.3, lng: 5.04 },
  { venue: "Auditorium de Dijon", venueKey: "auditorium de dijon", lat: 47.3001, lng: 5.04 },
];
unifyVenues(n);
eq(new Set(n.map((e) => e.venueKey)).size, 1, "unifyVenues: nested names at the same spot are one place");
const far = [
  { venue: "Auditorium", venueKey: "auditorium", lat: 47.3, lng: 5.04 },
  { venue: "Auditorium de Dijon", venueKey: "auditorium de dijon", lat: 47.4, lng: 5.04 },
];
unifyVenues(far);
eq(new Set(far.map((e) => e.venueKey)).size, 2, "unifyVenues: same names far apart stay distinct");
unifyVenues([{ venue: null, venueKey: "" }]);
verif(true, "unifyVenues: an event without venue does not crash");

for (const m of ok) console.log("✓ " + m);
for (const m of failures) console.log("✗ " + m);
console.log(failures.length ? `\n✗ normalize tests: ${failures.length} failure(s)` : `\n✓ normalize tests: ${ok.length} passed`);
process.exit(failures.length ? 1 : 0);
