#!/usr/bin/env node
// Writes backend/tests/fixtures/engine_reference.json: answers of the dashboard engine (tools/engine.mjs) that the
// Python port must reproduce (route times with alternatives from each facility type to each key place, TomTom-line
// matching, and the 10-minute accessibility count). Run after tools/export_network.mjs.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as E from "./engine.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const J = (p) => JSON.parse(readFileSync(join(ROOT, p), "utf8"));
const raw = J("frontend/data/network.json");
const data = {
  net: E.decodeNetwork(raw), context: E.decodeContext(J("frontend/data/context.json"), raw.meta.highway_codes),
  facilities: J("frontend/data/facilities.json"), population: J("frontend/data/population.json"), audit: J("frontend/data/audit.json"), boundary: null, loadedAt: new Date(),
};
const eng = new E.NetworkEngine(data);
const base = eng.model(E.DEFAULT_SETTINGS, E.NO_MODIFIERS);
const facLoc = eng.facilityLocations(base, data.facilities);
const places = J("backend/data/places.json").places;

const routes = [];
for (const cat of ["fire", "health", "police"]) {
  const locs = data.facilities.filter((f) => E.categoryMatches(f, cat) && facLoc.has(f.id)).map((f) => facLoc.get(f.id));
  for (const p of places) {
    const d = eng.snap(base, p.lon, p.lat, p.name);
    const opts = eng.options(base, "time", locs, d);
    routes.push({ cat, place: p.id, snapEdge: d.edge, snapT: +d.t.toFixed(4), times: opts.filter((r) => r.status === "ok").map((r) => +r.timeS.toFixed(1)), len: opts[0].lengthM.toFixed(0) });
  }
}
const seeds = [];
[...facLoc.values()].forEach((l, i) => seeds.push(...E.seedsFrom(eng.net, base, "time", l, i)));
const res = E.dijkstra(eng.graph, base.time, seeds);
let within10All = 0;
for (let i = 0; i < eng.net.nNodes; i++) if (res.dist[i] <= 600) within10All++;

const lines = [];
const all = [...facLoc.values()];
for (const p of places) {
  const d = eng.snap(base, p.lon, p.lat, p.name);
  const r = eng.route(base, "time", all, d);
  // a line like a TomTom segment: a stretch of the route, shifted about 6 m north-east
  const c = r.coords.slice(Math.floor(r.coords.length * 0.3), Math.floor(r.coords.length * 0.6)).map(([x, y]) => [x + 0.00004, y + 0.00004]);
  if (c.length >= 2) {
    lines.push({
      place: p.id, coords: c,
      directed: E.matchLineToEdges(eng, c, { directed: true }).sort((a, b) => a - b),
      undirected: E.matchLineToEdges(eng, c, { directed: false }).sort((a, b) => a - b),
      near: eng.edgesNearPoint(base, c[0][0], c[0][1], 20).sort((a, b) => a - b),
    });
  }
}
writeFileSync(join(ROOT, "backend/tests/fixtures/engine_reference.json"), JSON.stringify({
  note: "Answers of the dashboard engine (tools/engine.mjs) on the same network, made with tools/make_engine_reference.mjs. The Python port must reproduce them.",
  routes, within10All, lines,
}));
console.log(`routes ${routes.length}, lines ${lines.length}, within10All ${within10All}`);
