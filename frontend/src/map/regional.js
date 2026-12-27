const GEO_ASSET_URLS = [
  "https://cdnjs.cloudflare.com/ajax/libs/plotly.js/1.58.5/plotly-geo-assets.js",
  "https://cdn.jsdelivr.net/npm/plotly.js@1.58.5/dist/plotly-geo-assets.js",
  "https://unpkg.com/plotly.js@1.58.5/dist/plotly-geo-assets.js",
  "https://cdnjs.cloudflare.com/ajax/libs/plotly.js/1.29.2/plotly-geo-assets.js",
];

const REGION_BOX = {
  minLon: 92,
  maxLon: 128,
  minLat: -12,
  maxLat: 22,
};

export const MALAYSIA_BBOX = [99.6, 0.85, 119.3, 7.45];

function decodeArcs(t) {
  let t_transform = t.transform;
  return t.arcs.map((a) => {
    let r = 0;
    let i = 0;
    return a.map((n) => {
      if (t_transform) {
        r += n[0];
        i += n[1];
        return [
          r * t_transform.scale[0] + t_transform.translate[0],
          i * t_transform.scale[1] + t_transform.translate[1],
        ];
      }
      return [n[0], n[1]];
    });
  });
}

function stitchArcs(t, e) {
  let a = [];
  for (let r of e) {
    let i = r < 0 ? t[~r].slice().reverse() : t[r];
    for (let n = 0; n < i.length; n++) {
      if (n > 0 || a.length === 0) {
        a.push(i[n]);
      }
    }
  }
  return a;
}

function topoGeometry(t, e) {
  let a = [];
  let lines = [];
  let i = (n) => {
    switch (n.type) {
      case "Polygon":
        a.push(n.arcs.map((o) => stitchArcs(t, o)));
        break;
      case "MultiPolygon":
        for (let o of n.arcs) {
          a.push(o.map((l) => stitchArcs(t, l)));
        }
        break;
      case "LineString":
        lines.push(stitchArcs(t, n.arcs));
        break;
      case "MultiLineString":
        for (let o of n.arcs) {
          lines.push(stitchArcs(t, o));
        }
        break;
      case "GeometryCollection":
        for (let o of n.geometries ?? []) {
          i(o);
        }
        break;
      default:
        break;
    }
  };
  i(e);
  return {
    polygons: a,
    lines,
  };
}

const inRegion = (t) => {
  let e = Infinity;
  let a = Infinity;
  let r = -Infinity;
  let i = -Infinity;
  for (let [n, o] of t) {
    if (n < e) {
      e = n;
    }
    if (n > r) {
      r = n;
    }
    if (o < a) {
      a = o;
    }
    if (o > i) {
      i = o;
    }
  }
  return r >= REGION_BOX.minLon && e <= REGION_BOX.maxLon && i >= REGION_BOX.minLat && a <= REGION_BOX.maxLat;
};

function buildRegional(t, source, scope) {
  let r = decodeArcs(t);
  let t_objects = t.objects;
  let n = (h) => {
    if (t_objects[h]) {
      return topoGeometry(r, t_objects[h]).polygons.filter((u) => u[0] && inRegion(u[0]));
    }
    return [];
  };
  let o = (h) => {
    if (t_objects[h]) {
      return topoGeometry(r, t_objects[h]).lines.filter(inRegion);
    }
    return [];
  };
  let countries = [];
  for (let h of t_objects.countries?.geometries ?? []) {
    let u = topoGeometry(r, h).polygons.filter((p) => p[0] && inRegion(p[0]));
    if (!u.length) {
      continue;
    }
    let g = h.properties?.ct;
    countries.push({
      id: String(h.id ?? ""),
      polygons: u,
      label: Array.isArray(g) ? g : null,
    });
  }
  let map = new Map();
  let s = (h, u) => {
    let g = (p) => {
      if (typeof p === "number") {
        let x = p < 0 ? ~p : p;
        let y = map.get(x);
        if (!y) {
          y = new Set();
          map.set(x, y);
        }
        y.add(u);
      } else {
        if (Array.isArray(p)) {
          p.forEach(g);
        }
      }
    };
    if (h.type === "GeometryCollection") {
      (h.geometries ?? []).forEach((p) => s(p, u));
    } else {
      g(h.arcs);
    }
  };
  (t_objects.countries?.geometries ?? []).forEach((h, u) => s(h, String(h.id ?? `#${u}`)));
  let borders = [];
  for (let [h, u] of map) {
    if (u.size >= 2 && inRegion(r[h])) {
      borders.push(r[h]);
    }
  }
  return {
    source,
    scope,
    land: n("land"),
    lakes: n("lakes"),
    rivers: o("rivers"),
    coastlines: o("coastlines"),
    borders,
    countries,
  };
}

