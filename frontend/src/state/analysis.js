import { useSyncExternalStore } from "react";
import { boundaryProperties, readBoundaryFile } from "../data/geojson.js";
import { nearestHelp } from "../emergency/signals.js";
import { pointInPolygon, polygonsAreaKm2 } from "../geo/geometry.js";
import { toUTM } from "../geo/projection.js";
import { MapEngine } from "../map/MapEngine.js";
import { ROAD_GROUP, congestionClass } from "../map/styles.js";
import { IMPACT, classifyDelta, serviceGaps } from "../network/analysis.js";
import { routeCongestion, viaName } from "../network/directions.js";
import { NetworkEngine, categoryMatches } from "../network/engine.js";
import { NO_MODIFIERS } from "../network/graph.js";
import { edgeSlice } from "../network/routing.js";
import { isLiveEta, routeLiveStats } from "../network/traffic.js";
import {
  expandEdges,
  getState,
  scenarioModifiers,
  setEdgeExpander,
  setState,
  subscribe,
  toast,
} from "./store.js";
import { LIVE_SHARE, liveSpeedMap, routeKey } from "../traffic/live.js";

let results = null;

const resultListeners = new Set();

export function getResults() {
  return results;
}

export function useResults(t) {
  return useSyncExternalStore(
    (e) => {
      resultListeners.add(e);
      return () => resultListeners.delete(e);
    },
    () => t(results),
    () => t(results),
  );
}

let engine = null;

let mainMap = null;

let data = null;

const aliasEdges = new Map();

const SECTION_VARIANT = {
  overview: "overview",
  "gis-map": "gis",
  "road-simulation": "route",
  accessibility: "access",
};

function currentVariant() {
  return SECTION_VARIANT[getState().section] ?? "overview";
}

export function getEngine() {
  return engine;
}

export function getMap(t) {
  return mainMap;
}

export function getData() {
  return data;
}

const memo = new Map();

function memoized(t, e, a) {
  let r = memo.get(t);
  if (r && r.key === e) {
    return r.value;
  }
  let i = a();
  memo.set(t, {
    key: e,
    value: i,
  });
  return i;
}

function scenarioKey(t) {
  let e = scenarioModifiers(t.scenario);
  let a =
    t.traffic.apply && t.traffic.speeds.size && !t.traffic.speedsStale ? `|live:${t.traffic.speedsAt}` : "";
  return `${[...e.closed].sort((r, i) => r - i).join(",")}|${[...e.restricted]
    .map(([r, i]) => `${r}:${i}`)
    .sort()
    .join(",")}${a}`;
}

function modifiersOf(t) {
  return {
    ...scenarioModifiers(t.scenario),
    liveSpeed: liveSpeedMap(),
  };
}

function mapThemeFor(basemap, uiTheme) {
  if (uiTheme === "dark") {
    return basemap;
  }
  if (basemap === "offline" || basemap === "ops" || basemap === "night") {
    return "paper";
  }
  if (basemap === "navy" || basemap === "osm-dark") {
    return "osm";
  }
  return basemap;
}

let sourcesCache = null;

function sourceOverlays(t) {
  let data = t.sources.llm.data;
  let data_1 = t.sources.historical.data;
  if (sourcesCache && sourcesCache.llm === data && sourcesCache.hist === data_1) {
    return sourcesCache.value;
  }
  let r = [];
  let i = (kind, features) => {
    let l = {
      kind,
      lines: [],
      points: [],
    };
    for (let c of features) {
      let s = c.geometry?.coordinates;
      switch (c.geometry?.type) {
        case "Point":
          l.points.push(s);
          break;
        case "MultiPoint":
          l.points.push(...s);
          break;
        case "LineString":
          l.lines.push(s);
          break;
        case "MultiLineString":
        case "Polygon":
          l.lines.push(...s);
          break;
        case "MultiPolygon":
          for (let d of s) {
            l.lines.push(...d);
          }
          break;
      }
    }
    r.push(l);
  };
  if (data) {
    i("llm", data.features);
  }
  if (data_1) {
    i("historical", data_1.features);
  }
  sourcesCache = {
    llm: data,
    hist: data_1,
    value: r.length ? r : null,
  };
  return sourcesCache.value;
}

export function categoryLabel(t) {
  return {
    all: "All facilities",
    health: "Hospital and clinics",
    police: "Police",
    fire: "Fire and rescue",
    apm: "APM/JPAM",
  }[t];
}

function excludeRegional(t) {
  return !!engine && engine.regionalEdges > 0 && !t.regional?.includeInStats;
}

const limitedToBoundary = (t) => !!t.boundary && t.boundary.limitAnalysis;

const inBoundary = (polygons, e, a) => polygons.some((r) => pointInPolygon(e, a, r));

let boundaryMaskCache = null;

