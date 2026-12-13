#!/usr/bin/env node
// Edge cases of the pure functions: dates (Paris time, year rollover), text, geo, iCalendar.
// Run with: node tests/edges.mjs
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);

const dates = require("../src/lib/dates.js");
const geo = require("../src/lib/geo.js");
const text = require("../src/lib/text.js");
const { parseIcal, icalDate } = require("../src/lib/ical.js");

const failures = [], ok = [];
const verif = (cond, msg) => ((cond ? ok : failures).push(msg), cond);
const eq = (a, b, msg) => verif(JSON.stringify(a) === JSON.stringify(b), `${msg} (got ${JSON.stringify(a)})`);

// dates: Paris wall-clock time
eq(dates.toLocal("2026-07-01T12:00:00Z"), "2026-07-01T14:00", "summer time is UTC+2");
eq(dates.toLocal("2026-01-01T12:00:00Z"), "2026-01-01T13:00", "winter time is UTC+1");
eq(dates.toLocal("2026-12-31T23:30:00Z"), "2027-01-01T00:30", "toLocal rolls over the year");
verif(!/T24:/.test(dates.toLocal("2026-06-30T22:00:00Z")), "midnight is never written T24:");
eq(dates.toLocal("not a date"), null, "toLocal of garbage is null");
verif(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(dates.nowLocal()), "nowLocal has the YYYY-MM-DDTHH:mm shape");
verif(dates.nowLocal().startsWith(dates.today()), "today() is the date part of nowLocal()");

// dates: arithmetic
eq(dates.addDays("2026-12-31", 1), "2027-01-01", "addDays crosses the year end");
eq(dates.addDays("2026-03-01", -1), "2026-02-28", "addDays goes back across February");
eq(dates.addDays("2028-02-28", 1), "2028-02-29", "addDays knows leap years");
eq(dates.addDays("2026-10-25T20:00", 0), "2026-10-25", "addDays accepts a date-time and ignores the time");
eq(dates.addDays("2026-10-24", 2), "2026-10-26", "addDays is stable across the autumn clock change");

// dates: French dates and times
eq(dates.parseFrDate("Samedi 10 octobre 2026"), "2026-10-10", "weekday + full date");
eq(dates.parseFrDate("1er mars 2027"), "2027-03-01", "'1er' is read as day 1");
eq(dates.parseFrDate("5 février 2026"), "2026-02-05", "accents are ignored");
eq(dates.parseFrDate("12 sept. 2026"), "2026-09-12", "abbreviated month with a dot");
eq(dates.parseFrDate("31 xyz 2026"), null, "unknown month gives null");
eq(dates.parseFrDate("bientôt"), null, "text without a date gives null");
eq(dates.parseFrDate(""), null, "empty text gives null");
eq(dates.parseFrDate("3 mai", { defaultYear: 2030 }), "2030-05-03", "defaultYear is used without a year");
{
  const t = dates.today(), y = +t.slice(0, 4);
  const past = dates.parseFrDate("1 janvier");
  verif(past >= dates.addDays(t, -60), "a date without a year is never more than two months in the past");
  verif(past.startsWith(String(y)) || past.startsWith(String(y + 1)), "a date without a year lands this year or next");
}
eq(dates.parseFrTime("à 9h"), "09:00", "single-digit hour is padded");
eq(dates.parseFrTime("19h05"), "19:05", "hour and minutes");
eq(dates.parseFrTime("0:15"), "00:15", "after midnight with a colon");
eq(dates.parseFrTime("sans heure"), null, "no time gives null");
eq(dates.parseFrTime(null), null, "null gives null");
eq(dates.parseFrTime("24h00"), null, "24h is refused");

// dates: seasons start in August
eq(dates.seasonYear(8, 2026), 2026, "August belongs to the starting year");
eq(dates.seasonYear(7, 2026), 2027, "July belongs to the next year");
eq(dates.seasonYear(12, 2026), 2026, "December belongs to the starting year");
eq(dates.seasonYear(1, 2026), 2027, "January belongs to the next year");

