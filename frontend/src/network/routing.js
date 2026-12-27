import { MinHeap } from "./heap.js";

export function dijkstra(t, e, a, r = Infinity, i) {
  let nNodes = t.net.nNodes;
  let dist = new Float64Array(nNodes).fill(Infinity);
  let predArc = new Int32Array(nNodes).fill(-1);
  let c = new Int32Array(nNodes).fill(-1);
  let s = new Uint8Array(nNodes);
  let d = new MinHeap(4096);
  for (let y of a) {
    if (y.cost < dist[y.node] && y.cost <= r) {
      dist[y.node] = y.cost;
      c[y.node] = y.label;
      predArc[y.node] = -1;
      d.push(y.cost, y.node);
    }
  }
  let settled = 0;
  let u = i ? i.size : -1;
  let { outStart, outEdge, outTo } = t;
  while (d.size) {
    let y = d.pop();
    let m = d.lastKey;
    if (!(s[y] || m > dist[y])) {
      s[y] = 1;
      settled++;
      if (i && i.has(y) && --u === 0) {
        break;
      }
      for (let f = outStart[y]; f < outStart[y + 1]; f++) {
        let v = e[outEdge[f]];
        if (v === Infinity) {
          continue;
        }
        let b = outTo[f];
        let j = m + v;
        if (j < dist[b] && j <= r) {
          dist[b] = j;
          predArc[b] = f;
          c[b] = c[y];
          d.push(j, b);
        }
      }
    }
  }
  return {
    dist,
    predArc,
    label: c,
    settled,
  };
}

export function canBackward(t, e) {
  return !(t.eFlags[e] & 1);
}

export function seedsFrom(t, e, a, r, i = 0) {
  let r_edge = r.edge;
  if (!e.allowed[r_edge]) {
    return [];
  }
  let o = e.rawCosts(a)[r_edge];
  let l = [
    {
      node: t.eV[r_edge],
      cost: (1 - r.t) * o,
      label: i,
    },
  ];
  if (canBackward(t, r_edge)) {
    l.push({
      node: t.eU[r_edge],
      cost: r.t * o,
      label: i,
    });
  }
  return l;
}

function evalTarget(t, e, a, r, i, n) {
  let i_edge = i.edge;
  if (!e.allowed[i_edge]) {
    return {
      cost: Infinity,
      via: null,
    };
  }
  let l = e.rawCosts(a)[i_edge];
  let c = {
    cost: Infinity,
    via: null,
  };
  let s = r.dist[t.eU[i_edge]] + i.t * l;
  if (s < c.cost) {
    c = {
      cost: s,
      via: "u",
    };
  }
  if (canBackward(t, i_edge)) {
    let d = r.dist[t.eV[i_edge]] + (1 - i.t) * l;
    if (d < c.cost) {
      c = {
        cost: d,
        via: "v",
      };
    }
  }
  if (n && n.edge === i_edge && (i.t >= n.t || canBackward(t, i_edge))) {
    let h = Math.abs(i.t - n.t) * l;
    if (h <= c.cost) {
      c = {
        cost: h,
        via: "direct",
      };
    }
  }
  return c;
}

export function edgeSlice(t, edge, a, r) {
  let i = t.gOff[edge];
  let n = t.gOff[edge + 1];
  let o = t.gCum[n - 1] - t.gCum[i];
  let l = Math.min(a, r) * o + t.gCum[i];
  let c = Math.max(a, r) * o + t.gCum[i];
  let s = [];
  let d = (h) => {
    for (let u = i; u < n - 1; u++) {
      if (t.gCum[u + 1] >= h - 1e-9 || u === n - 2) {
        let g = t.gCum[u + 1] - t.gCum[u];
        let p = g > 0 ? Math.min(1, Math.max(0, (h - t.gCum[u]) / g)) : 0;
        return [t.gLon[u] + p * (t.gLon[u + 1] - t.gLon[u]), t.gLat[u] + p * (t.gLat[u + 1] - t.gLat[u])];
      }
    }
    return [t.gLon[i], t.gLat[i]];
  };
  s.push(d(l));
  for (let h = i; h < n; h++) {
    if (t.gCum[h] > l + 0.000001 && t.gCum[h] < c - 0.000001) {
      s.push([t.gLon[h], t.gLat[h]]);
    }
  }
  s.push(d(c));
  if (a > r) {
    s.reverse();
  }
  return s;
}

function emptyRoute(t, objective) {
  return {
    status: t,
    objective,
    cost: Infinity,
    lengthM: 0,
    timeS: 0,
    pieces: [],
    coords: [],
    usesClosed: false,
    sourceIndex: -1,
  };
}

function finishRoute(t, e, objective, r, sourceIndex) {
  let lengthM = 0;
  let timeS = 0;
  let usesClosed = false;
  let c = [];
  for (let s of r) {
    let d = Math.abs(s.t1 - s.t0);
    lengthM += d * t.eLen[s.edge];
    timeS += d * e.rawTime[s.edge];
    if (!Number.isFinite(e.dist[s.edge])) {
      usesClosed = true;
    }
    let h = edgeSlice(t, s.edge, s.t0, s.t1);
    if (c.length) {
      h.shift();
    }
    for (let u of h) {
      c.push(u);
    }
  }
  return {
    status: "ok",
    objective,
    cost: objective === "distance" ? lengthM : timeS,
    lengthM,
    timeS,
    pieces: r,
    coords: c,
    usesClosed,
    sourceIndex,
  };
}

