#!/usr/bin/env node
// End-to-end scenario of the critical path (declared as "test" in jalons.json):
//   home → "Ce week-end" (and "Ce soir" when it is still before 18 h) → an event sheet with its image and its
//   "À propos" → trip block only for a precise place, never for an imprecise one.
// Starts its own server on a free port with the cached agenda (JCB_NO_REFRESH=1: no run on the sources),
// drives Edge through Playwright (playwright-core installed in ../Hal), then stops the server.
//   node tests/e2e.mjs                 own server
//   node tests/e2e.mjs --url http://…  an already running server
// Exit code 1 on the first failed step; also fails on any JS error or CSP violation.
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const APP = join(dirname(fileURLToPath(import.meta.url)), "..");
const arg = (n) => { const i = process.argv.indexOf("--" + n); return i > 0 ? process.argv[i + 1] : null; };

let chromium;
try { ({ chromium } = createRequire(join(APP, "..", "Hal", "package.json"))("playwright-core")); }
catch { console.log("✗ playwright-core not found (npm i in ../Hal)"); process.exit(1); }

const freePort = () => new Promise((ok) => { const s = createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });

let server = null;
let base = arg("url");
if (!base) {
  const port = await freePort();
  server = spawn(process.execPath, [join(APP, "server.js")], { cwd: APP, env: { ...process.env, PORT: String(port), JCB_NO_REFRESH: "1" }, stdio: "ignore", windowsHide: true });
  base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 160; i++) {
    const r = await fetch(base + "/health").catch(() => null);
    if (r?.ok) break;
    await new Promise((ok) => setTimeout(ok, 250));
  }
}
base = base.replace(/\/$/, "");

const steps = [];
let browser;
function stop(code, msg) {
  console.log(msg);
  browser?.close().catch(() => {});
  server?.kill();
  process.exit(code);
}
const step = (cond, msg) => { if (!cond) stop(1, `✗ ${msg}`); steps.push(msg); console.log(`  ✓ ${msg}`); };

