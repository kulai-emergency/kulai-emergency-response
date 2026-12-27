import { toUTM } from "../geo/projection.js";
import { edgeSlice, overlapShare, shortestRoute } from "./routing.js";

export const OPTION_RULES = {
  max: 3,
  penalties: [2, 4, 8],
  maxOverlap: 0.6,
  maxStretch: 1.6,
  text: "Up to three routes: the best route, then routes found by re-weighting the roads already used (x2, x4, x8). A route is offered only if at most 60% of it is shared with each route already offered and it costs at most 1.6x the best route.",
};

export function routeOptions(graph, e, a, r, i) {
  let n = shortestRoute(graph, e, a, r, i);
  if (n.status !== "ok") {
    return [n];
  }
  let o = [n];
  let l = [r[n.sourceIndex]];
  let c = e.costs(a);
  for (let s of OPTION_RULES.penalties) {
    if (o.length >= OPTION_RULES.max) {
      break;
    }
    let d = new Set();
    for (let g of o) {
      for (let p of g.pieces) {
        d.add(p.edge);
      }
    }
    let h = Float64Array.from(c);
    for (let g of d) {
      if (Number.isFinite(h[g])) {
        h[g] *= s;
      }
    }
    let u = shortestRoute(graph, e, a, l, i, h);
    if (u.status === "ok") {
      u.sourceIndex = n.sourceIndex;
      if (!(u.cost > n.cost * OPTION_RULES.maxStretch)) {
        if (
          !o.some(
            (g) =>
              overlapShare(graph.net, g, u) > OPTION_RULES.maxOverlap ||
              overlapShare(graph.net, u, g) > OPTION_RULES.maxOverlap,
          )
        ) {
          o.push(u);
        }
      }
    }
  }
  return o;
}

export function viaName(t, e) {
  let map = new Map();
  for (let n of e.pieces) {
    let o = t.ways[t.eWay[n.edge]];
    let l =
      o.ref && /^(motorway|trunk|primary)/.test(o.highway)
        ? `${/^\d+$/.test(o.ref) ? "Route " : ""}${o.ref}`
        : o.name;
    if (l) {
      map.set(l, (map.get(l) ?? 0) + Math.abs(n.t1 - n.t0) * t.eLen[n.edge]);
    }
  }
  let r = "";
  let i = 0;
  for (let [n, o] of map) {
    if (o > i) {
      i = o;
      r = n;
    }
  }
  return r;
}

export function routeCongestion(t, e, a, r) {
  let i = [0, 0, 0, 0];
  let noData = 0;
  let stretches = [];
  let map = new Map();
  for (let s of e.pieces) {
    let d = Math.abs(s.t1 - s.t0) * t.eLen[s.edge];
    let h = a?.get(s.edge);
    let cls = h && h.kmh > 0 && h.freeFlow > 0 ? r(h.kmh / h.freeFlow) : -1;
    if (cls < 0) {
      noData += d;
    } else {
      i[cls] += d;
    }
    let g = edgeSlice(t, s.edge, s.t0, s.t1);
    let p = stretches[stretches.length - 1];
    if (p && p.cls === cls) {
      p.coords.push(...g.slice(1));
    } else {
      stretches.push({
        coords: g,
        cls,
      });
    }
    if (cls >= 2) {
      let x = t.ways[t.eWay[s.edge]];
      let y = x.name || (x.ref ? `Route ${x.ref}` : `unnamed ${x.highway.replace(/_/g, " ")} road`);
      let m = map.get(y) ?? {
        len: 0,
        cls,
      };
      m.len += d;
      m.cls = Math.max(m.cls, cls);
      map.set(y, m);
    }
  }
  let worst = null;
  for (let [s, d] of map) {
    if (!worst || d.len > worst.lengthM) {
      worst = {
        name: s,
        lengthM: d.len,
        cls: d.cls,
      };
    }
  }
  return {
    byClass: i,
    noData,
    stretches,
    worst,
  };
}

const COMPASS = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"];

function turnAngle(t, e) {
  let a = (e - t) % 360;
  if (a > 180) {
    a -= 360;
  }
  if (a <= -180) {
    a += 360;
  }
  return a;
}

function classifyTurn(t) {
  let e = Math.abs(t);
  if (e < 25) {
    return "continue";
  }
  if (e >= 170) {
    return "uturn";
  }
  let a = t > 0 ? "right" : "left";
  if (e < 60) {
    return `slight-${a}`;
  }
  if (e < 135) {
    return a;
  }
  return `sharp-${a}`;
}

const TURN_TEXT = {
  continue: "Continue",
  "slight-left": "Keep left",
  "slight-right": "Keep right",
  left: "Turn left",
  right: "Turn right",
  "sharp-left": "Turn sharp left",
  "sharp-right": "Turn sharp right",
  uturn: "Make a U-turn",
};

function bearingOf(t, e, a = 25) {
  if (t.length < 2) {
    return 0;
  }
  let r = e ? [...t].reverse() : t;
  let [i, n] = toUTM(r[0][0], r[0][1]);
  let o = i;
  let l = n;
  for (
    let d = 1;
    d < r.length && (([o, l] = toUTM(r[d][0], r[d][1])), !(Math.hypot(o - i, l - n) >= a));
    d++
  );
  let c = e ? i - o : o - i;
  let s = e ? n - l : l - n;
  return ((Math.atan2(c, s) * 180) / Math.PI + 360) % 360;
}

