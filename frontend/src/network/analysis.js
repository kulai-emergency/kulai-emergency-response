import { weakComponents } from "./graph.js";
import { canBackward, dijkstra, seedsFrom } from "./routing.js";

export const THRESHOLDS_KM = [1, 3, 5, 10];

export function coverage(net, e, a, r, i, n, o = true, l) {
  let c = [];
  let reachableM = 0;
  let map = new Map();
  for (let u of r) {
    let g = map.get(u.edge) ?? [];
    g.push(u.t);
    map.set(u.edge, g);
  }
  let h = n.filter((u) => u < i).concat([i]);
  for (let u = 0; u < net.nEdges; u++) {
    let hi = net.eLen[u];
    let p = Number.isFinite(e.dist[u]);
    let x = p ? a.dist[net.eU[u]] : Infinity;
    let y = p && canBackward(net, u) ? a.dist[net.eV[u]] : Infinity;
    let m = map.get(u);
    if (x >= i && y >= i && !m) {
      continue;
    }
    let f = [];
    if (Number.isFinite(x)) {
      f.push({
        a: x,
        b: 1,
        lo: 0,
        hi,
      });
    }
    if (Number.isFinite(y)) {
      f.push({
        a: y + hi,
        b: -1,
        lo: 0,
        hi,
      });
    }
    if (m && e.allowed[u]) {
      for (let S of m) {
        let E = S * hi;
        f.push({
          a: -E,
          b: 1,
          lo: E,
          hi,
        });
        if (canBackward(net, u)) {
          f.push({
            a: E,
            b: -1,
            lo: 0,
            hi: E,
          });
        }
      }
    }
    if (!f.length) {
      continue;
    }
    let v = new Set([0, hi]);
    for (let S of f) {
      v.add(S.lo);
      v.add(S.hi);
    }
    for (let S = 0; S < f.length; S++) {
      for (let E = S + 1; E < f.length; E++) {
        let z = f[S];
        let Z = f[E];
        if (z.b !== Z.b) {
          let kt = (Z.a - z.a) / (z.b - Z.b);
          if (kt > 0 && kt < hi) {
            v.add(kt);
          }
        }
      }
    }
    for (let S of f) {
      for (let E of h) {
        let z = (E - S.a) / S.b;
        if (z > S.lo && z < S.hi) {
          v.add(z);
        }
      }
    }
    let b = [...v].sort((S, E) => S - E);
    let j = (S) => {
      let E = Infinity;
      for (let z of f) {
        if (S >= z.lo - 1e-9 && S <= z.hi + 1e-9) {
          E = Math.min(E, z.a + z.b * S);
        }
      }
      return E;
    };
    let N = null;
    for (let S = 0; S < b.length - 1; S++) {
      let E = b[S];
      let z = b[S + 1];
      if (z - E < 0.000001) {
        continue;
      }
      let Z = j((E + z) / 2);
      if (!(Z <= i)) {
        N = null;
        continue;
      }
      if (!l || l[u]) {
        reachableM += z - E;
      }
      if (!o) {
        continue;
      }
      let band = h.findIndex((q) => Z <= q);
      if (band < 0) {
        band = h.length - 1;
      }
      let t0 = hi > 0 ? E / hi : 0;
      let t1 = hi > 0 ? z / hi : 1;
      let d0 = j(E);
      let d1 = j(z);
      let V = z > E ? (d1 - d0) / (z - E) : 0;
      let G = N && N.t1 > N.t0 && hi > 0 ? (N.d1 - N.d0) / ((N.t1 - N.t0) * hi) : NaN;
      if (N && N.band === band && Math.abs(N.t1 - t0) < 1e-9 && Math.abs(V - G) < 0.000001) {
        N.t1 = t1;
        N.d1 = d1;
      } else {
        N = {
          edge: u,
          t0,
          t1,
          band,
          d0,
          d1,
        };
        c.push(N);
      }
    }
  }
  return {
    reachableM,
    pieces: c,
  };
}

export function searchFromLocations(graph, e, a, r = Infinity) {
  let i = [];
  a.forEach((n, o) => i.push(...seedsFrom(graph.net, e, "distance", n, o)));
  return dijkstra(graph, e.dist, i, r);
}

export const IMPACT = {
  ACCESSIBLE: 0,
  REDUCED: 1,
  SIGNIFICANT: 2,
  DISCONNECTED: 3,
};

export const IMPACT_RULES = {
  minDeltaM: 100,
  significantDeltaM: 1000,
  significantRel: 0.5,
  text: [
    "Measure: network distance from the nearest facility of the selected category to every road-network node (dispatch direction: facility -> location), baseline vs disrupted network.",
    "Disconnected by disruption (No Accessible Route Found): reachable at baseline, no route after the disruption.",
    "Significant Accessibility Reduction: increase >= 1 km, OR >= 50% of the baseline distance (and >= 100 m), OR the node falls outside the selected 1/3/5/10 km threshold that it met at baseline.",
    "Reduced Accessibility: increase >= 100 m (not significant).",
    "Accessible: increase < 100 m.",
    "Road segments take the worse class of their two end nodes. Nodes unreachable even at baseline are excluded.",
  ],
};

export function classifyDelta(t, e, a) {
  if (!Number.isFinite(t)) {
    return -1;
  }
  if (!Number.isFinite(e)) {
    return IMPACT.DISCONNECTED;
  }
  let r = e - t;
  if (r < IMPACT_RULES.minDeltaM) {
    return IMPACT.ACCESSIBLE;
  }
  if (r >= IMPACT_RULES.significantDeltaM || r >= IMPACT_RULES.significantRel * t || (t <= a && e > a)) {
    return IMPACT.SIGNIFICANT;
  }
  return IMPACT.REDUCED;
}

