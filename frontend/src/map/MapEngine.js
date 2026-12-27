import { select } from "d3-selection";
import { zoom, zoomIdentity } from "d3-zoom";
import { WORLD_ZOOM, metresPerPixel } from "../geo/projection.js";
import { buildMapGeometry, buildRegionalPaths, buildRoadPaths, cachedGeometry } from "./geometry.js";
import { GRID, gridLabel } from "./grid.js";
import { drawFacilityMarker } from "./markers.js";
import { PLACES, regional } from "./regional.js";
import {
  BASEMAPS,
  CATEGORY_LAYER,
  COLORS,
  CONGESTION_COLORS,
  DEFAULT_LAYERS,
  EMPTY_OVERLAYS,
  FALLBACK_BASEMAP,
  GAP_COLORS,
  IMPACT_COLORS,
  INCIDENT_COLORS,
  NEAREST_ROUTE_COLOR,
  ROAD_ORDER,
  ROAD_WIDTH,
  SERVICE_BAND_COLORS,
  congestionClass,
} from "./styles.js";
import {
  isTileSourceUsable,
  labelsTiles,
  roadsTiles,
  satTiles,
  tileRange,
  tileSourceFor,
  tiles,
  tomtomSatTiles,
  trafficTiles,
  trafficTilesAvailable,
} from "./tiles.js";
import { IS_MAC, prefersReducedMotion } from "../util/env.js";

