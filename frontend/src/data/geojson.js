import { ringCentroid } from "../geo/geometry.js";

function featuresOf(t) {
  let geometry = t;
  if (geometry?.type === "FeatureCollection" && Array.isArray(geometry.features)) {
    return geometry.features;
  }
  if (geometry?.type === "Feature") {
    return [geometry];
  }
  if (geometry?.type && geometry.coordinates) {
    return [
      {
        type: "Feature",
        geometry,
        properties: {},
      },
    ];
  }
  throw new Error("Not a GeoJSON Feature, FeatureCollection or geometry.");
}

function polygonsOf(t) {
  if (t) {
    if (t.type === "Polygon") {
      return [t.coordinates];
    }
    if (t.type === "MultiPolygon") {
      return t.coordinates;
    }
    if (t.type === "GeometryCollection") {
      return (t.geometries ?? []).flatMap(polygonsOf);
    }
    return [];
  }
  return [];
}

function checkCoordinates(t) {
  for (let e of t) {
    for (let a of e) {
      for (let r of a) {
        if (Math.abs(r[0]) > 180 || Math.abs(r[1]) > 90) {
          throw new Error(
            "Coordinates are not WGS 84 longitude/latitude. Re-export the boundary in EPSG:4326.",
          );
        }
      }
    }
  }
}

function parseKml(t) {
  let e = new DOMParser().parseFromString(t, "application/xml");
  if (e.getElementsByTagName("parsererror").length) {
    throw new Error("The KML file could not be parsed as XML.");
  }
  let polys = [];
  let names = [];
  let i = Array.from(e.getElementsByTagName("Placemark"));
  for (let n of i) {
    let o = n.getElementsByTagName("name")[0]?.textContent ?? "";
    for (let l of Array.from(n.getElementsByTagName("Polygon"))) {
      let c = [];
      let s = (h) =>
        (h?.getElementsByTagName("coordinates")[0]?.textContent ?? "")
          .trim()
          .split(/\s+/)
          .map((g) => g.split(",").slice(0, 2).map(Number))
          .filter((g) => g.length === 2 && g.every(Number.isFinite));
      let d = s(l.getElementsByTagName("outerBoundaryIs")[0]);
      if (d.length >= 4) {
        c.push(d);
      }
      for (let h of Array.from(l.getElementsByTagName("innerBoundaryIs"))) {
        let u = s(h);
        if (u.length >= 4) {
          c.push(u);
        }
      }
      if (c.length) {
        polys.push(c);
        names.push(o);
      }
    }
  }
  return {
    polys,
    names,
  };
}

export function readBoundaryFile(t, e) {
  let a = [];
  let r = [];
  if (typeof e === "string" && (/\.kml$/i.test(t) || e.trimStart().startsWith("<"))) {
    let i = parseKml(e);
    a = i.polys;
    r = i.names;
  } else {
    let i = featuresOf(typeof e === "string" ? JSON.parse(e) : e);
    for (let n of i) {
      let o = polygonsOf(n.geometry);
      a.push(...o);
      let l = n.properties ?? {};
      let c = l.name ?? l.NAME ?? l.NAME_2 ?? l.district ?? l.DAERAH ?? "";
      if (c) {
        r.push(String(c));
      }
    }
  }
  if (!a.length) {
    throw new Error(
      "No Polygon or MultiPolygon geometry found. A boundary must be an area, not lines or points.",
    );
  }
  checkCoordinates(a);
  return {
    polygons: a,
    name: [...new Set(r)].join(", ") || t,
    featureCount: a.length,
  };
}

export function boundaryProperties(boundary) {
  return featuresOf(boundary)[0]?.properties ?? {};
}