export function accessibility(graph, e, a, r, i, n) {
  let t_net = graph.net;
  let l = searchFromLocations(graph, e, r);
  let c = searchFromLocations(graph, a, r);
  let nodeClass = new Int8Array(t_net.nNodes).fill(-1);
  let counts = [0, 0, 0, 0];
  let nodesConsidered = 0;
  let u = 0;
  let g = 0;
  let p = 0;
  let x = 0;
  let maxDeltaM = 0;
  for (let v = 0; v < t_net.nNodes; v++) {
    if (n && !n[v]) {
      continue;
    }
    let b = classifyDelta(l.dist[v], c.dist[v], i);
    nodeClass[v] = b;
    if (
      !(b < 0) &&
      (nodesConsidered++,
      counts[b]++,
      l.dist[v] <= i && u++,
      c.dist[v] <= i && g++,
      b === IMPACT.REDUCED || b === IMPACT.SIGNIFICANT)
    ) {
      let j = c.dist[v] - l.dist[v];
      p += j;
      x++;
      if (j > maxDeltaM) {
        maxDeltaM = j;
      }
    }
  }
  let m = new Int8Array(t_net.nEdges).fill(-1);
  let f = [0, 0, 0, 0];
  for (let v = 0; v < t_net.nEdges; v++) {
    if (!e.allowed[v]) {
      continue;
    }
    let b = nodeClass[t_net.eU[v]];
    let j = nodeClass[t_net.eV[v]];
    let N = Math.max(b, j);
    if (!(N < 0)) {
      m[v] = N;
      f[N] += t_net.eLen[v] / 1000;
    }
  }
  return {
    baseDist: l.dist,
    disDist: c.dist,
    baseLabel: l.label,
    disLabel: c.label,
    nodeClass,
    edgeClass: m,
    counts,
    lengthKm: f,
    nodesConsidered,
    withinT: {
      base: u,
      dis: g,
    },
    meanDeltaM: x ? p / x : 0,
    maxDeltaM,
  };
}

export function affectedRoads(net, e, a = 12) {
  let map = new Map();
  for (let i = 0; i < net.nEdges; i++) {
    let n = e.edgeClass[i];
    if (n < 1) {
      continue;
    }
    let o = net.ways[net.eWay[i]];
    let l = o.name || (o.ref ? `Route ${o.ref}` : `Unnamed ${o.highway.replace("_", " ")} (way ${o.osmId})`);
    let c = o.name ? `n:${o.name}` : o.ref ? `r:${o.ref}` : `w:${o.osmId}`;
    let s = map.get(c);
    if (!s) {
      s = {
        key: c,
        label: l,
        edges: [],
        lengthM: 0,
        worstClass: 0,
        maxDeltaM: 0,
      };
      map.set(c, s);
    }
    s.edges.push(i);
    s.lengthM += net.eLen[i];
    s.worstClass = Math.max(s.worstClass, n);
    for (let d of [net.eU[i], net.eV[i]]) {
      let h = e.disDist[d] - e.baseDist[d];
      if (Number.isFinite(e.baseDist[d])) {
        s.maxDeltaM = Math.max(s.maxDeltaM, Number.isFinite(h) ? h : Infinity);
      }
    }
  }
  return [...map.values()]
    .sort((i, n) => n.worstClass - i.worstClass || n.maxDeltaM - i.maxDeltaM || n.lengthM - i.lengthM)
    .slice(0, a);
}

export function componentSummary(net, e, a, r) {
  let i = weakComponents(net, e, r);
  let n = weakComponents(net, a, r);
  let isolatedNodes = 0;
  for (let l = 0; l < net.nNodes; l++) {
    if ((!r || r[l]) && i.comp[l] === i.largest && n.comp[l] !== n.largest) {
      isolatedNodes++;
    }
  }
  return {
    baseComponents: i.count,
    disComponents: n.count,
    isolatedNodes,
  };
}

export const GAP_LABELS = [
  "Accessible within the threshold",
  "Beyond the threshold",
  "Disconnected by the disruption",
  "Insufficient data",
];

export const GAP_RULES = [
  "Network distance from the nearest facility of the chosen type, on the network with the current scenario applied.",
  "Accessible: the better-connected end of the segment is within the threshold.",
  "Beyond the threshold: reachable, but further than the threshold.",
  "Disconnected by the disruption: reachable on the normal network, no route once the disruption is applied.",
  "Insufficient data: no route even on the normal network (a fragment the road data does not connect), so access cannot be judged.",
  "Only segments inside the study area are counted; segments excluded by the network settings are left out.",
];

export function serviceGaps(t, e, access, r, i) {
  let n = new Int8Array(t.nEdges).fill(-1);
  let o = [0, 0, 0, 0];
  let l = [0, 0, 0, 0];
  for (let c = 0; c < t.nEdges; c++) {
    if (!e.allowed[c] || (i && !i[c])) {
      continue;
    }
    let s = t.eU[c];
    let d = t.eV[c];
    let h = Math.min(access.baseDist[s], access.baseDist[d]);
    let u = Math.min(access.disDist[s], access.disDist[d]);
    let g = Number.isFinite(h) ? (Number.isFinite(u) ? (u <= r ? 0 : 1) : 2) : 3;
    n[c] = g;
    o[g] += t.eLen[c] / 1000;
    l[g]++;
  }
  return {
    edgeClass: n,
    lengthKm: o,
    segments: l,
  };
}
