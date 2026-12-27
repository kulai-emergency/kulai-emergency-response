import { LocalFrame } from "../geo/projection.js";
import { COUNTRY_NAMES, regional } from "./regional.js";
import { ROAD_GROUP } from "./styles.js";

export let cachedGeometry = null;

export function buildMapGeometry(net, e, a) {
  if (cachedGeometry && cachedGeometry.net === net) {
    return cachedGeometry;
  }
  let [r, i, n, o] = net.meta.bbox;
  let frame = a ?? new LocalFrame((r + n) / 2, (i + o) / 2);
  let wx = new Float64Array(net.gLon.length);
  let wy_1 = new Float64Array(net.gLat.length);
  for (let g = 0; g < net.gLon.length; g++) {
    wx[g] = frame.x(net.gLon[g]);
    wy_1[g] = frame.y(net.gLat[g]);
  }
  let roadPaths = buildRoadPaths(net, wx, wy_1, null);
  let contextPath = new Path2D();
  let contextPolyPath = new Path2D();
  for (let g = 0; g < e.n; g++) {
    let p = e.poly[g] ? contextPolyPath : contextPath;
    let x = e.gOff[g];
    let y = e.gOff[g + 1];
    p.moveTo(frame.x(e.gLon[x]), frame.y(e.gLat[x]));
    for (let m = x + 1; m < y; m++) {
      p.lineTo(frame.x(e.gLon[m]), frame.y(e.gLat[m]));
    }
    if (e.poly[g]) {
      p.closePath();
    }
  }
  cachedGeometry = {
    net,
    frame,
    wx,
    wy: wy_1,
    roadPaths,
    contextPath,
    contextPolyPath,
  };
  return cachedGeometry;
}

export function buildRoadPaths(net, e, a, r) {
  let map = new Map();
  for (let n = 0; n < net.nEdges; n++) {
    let o = net.hwCodes[net.eHw[n]];
    let l = net.eFlags[n];
    let s =
      (l & 64 ? "r:" : r && n < r.length && !r[n] ? "o:" : "") +
      (l & 16 ? "track" : l & 8 ? "private" : (ROAD_GROUP[o] ?? "service"));
    let d = map.get(s);
    if (!d) {
      d = new Path2D();
      map.set(s, d);
    }
    let h = net.gOff[n];
    let u = net.gOff[n + 1];
    d.moveTo(e[h], a[h]);
    for (let g = h + 1; g < u; g++) {
      d.lineTo(e[g], a[g]);
    }
  }
  return map;
}

let cachedRegional = null;

export function buildRegionalPaths(frame) {
  let pa_data = regional.data;
  if (!pa_data) {
    return null;
  }
  if (cachedRegional && cachedRegional.frame === frame) {
    return cachedRegional;
  }
  let a = (s, d, h) => {
    d.forEach(([u, g], p) => {
      if (p) {
        return s.lineTo(frame.x(u), frame.y(g));
      }
      return s.moveTo(frame.x(u), frame.y(g));
    });
    if (h) {
      s.closePath();
    }
  };
  let land = new Path2D();
  let lakes = new Path2D();
  let rivers = new Path2D();
  let coast = new Path2D();
  let path2D = new Path2D();
  for (let s of pa_data.land) {
    for (let d of s) {
      a(land, d, true);
    }
  }
  for (let s of pa_data.lakes) {
    for (let d of s) {
      a(lakes, d, true);
    }
  }
  for (let s of pa_data.rivers) {
    a(rivers, s, false);
  }
  for (let s of pa_data.coastlines) {
    a(coast, s, false);
  }
  for (let s of pa_data.borders) {
    a(path2D, s, false);
  }
  let labels = pa_data.countries
    .filter((s) => COUNTRY_NAMES[s.id] && s.label)
    .map((s) => ({
      text: COUNTRY_NAMES[s.id],
      x: frame.x(s.label[0]),
      y: frame.y(s.label[1]),
    }));
  cachedRegional = {
    frame,
    land,
    lakes,
    rivers,
    coast,
    borders: path2D,
    labels,
  };
  return cachedRegional;
}
