const osmTileUrl = (t, e, a) => `https://tile.openstreetmap.org/${t}/${e}/${a}.png`;

class TileSource {
  static STALL_MS = 10000;
  needsReferer;
  label;
  cache = new Map();
  queue = [];
  active = 0;
  okCount = 0;
  errCount = 0;
  listeners = new Set();
  redrawPending = false;
  status = {
    state: "idle",
    message: "",
  };
  url = osmTileUrl;
  maxZoom = 19;
  prefetch = false;
  basemap = true;
  bounds = null;
  minZoom = 0;
  timer = 0;
  streak = 0;
  lastProgress = 0;
  constructor(e = true, a = "OpenStreetMap tiles") {
    this.needsReferer = e;
    this.label = a;
    if (e && typeof location !== "undefined" && location.protocol === "file:") {
      this.status = {
        state: "file",
        message:
          "OpenStreetMap only serves its map tiles to pages opened from a web address. This copy was opened as a local file, so the OSM basemap is off. Use the Buka-Dashboard launcher (or any local web server) to see it.",
      };
    }
  }
  onChange(e) {
    this.listeners.add(e);
    return () => this.listeners.delete(e);
  }
  notify() {
    if (!this.redrawPending) {
      this.redrawPending = true;
      requestAnimationFrame(() => {
        this.redrawPending = false;
        this.listeners.forEach((e) => e());
      });
    }
  }
  armWatchdog() {
    let e = Math.max(500, this.lastProgress + TileSource.STALL_MS - Date.now());
    this.timer = window.setTimeout(() => {
      this.timer = 0;
      if (!(this.active <= 0 || !this.usable)) {
        if (Date.now() - this.lastProgress >= TileSource.STALL_MS) {
          this.block(
            this.okCount === 0
              ? "did not respond within 10 seconds."
              : "stopped responding (no tile arrived for 10 seconds).",
          );
        } else {
          this.armWatchdog();
        }
      }
    }, e);
  }
  cancelInFlight() {
    for (let [e, a] of this.cache) {
      if (a.state === "loading") {
        a.img.onload = a.img.onerror = null;
        a.img.src = "";
        this.cache.delete(e);
      }
    }
    this.active = 0;
  }
  block(e) {
    clearTimeout(this.timer);
    this.timer = 0;
    this.cancelInFlight();
    this.status = {
      state: "blocked",
      message: `${this.label} ${e}${this.basemap ? " The Offline Map (drawn from the dashboard's own data) is shown instead." : ""} To see them, check the internet connection, or open the dashboard with the Buka-Dashboard launcher or host it on a website (the claude.ai viewer blocks external images).`,
    };
    this.queue = [];
    this.notify();
  }
  get usable() {
    return this.status.state !== "blocked" && this.status.state !== "file";
  }
  peek(e, a, r) {
    let i = this.cache.get(`${e}/${a}/${r}`);
    if (i && i.state === "ok") {
      return i.img;
    }
    return null;
  }
  want(e) {
    if (!this.usable) {
      return;
    }
    let a = new Set(e);
    this.queue = this.queue.filter((r) => a.has(r));
    for (let r of e) {
      let i = this.cache.get(r);
      if (i) {
        if (i.state === "queued" && !this.queue.includes(r)) {
          this.queue.push(r);
        }
      } else {
        this.cache.set(r, {
          img: new Image(),
          state: "queued",
        });
        this.queue.push(r);
      }
    }
    this.pump();
    this.trim();
  }
  pump() {
    while (this.active < 6 && this.queue.length && this.usable) {
      let e = this.queue.shift();
      let a = this.cache.get(e);
      if (!a || a.state !== "queued") {
        continue;
      }
      let [r, i, n] = e.split("/").map(Number);
      a.state = "loading";
      this.active++;
      if (this.status.state === "idle") {
        this.status = {
          state: "loading",
          message: `Loading ${this.label}\u2026`,
        };
      }
      if (this.active === 1) {
        this.lastProgress = Date.now();
      }
      if (!this.timer) {
        this.armWatchdog();
      }
      let o = a.img;
      o.decoding = "async";
      o.referrerPolicy = "strict-origin-when-cross-origin";
      o.onload = () => {
        a.state = "ok";
        this.active--;
        this.okCount++;
        this.streak = 0;
        this.lastProgress = Date.now();
        if (this.status.state !== "ok") {
          this.status = {
            state: "ok",
            message: "",
          };
        }
        this.notify();
        this.pump();
      };
      o.onerror = () => {
        a.state = "error";
        this.active--;
        this.errCount++;
        this.streak++;
        this.lastProgress = Date.now();
        if (this.okCount === 0 && this.errCount >= 4) {
          this.block(
            "could not be loaded (no internet, or the page blocks external images, as the claude.ai artifact viewer does).",
          );
          return;
        }
        if (this.streak >= 12) {
          this.block("stopped loading (12 tiles failed in a row; the connection may have been lost).");
          return;
        }
        setTimeout(() => this.cache.delete(e), 15000);
        this.pump();
      };
      o.src = this.url(r, i, n);
    }
  }
  trim() {
    if (!(this.cache.size < 600)) {
      for (let [e, a] of this.cache) {
        if (this.cache.size < 450) {
          break;
        }
        if (a.state === "ok" || a.state === "error") {
          this.cache.delete(e);
        }
      }
    }
  }
  stats() {
    return {
      ok: this.okCount,
      errors: this.errCount,
      cached: this.cache.size,
      state: this.status.state,
    };
  }
  reset() {
    clearTimeout(this.timer);
    this.timer = 0;
    this.streak = 0;
    this.cancelInFlight();
    this.cache.clear();
    this.queue = [];
    this.okCount = 0;
    this.errCount = 0;
    this.status = {
      state: "idle",
      message: "",
    };
    this.notify();
  }
}

