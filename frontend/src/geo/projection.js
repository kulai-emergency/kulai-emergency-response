const F = 0.0033528106647474805;

const K0 = 0.9996;

const N_ = F / (2 - F);

const A_ = (6378137 / (1 + N_)) * (1 + (N_ * N_) / 4 + N_ ** 4 / 64);

const ALPHA = [
  N_ / 2 - (2 * N_ * N_) / 3 + (5 * N_ ** 3) / 16,
  (13 * N_ * N_) / 48 - (3 * N_ ** 3) / 5,
  (61 * N_ ** 3) / 240,
];

const C_ = (2 * Math.sqrt(N_)) / (1 + N_);

export function toUTM(t, e, a = 48) {
  let r = ((a - 1) * 6 - 180 + 3) * (Math.PI / 180);
  let i = (e * Math.PI) / 180;
  let n = (t * Math.PI) / 180 - r;
  let o = Math.sin(i);
  let l = Math.sinh(Math.atanh(o) - C_ * Math.atanh(C_ * o));
  let c = Math.atan2(l, Math.cos(n));
  let s = Math.atanh(Math.sin(n) / Math.sqrt(1 + l * l));
  let d = c;
  let h = s;
  for (let u = 1; u <= 3; u++) {
    let g = ALPHA[u - 1];
    d += g * Math.sin(2 * u * c) * Math.cosh(2 * u * s);
    h += g * Math.cos(2 * u * c) * Math.sinh(2 * u * s);
  }
  return [500000 + K0 * A_ * h, K0 * A_ * d];
}

export const WORLD_ZOOM = 14;

const WORLD_SIZE = 256 * 2 ** WORLD_ZOOM;

function lonToWorldX(t) {
  return ((t + 180) / 360) * WORLD_SIZE;
}

function latToWorldY(t) {
  let e = Math.sin((t * Math.PI) / 180);
  return (0.5 - Math.log((1 + e) / (1 - e)) / (4 * Math.PI)) * WORLD_SIZE;
}

function worldXToLon(t) {
  return (t / WORLD_SIZE) * 360 - 180;
}

function worldYToLat(t) {
  let e = Math.PI - (2 * Math.PI * t) / WORLD_SIZE;
  return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(e) - Math.exp(-e)));
}

export class LocalFrame {
  ox;
  oy;
  constructor(e, a) {
    this.ox = lonToWorldX(e);
    this.oy = latToWorldY(a);
  }
  x(e) {
    return lonToWorldX(e) - this.ox;
  }
  y(e) {
    return latToWorldY(e) - this.oy;
  }
  lon(e) {
    return worldXToLon(e + this.ox);
  }
  lat(e) {
    return worldYToLat(e + this.oy);
  }
}

export function metresPerPixel(t) {
  return (156543.03392 * Math.cos((t * Math.PI) / 180)) / 2 ** WORLD_ZOOM;
}