class RegionalLoader {
  state = "idle";
  data = null;
  message = "";
  listeners = new Set();
  sources = GEO_ASSET_URLS;
  onChange(e) {
    this.listeners.add(e);
    return () => this.listeners.delete(e);
  }
  emit() {
    this.listeners.forEach((e) => e());
  }
  load() {
    if (this.state !== "idle" || typeof document === "undefined") {
      return;
    }
    this.state = "loading";
    let e = (a) => {
      if (a >= this.sources.length) {
        this.state = "failed";
        this.message =
          "Natural Earth basemap could not be loaded (no internet connection?). Showing the road data only.";
        this.emit();
        return;
      }
      let scriptElement = document.createElement("script");
      scriptElement.src = this.sources[a];
      scriptElement.async = true;
      scriptElement.onload = () => {
        let _window = window;
        let n = _window.PlotlyGeoAssets?.topojson ?? {};
        let o = ["asia_50m", "world_50m", "asia_110m", "world_110m"].find((l) => n[l]?.objects);
        if (!o) {
          e(a + 1);
          return;
        }
        setTimeout(() => {
          try {
            this.data = buildRegional(n[o], this.sources[a], o);
            this.state = "ok";
          } catch (error) {
            this.state = "failed";
            this.message = `Natural Earth basemap could not be decoded: ${error.message}`;
          }
          delete _window.PlotlyGeoAssets;
          this.emit();
        }, 0);
      };
      scriptElement.onerror = () => {
        scriptElement.remove();
        e(a + 1);
      };
      document.head.appendChild(scriptElement);
    };
    e(0);
  }
}

export const regional = new RegionalLoader();

export const COUNTRY_NAMES = {
  MYS: "MALAYSIA",
  SGP: "SINGAPORE",
  IDN: "INDONESIA",
  THA: "THAILAND",
  BRN: "BRUNEI",
  PHL: "PHILIPPINES",
  VNM: "VIETNAM",
  KHM: "CAMBODIA",
  MMR: "MYANMAR",
  LAO: "LAOS",
  TLS: "TIMOR-LESTE",
};

export const PLACES = [
  {
    name: "Kuala Lumpur",
    lon: 101.6869,
    lat: 3.139,
    minZoom: 5,
    capital: true,
  },
  {
    name: "Johor Bahru",
    lon: 103.7414,
    lat: 1.4927,
    minZoom: 7,
  },
  {
    name: "Melaka",
    lon: 102.2501,
    lat: 2.1896,
    minZoom: 7,
  },
  {
    name: "Kuantan",
    lon: 103.326,
    lat: 3.8077,
    minZoom: 7,
  },
  {
    name: "George Town",
    lon: 100.3288,
    lat: 5.4141,
    minZoom: 7,
  },
  {
    name: "Ipoh",
    lon: 101.0901,
    lat: 4.5975,
    minZoom: 7.5,
  },
  {
    name: "Kota Bharu",
    lon: 102.2386,
    lat: 6.1254,
    minZoom: 7.5,
  },
  {
    name: "Kuching",
    lon: 110.3592,
    lat: 1.5533,
    minZoom: 6,
  },
  {
    name: "Kota Kinabalu",
    lon: 116.0735,
    lat: 5.9804,
    minZoom: 6,
  },
  {
    name: "Batu Pahat",
    lon: 102.9325,
    lat: 1.8548,
    minZoom: 8,
  },
  {
    name: "Kluang",
    lon: 103.3328,
    lat: 2.0251,
    minZoom: 8,
  },
  {
    name: "Pontian",
    lon: 103.3895,
    lat: 1.4866,
    minZoom: 8.5,
  },
  {
    name: "Kota Tinggi",
    lon: 103.8996,
    lat: 1.7381,
    minZoom: 8.5,
  },
];
