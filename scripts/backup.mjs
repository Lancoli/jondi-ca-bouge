// Backup of the data kept outside git (data/): the agenda, the event details, the geocoding cache
// and the venue leads. The GTFS archive is not copied: it is downloaded again on start.
// Usage: npm run backup                      -> BACKUP_DIR/<date>/ (default: backups/), keeps the 14 latest
//        npm run backup -- --restore <dir>   -> copies a backup back into data/ (stop the server first)
import { readdirSync, mkdirSync, readFileSync, writeFileSync, rmSync, existsSync, statSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync, gunzipSync } from "node:zlib";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DATA = join(ROOT, "data");
const DEST = resolve(process.env.BACKUP_DIR || join(ROOT, "backups"));
const KEEP = 14;

const args = process.argv.slice(2);
const at = args.indexOf("--restore");

if (at >= 0) {
  const from = resolve(args[at + 1] || "");
  if (!args[at + 1] || !existsSync(from)) {
    console.error("✗ give the backup folder: npm run backup -- --restore backups/<date>");
    process.exit(1);
  }
  mkdirSync(DATA, { recursive: true });
  const files = readdirSync(from).filter((f) => f.endsWith(".json.gz"));
  for (const f of files) {
    const text = gunzipSync(readFileSync(join(from, f)));
    JSON.parse(text); // refuse a damaged file rather than overwrite good data with it
    writeFileSync(join(DATA, f.replace(/\.gz$/, "")), text);
  }
  console.log(`✓ ${files.length} file(s) restored from ${from} into data/`);
} else {
  const files = existsSync(DATA) ? readdirSync(DATA).filter((f) => f.endsWith(".json")) : [];
  if (!files.length) {
    console.error("✗ nothing to back up in data/");
    process.exit(1);
  }
  const dir = join(DEST, new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19));
  mkdirSync(dir, { recursive: true });
  let bytes = 0;
  for (const f of files) {
    const text = readFileSync(join(DATA, f));
    JSON.parse(text); // a half-written file is not a backup
    const gz = gzipSync(text);
    writeFileSync(join(dir, f + ".gz"), gz);
    bytes += gz.length;
  }
  const old = readdirSync(DEST).filter((d) => statSync(join(DEST, d)).isDirectory()).sort().slice(0, -KEEP);
  for (const d of old) rmSync(join(DEST, d), { recursive: true, force: true });
  console.log(`✓ ${files.length} file(s), ${Math.round(bytes / 1024)} KB → ${dir}${old.length ? ` (${old.length} old backup(s) removed)` : ""}`);
}
