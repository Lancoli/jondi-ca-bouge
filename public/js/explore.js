/* global L */
// "Explore" mode: the map around you, what happens in the chosen slot, and a timeline
// you drag to see what comes next. Relies on the API exposed by app.js (window.JCB).
(() => {
  "use strict";
  const J = window.JCB;
  if (!J || !window.L) return;

  const $ = (sel) => document.querySelector(sel);
  // Interface texts: i18n/*.json, section "js" (see js/i18n.js).
  const I = window.jcbI18n;
  const tr = (key, vars) => I.t(`js.${key}`, vars);
  const dtf = (opts) => {
    const cache = {};
    return { format: (d) => (cache[I.locale()] ||= new Intl.DateTimeFormat(I.locale(), opts)).format(d) };
  };
  const DIJON = { lat: 47.322, lng: 5.0415 };
  const STEP = 30; // minutes per timeline notch
  const STEPS = 7 * 48; // seven days
  const WINDOW = 180; // show what is running or starts within 3 h after the cursor
  const BUCKET = 6; // notches grouped per histogram bar (3 h)

  const dayOf = (s) => s.slice(0, 10);
  const addMin = (wall, n) => new Date(Date.parse(`${wall.padEnd(16, "T00:00")}:00Z`) + n * 60000).toISOString().slice(0, 16);
  const minutes = (a, b) => (Date.parse(`${b}:00Z`) - Date.parse(`${a}:00Z`)) / 60000;
  const fmtDay = dtf({ weekday: "short", day: "numeric", timeZone: "UTC" });
  const fmtDayLong = dtf({ weekday: "long", timeZone: "UTC" });
  const asDate = (wall) => new Date(`${dayOf(wall)}T12:00:00Z`);
  const walk = (km) => Math.max(1, Math.round((km * 1.3 * 60) / 4.5));

  const ui = { mapQuiet: 0, listQuiet: 0, step: 0, expos: false, autoFit: true, active: null, items: [], base: null, lastCenter: null, onboardStep: 0, onboardDismissed: false };
  let map, pins, me, tiles;
  const markers = new Map();

  // ---------- Change log ----------
  function showLog(e) {
    const modal = document.createElement('dialog');
    modal.className = 'change-log-modal';
    const header = document.createElement('div');
    header.className = 'change-log-header';
    const h3 = document.createElement('h3');
    h3.textContent = tr("ex.history", { title: e.title });
    header.append(h3);
    const closeBtn = document.createElement('button');
    closeBtn.className = 'change-log-close';
    closeBtn.type = 'button';
    closeBtn.textContent = '×';
    closeBtn.setAttribute('aria-label', tr("sheet.close"));
    closeBtn.addEventListener('click', () => modal.close());
    header.append(closeBtn);
    modal.append(header);

    const history = [{ date: new Date().toISOString().split('T')[0], auteur: tr("ex.you"), action: tr("ex.created") }];

    const list = document.createElement('ul');
    list.className = 'change-log-list';
    history.forEach(({ date, auteur: author, action }) => {
      const li = document.createElement('li');
      li.className = 'change-log-item';
      const dateSpan = document.createElement('span');
      dateSpan.className = 'change-log-date slate';
      dateSpan.textContent = date;
      const authorSpan = document.createElement('strong');
      authorSpan.className = 'change-log-author';
      authorSpan.textContent = author;
      const actionSpan = document.createElement('span');
      actionSpan.className = 'change-log-action';
      actionSpan.textContent = action;
      li.append(dateSpan, authorSpan, actionSpan);
      list.append(li);
    });
    modal.append(list);

    document.body.append(modal);
    modal.showModal();
    modal.addEventListener('click', (e) => { if (e.target === modal) modal.close(); });
    modal.addEventListener('close', () => modal.remove());
  }

  // Start of the timeline: now, rounded down to the half hour.
  function base() {
    const now = J.nowParis();
    return `${now.slice(0, 14)}${+now.slice(14, 16) < 30 ? "00" : "30"}`;
  }
  const cursor = () => (ui.step === 0 ? J.nowParis() : addMin(ui.base, ui.step * STEP));

  function cursorLabel() {
    if (ui.step === 0) return tr("ex.now");
    const t = cursor();
    const today = dayOf(J.nowParis());
    const h = +t.slice(11, 13);
    const part = tr(`ex.part.${h < 6 ? "night" : h < 12 ? "morning" : h < 18 ? "afternoon" : "evening"}`);
    if (dayOf(t) === today) return tr(h < 6 ? "ex.thisNight" : h < 12 ? "ex.thisMorning" : h < 18 ? "ex.thisAfternoon" : "ex.thisEvening");
    if (dayOf(t) === dayOf(addMin(today, 1440))) return tr("ex.tomorrowPart", { part });
    const name = fmtDayLong.format(asDate(t));
    return tr("ex.dayPart", { day: `${name[0].toUpperCase()}${name.slice(1)}`, part });
  }

  // What is running or starts in the window after the cursor.
  function collect(t) {
    const until = addMin(t, WINDOW);
    const o = J.origin();
    const timed = [];
    const loose = [];
    for (const e of ui.pool) {
      if (e.period) {
        if (ui.expos && !e.permanent && e.period.start <= dayOf(t) && e.period.end >= dayOf(t)) loose.push({ e, kind: "period" });
        continue;
      }
      for (const occ of [{ start: e.start, end: e.end }, ...e.occurrences]) {
        if (occ.start.length <= 10) {
          if (occ.start === dayOf(t)) loose.push({ e, kind: "day", start: occ.start });
          continue;
        }
        const end = occ.end && occ.end > occ.start ? occ.end : addMin(occ.start, 120);
        // a "slot" longer than 16 h is an opening over several days, not a date
        if (minutes(occ.start, end) > 960) {
          if (ui.expos && occ.start < until && end > t) loose.push({ e, kind: "long" });
          continue;
        }
        if (occ.start < until && end > t) {
          timed.push({ e, kind: "timed", start: occ.start, end, live: occ.start <= t });
          break;
        }
      }
    }
    const dist = (x) => (o && x.e.precise && x.e.lat != null ? J.distance(o, x.e) : null);
    for (const x of [...timed, ...loose]) x.km = dist(x);
    timed.sort((a, b) => a.start.localeCompare(b.start) || (a.km ?? 99) - (b.km ?? 99));
    loose.sort((a, b) => (a.km ?? 99) - (b.km ?? 99));
    return [...timed, ...loose.slice(0, 12)];
  }

  function whenText(x, t) {
    if (x.kind === "period") return { text: tr("ex.until", { d: fmtDay.format(asDate(x.e.period.end)) }), live: false };
    if (x.kind === "day") return { text: tr("ex.allDay"), live: false };
    if (x.kind === "long") return { text: tr("ex.severalDays"), live: false };
    const now = ui.step === 0;
    if (x.live) return { text: now ? tr("ex.liveUntil", { h: J.hour(x.end) }) : tr("ex.startedAt", { h: J.hour(x.start) }), live: now };
    const m = Math.round(minutes(t, x.start));
    return { text: now && m < 60 ? tr("ex.inMin", { n: m }) : tr("ex.at", { h: J.hour(x.start) }), live: false };
  }

  // ---------- Map ----------
  const DARK = "invert(1) hue-rotate(180deg) brightness(.85) contrast(.9) saturate(.6)";
  // Tiles are darkened in a worker when the browser can (OffscreenCanvas), else on the main thread as before.
  let worker = null;
  const waiting = new Map();
  try {
    if (window.Worker && window.OffscreenCanvas && window.createImageBitmap) {
      worker = new Worker("js/tiles-worker.js");
      worker.onmessage = ({ data }) => {
        const job = waiting.get(data.id);
        if (!job) return;
        waiting.delete(data.id);
        if (data.error) return job.done(new Error(data.error), job.canvas);
        job.canvas.getContext("bitmaprenderer").transferFromImageBitmap(data.bitmap);
        if (!data.filtered) job.canvas.style.filter = DARK;
        job.done(null, job.canvas);
      };
      worker.onerror = () => { worker = null; };
    }
  } catch { worker = null; }
  let jobs = 0;
  const DarkTiles = L.TileLayer.extend({
    createTile(coords, done) {
      const size = this.getTileSize();
      const canvas = document.createElement("canvas");
      canvas.width = size.x;
      canvas.height = size.y;
      if (worker) {
        const id = ++jobs;
        waiting.set(id, { canvas, done });
        worker.postMessage({ id, url: this.getTileUrl(coords), w: size.x, h: size.y, filter: DARK });
        return canvas;
      }
      const img = new Image();
      img.crossOrigin = "anonymous"; // OSM tiles send CORS headers: the canvas stays readable
      img.onload = () => {
        const ctx = canvas.getContext("2d");
        if (typeof ctx.filter === "string") ctx.filter = DARK;
        else canvas.style.filter = DARK; // browsers without canvas filters: per tile, still cheaper than the pane
        ctx.drawImage(img, 0, 0, size.x, size.y);
        done(null, canvas);
      };
      img.onerror = (err) => done(err, canvas);
      img.src = this.getTileUrl(coords);
      return canvas;
    },
  });

  const osmCredit = () => `${tr("ex.mapCredit")} <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>`;
  function initMap() {
    map = L.map("map", { zoomControl: false, attributionControl: true, zoomSnap: 0.5 }).setView([DIJON.lat, DIJON.lng], 14);
    // OpenStreetMap base, no key, darkened once per tile in a canvas: a CSS filter on the whole pane was
    // recomputed at every frame (about 2 s of main thread on a phone). Canvas tiles are also not counted as LCP.
    // The layer is added once the agenda has framed the map (see render): tiles load once, at the right zoom.
    tiles = new DarkTiles("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: osmCredit(),
    });
    // language switch: redo the credit line
    document.addEventListener("jcb:lang", () => {
      const ctl = map.attributionControl, old = tiles.options.attribution;
      tiles.options.attribution = osmCredit();
      ctl.removeAttribution(old);
      ctl.addAttribution(tiles.options.attribution);
    });
    // tiles unreachable (offline, blocked): pins stay usable, a short note tells why the background is blank
    let tileErrors = 0;
    tiles.on("tileerror", () => { if (++tileErrors === 4) $("#explore").insertAdjacentHTML("beforeend", `<p class="map__down" role="status">${tr("ex.mapDown")}</p>`); });
    tiles.on("tileload", () => { tileErrors = 0; $("#explore .map__down")?.remove(); });
    setTimeout(() => tiles.addTo(map), 4000); // agenda slow or unreachable: show the map anyway
    L.control.zoom({ position: "topright" }).addTo(map);
    pins = L.layerGroup().addTo(map);
    me = L.layerGroup().addTo(map);
    // as soon as you move the map yourself, it stops reframing itself
    map.on("dragstart zoomstart", (ev) => {
      if (ev.originalEvent || ev.type === "dragstart") ui.autoFit = false;
      $("#exRecenter").hidden = ui.autoFit;
    });
    // Map -> carousel: when you move the map, the event closest to the visible centre
    // becomes the carousel's one.
    map.on("moveend", () => {
      if (Date.now() < ui.mapQuiet || ui.autoFit) return;
      const id = nearestToCentre();
      if (id && id !== ui.active) focusCard(id, false);
    });
  }

  function drawMe() {
    me.clearLayers();
    const o = J.origin();
    if (!o) return;
    // two walking circles: about 5 and 15 minutes on foot
    for (const [r, op] of [[1150, 0.05], [380, 0.09]]) L.circle([o.lat, o.lng], { radius: r, color: "#c80082", weight: 1, opacity: 0.35, fillColor: "#c80082", fillOpacity: op, interactive: false }).addTo(me);
    L.marker([o.lat, o.lng], { icon: L.divIcon({ className: "", html: '<span class="me"></span>', iconSize: [22, 22], iconAnchor: [11, 11] }), interactive: false, keyboard: false }).addTo(me);
  }

  function drawPins() {
    pins.clearLayers();
    markers.clear();
    const groups = new Map();
    for (const x of ui.items) {
      if (!x.e.precise || x.e.lat == null) continue;
      const key = `${x.e.lat.toFixed(4)},${x.e.lng.toFixed(4)}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(x);
    }
    for (const list of groups.values()) {
      const first = list[0];
      const live = list.some((x) => x.live && ui.step === 0);
      const label = list.length > 1 ? list.length : J.esc(J.cat(first.e.categories[0]).label[0]);
      const icon = L.divIcon({
        className: "pin-hit",
        html: `<span class="pin${live ? " is-live" : ""}" data-c="${J.hueOf(first.e)}"><b>${label}</b></span>`,
        iconSize: [38, 38],
        iconAnchor: [19, 19],
      });
      const marker = L.marker([first.e.lat, first.e.lng], { icon, title: list.map((x) => x.e.title).join(" · "), riseOnHover: true }).addTo(pins);
      // Named pin for screen readers (Leaflet only sets the title, which is not a reliable name).
      marker.getElement()?.setAttribute("aria-label", marker.options.title);
      let turn = 0;
      // several events at the same spot: each click moves to the next
      marker.on("click", () => focusCard(list[turn++ % list.length].e.id, true));
      for (const x of list) markers.set(x.e.id, marker);
    }
  }

  // Truly visible map area: below the buttons, above the bottom strip.
  function visibleZone() {
    const size = map.getSize();
    const bottom = size.y - $(".dock").offsetHeight;
    return { size, top: 56, bottom, centre: L.point(size.x / 2, (56 + bottom) / 2) };
  }

  function nearestToCentre() {
    const zone = visibleZone();
    let best = null;
    for (const x of ui.items) {
      const m = markers.get(x.e.id);
      if (!m) continue;
      const p = map.latLngToContainerPoint(m.getLatLng());
      if (p.x < 0 || p.x > zone.size.x || p.y < zone.top || p.y > zone.bottom) continue;
      const d = p.distanceTo(zone.centre);
      if (!best || d < best.d) best = { d, id: x.e.id };
    }
    return best?.id || null;
  }

  function fit() {
    if (!ui.autoFit) return;
    const o = J.origin();
    const points = [...new Set(markers.values())].map((m) => m.getLatLng());
    if (o) points.push(L.latLng(o.lat, o.lng));
    const dock = $(".dock").offsetHeight;
    if (!points.length) {
      const targetCenter = L.latLng(DIJON.lat, DIJON.lng);
      if (ui.lastCenter && ui.lastCenter.distanceTo(targetCenter) < 500 && Math.abs(map.getZoom() - 14) < 1) return;
      ui.lastCenter = targetCenter;
      ui.mapQuiet = Date.now() + 900;
      return map.setView([DIJON.lat, DIJON.lng], 14);
    }
    if (points.length === 1) {
      const targetCenter = points[0];
      if (ui.lastCenter && ui.lastCenter.distanceTo(targetCenter) < 500 && Math.abs(map.getZoom() - 15) < 1) return;
      ui.lastCenter = targetCenter;
      ui.mapQuiet = Date.now() + 900;
      return map.setView(points[0], 15);
    }
    // frame what is near first: beyond 6 km from the start, points no longer pull the framing
    const center = o ? L.latLng(o.lat, o.lng) : L.latLng(DIJON.lat, DIJON.lng);
    const near = points.filter((p) => p.distanceTo(center) < 6000);
    const bounds = L.latLngBounds(near.length > 1 ? near : points);
    const boundsCenter = bounds.getCenter();
    // only refit if the center has moved significantly (more than 500m) or if there's no previous center
    if (ui.lastCenter && ui.lastCenter.distanceTo(boundsCenter) < 500) return;
    ui.lastCenter = boundsCenter;
    ui.mapQuiet = Date.now() + 900;
    map.fitBounds(bounds, { paddingTopLeft: [36, 70], paddingBottomRight: [36, dock + 24], maxZoom: 16, animate: map.hasLayer(tiles) }); // first framing: no animation
  }

  function setActive(id, pan) {
    ui.active = id;
    for (const [eid, m] of markers) m.getElement()?.firstElementChild.classList.toggle("is-active", eid === id);
    for (const c of document.querySelectorAll(".xcard")) c.classList.toggle("is-active", c.dataset.id === id);
    const m = markers.get(id);
    if (m) {
      m.setZIndexOffset(1000);
      if (pan) {
        const zone = visibleZone();
        const offset = map.latLngToContainerPoint(m.getLatLng()).subtract(zone.centre);
        if (Math.hypot(offset.x, offset.y) > 30) {
          ui.mapQuiet = Date.now() + 800;
          map.panBy(offset, { animate: true, duration: 0.45 });
        }
      }
    }
  }

  function focusCard(id, pan) {
    const card = document.querySelector(`.xcard[data-id="${id}"]`);
    ui.listQuiet = Date.now() + 900; // this scroll comes from the map: it must not move it again
    if (card) card.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
    setActive(id, pan);
  }

  // ---------- Bottom strip ----------
  function renderCards(t) {
    const box = $("#exCards");
    const sig = ui.items.map((x) => x.e.id).join(",");
    const had = box.dataset.sig != null;
    const sameSet = box.dataset.sig === sig;
    const keep = sameSet ? box.scrollLeft : 0; // reading the scroll forces a layout: only when it is kept
    const cards = ui.items.map((x) => {
      const { e } = x;
      const w = whenText(x, t);
      const where = e.venue || e.city || tr("ex.venueUnknown");
      const far = x.km != null ? ` · ${J.km(x.km)}${x.km < 2.5 ? tr("ex.walkMin", { n: walk(x.km) }) : ""}` : e.precise || !(e.venue || e.city) ? "" : tr("ex.imprecise");
      const img = e.image ? `<img src="${J.esc(e.image)}" alt="" loading="lazy" decoding="async" fetchpriority="low" referrerpolicy="no-referrer">` : "";
      return `<article class="xcard${J.isWished(e) ? " is-wished" : ""}" data-id="${e.id}" data-c="${J.hueOf(e)}">
        <button class="xcard__main" type="button" data-id="${e.id}" data-start="${x.start || e.start}">
          <span class="xcard__media" aria-hidden="true">${J.esc(J.cat(e.categories[0]).label[0])}${img}</span>
          <span class="xcard__body">
            <span class="xcard__when${w.live ? " is-live" : ""}">${J.esc(w.text)}</span>
            <span class="xcard__title">${J.esc(e.title)}</span>
            <span class="xcard__place">${J.esc(where)}${far}</span>
          </span>
        </button>${J.wishButton(e)}
      </article>`;
    });

    // the last card invites moving forward in time
    const next = nextWindow();
    if (next) cards.push(`<button class="xcard xcard--next" type="button" data-ex-step="${next.step}"><span class="xcard__next"><strong>${ui.items.length ? tr("ex.nextTitle") : tr("ex.nextNone")}</strong><span>${J.esc(next.label)} · ${tr("events", { n: next.count })}</span><b aria-hidden="true">→</b></span></button>`);
    // nothing now and nothing later: say so instead of leaving an empty strip
    if (!cards.length) cards.push(`<div class="empty empty--inline"><h3>${tr("ex.emptyTitle")}</h3><p class="muted">${tr("ex.emptyText")}</p></div>`);
    box.innerHTML = cards.join("");
    box.dataset.sig = sig;
    if (had) box.scrollLeft = keep;
  }

  // Next non-empty slot after the current window.
  function nextWindow() {
    const after = addMin(cursor(), WINDOW);
    const first = ui.starts.find((s) => s >= after);
    if (!first) return null;
    const step = Math.floor(minutes(ui.base, first) / STEP);
    if (step > STEPS) return null;
    const t = addMin(ui.base, step * STEP);
    const until = addMin(t, WINDOW);
    const count = ui.starts.filter((s) => s >= t && s < until).length;
    const here = ui.step;
    ui.step = step;
    const label = `${cursorLabel()} · ${J.hour(t)}`;
    ui.step = here;
    return { step, count, label };
  }

  function renderJumps() {
    const now = J.nowParis();
    const today = dayOf(now);
    const stepOf = (wall) => Math.round(minutes(ui.base, wall) / STEP);
    const jumps = [{ label: tr("ex.jumpNow"), step: 0 }];
    if (now.slice(11, 13) < "18") jumps.push({ label: tr("ex.jumpTonight"), step: stepOf(`${today}T19:00`) });
    const tomorrow = dayOf(addMin(today, 1440));
    jumps.push({ label: tr("ex.jumpTomorrow"), step: stepOf(`${tomorrow}T10:00`) }, { label: tr("ex.jumpTomorrowEve"), step: stepOf(`${tomorrow}T19:00`) });
    // next Saturday, unless "tomorrow" already covers it
    for (let d = 2; d < 7; d++) {
      const day = dayOf(addMin(today, d * 1440));
      if (asDate(day).getUTCDay() === 6) jumps.push({ label: tr("ex.jumpSaturday"), step: stepOf(`${day}T14:00`) });
    }
    $("#exJumps").innerHTML =
      jumps.map((j) => `<button class="jump" type="button" data-ex-step="${j.step}" aria-pressed="${Math.abs(ui.step - j.step) < 2}">${j.label}</button>`).join("") +
      // the whole weekend is a range, not a moment: it opens the list filtered on it (handled by app.js)
      `<button class="jump" type="button" data-range="we">${tr("ex.jumpWeekend")}</button>` +
      `<button class="jump jump--toggle" type="button" data-ex="expos" aria-pressed="${ui.expos}">${tr("ex.jumpExpos")}</button>`;
  }

  // Histogram: how many events start in each 3 h slice of the next seven days.
  function renderTimeline() {
    const counts = new Array(STEPS / BUCKET).fill(0);
    for (const start of ui.starts) {
      const b = Math.floor(minutes(ui.base, start) / STEP / BUCKET);
      if (b >= 0 && b < counts.length) counts[b]++;
    }
    const max = Math.max(1, ...counts);
    const at = Math.floor(ui.step / BUCKET);
    $("#exBars").innerHTML = counts.map((n, i) => `<i style="height:${n ? 12 + Math.round((88 * n) / max) : 4}%" class="${i === at ? "is-on" : i < at ? "is-past" : ""}"></i>`).join("");
    const days = [];
    for (let d = 0; d < 7; d++) days.push(d === 0 ? tr("ex.todayShort") : fmtDay.format(asDate(addMin(dayOf(ui.base), d * 1440))));
    $("#exDays").innerHTML = days.map((d) => `<span>${d}</span>`).join("");
    const input = $("#exTime");
    input.max = STEPS;
    input.value = ui.step;
    input.setAttribute("aria-valuetext", `${cursorLabel()} ${J.hour(cursor()) || ""}`);
  }

  function render() {
    if (document.body.dataset.mode !== "explore") return;
    if (!map) initMap();
    map.invalidateSize();
    ui.base = base();
    // tastes and filters are evaluated once per render
    ui.pool = J.state.events.filter((e) => !J.isCancelled(e) && J.matches(e));
    ui.starts = ui.pool
      .filter((e) => !e.period)
      .flatMap((e) => [e.start, ...e.occurrences.map((o) => o.start)])
      .filter((s) => s.length > 10)
      .sort();
    const t = cursor();
    ui.items = collect(t);
    const n = ui.items.length;
    const o = J.origin();
    $("#exTitle").textContent = cursorLabel();
    $("#exSub").textContent = ui.step === 0 ? (n ? tr("ex.subNow", { n, around: o ? tr("ex.around") : "" }) : tr("ex.subNone")) : tr("ex.subSlot", { h: J.hour(t), n });
    $("#exCarnet").textContent = J.prefs.seen.length ? tr("ex.logbookN", { n: J.prefs.seen.length }) : tr("ex.logbook");
    $("#exWish").textContent = J.prefs.wish.length ? `♥ ${J.prefs.wish.length}` : "♥";
    // Onboarding: show welcome message first time, then hint if no origin set
    if (!o && !ui.onboardDismissed && ui.onboardStep === 0 && !J.prefs.places.length && !sessionStorage.getItem("jcb-onboard-seen")) {
      $("#exOnboard").hidden = false;
      $("#exHint").hidden = true;
    } else {
      $("#exOnboard").hidden = true;
      $("#exHint").hidden = !!o || ui.onboardDismissed;
    }
    renderCards(t);
    renderJumps();
    renderTimeline();
    // the first drawing with the agenda goes in two steps (cards, then pins and tiles): no long task
    if (!ui.drawn && J.state.events.length) {
      ui.drawn = true;
      return setTimeout(drawMap, 0);
    }
    drawMap();
  }

  function drawMap() {
    drawMe();
    drawPins();
    fit();
    if (J.state.events.length && !map.hasLayer(tiles)) tiles.addTo(map);
    if (ui.active && ui.items.some((x) => x.e.id === ui.active)) setActive(ui.active, false);
    else if (ui.items[0]) setActive(ui.items[0].e.id, false);
  }

  function goTo(step) {
    ui.step = Math.max(0, Math.min(STEPS, step));
    ui.autoFit = true;
    ui.active = null;
    $("#exRecenter").hidden = true;
    render();
  }

  // ---------- Interactions ----------
  document.addEventListener("click", (ev) => {
    const el = ev.target.closest("[data-ex-step], [data-ex], [data-onboard]");
    if (!el) return;
    if (el.dataset.onboard === "next") {
      ui.onboardStep = 1;
      ui.onboardDismissed = true;
      sessionStorage.setItem("jcb-onboard-seen", "1");
      $("#exOnboard").hidden = true;
      $("#exHint").hidden = false;
      return;
    }
    if (el.dataset.exStep != null) return goTo(+el.dataset.exStep);
    if (el.dataset.ex === "expos") {
      ui.expos = !ui.expos;
      ui.autoFit = true;
      render();
    } else if (el.dataset.ex === "recenter") {
      ui.autoFit = true;
      ui.lastCenter = null; // force reframing
      el.hidden = true;
      fit();
    }
  });

  $("#exTime").addEventListener("input", (ev) => {
    ui.step = +ev.target.value;
    ui.autoFit = true;
    ui.active = null;
    render();
  });

  // The card at the centre of the carousel becomes the event highlighted on the map.
  let scrollTimer;
  $("#exCards").addEventListener("scroll", () => {
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(() => {
      if (Date.now() < ui.listQuiet) return;
      const box = $("#exCards");
      const mid = box.getBoundingClientRect().left + box.clientWidth / 2;
      let best = null;
      for (const c of box.querySelectorAll(".xcard[data-id]")) {
        const r = c.getBoundingClientRect();
        const d = Math.abs(r.left + r.width / 2 - mid);
        if (!best || d < best.d) best = { d, id: c.dataset.id };
      }
      if (best && best.id !== ui.active) setActive(best.id, true);
    }, 120);
  });

  // On a computer, a horizontal row is grabbed with the mouse as one would swipe it with a finger.
  function dragScroll(el, { settle = false } = {}) {
    let grab = null;
    let moved = false;
    el.addEventListener("pointerdown", (ev) => {
      if (ev.pointerType !== "mouse" || ev.button !== 0) return;
      grab = { x: ev.clientX, left: el.scrollLeft };
      moved = false;
    });
    addEventListener("pointermove", (ev) => {
      if (!grab) return;
      const dx = ev.clientX - grab.x;
      if (!moved && Math.abs(dx) < 6) return;
      moved = true;
      el.classList.add("is-dragging");
      el.scrollLeft = grab.left - dx;
    });
    const release = () => {
      if (!grab) return;
      grab = null;
      if (!moved) return;
      // ease onto the nearest card before handing back to the snapping
      if (settle) {
        const mid = el.getBoundingClientRect().left + el.clientWidth / 2;
        let best = null;
        for (const c of el.children) {
          const r = c.getBoundingClientRect();
          const d = r.left + r.width / 2 - mid;
          if (!best || Math.abs(d) < Math.abs(best)) best = d;
        }
        if (best != null) el.scrollBy({ left: best, behavior: "smooth" });
      }
      setTimeout(() => el.classList.remove("is-dragging"), settle ? 380 : 0);
    };
    addEventListener("pointerup", release);
    addEventListener("pointercancel", release);
    // a drag is not a click: releasing does not open the sheet
    el.addEventListener("click", (ev) => {
      if (!moved) return;
      ev.preventDefault();
      ev.stopPropagation();
      moved = false;
    }, true);
    el.addEventListener("dragstart", (ev) => ev.preventDefault());
  }
  // Long press or right click on a card shows its change log (one delegated set of handlers).
  {
    const box = $("#exCards");
    const itemOf = (el) => { const c = el.closest(".xcard[data-id]"); return c && ui.items.find((x) => x.e.id === c.dataset.id); };
    let press = null;
    box.addEventListener("contextmenu", (ev) => { const it = itemOf(ev.target); if (!it) return; ev.preventDefault(); showLog(it.e); });
    box.addEventListener("pointerdown", (ev) => { if (ev.target.closest("button")) return; const it = itemOf(ev.target); if (it) press = setTimeout(() => showLog(it.e), 500); });
    for (const t of ["pointerup", "pointercancel"]) box.addEventListener(t, () => clearTimeout(press));
  }
  dragScroll($("#exCards"), { settle: true });
  for (const row of document.querySelectorAll("#soonRail, #exJumps, #catChips")) dragScroll(row);

  // "Now" moves forward by itself.
  setInterval(() => document.visibilityState === "visible" && ui.step === 0 && render(), 60000);

  window.JCBExplore = { render, map: () => map };
  // the map itself first, the agenda drawn on it in the next task
  if (document.body.dataset.mode === "explore") initMap();
  setTimeout(render, 0);
})();
