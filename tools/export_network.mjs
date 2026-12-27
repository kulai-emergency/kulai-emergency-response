#!/usr/bin/env node
// Export the dashboard's Kulai road network for the Python backend.
//
// Reads the dashboard's own data (frontend/data/*.json, from OpenStreetMap) and builds it with the dashboard's own
// engine (tools/engine.mjs, bundled from the dashboard sources), so the backend uses exactly the roads, speeds,
// facility locations and road-class rules the dashboard uses. Nothing here invents roads, speeds or places.
//
//   node tools/export_network.mjs            ->  backend/data/kulai_network.json.gz
//
// Run it again only when the dashboard's road data changes.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import * as E from "./engine.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const J = (p) => JSON.parse(readFileSync(join(ROOT, p), "utf8"));
const raw = J("frontend/data/network.json");
const data = {
  net: E.decodeNetwork(raw),
  context: E.decodeContext(J("frontend/data/context.json"), raw.meta.highway_codes),
  facilities: J("frontend/data/facilities.json"),
  population: J("frontend/data/population.json"),
  audit: J("frontend/data/audit.json"),
  boundary: null,
  loadedAt: new Date(),
};
const eng = new E.NetworkEngine(data);
const net = eng.net;
const base = eng.model(E.DEFAULT_SETTINGS, E.NO_MODIFIERS);
const facLoc = eng.facilityLocations(base, data.facilities);
const mc = eng.mainComponent(base);

// approximate district boundary (same file as the dashboard)
const gj = J("frontend/data/kulai_boundary.json");
const geoms = gj.type === "FeatureCollection" ? gj.features.map((f) => f.geometry) : gj.type === "Feature" ? [gj.geometry] : [gj];
const polygons = [];
for (const g of geoms) {
  if (g?.type === "Polygon") polygons.push(g.coordinates);
  else if (g?.type === "MultiPolygon") polygons.push(...g.coordinates);
}
const inside = (lon, lat) => !polygons.length || polygons.some((p) => E.pointInPolygon(lon, lat, p));
const nodeInArea = new Uint8Array(net.nNodes);
for (let i = 0; i < net.nNodes; i++) nodeInArea[i] = eng.kulaiNodes[i] && inside(net.nodeLon[i], net.nodeLat[i]) ? 1 : 0;

// emergency-corridor weight of every edge (same rule as the cloud collector): number of road nodes inside the
// study area whose fastest route from the nearest facility runs over the edge, on the modelled network
const g = eng.graph;
const arcFrom = new Int32Array(g.outEdge.length);
for (let i = 0; i < net.nNodes; i++) for (let k = g.outStart[i]; k < g.outStart[i + 1]; k++) arcFrom[k] = i;
const seeds = [];
[...facLoc.values()].forEach((l, i) => seeds.push(...E.seedsFrom(net, base, "time", l, i)));
const res = E.dijkstra(g, base.time, seeds);
const order = [];
for (let i = 0; i < net.nNodes; i++) if (Number.isFinite(res.dist[i])) order.push(i);
order.sort((a, b) => res.dist[b] - res.dist[a]);
const count = new Float64Array(net.nNodes);
for (const i of order) count[i] += nodeInArea[i];
const importance = new Int32Array(net.nEdges);
for (const i of order) {
  const a = res.predArc[i];
  if (a < 0) continue;
  count[arcFrom[a]] += count[i];
  importance[g.outEdge[a]] += count[i];
}

// string tables
const names = [""];
const nameIdx = new Map([["", 0]]);
const idx = (s) => {
  const k = String(s ?? "");
  if (!nameIdx.has(k)) { nameIdx.set(k, names.length); names.push(k); }
  return nameIdx.get(k);
};
const classes = raw.meta.highway_codes;

// per-edge attributes
const MATCH = new Set(["motorway", "motorway_link", "trunk", "trunk_link", "primary", "primary_link", "secondary", "secondary_link", "tertiary", "tertiary_link", "unclassified", "residential", "road"]);
const n = net.nEdges;
const edges = { u: [], v: [], len: [], oneway: [], allowed: [], snapOk: [], matchOk: [], kulai: [], speed: [], speedSource: [], hw: [], label: [], via: [], importance: [] };
const geom = { off: [0], lon: [], lat: [] };
for (let e = 0; e < n; e++) {
  const w = net.ways[net.eWay[e]];
  edges.u.push(net.eU[e]);
  edges.v.push(net.eV[e]);
  edges.len.push(Math.round(net.eLen[e] * 100) / 100);
  edges.oneway.push(net.eFlags[e] & E.FLAG_ONEWAY ? 1 : 0);
  edges.allowed.push(base.allowed[e]);
  edges.snapOk.push(base.allowed[e] === 1 && mc.comp[net.eU[e]] === mc.largest ? 1 : 0);
  edges.matchOk.push(MATCH.has(w.highway) && eng.kulaiEdges[e] ? 1 : 0);
  edges.kulai.push(eng.kulaiEdges[e]);
  edges.speed.push(Math.round(base.speedKmh[e] * 100) / 100);
  edges.speedSource.push(base.speedSource[e]);
  edges.hw.push(classes.indexOf(w.highway));
  edges.label.push(idx(eng.edgeLabel(e)));
  // the name the dashboard uses to say "via ..." for a route
  edges.via.push(idx(w.ref && /^(motorway|trunk|primary)/.test(w.highway) ? `${/^\d+$/.test(w.ref) ? "Route " : ""}${w.ref}` : w.name || ""));
  edges.importance.push(importance[e]);
  for (let k = net.gOff[e]; k < net.gOff[e + 1]; k++) {
    geom.lon.push(Math.round(net.gLon[k] * 1e6));
    geom.lat.push(Math.round(net.gLat[k] * 1e6));
  }
  geom.off.push(geom.lon.length);
}
// delta-encode geometry for size
const delta = (a) => a.map((x, i) => (i === 0 ? x : x - a[i - 1]));

