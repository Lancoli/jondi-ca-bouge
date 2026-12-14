#!/usr/bin/env node
// Runs all test suites for Jondi ça bouge.
// Run with: node tests/all.mjs
// Exit code 1 if any test fails.

import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ICI = dirname(fileURLToPath(import.meta.url));

const tests = [
  { name: "Unit tests", script: join(ICI, "units.mjs") },
  { name: "Unit tests (categories, costs, ical)", script: join(ICI, "units-more.mjs") },
  { name: "Edge cases (dates, text, geo, ical)", script: join(ICI, "edges.mjs") },
  { name: "Unit tests (normalize: shape, dedupe, finalize, venues)", script: join(ICI, "normalize.mjs") },
  { name: "Geocoding (slug, gazetteer lookup)", script: join(ICI, "geocode.mjs") },
  { name: "i18n dictionaries (fr/en parity, HTML keys)", script: join(ICI, "i18n.mjs") },
  { name: "SEO basics (title, description, h1, og, alt)", script: join(ICI, "seo.mjs") },
  { name: "Trips (valhalla, compare) and i18n helper", script: join(ICI, "trips.mjs") },
  { name: "Infra (script syntax, pmap, disk cache)", script: join(ICI, "infra.mjs") },
  { name: "Enrichment (detail pages) and PWA manifest", script: join(ICI, "enrich.mjs") },
  { name: "HTTP API (health, validation, 404, ETag, headers)", script: join(ICI, "api.mjs") },
  { name: "Source registry (contract, unique ids, cached agenda shape)", script: join(ICI, "sources.mjs") },
  { name: "Link checks", script: join(ICI, "links.mjs") },
  { name: "Smoke test", script: join(ICI, "smoke.mjs"), needsServer: true },
];

let failed = 0;

async function run(test) {
  return new Promise((resolve) => {
    console.log(`\n${"=".repeat(60)}\n${test.name}\n${"=".repeat(60)}`);

    if (test.needsServer) {
      console.log("⚠ Requires server running on http://localhost:4021");
    }

    const proc = spawn("node", [test.script], { stdio: "inherit" });

    proc.on("close", (code) => {
      if (code !== 0) {
        failed++;
        console.log(`\n✗ ${test.name} failed (exit code ${code})`);
      } else {
        console.log(`\n✓ ${test.name} passed`);
      }
      resolve();
    });
  });
}

async function main() {
  for (const test of tests) {
    await run(test);
  }

  console.log(`\n${"=".repeat(60)}\nSummary\n${"=".repeat(60)}`);
  if (failed === 0) {
    console.log(`✓ All ${tests.length} test suite(s) passed`);
    process.exit(0);
  } else {
    console.log(`✗ ${failed} of ${tests.length} test suite(s) failed`);
    process.exit(1);
  }
}

main();