function boundaryEdgeMask(t = getState()) {
  if (!engine || !t.boundary) {
    return null;
  }
  let Ct_net = engine.net;
  if (
    boundaryMaskCache &&
    boundaryMaskCache.boundary === t.boundary.polygons &&
    boundaryMaskCache.net === Ct_net
  ) {
    return boundaryMaskCache.mask;
  }
  let mask = new Uint8Array(Ct_net.nEdges);
  for (let r = 0; r < Ct_net.nEdges; r++) {
    let i = Ct_net.gOff[r];
    let n = Ct_net.gOff[r + 1];
    let o = Math.floor((i + n - 1) / 2);
    if (inBoundary(t.boundary.polygons, Ct_net.gLon[o], Ct_net.gLat[o])) {
      mask[r] = 1;
    }
  }
  boundaryMaskCache = {
    boundary: t.boundary.polygons,
    net: Ct_net,
    mask,
  };
  return mask;
}

let studyAreaCache = null;

export function studyArea(t = getState()) {
  if (!engine || !data || !t.boundary) {
    return null;
  }
  let Ct_net = engine.net;
  if (studyAreaCache && studyAreaCache.key === t.boundary.polygons && studyAreaCache.net === Ct_net) {
    return studyAreaCache.v;
  }
  let a = boundaryEdgeMask(t);
  let roadKmByGroup = {
    major: 0,
    primary: 0,
    link: 0,
    minor: 0,
    local: 0,
    service: 0,
  };
  let roadKm = 0;
  for (let o = 0; o < Ct_net.nEdges; o++) {
    if (!a[o] || Ct_net.eFlags[o] & 64) {
      continue;
    }
    let l = ROAD_GROUP[Ct_net.hwCodes[Ct_net.eHw[o]]] ?? "service";
    roadKmByGroup[l] += Ct_net.eLen[o] / 1000;
    roadKm += Ct_net.eLen[o] / 1000;
  }
  let v = {
    areaKm2: polygonsAreaKm2(t.boundary.polygons),
    fileAreaKm2: t.boundary.meta?.areaKm2 ?? null,
    roadKm,
    roadKmByGroup,
    facilitiesInside: data.facilities.filter((o) => inBoundary(t.boundary.polygons, o.lon, o.lat)).length,
    facilitiesTotal: data.facilities.length,
  };
  studyAreaCache = {
    key: t.boundary.polygons,
    net: Ct_net,
    v,
  };
  return v;
}

export function facilityInArea(t, e = getState()) {
  return !limitedToBoundary(e) || inBoundary(e.boundary.polygons, t.lon, t.lat);
}

export function outsideShare(edges, e = getState()) {
  let a = limitedToBoundary(e) ? boundaryEdgeMask(e) : null;
  if (!a || !engine) {
    return 0;
  }
  let r = 0;
  let i = 0;
  for (let n of expandEdges(edges)) {
    if (n >= a.length) {
      continue;
    }
    let o = engine.net.eLen[n];
    r += o;
    if (!a[n]) {
      i += o;
    }
  }
  if (r > 0) {
    return i / r;
  }
  return 0;
}

function analysisNodeMask(t) {
  if (!engine) {
    return;
  }
  let Ct_net = engine.net;
  let a = excludeRegional(t) ? engine.kulaiNodes : undefined;
  if (!t.boundary || !t.boundary.limitAnalysis) {
    return a;
  }
  let r = new Uint8Array(Ct_net.nNodes);
  for (let i = 0; i < Ct_net.nNodes; i++) {
    if (a && !a[i]) {
      continue;
    }
    let n = Ct_net.nodeLon[i];
    let o = Ct_net.nodeLat[i];
    for (let l of t.boundary.polygons) {
      if (pointInPolygon(n, o, l)) {
        r[i] = 1;
        break;
      }
    }
  }
  return r;
}

function distanceAtLocation({ net }, e, a, r) {
  let r_edge = r.edge;
  let o = net.eLen[r_edge];
  let l = a[net.eU[r_edge]] + r.t * o;
  if (!(net.eFlags[r_edge] & 1)) {
    l = Math.min(l, a[net.eV[r_edge]] + (1 - r.t) * o);
  }
  if (e.allowed[r_edge]) {
    return l;
  }
  return Infinity;
}

