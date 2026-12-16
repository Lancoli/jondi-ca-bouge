# Jondi ça bouge — app rules

Every event in Dijon, filtered, with the Divia trip (see [README.md](README.md): sources, API, cache).
Shared rules: [../CLAUDE.md](../CLAUDE.md). Notes: [docs/NOTES.md](docs/NOTES.md) · sources: [docs/PROVIDERS.md](docs/PROVIDERS.md).

## Own rules

- **No route to an imprecise place**: an event without reliable coordinates has neither a "y aller" button nor
  a pin (rule shared with HAL's map).
- **Dark purple theme** (mock-up of 12/10); activities are **classified** (categories, axes), never a raw list.
- **The app brings traffic to the sources**, it does not replace them: always the link to the source.
- Runs on the sources are limited (every 3 h = 8 a day, `REFRESH_EVERY` in `server.js`; the venue directory once a
  week): do not add more runs on the sources.
- **Languages**: code, comments, docs and the API (`/api/trips`, mode ids, fields) in English. The interface is
  French (local audience), texts in `i18n/` (`fr.json` default, `en.json`, same keys): static texts of `index.html` (`data-i18n`) and the texts built by
  `app.js` / `explore.js` (section `js`, read with `window.jcbI18n.t`, see `public/js/i18n.js`); the 404 page too. Keys stored on visitors' devices
  (`jcb:v1`, `prefs.car.conso` / `prix`) are kept as they are.

## Check

`npm start` then http://localhost:4021 · `npm test` (units, edges, normalize, geocode, i18n, SEO, trips, infra, enrich, API, sources, links, smoke) · `npm run test:e2e` · `lancer ci` (image, health) · `node tools/jalons.mjs jondi_ca_boouge` (root).
