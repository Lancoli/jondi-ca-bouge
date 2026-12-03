#!/usr/bin/env node
// Infra checks: every script parses, pmap keeps order and limits concurrency, the disk cache honours its lifetime.
// Run with: node tests/infra.mjs
import { createRequire } from "node:module";
import { readdirSync, readFileSync, statSync, mkdtempSync, rmSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const failures = [];
const verif = (cond, msg) => { if (!cond) failures.push(msg); };

// 1. Syntax of every script (server, src, browser scripts, service worker, tests)
function scripts(dir) {
  const out = [];
  for (const f of readdirSync(dir)) {
    if (f === "node_modules" || f === "vendor" || f === "retours") continue;
    const p = join(dir, f);
    if (statSync(p).isDirectory()) out.push(...scripts(p));
    else if (/\.(js|mjs)$/.test(f)) out.push(p);
  }
  return out;
}
const files = [join(ROOT, "server.js"), ...["src", "public", "tests", "scripts"].filter((d) => existsSync(join(ROOT, d))).flatMap((d) => scripts(join(ROOT, d)))];
for (const f of files) {
  const r = spawnSync(process.execPath, ["--check", f], { encoding: "utf8" });
  verif(r.status === 0, `syntax error in ${f.slice(ROOT.length + 1)}: ${(r.stderr || "").split("\n")[0]}`);
}

// 2. pmap: order kept, failures become null, concurrency bounded
const { pmap } = require("../src/lib/http.js");
let running = 0, peak = 0;
const res = await pmap([1, 2, 3, 4, 5, 6], 2, async (n) => {
  running++; peak = Math.max(peak, running);
  await new Promise((r) => setTimeout(r, 10));
  running--;
  if (n === 4) throw new Error("boom");
  return n * 10;
});
verif(JSON.stringify(res) === JSON.stringify([10, 20, 30, null, 50, 60]), `pmap keeps order and nulls failures (got ${JSON.stringify(res)})`);
verif(peak <= 2, `pmap respects the limit (peak ${peak})`);
verif((await pmap([], 3, async (x) => x)).length === 0, "pmap on an empty list");

// 3. openCache: set/get, expiry, save + reload (isolated copy of the module, temp data dir)
const tmp = mkdtempSync(join(tmpdir(), "jcb-cache-"));
try {
  const src = readFileSync(join(ROOT, "src", "lib", "cache.js"), "utf8")
    .replace(/const DATA_DIR = .*;/, `const DATA_DIR = ${JSON.stringify(tmp)};`);
  const mod = { exports: {} };
  new Function("module", "exports", "require", "__dirname", src)(mod, mod.exports, require, tmp);
  const { openCache } = mod.exports;
  const c = openCache("t");
  verif(c.get("a") === undefined, "cache: unknown key is undefined");
  c.set("a", { x: 1 });
  c.set("old", 1, 1);
  verif(JSON.stringify(c.get("a")) === '{"x":1}', "cache: get returns what was set");
  const realNow = Date.now;
  Date.now = () => realNow() + 5000;
  verif(c.get("old") === undefined, "cache: expired entry is not returned");
  verif(c.get("a") !== undefined, "cache: entry without ttl never expires");
  c.save();
  Date.now = realNow;
  const again = openCache("t");
  verif(JSON.stringify(again.get("a")) === '{"x":1}', "cache: reloaded from disk");
  verif(!("old" in JSON.parse(readFileSync(join(tmp, "t.json"), "utf8"))), "cache: save purges expired entries");
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

if (failures.length) { console.error(failures.map((m) => `✗ ${m}`).join("\n")); process.exit(1); }
console.log(`✓ infra ok: ${files.length} scripts parse, pmap and cache behave`);