function analyse(t) {
  if (!engine || !data) {
    return null;
  }
  let e = performance.now();
  let a = engine;
  let a_net = a.net;
  let i = JSON.stringify(t.settings);
  let n = scenarioKey(t);
  let o = t.scenario.thresholdKm * 1000;
  let category = t.scenario.category;
  let c = memoized("base", i, () => a.model(t.settings, NO_MODIFIERS));
  let s = memoized("dis", i + n, () => {
    if (n === "|") {
      return c;
    }
    return a.model(t.settings, modifiersOf(t));
  });
  let d = t.boundary ? `${t.boundary.fileName}:${t.boundary.limitAnalysis}` : "none";
  let facLoc = memoized("facLoc", i + d, () =>
    a.facilityLocations(
      c,
      data.facilities.filter((K) => facilityInArea(K, t)),
    ),
  );
  let u = data.facilities.filter((K) => categoryMatches(K, category) && facLoc.has(K.id));
  let g = u.map((K) => facLoc.get(K.id));
  let p = excludeRegional(t);
  let x = limitedToBoundary(t) ? boundaryEdgeMask(t) : null;
  let y = memoized("edgeMask", `${d}:${p}:${a_net.nEdges}`, () => {
    if (!x) {
      if (p) {
        return a.kulaiEdges;
      }
      return undefined;
    }
    if (!p) {
      return x;
    }
    let K = new Uint8Array(a_net.nEdges);
    for (let xt = 0; xt < a_net.nEdges; xt++) {
      K[xt] = x[xt] && a.kulaiEdges[xt] ? 1 : 0;
    }
    return K;
  });
  let m = `${d}:${p}`;
  let f = memoized("mask", m, () => analysisNodeMask(t));
  let access = memoized("access", [i, n, category, o, m].join("#"), () => a.accessibility(c, s, g, o, f));
  let affected = memoized("affected", [i, n, category, o, m].join("#"), () => a.affectedRoads(access, 15));
  let gap = memoized("gap", [i, n, category, o, m, d].join("#"), () => serviceGaps(a_net, c, access, o, y));
  let facilityReach = memoized("reach", [i, n, o, p, d].join("#"), () =>
    data.facilities
      .filter((K) => facLoc.has(K.id))
      .map((K) => {
        let xt = facLoc.get(K.id);
        let baseKm = a.serviceArea(c, [xt], o, false, y).reachableM / 1000;
        let disKm = s === c ? baseKm : a.serviceArea(s, [xt], o, false, y).reachableM / 1000;
        return {
          id: K.id,
          name: K.name,
          category: K.category,
          baseKm,
          disKm,
        };
      }),
  );
  let components = memoized("comps", i + n + p, () => a.components(c, s, p ? a.kulaiNodes : undefined));
  let E = t.accessFacility && facLoc.has(t.accessFacility) ? t.accessFacility : null;
  let z = E ? [facLoc.get(E)] : g;
  let serviceLabel = E ? data.facilities.find((K) => K.id === E).name : categoryLabel(category);
  let kt = [i, o, E ?? category, p, d].join("#");
  let serviceBase = memoized("svcB", kt, () => {
    if (z.length) {
      return a.serviceArea(c, z, o, true, y);
    }
    return null;
  });
  let serviceDis = memoized("svcD", kt + n, () => {
    if (s === c) {
      return serviceBase;
    }
    if (z.length) {
      return a.serviceArea(s, z, o, true, y);
    }
    return null;
  });
  let t_route = t.route;
  let F = JSON.stringify([
    i,
    n,
    {
      ...t_route,
      option: 0,
    },
    category,
    t.traffic.speedsAt,
    t.traffic.speedsStale,
    d,
  ]);
  let route = memoized("route", F, () => {
    let K = {
      options: [],
      board: [],
      origin: null,
      originLabel: "",
      dest: null,
      baseline: null,
      disrupted: null,
      active: null,
      alternative: null,
      baselineOriginLabel: "",
      disruptedOriginLabel: "",
      message: "",
    };
    let xt = [];
    let ft = [];
    if (
      t_route.originMode === "facility" &&
      t_route.originFacilityId &&
      facLoc.has(t_route.originFacilityId)
    ) {
      xt = [facLoc.get(t_route.originFacilityId)];
      ft = [data.facilities.find((Ht) => Ht.id === t_route.originFacilityId).name];
    } else if (t_route.originMode === "nearest") {
      xt = g;
      ft = u.map((Ht) => Ht.name);
    } else if (t_route.originMode === "point" && t_route.originPoint) {
      let Ht = a.snap(c, t_route.originPoint[0], t_route.originPoint[1], "Selected origin point");
      if (Ht) {
        xt = [Ht];
        ft = ["Selected origin point"];
      }
    }
    let Xt = t_route.destPoint
      ? a.snap(c, t_route.destPoint[0], t_route.destPoint[1], "Incident location")
      : null;
    K.dest = Xt;
    if (!xt.length) {
      K.message = "Choose a starting facility or origin point.";
      return K;
    }
    if (!Xt) {
      K.message = t_route.destPoint
        ? "No routable road within 5 km of the selected point."
        : "Select a destination (incident) on the map.";
      return K;
    }
    let oe = a.route(c, t_route.objective, xt, Xt);
    K.baseline = oe;
    K.baselineOriginLabel = oe.sourceIndex >= 0 ? ft[oe.sourceIndex] : "";
    if (t_route.applyScenario && s !== c) {
      let Ht = a.route(s, t_route.objective, xt, Xt);
      K.disrupted = Ht;
      K.disruptedOriginLabel = Ht.sourceIndex >= 0 ? ft[Ht.sourceIndex] : "";
      K.active = Ht;
    } else {
      K.active = oe;
    }
    let K_active = K.active;
    K.origin = K_active.sourceIndex >= 0 ? xt[K_active.sourceIndex] : xt[0];
    K.originLabel = K_active.sourceIndex >= 0 ? ft[K_active.sourceIndex] : ft[0];
    if (t_route.showAlternative && K_active.status === "ok" && K.origin) {
      K.alternative = a.alternative(t_route.applyScenario ? s : c, t_route.objective, K.origin, Xt, K_active);
    }
    let ce = t_route.applyScenario ? s : c;
    let ve = t.traffic.speeds.size && !t.traffic.speedsStale ? t.traffic.speeds : null;
    let Xe = "the incident location";
    if (K_active.status === "ok") {
      let Ht = a.options(ce, t_route.objective, xt, Xt).filter((pe) => pe.status === "ok");
      let Ve = Ht.map((pe) => new Set(pe.pieces.map((no) => no.edge)));
      K.options = Ht.map((pe, no) => {
        let normalTimeS = 0;
        for (let Se of pe.pieces) {
          normalTimeS += Math.abs(Se.t1 - Se.t0) * c.rawTime[Se.edge];
        }
        let oo = routeLiveStats(
          a_net.eLen,
          ce.rawTime,
          ce.speedSource,
          pe.pieces,
          (Se) => ve?.get(Se)?.freeFlow,
        );
        let an = pe.pieces.filter((Se) => Ve.every((ia, eu) => eu === no || !ia.has(Se.edge)));
        if (!an.length) {
          an = pe.pieces;
        }
        let lo = an.reduce((acc, item) => acc + Math.abs(item.t1 - item.t0) * a_net.eLen[item.edge], 0);
        let Rl = 0;
        let rn = an[0];
        for (let Se of an) {
          Rl += Math.abs(Se.t1 - Se.t0) * a_net.eLen[Se.edge];
          rn = Se;
          if (Rl >= lo / 2) {
            break;
          }
        }
        let nn = edgeSlice(a_net, rn.edge, rn.t0, rn.t1);
        return {
          route: pe,
          via: viaName(a_net, pe),
          normalTimeS,
          liveShare: oo.liveShare,
          liveEta: isLiveEta(oo.liveShare, LIVE_SHARE),
          trafficDelayS: oo.delayS,
          outsideM: x
            ? pe.pieces.reduce(
                (acc, piece) =>
                  acc +
                  (piece.edge < x.length && x[piece.edge]
                    ? 0
                    : Math.abs(piece.t1 - piece.t0) * a_net.eLen[piece.edge]),
                0,
              )
            : 0,
          congestion: routeCongestion(a_net, pe, ve, congestionClass),
          steps: a.directions(ce, pe, Xe),
          anchor: nn[Math.floor(nn.length / 2)],
        };
      });
    }
    K.board = data.facilities
      .filter((Ht) => facLoc.has(Ht.id))
      .map((Ht) => {
        let Ve = a.route(ce, "time", [facLoc.get(Ht.id)], Xt);
        let liveShare =
          Ve.status === "ok"
            ? routeLiveStats(a_net.eLen, ce.rawTime, ce.speedSource, Ve.pieces, () => {}).liveShare
            : 0;
        return {
          id: Ht.id,
          name: Ht.name,
          category: Ht.category,
          timeS: Ve.status === "ok" ? Ve.timeS : null,
          lengthM: Ve.status === "ok" ? Ve.lengthM : null,
          liveShare,
          liveEta: isLiveEta(liveShare, LIVE_SHARE),
        };
      })
      .sort((Ht, Ve) => (Ht.timeS ?? Infinity) - (Ve.timeS ?? Infinity));
    return K;
  });
  let population = null;
  if (t.population) {
    let K = [i, n, category, o, t.population.fileName, t.population.field, d].join("#");
    population = memoized("pop", K, () => {
      let xt = [0, 0, 0, 0];
      let withinTBase = 0;
      let withinTDis = 0;
      let unmatched = 0;
      let total = 0;
      for (let ce of t.population.points.filter(
        (ve) => !limitedToBoundary(t) || inBoundary(t.boundary.polygons, ve.lon, ve.lat),
      )) {
        total += ce.value;
        let ve = a.snap(c, ce.lon, ce.lat, "pop", 1000);
        if (!ve) {
          unmatched += ce.value;
          continue;
        }
        let Xe = distanceAtLocation(a, c, access.baseDist, ve);
        let Ht = distanceAtLocation(a, s, access.disDist, ve);
        if (Xe <= o) {
          withinTBase += ce.value;
        }
        if (Ht <= o) {
          withinTDis += ce.value;
        }
        let Ve = classifyDelta(Xe, Ht, o);
        if (Ve >= 0) {
          xt[Ve] += ce.value;
        } else {
          unmatched += ce.value;
        }
      }
      return {
        total,
        withinTBase,
        withinTDis,
        byClass: xt,
        unmatched,
      };
    });
  }
  let q = scenarioModifiers(t.scenario);
  let lt = 0;
  let restrictedKm = 0;
  for (let K of q.closed) {
    lt += a_net.eLen[K] / 1000;
  }
  for (let K of q.restricted.keys()) {
    restrictedKm += a_net.eLen[K] / 1000;
  }
  let set = new Set();
  for (let K of t.scenario.disruptions) {
    if (K.reopened) {
      expandEdges(K.edges).forEach((xt) => set.add(xt));
    }
  }
  let summary = {
    closedSegments: q.closed.size,
    restrictedSegments: q.restricted.size,
    reopenedSegments: set.size,
    closedKm: lt,
    restrictedKm,
    components,
    facilitiesReduced: facilityReach.filter((K) => K.disKm < K.baseKm - 0.001).length,
    thresholdKm: t.scenario.thresholdKm,
    category,
    nodesConsidered: access.nodesConsidered,
    withinTBase: access.withinT.base,
    withinTDis: access.withinT.dis,
    disconnectedNodes: access.counts[IMPACT.DISCONNECTED],
    meanDeltaM: access.meanDeltaM,
    maxDeltaM: access.maxDeltaM,
    activeDisruptions: t.scenario.disruptions.filter((K) => !K.reopened).length,
  };
  return {
    version: (results?.version ?? 0) + 1,
    base: c,
    dis: s,
    facLoc,
    summary,
    facilityReach,
    access,
    gap,
    affected,
    serviceBase,
    serviceDis,
    serviceLabel,
    route,
    population,
    ms: performance.now() - e,
  };
}

