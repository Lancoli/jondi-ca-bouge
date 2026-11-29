# Operations

How Jondi ça bouge is watched, backed up and restored. Start: `npm start` (port `PORT`, default 4021).

## Monitoring

- **Probe**: `GET /health` (same answer on `/api/health`) answers 200 with the agenda freshness:
  `{ status, fresh, generatedAt, ageHours, events, sources: { total, answering }, refreshing, lastError }`.
  `fresh` is false when the last run on the sources is older than 26 h (runs every 3 h).
- **Watcher**: an uptime monitor (Uptime Kuma on the VPS, or UptimeRobot) polls `/health` every 5 minutes with a
  keyword check on `"fresh":true`; it warns the owner by e-mail when the page is down **or** the agenda is stale.
- **In the portfolio**: `lancer ci` checks the image and `/health`; `node tools/jalons.mjs jondi_ca_boouge` checks
  the probe on the running server.
- Errors of a run on the sources are kept in `lastError` and shown in the page status line.

## Backup

`data/` is outside git (agenda, event details, geocoding cache, venue leads). `npm run backup` writes a gzipped copy
of every `data/*.json` into `backups/<date>/` (or `BACKUP_DIR`), checks each file is valid JSON, and keeps the
14 latest. On the server, a daily cron runs it (`0 4 * * * cd /app && npm run backup`) with `BACKUP_DIR` on a
disk outside the container. The GTFS archive is not saved: it is downloaded again on start. To restore a copy, see below.

## Restore

1. Stop the server.
2. `npm run backup -- --restore backups/<date>`: each file is checked (valid JSON) then copied back into `data/`.
3. Start the server: it serves the restored agenda and refreshes it if it is older than 3 h.

Without any backup the app still recovers by itself: a first run on the sources rebuilds `data/` in about a minute.
