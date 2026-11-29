#!/usr/bin/env node
// Unit tests for categories, trip costs and the iCalendar parser (pure functions).
// Run with: node tests/units-more.mjs
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);

const { categorize, facets, CATEGORIES } = require("../src/categories.js");
const { estimateCosts } = require("../src/trips/costs.js");
const { parseIcal, icalDate } = require("../src/lib/ical.js");

const failures = [], ok = [];
const verif = (cond, msg) => ((cond ? ok : failures).push(msg), cond);
const eq = (a, b, msg) => verif(JSON.stringify(a) === JSON.stringify(b), `${msg} (got ${JSON.stringify(a)})`);

// categories: the public list is well formed
verif(new Set(CATEGORIES.map((c) => c.id)).size === CATEGORIES.length, "category ids are unique");
verif(CATEGORIES.every((c) => c.id && c.label && ["theme", "format", "public"].includes(c.kind)), "every category has id, label, kind");
verif(CATEGORIES.every((c) => ["pink", "yellow", "green"].includes(c.axis)), "every category has a brand axis");
verif(CATEGORIES.some((c) => c.id === "autre"), "the 'autre' catch-all exists");

// categorize
verif(categorize({ title: "Concert de jazz" }).includes("musique"), "a jazz concert is music");
verif(categorize({ title: "Visite guidée du Palais des Ducs" }).includes("visite"), "a guided visit is a visit");
eq(categorize({ title: "xyzzy" }), ["autre"], "unknown title falls back to 'autre'");
eq(categorize({ title: "xyzzy", fallback: "expo" }), ["expo"], "unknown title uses the given fallback");
verif(categorize({ title: "Concert rock et jazz et théâtre et danse" }).filter((id) => ["musique", "spectacle"].includes(id)).length <= 2, "at most two themes");
verif(categorize({ title: "Atelier poterie pour enfants" }).includes("famille"), "children are detected as a public");
verif(!categorize({ title: "Fête de la science" }).includes("fete"), "'Fête de la science' is not a party");

// facets
eq(facets({ title: "Spectacle dès 6 ans" }).ageMin, 6, "facets: age minimum");
eq(facets({ description: "Inscription obligatoire" }).booking, true, "facets: booking");
eq(facets({ price: "Prix libre" }).priceLibre, true, "facets: free price");
eq(facets({ title: "Concert annulé" }).status, "annule", "facets: status from the title");
eq(facets({ title: "Concert", description: "la salle est complète" }).status, undefined, "facets: status ignored in description");
eq(facets({ title: "Concert" }), {}, "facets: nothing to say gives {}");

// costs
const car = { mode: "car", meters: 10000 };
eq(estimateCosts(car, { vehicle: { consumption: 6, price: 2 } })[0]?.value, 1.2, "fuel cost: 10 km at 6 L/100 km and 2 €/L");
eq(estimateCosts(car, {}), [], "no profile gives no cost (no fake default)");
eq(estimateCosts(car, { vehicle: { consumption: 0, price: 2 } }), [], "zero consumption gives no cost");
eq(estimateCosts({ mode: "walk", meters: 1000 }, { vehicle: { consumption: 6, price: 2 } }), [], "walking has no fuel cost");

// ical
const ics = "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nSUMMARY:Concert\, soir\r\nDESCRIPTION:Ligne un\r\n  suite\r\nDTSTART;TZID=Europe/Paris:20261009T200000\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nSUMMARY:Deux\r\nEND:VEVENT\r\nEND:VCALENDAR";
const evs = parseIcal(ics);
eq(evs.length, 2, "ical: two events parsed");
eq(evs[0].SUMMARY, "Concert, soir", "ical: escaped comma");
eq(evs[0].DESCRIPTION, "Ligne un suite", "ical: folded line rejoined");
eq(evs[0].DTSTART, "20261009T200000", "ical: parameters stripped from key");
eq(parseIcal(""), [], "ical: empty input");
eq(icalDate("20261009"), "2026-10-09", "icalDate: day only");
eq(icalDate("20261009T200000"), "2026-10-09T20:00", "icalDate: local time");
eq(icalDate("20261009T180000Z"), "2026-10-09T20:00", "icalDate: UTC converted to Paris (summer)");
eq(icalDate("20261209T180000Z"), "2026-12-09T19:00", "icalDate: UTC converted to Paris (winter)");
eq(icalDate("nope"), null, "icalDate: invalid");

for (const m of ok) console.log("✓ " + m);
for (const m of failures) console.log("✗ " + m);
console.log(failures.length ? `\n✗ more unit tests: ${failures.length} failure(s)` : `\n✓ more unit tests: ${ok.length} passed`);
process.exit(failures.length ? 1 : 0);