// facilities with their road location
const facilities = data.facilities.map((f) => {
  const l = facLoc.get(f.id);
  return {
    id: f.id, name: f.name, category: f.category, lon: f.lon, lat: f.lat,
    loc: l ? { edge: l.edge, t: +l.t.toFixed(6), lon: +l.lon.toFixed(6), lat: +l.lat.toFixed(6), snapDistanceM: +(l.snapDistance ?? 0).toFixed(1) } : null,
  };
});

// monitoring points: one on a main road at each key place, then the dashboard's own sample points ranked by
// emergency-corridor weight, at least 1.2 km apart (TomTom Flow Segment Data reads the road nearest the point)
const MAIN = new Set(["motorway", "trunk", "primary", "secondary"]);
const places = J("backend/data/places.json").places;
const chosen = [];
const far = (x, y, m) => chosen.every((c) => Math.hypot(c.x - x, c.y - y) >= m);
for (const p of places) {
  const [px, py] = E.toUTM(p.lon, p.lat);
  const hit = eng.index.nearest(px, py, (e) => MAIN.has(net.ways[net.eWay[e]].highway) && base.allowed[e] === 1 && eng.kulaiEdges[e] === 1, 3000);
  if (!hit) { console.warn(`no main road within 3 km of ${p.name}`); continue; }
  const [lon, lat] = E.pointAt(net, hit.edge, 0.5);
  const [x, y] = E.toUTM(lon, lat);
  if (!far(x, y, 600)) continue;
  chosen.push({ id: `p-${p.id}`, kind: "place", place: p.id, placeName: p.name, lon, lat, x, y, edge: hit.edge, highway: net.ways[net.eWay[hit.edge]].highway, distanceFromPlaceM: Math.round(hit.distance) });
}
const cands = E.speedSamplePoints(eng).map((p) => ({ ...p, importance: importance[p.edge] })).filter((p) => p.importance > 0)
  .sort((a, b) => b.importance - a.importance || a.edge - b.edge);
for (const p of cands) {
  if (chosen.length >= 40) break;
  const [x, y] = E.toUTM(p.lon, p.lat);
  if (!far(x, y, 1200)) continue;
  chosen.push({ id: `e${p.edge}`, kind: "corridor", lon: p.lon, lat: p.lat, x, y, edge: p.edge, highway: p.highway });
}
const monitoringPoints = chosen.map((p, i) => ({
  id: p.id, rank: i + 1, kind: p.kind, place: p.place ?? null, placeName: p.placeName ?? null,
  lon: +p.lon.toFixed(6), lat: +p.lat.toFixed(6), edge: p.edge, highway: p.highway, road: eng.edgeLabel(p.edge),
  importance: importance[p.edge], distanceFromPlaceM: p.distanceFromPlaceM ?? null,
}));

const out = {
  format: "kulai-network/1",
  meta: {
    source: raw.meta.source, osmTimestamp: raw.meta.osm_timestamp ?? null, exportedAt: new Date().toISOString(),
    builtWith: "dashboard engine (tools/engine.mjs), DEFAULT_SETTINGS: OSM maxspeed where tagged, else the documented road-class speeds",
    nodes: net.nNodes, edges: n, facilities: facilities.length, monitoringPoints: monitoringPoints.length,
    speedsByClass: E.DEFAULT_SETTINGS.speeds,
    importance: "Emergency-corridor weight: road nodes inside the approximate boundary whose fastest modelled route from the nearest facility uses the edge.",
  },
  classes, names,
  nodes: { lon: delta(Array.from(net.nodeLon, (x) => Math.round(x * 1e6))), lat: delta(Array.from(net.nodeLat, (x) => Math.round(x * 1e6))), inArea: Array.from(nodeInArea) },
  edges,
  geometry: { off: geom.off, lon: delta(geom.lon), lat: delta(geom.lat) },
  facilities, monitoringPoints, places,
};
const buf = gzipSync(Buffer.from(JSON.stringify(out)), { level: 9 });
writeFileSync(join(ROOT, "backend/data/kulai_network.json.gz"), buf);
console.log(JSON.stringify({
  nodes: net.nNodes, edges: n, facilities: facilities.length, located: facilities.filter((f) => f.loc).length,
  monitoringPoints: monitoringPoints.length, places: monitoringPoints.filter((p) => p.kind === "place").map((p) => `${p.placeName}: ${p.road} (${p.highway}, ${p.distanceFromPlaceM} m)`),
  topCorridors: monitoringPoints.filter((p) => p.kind === "corridor").slice(0, 8).map((p) => `${p.road} (${p.highway})`),
  bytes: buf.length,
}, null, 2));
