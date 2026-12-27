// Kulai live traffic page. Reads only from the deployed backend (config.js: backendUrl); never sees a TomTom key.
// Polls the backend every DASHBOARD_REFRESH_SECONDS (60 s by default) and shows how fresh the data is.
(function () {
  "use strict";
  var CFG = window.KER_CONFIG || {};
  var BASE = String(CFG.backendUrl || "").replace(/\/+$/, "");
  // GitHub-only mode: backend-link.js answers /api/... from the static files a scheduled GitHub Actions run saves
  var STATIC = !BASE && !!window.KER_STATIC_TRAFFIC;
  var TZ = "Asia/Kuala_Lumpur";
  var LEVEL_LABEL = { free: "Free flow", moderate: "Moderate", heavy: "Heavy", severe: "Severe", closed: "Closed", unknown: "Low confidence", outdated: "Outdated" };
  var LEVEL_COLOR = { free: "#16A34A", moderate: "#EAB308", heavy: "#F97316", severe: "#DC2626", closed: "#111827", unknown: "#94A3B8", outdated: "#94A3B8" };
  var LEVEL_ORDER = { closed: 0, severe: 1, heavy: 2, moderate: 3, free: 4, unknown: 5, outdated: 6 };
  // level shown for a reading: an outdated reading is never shown with a traffic colour
  function levelOf(p) { return p.outdated ? "outdated" : p.reliable === false ? "unknown" : p.congestion || "unknown"; }
  var SEV_LABEL = { normal: "Normal", moderate: "Moderate congestion", severe: "Severe impact", critical: "Critical impact", unknown: "Data outdated" };
  var CAT_LABEL = { fire: "Fire and rescue", health: "Hospital or clinic", police: "Police", apm: "Civil defence (APM)" };
  var FAC_CAT = { fire: "fire", hospital: "health", clinic: "health", police: "police", apm: "apm" };
  var FAC_TEXT = { fire: "F", health: "H", police: "P", apm: "A" };

  var st = { status: null, speeds: null, incidents: null, summary: null, alerts: null, reports: null, reachable: null, lastCheck: null,
             refreshS: 60, nextAt: 0, timer: 0, place: null, cat: "fire", clickRoute: null, selectedPoint: null, dataKey: "" };

  // ------------------------------------------------------------------------------------------------ helpers
  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined && text !== null) e.textContent = text; return e; }
  function fmtTime(iso) {
    if (!iso) return "–";
    var d = new Date(iso);
    return isNaN(d) ? "–" : d.toLocaleTimeString("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit" }) + " MYT";
  }
  function fmtDateTime(iso) {
    if (!iso) return "–";
    var d = new Date(iso);
    return isNaN(d) ? "–" : d.toLocaleString("en-GB", { timeZone: TZ, day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) + " MYT";
  }
  function ageMin(iso) { var t = Date.parse(iso || ""); return isNaN(t) ? null : (Date.now() - t) / 60000; }
  function ago(iso) {
    var m = ageMin(iso);
    if (m === null) return "";
    if (m < 1) return "just now";
    if (m < 60) return Math.round(m) + " min ago";
    var h = m / 60;
    return h < 48 ? Math.round(h) + " h ago" : Math.round(h / 24) + " days ago";
  }
  function kmh(v) { return v === null || v === undefined || isNaN(v) ? "–" : Math.round(v) + " km/h"; }
  function mins(v) { return v === null || v === undefined ? "–" : (Math.round(v * 10) / 10) + " min"; }

  async function get(path) {
    var res = await fetch((STATIC ? "" : BASE) + path, { cache: "no-store", signal: AbortSignal.timeout(20000) });
    var body = null;
    try { body = await res.json(); } catch (e) { body = null; }
    return { ok: res.ok, status: res.status, body: body };
  }

  // ------------------------------------------------------------------------------------------------ map
  var map = L.map("map", { zoomControl: true, preferCanvas: false }).setView([1.66, 103.6], 11);
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors · Traffic data &copy; TomTom',
  }).addTo(map);
  var layers = {
    boundary: L.layerGroup().addTo(map),
    speeds: L.layerGroup().addTo(map),
    incidents: L.layerGroup().addTo(map),
    facilities: L.layerGroup().addTo(map),
    routes: L.layerGroup().addTo(map),
    places: L.layerGroup().addTo(map),
  };
  var tiles = BASE ? L.tileLayer(BASE + "/api/traffic/tiles/{z}/{x}/{y}.png", { minZoom: 8, maxZoom: 22, opacity: 0.85, bounds: [[1.5, 103.3], [1.95, 103.85]], attribution: "Flow tiles &copy; TomTom" }) : null;
  var overlays = {
    "Monitored roads (TomTom live speed)": layers.speeds,
    "Incidents reported by TomTom": layers.incidents,
    "Emergency facilities": layers.facilities,
    "Emergency routes": layers.routes,
    "Key places": layers.places,
    "Kulai boundary (approximate)": layers.boundary,
  };
  if (tiles) overlays["TomTom flow tiles, whole network (TomTom colours)"] = tiles;
  L.control.layers(null, overlays, { collapsed: true }).addTo(map);

  function loadStatic() {
    fetch("data/kulai_boundary.json").then(function (r) { return r.json(); }).then(function (gj) {
      var b = L.geoJSON(gj, { style: { color: "#0B182B", weight: 2, dashArray: "6 5", fill: false, opacity: 0.8 }, interactive: false });
      b.addTo(layers.boundary);
      try { map.fitBounds(b.getBounds(), { padding: [10, 10] }); } catch (e) { /* keep default view */ }
    }).catch(function () {});
    fetch("data/facilities.json").then(function (r) { return r.json(); }).then(function (list) {
      (Array.isArray(list) ? list : list.facilities || []).forEach(function (f) {
        var c = FAC_CAT[f.category] || "apm";
        var m = L.marker([f.lat, f.lon], { icon: L.divIcon({ className: "", html: '<div class="fac-icon fac-' + c + '">' + FAC_TEXT[c] + "</div>", iconSize: [24, 24], iconAnchor: [12, 12] }), title: f.name, keyboard: false });
        m.bindPopup("<h4>" + escapeHtml(f.name) + "</h4>" + escapeHtml(CAT_LABEL[c] || f.category));
        m.addTo(layers.facilities);
      });
    }).catch(function () {});
  }
  function escapeHtml(s) { return String(s === null || s === undefined ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }

  function drawSpeeds() {
    layers.speeds.clearLayers();
    var fc = st.speeds;
    if (!fc || !fc.features) return;
    fc.features.forEach(function (f) {
      var p = f.properties || {};
      var cls = levelOf(p);
      var latlngs = (f.geometry.coordinates || []).map(function (c) { return [c[1], c[0]]; });
      if (latlngs.length < 2) return;
      var old = freshness().cls === "stale";
      var style = { color: LEVEL_COLOR[cls], weight: cls === "closed" ? 6 : 7, opacity: old ? 0.35 : 0.95, lineCap: "round" };
      if (cls === "closed") style.dashArray = "8 7";
      if (cls === "unknown" || cls === "outdated") style.dashArray = "2 8";
      L.polyline(latlngs, { color: "#ffffff", weight: style.weight + 4, opacity: 0.85, interactive: false }).addTo(layers.speeds);
      var line = L.polyline(latlngs, style).addTo(layers.speeds);
      line.bindPopup(speedPopup(p));
      line.on("click", function () { st.selectedPoint = p.pointId; renderRoads(); });
      line._kerPoint = p.pointId;
      // a dot at the monitoring point keeps short segments visible at district zoom
      var mid = latlngs[Math.floor(latlngs.length / 2)];
      var dot = L.circleMarker(mid, { radius: 7, color: "#ffffff", weight: 2, fillColor: LEVEL_COLOR[cls], fillOpacity: old ? 0.35 : 1 }).addTo(layers.speeds);
      dot.bindPopup(speedPopup(p));
      dot.on("click", function () { st.selectedPoint = p.pointId; renderRoads(); });
    });
  }
  function speedPopup(p) {
    var cls = levelOf(p);
    return "<h4>" + escapeHtml(p.road || "Road") + "</h4>" +
      (p.place ? "Near " + escapeHtml(p.place) + "<br>" : "") +
      "Now <b>" + kmh(p.currentSpeed) + "</b>, free-flow " + kmh(p.freeFlowSpeed) + "<br>" +
      "Level: <b>" + escapeHtml(LEVEL_LABEL[cls] || cls) + "</b>" + (p.ratio !== null && p.ratio !== undefined ? " (" + Math.round(p.ratio * 100) + " %)" : "") + "<br>" +
      "TomTom confidence " + (p.confidence !== null && p.confidence !== undefined ? p.confidence.toFixed(2) : "–") + (p.reliable === false ? " (low)" : "") + "<br>" +
      "Read " + fmtTime(p.retrievedAt) + " (" + ago(p.retrievedAt) + ")" +
      (p.outdated ? "<br><b>Outdated reading: not current traffic.</b>" : "");
  }

  function incKind(cat) { return cat === 8 ? "closure" : cat === 1 ? "accident" : cat === 6 ? "jam" : cat === 9 ? "works" : "other"; }
  var INC_GLYPH = { closure: "⛔", accident: "!", jam: "≡", works: "▲", other: "i" };
  function drawIncidents() {
    layers.incidents.clearLayers();
    var list = (st.summary && st.summary.incidents && st.summary.incidents.list) || [];
    var fc = st.incidents && st.incidents.features ? st.incidents.features : [];
    var byId = {};
    fc.forEach(function (f) { byId[String((f.properties || {}).id)] = f; });
    list.forEach(function (i) {
      var f = byId[String(i.id)];
      var kind = incKind(i.category);
      if (f && f.geometry && f.geometry.type === "LineString") {
        L.polyline(f.geometry.coordinates.map(function (c) { return [c[1], c[0]]; }), { color: kind === "closure" ? "#111827" : "#7C2D12", weight: 4, dashArray: kind === "closure" ? "4 6" : null, opacity: 0.9 }).addTo(layers.incidents);
      }
      if (!i.at) return;
      var m = L.marker([i.at[1], i.at[0]], { icon: L.divIcon({ className: "", html: '<div class="inc-icon inc-' + kind + '">' + INC_GLYPH[kind] + "</div>", iconSize: [26, 26], iconAnchor: [13, 13] }), title: i.categoryLabel, zIndexOffset: 500, opacity: incidentsOutdated() ? 0.4 : 1 });
      m.bindPopup(incidentHtml(i));
      m.addTo(layers.incidents);
      i._marker = m;
    });
  }
  function incidentsOutdated() {
    var n = st.summary && st.summary.now;
    return freshness().cls === "stale" || !!(n && n.stale && n.stale.incidents);
  }
  function incidentHtml(i) {
    var road = i.road || (i.osmRoads && i.osmRoads[0]) || "Road not named by TomTom";
    return "<h4>" + escapeHtml(i.categoryLabel) + "</h4>" + escapeHtml(road) +
      (i.description ? "<br>" + escapeHtml(i.description) : "") +
      (i.delayMin ? "<br>Delay " + i.delayMin + " min" : "") + (i.lengthKm ? ", length " + i.lengthKm + " km" : "") +
      (i.magnitudeLabel && i.magnitudeLabel !== "Unknown" ? "<br>Magnitude: " + escapeHtml(i.magnitudeLabel) : "") +
      (i.startTime ? "<br>Since " + fmtDateTime(i.startTime) : "") +
      "<br><i>Reported by TomTom, not confirmed by the authorities.</i>" +
      (incidentsOutdated() ? "<br><b>Outdated: from the last incident data received.</b>" : "");
  }

  function drawPlaces() {
    layers.places.clearLayers();
    (st.summary && st.summary.routes || []).forEach(function (p) {
      L.marker([p.lat, p.lon], { icon: L.divIcon({ className: "", html: '<div class="place-icon">' + escapeHtml(p.name) + "</div>", iconSize: null, iconAnchor: [0, 0] }), keyboard: false, interactive: true })
        .on("click", function () { selectPlace(p.place); switchTab("routes"); }).addTo(layers.places);
    });
  }

  function drawRoute(result) {
    layers.routes.clearLayers();
    if (!result || !result.ok) return;
    result.routes.slice().reverse().forEach(function (r) {
      var ll = r.path.map(function (c) { return [c[1], c[0]]; });
      var best = r.option === 1;
      L.polyline(ll, { color: "#ffffff", weight: best ? 9 : 7, opacity: 0.8, interactive: false }).addTo(layers.routes);
      L.polyline(ll, { color: best ? "#2563EB" : "#9333EA", weight: best ? 5 : 4, dashArray: best ? null : "9 7", opacity: 0.95 })
        .bindTooltip((best ? "Fastest now: " : "Alternative: ") + mins(r.etaMinNow) + (r.via ? " via " + r.via : ""), { sticky: true }).addTo(layers.routes);
    });
  }

  // ------------------------------------------------------------------------------------------------ freshness
  function freshness() {
    if (!BASE && !STATIC) return { cls: "unavailable", text: "Live traffic is not connected: no backend address is set in config.js." };
    if (st.reachable === false) return { cls: "unavailable", text: "Traffic server not reachable. Retrying…" };
    var c = st.status && st.status.collector;
    if (!c) return { cls: "wait", text: "Connecting to the traffic server…" };
    if (c.configError && c.configError.length) return { cls: "unavailable", text: "Unavailable: the traffic server is not configured yet." };
    var lastInc = c.lastSuccessfulCollection && c.lastSuccessfulCollection.incidents;
    var lastSpd = c.lastSuccessfulCollection && c.lastSuccessfulCollection.speeds;
    var last = [lastInc, lastSpd].filter(Boolean).sort().pop();
    if (!last) return { cls: "unavailable", text: "Unavailable: no traffic data collected yet." };
    var interval = Math.max(c.incidentsIntervalSeconds || 300, c.flowIntervalSeconds || 300) / 60;
    var limit = Math.max(15, 3 * interval);
    var incAge = ageMin(lastInc), spdAge = ageMin(lastSpd);
    var incStale = incAge === null || incAge > limit, spdStale = spdAge === null || spdAge > limit;
    if (incStale && spdStale) return { cls: "stale", text: "Outdated: last successful update " + fmtTime(last) + " (" + ago(last) + ")" };
    var beat = ageMin(c.heartbeatAt);
    var stopped = !c.alive || (beat !== null && beat > Math.max(15, 2 * interval));
    if (stopped) return { cls: "delayed", text: "Delayed: the collector is not responding. Data from " + fmtTime(last) };
    if (incStale || spdStale) return { cls: "delayed", text: "Partly outdated: " + (incStale ? "incidents" : "speeds") + " not updated since " + fmtTime(incStale ? lastInc : lastSpd) };
    return { cls: "live", text: "Live · updated " + fmtTime(last) + " (" + ago(last) + ")" };
  }
  function renderFreshness() {
    var f = freshness();
    $("fresh").className = "fresh fresh-" + f.cls;
    $("fresh-text").textContent = f.text;
    var left = Math.max(0, Math.round((st.nextAt - Date.now()) / 1000));
    $("updated").textContent = st.lastCheck ? "Checked " + fmtTime(st.lastCheck.toISOString()) + " · next check in " + left + " s" : "";
    var c = st.status && st.status.collector;
    var v = c && c.realDataCheck;
    var b = $("banner");
    var msg = "", bad = false;
    if ((BASE || STATIC) && st.status && (!v || !v.verified)) {
      msg = v && v.incidents && v.incidents.realTomTom === false
        ? "Not live traffic: the server's answers come from a test server, not api.tomtom.com."
        : "Live traffic not verified yet: the server has not received a successful real TomTom answer for both incidents and speeds.";
      bad = !!(v && v.incidents && v.incidents.realTomTom === false);
    } else if (c && c.paced) {
      msg = "To stay within the TomTom monthly request limit, the server reads incidents every " + Math.round((c.incidentsIntervalSeconds || 0) / 60) + " min and speeds every " + Math.round((c.flowIntervalSeconds || 0) / 60) + " min.";
    }
    b.hidden = !msg;
    b.textContent = msg;
    b.className = "banner" + (bad ? " bad" : "");
    document.body.classList.toggle("has-banner", !!msg);
  }

  // ------------------------------------------------------------------------------------------------ panel
  function renderSummary() {
    var s = st.summary;
    var sev = $("sev");
    if (!s) { sev.className = "sev sev-unknown"; sev.textContent = st.reachable === false ? "Traffic server not reachable" : "No data yet"; $("counts").textContent = ""; $("data-times").textContent = ""; return; }
    var f = freshness();
    var key = f.cls === "stale" ? "unknown" : s.severity;
    sev.className = "sev sev-" + key;
    sev.textContent = SEV_LABEL[key] || key;
    var counts = $("counts");
    counts.textContent = "";
    [[s.incidents.insideBoundary, "incidents"], [s.incidents.closures, "closures"], [s.incidents.accidents || 0, "accidents"], [(s.flow.severe || 0) + (s.flow.heavy || 0), "slow roads"]].forEach(function (x) {
      var d = el("div", "count"); d.appendChild(el("b", null, String(x[0]))); d.appendChild(el("span", null, x[1])); counts.appendChild(d);
    });
    $("data-times").textContent = (f.cls === "stale" ? "Outdated, last data received: " : "TomTom data: ") + "incidents " + fmtTime(s.dataAt.incidents) + ", speeds " + fmtTime(s.dataAt.flow) + ". Analysis " + fmtTime(s.at) + ".";
  }

  function renderRoads() {
    var tb = $("roads-body");
    tb.textContent = "";
    var feats = (st.speeds && st.speeds.features) || [];
    if (!feats.length) {
      var tr = el("tr"); var td = el("td", "muted", st.speeds === null ? "Waiting for data…" : "No live speed readings stored yet."); td.colSpan = 4; tr.appendChild(td); tb.appendChild(tr); return;
    }
    var fr = freshness();
    document.querySelector("[data-panel=roads]").classList.toggle("is-stale", fr.cls === "stale");
    if (fr.cls === "stale") {
      var nr = el("tr", "stale-note"); var nd = el("td", null, "Outdated: these are the last readings received, not current traffic."); nd.colSpan = 4; nr.appendChild(nd); tb.appendChild(nr);
    }
    feats.slice().sort(function (a, b) {
      var A = a.properties, B = b.properties;
      var ca = levelOf(A), cb = levelOf(B);
      return (LEVEL_ORDER[ca] - LEVEL_ORDER[cb]) || String(A.road).localeCompare(String(B.road));
    }).forEach(function (f) {
      var p = f.properties;
      var cls = levelOf(p);
      var tr = el("tr", "row");
      tr.tabIndex = 0;
      var td1 = el("td"); td1.appendChild(document.createTextNode(p.road || "Road")); td1.appendChild(el("span", "sub", (p.place ? "Near " + p.place + " · " : "") + "read " + fmtTime(p.retrievedAt)));
      var td4 = el("td"); var lv = el("span", "lvl lvl-" + cls); lv.appendChild(el("i")); lv.appendChild(document.createTextNode(LEVEL_LABEL[cls] + (p.ratio !== null && p.ratio !== undefined && cls !== "closed" && cls !== "outdated" ? " " + Math.round(p.ratio * 100) + " %" : ""))); td4.appendChild(lv);
      tr.appendChild(td1); tr.appendChild(el("td", "num", kmh(p.currentSpeed))); tr.appendChild(el("td", "num", kmh(p.freeFlowSpeed))); tr.appendChild(td4);
      if (st.selectedPoint === p.pointId) tr.style.background = "rgba(56,189,248,0.10)";
      var go = function () {
        var ll = f.geometry.coordinates.map(function (c) { return [c[1], c[0]]; });
        map.fitBounds(L.latLngBounds(ll), { maxZoom: 16, padding: [40, 40] });
        layers.speeds.eachLayer(function (l) { if (l._kerPoint === p.pointId) l.openPopup(); });
        st.selectedPoint = p.pointId;
      };
      tr.addEventListener("click", go);
      tr.addEventListener("keydown", function (e) { if (e.key === "Enter") go(); });
      tb.appendChild(tr);
    });
  }

  function renderIncidents() {
    var box = $("incidents-list");
    box.textContent = "";
    var list = (st.summary && st.summary.incidents && st.summary.incidents.list) || [];
    var firstSeen = {};
    ((st.incidents && st.incidents.features) || []).forEach(function (f) { firstSeen[String((f.properties || {}).id)] = (f.properties || {}).firstSeenAt; });
    if (st.summary && incidentsOutdated()) box.appendChild(el("div", "card critical", "Outdated: incident data was last received at " + fmtTime(st.summary.dataAt.incidents) + ". The list below may no longer be true."));
    if (!list.length) { box.appendChild(el("div", "empty", st.summary ? "TomTom reported no incidents inside the approximate Kulai boundary at the last update." : "Waiting for data…")); return; }
    list.forEach(function (i) {
      var c = el("div", "card click");
      var h = el("h3"); var kind = incKind(i.category);
      h.appendChild(el("span", "tag" + (kind === "closure" || kind === "accident" ? " red" : kind === "jam" ? " amber" : ""), i.categoryLabel));
      h.appendChild(document.createTextNode(" " + (i.road || (i.osmRoads && i.osmRoads[0]) || "Road not named by TomTom")));
      c.appendChild(h);
      if (i.description) c.appendChild(el("p", null, i.description));
      var bits = [];
      if (i.delayMin) bits.push("delay " + i.delayMin + " min");
      if (i.lengthKm) bits.push(i.lengthKm + " km");
      if (i.magnitudeLabel && i.magnitudeLabel !== "Unknown") bits.push("magnitude " + i.magnitudeLabel.toLowerCase());
      if (i.corridorDependentNodes >= ((st.summary.thresholds || {}).corridorMinNodes || 200)) bits.push("on a main emergency corridor");
      if (bits.length) c.appendChild(el("p", null, bits.join(" · ")));
      c.appendChild(el("p", "meta", "Reported by TomTom" + (i.startTime ? " · since " + fmtDateTime(i.startTime) : "") + (firstSeen[i.id] ? " · first seen by the server " + fmtDateTime(firstSeen[i.id]) : "")));
      c.addEventListener("click", function () { if (i.at) { map.setView([i.at[1], i.at[0]], 15); if (i._marker) i._marker.openPopup(); } });
      box.appendChild(c);
    });
  }

  function placeOptions() {
    var sel = $("place");
    var routes = (st.summary && st.summary.routes) || [];
    if (sel.options.length === routes.length && routes.length) return;
    sel.textContent = "";
    routes.forEach(function (p) { var o = el("option", null, p.name); o.value = p.place; sel.appendChild(o); });
    if (!st.place && routes.length) st.place = routes[0].place;
    sel.value = st.place || "";
  }
  function selectPlace(id) { st.place = id; st.clickRoute = null; $("place").value = id; renderRoutes(); }

  function renderRoutes() {
    placeOptions();
    var box = $("route-detail");
    box.textContent = "";
    var result = null, title = "";
    if (st.clickRoute) { result = st.clickRoute; title = "Selected point on the map"; }
    else {
      var p = ((st.summary && st.summary.routes) || []).filter(function (x) { return x.place === st.place; })[0];
      if (!p) { box.appendChild(el("div", "empty", st.summary ? "No route analysis yet." : "Waiting for data…")); drawRoute(null); return; }
      result = p.byCategory[st.cat];
      title = p.name;
    }
    drawRoute(result);
    var c = el("div", "card" + (result && result.affected ? " warning" : ""));
    c.appendChild(el("h3", null, title + ": " + CAT_LABEL[st.cat]));
    if (!result || !result.ok) {
      c.className = "card critical";
      c.appendChild(el("p", null, (result && result.message) || "No route."));
      if (result && result.normalBestEtaMin !== null && result.normalBestEtaMin !== undefined) c.appendChild(el("p", "meta", "Normally " + mins(result.normalBestEtaMin) + "."));
      box.appendChild(c); return;
    }
    var best = result.routes[0];
    var rs = st.clickRoute ? st.clickRoute.stale : (st.summary && st.summary.now && st.summary.now.stale);
    if (freshness().cls === "stale" || (rs && rs.incidents && rs.flow)) c.appendChild(el("p", "notverified", "Outdated: no current traffic data, so these times use the last data received."));
    else if (rs && (rs.incidents || rs.flow)) c.appendChild(el("p", "meta", "Partly outdated: " + (rs.incidents ? "incident" : "speed") + " data is not current and was left out."));
    var eta = el("div", "eta");
    var a = el("div"); a.appendChild(el("b", null, mins(best.etaMinNow))); a.appendChild(el("span", null, "fastest now")); eta.appendChild(a);
    var b = el("div"); b.appendChild(el("b", null, mins(result.normalBestEtaMin))); b.appendChild(el("span", null, "normal conditions")); eta.appendChild(b);
    c.appendChild(eta);
    c.appendChild(el("p", null, "From " + (best.from ? best.from.name : "the nearest facility") + (best.via ? " via " + best.via : "") + ", " + best.lengthKm + " km."));
    if (result.delayMin !== null && result.delayMin >= 0.5) c.appendChild(el("p", null, "Slower than normal by " + mins(result.delayMin) + "."));
    if (best.incidentIdsOnRoute.length) c.appendChild(el("p", null, best.incidentIdsOnRoute.length + " incident(s) reported by TomTom on this route."));
    if (best.slowPointsOnRoute.length) c.appendChild(el("p", null, "Slow live speeds measured on this route."));
    c.appendChild(el("p", "meta", Math.round(best.liveSpeedShare * 100) + " % of the route has a live TomTom speed; the rest uses modelled speeds."));
    box.appendChild(c);
    result.routes.slice(1).forEach(function (r) {
      var k = el("div", "card");
      k.appendChild(el("h3", null, "Alternative " + (r.option - 1) + ": " + mins(r.etaMinNow)));
      k.appendChild(el("p", null, (r.via ? "Via " + r.via + ", " : "") + r.lengthKm + " km" + (r.incidentIdsOnRoute.length ? ", " + r.incidentIdsOnRoute.length + " reported incident(s) on it" : "") + "."));
      box.appendChild(k);
    });
  }

  function renderAlerts() {
    var box = $("alerts-list");
    box.textContent = "";
    var open = (st.alerts && st.alerts.open) || [];
    if (!open.length) { box.appendChild(el("div", "empty", st.alerts ? "No open alerts." : "Waiting for data…")); }
    open.slice().sort(function (a, b) { return (b.level === "critical") - (a.level === "critical"); }).forEach(function (a) {
      var c = el("div", "card " + (a.level || "info"));
      c.appendChild(el("h3", null, a.title));
      String(a.message || "").split("\n").forEach(function (line) { if (line) c.appendChild(el("p", null, line)); });
      c.appendChild(el("p", "meta", "Open since " + fmtDateTime(a.opened_at) + (a.updated_at ? " · updated " + fmtTime(a.updated_at) : "") + " · " + (a.notify_status || "")));
      box.appendChild(c);
    });
    var rep = st.reports;
    if (rep && (rep.ai || rep.rule)) {
      var r = el("div", "card info");
      r.appendChild(el("h3", null, rep.ai ? "Situation report (AI, from the data only)" : "Situation report"));
      r.appendChild(el("div", "report", (rep.ai || rep.rule).text));
      r.appendChild(el("p", "meta", fmtDateTime((rep.ai || rep.rule).created_at) + (rep.ai ? " · " + rep.ai.model : " · rule-based")));
      box.appendChild(r);
    }
  }

  function renderStatus() {
    var box = $("status-detail");
    box.textContent = "";
    var s = st.status;
    if (!s) { box.appendChild(el("div", "empty", st.reachable === false ? "The traffic server at " + (BASE || "(not set)") + " is not reachable." : "Waiting for the server…")); return; }
    var c = s.collector || {};
    var v = c.realDataCheck || {};
    var card = el("div", "card");
    card.appendChild(el("h3", null, "Live data check"));
    card.appendChild(el("p", v.verified ? "verified" : "notverified", v.verified ? "VERIFIED: real answers received from api.tomtom.com" : "NOT VERIFIED"));
    card.appendChild(el("p", "meta", v.note || "The server records the first successful real TomTom answers for incidents and speeds."));
    if (v.incidents) card.appendChild(el("p", "meta", "Incidents: " + fmtDateTime(v.incidents.at) + " from " + v.incidents.baseUrl));
    if (v.flow) card.appendChild(el("p", "meta", "Speeds: " + fmtDateTime(v.flow.at) + " from " + v.flow.baseUrl));
    box.appendChild(card);
    var dl = el("dl", "kv");
    function row(k, val) { dl.appendChild(el("dt", null, k)); dl.appendChild(el("dd", null, val)); }
    if (STATIC) row("Collector", "GitHub Actions schedule, about every 20 minutes (GitHub may start a run later). Last run " + (c.heartbeatAt ? fmtDateTime(c.heartbeatAt) + " (" + ago(c.heartbeatAt) + ")" : "–"));
    else row("Collector", c.alive ? "running (heartbeat " + (c.heartbeatAgeSeconds !== null ? c.heartbeatAgeSeconds + " s ago" : "–") + ")" : c.heartbeatAt ? "not responding since " + fmtDateTime(c.heartbeatAt) : "never started");
    if (c.configError && c.configError.length) row("Configuration", c.configError.join(" "));
    row("Incidents every", c.incidentsIntervalSeconds ? Math.round(c.incidentsIntervalSeconds / 60) + " min" + (c.paced ? " (paced to the monthly limit)" : "") : "–");
    row("Speeds every", c.flowIntervalSeconds ? Math.round(c.flowIntervalSeconds / 60) + " min at " + c.monitoringPoints + " points" : "–");
    row("Last incidents", fmtDateTime(c.lastSuccessfulCollection && c.lastSuccessfulCollection.incidents));
    row("Last speeds", fmtDateTime(c.lastSuccessfulCollection && c.lastSuccessfulCollection.speeds));
    if (c.lastRun) row("Last run", c.lastRun.kind + ": " + c.lastRun.status + (c.lastRun.error ? " (" + c.lastRun.error + ")" : ""));
    var u = s.usage || {};
    row("TomTom this month", "incidents " + u.incidents + "/" + (u.limits || {}).incidents + ", speeds " + u.flow + "/" + (u.limits || {}).flow + ", routes " + u.routing + "/" + (u.limits || {}).routing + ", tiles " + u.tiles + "/" + (u.limits || {}).tiles);
    row("Telegram alerts", c.telegram ? "on" : "off");
    row("AI reports", c.aiReports ? "on" : "off");
    row(STATIC ? "Data files" : "Backend", (STATIC ? window.KER_STATIC_TRAFFIC + " on this site (written by GitHub Actions)" : BASE) + " · version " + (s.version || "–") + (s.commit ? " · " + s.commit : ""));
    row("Page refresh", "every " + st.refreshS + " s");
    var k2 = el("div", "card"); k2.appendChild(el("h3", null, "Server")); k2.appendChild(dl); box.appendChild(k2);
    var a = el("div", "card"); a.appendChild(el("h3", null, "Sources"));
    a.appendChild(el("p", "meta", "Traffic data © TomTom (Traffic Incident Details v5, Traffic Flow Segment Data v4). Roads and facilities: the dashboard's OpenStreetMap data. Boundary: approximate (GADM 2017)."));
    box.appendChild(a);
  }

  function renderAll() {
    renderFreshness(); drawSpeeds(); renderSummary(); renderRoads(); renderIncidents(); renderRoutes(); renderAlerts(); renderStatus();
  }

  // ------------------------------------------------------------------------------------------------ data loop
  async function refresh() {
    clearTimeout(st.timer);
    if (!BASE && !STATIC) { st.reachable = false; renderAll(); return; }
    try {
      var s = await get("/api/traffic/status");
      st.reachable = true;
      if (s.ok && s.body) {
        st.status = s.body;
        st.refreshS = Math.min(300, Math.max(30, (s.body.collector && s.body.collector.dashboardRefreshSeconds) || 60));
      }
      var c = (st.status && st.status.collector) || {};
      var key = JSON.stringify(c.lastSuccessfulCollection || {}) + "|" + (c.lastRun ? c.lastRun.at : "");
      if (key !== st.dataKey || !st.summary) {
        var r = await Promise.all([get("/api/traffic/speeds"), get("/api/traffic/incidents"), get("/api/traffic/summary")]);
        st.speeds = r[0].ok ? r[0].body : { features: [] };
        st.incidents = r[1].ok ? r[1].body : { features: [] };
        st.summary = r[2].ok ? r[2].body : null;
        st.dataKey = key;
        drawIncidents(); drawPlaces();
      }
      var al = await Promise.all([get("/api/alerts"), get("/api/reports/latest")]);
      st.alerts = al[0].ok ? al[0].body : null;
      st.reports = al[1].ok ? al[1].body : null;
    } catch (e) {
      st.reachable = false;
    }
    st.lastCheck = new Date();
    var wait = st.reachable === false ? 15 : st.refreshS;
    st.nextAt = Date.now() + wait * 1000;
    renderAll();
    st.timer = setTimeout(refresh, wait * 1000);
  }

  // ------------------------------------------------------------------------------------------------ UI events
  function switchTab(name) {
    document.querySelectorAll(".tabs button").forEach(function (b) { b.setAttribute("aria-selected", String(b.dataset.tab === name)); });
    document.querySelectorAll("[data-panel]").forEach(function (p) { p.hidden = p.dataset.panel !== name; });
    if (name !== "routes") layers.routes.clearLayers(); else renderRoutes();
  }
  document.querySelectorAll(".tabs button").forEach(function (b) { b.addEventListener("click", function () { switchTab(b.dataset.tab); }); });
  $("place").addEventListener("change", function (e) { selectPlace(e.target.value); });
  document.querySelectorAll("#cat button").forEach(function (b) {
    b.addEventListener("click", function () {
      st.cat = b.dataset.cat;
      document.querySelectorAll("#cat button").forEach(function (x) { x.setAttribute("aria-pressed", String(x === b)); });
      if (st.clickRoute) checkPoint(st.clickRoute.destination.lat, st.clickRoute.destination.lon); else renderRoutes();
    });
  });
  $("refresh").addEventListener("click", function () { st.dataKey = ""; refresh(); });
  async function checkPoint(lat, lon) {
    if (STATIC) {
      st.clickRoute = { ok: false, message: "Routes to a clicked point need a running backend. This site shows live traffic collected on a schedule by GitHub Actions: choose a key place above for its routes.", destination: { lat: lat, lon: lon } };
      switchTab("routes");
      renderRoutes();
      return;
    }
    if (!BASE) return;
    try {
      var r = await get("/api/emergency-routes?lat=" + lat.toFixed(6) + "&lon=" + lon.toFixed(6) + "&category=" + st.cat);
      st.clickRoute = r.body && r.body.ok !== undefined ? r.body : { ok: false, message: (r.body && r.body.message) || "No answer." };
      if (st.clickRoute.ok === false && !st.clickRoute.destination) st.clickRoute.destination = { lat: lat, lon: lon };
    } catch (e) {
      st.clickRoute = { ok: false, message: "The traffic server could not be reached.", destination: { lat: lat, lon: lon } };
    }
    switchTab("routes");
    renderRoutes();
  }
  map.on("click", function (e) { checkPoint(e.latlng.lat, e.latlng.lng); });
  setInterval(renderFreshness, 1000);

  if (window.matchMedia && window.matchMedia("(max-width: 900px)").matches) $("legend").open = false;
  loadStatic();
  renderAll();
  refresh();
  window.__KLT__ = { state: st, refresh: refresh, map: map };
})();
