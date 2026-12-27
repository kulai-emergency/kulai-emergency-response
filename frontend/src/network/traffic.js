import { closestOnSegment } from "../geo/geometry.js";
import { toUTM } from "../geo/projection.js";
import { pointAt } from "./spatial.js";

const MATCH_TOLERANCE_M = 20;

const MATCH_CLASSES = new Set([
  "motorway",
  "motorway_link",
  "trunk",
  "trunk_link",
  "primary",
  "primary_link",
  "secondary",
  "secondary_link",
  "tertiary",
  "tertiary_link",
  "unclassified",
  "residential",
  "road",
]);

function toLine(t) {
  let e = [];
  let a = [];
  for (let [r, i] of t) {
    let [n, o] = toUTM(r, i);
    e.push(n);
    a.push(o);
  }
  return {
    x: e,
    y: a,
  };
}

function nearestOnLine(t, e, a) {
  let r = Infinity;
  let i = 0;
  let n = 0;
  let o = false;
  let l = t.x.length - 2;
  for (let s = 0; s <= l; s++) {
    let [d, h] = closestOnSegment(e, a, t.x[s], t.y[s], t.x[s + 1], t.y[s + 1]);
    if (h < r) {
      r = h;
      i = t.x[s + 1] - t.x[s];
      n = t.y[s + 1] - t.y[s];
      o = (s === 0 && d <= 0) || (s === l && d >= 1);
    }
  }
  let c = Math.hypot(i, n) || 1;
  return {
    d: Math.sqrt(r),
    dx: i / c,
    dy: n / c,
    beyond: o && r > 9,
  };
}

export function matchLineToEdges(t, e, a = {}) {
  if (e.length < 2) {
    return [];
  }
  let r = a.tolerance ?? MATCH_TOLERANCE_M;
  let i = a.classes ?? MATCH_CLASSES;
  let t_net = t.net;
  let o = toLine(e);
  let l = Infinity;
  let c = Infinity;
  let s = -Infinity;
  let d = -Infinity;
  for (let g = 0; g < o.x.length; g++) {
    l = Math.min(l, o.x[g]);
    s = Math.max(s, o.x[g]);
    c = Math.min(c, o.y[g]);
    d = Math.max(d, o.y[g]);
  }
  let h = t.index.inBBox(l - r, c - r, s + r, d + r);
  let u = [];
  for (let g of h) {
    if ((a.kulaiOnly && t_net.eFlags[g] & 64) || !i.has(t_net.ways[t_net.eWay[g]].highway)) {
      continue;
    }
    let p = t_net.eLen[g];
    let x = Math.max(3, Math.min(40, Math.ceil(p / 25)));
    let y = true;
    let m = 0;
    for (let b = 0; b < x && y; b++) {
      let j = x === 1 ? 0.5 : 0.05 + (0.9 * b) / (x - 1);
      let [N, S] = pointAt(t_net, g, j);
      let [E, z] = toUTM(N, S);
      let Z = nearestOnLine(o, E, z);
      if (Z.d > r || Z.beyond) {
        y = false;
        break;
      }
      let [kt, Pt] = pointAt(t_net, g, Math.min(1, j + 0.02));
      let [D, L] = pointAt(t_net, g, Math.max(0, j - 0.02));
      let [F, V] = toUTM(D, L);
      let [G, q] = toUTM(kt, Pt);
      let lt = Math.hypot(G - F, q - V) || 1;
      m += ((G - F) * Z.dx + (q - V) * Z.dy) / lt;
    }
    if (!y) {
      continue;
    }
    let f = m / x;
    let v = (t_net.eFlags[g] & 1) !== 0;
    if (!(a.directed && v ? f < 0.6 : Math.abs(f) < 0.6)) {
      u.push(g);
    }
  }
  return u;
}

const PRIORITY = ["motorway", "trunk", "primary", "secondary"];

export function speedSamplePoints({ net }, e = 1500) {
  let r = [];
  for (let highway of PRIORITY) {
    let n = e / 2;
    for (let o = 0; o < net.nEdges; o++) {
      if (net.eFlags[o] & 64 || net.ways[net.eWay[o]].highway !== highway || ((n += net.eLen[o]), n < e)) {
        continue;
      }
      n = 0;
      let [c, s] = pointAt(net, o, 0.5);
      r.push({
        lon: c,
        lat: s,
        edge: o,
        highway,
      });
    }
  }
  return r;
}

export function routeLiveStats(eLen, rawTime, speedSource, pieces, i) {
  let n = 0;
  let o = 0;
  let l = 0;
  for (let c of pieces) {
    let s = Math.abs(c.t1 - c.t0);
    let d = s * eLen[c.edge];
    n += d;
    if (speedSource[c.edge] !== 2) {
      continue;
    }
    o += d;
    let h = i(c.edge) ?? 0;
    if (h > 0) {
      l += s * rawTime[c.edge] - d / (h / 3.6);
    }
  }
  return {
    liveShare: n > 0 ? o / n : 0,
    delayS: o > 0 ? l : null,
  };
}

export const isLiveEta = (liveShare, e) => liveShare >= e;

export function isStale(t, e, a, r = Date.now()) {
  return !!t && r - Date.parse(t) > e + a;
}
