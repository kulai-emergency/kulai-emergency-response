export const GRID = {
  lon0: 103.3,
  lat0: 1.95,
  step: 0.05,
};

export function gridLabel(t, e) {
  return `${String.fromCharCode(65 + t)}${e + 1}`;
}

export function gridRef(t, e) {
  let a = Math.floor((t - GRID.lon0) / GRID.step);
  let r = Math.floor((GRID.lat0 - e) / GRID.step);
  if (a >= 0 && a < 26 && r >= 0 && r < 40) {
    return gridLabel(a, r);
  }
  return null;
}