let runTimer = 0;

function scheduleAnalysis() {
  if (!runTimer) {
    runTimer = window.setTimeout(() => {
      runTimer = 0;
      try {
        results = analyse(getState());
      } catch (error) {
        console.error(error);
        toast(`Analysis failed: ${error.message}`, "warn");
      }
      resultListeners.forEach((t) => t());
      updateMapOverlays();
    }, 16);
  }
}

function disruptionShapes(t) {
  if (!engine) {
    return [];
  }
  let Ct_net = engine.net;
  let a = [];
  for (let r of t.scenario.disruptions) {
    if (r.reopened || r.statusUnknown) {
      continue;
    }
    let i = null;
    if (r.point) {
      i = [r.point[0], r.point[1]];
    } else if (r.polygon?.length) {
      i = [
        r.polygon.reduce((acc, item) => acc + item[0], 0) / r.polygon.length,
        r.polygon.reduce((acc, item) => acc + item[1], 0) / r.polygon.length,
      ];
    } else if (r.edges.length) {
      let n = r.edges[Math.floor(r.edges.length / 2)];
      if (n >= 0 && n < Ct_net.nEdges) {
        let o = Math.floor((Ct_net.gOff[n] + Ct_net.gOff[n + 1] - 1) / 2);
        i = [Ct_net.gLon[o], Ct_net.gLat[o]];
      }
    }
    if (i) {
      a.push({
        lon: i[0],
        lat: i[1],
        closed: r.status === "closed",
        live: r.source === "Live (TomTom)",
      });
    }
  }
  return a;
}

