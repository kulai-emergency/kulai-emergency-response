"""Optional public feeds from kulai_traffic_sources.json (same as the dashboard's own server):
- LLM road closures (Lembaga Lebuhraya Malaysia ArcGIS feature layer): shown as reported, records unverified;
- historical traffic incidents (GitHub CSV/JSON): history only, never live traffic.
"""
from __future__ import annotations

import json
import time
from pathlib import Path

import httpx

from .db import now_iso

LAT = ("lat", "latitude", "Latitude", "LAT", "Lat")
LON = ("lon", "lng", "long", "longitude", "Longitude", "LON", "Lon", "Lng")


def load_source_config(data_dir: Path) -> dict | None:
    try:
        return json.loads((data_dir / "kulai_traffic_sources.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def coords_of(geom, out=None):
    out = [] if out is None else out
    if not isinstance(geom, dict):
        return out
    if geom.get("type") == "GeometryCollection":
        for g in geom.get("geometries") or []:
            coords_of(g, out)
        return out

    def walk(c):
        if not isinstance(c, list):
            return
        if c and isinstance(c[0], (int, float)):
            out.append(c)
        else:
            for x in c:
                walk(x)

    walk(geom.get("coordinates"))
    return out


def in_bbox(lon, lat, b) -> bool:
    return b[0] <= lon <= b[2] and b[1] <= lat <= b[3]


def features_in_bbox(features, b):
    out = []
    for f in features:
        try:
            if any(in_bbox(float(c[0]), float(c[1]), b) for c in coords_of((f or {}).get("geometry"))):
                out.append(f)
        except (TypeError, ValueError, IndexError):
            continue
    return out


def to_point_features(data):
    if isinstance(data, dict) and data.get("type") == "FeatureCollection" and isinstance(data.get("features"), list):
        return {"format": "geojson", "features": [f for f in data["features"] if f and f.get("geometry")], "unparsed": 0}
    arr = data if isinstance(data, list) else None
    if arr is None and isinstance(data, dict):
        for v in data.values():
            if isinstance(v, list) and v and isinstance(v[0], dict):
                arr = v
                break
    if arr is None:
        return None

    def num(o, names):
        for k in names:
            v = o.get(k)
            if v in (None, ""):
                continue
            try:
                return float(v)
            except (TypeError, ValueError):
                continue
        return None

    feats, unparsed = [], 0
    for r in arr:
        if not isinstance(r, dict):
            unparsed += 1
            continue
        lat, lon = num(r, LAT), num(r, LON)
        for k in ("location", "position", "coords"):
            if (lat is None or lon is None) and isinstance(r.get(k), dict):
                lat, lon = num(r[k], LAT), num(r[k], LON)
        g = r.get("geometry")
        if (lat is None or lon is None) and isinstance(g, dict) and g.get("type") == "Point":
            try:
                lon, lat = float(g["coordinates"][0]), float(g["coordinates"][1])
            except (TypeError, ValueError, KeyError, IndexError):
                pass
        if lat is None or lon is None or abs(lat) > 90 or abs(lon) > 180:
            unparsed += 1
            continue
        feats.append({"type": "Feature", "geometry": {"type": "Point", "coordinates": [lon, lat]}, "properties": r})
    return {"format": "records", "features": feats, "unparsed": unparsed}


class Sources:
    def __init__(self, cfg: dict | None, bbox, client: httpx.Client | None = None):
        self.cfg = cfg or {}
        self.bbox = bbox
        self.client = client or httpx.Client(timeout=20, follow_redirects=True)
        self.cache: dict = {}

        def src(name):
            return next((s for s in self.cfg.get("sources", []) if s.get("name") == name), None)

        self.llm_url = (src("LLM road closures") or {}).get("url")
        self.hist_url = (src("Historical traffic incidents") or {}).get("url")
        self.hist_stamp = (src("Historical traffic incidents") or {}).get("source_timestamp")

    def _get(self, url):
        try:
            r = self.client.get(url, headers={"Accept": "application/json"})
        except httpx.HTTPError as e:
            return None, (502, "upstream_unreachable", f"The provider could not be reached ({type(e).__name__}).")
        if r.status_code != 200:
            return None, (502, "upstream_error", f"The provider answered HTTP {r.status_code}.")
        try:
            return r.json(), None
        except ValueError:
            return None, (502, "bad_format", "The provider's answer could not be read.")

    def llm(self):
        if not self.llm_url:
            return 503, {"error": "not_configured", "message": "No LLM road closure source in kulai_traffic_sources.json."}
        hit = self.cache.get("llm")
        if hit and time.time() - hit[0] < 300:
            return 200, {**hit[1], "cached": True}
        body, err = self._get(self.llm_url)
        if err:
            return err[0], {"error": err[1], "message": err[2], "retrievedAt": None}
        if not isinstance(body, dict) or body.get("type") != "FeatureCollection" or not isinstance(body.get("features"), list):
            return 502, {"error": "bad_format", "message": "The LLM feature layer did not answer with a GeoJSON FeatureCollection.", "retrievedAt": None}
        inside = features_in_bbox(body["features"], self.bbox)
        v = {"type": "FeatureCollection", "features": inside, "recordsTotal": len(body["features"]), "recordsInArea": len(inside), "retrievedAt": now_iso(),
             "bbox": list(self.bbox), "source": "Lembaga Lebuhraya Malaysia (LLM) ArcGIS feature layer Hosted/TMP_LLM/2", "url": self.llm_url,
             "note": "Records and update frequency unverified. Shown as reported; not applied to the analysis unless you add a record yourself."}
        self.cache["llm"] = (time.time(), v)
        return 200, {**v, "cached": False}

    def historical(self):
        if not self.hist_url:
            return 503, {"error": "not_configured", "message": "No historical incident source in kulai_traffic_sources.json."}
        hit = self.cache.get("hist")
        if hit and time.time() - hit[0] < 3600:
            return 200, {**hit[1], "cached": True}
        body, err = self._get(self.hist_url)
        if err:
            return err[0], {"error": err[1], "message": err[2], "retrievedAt": None}
        parsed = to_point_features(body)
        if not parsed:
            return 502, {"error": "bad_format", "message": "The historical incident file has no recognisable list of records.", "retrievedAt": None}
        inside = features_in_bbox(parsed["features"], self.bbox)
        stamp = None
        if isinstance(body, dict):
            for k in ("updated_at", "updatedAt", "last_updated", "lastUpdated", "generated_at", "generatedAt", "timestamp"):
                if isinstance(body.get(k), str):
                    stamp = body[k]
                    break
        v = {"type": "FeatureCollection", "features": inside, "recordsTotal": len(parsed["features"]) + parsed["unparsed"], "recordsInArea": len(inside),
             "recordsWithoutCoordinates": parsed["unparsed"], "format": parsed["format"], "retrievedAt": now_iso(), "bbox": list(self.bbox),
             "sourceTimestampInData": stamp, "sourceTimestampConfigured": self.hist_stamp, "source": "Historical traffic incidents (mfaizalzain/mygov on GitHub)",
             "url": self.hist_url, "note": "Historical records only: never live traffic."}
        self.cache["hist"] = (time.time(), v)
        return 200, {**v, "cached": False}
