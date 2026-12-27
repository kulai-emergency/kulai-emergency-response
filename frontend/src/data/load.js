import { toUTM } from "../geo/projection.js";

const Q = 1000000;

function decodeWays(ways, names, highway_codes) {
  return ways.map((r) => ({
    osmId: r[0],
    highway: highway_codes[r[1]],
    name: names[r[2]],
    ref: names[r[3]],
    maxspeed: r[4],
    nameEn: names[r[5]],
    onewayRaw: names[r[6]],
    accessRaw: names[r[7]],
    bridge: r[8] === 1,
    tunnel: r[9] === 1,
    layer: r[10],
    surface: names[r[11]],
    lanes: names[r[12]],
    junction: names[r[13]],
  }));
}

function decodeNetwork(t) {
  let highway_codes = t.meta.highway_codes;
  let nNodes = t.nodes.length / 2;
  let nodeLon = new Float64Array(nNodes);
  let nodeLat = new Float64Array(nNodes);
  let nodeX = new Float64Array(nNodes);
  let nodeY = new Float64Array(nNodes);
  for (let N = 0; N < nNodes; N++) {
    nodeLon[N] = t.nodes[2 * N] / Q;
    nodeLat[N] = t.nodes[2 * N + 1] / Q;
    let [S, E] = toUTM(nodeLon[N], nodeLat[N]);
    nodeX[N] = S;
    nodeY[N] = E;
  }
  let t_edges = t.edges;
  let length = t_edges.u.length;
  let s = 0;
  for (let N of t_edges.geom) {
    s += N.length / 2;
  }
  let d = new Int32Array(length + 1);
  let h = new Float64Array(s);
  let u = new Float64Array(s);
  let gX = new Float64Array(s);
  let gY = new Float64Array(s);
  let gCum = new Float64Array(s);
  let y = 0;
  for (let N = 0; N < length; N++) {
    d[N] = y;
    let S = t_edges.geom[N];
    let E = 0;
    let z = 0;
    for (let Z = 0; Z < S.length; Z += 2) {
      if (Z === 0) {
        E = S[0];
        z = S[1];
      } else {
        E += S[Z];
        z += S[Z + 1];
      }
      h[y] = E / Q;
      u[y] = z / Q;
      let [kt, Pt] = toUTM(h[y], u[y]);
      gX[y] = kt;
      gY[y] = Pt;
      gCum[y] = Z === 0 ? 0 : gCum[y - 1] + Math.hypot(kt - gX[y - 1], Pt - gY[y - 1]);
      y++;
    }
  }
  d[length] = y;
  let ways = decodeWays(t.ways, t.names, highway_codes);
  let eWay = Int32Array.from(t_edges.way);
  let eHw = new Uint8Array(length);
  let roadIndex = new Map();
  let map = new Map();
  for (let N = 0; N < length; N++) {
    let S = ways[eWay[N]];
    eHw[N] = highway_codes.indexOf(S.highway);
    for (let E of [S.name, S.ref ? `Route ${S.ref}` : ""]) {
      if (!E) {
        continue;
      }
      let z = E.toLowerCase();
      if (!roadIndex.has(z)) {
        roadIndex.set(z, []);
        map.set(z, E);
      }
      roadIndex.get(z).push(N);
    }
  }
  return {
    nNodes,
    nEdges: length,
    nodeLon,
    nodeLat,
    nodeX,
    nodeY,
    eU: Int32Array.from(t_edges.u),
    eV: Int32Array.from(t_edges.v),
    eLen: Float64Array.from(t_edges.len),
    eWay,
    eFlags: Uint8Array.from(t_edges.flags),
    eHw,
    gOff: d,
    gLon: h,
    gLat: u,
    gX,
    gY,
    gCum,
    ways,
    hwCodes: highway_codes,
    meta: t.meta,
    roadIndex,
    roadNames: [...map.values()].sort((N, S) => N.localeCompare(S)),
  };
}

function decodeContext(t, highway_codes) {
  let length = t.geom.length;
  let r = 0;
  for (let c of t.geom) {
    r += c.length / 2;
  }
  let i = new Int32Array(length + 1);
  let n = new Float64Array(r);
  let o = new Float64Array(r);
  let l = 0;
  for (let c = 0; c < length; c++) {
    i[c] = l;
    let s = t.geom[c];
    let d = 0;
    let h = 0;
    for (let u = 0; u < s.length; u += 2) {
      if (u === 0) {
        d = s[0];
        h = s[1];
      } else {
        d += s[u];
        h += s[u + 1];
      }
      n[l] = d / Q;
      o[l] = h / Q;
      l++;
    }
  }
  i[length] = l;
  return {
    n: length,
    gOff: i,
    gLon: n,
    gLat: o,
    reason: Uint8Array.from(t.reason),
    poly: Uint8Array.from(t.poly),
    reasons: t.reasons,
    hw: t.way.map((c) => {
      let s = t.ways[c];
      if (s) {
        return highway_codes[s[1]] ?? "other";
      }
      return "other";
    }),
  };
}

async function loadJson(t, e) {
  e?.(t);
  let a = t.split("/").pop();
  let r =
    typeof document !== "undefined"
      ? document.querySelector(`script[type="application/json"][data-file="${a}"]`)
      : null;
  if (r?.textContent) {
    return JSON.parse(r.textContent);
  }
  let i = await fetch(t);
  if (!i.ok) {
    throw new Error(`Could not load ${t} (HTTP ${i.status})`);
  }
  return await i.json();
}

export async function loadDatasets(t = "data/", e) {
  let [a, r, facilities, population, audit] = await Promise.all([
    loadJson(`${t}network.json`, e),
    loadJson(`${t}context.json`, e),
    loadJson(`${t}facilities.json`, e),
    loadJson(`${t}population.json`, e),
    loadJson(`${t}audit.json`, e),
  ]);
  let boundary = await loadJson(`${t}kulai_boundary.json`, e).catch(() => null);
  e?.("Building road graph");
  let net = decodeNetwork(a);
  let context = decodeContext(r, a.meta.highway_codes);
  return {
    net,
    context,
    facilities,
    population,
    audit,
    boundary,
    loadedAt: new Date(),
  };
}
