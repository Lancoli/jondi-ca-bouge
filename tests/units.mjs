#!/usr/bin/env node
// Unit tests for pure functions in src/lib/*.
// Run with: node tests/units.mjs
// Exit code 1 on first failure.

import { createRequire } from "node:module";
const require = createRequire(import.meta.url);

const dates = require("../src/lib/dates.js");
const geo = require("../src/lib/geo.js");
const text = require("../src/lib/text.js");

const failures = [], ok = [];
const verif = (cond, msg) => {
  (cond ? ok : failures).push(msg);
  return cond;
};

// dates.js tests
verif(dates.pad(5) === "05", "pad(5) should be '05'");
verif(dates.pad(12) === "12", "pad(12) should be '12'");

verif(dates.strip("été") === "ete", "strip('été') should be 'ete'");
verif(dates.strip("Décembre") === "decembre", "strip('Décembre') should be 'decembre'");

verif(dates.monthNumber("janvier") === 1, "monthNumber('janvier') should be 1");
verif(dates.monthNumber("janv") === 1, "monthNumber('janv') should be 1");
verif(dates.monthNumber("déc") === 12, "monthNumber('déc') should be 12");
verif(dates.monthNumber("unknown") === null, "monthNumber('unknown') should be null");

verif(dates.addDays("2026-01-15", 5) === "2026-01-20", "addDays('2026-01-15', 5) should be '2026-01-20'");
verif(dates.addDays("2026-01-30", 5) === "2026-02-04", "addDays('2026-01-30', 5) should be '2026-02-04'");

const parsed1 = dates.parseFrDate("10 octobre 2026", {});
verif(parsed1 === "2026-10-10", `parseFrDate('10 octobre 2026') should be '2026-10-10', got '${parsed1}'`);

const parsed2 = dates.parseFrDate("1er mars 2027", {});
verif(parsed2 === "2027-03-01", `parseFrDate('1er mars 2027') should be '2027-03-01', got '${parsed2}'`);

const parsed3 = dates.parseFrDate("15 déc.", { defaultYear: 2025 });
verif(parsed3 === "2025-12-15", `parseFrDate('15 déc.', {defaultYear: 2025}) should be '2025-12-15', got '${parsed3}'`);

verif(dates.parseFrTime("14h30") === "14:30", "parseFrTime('14h30') should be '14:30'");
verif(dates.parseFrTime("14 h") === "14:00", "parseFrTime('14 h') should be '14:00'");
verif(dates.parseFrTime("20:45") === "20:45", "parseFrTime('20:45') should be '20:45'");
verif(dates.parseFrTime("25h30") === null, "parseFrTime('25h30') should be null");

const local = dates.toLocal("2026-01-15T10:30:00Z");
verif(local && local.startsWith("2026-01-15T"), `toLocal should convert UTC to local time, got '${local}'`);

verif(typeof dates.today() === "string" && /^\d{4}-\d{2}-\d{2}$/.test(dates.today()), "today() should return YYYY-MM-DD");

verif(dates.seasonYear(9, 2026) === 2026, "seasonYear(9, 2026) should be 2026");
verif(dates.seasonYear(3, 2026) === 2027, "seasonYear(3, 2026) should be 2027");

const currentSeason = dates.currentSeasonStart();
verif(typeof currentSeason === "number" && currentSeason > 2020 && currentSeason < 2100, `currentSeasonStart() should be a reasonable year, got ${currentSeason}`);

// geo.js tests
verif(geo.DIJON.lat === 47.322 && geo.DIJON.lng === 5.0415, "DIJON coordinates should be correct");

const dist1 = geo.distance({ lat: 47.322, lng: 5.0415 }, { lat: 47.322, lng: 5.0415 });
verif(dist1 === 0, `distance between same point should be 0, got ${dist1}`);

const dist2 = geo.distance({ lat: 47.322, lng: 5.0415 }, { lat: 47.323, lng: 5.0415 });
verif(dist2 > 100 && dist2 < 120, `distance between close points should be ~111m, got ${dist2}m`);

const dist3 = geo.distance({ lat: 47.322, lng: 5.0415 }, { lat: 48.322, lng: 5.0415 });
verif(dist3 > 110000 && dist3 < 112000, `distance 1 degree lat should be ~111km, got ${dist3}m`);

// text.js tests
verif(text.clean("") === "", "clean('') should be ''");
verif(text.clean("<p>Hello</p>") === "Hello", "clean('<p>Hello</p>') should be 'Hello'");
verif(text.clean("<p>Hello</p><p>World</p>") === "Hello World", "clean with multiple paragraphs should add spaces");
verif(text.clean("Hello&nbsp;&nbsp;World") === "Hello World", "clean should decode entities and collapse spaces");
verif(text.clean("<div>A<br>B</div>") === "A B", "clean should replace br with space");

verif(text.truncate("Hello", 10) === "Hello", "truncate short string should not change");
verif(text.truncate("Hello World", 8).endsWith("…"), "truncate long string should add ellipsis");
verif(text.truncate("Hello World", 8) === "Hello…", "truncate should break at word boundary");

verif(text.absolute("/path", "https://example.com") === "https://example.com/path", "absolute should resolve relative URL");
verif(text.absolute("https://other.com/path", "https://example.com") === "https://other.com/path", "absolute should keep absolute URL");
verif(text.absolute("", "https://example.com") === null, "absolute with empty URL should return null");
verif(text.absolute("invalid url", null) === null, "absolute with invalid base should return null");

const html = `
  <script type="application/ld+json">
    {"@type": "Event", "name": "Concert"}
  </script>
  <script type="application/ld+json">
    {"@type": "Person", "name": "John"}
  </script>
`;
const events = text.jsonLd(html, "Event");
verif(events.length === 1 && events[0].name === "Concert", `jsonLd should extract Event objects, got ${JSON.stringify(events)}`);

const persons = text.jsonLd(html, "Person");
verif(persons.length === 1 && persons[0].name === "John", `jsonLd should extract Person objects, got ${JSON.stringify(persons)}`);

const none = text.jsonLd(html, "Article");
verif(none.length === 0, "jsonLd with non-matching type should return empty array");

// Finish
for (const m of ok) console.log("✓ " + m);
for (const m of failures) console.log("✗ " + m);
console.log(failures.length ? `\n✗ unit tests: ${failures.length} failure(s)` : `\n✓ unit tests: ${ok.length} passed`);
process.exit(failures.length ? 1 : 0);
