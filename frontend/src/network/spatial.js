import { closestOnSegment } from "../geo/geometry.js";
import { toUTM } from "../geo/projection.js";

export class SegmentIndex {
  net;
  cell;
  x0;
  y0;
  nx;
  ny;
  cells = new Map();
  constructor(e, a = 250) {
    this.net = e;
    this.cell = a;
    let r = Infinity;
    let i = Infinity;
    let n = -Infinity;
    let o = -Infinity;
    for (let l = 0; l < e.gX.length; l++) {
      let c = e.gX[l];
      let s = e.gY[l];
      if (c < r) {
        r = c;
      }
      if (c > n) {
        n = c;
      }
      if (s < i) {
        i = s;
      }
      if (s > o) {
        o = s;
      }
    }
    this.x0 = r - 1;
    this.y0 = i - 1;
    this.nx = Math.ceil((n - r + 2) / a) + 1;
    this.ny = Math.ceil((o - i + 2) / a) + 1;
    for (let l = 0; l < e.nEdges; l++) {
      for (let c = e.gOff[l]; c < e.gOff[l + 1] - 1; c++) {
        let s = e.gX[c];
        let d = e.gY[c];
        let h = e.gX[c + 1];
        let u = e.gY[c + 1];
        let g = Math.floor((Math.min(s, h) - this.x0) / a);
        let p = Math.floor((Math.max(s, h) - this.x0) / a);
        let x = Math.floor((Math.min(d, u) - this.y0) / a);
        let y = Math.floor((Math.max(d, u) - this.y0) / a);
        for (let m = g; m <= p; m++) {
          for (let f = x; f <= y; f++) {
            let v = f * this.nx + m;
            let b = this.cells.get(v);
            if (!b) {
              b = [];
              this.cells.set(v, b);
            }
            b.push(l, c);
          }
        }
      }
    }
  }
  nearest(e, a, r, i = 5000) {
    let net = this.net;
    let o = Math.floor((e - this.x0) / this.cell);
    let l = Math.floor((a - this.y0) / this.cell);
    let c = null;
    let s = Infinity;
    let d = Math.ceil(i / this.cell) + 1;
    for (let h = 0; h <= d && !(c && (h - 1) * this.cell > Math.sqrt(s)); h++) {
      for (let u = o - h; u <= o + h; u++) {
        for (let g = l - h; g <= l + h; g++) {
          if (
            Math.max(Math.abs(u - o), Math.abs(g - l)) !== h ||
            u < 0 ||
            g < 0 ||
            u >= this.nx ||
            g >= this.ny
          ) {
            continue;
          }
          let p = this.cells.get(g * this.nx + u);
          if (p) {
            for (let x = 0; x < p.length; x += 2) {
              let y = p[x];
              let m = p[x + 1];
              if (!r(y)) {
                continue;
              }
              let [f, v, x_1, y_1] = closestOnSegment(
                e,
                a,
                net.gX[m],
                net.gY[m],
                net.gX[m + 1],
                net.gY[m + 1],
              );
              if (v < s) {
                s = v;
                let N = net.gOff[y];
                let S = net.gCum[m] + f * (net.gCum[m + 1] - net.gCum[m]);
                let E = net.gCum[net.gOff[y + 1] - 1] - net.gCum[N];
                c = {
                  edge: y,
                  t: E > 0 ? S / E : 0,
                  x: x_1,
                  y: y_1,
                  distance: Math.sqrt(v),
                };
              }
            }
          }
        }
      }
    }
    if (c && c.distance <= i) {
      return c;
    }
    return null;
  }
  withinRadius(e, a, r, i) {
    let net = this.net;
    let set = new Set();
    let l = r * r;
    let c = Math.floor((e - r - this.x0) / this.cell);
    let s = Math.floor((e + r - this.x0) / this.cell);
    let d = Math.floor((a - r - this.y0) / this.cell);
    let h = Math.floor((a + r - this.y0) / this.cell);
    for (let u = c; u <= s; u++) {
      for (let g = d; g <= h; g++) {
        let p = this.cells.get(g * this.nx + u);
        if (p) {
          for (let x = 0; x < p.length; x += 2) {
            let y = p[x];
            let m = p[x + 1];
            if (set.has(y) || !i(y)) {
              continue;
            }
            let [, f] = closestOnSegment(e, a, net.gX[m], net.gY[m], net.gX[m + 1], net.gY[m + 1]);
            if (f <= l) {
              set.add(y);
            }
          }
        }
      }
    }
    return [...set];
  }
  inBBox(e, a, r, i) {
    let set = new Set();
    let o = Math.floor((e - this.x0) / this.cell);
    let l = Math.floor((r - this.x0) / this.cell);
    let c = Math.floor((a - this.y0) / this.cell);
    let s = Math.floor((i - this.y0) / this.cell);
    for (let d = o; d <= l; d++) {
      for (let h = c; h <= s; h++) {
        let u = this.cells.get(h * this.nx + d);
        if (u) {
          for (let g = 0; g < u.length; g += 2) {
            set.add(u[g]);
          }
        }
      }
    }
    return set;
  }
}

export function pointAt(t, e, a) {
  let r = t.gOff[e];
  let i = t.gOff[e + 1];
  let n = t.gCum[i - 1] - t.gCum[r];
  let o = t.gCum[r] + a * n;
  for (let l = r; l < i - 1; l++) {
    if (t.gCum[l + 1] >= o || l === i - 2) {
      let c = t.gCum[l + 1] - t.gCum[l];
      let s = c > 0 ? (o - t.gCum[l]) / c : 0;
      return [t.gLon[l] + s * (t.gLon[l + 1] - t.gLon[l]), t.gLat[l] + s * (t.gLat[l + 1] - t.gLat[l])];
    }
  }
  return [t.gLon[r], t.gLat[r]];
}

export function snapLonLat(index, inputLon, inputLat, r, i, n = 5000) {
  let [o, l] = toUTM(inputLon, inputLat);
  let c = index.nearest(o, l, r, n);
  if (!c) {
    return null;
  }
  let [s, d] = pointAt(index.net, c.edge, c.t);
  return {
    edge: c.edge,
    t: c.t,
    lon: s,
    lat: d,
    inputLon,
    inputLat,
    snapDistance: c.distance,
    label: i,
  };
}