export function polylineLength(t) {
  if (!t || t.length < 2) {
    return 0;
  }
  let e = 0;
  for (let a = 1; a < t.length; a++) {
    let [r, i] = t[a - 1];
    let [n, o] = t[a];
    let l = Math.PI / 180;
    let c = (o - i) * l;
    let s = (n - r) * l;
    let d = Math.sin(c / 2) ** 2 + Math.cos(i * l) * Math.cos(o * l) * Math.sin(s / 2) ** 2;
    e += 2 * 6371008.8 * Math.asin(Math.sqrt(d));
  }
  return e;
}

let hoverEdge = null;

function updateMapOverlays() {
  if (!engine || !mainMap) {
    return;
  }
  let t = getState();
  let e = results;
  let closed = [];
  let closedVerified = [];
  let restricted = [];
  let reopened = [];
  for (let v of t.scenario.disruptions) {
    let b = expandEdges(v.edges);
    if (v.reopened || v.statusUnknown) {
      reopened.push(...b);
    } else if (v.status === "closed" && v.source === "Live (TomTom)") {
      closedVerified.push(...b);
    } else if (v.status === "closed") {
      closed.push(...b);
    } else {
      restricted.push(...b);
    }
  }
  let o = e?.route;
  let c = currentVariant() === "route" && o?.options.length ? o.options : null;
  let s = c ? Math.min(t.route.option, c.length - 1) : 0;
  let d = c ? c[s] : null;
  let h = d ? d.route : o?.active?.status === "ok" ? o.active : null;
  let u =
    o && t.route.compareBaseline && o.disrupted && o.baseline?.status === "ok" && o.disrupted !== o.baseline;
  let g = !!(
    o?.disrupted &&
    o.baseline?.status === "ok" &&
    o.disrupted.status === "ok" &&
    Math.abs(o.disrupted.lengthM - o.baseline.lengthM) > 1
  );
  let t_pending = t.pending;
  let facilities = getData().facilities;
  let y = facilities
    .filter((v) => categoryMatches(v, t.scenario.category) && facilityInArea(v, t))
    .map((v) => v.id);
  let m = {
    closed,
    closedVerified,
    restricted,
    reopened,
    pending: t_pending
      ? {
          edges: expandEdges(t_pending.edges),
          point: t_pending.point,
          polygon: t_pending.polygon,
        }
      : null,
    disruptionShapes: t.scenario.disruptions
      .filter((v) => v.point || v.polygon)
      .map((v) => ({
        point: v.point,
        polygon: v.polygon,
        active: !v.reopened,
      })),
    highlightEdges: t.highlight ? expandEdges(t.highlight.edges) : [],
    trafficSpeeds: t.traffic.speeds.size ? t.traffic.speeds : null,
    incidents: t.traffic.incidents.length
      ? t.traffic.incidents.map((v) => ({
          id: v.id,
          category: v.category,
          magnitude: v.magnitude,
          label: v.categoryLabel,
          point:
            v.geometry.type === "Point"
              ? v.geometry.coordinates
              : v.geometry.coordinates[Math.floor(v.geometry.coordinates.length / 2)],
          line: v.geometry.type === "LineString" ? v.geometry.coordinates : null,
        }))
      : null,
    routePrimary: h ? h.coords : null,
    routeRole: u || g || (c && s > 0) ? "alternative" : "original",
    routeBaseline: u ? o.baseline.coords : null,
    routeAlternative: !c && o?.alternative?.route ? o.alternative.route.coords : null,
    routeOptions:
      c && t.route.showAlternative !== false
        ? c.map((v, b) => ({
            coords: v.route.coords,
            label: `${Math.max(1, Math.round(v.route.timeS / 60))} min`,
            selected: b === s,
            anchor: v.anchor,
          }))
        : c
          ? [
              {
                coords: d.route.coords,
                label: `${Math.max(1, Math.round(d.route.timeS / 60))} min`,
                selected: true,
                anchor: d.anchor,
              },
            ]
          : null,
    routeCongestion:
      d && t.traffic.speeds.size && !t.traffic.speedsStale
        ? d.congestion.stretches.filter((v) => v.cls >= 0)
        : null,
    userLocation: t.userLocation,
    tomtomRoutes:
      t.trafficRoute?.status === "ok" &&
      o?.origin &&
      t.route.destPoint &&
      t.trafficRoute.key === routeKey([o.origin.lon, o.origin.lat], t.route.destPoint)
        ? t.trafficRoute.routes
            .filter((v) => v.coords.length >= 2)
            .map((v) => ({
              coords: v.coords,
              primary: v.primary,
            }))
        : null,
    sourceFeatures: sourceOverlays(t),
    ...emergencyOverlays(t),
    selectedFacility: t.selectedFacility,
    origin: o?.origin && (h || o.baseline) ? [o.origin.lon, o.origin.lat] : t.route.originPoint,
    destination: t.route.destPoint,
    boundary: t.boundary?.polygons ?? null,
    population: t.population?.points ?? null,
    drawing: t.drawing,
    measure: t.measure,
    disruptionMarkers: disruptionShapes(t),
  };
  {
    let v = currentVariant();
    let analysisLeft = null;
    let analysisRight = null;
    if (e && v !== "overview") {
      let S = t.analysisView;
      if (S === "service-baseline" && e.serviceBase) {
        analysisRight = {
          kind: "coverage",
          pieces: e.serviceBase.pieces,
          label: "Baseline service area",
        };
      }
      if (S === "service-disrupted" && e.serviceDis) {
        analysisRight = {
          kind: "coverage",
          pieces: e.serviceDis.pieces,
          label: "Disrupted service area",
        };
      }
      if (S === "impact" && t.scenario.disruptions.some((E) => !E.reopened)) {
        analysisRight = {
          kind: "impact",
          edgeClass: e.access.edgeClass,
          label: "Accessibility impact",
        };
      }
      if (S === "gap") {
        analysisRight = {
          kind: "gap",
          edgeClass: e.gap.edgeClass,
          label: "Service gaps",
        };
      }
      if (t.swipe && v === "access" && e.serviceBase) {
        analysisLeft = {
          kind: "coverage",
          pieces: e.serviceBase.pieces,
          label: "Baseline",
        };
        if (S !== "impact" && e.serviceDis) {
          analysisRight = {
            kind: "coverage",
            pieces: e.serviceDis.pieces,
            label: "Disrupted",
          };
        }
      }
    }
    let N =
      v === "access" && t.accessFacility
        ? [t.accessFacility]
        : v === "gis" || v === "access"
          ? y
          : v === "overview" && t.highlightCategory
            ? facilities.filter((S) => S.category === t.highlightCategory).map((S) => S.id)
            : null;
    mainMap.setStudyMask(limitedToBoundary(t) ? boundaryEdgeMask(t) : null, true);
    mainMap.set({
      ...m,
      analysisLeft,
      analysisRight,
      focusFacilities: N && N.length < facilities.length ? N : null,
      heat:
        t.facilityHeat && v === "access"
          ? facilities.filter((S) => facilityInArea(S, t)).map((S) => [S.lon, S.lat])
          : null,
    });
    mainMap.setSwipe(t.swipe && v === "access");
    mainMap.setLayers(t.layers);
    mainMap.setUiLight(t.uiTheme === "light");
    mainMap.setTheme(mapThemeFor(t.basemap, t.uiTheme));
    mainMap.setTool(t.tool);
  }
  let f = o?.active?.status === "ok" ? o.active : null;
  if (h && f && f !== hoverEdge && (t.section === "road-simulation" || t.section === "accessibility")) {
    mainMap.fitCoords(c && t.route.showAlternative ? c.flatMap((v) => v.route.coords) : h.coords, 70);
  }
  hoverEdge = f;
}