export const tiles = new TileSource();

let tomtomKey = "";

export function tileRange(t, e, a, bounds) {
  let i = 2 ** t;
  let n = (l) => (l / i) * 360 - 180;
  let o = (l) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * l) / i))) * 180) / Math.PI;
  return n(e) <= bounds[2] && n(e + 1) >= bounds[0] && o(a + 1) <= bounds[3] && o(a) >= bounds[1];
}

export const trafficTiles = new TileSource(false, "TomTom traffic tiles");

const tomtomFlowTileUrl = (t, e, a) =>
  `https://api.tomtom.com/traffic/map/4/tile/flow/relative0/${t}/${e}/${a}.png?key=${encodeURIComponent(tomtomKey)}&tileSize=256`;

trafficTiles.url = tomtomFlowTileUrl;

trafficTiles.basemap = false;

export function setTomtomKey(t) {
  if (t !== tomtomKey) {
    tomtomKey = t;
    trafficTiles.reset();
    tomtomSatTiles.reset();
  }
}

let serverTiles = false;

let serverTilesStamp = 0;

export function useServerTiles(t, e) {
  serverTiles = t;
  trafficTiles.url = t
    ? (a, r, i) => `/api/traffic/tiles/${a}/${r}/${i}.png?ts=${serverTilesStamp}`
    : tomtomFlowTileUrl;
  trafficTiles.bounds = t ? e : null;
  trafficTiles.minZoom = t ? 8 : 0;
  trafficTiles.maxZoom = t ? 22 : 19;
  trafficTiles.reset();
}

export function refreshTrafficTiles(t = Math.floor(Date.now() / 300000)) {
  if (!(!serverTiles || t === serverTilesStamp)) {
    serverTilesStamp = t;
    trafficTiles.reset();
  }
}

export const satTiles = new TileSource(false, "Esri World Imagery satellite tiles");

satTiles.url = (t, e, a) =>
  `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${t}/${a}/${e}`;

satTiles.maxZoom = 19;

satTiles.prefetch = true;

export const tomtomSatTiles = new TileSource(false, "TomTom satellite tiles");

tomtomSatTiles.url = (t, e, a) =>
  `https://api.tomtom.com/map/1/tile/sat/main/${t}/${e}/${a}.jpg?key=${encodeURIComponent(tomtomKey)}`;

tomtomSatTiles.maxZoom = 19;

export const roadsTiles = new TileSource(false, "Esri road labels");

roadsTiles.url = (t, e, a) =>
  `https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/${t}/${a}/${e}`;

roadsTiles.maxZoom = 19;

roadsTiles.prefetch = true;

roadsTiles.basemap = false;

export const labelsTiles = new TileSource(false, "Esri place labels");

labelsTiles.url = (t, e, a) =>
  `https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/${t}/${a}/${e}`;

labelsTiles.maxZoom = 19;

labelsTiles.prefetch = true;

labelsTiles.basemap = false;

export function tileSourceFor(t) {
  switch (t) {
    case "esri":
      return satTiles;
    case "tomtom-sat":
      return tomtomSatTiles;
    case "esri-roads":
      return roadsTiles;
    case "esri-labels":
      return labelsTiles;
    default:
      return tiles;
  }
}

export const allTileSources = () => [tiles, satTiles, tomtomSatTiles, roadsTiles, labelsTiles];

export const hasTomtomKey = () => !!tomtomKey;

export function isTileSourceUsable(tileSource) {
  if (tileSource === "tomtom-sat" && !tomtomKey) {
    return false;
  }
  return tileSourceFor(tileSource).usable;
}

export function trafficTilesAvailable() {
  return !!tomtomKey || serverTiles;
}