// text
eq(text.clean(null), "", "clean(null) is empty");
eq(text.clean("<ul><li>A</li><li>B</li></ul>"), "A B", "list items are separated by a space");
eq(text.clean("a &amp; b &lt;c&gt;"), "a & b <c>", "entities are decoded");
eq(text.truncate(null), "", "truncate(null) is empty");
verif(text.truncate("x".repeat(500)).length <= 421, "truncate caps long text near the default length");
eq(text.truncate("abc def", 7), "abc def", "truncate keeps text of exactly the limit");
eq(text.absolute("//cdn.example.com/a.png", "https://example.com"), "https://cdn.example.com/a.png", "protocol-relative URL");
eq(text.absolute("a.png", "https://example.com/dir/page"), "https://example.com/dir/a.png", "relative to the page directory");
eq(text.absolute(null, "https://example.com"), null, "absolute(null) is null");
{
  const page = (j) => `<html><script type="application/ld+json">${j}</script></html>`;
  const names = (html) => text.jsonLd(html, "Event").map((e) => e.name);
  eq(names(page('{"@graph":[{"@type":"Event","name":"A"},{"@type":"Person"}]}')), ["A"], "jsonLd finds an Event inside @graph");
  eq(names(page('[{"@type":["Thing","Event"],"name":"B"}]')), ["B"], "jsonLd reads an array of types");
  eq(names(page('{"@type":"schema:Event","name":"C"}')), ["C"], "jsonLd accepts a prefixed type");
  eq(names(page("{broken")), [], "invalid JSON-LD is ignored without throwing");
  eq(names(""), [], "empty page gives no result");
  eq(names(null), [], "null page gives no result");
}

// geo
{
  const a = { lat: 47, lng: 5 }, b = { lat: 48, lng: 6 };
  verif(Math.abs(geo.distance(a, b) - geo.distance(b, a)) < 1e-6, "distance is symmetric");
  const d = geo.distance(geo.DIJON, { lat: 48.8566, lng: 2.3522 }); // Paris
  verif(d > 250000 && d < 270000, `Dijon-Paris is about 260 km, got ${Math.round(d / 1000)} km`);
}

// iCalendar
{
  const ics = [
    "BEGIN:VCALENDAR", "BEGIN:VEVENT", "SUMMARY:Concert\\, jazz", "DESCRIPTION:ligne un\\nligne",
    " deux", "DTSTART;TZID=Europe/Paris:20261010T203000", "END:VEVENT",
    "BEGIN:VEVENT", "SUMMARY:Second", "END:VEVENT", "END:VCALENDAR",
  ].join("\r\n");
  const ev = parseIcal(ics);
  eq(ev.length, 2, "two events are read");
  eq(ev[0].SUMMARY, "Concert, jazz", "escaped commas are restored");
  verif(ev[0].DESCRIPTION.includes("ligne un") && ev[0].DESCRIPTION.includes("deux"), "folded lines are joined");
  verif("DTSTART" in ev[0], "property parameters are dropped from the key");
  eq(parseIcal("").length, 0, "empty calendar gives no event");
  eq(parseIcal("SUMMARY:outside\nEND:VEVENT").length, 0, "properties outside a VEVENT are ignored");
  eq(parseIcal("BEGIN:VEVENT\nSUMMARY:open").length, 0, "an unclosed VEVENT is dropped");
  eq(icalDate("20261010T203000"), "2026-10-10T20:30", "local date-time");
  eq(icalDate("20261010"), "2026-10-10", "date only");
  eq(icalDate("20261010T180000Z"), "2026-10-10T20:00", "UTC date-time is converted to Paris time");
}

for (const m of ok) console.log("✓ " + m);
for (const m of failures) console.log("✗ " + m);
console.log(failures.length ? `\n✗ edge cases: ${failures.length} failure(s)` : `\n✓ edge cases: ${ok.length} passed`);
process.exit(failures.length ? 1 : 0);
