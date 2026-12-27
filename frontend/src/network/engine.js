import { polylineHitsPolygon } from "../geo/geometry.js";
import { toUTM } from "../geo/projection.js";
import { accessibility, affectedRoads, componentSummary, coverage, searchFromLocations } from "./analysis.js";
import { directions, routeOptions } from "./directions.js";
import { kulaiMasks } from "./extend.js";
import { CostModel, Graph, weakComponents } from "./graph.js";
import { alternativeRoute, shortestRoute } from "./routing.js";
import { SegmentIndex, snapLonLat } from "./spatial.js";

const BANDS_M = [1000, 3000, 5000, 10000];

export function categoryMatches(t, e) {
  switch (e) {
    case "all":
      return true;
    case "health":
      return t.category === "hospital" || t.category === "clinic";
    default:
      return t.category === e;
  }
}

export class NetworkEngine {
  data;
  net;
  graph;
  index;
  kulaiNodes;
  kulaiEdges;
  regionalEdges;
  mainCompCache = new Map();
  constructor(e) {
    this.data = e;
    this.net = e.net;
    this.graph = new Graph(this.net);
    this.index = new SegmentIndex(this.net, 250);
    let a = kulaiMasks(this.net);
    this.kulaiNodes = a.nodes;
    this.kulaiEdges = a.edges;
    this.regionalEdges = a.regionalEdges;
  }
  get weight() {
    if (this.regionalEdges) {
      return this.kulaiNodes;
    }
  }
  model(e, a) {
    return new CostModel(this.net, e, a);
  }
  mainComponent(e) {
    let a = `${e.settings.allowPrivate}|${e.settings.allowTracks}`;
    let r = this.mainCompCache.get(a);
    if (!r) {
      let i = weakComponents(this.net, e, this.weight);
      r = {
        comp: i.comp,
        largest: i.largest,
      };
      this.mainCompCache.set(a, r);
    }
    return r;
  }
  snap(e, a, r, i, n = 5000) {
    let o = this.mainComponent(e);
    let net = this.net;
    return snapLonLat(this.index, a, r, (c) => e.allowed[c] === 1 && o.comp[net.eU[c]] === o.largest, i, n);
  }
  facilityLocations(e, a) {
    let map = new Map();
    let i = this.mainComponent(e);
    let net = this.net;
    let kulaiEdges = this.kulaiEdges;
    for (let l of a) {
      let c = snapLonLat(
        this.index,
        l.lon,
        l.lat,
        (s) => kulaiEdges[s] === 1 && e.allowed[s] === 1 && i.comp[net.eU[s]] === i.largest,
        l.name,
      );
      if (c) {
        map.set(l.id, c);
      }
    }
    return map;
  }
  route(e, a, r, i) {
    return shortestRoute(this.graph, e, a, r, i);
  }
  options(e, a, r, i) {
    return routeOptions(this.graph, e, a, r, i);
  }
  directions(e, a, r) {
    return directions(this.graph, e, a, r);
  }
  alternative(e, a, r, i, n) {
    return alternativeRoute(this.graph, e, a, r, i, n);
  }
  serviceArea(e, a, r, i = true, n) {
    let o = searchFromLocations(this.graph, e, a, r);
    return coverage(this.net, e, o, a, r, BANDS_M, i, n);
  }
  accessibility(e, a, r, i, n) {
    return accessibility(this.graph, e, a, r, i, n);
  }
  affectedRoads(e, a = 12) {
    return affectedRoads(this.net, e, a);
  }
  components(e, a, r) {
    return componentSummary(this.net, e, a, r);
  }
  edgesNearPoint(e, a, r, i) {
    let [n, o] = toUTM(a, r);
    return this.index.withinRadius(n, o, i, (l) => e.allowed[l] === 1);
  }
  edgesInPolygon(e, a) {
    let net = this.net;
    let i = a.map(([h, u]) => toUTM(h, u));
    let n = Infinity;
    let o = Infinity;
    let l = -Infinity;
    let c = -Infinity;
    for (let [h, u] of i) {
      n = Math.min(n, h);
      l = Math.max(l, h);
      o = Math.min(o, u);
      c = Math.max(c, u);
    }
    let s = this.index.inBBox(n, o, l, c);
    let d = [];
    for (let h of s) {
      if (e.allowed[h] && polylineHitsPolygon(net.gX, net.gY, net.gOff[h], net.gOff[h + 1], i)) {
        d.push(h);
      }
    }
    return d;
  }
  edgeLabel(e) {
    let a = this.net.ways[this.net.eWay[e]];
    return a.name || (a.ref ? `Route ${a.ref}` : `Unnamed ${a.highway.replace(/_/g, " ")}`);
  }
}