export function readPopulationFile(name, e) {
  if (/\.csv$/i.test(name)) {
    let o = e.split(/\r?\n/).filter((h) => h.trim());
    let l = o[0].split(",").map((h) => h.trim());
    let c = l.findIndex((h) => /^(lon|lng|longitude|x)$/i.test(h));
    let s = l.findIndex((h) => /^(lat|latitude|y)$/i.test(h));
    if (c < 0 || s < 0) {
      throw new Error("CSV needs longitude and latitude columns (lon/lat).");
    }
    let rows = o
      .slice(1)
      .map((h) => {
        let u = h.split(",");
        let g = {};
        l.forEach((p, x) => (g[p] = u[x]));
        return {
          lon: Number(u[c]),
          lat: Number(u[s]),
          props: g,
        };
      })
      .filter((h) => Number.isFinite(h.lon) && Number.isFinite(h.lat));
    return {
      fields: l.filter((h, u) => u !== c && u !== s),
      rows,
      method: "CSV points (lon/lat columns)",
    };
  }
  let a = featuresOf(JSON.parse(e));
  let r = [];
  let i = false;
  for (let o of a) {
    let l = o.geometry;
    if (l) {
      if (l.type === "Point") {
        let [c, s] = l.coordinates;
        r.push({
          lon: c,
          lat: s,
          props: o.properties ?? {},
        });
      } else {
        let c = polygonsOf(l);
        if (!c.length) {
          continue;
        }
        let s = c[0];
        let d = 0;
        for (let g of c) {
          let p = g[0];
          let x = 0;
          for (let y = 0, m = p.length - 1; y < p.length; m = y++) {
            x += p[m][0] * p[y][1] - p[y][0] * p[m][1];
          }
          if (Math.abs(x) > d) {
            d = Math.abs(x);
            s = g;
          }
        }
        let [h, u] = ringCentroid(s[0]);
        r.push({
          lon: h,
          lat: u,
          props: o.properties ?? {},
        });
        i = true;
      }
    }
  }
  if (!r.length) {
    throw new Error("No Point or Polygon features found.");
  }
  return {
    fields: [...new Set(r.flatMap((o) => Object.keys(o.props)))].filter((o) =>
      r.some((l) => Number.isFinite(Number(l.props[o]))),
    ),
    rows: r,
    method: i
      ? "Polygon features represented by their area-weighted centroid, snapped to the nearest routable road (<= 1 km)"
      : "Point features snapped to the nearest routable road (<= 1 km)",
  };
}

export function readClosureCsv(name, e) {
  let notes = new Map();
  let wayIds = [];
  let i = (n) => {
    let o = String(n ?? "").match(/(\d{3,})/);
    if (o) {
      return Number(o[1]);
    }
    return null;
  };
  if (/\.csv$/i.test(name)) {
    let n = e.split(/\r?\n/).filter((c) => c.trim());
    let o = n[0].split(",").map((c) => c.trim().toLowerCase());
    let l = o.findIndex((c) => ["osm_way_id", "way_id", "@id", "osm_id"].includes(c));
    if (l < 0) {
      throw new Error("CSV needs an osm_way_id column.");
    }
    for (let c of n.slice(1)) {
      let s = c.split(",");
      let d = i(s[l]);
      if (d !== null) {
        wayIds.push(d);
        notes.set(d, {
          status: s[o.indexOf("status")],
          note: s[o.indexOf("note")],
          reportedBy: s[o.indexOf("reported_by")],
          reportedAt: s[o.indexOf("reported_at")],
        });
      }
    }
  } else {
    for (let n of featuresOf(JSON.parse(e))) {
      let o = n.properties ?? {};
      let l = i(o.osm_way_id ?? o["@id"] ?? o.id);
      if (l !== null) {
        wayIds.push(l);
        notes.set(l, {
          status: o.status,
          note: o.note,
          reportedBy: o.reported_by,
          reportedAt: o.reported_at,
        });
      }
    }
  }
  if (!wayIds.length) {
    throw new Error("No OSM way identifiers found.");
  }
  return {
    wayIds,
    notes,
  };
}
