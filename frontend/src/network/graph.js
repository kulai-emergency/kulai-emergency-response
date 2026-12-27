export class Graph {
  net;
  outStart;
  outEdge;
  outDir;
  outTo;
  constructor(e) {
    this.net = e;
    let { nNodes, nEdges, eU, eV, eFlags } = e;
    let l = new Int32Array(nNodes + 1);
    for (let d = 0; d < nEdges; d++) {
      l[eU[d]]++;
      if (!(eFlags[d] & 1)) {
        l[eV[d]]++;
      }
    }
    this.outStart = new Int32Array(nNodes + 1);
    for (let d = 0; d < nNodes; d++) {
      this.outStart[d + 1] = this.outStart[d] + l[d];
    }
    let c = this.outStart[nNodes];
    this.outEdge = new Int32Array(c);
    this.outDir = new Uint8Array(c);
    this.outTo = new Int32Array(c);
    let s = this.outStart.slice(0, nNodes);
    for (let d = 0; d < nEdges; d++) {
      let h = s[eU[d]]++;
      this.outEdge[h] = d;
      this.outDir[h] = 0;
      this.outTo[h] = eV[d];
      if (!(eFlags[d] & 1)) {
        h = s[eV[d]]++;
        this.outEdge[h] = d;
        this.outDir[h] = 1;
        this.outTo[h] = eU[d];
      }
    }
  }
}

export const DEFAULT_SPEEDS = {
  motorway: 90,
  motorway_link: 50,
  trunk: 70,
  trunk_link: 40,
  primary: 60,
  primary_link: 40,
  secondary: 50,
  secondary_link: 35,
  tertiary: 40,
  tertiary_link: 30,
  unclassified: 35,
  residential: 25,
  living_street: 15,
  service: 15,
  road: 30,
  track: 15,
  path: 10,
  cycleway: 10,
  other: 15,
};

export const DEFAULT_SETTINGS = {
  allowPrivate: false,
  allowTracks: false,
  useOsmMaxspeed: true,
  speeds: {
    ...DEFAULT_SPEEDS,
  },
};

export const NO_MODIFIERS = {
  closed: new Set(),
  restricted: new Map(),
};

export class CostModel {
  net;
  settings;
  mods;
  allowed;
  dist;
  time;
  rawDist;
  rawTime;
  speedKmh;
  speedSource;
  constructor(e, a, r) {
    this.net = e;
    this.settings = a;
    this.mods = r;
    let i = e.nEdges;
    this.allowed = new Uint8Array(i);
    this.dist = new Float64Array(i);
    this.time = new Float64Array(i);
    this.rawDist = new Float64Array(i);
    this.rawTime = new Float64Array(i);
    this.speedKmh = new Float64Array(i);
    this.speedSource = new Uint8Array(i);
    for (let n = 0; n < i; n++) {
      let o = e.eFlags[n];
      let l = (!(o & 8) || a.allowPrivate) && (!(o & 16) || a.allowTracks);
      this.allowed[n] = l ? 1 : 0;
      let c = e.ways[e.eWay[n]];
      let s;
      let d = r.liveSpeed?.get(n);
      if (d !== undefined && d > 0) {
        s = d;
        this.speedSource[n] = 2;
      } else if (a.useOsmMaxspeed && c.maxspeed > 0) {
        s = c.maxspeed;
        this.speedSource[n] = 1;
      } else {
        s = a.speeds[c.highway] ?? a.speeds.other ?? 15;
      }
      let h = r.restricted.get(n);
      if (h !== undefined) {
        s = s * h;
      }
      this.speedKmh[n] = s;
      let u = e.eLen[n];
      this.rawDist[n] = u;
      this.rawTime[n] = u / (s / 3.6);
      let g = l && !r.closed.has(n);
      this.dist[n] = g ? u : Infinity;
      this.time[n] = g ? this.rawTime[n] : Infinity;
    }
  }
  costs(e) {
    if (e === "distance") {
      return this.dist;
    }
    return this.time;
  }
  rawCosts(e) {
    if (e === "distance") {
      return this.rawDist;
    }
    return this.rawTime;
  }
}

export function weakComponents(net, e, a) {
  let r = new Int32Array(net.nNodes);
  for (let d = 0; d < net.nNodes; d++) {
    r[d] = d;
  }
  let i = (d) => {
    while (r[d] !== d) {
      r[d] = r[r[d]];
      d = r[d];
    }
    return d;
  };
  let n = new Uint8Array(net.nNodes);
  for (let d = 0; d < net.nEdges; d++) {
    if (!Number.isFinite(e.dist[d])) {
      continue;
    }
    let h = i(net.eU[d]);
    let u = i(net.eV[d]);
    n[net.eU[d]] = 1;
    n[net.eV[d]] = 1;
    if (h !== u) {
      r[h] = u;
    }
  }
  let comp = new Int32Array(net.nNodes).fill(-1);
  let sizes = new Map();
  for (let d = 0; d < net.nNodes; d++) {
    if (!n[d]) {
      continue;
    }
    let h = i(d);
    comp[d] = h;
    if (!(a && !a[d])) {
      sizes.set(h, (sizes.get(h) ?? 0) + 1);
    }
  }
  let largest = -1;
  let s = 0;
  for (let [d, h] of sizes) {
    if (h > s) {
      s = h;
      largest = d;
    }
  }
  return {
    comp,
    count: sizes.size,
    largest,
    sizes,
  };
}