function emergencyOverlays(t) {
  let t_emergency = t.emergency;
  let e_report = t_emergency.report;
  let r = e_report && t_emergency.showRoutes ? nearestHelp(e_report.lon, e_report.lat) : null;
  let i = t.section === "emergency" || !!t_emergency.console.facilityId;
  let n = (o) => !Object.values(o.statuses).some((l) => l.status === "resolved");
  return {
    reportPoint: e_report ? [e_report.lon, e_report.lat] : null,
    helpRoutes:
      r && r.perCategory.length
        ? r.perCategory.map((o, l) => ({
            coords: o.coords,
            primary: l === 0,
          }))
        : null,
    signals:
      i && t_emergency.signals.length
        ? t_emergency.signals.map((o) => ({
            lon: o.lon,
            lat: o.lat,
            open: n(o),
            alert: o.id === t_emergency.alertId,
          }))
        : null,
  };
}

function describeEdges(t) {
  if (!engine) {
    return "";
  }
  let e = [...new Set(t.map((a) => engine.edgeLabel(a)))];
  return e.slice(0, 3).join(", ") + (e.length > 3 ? ` +${e.length - 3} more` : "");
}

function previewPending() {
  let t = getState();
  if (!engine || !results || !t.pending?.point) {
    return;
  }
  let [e, a] = t.pending.point;
  let r = engine.edgesNearPoint(results.base, e, a, t.draftRadius);
  setState({
    pending: {
      ...t.pending,
      point: [e, a, t.draftRadius],
      edges: r,
      label: describeEdges(r) || "No road within radius",
    },
  });
}