function roadLabel(t, edge) {
  let a = t.ways[t.eWay[edge]];
  if (a.name) {
    return {
      key: `n:${a.name}`,
      text: a.ref && !a.name.includes(a.ref) ? `${a.name} (${a.ref})` : a.name,
    };
  }
  if (a.ref) {
    return {
      key: `r:${a.ref}`,
      text: `${/^\d+$/.test(a.ref) ? "Route " : ""}${a.ref}`,
    };
  }
  if (/_link$/.test(a.highway)) {
    return {
      key: `h:${a.highway}`,
      text: "the ramp",
    };
  }
  return {
    key: `h:${a.highway}`,
    text: `an unnamed ${a.highway.replace(/_/g, " ")} road`,
  };
}

export function directions(graph, e, a, r = "the destination") {
  let t_net = graph.net;
  if (a.status !== "ok" || !a.pieces.length) {
    return [];
  }
  let n = [];
  for (let p of a.pieces) {
    let x = roadLabel(t_net, p.edge);
    let round = (t_net.eFlags[p.edge] & 32) !== 0;
    let m = round ? "roundabout" : x.key;
    let f = n[n.length - 1];
    if (f && f.key === m) {
      f.pieces.push(p);
    } else {
      n.push({
        key: m,
        text: x.text,
        pieces: [p],
        round,
        hw: t_net.ways[t_net.eWay[p.edge]].highway,
      });
    }
  }
  let o = (p) => {
    let x = [];
    for (let y of p.pieces) {
      let m = edgeSlice(t_net, y.edge, y.t0, y.t1);
      if (x.length) {
        m.shift();
      }
      x.push(...m);
    }
    return x;
  };
  let l = (p) =>
    p.pieces.reduce((acc, piece) => acc + Math.abs(piece.t1 - piece.t0) * t_net.eLen[piece.edge], 0);
  let c = (p) =>
    p.pieces.reduce((acc, piece) => acc + Math.abs(piece.t1 - piece.t0) * e.rawTime[piece.edge], 0);
  let s = (p) => {
    if (p.t1 > p.t0) {
      return t_net.eV[p.edge];
    }
    return t_net.eU[p.edge];
  };
  let d = [];
  let h = o(n[0]);
  d.push({
    maneuver: "depart",
    road: n[0].text,
    text: `Head ${COMPASS[Math.round(bearingOf(h, false) / 45) % 8]} on ${n[0].text}`,
    distanceM: l(n[0]),
    timeS: c(n[0]),
    lon: h[0][0],
    lat: h[0][1],
  });
  for (let p = 1; p < n.length; p++) {
    let x = n[p - 1];
    let y = n[p];
    let m = o(x);
    let f = o(y);
    let v = f[0];
    if (y.round) {
      let Z = n[p + 1];
      let kt = 0;
      for (let L of y.pieces) {
        let F = s(L);
        let V = false;
        for (let G = graph.outStart[F]; G < graph.outStart[F + 1]; G++) {
          let q = graph.outEdge[G];
          if (!(t_net.eFlags[q] & 32) && e.allowed[q]) {
            V = true;
            break;
          }
        }
        if (V) {
          kt++;
        }
      }
      let Pt = (L) =>
        `${L}${L % 10 === 1 && L % 100 !== 11 ? "st" : L % 10 === 2 && L % 100 !== 12 ? "nd" : L % 10 === 3 && L % 100 !== 13 ? "rd" : "th"}`;
      let road = Z ? Z.text : r;
      d.push({
        maneuver: "roundabout",
        road,
        text: `At the roundabout, take the ${Pt(Math.max(1, kt))} exit onto ${road}`,
        distanceM: l(y) + (Z ? l(Z) : 0),
        timeS: c(y) + (Z ? c(Z) : 0),
        lon: v[0],
        lat: v[1],
      });
      if (Z) {
        p++;
      }
      continue;
    }
    let b = turnAngle(bearingOf(m, true), bearingOf(f, false));
    let maneuver = classifyTurn(b);
    let N;
    let S = /_link$/.test(y.hw);
    let E = /_link$/.test(x.hw);
    let z = y.text !== "the ramp";
    if (S && /^(motorway|trunk)/.test(x.hw)) {
      maneuver = "ramp";
      N = `Take the ${b > 8 ? "exit on the right" : b < -8 ? "exit on the left" : "exit"}${z ? ` onto ${y.text}` : ""}`;
    } else if (E && /^(motorway|trunk)$/.test(y.hw)) {
      maneuver = "merge";
      N = `Merge onto ${y.text}`;
    } else if (S) {
      N = `${maneuver === "continue" ? "Take the ramp" : `${TURN_TEXT[maneuver]} onto the ramp`}${z ? ` (${y.text})` : ""}`;
      maneuver = maneuver === "continue" ? "ramp" : maneuver;
    } else {
      N = maneuver === "continue" ? `Continue onto ${y.text}` : `${TURN_TEXT[maneuver]} onto ${y.text}`;
    }
    d.push({
      maneuver,
      road: y.text,
      text: N,
      distanceM: l(y),
      timeS: c(y),
      lon: v[0],
      lat: v[1],
    });
  }
  let u = a.coords[a.coords.length - 1];
  d.push({
    maneuver: "arrive",
    road: "",
    text: `Arrive at ${r}`,
    distanceM: 0,
    timeS: 0,
    lon: u[0],
    lat: u[1],
  });
  let g = [];
  for (let p of d) {
    let x = g[g.length - 1];
    if (x && p.maneuver === "continue" && p.distanceM < 30 && x.maneuver !== "depart") {
      x.distanceM += p.distanceM;
      x.timeS += p.timeS;
      continue;
    }
    g.push(p);
  }
  return g;
}