export class MapEngine {
  static PLAY_SECONDS = {
    route: 10,
    service: 8,
  };
  root;
  id = "map";
  base;
  fx;
  bctx;
  fctx;
  swipeEl;
  frame;
  wx;
  wy;
  net;
  facilities = [];
  facXY = [];
  roadPaths = new Map();
  contextPath = null;
  contextPolyPath = null;
  overlayCache = new Map();
  o = {
    ...EMPTY_OVERLAYS,
  };
  layers = {
    ...DEFAULT_LAYERS,
  };
  themeId = "satellite";
  visible = true;
  hintEl;
  hintTimer = 0;
  io = null;
  unTiles = () => {};
  unRegional = () => {};
  viewListeners = new Set();
  t = zoomIdentity;
  zoomer;
  sel;
  w = 0;
  h = 0;
  dpr = 1;
  baseDirty = true;
  fxDirty = true;
  raf = 0;
  hoverEdge = null;
  hoverFac = null;
  cursorLonLat = null;
  tool = "pan";
  swipe = {
    on: false,
    pos: 0.5,
  };
  routeAnim = null;
  routeCum = null;
  pulseOn = false;
  lastPulse = 0;
  cb = {};
  ro;
  hitEdge = () => null;
  ready = false;
  ctxLayer = null;
  initialBBox = null;
  studyMask = null;
  dimOutside = false;
  needsFit = false;
  moveRaf = 0;
  uiLight = false;
  bubbleRects = [];
  clusters = [];
  clustered = new Set();
  pb = {
    kind: null,
    playing: false,
    progress: 1,
    speed: 1,
    last: 0,
    acc: 0,
  };
  pbListeners = new Set();
  growBuckets = null;
  heatCanvas = null;
  constructor() {
    this.root = document.createElement("div");
    this.root.className = "map-engine";
    this.base = document.createElement("canvas");
    this.fx = document.createElement("canvas");
    this.base.className = "map-canvas";
    this.fx.className = "map-canvas map-fx";
    this.fx.setAttribute("role", "img");
    this.fx.setAttribute("aria-label", "Interactive map of the Kulai road network and emergency facilities");
    this.fx.tabIndex = 0;
    this.swipeEl = document.createElement("div");
    this.swipeEl.className = "map-swipe";
    this.swipeEl.innerHTML =
      '<div class="map-swipe-line"></div><button class="map-swipe-knob" aria-label="Drag to compare baseline and disrupted network">⇆</button><span class="map-swipe-tag left">Baseline</span><span class="map-swipe-tag right">Disrupted</span>';
    this.swipeEl.hidden = true;
    this.hintEl = document.createElement("div");
    this.hintEl.className = "map-hint";
    this.hintEl.setAttribute("aria-hidden", "true");
    this.root.append(this.base, this.fx, this.swipeEl, this.hintEl);
    this.bctx = this.base.getContext("2d");
    this.fctx = this.fx.getContext("2d");
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(this.root);
    this.setupSwipe();
    document.addEventListener("visibilitychange", () => this.request());
    if (typeof IntersectionObserver !== "undefined") {
      this.io = new IntersectionObserver(
        (e) => {
          let a = e.some((r) => r.isIntersecting);
          if (a !== this.visible) {
            this.visible = a;
            if (a) {
              this.request();
            }
          }
        },
        {
          rootMargin: "120px",
        },
      );
      this.io.observe(this.root);
    }
    trafficTiles.onChange(() => {
      if (this.layers.trafficTiles && trafficTilesAvailable()) {
        this.baseDirty = true;
        this.request();
      }
    });
    for (let e of [satTiles, tomtomSatTiles, roadsTiles, labelsTiles]) {
      e.onChange(() => {
        let a = BASEMAPS[this.themeId];
        if (
          a.tiles &&
          (tileSourceFor(a.tileSource) === e || a.tileOverlays?.some((r) => tileSourceFor(r.source) === e))
        ) {
          this.baseDirty = true;
          this.request();
        }
      });
    }
    this.unTiles = tiles.onChange(() => {
      if (BASEMAPS[this.themeId].tiles) {
        this.baseDirty = true;
        this.request();
      }
    });
    this.unRegional = regional.onChange(() => {
      this.baseDirty = true;
      this.request();
    });
    regional.load();
  }
  replaceNetwork(e) {
    if (!this.ready || !this.ctxLayer) {
      return;
    }
    this.net = e;
    let a = buildMapGeometry(e, this.ctxLayer, this.frame);
    this.wx = a.wx;
    this.wy = a.wy;
    this.roadPaths = a.roadPaths;
    this.studyMask = null;
    this.overlayCache.clear();
    this.hoverEdge = null;
    this.baseDirty = true;
    this.fxDirty = true;
    this.request();
  }
  setStudyMask(e, a) {
    if (!(e === this.studyMask && a === this.dimOutside)) {
      if (e !== this.studyMask && this.net) {
        this.studyMask = e;
        let r = cachedGeometry && cachedGeometry.net === this.net ? cachedGeometry : null;
        this.roadPaths = buildRoadPaths(this.net, this.wx, this.wy, e);
        if (r) {
          r.roadPaths = this.roadPaths;
        }
      }
      this.dimOutside = a;
      this.baseDirty = true;
      this.request();
    }
  }
  setData(e, a, r) {
    this.net = e;
    this.ctxLayer = a;
    let i = buildMapGeometry(e, a);
    this.frame = i.frame;
    this.wx = i.wx;
    this.wy = i.wy;
    this.roadPaths = i.roadPaths;
    this.contextPath = i.contextPath;
    this.contextPolyPath = i.contextPolyPath;
    this.facilities = r;
    this.facXY = r.map((n) => [i.frame.x(n.lon), i.frame.y(n.lat)]);
    this.setupZoom();
    this.ready = true;
    this.needsFit = true;
    this.resize();
  }
  addEdge(e, a) {
    let r = this.net.gOff[a];
    let i = this.net.gOff[a + 1];
    e.moveTo(this.wx[r], this.wy[r]);
    for (let n = r + 1; n < i; n++) {
      e.lineTo(this.wx[n], this.wy[n]);
    }
  }
  addSlice(e, a, r, i) {
    let net = this.net;
    let o = net.gOff[a];
    let l = net.gOff[a + 1];
    if (r <= 1e-9 && i >= 1 - 1e-9) {
      return this.addEdge(e, a);
    }
    let c = net.gCum[l - 1] - net.gCum[o];
    let s = net.gCum[o] + Math.min(r, i) * c;
    let d = net.gCum[o] + Math.max(r, i) * c;
    let h = false;
    for (let u = o; u < l - 1; u++) {
      let g = net.gCum[u];
      let p = net.gCum[u + 1];
      if (p < s || g > d) {
        continue;
      }
      let x = p - g || 1;
      let y = Math.max(0, (s - g) / x);
      let m = Math.min(1, (d - g) / x);
      let f = this.wx[u] + y * (this.wx[u + 1] - this.wx[u]);
      let v = this.wy[u] + y * (this.wy[u + 1] - this.wy[u]);
      let b = this.wx[u] + m * (this.wx[u + 1] - this.wx[u]);
      let j = this.wy[u] + m * (this.wy[u + 1] - this.wy[u]);
      if (!h) {
        e.moveTo(f, v);
        h = true;
      }
      e.lineTo(b, j);
    }
  }
  setupZoom() {
    this.sel = select(this.fx);
    this.zoomer = zoom()
      .scaleExtent([2 ** (4 - WORLD_ZOOM), 2 ** (19 - WORLD_ZOOM)])
      .clickDistance(5)
      .wheelDelta(
        (a) =>
          -a.deltaY *
          (a.deltaMode === 1 ? 0.05 : a.deltaMode ? 1 : 0.0025) *
          (a.ctrlKey && Math.abs(a.deltaY) < 50 ? 10 : 1),
      )
      .filter((a) => {
        let r = a;
        if (a.type === "dblclick") {
          return false;
        }
        if (a.type === "wheel") {
          let i = !!document.fullscreenElement && document.fullscreenElement.contains(this.root);
          let n = r.ctrlKey || r.metaKey || i;
          if (!n) {
            this.showHint(`Use ${IS_MAC ? "⌘" : "Ctrl"} + scroll to zoom the map`);
          }
          return n;
        }
        if (a.type === "touchstart") {
          return a.touches.length >= 2;
        }
        return !r.ctrlKey && !r.button;
      })
      .on("zoom", (a) => {
        this.t = a.transform;
        this.baseDirty = true;
        this.fxDirty = true;
        this.request();
        this.emitView();
      });
    this.sel.call(this.zoomer);
    this.fx.style.touchAction = "pan-y";
    let e = null;
    this.fx.addEventListener(
      "touchstart",
      (a) => {
        e = a.touches.length === 1 ? [a.touches[0].clientX, a.touches[0].clientY] : null;
      },
      {
        passive: true,
      },
    );
    this.fx.addEventListener(
      "touchmove",
      (a) => {
        if (!e || a.touches.length !== 1) {
          return;
        }
        let r = Math.abs(a.touches[0].clientX - e[0]);
        let i = Math.abs(a.touches[0].clientY - e[1]);
        if (r > i + 6) {
          this.showHint("Use two fingers to move the map");
        }
      },
      {
        passive: true,
      },
    );
    this.fx.addEventListener("click", (a) => this.handleClick(a, false));
    this.fx.addEventListener("dblclick", (a) => this.handleClick(a, true));
    this.fx.addEventListener("mousemove", (a) => this.handleMove(a));
    this.fx.addEventListener("mouseleave", () => {
      this.hoverEdge = null;
      this.hoverFac = null;
      this.cursorLonLat = null;
      this.fxDirty = true;
      this.request();
      this.cb.hover?.(null);
    });
    this.fx.addEventListener("keydown", (a) => {
      let a_key = a.key;
      if (a_key === "+" || a_key === "=") {
        this.zoomBy(1.6);
      } else if (a_key === "-") {
        this.zoomBy(1 / 1.6);
      } else if (a_key.startsWith("Arrow")) {
        let n = a_key === "ArrowLeft" ? 80 : a_key === "ArrowRight" ? -80 : 0;
        let o = a_key === "ArrowUp" ? 80 : a_key === "ArrowDown" ? -80 : 0;
        this.sel.call(this.zoomer.translateBy, n / this.t.k, o / this.t.k);
      } else {
        return;
      }
      a.preventDefault();
    });
  }
  setupSwipe() {
    let swipeEl = this.swipeEl;
    let a = false;
    let r = (i) => {
      if (!a) {
        return;
      }
      let n = this.root.getBoundingClientRect();
      this.swipe.pos = Math.min(0.95, Math.max(0.05, (i.clientX - n.left) / n.width));
      this.positionSwipe();
      this.baseDirty = true;
      this.request();
    };
    swipeEl.addEventListener("pointerdown", (i) => {
      a = true;
      swipeEl.setPointerCapture(i.pointerId);
      i.stopPropagation();
    });
    swipeEl.addEventListener("pointermove", r);
    swipeEl.addEventListener("pointerup", () => (a = false));
    swipeEl.addEventListener("keydown", (i) => {
      if (i.key === "ArrowLeft" || i.key === "ArrowRight") {
        this.swipe.pos = Math.min(
          0.95,
          Math.max(0.05, this.swipe.pos + (i.key === "ArrowLeft" ? -0.05 : 0.05)),
        );
        this.positionSwipe();
        this.baseDirty = true;
        this.request();
        i.preventDefault();
      }
    });
  }
  positionSwipe() {
    this.swipeEl.style.left = `${this.swipe.pos * 100}%`;
  }
  on(e) {
    this.cb = e;
  }
  mount(e) {
    if (this.root.parentElement !== e) {
      e.prepend(this.root);
    }
    this.resize();
  }
  setTheme(e) {
    this.themeId = e;
    this.root.dataset.theme = e;
    this.baseDirty = true;
    this.request();
  }
  setLayers(e) {
    if (this.layers.trafficTiles && !e.trafficTiles) {
      trafficTiles.want([]);
    }
    this.layers = e;
    this.baseDirty = true;
    this.fxDirty = true;
    this.request();
  }
  setTool(e) {
    this.tool = e;
    this.fx.style.cursor = e === "pan" ? "grab" : "crosshair";
  }
  setSwipe(e) {
    this.swipe.on = e;
    this.swipeEl.hidden = !e;
    this.positionSwipe();
    this.baseDirty = true;
    this.request();
  }
  set(e) {
    let a = false;
    for (let r of Object.keys(e)) {
      if (this.o[r] !== e[r]) {
        if (r === "routePrimary") {
          a = true;
        }
        this.overlayCache.delete(r);
        if (r === "boundary") {
          this.overlayCache.delete("boundaryFill");
        }
        if (r === "routeOptions") {
          for (let i of [...this.overlayCache.keys()]) {
            if (i.startsWith("opt")) {
              this.overlayCache.delete(i);
            }
          }
        }
        if (r === "routeCongestion") {
          for (let i of [...this.overlayCache.keys()]) {
            if (i.startsWith("cong")) {
              this.overlayCache.delete(i);
            }
          }
        }
        if (r === "tomtomRoutes") {
          for (let i of [...this.overlayCache.keys()]) {
            if (i.startsWith("ttr")) {
              this.overlayCache.delete(i);
            }
          }
        }
        if (r === "helpRoutes") {
          for (let i of [...this.overlayCache.keys()]) {
            if (i.startsWith("help")) {
              this.overlayCache.delete(i);
            }
          }
        }
        if (r === "sourceFeatures") {
          for (let i of [...this.overlayCache.keys()]) {
            if (i.startsWith("src")) {
              this.overlayCache.delete(i);
            }
          }
        }
        if (r === "trafficSpeeds" || r === "incidents") {
          for (let i of [...this.overlayCache.keys()]) {
            if (i.startsWith(r === "trafficSpeeds" ? "traffic" : "incident")) {
              this.overlayCache.delete(i);
            }
          }
        }
        if (r === "analysisRight") {
          this.growBuckets = null;
        }
        if (r === "routePrimary" && this.pb.kind === "route") {
          this.pb.progress = 0;
        }
        if (r === "analysisLeft" || r === "analysisRight") {
          for (let i of [...this.overlayCache.keys()]) {
            if (/^[LR](cov|imp|gap)/.test(i)) {
              this.overlayCache.delete(i);
            }
          }
        }
      }
    }
    this.o = {
      ...this.o,
      ...e,
    };
    if (a) {
      this.prepareRouteAnim();
    }
    this.pulseOn = !!this.o.destination;
    this.baseDirty = true;
    this.fxDirty = true;
    this.request();
  }
  getView() {
    let e = (this.w / 2 - this.t.x) / this.t.k;
    let a = (this.h / 2 - this.t.y) / this.t.k;
    let centerLat = this.frame ? this.frame.lat(a) : 0;
    return {
      zoom: WORLD_ZOOM + Math.log2(this.t.k),
      centerLon: this.frame ? this.frame.lon(e) : 0,
      centerLat,
      metresPerPixel: metresPerPixel(centerLat) / this.t.k,
    };
  }
  showHint(e) {
    this.hintEl.textContent = e;
    this.hintEl.classList.add("show");
    clearTimeout(this.hintTimer);
    this.hintTimer = window.setTimeout(() => this.hintEl.classList.remove("show"), 1400);
  }
  project(e, a) {
    return [this.frame.x(e) * this.t.k + this.t.x, this.frame.y(a) * this.t.k + this.t.y];
  }
  zoomBy(e) {
    if (this.sel) {
      this.sel
        .transition()
        .duration(prefersReducedMotion() ? 0 : 250)
        .call(this.zoomer.scaleBy, e);
    }
  }
  fitLonLat(e, a = 40, r = true) {
    if (!this.ready || !this.w) {
      return;
    }
    let frame = this.frame;
    let n = frame.x(e[0]);
    let o = frame.x(e[2]);
    let l = frame.y(e[3]);
    let c = frame.y(e[1]);
    let s = Math.max(o - n, 20);
    let d = Math.max(c - l, 20);
    let h = Math.min((this.w - 2 * a) / s, (this.h - 2 * a) / d, 2 ** 4);
    let u = Math.max(2 ** (4 - WORLD_ZOOM), h);
    let g = zoomIdentity.translate(this.w / 2 - (u * (n + o)) / 2, this.h / 2 - (u * (l + c)) / 2).scale(u);
    if (r && !prefersReducedMotion()) {
      this.sel.transition().duration(800).call(this.zoomer.transform, g);
    } else {
      this.sel.call(this.zoomer.transform, g);
    }
  }
  fitCoords(e, a = 60) {
    if (!e.length) {
      return;
    }
    let r = Infinity;
    let i = Infinity;
    let n = -Infinity;
    let o = -Infinity;
    for (let [c, s] of e) {
      r = Math.min(r, c);
      i = Math.min(i, s);
      n = Math.max(n, c);
      o = Math.max(o, s);
    }
    let l = 0.0015;
    this.fitLonLat([r - l, i - l, n + l, o + l], a);
  }
  fitEdges(e, a = 60) {
    let r = [];
    for (let i of e) {
      let n = this.net.gOff[i];
      let o = this.net.gOff[i + 1];
      for (let l = n; l < o; l++) {
        r.push([this.net.gLon[l], this.net.gLat[l]]);
      }
    }
    this.fitCoords(r, a);
  }
  flyTo(e, a, r = 16) {
    if (!this.ready) {
      return;
    }
    let i = 2 ** (r - WORLD_ZOOM);
    let n = this.frame.x(e);
    let o = this.frame.y(a);
    let l = zoomIdentity.translate(this.w / 2 - i * n, this.h / 2 - i * o).scale(i);
    if (prefersReducedMotion()) {
      this.sel.call(this.zoomer.transform, l);
    } else {
      this.sel.transition().duration(850).call(this.zoomer.transform, l);
    }
  }
  async toggleFullscreen(e) {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await e.requestFullscreen();
      }
    } catch {}
  }
  eventLonLat(e) {
    let a = this.fx.getBoundingClientRect();
    let r = e.clientX - a.left;
    let i = e.clientY - a.top;
    let n = (r - this.t.x) / this.t.k;
    let o = (i - this.t.y) / this.t.k;
    return [this.frame.lon(n), this.frame.lat(o), r, i];
  }
  facilityAt(e, a) {
    let r = null;
    let i = 256;
    this.facilities.forEach((n, o) => {
      if (!this.layers[CATEGORY_LAYER[n.category]] || this.clustered.has(n.id)) {
        return;
      }
      let [l, c] = this.facXY[o];
      let s = (l * this.t.k + this.t.x - e) ** 2 + (c * this.t.k + this.t.y - a) ** 2;
      if (s < i) {
        i = s;
        r = n.id;
      }
    });
    return r;
  }
  handleClick(e, a) {
    if (!this.ready) {
      return;
    }
    let [r, i, n, o] = this.eventLonLat(e);
    if (!a) {
      let h = this.bubbleRects.find((u) => n >= u.x && n <= u.x + u.w && o >= u.y && o <= u.y + u.h);
      if (h) {
        this.cb.option?.(h.i);
        return;
      }
    }
    if (!a && this.tool === "pan") {
      let h = this.clusterAt(n, o);
      if (h) {
        let u = h.ids.map((p) => this.facilities.find((x) => x.id === p));
        let g = 0.004;
        this.fitLonLat(
          [
            Math.min(...u.map((p) => p.lon)) - g,
            Math.min(...u.map((p) => p.lat)) - g,
            Math.max(...u.map((p) => p.lon)) + g,
            Math.max(...u.map((p) => p.lat)) + g,
          ],
          60,
        );
        return;
      }
    }
    let l = this.tool === "pan" ? this.facilityAt(n, o) : null;
    let c = 9 * this.getView().metresPerPixel;
    let edge = l ? null : this.hitEdge(r, i, c);
    let d = {
      lon: r,
      lat: i,
      facilityId: l,
      edge,
      shift: e.shiftKey,
      mpp: this.getView().metresPerPixel,
      source: this.id,
    };
    if (a) {
      this.cb.dblclick?.(d);
    } else {
      this.cb.click?.(d);
    }
  }
  handleMove(e) {
    if (!this.ready) {
      return;
    }
    let [a, r, i, n] = this.eventLonLat(e);
    this.cursorLonLat = [a, r];
    if (!this.moveRaf) {
      this.moveRaf = requestAnimationFrame(() => {
        this.moveRaf = 0;
        let o = this.facilityAt(i, n);
        let l = o ? null : this.hitEdge(a, r, 8 * this.getView().metresPerPixel);
        if (l !== this.hoverEdge || o !== this.hoverFac || this.o.drawing) {
          this.hoverEdge = l;
          this.hoverFac = o;
          this.fxDirty = true;
          this.request();
        }
        this.fx.style.cursor =
          o || (this.tool === "pan" && this.clusterAt(i, n))
            ? "pointer"
            : this.tool === "pan"
              ? l !== null
                ? "pointer"
                : "grab"
              : "crosshair";
        this.cb.hover?.({
          lon: a,
          lat: r,
          edge: l,
          facilityId: o,
        });
      });
    }
  }
  emitView() {
    let e = this.getView();
    this.cb.view?.(e);
    this.viewListeners.forEach((a) => a(e));
  }
  onView(e) {
    this.viewListeners.add(e);
    return () => this.viewListeners.delete(e);
  }
  getBounds() {
    let frame = this.frame;
    let a = -this.t.x / this.t.k;
    let r = (this.w - this.t.x) / this.t.k;
    let i = -this.t.y / this.t.k;
    let n = (this.h - this.t.y) / this.t.k;
    return [frame.lon(a), frame.lat(n), frame.lon(r), frame.lat(i)];
  }
  request() {
    if (!this.raf) {
      this.raf = requestAnimationFrame((e) => this.draw(e));
    }
  }
  resize() {
    let e = this.root.getBoundingClientRect();
    let a = Math.max(1, Math.round(e.width));
    let r = Math.max(1, Math.round(e.height));
    let i = Math.min(window.devicePixelRatio || 1, 2.5);
    if (a === this.w && r === this.h && i === this.dpr) {
      return;
    }
    let n = this.ready && this.w ? this.getView() : null;
    this.w = a;
    this.h = r;
    this.dpr = i;
    for (let o of [this.base, this.fx]) {
      o.width = Math.round(a * i);
      o.height = Math.round(r * i);
      o.style.width = `${a}px`;
      o.style.height = `${r}px`;
    }
    if (this.ready && this.needsFit && a > 80 && r > 80) {
      this.needsFit = false;
      if (this.initialBBox) {
        this.fitLonLat(this.initialBBox, 16, false);
      } else {
        let o = this.facilities.map((s) => s.lon);
        let l = this.facilities.map((s) => s.lat);
        let c = 0.03;
        this.fitLonLat(
          [Math.min(...o) - c, Math.min(...l) - c, Math.max(...o) + c, Math.max(...l) + c],
          10,
          false,
        );
      }
    } else if (this.ready && n && this.sel) {
      let o = this.t.k;
      let l = this.frame.x(n.centerLon);
      let c = this.frame.y(n.centerLat);
      this.sel.call(this.zoomer.transform, zoomIdentity.translate(a / 2 - o * l, r / 2 - o * c).scale(o));
    }
    this.baseDirty = true;
    this.fxDirty = true;
    this.request();
    if (this.ready) {
      this.emitView();
    }
  }
  draw(e) {
    this.raf = 0;
    if (!this.ready || !this.w || !this.visible) {
      return;
    }
    if (this.baseDirty) {
      this.baseDirty = false;
      this.drawBase();
    }
    let a = false;
    if (this.routeAnim) {
      this.fxDirty = true;
      a = true;
      if (e - this.routeAnim.start > this.routeAnim.dur) {
        this.routeAnim = null;
        this.baseDirty = true;
      }
    }
    if (this.stepPlayback(e)) {
      a = true;
    }
    if (this.pulseOn && !prefersReducedMotion() && !document.hidden) {
      a = true;
      if (e - this.lastPulse > 33) {
        this.lastPulse = e;
        this.fxDirty = true;
      }
    }
    if (this.fxDirty) {
      this.fxDirty = false;
      this.drawFx(e);
    }
    if (a || this.baseDirty) {
      this.request();
    }
  }
  zf() {
    let e = WORLD_ZOOM + Math.log2(this.t.k);
    return Math.min(3, Math.max(0.45, 2 ** ((e - 14) * 0.45)));
  }
  withWorld(e, a) {
    e.save();
    e.setTransform(this.dpr * this.t.k, 0, 0, this.dpr * this.t.k, this.dpr * this.t.x, this.dpr * this.t.y);
    a();
    e.restore();
  }
  stroke(e, a, r, i, n = 1, o) {
    if (!(n <= 0.001)) {
      e.globalAlpha = n;
      e.strokeStyle = r;
      e.lineWidth = i / this.t.k;
      e.setLineDash(o ? o.map((l) => l / this.t.k) : []);
      e.stroke(a);
      e.globalAlpha = 1;
    }
  }
  cached(e, a) {
    let r = this.overlayCache.get(e);
    if (!r) {
      r = new Path2D();
      a(r);
      this.overlayCache.set(e, r);
    }
    return r;
  }
  setUiLight(e) {
    if (e !== this.uiLight) {
      this.uiLight = e;
      this.baseDirty = true;
      this.request();
    }
  }
  fallbackId() {
    let e = FALLBACK_BASEMAP[this.themeId] ?? "navy-vector";
    if (this.uiLight && e === "offline") {
      return "paper";
    }
    return e;
  }
  activeTheme() {
    let e = BASEMAPS[this.themeId];
    if (e.tiles && !isTileSourceUsable(e.tileSource)) {
      return BASEMAPS[this.fallbackId()];
    }
    return e;
  }
  activeThemeId() {
    let e = BASEMAPS[this.themeId];
    if (e.tiles && !isTileSourceUsable(e.tileSource)) {
      return this.fallbackId();
    }
    return this.themeId;
  }
  drawRegional(e, a) {
    let r = buildRegionalPaths(this.frame);
    if (!r || !a.land || !a.water) {
      return false;
    }
    let i = WORLD_ZOOM + Math.log2(this.t.k);
    let n = Math.min(1, Math.max(0, (11.6 - i) / 1.2));
    e.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    e.fillStyle = a.water;
    e.fillRect(0, 0, this.w, this.h);
    this.withWorld(e, () => {
      e.fillStyle = a.land;
      e.fill(r.land, "evenodd");
      e.fillStyle = a.water;
      e.globalAlpha = n;
      e.fill(r.lakes, "evenodd");
      e.globalAlpha = 1;
    });
    if (n < 1) {
      e.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      e.globalAlpha = 1 - n;
      e.fillStyle = a.land;
      e.fillRect(0, 0, this.w, this.h);
      e.globalAlpha = 1;
    }
    if (n > 0) {
      this.withWorld(e, () => {
        e.lineJoin = "round";
        e.lineCap = "round";
        if (a.river) {
          this.stroke(e, r.rivers, a.river, 1.1, n);
        }
        if (a.coast) {
          this.stroke(e, r.coast, a.coast, 1.1, n);
        }
        if (a.border) {
          this.stroke(e, r.borders, a.border, 3.2, 0.18 * n);
          this.stroke(e, r.borders, a.border, 1.3, n, [6, 3, 1.5, 3]);
        }
      });
      e.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      e.globalAlpha = n;
      e.textAlign = "center";
      e.textBaseline = "middle";
      e.lineJoin = "round";
      if (i < 9) {
        e.font = "600 12px Inter, system-ui, sans-serif";
        for (let o of r.labels) {
          let l = o.x * this.t.k + this.t.x;
          let c = o.y * this.t.k + this.t.y;
          if (!(l < -60 || c < -20 || l > this.w + 60 || c > this.h + 20)) {
            e.lineWidth = 3.5;
            e.strokeStyle = a.labelHalo;
            e.strokeText(o.text.split("").join("\u200A"), l, c);
            e.fillStyle = a.light ? "rgba(90,70,110,0.9)" : "rgba(200,212,228,0.85)";
            e.fillText(o.text.split("").join("\u200A"), l, c);
          }
        }
      }
      e.textAlign = "left";
      for (let o of PLACES) {
        if (i < o.minZoom) {
          continue;
        }
        let l = this.frame.x(o.lon) * this.t.k + this.t.x;
        let c = this.frame.y(o.lat) * this.t.k + this.t.y;
        if (!(l < -20 || c < -20 || l > this.w + 20 || c > this.h + 20)) {
          e.beginPath();
          e.arc(l, c, o.capital ? 4 : 3, 0, Math.PI * 2);
          e.fillStyle = a.light ? "#333" : "#C9D4E3";
          e.fill();
          if (o.capital) {
            e.lineWidth = 1.5;
            e.strokeStyle = a.labelHalo;
            e.stroke();
          }
          e.font = `${o.capital ? 700 : 500} ${o.capital ? 12.5 : 11.5}px Inter, system-ui, sans-serif`;
          e.lineWidth = 3;
          e.strokeStyle = a.labelHalo;
          e.strokeText(o.name, l + 6, c);
          e.fillStyle = a.label;
          e.fillText(o.name, l + 6, c);
        }
      }
      if (i < 11 && this.facXY.length) {
        let o = this.facXY.reduce((acc, item) => acc + item[0], 0) / this.facXY.length;
        let l = this.facXY.reduce((acc, item) => acc + item[1], 0) / this.facXY.length;
        let c = o * this.t.k + this.t.x;
        let s = l * this.t.k + this.t.y;
        e.font = "800 13px Inter, system-ui, sans-serif";
        e.lineWidth = 3.5;
        e.strokeStyle = a.labelHalo;
        e.strokeText("Kulai", c + 10, s - 12);
        e.fillStyle = COLORS.red;
        e.fillText("Kulai", c + 10, s - 12);
      }
      e.globalAlpha = 1;
    }
    return true;
  }
  drawTileLayer(e, a, r) {
    if (a.usable) {
      e.save();
      e.globalAlpha = r;
      this.drawTiles(e, undefined, a);
      e.restore();
    }
  }
  drawTiles(e, a, r = tiles) {
    let i = WORLD_ZOOM + Math.log2(this.t.k);
    let n = Math.max(0, Math.min(r.maxZoom, Math.round(i)));
    if (n < r.minZoom) {
      r.want([]);
      return;
    }
    let o = 256 * 2 ** (WORLD_ZOOM - n);
    let frame = this.frame;
    let c = -this.t.x / this.t.k + frame.ox;
    let s = -this.t.y / this.t.k + frame.oy;
    let d = (this.w - this.t.x) / this.t.k + frame.ox;
    let h = (this.h - this.t.y) / this.t.k + frame.oy;
    let u = 2 ** n;
    let g = Math.max(0, Math.floor(c / o));
    let p = Math.min(u - 1, Math.floor(d / o));
    let x = Math.max(0, Math.floor(s / o));
    let y = Math.min(u - 1, Math.floor(h / o));
    if ((p - g + 1) * (y - x + 1) > 120) {
      return;
    }
    let m = (c + d) / 2 / o;
    let f = (s + h) / 2 / o;
    let v = [];
    let b = (S, E) => !r.bounds || tileRange(n, S, E, r.bounds);
    for (let S = g; S <= p; S++) {
      for (let E = x; E <= y; E++) {
        if (b(S, E)) {
          v.push([S, E]);
        }
      }
    }
    v.sort(
      (S, E) =>
        (S[0] + 0.5 - m) ** 2 + (S[1] + 0.5 - f) ** 2 - ((E[0] + 0.5 - m) ** 2 + (E[1] + 0.5 - f) ** 2),
    );
    let j = v.map(([S, E]) => `${n}/${S}/${E}`);
    if (r.prefetch) {
      for (let S = g - 1; S <= p + 1; S++) {
        for (let E = x - 1; E <= y + 1; E++) {
          if (!(S < 0 || E < 0 || S >= u || E >= u || (S >= g && S <= p && E >= x && E <= y) || !b(S, E))) {
            j.push(`${n}/${S}/${E}`);
          }
        }
      }
    }
    r.want(j);
    let N = 0.6 / this.t.k;
    this.withWorld(e, () => {
      e.imageSmoothingQuality = "high";
      if (a) {
        e.filter = a;
      }
      for (let [S, E] of v) {
        let z = S * o - frame.ox;
        let Z = E * o - frame.oy;
        let kt = r.peek(n, S, E);
        if (kt) {
          e.drawImage(kt, z, Z, o + N, o + N);
          continue;
        }
        let Pt = false;
        for (let D = 1; D <= 4 && n - D >= 0; D++) {
          let L = r.peek(n - D, S >> D, E >> D);
          if (!L) {
            continue;
          }
          let F = 256 / 2 ** D;
          e.drawImage(L, (S - ((S >> D) << D)) * F, (E - ((E >> D) << D)) * F, F, F, z, Z, o + N, o + N);
          Pt = true;
          break;
        }
        if (!Pt && n + 1 <= r.maxZoom) {
          for (let D = 0; D < 2; D++) {
            for (let L = 0; L < 2; L++) {
              let F = r.peek(n + 1, 2 * S + D, 2 * E + L);
              if (F) {
                e.drawImage(F, z + (D * o) / 2, Z + (L * o) / 2, o / 2 + N, o / 2 + N);
              }
            }
          }
        }
      }
      e.filter = "none";
    });
  }
  drawBase() {
    let bctx = this.bctx;
    let a = this.activeTheme();
    bctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    bctx.fillStyle = a.tileBg ?? a.bg;
    bctx.fillRect(0, 0, this.w, this.h);
    if (a.tiles) {
      this.drawTiles(bctx, a.tileFilter, tileSourceFor(a.tileSource));
      if (a.tileTint) {
        for (let o of a.tileTint) {
          bctx.globalCompositeOperation = o.op;
          bctx.globalAlpha = o.alpha;
          bctx.fillStyle = o.color;
          bctx.fillRect(0, 0, this.w, this.h);
        }
        bctx.globalCompositeOperation = "source-over";
        bctx.globalAlpha = 1;
      }
      for (let o of a.tileOverlays ?? []) {
        if (o.stage === "under") {
          this.drawTileLayer(bctx, tileSourceFor(o.source), o.alpha);
        }
      }
    } else {
      this.drawRegional(bctx, a);
    }
    this.drawGraticule(bctx);
    let r = this.zf();
    let i = WORLD_ZOOM + Math.log2(this.t.k);
    bctx.lineCap = "round";
    bctx.lineJoin = "round";
    this.withWorld(bctx, () => {
      if (this.layers.boundary && this.o.boundary) {
        let s = this.cached("boundaryFill", (d) => this.addBoundary(d));
        bctx.fillStyle = "rgba(217, 48, 37,0.03)";
        bctx.fill(s, "evenodd");
      }
      if (this.layers.context && this.contextPath) {
        this.stroke(
          bctx,
          this.contextPath,
          a.context,
          0.6 * r,
          i < 13 ? 0.5 : 1,
          i > 15 ? [2, 3] : undefined,
        );
        if (this.contextPolyPath) {
          this.stroke(bctx, this.contextPolyPath, a.context, 0.8 * r);
        }
      }
      if (this.layers.roads) {
        let s = a.roadAlpha ?? 1;
        let d = [
          {
            pre: "",
            a: s,
          },
        ];
        if (this.studyMask) {
          d.unshift({
            pre: "o:",
            a: (this.dimOutside && this.layers.boundary ? 0.38 : 1) * s,
          });
        }
        if (this.layers.linked) {
          d.unshift({
            pre: "r:",
            a: (this.dimOutside && this.layers.boundary ? 0.38 : 0.82) * s,
          });
        }
        let h = (g) => {
          if (g === "service" || g === "local") {
            return Math.min(1, Math.max(0, (i - 10) / 2.5));
          }
          if (g === "minor") {
            return Math.min(1, Math.max(0.3, (i - 9) / 2));
          }
          return 1;
        };
        let u = a.casing ? 1.7 : 1;
        for (let { pre, a: a_1 } of d) {
          let x = this.roadPaths.get(`${pre}track`);
          if (x) {
            this.stroke(bctx, x, a.track, 0.7 * r, a_1, [3, 3]);
          }
          let y = this.roadPaths.get(`${pre}private`);
          if (y) {
            this.stroke(bctx, y, a.private, 0.8 * r, a_1, [4, 2]);
          }
        }
        if (a.casing) {
          for (let { pre, a: a_1 } of d) {
            for (let x of ROAD_ORDER) {
              let y = this.roadPaths.get(pre + x);
              let m = a.casing[x];
              if (y && m && i >= 9) {
                this.stroke(bctx, y, m, ROAD_WIDTH[x] * r * u + 1.6, h(x) * a_1);
              }
            }
          }
        }
        for (let { pre, a: a_1 } of d) {
          for (let x of ROAD_ORDER) {
            let y = this.roadPaths.get(pre + x);
            if (y) {
              this.stroke(bctx, y, a.roads[x], ROAD_WIDTH[x] * r * u, h(x) * a_1);
            }
          }
        }
      }
      let trafficSpeeds = this.o.trafficSpeeds;
      if (this.layers.traffic && trafficSpeeds && trafficSpeeds.size) {
        for (let s = 0; s < 4; s++) {
          let d = this.cached(`traffic${s}`, (h) => {
            for (let [u, g] of trafficSpeeds) {
              if (
                g.kmh > 0 &&
                u < this.net.nEdges &&
                congestionClass(g.kmh / Math.max(1, g.freeFlow)) === s
              ) {
                this.addEdge(h, u);
              }
            }
          });
          this.stroke(bctx, d, a.light ? "#FFFFFF" : "#081425", 5.2 * r, 0.8);
          this.stroke(bctx, d, CONGESTION_COLORS[s], 3 * r, 1);
        }
      }
      let incidents = this.o.incidents;
      if (this.layers.incidents && incidents && incidents.length) {
        for (let s = 0; s < 5; s++) {
          let d = this.cached(`incident${s}`, (h) => {
            for (let u of incidents) {
              if (u.line && Math.min(4, u.magnitude) === s) {
                this.addCoords(h, u.line);
              }
            }
          });
          this.stroke(bctx, d, INCIDENT_COLORS[s], 7 * r, 0.22);
          this.stroke(bctx, d, INCIDENT_COLORS[s], 2.2 * r, 1, [5, 3]);
        }
      }
      let sourceFeatures = this.o.sourceFeatures;
      if (sourceFeatures && sourceFeatures.length) {
        sourceFeatures.forEach((s, d) => {
          let h = s.kind === "llm" ? "#B79CFF" : "#9AA8BC";
          if (s.lines.length) {
            let g = this.cached(`src${d}l`, (p) => {
              for (let x of s.lines) {
                this.addCoords(p, x);
              }
            });
            this.stroke(bctx, g, "#081425", 6 * r, 0.7);
            this.stroke(bctx, g, h, 2.6 * r, 1, s.kind === "llm" ? [6, 4] : undefined);
          }
          let u = (s.kind === "llm" ? 4.5 : 3.2) / this.t.k;
          for (let [g, p] of s.points) {
            bctx.beginPath();
            bctx.arc(this.frame.x(g), this.frame.y(p), u, 0, Math.PI * 2);
            bctx.fillStyle = h;
            bctx.globalAlpha = s.kind === "historical" ? 0.75 : 1;
            bctx.fill();
            bctx.globalAlpha = 1;
            bctx.lineWidth = 1.2 / this.t.k;
            bctx.strokeStyle = "#081425";
            bctx.stroke();
          }
        });
      }
    });
    if (this.layers.trafficTiles && trafficTilesAvailable()) {
      this.drawTileLayer(bctx, trafficTiles, 0.95);
    }
    let n = (o, l) => {
      if (o) {
        this.withWorld(bctx, () => {
          if (o.kind === "coverage" && this.layers.service) {
            if (this.pb.kind === "service" && l === "R") {
              return;
            }
            let c = !!a.light;
            for (let s = SERVICE_BAND_COLORS.length - 1; s >= 0; s--) {
              let d = this.cached(`${l}cov${s}`, (h) => {
                for (let u of o.pieces) {
                  if (u.band === s) {
                    this.addSlice(h, u.edge, u.t0, u.t1);
                  }
                }
              });
              if (c) {
                this.stroke(bctx, d, "#0C1A2E", 4.2 * r, 0.75);
              } else {
                this.stroke(bctx, d, SERVICE_BAND_COLORS[s], 5.5 * r, 0.16);
              }
              this.stroke(bctx, d, SERVICE_BAND_COLORS[s], 2 * r, 0.95);
            }
          } else if (o.kind === "gap" && this.layers.impact) {
            for (let c = 3; c >= 0; c--) {
              let s = this.cached(`${l}gap${c}`, (h) => {
                for (let u = 0; u < o.edgeClass.length; u++) {
                  if (o.edgeClass[u] === c) {
                    this.addEdge(h, u);
                  }
                }
              });
              let d = c === 0 ? 1.6 : 2.6;
              if (a.light) {
                this.stroke(bctx, s, "#0C1A2E", (d + 2) * r, 0.5);
              } else if (c > 0 && c < 3) {
                this.stroke(bctx, s, GAP_COLORS[c], (d + 4) * r, 0.14);
              }
              this.stroke(
                bctx,
                s,
                GAP_COLORS[c],
                d * r,
                c === 0 ? 0.8 : 1,
                c === 2 ? [6, 4] : c === 3 ? [2, 4] : undefined,
              );
            }
          } else if (o.kind === "impact" && this.layers.impact) {
            for (let c = 0; c < 4; c++) {
              let s = this.cached(`${l}imp${c}`, (h) => {
                for (let u = 0; u < o.edgeClass.length; u++) {
                  if (o.edgeClass[u] === c) {
                    this.addEdge(h, u);
                  }
                }
              });
              let d = c === 0 ? 0.9 : c === 3 ? 3.2 : 2.4;
              if (c > 0 && a.light) {
                this.stroke(bctx, s, "#0C1A2E", (d + 2) * r, 0.6);
              } else if (c > 0) {
                this.stroke(bctx, s, IMPACT_COLORS[c], (d + 4) * r, 0.14);
              }
              this.stroke(bctx, s, IMPACT_COLORS[c], d * r, c === 0 ? 0.4 : 1, c === 3 ? [6, 4] : undefined);
            }
          }
        });
      }
    };
    if (this.swipe.on) {
      let o = this.swipe.pos * this.w;
      bctx.save();
      bctx.beginPath();
      bctx.rect(0, 0, o, this.h);
      bctx.clip();
      n(this.o.analysisLeft, "L");
      bctx.restore();
      bctx.save();
      bctx.beginPath();
      bctx.rect(o, 0, this.w - o, this.h);
      bctx.clip();
      n(this.o.analysisRight, "R");
      this.drawClosures(bctx, r);
      bctx.restore();
    } else {
      n(this.o.analysisRight, "R");
      this.drawClosures(bctx, r);
    }
    this.withWorld(bctx, () => {
      if (this.o.highlightEdges.length) {
        let o = this.cached("highlightEdges", (l) =>
          this.o.highlightEdges.forEach((c) => this.addEdge(l, c)),
        );
        this.stroke(bctx, o, COLORS.white, 7 * r, 0.18);
        this.stroke(bctx, o, COLORS.white, 2.4 * r, 0.95);
      }
      if (this.o.selectedEdges.length) {
        let o = this.cached("selectedEdges", (l) => this.o.selectedEdges.forEach((c) => this.addEdge(l, c)));
        this.stroke(bctx, o, COLORS.cyan, 8 * r, 0.25);
        this.stroke(bctx, o, COLORS.cyan, 2.6 * r, 1);
      }
      if (this.layers.routes) {
        if (this.o.routeBaseline) {
          let s = this.cached("routeBaseline", (d) => this.addCoords(d, this.o.routeBaseline));
          this.stroke(bctx, s, "#081425", 6 * r, 0.7);
          this.stroke(bctx, s, COLORS.blue, 3 * r, 0.95);
        }
        let o = this.o.helpRoutes;
        if (o) {
          o.forEach((s, d) => {
            let h = this.cached(`help${d}`, (u) => this.addCoords(u, s.coords));
            this.stroke(bctx, h, "#081425", (s.primary ? 8 : 6) * r, 0.8);
            this.stroke(
              bctx,
              h,
              NEAREST_ROUTE_COLOR,
              (s.primary ? 4 : 2.4) * r,
              s.primary ? 1 : 0.8,
              s.primary ? undefined : [8, 6],
            );
          });
        }
        let l = this.o.tomtomRoutes;
        if (l) {
          l.forEach((s, d) => {
            let h = this.cached(`ttr${d}`, (u) => this.addCoords(u, s.coords));
            this.stroke(bctx, h, "#081425", (s.primary ? 7.5 : 6) * r, 0.8);
            this.stroke(bctx, h, "#C9B8FF", (s.primary ? 3.4 : 2.4) * r, s.primary ? 1 : 0.75, [9, 6]);
          });
        }
        if (this.o.routeAlternative) {
          let s = this.cached("routeAlternative", (d) => this.addCoords(d, this.o.routeAlternative));
          this.stroke(bctx, s, "#0C1A2E", 5.5 * r, 0.8);
          this.stroke(bctx, s, COLORS.green, 2.8 * r, 1, [10, 7]);
        }
        let c = this.o.routeOptions;
        if (c) {
          c.forEach((s, d) => {
            if (s.selected) {
              return;
            }
            let h = this.cached(`opt${d}`, (u) => this.addCoords(u, s.coords));
            this.stroke(bctx, h, "#081425", 7 * r, 0.75);
            this.stroke(bctx, h, "#8EA0B8", 4 * r, 0.9);
          });
        }
        if (this.o.routePrimary && !this.routeAnim) {
          let s = this.cached("routePrimary", (h) => this.addCoords(h, this.o.routePrimary));
          this.drawRouteGlow(bctx, s, r);
          let d = this.o.routeCongestion;
          if (d) {
            for (let h = 0; h < 4; h++) {
              let u = this.cached(`cong${h}`, (g) => {
                for (let p of d) {
                  if (p.cls === h) {
                    this.addCoords(g, p.coords);
                  }
                }
              });
              this.stroke(bctx, u, CONGESTION_COLORS[h], 3.4 * r, 1);
            }
          }
        }
      }
      if (this.layers.boundary && this.o.boundary) {
        let o = this.cached("boundaryFill", (l) => this.addBoundary(l));
        this.stroke(bctx, o, this.activeTheme().light ? "#FFFFFF" : "#0B1220", 5, 0.7);
        this.stroke(bctx, o, "#D93025", 2, 1);
      }
      if (this.layers.population && this.o.population) {
        let o = Math.max(1, ...this.o.population.map((l) => l.value));
        bctx.fillStyle = "rgba(241,245,249,0.55)";
        for (let l of this.o.population) {
          let c = (2 + 10 * Math.sqrt(l.value / o)) / this.t.k;
          bctx.beginPath();
          bctx.arc(this.frame.x(l.lon), this.frame.y(l.lat), c, 0, Math.PI * 2);
          bctx.fill();
        }
      }
    });
    if (a.tiles && isTileSourceUsable(a.tileSource)) {
      for (let o of a.tileOverlays ?? []) {
        if (o.stage === "top") {
          this.drawTileLayer(bctx, tileSourceFor(o.source), o.alpha);
        }
      }
    }
    this.drawHeat(bctx);
    this.drawIncidentIcons(bctx);
    this.drawDisruptionMarkers(bctx);
    this.drawFacilities(bctx);
    this.drawUserLocation(bctx);
    this.drawEmergency(bctx);
    this.drawRouteBubbles(bctx);
    this.drawScaleBar(bctx);
  }
  drawRouteBubbles(e) {
    this.bubbleRects = [];
    let routeOptions = this.o.routeOptions;
    if (!this.layers.routes || !routeOptions || !routeOptions.length) {
      return;
    }
    e.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    e.font = "700 12.5px Inter, system-ui, sans-serif";
    e.textBaseline = "middle";
    let r = [];
    let i = routeOptions
      .map((o_1, i_1) => ({
        o: o_1,
        i: i_1,
      }))
      .sort((n, o) => Number(n.o.selected) - Number(o.o.selected));
    for (let { o: o_1, i: i_1 } of i) {
      let l = this.frame.x(o_1.anchor[0]) * this.t.k + this.t.x;
      let c = this.frame.y(o_1.anchor[1]) * this.t.k + this.t.y;
      if (l < -40 || c < -40 || l > this.w + 40 || c > this.h + 40) {
        continue;
      }
      for (let p of r) {
        if (Math.abs(p.x - l) < 70 && Math.abs(p.y - c) < 26) {
          c -= 30;
        }
      }
      r.push({
        x: l,
        y: c,
      });
      let w_1 = e.measureText(o_1.label).width + 18;
      let h = 24;
      let u = l - w_1 / 2;
      let g = c - h - 8;
      e.beginPath();
      e.roundRect(u, g, w_1, h, 7);
      e.moveTo(l - 5, g + h);
      e.lineTo(l, g + h + 7);
      e.lineTo(l + 5, g + h);
      e.fillStyle = o_1.selected ? this.routeColor() : "#0C1A2E";
      e.fill();
      e.lineWidth = 1.2;
      e.strokeStyle = o_1.selected ? "#F8FAFC" : "#8EA0B8";
      e.stroke();
      e.fillStyle = o_1.selected ? "#FFFFFF" : "#F8FAFC";
      e.textAlign = "center";
      e.fillText(o_1.label, l, g + h / 2 + 0.5);
      e.textAlign = "left";
      this.bubbleRects.push({
        i: i_1,
        x: u,
        y: g,
        w: w_1,
        h: h + 7,
      });
    }
  }
  drawEmergency(e) {
    let signals = this.o.signals;
    let reportPoint = this.o.reportPoint;
    if (!signals?.length && !reportPoint) {
      return;
    }
    e.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    let i = (n, o) => [this.frame.x(n) * this.t.k + this.t.x, this.frame.y(o) * this.t.k + this.t.y];
    for (let n of signals ?? []) {
      let [o, l] = i(n.lon, n.lat);
      if (n.alert) {
        for (let [c, s] of [
          [22, 0.22],
          [15, 0.4],
        ]) {
          e.beginPath();
          e.arc(o, l, c, 0, Math.PI * 2);
          e.strokeStyle = `rgba(255, 23, 68, ${s})`;
          e.lineWidth = 3;
          e.stroke();
        }
      }
      e.beginPath();
      e.arc(o, l, 10, 0, Math.PI * 2);
      e.fillStyle = n.open ? COLORS.red : "#7F8A97";
      e.fill();
      e.lineWidth = 2;
      e.strokeStyle = "#FFFFFF";
      e.stroke();
      e.fillStyle = "#FFFFFF";
      e.font = "800 13px Inter, system-ui, sans-serif";
      e.textAlign = "center";
      e.textBaseline = "middle";
      e.fillText(n.open ? "!" : "✓", o, l + 0.5);
    }
    if (reportPoint) {
      let [n, o] = i(reportPoint[0], reportPoint[1]);
      e.lineWidth = 2.4;
      e.strokeStyle = "#081425";
      e.beginPath();
      e.arc(n, o, 12, 0, Math.PI * 2);
      e.stroke();
      e.lineWidth = 2;
      e.strokeStyle = "#FF8C00";
      e.beginPath();
      e.arc(n, o, 12, 0, Math.PI * 2);
      e.stroke();
      e.beginPath();
      e.arc(n, o, 3, 0, Math.PI * 2);
      e.fillStyle = "#FF8C00";
      e.fill();
      for (let [l, c] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        e.beginPath();
        e.moveTo(n + l * 15, o + c * 15);
        e.lineTo(n + l * 21, o + c * 21);
        e.stroke();
      }
    }
  }
  drawUserLocation(e) {
    let userLocation = this.o.userLocation;
    if (!userLocation) {
      return;
    }
    e.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    let r = this.frame.x(userLocation.lon) * this.t.k + this.t.x;
    let i = this.frame.y(userLocation.lat) * this.t.k + this.t.y;
    let n = Math.max(8, userLocation.accuracy / this.getView().metresPerPixel);
    e.beginPath();
    e.arc(r, i, n, 0, Math.PI * 2);
    e.fillStyle = "rgba(56, 189, 248,0.14)";
    e.fill();
    e.lineWidth = 1;
    e.strokeStyle = "rgba(56, 189, 248,0.45)";
    e.stroke();
    e.beginPath();
    e.arc(r, i, 7, 0, Math.PI * 2);
    e.fillStyle = "#F8FAFC";
    e.fill();
    e.beginPath();
    e.arc(r, i, 5, 0, Math.PI * 2);
    e.fillStyle = "#2F8CFF";
    e.fill();
  }
  drawIncidentIcons(e) {
    let incidents = this.o.incidents;
    if (!this.layers.incidents || !incidents || !incidents.length) {
      return;
    }
    let r = WORLD_ZOOM + Math.log2(this.t.k);
    if (r < 9.5) {
      return;
    }
    let i = this.activeTheme();
    e.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    let n = r < 12 ? 6 : 8;
    e.textAlign = "center";
    e.textBaseline = "middle";
    for (let o of incidents) {
      let l = this.frame.x(o.point[0]) * this.t.k + this.t.x;
      let c = this.frame.y(o.point[1]) * this.t.k + this.t.y;
      if (!(l < -20 || c < -20 || l > this.w + 20 || c > this.h + 20)) {
        e.beginPath();
        e.arc(l, c, n + 2, 0, Math.PI * 2);
        e.fillStyle = i.labelHalo;
        e.fill();
        e.beginPath();
        e.arc(l, c, n, 0, Math.PI * 2);
        e.fillStyle = INCIDENT_COLORS[Math.min(4, o.magnitude)];
        e.fill();
        e.fillStyle = "#081425";
        e.font = `800 ${n + 4}px Inter, system-ui, sans-serif`;
        e.fillText(o.category === 8 ? "×" : "!", l, c + 0.5);
      }
    }
    e.textAlign = "left";
    e.textBaseline = "alphabetic";
  }
  routeColor() {
    if (this.o.routeRole === "alternative") {
      return COLORS.green;
    }
    return COLORS.blue;
  }
  drawRouteGlow(e, a, r) {
    let i = this.routeColor();
    this.stroke(e, a, "#081425", 7.5 * r, 0.8);
    this.stroke(e, a, i, 11 * r, 0.18);
    this.stroke(e, a, i, 3.6 * r, 1);
    this.stroke(e, a, "#F8FAFC", 1.1 * r, 0.75);
  }
  drawClosures(e, a) {
    if (!(!this.layers.closures && !this.layers.scenario)) {
      this.withWorld(e, () => {
        if (this.layers.scenario) {
          for (let r of this.o.disruptionShapes) {
            let i = r.active ? 1 : 0.35;
            if (r.point) {
              let [n, o, l] = r.point;
              let c = l / metresPerPixel(o);
              e.beginPath();
              e.arc(this.frame.x(n), this.frame.y(o), c, 0, Math.PI * 2);
              e.fillStyle = `rgba(239, 68, 68,${0.08 * i})`;
              e.fill();
              e.strokeStyle = `rgba(248, 113, 113,${0.7 * i})`;
              e.lineWidth = 1.2 / this.t.k;
              e.setLineDash([4 / this.t.k, 3 / this.t.k]);
              e.stroke();
              e.setLineDash([]);
            }
            if (r.polygon) {
              let n = new Path2D();
              this.addCoords(n, r.polygon);
              n.closePath();
              e.fillStyle = `rgba(239, 68, 68,${0.08 * i})`;
              e.fill(n);
              this.stroke(e, n, COLORS.redBright, 1.2, 0.7 * i, [4, 3]);
            }
          }
        }
        if (this.layers.closures) {
          if (this.o.reopened.length) {
            let r = this.cached("reopened", (i) => this.o.reopened.forEach((n) => this.addEdge(i, n)));
            this.stroke(e, r, "#7FD6A0", 2 * a, 0.8, [2, 4]);
          }
          if (this.o.restricted.length) {
            let r = this.cached("restricted", (i) => this.o.restricted.forEach((n) => this.addEdge(i, n)));
            this.stroke(e, r, COLORS.restricted, 8 * a, 0.2);
            this.stroke(e, r, COLORS.restricted, 3.2 * a, 1, [7, 4]);
          }
          if (this.o.closed.length) {
            let r = this.cached("closed", (i) => this.o.closed.forEach((n) => this.addEdge(i, n)));
            this.stroke(e, r, COLORS.red, 12 * a, 0.2);
            this.stroke(e, r, COLORS.red, 4.4 * a, 1);
            this.stroke(e, r, "#FFE3E5", 1.2 * a, 0.95, [3, 5]);
          }
          if (this.o.closedVerified.length) {
            let r = this.cached("closedVerified", (i) =>
              this.o.closedVerified.forEach((n) => this.addEdge(i, n)),
            );
            this.stroke(e, r, COLORS.red, 12 * a, 0.16);
            this.stroke(e, r, "#081425", 5.4 * a, 0.85);
            this.stroke(e, r, COLORS.red, 4 * a, 1, [9, 6]);
          }
          if (this.o.pending && this.o.pending.edges.length) {
            let r = this.cached("pending", (i) => this.o.pending.edges.forEach((n) => this.addEdge(i, n)));
            this.stroke(e, r, COLORS.redBright, 9 * a, 0.18);
            this.stroke(e, r, COLORS.redBright, 3 * a, 0.9, [5, 3]);
          }
          if (this.o.pending?.point) {
            let [r, i, n] = this.o.pending.point;
            e.beginPath();
            e.arc(this.frame.x(r), this.frame.y(i), n / metresPerPixel(i), 0, Math.PI * 2);
            e.strokeStyle = COLORS.redBright;
            e.lineWidth = 1.5 / this.t.k;
            e.setLineDash([5 / this.t.k, 4 / this.t.k]);
            e.stroke();
            e.setLineDash([]);
          }
          if (this.o.pending?.polygon) {
            let r = new Path2D();
            this.addCoords(r, this.o.pending.polygon);
            r.closePath();
            e.fillStyle = "rgba(248, 113, 113,0.08)";
            e.fill(r);
            this.stroke(e, r, COLORS.redBright, 1.5, 0.9, [5, 4]);
          }
        }
      });
    }
  }
  addCoords(e, a) {
    a.forEach(([r, i], n) => {
      if (n) {
        return e.lineTo(this.frame.x(r), this.frame.y(i));
      }
      return e.moveTo(this.frame.x(r), this.frame.y(i));
    });
  }
  addBoundary(e) {
    for (let a of this.o.boundary ?? []) {
      for (let r of a) {
        r.forEach(([i, n], o) => {
          if (o) {
            return e.lineTo(this.frame.x(i), this.frame.y(n));
          }
          return e.moveTo(this.frame.x(i), this.frame.y(n));
        });
        e.closePath();
      }
    }
  }
  gridStep() {
    let a = (this.getView().metresPerPixel * 140) / 111320;
    return [0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10].find((i) => i >= a) ?? 20;
  }
  drawTacticalGrid(e) {
    let a = this.activeTheme();
    let frame = this.frame;
    let { lon0, lat0, step } = GRID;
    let l = (f) => frame.x(f) * this.t.k + this.t.x;
    let c = (f) => frame.y(f) * this.t.k + this.t.y;
    let s = frame.lon((0 - this.t.x) / this.t.k);
    let d = frame.lon((this.w - this.t.x) / this.t.k);
    let h = frame.lat((this.h - this.t.y) / this.t.k);
    let u = frame.lat((0 - this.t.y) / this.t.k);
    let g = Math.abs(l(lon0 + step) - l(lon0));
    if (g > 260) {
      e.strokeStyle = a.grid.replace(/[\d.]+\)$/, "0.05)");
      e.lineWidth = 1;
      e.beginPath();
      for (let f = Math.ceil(s / 0.01) * 0.01; f <= d; f += 0.01) {
        let v = Math.round(l(f)) + 0.5;
        e.moveTo(v, 0);
        e.lineTo(v, this.h);
      }
      for (let f = Math.ceil(h / 0.01) * 0.01; f <= u; f += 0.01) {
        let v = Math.round(c(f)) + 0.5;
        e.moveTo(0, v);
        e.lineTo(this.w, v);
      }
      e.stroke();
    }
    let p = Math.floor((s - lon0) / step);
    let x = Math.ceil((d - lon0) / step);
    let y = Math.floor((lat0 - u) / step);
    let m = Math.ceil((lat0 - h) / step);
    if (g < 14) {
      this.drawPlainGraticule(e);
      return;
    }
    e.strokeStyle = a.grid;
    e.lineWidth = 1;
    e.beginPath();
    for (let f = p; f <= x; f++) {
      let v = Math.round(l(lon0 + f * step)) + 0.5;
      e.moveTo(v, 0);
      e.lineTo(v, this.h);
    }
    for (let f = y; f <= m; f++) {
      let v = Math.round(c(lat0 - f * step)) + 0.5;
      e.moveTo(0, v);
      e.lineTo(this.w, v);
    }
    e.stroke();
    e.fillStyle = a.gridLabel;
    e.font = "600 11px Inter, system-ui, sans-serif";
    e.textBaseline = "top";
    if (g >= 46) {
      for (let f = Math.max(0, p); f <= Math.min(25, x); f++) {
        for (let v = Math.max(0, y); v <= m; v++) {
          let b = l(lon0 + f * step);
          let j = c(lat0 - v * step);
          if (!(b < 0 || j < 56 || b > this.w - 60 || j > this.h - 40)) {
            e.fillText(gridLabel(f, v), b + 4, j + 4);
          }
        }
      }
    }
    e.globalAlpha = 1;
  }
  drawGraticule(e) {
    if (this.activeTheme().tactical) {
      this.drawTacticalGrid(e);
      return;
    }
    this.drawPlainGraticule(e);
  }
  drawPlainGraticule(e) {
    let a = this.activeTheme();
    let frame = this.frame;
    let i = this.gridStep();
    let n = frame.lon((0 - this.t.x) / this.t.k);
    let o = frame.lon((this.w - this.t.x) / this.t.k);
    let l = frame.lat((this.h - this.t.y) / this.t.k);
    let c = frame.lat((0 - this.t.y) / this.t.k);
    e.strokeStyle = a.grid;
    e.lineWidth = 1;
    e.fillStyle = a.gridLabel;
    e.font = "10px Inter, system-ui, sans-serif";
    let s = i < 0.01 ? 3 : i < 0.1 ? 2 : i < 1 ? 1 : 0;
    e.beginPath();
    for (let h = Math.ceil(n / i) * i; h <= o; h += i) {
      let u = Math.round(frame.x(h) * this.t.k + this.t.x) + 0.5;
      e.moveTo(u, 0);
      e.lineTo(u, this.h);
    }
    for (let h = Math.ceil(l / i) * i; h <= c; h += i) {
      let u = Math.round(frame.y(h) * this.t.k + this.t.y) + 0.5;
      e.moveTo(0, u);
      e.lineTo(this.w, u);
    }
    e.stroke();
    let d = (h, u, g) => {
      if (a.tiles) {
        e.lineWidth = 3;
        e.strokeStyle = a.labelHalo;
        e.strokeText(h, u, g);
      }
      e.fillText(h, u, g);
    };
    e.textBaseline = "top";
    for (let h = Math.ceil(n / i) * i; h <= o; h += i) {
      let u = frame.x(h) * this.t.k + this.t.x;
      if (u > 40 && u < this.w - 60) {
        d(`${h.toFixed(s)}\xB0E`, u + 3, 4);
      }
    }
    e.textBaseline = "middle";
    for (let h = Math.ceil(l / i) * i; h <= c; h += i) {
      let u = frame.y(h) * this.t.k + this.t.y;
      if (u > 24 && u < this.h - 40) {
        d(`${h.toFixed(s)}\xB0N`, 4, u - 7);
      }
    }
  }
  computeClusters() {
    let e = WORLD_ZOOM + Math.log2(this.t.k);
    this.clusters = [];
    this.clustered = new Set();
    if (e >= 12.5) {
      return;
    }
    let a = [];
    let r = this.o.focusFacilities ? new Set(this.o.focusFacilities) : null;
    this.facilities.forEach((i, n) => {
      if (
        !this.layers[CATEGORY_LAYER[i.category]] ||
        i.id === this.o.selectedFacility ||
        (r && !r.has(i.id))
      ) {
        return;
      }
      let o = this.facXY[n][0] * this.t.k + this.t.x;
      let l = this.facXY[n][1] * this.t.k + this.t.y;
      let c = a.find((s) => Math.hypot(s.x - o, s.y - l) < 34);
      if (c) {
        c.ids.push(i.id);
        c.sx += o;
        c.sy += l;
        c.x = c.sx / c.ids.length;
        c.y = c.sy / c.ids.length;
      } else {
        a.push({
          x: o,
          y: l,
          ids: [i.id],
          sx: o,
          sy: l,
        });
      }
    });
    for (let i of a) {
      if (i.ids.length > 1) {
        this.clusters.push({
          x: i.x,
          y: i.y,
          ids: i.ids,
        });
        i.ids.forEach((n) => this.clustered.add(n));
      }
    }
  }
  drawCluster(e, a) {
    let r = 12 + Math.min(6, a.ids.length);
    let length = a.ids.length;
    e.beginPath();
    e.arc(a.x, a.y, r + 2, 0, Math.PI * 2);
    e.fillStyle = "#FFFFFF";
    e.fill();
    e.beginPath();
    e.arc(a.x, a.y, r, 0, Math.PI * 2);
    e.fillStyle = "#1F3A5F";
    e.fill();
    e.fillStyle = "#FFFFFF";
    e.font = "700 12px Inter, system-ui, sans-serif";
    e.textAlign = "center";
    e.textBaseline = "middle";
    e.fillText(String(length), a.x, a.y + 0.5);
    e.textAlign = "left";
  }
  clusterAt(e, a) {
    return this.clusters.find((r) => Math.hypot(r.x - e, r.y - a) < 20) ?? null;
  }
  drawFacilities(e) {
    let a = WORLD_ZOOM + Math.log2(this.t.k);
    let r = this.activeTheme();
    let i = a < 11.5 ? 8 : a < 13 ? 10 : 12;
    e.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    let n = this.o.focusFacilities ? new Set(this.o.focusFacilities) : null;
    this.computeClusters();
    for (let o of this.clusters) {
      this.drawCluster(e, o);
    }
    this.facilities.forEach((o, l) => {
      if (!this.layers[CATEGORY_LAYER[o.category]] || this.clustered.has(o.id)) {
        return;
      }
      let [c, s] = this.facXY[l];
      let d = c * this.t.k + this.t.x;
      let h = s * this.t.k + this.t.y;
      if (d < -30 || h < -30 || d > this.w + 30 || h > this.h + 30) {
        return;
      }
      let u = this.o.selectedFacility === o.id;
      let g = n && !n.has(o.id) && !u;
      e.globalAlpha = g ? 0.45 : 1;
      drawFacilityMarker(e, o.category, d, h, u ? i + 3 : i, u);
      e.globalAlpha = 1;
      if (a >= 13.2 || u) {
        e.font = `${u ? 600 : 500} 11.5px Inter, system-ui, sans-serif`;
        e.textBaseline = "middle";
        e.lineWidth = 3.5;
        e.strokeStyle = r.labelHalo;
        e.lineJoin = "round";
        let p = o.name.length > 42 ? `${o.name.slice(0, 40)}…` : o.name;
        e.strokeText(p, d + i + 6, h);
        e.fillStyle = r.label;
        e.fillText(p, d + i + 6, h);
      }
    });
  }
  onPlayback(e) {
    this.pbListeners.add(e);
    e(this.playbackInfo());
    return () => {
      this.pbListeners.delete(e);
    };
  }
  playbackInfo() {
    let { kind, playing, progress, speed } = this.pb;
    return {
      kind,
      playing,
      progress,
      speed,
      radiusM: kind === "service" && this.growBuckets ? progress * this.growBuckets.maxD : null,
    };
  }
  emitPlayback() {
    let e = this.playbackInfo();
    this.pbListeners.forEach((a) => a(e));
  }
  playable() {
    return {
      route: !!(this.o.routePrimary && this.o.routePrimary.length >= 2 && this.layers.routes),
      service:
        this.o.analysisRight?.kind === "coverage" && this.o.analysisRight.pieces.length > 0 && !this.swipe.on,
    };
  }
  play(e, a = false) {
    if (this.playable()[e]) {
      if (e === "route" && !this.routeCum) {
        this.prepareRouteAnim();
      }
      this.routeAnim = null;
      if (this.pb.kind !== e || a || this.pb.progress >= 1) {
        this.pb.progress = 0;
      }
      if (e === "service" && this.pb.kind !== "service") {
        this.baseDirty = true;
      }
      if (e === "service" && this.o.analysisRight?.kind === "coverage") {
        this.growGroups(this.o.analysisRight.pieces);
      }
      this.pb.kind = e;
      this.pb.playing = true;
      this.pb.last = 0;
      this.pb.acc = 0;
      this.fxDirty = true;
      this.request();
      this.emitPlayback();
    }
  }
  pause() {
    if (this.pb.kind) {
      this.pb.playing = false;
      this.emitPlayback();
    }
  }
  stopPlayback() {
    let kind = this.pb.kind;
    this.pb = {
      ...this.pb,
      kind: null,
      playing: false,
      progress: 1,
      last: 0,
      acc: 0,
    };
    if (kind === "service") {
      this.baseDirty = true;
    }
    this.fxDirty = true;
    this.request();
    this.emitPlayback();
  }
  setPlaybackSpeed(e) {
    this.pb.speed = e;
    this.emitPlayback();
  }
  seek(e) {
    if (this.pb.kind) {
      this.pb.progress = Math.max(0, Math.min(1, e));
      this.fxDirty = true;
      this.request();
      this.emitPlayback();
    }
  }
  stepPlayback(e) {
    if (!this.pb.kind) {
      return false;
    }
    if (!this.playable()[this.pb.kind]) {
      this.stopPlayback();
      return false;
    }
    if (!this.pb.playing) {
      return false;
    }
    let r = MapEngine.PLAY_SECONDS[this.pb.kind] * 1000;
    let i = this.pb.last ? Math.min(100, e - this.pb.last) : 0;
    this.pb.last = e;
    if (prefersReducedMotion()) {
      this.pb.acc += i * this.pb.speed;
      if (this.pb.acc >= 1000) {
        this.pb.acc = 0;
        this.pb.progress = Math.min(1, Math.round((this.pb.progress + 0.1) * 10) / 10);
        this.fxDirty = true;
        this.emitPlayback();
      }
    } else {
      this.pb.progress = Math.min(1, this.pb.progress + (i * this.pb.speed) / r);
      this.fxDirty = true;
      if (
        Math.floor(this.pb.progress * 50) !== Math.floor((this.pb.progress - (i * this.pb.speed) / r) * 50)
      ) {
        this.emitPlayback();
      }
    }
    if (this.pb.progress >= 1) {
      this.pb.playing = false;
      this.emitPlayback();
      return false;
    }
    return true;
  }
  growGroups(e) {
    if (this.growBuckets && this.growBuckets.src === e) {
      return this.growBuckets;
    }
    let length = 40;
    let maxD = 0;
    for (let o of e) {
      maxD = Math.max(maxD, o.d0, o.d1);
    }
    let i = Array.from(
      {
        length,
      },
      () => [],
    );
    for (let o of e) {
      i[Math.min(length - 1, Math.floor((Math.max(o.d0, o.d1) / (maxD || 1)) * length))].push(o);
    }
    let paths = i.map((o) => {
      let map = new Map();
      for (let c of o) {
        let s = map.get(c.band);
        if (!s) {
          s = new Path2D();
          map.set(c.band, s);
        }
        this.addSlice(s, c.edge, c.t0, c.t1);
      }
      return map;
    });
    this.growBuckets = {
      src: e,
      paths,
      pieces: i,
      maxD,
    };
    return this.growBuckets;
  }
  drawGrowth(e, a, r, i) {
    let n = this.growGroups(a);
    let o = r * n.maxD;
    let length = n.paths.length;
    let c = Math.min(length, Math.floor((o / (n.maxD || 1)) * length));
    let s = (d) => SERVICE_BAND_COLORS[Math.min(d, SERVICE_BAND_COLORS.length - 1)];
    for (let d = 0; d < c; d++) {
      n.paths[d].forEach((h, u) => {
        this.stroke(e, h, s(u), 5.5 * i, 0.16);
        this.stroke(e, h, s(u), 2 * i, 0.95);
      });
    }
    if (c < length) {
      let d = new Map();
      for (let h = c; h < length; h++) {
        for (let u of n.pieces[h]) {
          if (Math.min(u.d0, u.d1) > o) {
            continue;
          }
          let g = u.t0;
          let p = u.t1;
          if (Math.max(u.d0, u.d1) > o) {
            let y = u.t0 + ((o - u.d0) / (u.d1 - u.d0)) * (u.t1 - u.t0);
            if (u.d0 < u.d1) {
              p = y;
            } else {
              g = y;
            }
          }
          let x = d.get(u.band);
          if (!x) {
            x = new Path2D();
            d.set(u.band, x);
          }
          this.addSlice(x, u.edge, g, p);
        }
      }
      d.forEach((h, u) => {
        this.stroke(e, h, s(u), 5.5 * i, 0.2);
        this.stroke(e, h, s(u), 2.2 * i, 1);
      });
    }
    return o;
  }
  alongRoute(e) {
    if (!this.routeCum) {
      return null;
    }
    let { xs, ys, cum } = this.routeCum;
    let n = cum[cum.length - 1] * e;
    let o = 1;
    while (o < xs.length - 1 && cum[o] < n) {
      o++;
    }
    let l = (n - cum[o - 1]) / (cum[o] - cum[o - 1] || 1);
    return {
      x: xs[o - 1] + l * (xs[o] - xs[o - 1]),
      y: ys[o - 1] + l * (ys[o] - ys[o - 1]),
      a: Math.atan2(ys[o] - ys[o - 1], xs[o] - xs[o - 1]),
      i: o,
    };
  }
  drawHeat(e) {
    let heat = this.o.heat;
    if (!heat || !heat.length) {
      return;
    }
    let r = 4;
    let i = Math.ceil(this.w / r);
    let n = Math.ceil(this.h / r);
    let o = this.heatCanvas ?? (this.heatCanvas = document.createElement("canvas"));
    if (o.width !== i || o.height !== n) {
      o.width = i;
      o.height = n;
    }
    let l = o.getContext("2d", {
      willReadFrequently: true,
    });
    l.clearRect(0, 0, i, n);
    let c = this.getView().metresPerPixel * r;
    let s = Math.max(4, (3000 * 2.2) / c);
    l.globalCompositeOperation = "lighter";
    for (let [u, g] of heat) {
      let p = (this.frame.x(u) * this.t.k + this.t.x) / r;
      let x = (this.frame.y(g) * this.t.k + this.t.y) / r;
      if (p < -s || x < -s || p > i + s || x > n + s) {
        continue;
      }
      let y = l.createRadialGradient(p, x, 0, p, x, s);
      y.addColorStop(0, "rgba(0,0,0,0.42)");
      y.addColorStop(0.45, "rgba(0,0,0,0.2)");
      y.addColorStop(1, "rgba(0,0,0,0)");
      l.fillStyle = y;
      l.fillRect(p - s, x - s, 2 * s, 2 * s);
    }
    l.globalCompositeOperation = "source-over";
    let d = l.getImageData(0, 0, i, n);
    let d_data = d.data;
    for (let u = 0; u < d_data.length; u += 4) {
      let g = d_data[u + 3] / 255;
      if (g < 0.02) {
        d_data[u + 3] = 0;
        continue;
      }
      let p = Math.min(1, g / 0.9);
      d_data[u] = Math.round(186 + -157 * p);
      d_data[u + 1] = Math.round(230 + -152 * p);
      d_data[u + 2] = Math.round(253 + -37 * p);
      d_data[u + 3] = Math.round(Math.min(0.7, 0.15 + p * 0.6) * 255);
    }
    l.putImageData(d, 0, 0);
    e.save();
    e.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    e.imageSmoothingEnabled = true;
    e.drawImage(o, 0, 0, i * r, n * r);
    e.restore();
  }
  drawDisruptionMarkers(e) {
    if (!(!this.layers.closures && !this.layers.scenario)) {
      e.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      for (let a of this.o.disruptionMarkers) {
        let r = this.frame.x(a.lon) * this.t.k + this.t.x;
        let i = this.frame.y(a.lat) * this.t.k + this.t.y;
        if (r < -20 || i < -20 || r > this.w + 20 || i > this.h + 20) {
          continue;
        }
        let n = 9;
        e.beginPath();
        e.moveTo(r, i - n - 2);
        e.lineTo(r + n + 1.5, i + n * 0.75);
        e.lineTo(r - n - 1.5, i + n * 0.75);
        e.closePath();
        e.fillStyle = a.closed ? "#EF4444" : "#F97316";
        e.fill();
        e.lineWidth = 1.6;
        e.strokeStyle = "#FFFFFF";
        e.setLineDash(a.live ? [3, 2] : []);
        e.stroke();
        e.setLineDash([]);
        e.fillStyle = "#FFFFFF";
        e.font = "800 10px Inter, system-ui, sans-serif";
        e.textAlign = "center";
        e.textBaseline = "middle";
        e.fillText("!", r, i + 1);
        e.textAlign = "left";
      }
    }
  }
  drawScaleBar(e) {
    let a = this.activeTheme();
    let metresPerPixel = this.getView().metresPerPixel;
    let i = 110 * metresPerPixel;
    let n = [10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000];
    let o = n.reduce((acc, item) => {
      if (item <= i) {
        return item;
      }
      return acc;
    }, n[0]);
    let l = o / metresPerPixel;
    let c = 14;
    let s = this.h - 18;
    e.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    e.strokeStyle = a.scale;
    e.lineWidth = 1.5;
    e.beginPath();
    e.moveTo(c, s - 5);
    e.lineTo(c, s);
    e.lineTo(c + l, s);
    e.lineTo(c + l, s - 5);
    e.stroke();
    e.fillStyle = a.scale;
    e.font = "500 10.5px Inter, system-ui, sans-serif";
    e.textBaseline = "bottom";
    e.fillText(o >= 1000 ? `${o / 1000} km` : `${o} m`, c + 4, s - 4);
  }
  prepareRouteAnim() {
    let routePrimary = this.o.routePrimary;
    if (!routePrimary || routePrimary.length < 2 || !this.frame) {
      this.routeAnim = null;
      this.routeCum = null;
      return;
    }
    let a = [];
    let r = [];
    let i = [0];
    for (let [n, o] of routePrimary) {
      a.push(this.frame.x(n));
      r.push(this.frame.y(o));
    }
    for (let n = 1; n < a.length; n++) {
      i.push(i[n - 1] + Math.hypot(a[n] - a[n - 1], r[n] - r[n - 1]));
    }
    this.routeCum = {
      xs: a,
      ys: r,
      cum: i,
    };
    this.routeAnim = prefersReducedMotion()
      ? null
      : {
          start: performance.now(),
          dur: 1300,
        };
  }
  drawFx(e) {
    let fctx = this.fctx;
    fctx.setTransform(1, 0, 0, 1, 0, 0);
    fctx.clearRect(0, 0, this.fx.width, this.fx.height);
    let r = this.zf();
    fctx.lineCap = "round";
    fctx.lineJoin = "round";
    this.withWorld(fctx, () => {
      if (this.hoverEdge !== null && this.net) {
        let n = new Path2D();
        this.addEdge(n, this.hoverEdge);
        this.stroke(fctx, n, COLORS.white, 7 * r, 0.18);
        this.stroke(fctx, n, COLORS.white, 2 * r, 0.9);
      }
      if (this.pb.kind === "service" && this.o.analysisRight?.kind === "coverage") {
        this.drawGrowth(fctx, this.o.analysisRight.pieces, this.pb.progress, r);
      }
      if (this.pb.kind === "route" && this.routeCum && this.layers.routes) {
        let n = this.alongRoute(this.pb.progress);
        if (n) {
          let { xs, ys } = this.routeCum;
          let c = new Path2D();
          c.moveTo(xs[0], ys[0]);
          for (let s = 1; s < n.i; s++) {
            c.lineTo(xs[s], ys[s]);
          }
          c.lineTo(n.x, n.y);
          this.stroke(fctx, c, "#F8FAFC", 7 * r, 0.25);
          this.stroke(fctx, c, "#F8FAFC", 2.2 * r, 0.95);
        }
      }
      if (this.routeAnim && this.routeCum && this.layers.routes) {
        let { xs, ys, cum } = this.routeCum;
        let c = Math.min(1, (e - this.routeAnim.start) / this.routeAnim.dur);
        let s = 1 - (1 - c) ** 3;
        let d = cum[cum.length - 1] * s;
        let h = new Path2D();
        h.moveTo(xs[0], ys[0]);
        let u = 1;
        for (; u < xs.length && cum[u] <= d; u++) {
          h.lineTo(xs[u], ys[u]);
        }
        if (u < xs.length) {
          let g = (d - cum[u - 1]) / (cum[u] - cum[u - 1] || 1);
          h.lineTo(xs[u - 1] + g * (xs[u] - xs[u - 1]), ys[u - 1] + g * (ys[u] - ys[u - 1]));
        }
        this.drawRouteGlow(fctx, h, r);
      }
      if (this.o.measure && this.o.measure.length) {
        let n = new Path2D();
        this.addCoords(n, this.o.measure);
        if (this.cursorLonLat && this.tool === "measure") {
          n.lineTo(this.frame.x(this.cursorLonLat[0]), this.frame.y(this.cursorLonLat[1]));
        }
        this.stroke(fctx, n, "#081425", 5 * r, 0.6);
        this.stroke(fctx, n, "#FACC15", 2.4 * r, 1, [8, 5]);
        for (let [o, l] of this.o.measure) {
          fctx.beginPath();
          fctx.arc(this.frame.x(o), this.frame.y(l), 4 / this.t.k, 0, Math.PI * 2);
          fctx.fillStyle = "#FACC15";
          fctx.fill();
        }
      }
      if (this.o.drawing && this.o.drawing.length) {
        let n = new Path2D();
        this.addCoords(n, this.o.drawing);
        if (this.cursorLonLat) {
          n.lineTo(this.frame.x(this.cursorLonLat[0]), this.frame.y(this.cursorLonLat[1]));
        }
        this.stroke(fctx, n, COLORS.redBright, 2, 1, [6, 4]);
        for (let [o, l] of this.o.drawing) {
          fctx.beginPath();
          fctx.arc(this.frame.x(o), this.frame.y(l), 4 / this.t.k, 0, Math.PI * 2);
          fctx.fillStyle = COLORS.redBright;
          fctx.fill();
        }
      }
    });
    fctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    let i = (n, o) => [this.frame.x(n) * this.t.k + this.t.x, this.frame.y(o) * this.t.k + this.t.y];
    if (this.o.origin && this.layers.routes) {
      let [n, o] = i(...this.o.origin);
      fctx.beginPath();
      fctx.arc(n, o, 9, 0, Math.PI * 2);
      fctx.fillStyle = "#081425";
      fctx.fill();
      fctx.lineWidth = 3;
      fctx.strokeStyle = COLORS.blue;
      fctx.stroke();
      fctx.beginPath();
      fctx.arc(n, o, 3.5, 0, Math.PI * 2);
      fctx.fillStyle = COLORS.blue;
      fctx.fill();
    }
    if (this.pb.kind === "route" && this.routeCum && this.layers.routes) {
      let n = this.alongRoute(this.pb.progress);
      if (n) {
        let o = n.x * this.t.k + this.t.x;
        let l = n.y * this.t.k + this.t.y;
        fctx.save();
        fctx.translate(o, l);
        fctx.beginPath();
        fctx.arc(0, 0, 13, 0, Math.PI * 2);
        fctx.fillStyle = "rgba(8,20,37,0.85)";
        fctx.fill();
        fctx.lineWidth = 2;
        fctx.strokeStyle = "#F8FAFC";
        fctx.stroke();
        fctx.rotate(n.a);
        fctx.beginPath();
        fctx.moveTo(8, 0);
        fctx.lineTo(-5, -6);
        fctx.lineTo(-2.5, 0);
        fctx.lineTo(-5, 6);
        fctx.closePath();
        fctx.fillStyle = this.routeColor();
        fctx.fill();
        fctx.restore();
      }
    }
    if (this.o.destination) {
      let [n, o] = i(...this.o.destination);
      if (prefersReducedMotion()) {
        fctx.beginPath();
        fctx.arc(n, o, 22, 0, Math.PI * 2);
        fctx.strokeStyle = "rgba(248, 113, 113,0.45)";
        fctx.lineWidth = 1.5;
        fctx.stroke();
      } else {
        for (let c = 0; c < 2; c++) {
          let s = ((e + c * 2400 * 0.5) % 2400) / 2400;
          fctx.beginPath();
          fctx.arc(n, o, 10 + s * 34, 0, Math.PI * 2);
          fctx.strokeStyle = `rgba(248, 113, 113,${0.55 * (1 - s)})`;
          fctx.lineWidth = 1.5;
          fctx.stroke();
        }
      }
      fctx.save();
      fctx.translate(n, o);
      fctx.rotate(Math.PI / 4);
      fctx.fillStyle = COLORS.red;
      fctx.strokeStyle = "#FFE3E5";
      fctx.lineWidth = 2;
      fctx.beginPath();
      fctx.rect(-7.5, -7.5, 15, 15);
      fctx.fill();
      fctx.stroke();
      fctx.restore();
      fctx.fillStyle = "#fff";
      fctx.font = "700 11px Inter, system-ui, sans-serif";
      fctx.textAlign = "center";
      fctx.textBaseline = "middle";
      fctx.fillText("!", n, o + 0.5);
      fctx.textAlign = "start";
    }
    if (this.hoverFac) {
      let n = this.facilities.findIndex((o) => o.id === this.hoverFac);
      if (n >= 0) {
        let [o, l] = this.facXY[n];
        fctx.beginPath();
        fctx.arc(o * this.t.k + this.t.x, l * this.t.k + this.t.y, 19, 0, Math.PI * 2);
        fctx.strokeStyle = "rgba(241,245,249,0.7)";
        fctx.lineWidth = 1.5;
        fctx.stroke();
      }
    }
  }
  destroy() {
    this.ro.disconnect();
    this.io?.disconnect();
    this.unTiles();
    this.unRegional();
    cancelAnimationFrame(this.raf);
  }
}