export function finishDrawing() {
  let t = getState();
  if (!engine || !results || !t.drawing || t.drawing.length < 3) {
    toast("Draw at least three points to define an affected area.", "warn");
    return;
  }
  let polygon = [...t.drawing, t.drawing[0]];
  let a = engine.edgesInPolygon(results.base, polygon);
  setState({
    drawing: null,
    pending: {
      mode: "area",
      edges: a,
      polygon,
      label: describeEdges(a) || "No road inside area",
    },
  });
}

function onMapClick(t, e) {
  let a = getState();
  if (!(!engine || !results)) {
    switch (a.tool) {
      case "select-segments": {
        if (t.edge === null) {
          return;
        }
        if (!results.base.allowed[t.edge]) {
          toast(
            "That segment is excluded from the routable network under the current access settings.",
            "warn",
          );
          return;
        }
        let r = a.pending?.mode === "segments" ? a.pending.edges : [];
        let i = r.includes(t.edge) ? r.filter((n) => n !== t.edge) : [...r, t.edge];
        setState({
          pending: i.length
            ? {
                mode: "segments",
                edges: i,
                label: describeEdges(i),
              }
            : null,
        });
        return;
      }
      case "point": {
        let r = engine.edgesNearPoint(results.base, t.lon, t.lat, a.draftRadius);
        setState({
          pending: {
            mode: "point",
            edges: r,
            point: [t.lon, t.lat, a.draftRadius],
            label: describeEdges(r) || "No road within radius",
          },
        });
        return;
      }
      case "area": {
        if (e) {
          finishDrawing();
          return;
        }
        let r = a.drawing ?? [];
        if (r.length >= 3) {
          let i = r[0];
          let n = (t.lon - i[0]) * 111320;
          let o = (t.lat - i[1]) * 110574;
          if (Math.hypot(n, o) / t.mpp < 12) {
            finishDrawing();
            return;
          }
        }
        setState({
          drawing: [...r, [t.lon, t.lat]],
        });
        return;
      }
      case "pick-origin":
        setState({
          route: {
            ...a.route,
            originMode: "point",
            originPoint: [t.lon, t.lat],
          },
          tool: "pan",
        });
        return;
      case "pick-destination":
        setState({
          route: {
            ...a.route,
            destPoint: [t.lon, t.lat],
          },
          tool: "pan",
        });
        return;
      case "measure":
        if (e) {
          return;
        }
        setState({
          measure: [...(a.measure ?? []), [t.lon, t.lat]],
        });
        return;
      default:
        if (e) {
          return;
        }
        if (a.section === "emergency" && !t.facilityId) {
          setState({
            emergency: {
              ...a.emergency,
              report: {
                lon: t.lon,
                lat: t.lat,
                label: t.edge !== null && engine ? engine.edgeLabel(t.edge) : "Selected place",
              },
              showRoutes: true,
            },
            inspect: null,
          });
          return;
        }
        setState({
          inspect: {
            lon: t.lon,
            lat: t.lat,
            edge: t.edge,
            facilityId: t.facilityId,
            variant: t.source,
          },
          selectedFacility: t.facilityId ?? a.selectedFacility,
        });
    }
  }
}

