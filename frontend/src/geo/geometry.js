export function closestOnSegment(t, e, a, r, i, n) {
  let o = i - a;
  let l = n - r;
  let c = o * o + l * l;
  let s = c > 0 ? ((t - a) * o + (e - r) * l) / c : 0;
  s = s < 0 ? 0 : s > 1 ? 1 : s;
  let d = a + s * o;
  let h = r + s * l;
  return [s, (t - d) ** 2 + (e - h) ** 2, d, h];
}

function pointInRing(t, e, a) {
  let r = false;
  for (let i = 0, n = a.length - 1; i < a.length; n = i++) {
    let o = a[i][0];
    let l = a[i][1];
    let c = a[n][0];
    let s = a[n][1];
    if (l > e != s > e && t < ((c - o) * (e - l)) / (s - l) + o) {
      r = !r;
    }
  }
  return r;
}

export function pointInPolygon(t, e, a) {
  if (!a.length || !pointInRing(t, e, a[0])) {
    return false;
  }
  for (let r = 1; r < a.length; r++) {
    if (pointInRing(t, e, a[r])) {
      return false;
    }
  }
  return true;
}

function segIntersect(t, e, a, r, i, n, o, l) {
  let c = (g, p, x, y, m, f) => Math.sign((x - g) * (f - p) - (y - p) * (m - g));
  let s = c(t, e, a, r, i, n);
  let d = c(t, e, a, r, o, l);
  let h = c(i, n, o, l, t, e);
  let u = c(i, n, o, l, a, r);
  return s !== d && h !== u;
}

export function polylineHitsPolygon(t, e, a, r, i) {
  for (let n = a; n < r; n++) {
    if (pointInRing(t[n], e[n], i)) {
      return true;
    }
  }
  for (let n = a; n < r - 1; n++) {
    for (let o = 0, l = i.length - 1; o < i.length; l = o++) {
      if (segIntersect(t[n], e[n], t[n + 1], e[n + 1], i[l][0], i[l][1], i[o][0], i[o][1])) {
        return true;
      }
    }
  }
  return false;
}

export function ringCentroid(t) {
  let e = 0;
  let a = 0;
  let r = 0;
  for (let i = 0, n = t.length - 1; i < t.length; n = i++) {
    let o = t[n][0] * t[i][1] - t[i][0] * t[n][1];
    e += o;
    a += (t[n][0] + t[i][0]) * o;
    r += (t[n][1] + t[i][1]) * o;
  }
  if (Math.abs(e) < 1e-12) {
    let i = 0;
    let n = 0;
    for (let o of t) {
      i += o[0];
      n += o[1];
    }
    return [i / t.length, n / t.length];
  }
  return [a / (3 * e), r / (3 * e)];
}

const WGS84_A = 6378137;

const WGS84_E2 = 0.0066943799901413165;

const WGS84_E = Math.sqrt(WGS84_E2);

function authalicQ(t) {
  let e = Math.sin(t);
  return (
    (1 - WGS84_E2) *
    (e / (1 - WGS84_E2 * e * e) - (1 / (2 * WGS84_E)) * Math.log((1 - WGS84_E * e) / (1 + WGS84_E * e)))
  );
}

const QP = authalicQ(Math.PI / 2);

const RQ = WGS84_A * Math.sqrt(QP / 2);

function ringAreaKm2(t) {
  let t_length = t.length;
  if (t_length < 3) {
    return 0;
  }
  let a = Math.PI / 180;
  let r = (o) => RQ * o * a;
  let i = (o) => (RQ * authalicQ(o * a)) / QP;
  let n = 0;
  for (let o = 0; o < t_length; o++) {
    let l = t[o];
    let c = t[(o + 1) % t_length];
    n += r(l[0]) * i(c[1]) - r(c[0]) * i(l[1]);
  }
  return Math.abs(n) / 2 / 1000000;
}

export function polygonsAreaKm2(polygons) {
  let e = 0;
  for (let a of polygons) {
    a.forEach((r, i) => {
      e += (i === 0 ? 1 : -1) * ringAreaKm2(r);
    });
  }
  return e;
}