export function shortestRoute(graph, e, a, r, i, n) {
  let t_net = graph.net;
  if (!r.length) {
    return emptyRoute("no-origin", a);
  }
  if (!i) {
    return emptyRoute("no-destination", a);
  }
  let l = n ?? e.costs(a);
  let c = [];
  r.forEach((N, S) => c.push(...seedsFrom(t_net, e, a, N, S)));
  let s = new Set([t_net.eU[i.edge], t_net.eV[i.edge]]);
  let d = dijkstra(graph, l, c, Infinity, s);
  let h = {
    cost: Infinity,
    via: null,
  };
  let u = -1;
  let g = evalTarget(t_net, e, a, d, i);
  if (g.cost < h.cost) {
    h = g;
    let N = g.via === "u" ? t_net.eU[i.edge] : t_net.eV[i.edge];
    u = d.label[N];
  }
  r.forEach((N, S) => {
    if (N.edge !== i.edge) {
      return;
    }
    let E = evalTarget(
      t_net,
      e,
      a,
      {
        dist: new Float64Array(t_net.nNodes).fill(Infinity),
        predArc: d.predArc,
        label: d.label,
        settled: 0,
      },
      i,
      N,
    );
    if (E.via === "direct" && E.cost <= h.cost) {
      h = E;
      u = S;
    }
  });
  if (!Number.isFinite(h.cost) || u < 0) {
    return emptyRoute("no-route", a);
  }
  let p = r[u];
  if (h.via === "direct") {
    return finishRoute(
      t_net,
      e,
      a,
      [
        {
          edge: i.edge,
          t0: p.t,
          t1: i.t,
        },
      ],
      u,
    );
  }
  let x = [];
  let y = h.via === "u" ? t_net.eU[i.edge] : t_net.eV[i.edge];
  x.push({
    edge: i.edge,
    t0: h.via === "u" ? 0 : 1,
    t1: i.t,
  });
  let m = y;
  let f = [];
  let v = 0;
  while (d.predArc[m] >= 0 && v++ < 1000000) {
    let N = d.predArc[m];
    let S = graph.outEdge[N];
    let E = graph.outDir[N];
    f.push({
      edge: S,
      t0: E === 0 ? 0 : 1,
      t1: E === 0 ? 1 : 0,
    });
    m = E === 0 ? t_net.eU[S] : t_net.eV[S];
  }
  let b =
    m === t_net.eV[p.edge] && !(m === t_net.eU[p.edge] && p.t < 0.5)
      ? {
          edge: p.edge,
          t0: p.t,
          t1: 1,
        }
      : {
          edge: p.edge,
          t0: p.t,
          t1: 0,
        };
  f.reverse();
  let j = [b, ...f, x[0]].filter((N) => Math.abs(N.t1 - N.t0) > 1e-9);
  return finishRoute(t_net, e, a, j, u);
}

export function overlapShare(t, e, a) {
  if (!e.pieces.length || !a.pieces.length || a.lengthM <= 0) {
    return 0;
  }
  let map = new Map();
  for (let n of e.pieces) {
    let o = map.get(n.edge) ?? [];
    o.push([Math.min(n.t0, n.t1), Math.max(n.t0, n.t1)]);
    map.set(n.edge, o);
  }
  let i = 0;
  for (let n of a.pieces) {
    let o = map.get(n.edge);
    if (!o) {
      continue;
    }
    let l = Math.min(n.t0, n.t1);
    let c = Math.max(n.t0, n.t1);
    for (let [s, d] of o) {
      i += Math.max(0, Math.min(c, d) - Math.max(l, s)) * t.eLen[n.edge];
    }
  }
  return i / a.lengthM;
}

export const ALT_RULES = {
  penalties: [3, 6, 12],
  maxOverlap: 0.6,
  maxStretch: 2,
  text: "Penalty method: edges used by the primary route are re-weighted (x3, then x6, x12) and the network is searched again. The result is accepted only if <= 60% of its length overlaps the primary route and it is at most 2.0x the primary route's cost (true, unpenalised cost).",
};

export function alternativeRoute(graph, e, a, r, i, n) {
  let t_net = graph.net;
  if (n.status !== "ok") {
    return {
      route: null,
      overlap: 0,
      penalty: 0,
      note: "No primary route.",
    };
  }
  let l = e.costs(a);
  let c = new Set(n.pieces.map((s) => s.edge));
  for (let penalty of ALT_RULES.penalties) {
    let d = Float64Array.from(l);
    for (let p of c) {
      if (Number.isFinite(d[p])) {
        d[p] *= penalty;
      }
    }
    let h = shortestRoute(graph, e, a, [r], i, d);
    if (h.status !== "ok") {
      continue;
    }
    let overlap = overlapShare(t_net, n, h);
    let g = h.cost / Math.max(n.cost, 1e-9);
    if (overlap <= ALT_RULES.maxOverlap && g <= ALT_RULES.maxStretch) {
      return {
        route: h,
        overlap,
        penalty,
        note: `Accepted at penalty x${penalty}: ${(overlap * 100).toFixed(0)}% overlap, ${(g * 100 - 100).toFixed(0)}% longer.`,
      };
    }
  }
  return {
    route: null,
    overlap: 0,
    penalty: 0,
    note: "No distinct alternative satisfies the overlap (<=60%) and stretch (<=2.0x) rules.",
  };
}