try {
  browser = await chromium.launch({ channel: "msedge", headless: true });
  const ctx = await browser.newContext({ viewport: { width: 375, height: 800 }, isMobile: true, hasTouch: true, locale: "fr-FR", timezoneId: "Europe/Paris" });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  await page.addInitScript(() => document.addEventListener("securitypolicyviolation", (e) => console.error(`CSP: ${e.violatedDirective} ${e.blockedURI}`)));
  // outside hosts stay out (the scenario tests the app, not the network): images get a 1 px stand-in
  // (the app drops an image that fails), everything else is refused
  const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");
  await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) =>
    r.request().resourceType() === "image" ? r.fulfill({ status: 200, contentType: "image/png", body: PIXEL, headers: { "Access-Control-Allow-Origin": "*" } }) : r.abort());

  // 1. home
  const res = await page.goto(base + "/", { waitUntil: "domcontentloaded" });
  step(res.status() === 200, "home answers 200");
  await page.waitForFunction(() => window.JCB?.state.events.length > 0, null, { timeout: 15000 });
  const n = await page.evaluate(() => window.JCB.state.events.length);
  step(n > 0, `agenda loaded (${n} events)`);

  await page.locator('#exJumps [data-range="we"]').waitFor({ timeout: 15000 }); // the map part loads after the agenda
  step(await page.evaluate(() => !!window.L && !!window.JCBExplore), "the map loads after the agenda");

  // 2. "Ce soir" when the day still has an evening, then "Ce week-end": at most one click from the home
  const tonight = page.locator("#exJumps .jump", { hasText: /^Ce soir$/ });
  if (await tonight.count()) {
    await tonight.click();
    step(/soir/i.test(await page.locator("#exTitle").textContent()), "« Ce soir » moves the map to the evening");
  }
  await page.locator('#exJumps [data-range="we"]').click();
  await page.waitForFunction(() => document.body.dataset.mode === "list");
  const cards = page.locator("#agenda [data-id]");
  await cards.first().waitFor({ timeout: 5000 });
  step((await cards.count()) > 0, `« Ce week-end » opens the list with ${await cards.count()} entries`);

  // 3. an event sheet with an image and an "À propos" (full description fetched after opening)
  const pickId = await page.evaluate(() => {
    const shown = new Set([...document.querySelectorAll("#agenda [data-id]")].map((el) => el.dataset.id));
    const e = window.JCB.state.events.find((x) => shown.has(x.id) && x.image && (x.description || "").length > 40)
      || window.JCB.state.events.find((x) => x.image && (x.description || "").length > 40);
    return e?.id || null;
  });
  step(!!pickId, "an event with an image and a description exists");
  await page.evaluate((id) => { const b = document.querySelector(`#agenda [data-id="${id}"]`) || document.querySelector(`[data-id="${id}"]`); if (b) b.click(); }, pickId);
  if (!(await page.locator("#eventSheet[open]").count())) {
    // the event is not on screen for the weekend: open it from the search, as a visitor would
    await page.fill("#search", await page.evaluate((id) => window.JCB.state.events.find((x) => x.id === id).title, pickId));
    await page.locator(`#agenda [data-id="${pickId}"]`).first().click();
  }
  await page.locator("#eventSheet[open]").waitFor({ timeout: 5000 });
  step(await page.locator("#eventSheet .modal__hero img").count() === 1, "the sheet shows the event image");
  const full = await (await fetch(`${base}/api/event?id=${encodeURIComponent(pickId)}`)).json();
  await page.waitForFunction((want) => (document.querySelector("#aboutBox")?.textContent || "").replace(/\s+/g, "").length >= want, full.description.replace(/\s+/g, "").length * 0.9, { timeout: 5000 });
  step(true, "the « À propos » shows the full description");
  await page.keyboard.press("Escape");

  // 4. trip: only for a precise place (events taken from the list on screen, search cleared)
  await page.fill("#search", "");
  await page.locator("#agenda [data-id]").first().waitFor({ timeout: 5000 });
  const ids = await page.evaluate(() => {
    const shown = new Set([...document.querySelectorAll("#agenda [data-id]")].map((el) => el.dataset.id));
    const list = window.JCB.state.events.filter((e) => shown.has(e.id));
    return { precise: list.find((e) => e.precise && e.lat != null)?.id, vague: list.find((e) => !e.precise)?.id };
  });
  const open = async (id) => {
    await page.locator(`#agenda [data-id="${id}"]`).first().click();
    await page.locator("#eventSheet[open]").waitFor({ timeout: 5000 });
  };
  step(!!ids.precise, "the list holds an event at a precise place");
  await open(ids.precise);
  step(await page.locator("#eventSheet #trip").count() === 1 && await page.locator("#eventSheet .act--main", { hasText: "Itinéraire" }).count() === 1, "a precise place offers the trip and the route");
  await page.keyboard.press("Escape");
  if (ids.vague) {
    await open(ids.vague);
    step(await page.locator("#eventSheet #trip").count() === 0 && await page.locator("#eventSheet a", { hasText: "Itinéraire" }).count() === 0, "an imprecise place offers no trip and no route");
    await page.keyboard.press("Escape");
  } else console.log("  · no imprecise place on screen this weekend: rule not exercised");

  // 5. no JS error, no CSP violation (outside hosts are blocked on purpose: their aborts are not errors)
  const real = errors.filter((e) => !/net::ERR_FAILED|ERR_BLOCKED|Failed to load resource/i.test(e));
  step(real.length === 0, real.length ? `errors: ${real.slice(0, 3).join(" | ")}` : "no JS error, no CSP violation");
  stop(0, `✓ e2e: ${steps.length} steps passed`);
} catch (err) {
  stop(1, `✗ e2e: ${String(err.message || err).split("\n")[0].slice(0, 200)}`);
}