export function initData(t) {
  data = t;
  engine = new NetworkEngine(t);
  let nEdges = t.net.nEdges;
  let a = (n, o) => {
    o.push(n);
    for (let l of aliasEdges.get(n) ?? []) {
      a(l, o);
    }
    return o;
  };
  setEdgeExpander((n) => {
    if (n >= 0 && n < (engine?.net.nEdges ?? nEdges)) {
      if (aliasEdges.size) {
        return a(n, []);
      }
      return [n];
    }
    return [];
  });
  let r = builtInBoundary();
  if (r && !getState().boundary) {
    setState({
      boundary: r,
    });
  }
  let i = getState();
  subscribe(() => {
    let n = getState();
    let o =
      n.scenario !== i.scenario ||
      n.settings !== i.settings ||
      n.route !== i.route ||
      n.accessFacility !== i.accessFacility ||
      n.boundary !== i.boundary ||
      n.population !== i.population ||
      n.runCounter !== i.runCounter ||
      n.regional !== i.regional ||
      n.traffic.speeds !== i.traffic.speeds ||
      n.traffic.apply !== i.traffic.apply ||
      n.traffic.speedsStale !== i.traffic.speedsStale;
    let l =
      n.section !== i.section ||
      n.pending !== i.pending ||
      n.highlight !== i.highlight ||
      n.selectedFacility !== i.selectedFacility ||
      n.layers !== i.layers ||
      n.basemap !== i.basemap ||
      n.uiTheme !== i.uiTheme ||
      n.tool !== i.tool ||
      n.drawing !== i.drawing ||
      n.measure !== i.measure ||
      n.highlightCategory !== i.highlightCategory ||
      n.facilityHeat !== i.facilityHeat ||
      n.analysisView !== i.analysisView ||
      n.swipe !== i.swipe ||
      n.traffic !== i.traffic ||
      n.userLocation !== i.userLocation ||
      n.trafficRoute !== i.trafficRoute ||
      n.sources !== i.sources ||
      n.emergency !== i.emergency;
    if (n.draftRadius !== i.draftRadius && n.pending?.point) {
      queueMicrotask(previewPending);
    }
    i = n;
    if (o) {
      scheduleAnalysis();
    } else if (l) {
      updateMapOverlays();
    }
  });
  scheduleAnalysis();
  return {
    engine: engine,
  };
}

export function builtInBoundary() {
  if (!data?.boundary) {
    return null;
  }
  try {
    let t = readBoundaryFile("kulai_boundary.json", data.boundary);
    let e = boundaryProperties(data.boundary);
    let a = (r) => {
      if (typeof r === "string") {
        return r;
      }
      return "";
    };
    return {
      name: a(e.name_en) || t.name,
      fileName: "kulai_boundary.json",
      polygons: t.polygons,
      limitAnalysis: true,
      featureCount: t.featureCount,
      builtIn: true,
      meta: {
        source: a(e.source),
        sourceUrl: a(e.source_url),
        note: a(e.source_note),
        areaKm2: typeof e.area_km2_approx === "number" ? e.area_km2_approx : null,
      },
    };
  } catch {
    return null;
  }
}

export function attachMap(t) {
  if (!engine || !data) {
    return null;
  }
  let e = mainMap;
  if (!e) {
    e = new MapEngine();
    e.id = "main";
    let a = getState().boundary;
    if (a) {
      let r = a.polygons.flatMap((i) => i[0]);
      e.initialBBox = [
        Math.min(...r.map((i) => i[0])),
        Math.min(...r.map((i) => i[1])),
        Math.max(...r.map((i) => i[0])),
        Math.max(...r.map((i) => i[1])),
      ];
    }
    e.setData(data.net, data.context, data.facilities);
    e.hitEdge = (r, i, n) => {
      let o = engine;
      if (!o) {
        return null;
      }
      let l =
        results && results.base.net === o.net ? results.base : o.model(getState().settings, NO_MODIFIERS);
      let c = o.snap(l, r, i, "hit", n);
      if (c) {
        return c.edge;
      }
      let s = o.index.nearest(...projectLonLat(r, i), () => true, n);
      if (s) {
        return s.edge;
      }
      return null;
    };
    e.on({
      option: (option) =>
        setState((i) => ({
          route: {
            ...i.route,
            option,
          },
        })),
      click: (r) => onMapClick(r, false),
      dblclick: (r) => onMapClick(r, true),
      hover: (r) =>
        setState({
          cursor: r
            ? {
                lon: r.lon,
                lat: r.lat,
              }
            : null,
        }),
    });
    mainMap = e;
  }
  e.mount(t);
  updateMapOverlays();
  return e;
}

function projectLonLat(t, e) {
  return toUTM(t, e);
}

export function markRun() {
  setState((t) => ({
    runCounter: t.runCounter + 1,
    lastRunAt: new Date().toISOString(),
  }));
}

export function scenarioSummary(t) {
  if (!engine || !data || !results) {
    return null;
  }
  let e = getState();
  let a = scenarioModifiers(t);
  let r = costModelFor(e, a);
  let i = t.thresholdKm * 1000;
  let n = data.facilities
    .filter((s) => categoryMatches(s, t.category) && results.facLoc.has(s.id))
    .map((s) => results.facLoc.get(s.id));
  let o = engine.accessibility(results.base, r, n, i);
  let l = 0;
  for (let s of a.closed) {
    l += engine.net.eLen[s] / 1000;
  }
  let facilitiesReduced = 0;
  for (let s of data.facilities) {
    let d = results.facLoc.get(s.id);
    if (!d) {
      continue;
    }
    let h = engine.serviceArea(results.base, [d], i, false).reachableM;
    if (engine.serviceArea(r, [d], i, false).reachableM < h - 1) {
      facilitiesReduced++;
    }
  }
  return {
    closedKm: l,
    closed: a.closed.size,
    restricted: a.restricted.size,
    withinT: o.withinT.dis,
    considered: o.nodesConsidered,
    disconnected: o.counts[3],
    significant: o.counts[2],
    reduced: o.counts[1],
    meanDeltaM: o.meanDeltaM,
    facilitiesReduced,
  };
}

function costModelFor(t, e) {
  return engine.model(t.settings, e);
}
