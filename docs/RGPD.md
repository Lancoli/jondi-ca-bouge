# Personal data (RGPD)

Jondi ça bouge has no account, no cookie and no advertising tracker. What follows is everything the app
touches that could identify a visitor, where it lives and how to erase it. Visitor page:
[public/confidentialite.html](../public/confidentialite.html) (linked from the footer and from the start-point form).

| Data | Where it is kept | Why | How long | Erasure |
|---|---|---|---|---|
| Tastes, filters, wish list, notebook (events attended), saved places (home, other start points), car consumption/price (`jcb:v1`) | the visitor's browser only (`localStorage`) | keep preferences between visits | until the visitor clears it | clear the site data in the browser (tastes alone: the reset button of the tastes panel) |
| Start point for a trip (address typed or GPS position) | sent to our server for the request only, never stored server side | compute the trip | the time of the request | nothing stored |
| Address search text | forwarded to Base Adresse Nationale (data.geopf.fr) / Nominatim | suggest addresses | not kept by us | nothing stored |
| Trip endpoints | forwarded to Divia open data (computed on our server) and Valhalla (openstreetmap.de) for walk/bike/car | trip times | not kept by us | nothing stored |
| IP address of the visitor | map tiles (tile.openstreetmap.org) and event images are loaded from their hosts; images use `referrerpolicy="no-referrer"` | display the map and pictures | per those hosts' policies | — |
| Feedback (feedback widget): text, page, device type, browser name | Supabase (the owner's project) | fix what visitors report | until handled | ask the owner: the row is deleted |
| Audience (Umami, when its site id is set) | Umami Cloud, no cookie, aggregate counts | count visits | per Umami | Do Not Track is honoured: nothing is loaded |

## Rules

- **No third-party tracker**: no Google Analytics, Tag Manager, Meta pixel, Hotjar, Clarity, Google Fonts (the
  font is served by the app), YouTube embed. `tools/jalons.mjs` checks it (`rgpd`).
- The audience loader (`public/js/audience.js`) stays off while no site id is filled in, and off for any visitor
  who sends Do Not Track.
- The server logs nothing about visitors (no access log written by `server.js`).

## Right to erasure

Everything personal sits in the visitor's browser: clearing the site data deletes it.
For a feedback message, the owner deletes the row in Supabase on request.
