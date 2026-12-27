"""Rule-based analysis of the stored TomTom data on the Kulai road network.

Produces: congestion at the monitoring points (free / moderate / heavy / severe / closed), incidents and the roads
they affect, emergency-corridor impacts, facility accessibility within a time threshold (normal vs now), emergency
routes from the nearest fire station, hospital or clinic and police station to the key places with alternatives,
an overall severity, the change since about 30 minutes before, and the alert conditions.

Every number comes from stored TomTom answers and the OSM road network. Incidents are labelled "reported by TomTom";
nothing here confirms an incident. Stale data never counts as current.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timezone

import numpy as np

from .db import now_iso, parse_iso
from .network import CATEGORIES, CATEGORY_LABEL, Network
from .tomtom import ICON_CATEGORY_MS, parse_incident

ROUTE_CATEGORIES = ("fire", "health", "police")


def r2(v):
    if v is None:
        return None
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return round(f, 2) if np.isfinite(f) else None


def age_min(iso: str | None, now: datetime) -> float | None:
    t = parse_iso(iso)
    return round((now - t).total_seconds() / 60, 1) if t else None


def congestion_class(ratio, closure: bool, s) -> str:
    """free (green) >= moderate_ratio; moderate (yellow); heavy (orange) < heavy_ratio; severe (red) < severe_ratio."""
    if closure:
        return "closed"
    if ratio is None:
        return "unknown"
    if ratio < s.severe_ratio:
        return "severe"
    if ratio < s.heavy_ratio:
        return "heavy"
    if ratio < s.moderate_ratio:
        return "moderate"
    return "free"


def incident_points(geom: dict) -> list:
    if not geom:
        return []
    if geom.get("type") == "Point":
        return [geom.get("coordinates")]
    if geom.get("type") == "LineString":
        return geom.get("coordinates") or []
    return []


def point_in_ring(x, y, ring) -> bool:
    inside = False
    j = len(ring) - 1
    for i in range(len(ring)):
        xi, yi = ring[i][0], ring[i][1]
        xj, yj = ring[j][0], ring[j][1]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / ((yj - yi) or 1e-12) + xi:
            inside = not inside
        j = i
    return inside


class Boundary:
    """Approximate district boundary (GADM 2017 file used by the dashboard; not an official boundary)."""

    def __init__(self, geojson: dict | None):
        self.polygons = []
        if geojson:
            geoms = [f.get("geometry") for f in geojson.get("features", [])] if geojson.get("type") == "FeatureCollection" else [geojson.get("geometry", geojson)]
            for g in geoms:
                if not g:
                    continue
                if g.get("type") == "Polygon":
                    self.polygons.append(g["coordinates"])
                elif g.get("type") == "MultiPolygon":
                    self.polygons.extend(g["coordinates"])

    def inside(self, lon, lat) -> bool:
        if not self.polygons:
            return True
        for poly in self.polygons:
            if point_in_ring(lon, lat, poly[0]) and not any(point_in_ring(lon, lat, h) for h in poly[1:]):
                return True
        return False


@dataclass
class Conditions:
    normal: object
    current: object
    flow_edges: dict = field(default_factory=dict)  # edge -> observation
    incident_edges: dict = field(default_factory=dict)  # incident id -> [edges]
    jam_edges: set = field(default_factory=set)
    closure_edges: set = field(default_factory=set)
    live_km: float = 0.0


def build_conditions(net: Network, flow: list[dict], incidents: list[dict], apply_jam_delays: bool = True) -> Conditions:
    """Two cost models: normal (TomTom free-flow speed where read, modelled elsewhere, no closures) and current
    (TomTom current speed where read, reported closures closed, optional jam delays). Jam rule: an incident with a
    reported delay D over length L and matched OSM length M adds D x min(1, M / L) seconds, spread evenly over the
    matched roads that have no live speed reading."""
    base_live, cur_live = {}, {}
    closed, restricted = set(), {}
    flow_edges, incident_edges, jam_edges, closure_edges = {}, {}, set(), set()
    for o in flow:
        es = net.match_line(o.get("coordinates") or [], directed=True)
        o["edges"] = es
        for e in es:
            flow_edges[e] = o
            if o["freeFlowSpeed"] and o["freeFlowSpeed"] > 0:
                base_live[e] = o["freeFlowSpeed"]
            if o["roadClosure"]:
                closed.add(e)
                closure_edges.add(e)
            elif o["currentSpeed"] and o["currentSpeed"] > 0:
                cur_live[e] = o["currentSpeed"]
    for inc in incidents:
        g = inc.get("geometry") or {}
        if g.get("type") == "LineString":
            es = net.match_line(g.get("coordinates") or [], directed=True)
        elif g.get("type") == "Point":
            c = g.get("coordinates") or [None, None]
            es = net.edges_near_point(c[0], c[1], 20) if c[0] is not None else []
        else:
            es = []
        incident_edges[inc["id"]] = es
        if inc["category"] == 8:
            for e in es:
                closed.add(e)
                closure_edges.add(e)
    if apply_jam_delays:
        for inc in incidents:
            if inc["category"] == 8 or not (inc.get("delayS") or 0) > 0:
                continue
            es = [e for e in incident_edges.get(inc["id"], []) if e not in flow_edges and e not in closed]
            if not es:
                continue
            M = float(sum(net.elen[e] for e in es))
            T0 = float(sum(net.base.raw_time[e] for e in es))
            if M <= 0 or T0 <= 0:
                continue
            D = inc["delayS"] * (min(1.0, M / inc["lengthM"]) if inc.get("lengthM") else 1.0)
            f = max(0.05, T0 / (T0 + D))
            for e in es:
                restricted[e] = min(restricted.get(e, 1.0), f)
                jam_edges.add(e)
    normal = net.model(live_speed=base_live)
    current = net.model(live_speed=cur_live, closed=closed, restricted=restricted)
    live_km = float(sum(net.elen[e] for e in flow_edges) / 1000)
    return Conditions(normal, current, flow_edges, incident_edges, jam_edges, closure_edges, live_km)


def _quantile(arr, q):
    if not len(arr):
        return None
    s = np.sort(np.asarray(arr))
    return float(s[min(len(s) - 1, int(q * (len(s) - 1)))])


def access_by_time(net: Network, cond: Conditions, category: str, minutes: float) -> dict:
    facs = net.facilities_of(category)
    T = minutes * 60
    if not facs:
        return {"category": category, "label": CATEGORY_LABEL[category], "facilities": 0, "minutes": minutes}
    locs = net.locs_of(facs)
    b, *_ = net.search(cond.normal, locs)
    d, *_ = net.search(cond.current, locs)
    mask = net.node_in_area & np.isfinite(b)
    considered = int(mask.sum())
    in_b = mask & (b <= T)
    in_d = mask & (d <= T)
    lost = int((in_b & ~in_d).sum())
    disconnected = int((mask & ~np.isfinite(d)).sum())
    both = in_b & np.isfinite(d)
    dl = d[both] - b[both]
    base_within = int(in_b.sum())
    return {
        "category": category, "label": CATEGORY_LABEL[category], "facilities": len(facs), "minutes": minutes,
        "nodesConsidered": considered, "normalWithin": base_within, "currentWithin": int(in_d.sum()), "lost": lost,
        "lostPct": round(100 * lost / base_within, 2) if base_within else 0.0, "disconnected": disconnected,
        "meanDelayMin": round(float(dl.mean()) / 60, 2) if len(dl) else None,
        "p90DelayMin": round(_quantile(dl, 0.9) / 60, 2) if len(dl) else None,
        "maxDelayMin": round(float(dl.max()) / 60, 2) if len(dl) else None,
    }


def affected_corridors(net: Network, cond: Conditions, min_nodes: int, heavy_ratio: float) -> list[dict]:
    groups: dict = {}

    def add(e, reason, ratio=None):
        if net.importance[e] < min_nodes:
            return
        road = net.edge_label(e)
        g = groups.setdefault(road, {"road": road, "reasons": set(), "edges": 0, "lengthKm": 0.0, "maxDependentNodes": 0, "worstRatio": None})
        g["reasons"].add(reason)
        g["edges"] += 1
        g["lengthKm"] += net.elen[e] / 1000
        g["maxDependentNodes"] = max(g["maxDependentNodes"], int(net.importance[e]))
        if ratio is not None:
            g["worstRatio"] = ratio if g["worstRatio"] is None else min(g["worstRatio"], ratio)

    for e in cond.closure_edges:
        add(e, "closed")
    for e in cond.jam_edges:
        add(e, "jam reported")
    for e, o in cond.flow_edges.items():
        if o["roadClosure"] or not (o["freeFlowSpeed"] or 0) > 0:
            continue
        r = o["currentSpeed"] / o["freeFlowSpeed"]
        if r < heavy_ratio:
            add(e, "slow (live speed)", round(r, 2))
    out = [{**g, "reasons": sorted(g["reasons"]), "lengthKm": round(g["lengthKm"], 2)} for g in groups.values()]
    return sorted(out, key=lambda g: -g["maxDependentNodes"])


def describe_route(net: Network, cond: Conditions, r, facs: list[dict], option: int, flow_by_edge: dict, s) -> dict:
    fac = facs[r.source_index] if 0 <= r.source_index < len(facs) else None
    normal_s = live_len = jam_len = 0.0
    edges = set()
    for e, t0, t1 in r.pieces:
        f = abs(t1 - t0)
        normal_s += f * cond.normal.raw_time[e]
        if cond.current.speed_source[e] == 2:
            live_len += f * net.elen[e]
        if e in cond.jam_edges:
            jam_len += f * net.elen[e]
        edges.add(e)
    incidents_on = sorted(i for i, es in cond.incident_edges.items() if any(e in edges for e in es))
    slow = sorted({o["pointId"] for e, o in flow_by_edge.items() if e in edges and congestion_class(o.get("ratio"), o["roadClosure"], s) in ("severe", "heavy", "closed")})
    path = [[round(x, 5), round(y, 5)] for k, (x, y) in enumerate(r.coords) if k % 4 == 0 or k == len(r.coords) - 1]
    return {
        "option": option,
        "from": {"id": fac["id"], "name": fac["name"], "category": fac["category"]} if fac else None,
        "via": net.via_name(r),
        "lengthKm": round(r.length_m / 1000, 2),
        "etaMinNow": round(r.time_s / 60, 1),
        "etaMinNormalSameRoute": round(normal_s / 60, 1),
        "liveSpeedShare": round(live_len / r.length_m, 2) if r.length_m else 0.0,
        "jamDelayShare": round(jam_len / r.length_m, 2) if r.length_m else 0.0,
        "incidentIdsOnRoute": incidents_on,
        "slowPointsOnRoute": slow,
        "path": path,
    }


def emergency_routes(net: Network, cond: Conditions, lon: float, lat: float, category: str, s, flow_by_edge: dict | None = None, facility_id: str | None = None) -> dict:
    """Up to three routes from the nearest facility of a category (or one facility) to a point, under current
    conditions, with the normal best time for comparison."""
    facs = [f for f in net.facilities_of("all") if f["id"] == facility_id] if facility_id else net.facilities_of(category)
    if not facs:
        return {"ok": False, "message": f"No facility with id {facility_id}." if facility_id else "No facility of this category."}
    dest = net.snap(lon, lat, 1500)
    if not dest:
        return {"ok": False, "message": "The point is more than 1.5 km from the Kulai road network."}
    locs = net.locs_of(facs)
    opts = [r for r in net.route_options(cond.current, locs, (dest[0], dest[1])) if r.ok]
    normal_best = net.route(cond.normal, locs, (dest[0], dest[1]))
    if not opts:
        return {"ok": False, "message": "No passable route under current conditions (reported closures may cut the point off).",
                "normalBestEtaMin": round(normal_best.time_s / 60, 1) if normal_best.ok else None}
    fb = flow_by_edge if flow_by_edge is not None else cond.flow_edges
    routes = [describe_route(net, cond, r, facs, i + 1, fb, s) for i, r in enumerate(opts)]
    nb = round(normal_best.time_s / 60, 1) if normal_best.ok else None
    best = routes[0]
    delay = round(best["etaMinNow"] - nb, 1) if nb is not None else None
    normal_via = net.via_name(normal_best) if normal_best.ok else None
    return {
        "ok": True,
        "destination": {"lon": lon, "lat": lat, "snappedRoad": net.edge_label(dest[0]), "snapDistanceM": round(dest[2])},
        "category": category, "categoryLabel": CATEGORY_LABEL.get(category, category),
        "normalBestEtaMin": nb, "normalBestVia": normal_via,
        "normalBestFrom": ({"id": facs[normal_best.source_index]["id"], "name": facs[normal_best.source_index]["name"]} if normal_best.ok and normal_best.source_index >= 0 else None),
        "delayMin": delay,
        "affected": bool(delay is not None and delay >= s.route_delay_alert_min) or bool(best["incidentIdsOnRoute"]) or bool(best["slowPointsOnRoute"]),
        "routes": routes,
    }


def place_routes(net: Network, cond: Conditions, s, flow_by_edge: dict) -> list[dict]:
    out = []
    for p in net.places:
        entry = {"place": p["id"], "name": p["name"], "lon": p["lon"], "lat": p["lat"], "byCategory": {}}
        for c in ROUTE_CATEGORIES:
            entry["byCategory"][c] = emergency_routes(net, cond, p["lon"], p["lat"], c, s, flow_by_edge)
        out.append(entry)
    return out


def stale_limits(s, effective: dict | None = None) -> tuple[float, float]:
    """Minutes after which incidents / a speed reading no longer count as current: 3 collection intervals (at least
    15 min), or 2 paced intervals + 2 min when the worker is paced to the monthly limits."""
    effective = effective or {}
    base = max(15.0, 3 * s.interval_s / 60)
    return (max(base, 2 * (effective.get("incidentsS") or 0) / 60 + 2), max(base, 2 * (effective.get("flowS") or 0) / 60 + 2))


def current_inputs(s, incidents_snapshot: dict | None, flow_rows: list[dict], effective: dict | None, now: datetime) -> dict:
    """The stored data that is still current at `now`. Every speed reading is judged by its own age, so one failing
    monitoring point never keeps an old reading in use; incidents are judged by the age of the last TomTom answer."""
    inc_limit, flow_limit = stale_limits(s, effective)
    inc_at = (incidents_snapshot or {}).get("retrieved_at")
    a_inc = age_min(inc_at, now)
    inc_stale = a_inc is None or a_inc > inc_limit
    flow = flow_obs_from_rows(flow_rows)
    fresh = [o for o in flow if (age_min(o["retrievedAt"], now) if o["retrievedAt"] else None) is not None and age_min(o["retrievedAt"], now) <= flow_limit]
    flow_at = max((o["retrievedAt"] for o in flow), default=None)
    features = [] if inc_stale else (((incidents_snapshot or {}).get("data") or {}).get("features") or [])
    return {
        "incAt": inc_at, "flowAt": flow_at, "ageInc": a_inc, "ageFlow": age_min(flow_at, now),
        "incStale": inc_stale, "flowStale": not fresh, "features": features, "flow": fresh, "allFlow": flow,
        "outdatedPoints": len(flow) - len(fresh), "limits": {"incidentsMin": round(inc_limit, 1), "flowMin": round(flow_limit, 1)},
    }


def flow_obs_from_rows(rows: list[dict]) -> list[dict]:
    out = []
    for r in rows:
        ff = r.get("free_flow_speed")
        ratio = 0.0 if r.get("road_closure") else (r["current_speed"] / ff if ff and ff > 0 else None)
        out.append({
            "pointId": r["point_id"], "rank": r.get("rank"), "kind": r.get("kind"), "place": r.get("place"), "placeName": r.get("place_name"),
            "road": r.get("road"), "highway": r.get("highway"), "lon": r.get("lon"), "lat": r.get("lat"), "importance": r.get("importance") or 0,
            "retrievedAt": r["retrieved_at"], "currentSpeed": r["current_speed"], "freeFlowSpeed": ff,
            "currentTravelTime": r.get("current_tt"), "freeFlowTravelTime": r.get("free_flow_tt"), "confidence": r.get("confidence") or 0.0,
            "roadClosure": bool(r.get("road_closure")), "frc": r.get("frc"), "coordinates": r.get("segment") or [], "ratio": ratio,
        })
    return out


def analyse(net: Network, boundary: Boundary, s, incidents_snapshot: dict | None, flow_rows: list[dict], prev: dict | None = None,
            effective: dict | None = None, now: datetime | None = None) -> tuple[dict, Conditions]:
    now = now or datetime.now(timezone.utc)
    # stale data never counts as current (see current_inputs): old incidents and old speed readings are left out
    cur = current_inputs(s, incidents_snapshot, flow_rows, effective, now)
    inc_at, flow_at, a_inc, a_flow = cur["incAt"], cur["flowAt"], cur["ageInc"], cur["ageFlow"]
    inc_stale, flow_stale = cur["incStale"], cur["flowStale"]
    use_inc = []
    for i, f in enumerate(cur["features"]):
        p = parse_incident(f, i)
        p["inside"] = any(boundary.inside(c[0], c[1]) for c in incident_points(p["geometry"]) if c and len(c) >= 2)
        use_inc.append(p)
    use_flow = cur["flow"]

    cond = build_conditions(net, use_flow, use_inc, s.apply_jam_delays)
    imp = net.importance

    def on_corridor(edges):
        return int(max((imp[e] for e in edges), default=0))

    # incidents (reported by TomTom)
    inside = [i for i in use_inc if i["inside"]]
    by_cat: dict = {}
    for i in inside:
        by_cat[i["categoryLabel"]] = by_cat.get(i["categoryLabel"], 0) + 1
    inc_list = []
    for i in inside:
        es = cond.incident_edges.get(i["id"], [])
        roads = sorted({net.edge_label(e) for e in es})
        g = i["geometry"] or {}
        inc_list.append({
            "id": i["id"], "category": i["category"], "categoryLabel": i["categoryLabel"], "magnitude": i["magnitude"], "magnitudeLabel": i["magnitudeLabel"],
            "delayMin": r2(i["delayS"] / 60) if i["delayS"] is not None else None, "lengthKm": r2(i["lengthM"] / 1000) if i["lengthM"] is not None else None,
            "road": i["road"] or None, "from": i["from"] or None, "to": i["to"] or None, "roadNumbers": i["roadNumbers"], "description": i["description"] or None,
            "osmRoads": roads[:6], "matchedToOsm": bool(es), "corridorDependentNodes": on_corridor(es),
            "startTime": i["startTime"], "endTime": i["endTime"], "geometryType": g.get("type"),
            "at": g.get("coordinates") if g.get("type") == "Point" else (g.get("coordinates") or [None])[0],
            "status": "reported by TomTom",
        })
    inc_list.sort(key=lambda x: (-(5 if x["category"] == 8 else x["magnitude"]), -(x["delayMin"] or 0)))

    # flow at the monitoring points
    pts = []
    for o in use_flow:
        ratio = o["ratio"]
        cls = congestion_class(ratio, o["roadClosure"], s)
        pts.append({
            "pointId": o["pointId"], "rank": o["rank"], "kind": o["kind"], "place": o["place"], "placeName": o["placeName"], "road": o["road"], "highway": o["highway"],
            "currentKmh": r2(o["currentSpeed"]), "freeFlowKmh": r2(o["freeFlowSpeed"]), "ratio": r2(ratio), "confidence": r2(o["confidence"]),
            "class": cls, "reliable": (o["confidence"] or 0) >= s.min_confidence, "matchedEdges": len(o.get("edges") or []),
            "corridorDependentNodes": on_corridor(o.get("edges") or []), "retrievedAt": o["retrievedAt"], "lon": o["lon"], "lat": o["lat"],
        })
    reliable = [p for p in pts if p["reliable"] and p["ratio"] is not None]
    mean_ratio = sum(p["ratio"] for p in reliable) / len(reliable) if reliable else None

    access = [a for a in (access_by_time(net, cond, c, s.access_minutes) for c in CATEGORIES) if a["facilities"] > 0]
    corridors = affected_corridors(net, cond, s.corridor_min_nodes, s.heavy_ratio)[:12]
    max_lost = max((a.get("lostPct") or 0 for a in access), default=0)
    flow_by_edge = {e: o for e, o in cond.flow_edges.items()}
    routes = place_routes(net, cond, s, flow_by_edge) if not (inc_stale and flow_stale) else []

    severe_pts = [p for p in pts if p["reliable"] and p["class"] in ("severe", "closed")]
    heavy_pts = [p for p in pts if p["reliable"] and p["class"] == "heavy"]
    closures_on_corridor = [i for i in inc_list if i["category"] == 8 and i["corridorDependentNodes"] >= s.corridor_min_nodes]
    major_jams = [i for i in inc_list if i["category"] == 6 and i["magnitude"] >= s.jam_magnitude_alert]
    route_delayed = [(p["name"], c, r) for p in routes for c, r in p["byCategory"].items() if r.get("ok") and (r.get("delayMin") or 0) >= s.route_delay_alert_min]
    route_cut = [(p["name"], c, r) for p in routes for c, r in p["byCategory"].items() if not r.get("ok") and r.get("normalBestEtaMin") is not None]
    if inc_stale and flow_stale:
        severity = "unknown"
    elif max_lost >= s.access_critical_pct or route_cut:
        severity = "critical"
    elif max_lost >= s.access_warn_pct or closures_on_corridor or major_jams or route_delayed or any(p["corridorDependentNodes"] >= s.corridor_min_nodes for p in severe_pts):
        severity = "severe"
    elif severe_pts or heavy_pts or any(i["category"] in (6, 8) for i in inc_list):
        severity = "moderate"
    else:
        severity = "normal"

    snap = {
        "at": now_iso(now),
        "dataAt": {"incidents": inc_at, "flow": flow_at},
        "ageMin": {"incidents": a_inc, "flow": a_flow},
        "stale": {"incidents": inc_stale, "flow": flow_stale},
        "staleAfterMin": cur["limits"],
        "severity": severity,
        "incidents": {
            "total": len(use_inc), "insideBoundary": len(inside), "closures": sum(1 for i in inside if i["category"] == 8),
            "accidents": sum(1 for i in inside if i["category"] == 1), "jams": sum(1 for i in inside if i["category"] == 6),
            "majorJams": len(major_jams), "byCategory": by_cat, "list": inc_list[:40],
        },
        "flow": {
            "points": len(pts), "reliablePoints": len(reliable), "meanRatio": r2(mean_ratio), "liveRoadKm": r2(cond.live_km),
            "severe": len(severe_pts), "heavy": len(heavy_pts), "closed": sum(1 for p in pts if p["class"] == "closed"),
            "moderate": sum(1 for p in pts if p["reliable"] and p["class"] == "moderate"), "outdatedPoints": cur["outdatedPoints"], "list": pts,
        },
        "access": {"minutes": s.access_minutes, "categories": access},
        "corridors": corridors,
        "routes": routes,
        "thresholds": {
            "severeRatio": s.severe_ratio, "heavyRatio": s.heavy_ratio, "moderateRatio": s.moderate_ratio, "minConfidence": s.min_confidence,
            "accessMinutes": s.access_minutes, "accessLossWarnPct": s.access_warn_pct, "accessLossCriticalPct": s.access_critical_pct,
            "corridorMinNodes": s.corridor_min_nodes, "jamMagnitudeAlert": s.jam_magnitude_alert, "applyJamDelays": s.apply_jam_delays,
            "routeDelayAlertMin": s.route_delay_alert_min,
        },
        "coverage": (
            f"Live speeds only at {len(pts)} monitoring point(s) ({r2(cond.live_km) or 0} km of road matched); other roads use modelled speeds "
            "(OSM maxspeed or road-class speed). Incidents are those TomTom reported for an approximate box around Kulai; counts are for "
            "incidents inside the approximate district boundary (GADM 2017, not an official boundary). No report from TomTom does not prove "
            "there is no incident. Route times are modelled car travel times, not verified emergency-vehicle times."
        ),
    }
    if prev:
        prev_lost = max((a.get("lostPct") or 0 for a in (prev.get("access") or {}).get("categories", [])), default=0)
        pm = (prev.get("flow") or {}).get("meanRatio")
        snap["change"] = {
            "since": prev.get("at"),
            "meanRatio": r2(mean_ratio - pm) if mean_ratio is not None and pm is not None else None,
            "severePoints": len(severe_pts) - ((prev.get("flow") or {}).get("severe") or 0),
            "jams": snap["incidents"]["jams"] - ((prev.get("incidents") or {}).get("jams") or 0),
            "closures": snap["incidents"]["closures"] - ((prev.get("incidents") or {}).get("closures") or 0),
            "maxAccessLostPct": r2(max_lost - prev_lost),
            "prevSeverity": prev.get("severity"),
        }
    return snap, cond


def summary_of(snap: dict) -> dict:
    """Compact form kept for the history (no geometry, no route paths)."""
    return {
        "at": snap["at"], "severity": snap["severity"], "dataAt": snap["dataAt"], "stale": snap["stale"],
        "incidents": {k: v for k, v in snap["incidents"].items() if k != "list"},
        "flow": {**{k: v for k, v in snap["flow"].items() if k != "list"},
                 "list": [{k: p[k] for k in ("pointId", "road", "class", "ratio", "currentKmh", "freeFlowKmh", "reliable", "corridorDependentNodes", "retrievedAt")} for p in snap["flow"]["list"]]},
        "access": snap["access"],
        "routes": [{"place": p["place"], "byCategory": {c: {"ok": r.get("ok"), "delayMin": r.get("delayMin"), "etaMinNow": (r.get("routes") or [{}])[0].get("etaMinNow") if r.get("ok") else None, "normalBestEtaMin": r.get("normalBestEtaMin")} for c, r in p["byCategory"].items()}} for p in snap.get("routes", [])],
        "change": snap.get("change"),
    }


# ------------------------------------------------------------------------------------------------ alert rules
CAT_MS = {"fire": "balai bomba", "health": "hospital dan klinik", "police": "balai polis", "apm": "APM (Angkatan Pertahanan Awam)"}
CAT_EN = {"fire": "fire station", "health": "hospital or clinic", "police": "police station", "apm": "civil defence (APM)"}
MAG_MS = {"Minor": "kecil", "Moderate": "sederhana", "Major": "teruk", "Undefined": "tidak ditentukan", "Unknown": "tidak diketahui"}
TXT = {
    "ms": {
        "closure": lambda road: f"Jalan ditutup di laluan kecemasan: {road}",
        "accident": lambda road: f"Kemalangan dilaporkan di laluan kecemasan: {road}",
        "jam": lambda road: f"Kesesakan teruk dilaporkan: {road}",
        "slow": lambda road: f"Kelajuan sangat perlahan di laluan kecemasan: {road}",
        "access": lambda label, m: f"Akses kecemasan berkurang ({label}, {m:g} minit)",
        "route": lambda place, cat: f"Laluan kecemasan ke {place} lebih lambat ({CAT_MS.get(cat, cat)})",
        "route_cut": lambda place, cat: f"Tiada laluan boleh dilalui ke {place} ({CAT_MS.get(cat, cat)})",
        "deterioration": "Keadaan trafik semakin teruk",
        "unnamed": "jalan tanpa nama",
    },
    "en": {
        "closure": lambda road: f"Road closed on an emergency corridor: {road}",
        "accident": lambda road: f"Accident reported on an emergency corridor: {road}",
        "jam": lambda road: f"Severe congestion reported: {road}",
        "slow": lambda road: f"Very slow traffic on an emergency corridor: {road}",
        "access": lambda label, m: f"Emergency access reduced ({label}, {m:g} min)",
        "route": lambda place, cat: f"Emergency route to {place} is slower ({CAT_EN.get(cat, cat)})",
        "route_cut": lambda place, cat: f"No passable route to {place} ({CAT_EN.get(cat, cat)})",
        "deterioration": "Traffic conditions are getting worse",
        "unnamed": "unnamed road",
    },
}


def alert_candidates(snap: dict, prev: dict | None, s) -> list[dict]:
    """Alert conditions in a snapshot: [{key, kind, level, title, message, data}]. One key per condition, so the
    same incident or road never opens a second alert while the first is open."""
    L = TXT[s.language]
    ms = s.language == "ms"
    out = []
    for i in snap["incidents"]["list"]:
        road = i["road"] or (i["osmRoads"][0] if i["osmRoads"] else L["unnamed"])
        on_corr = i["corridorDependentNodes"] >= s.corridor_min_nodes
        desc = f" ({i['description']})" if i["description"] else ""
        if i["category"] == 8 and on_corr:
            out.append({"key": f"closure:{i['id']}", "kind": "closure", "level": "warning", "title": L["closure"](road), "data": i,
                        "message": (f"TomTom melaporkan jalan ditutup{desc}. Laluan terpantas dari fasiliti kecemasan ke {i['corridorDependentNodes']} nod jalan melalui bahagian ini."
                                    if ms else f"TomTom reports a road closure{desc}. The fastest route from an emergency facility to {i['corridorDependentNodes']} road nodes uses this stretch.")})
        if i["category"] == 1 and on_corr:
            out.append({"key": f"accident:{i['id']}", "kind": "accident", "level": "warning", "title": L["accident"](road), "data": i,
                        "message": (f"TomTom melaporkan kemalangan{desc} (belum disahkan oleh pihak berkuasa)."
                                    if ms else f"TomTom reports an accident{desc} (reported by TomTom, not confirmed by the authorities).")})
        if i["category"] == 6 and i["magnitude"] >= s.jam_magnitude_alert:
            extra = "; di laluan kecemasan utama" if ms and on_corr else "; on a main emergency corridor" if on_corr else ""
            out.append({"key": f"jam:{i['id']}", "kind": "jam", "level": "warning", "title": L["jam"](road), "data": i,
                        "message": (f"Kesesakan {MAG_MS.get(i['magnitudeLabel'], i['magnitudeLabel'])}" + (f", kelewatan {i['delayMin']} minit" if i["delayMin"] else "") + (f", sepanjang {i['lengthKm']} km" if i["lengthKm"] else "") + extra + "."
                                    if ms else f"{i['magnitudeLabel']} jam" + (f", {i['delayMin']} min delay" if i["delayMin"] else "") + (f", {i['lengthKm']} km long" if i["lengthKm"] else "") + extra + ".")})
    prev_severe = {p["pointId"] for p in ((prev or {}).get("flow") or {}).get("list", []) if p.get("reliable") and p.get("class") in ("severe", "closed")}
    slow = [p for p in snap["flow"]["list"] if p["reliable"] and p["class"] in ("severe", "closed") and p["corridorDependentNodes"] >= s.corridor_min_nodes and p["pointId"] in prev_severe]
    if slow:
        roads = sorted({p["road"] for p in slow})
        lines = [
            (f"• {p['road']}: " + ("ditutup" if p["class"] == "closed" else f"{p['currentKmh']} km/j berbanding {p['freeFlowKmh']} km/j biasa ({round((p['ratio'] or 0) * 100)}%)"))
            if ms else (f"• {p['road']}: " + ("closed" if p["class"] == "closed" else f"{p['currentKmh']} km/h against {p['freeFlowKmh']} km/h free-flow ({round((p['ratio'] or 0) * 100)}%)"))
            for p in slow[:8]
        ]
        head = (f"Bawah {round(s.severe_ratio * 100)}% kelajuan bebas pada dua bacaan berturut-turut (keyakinan TomTom ≥ {s.min_confidence}):\n"
                if ms else f"Below {round(s.severe_ratio * 100)}% of free-flow speed in two readings in a row (TomTom confidence ≥ {s.min_confidence}):\n")
        out.append({"key": "slow", "kind": "slow", "level": "warning", "title": L["slow"](roads[0] if len(roads) == 1 else (f"{len(roads)} jalan" if ms else f"{len(roads)} roads")),
                    "message": head + "\n".join(lines), "data": {"points": slow}})
    for a in snap["access"]["categories"]:
        if not (a.get("lostPct") or 0) >= s.access_warn_pct:
            continue
        out.append({"key": f"access:{a['category']}", "kind": "access", "level": "critical" if a["lostPct"] >= s.access_critical_pct else "warning",
                    "title": L["access"](CAT_MS.get(a["category"], a["label"]) if ms else a["label"], a["minutes"]), "data": a,
                    "message": (f"{a['lostPct']}% nod jalan yang biasanya dalam {a['minutes']:g} minit dari {CAT_MS.get(a['category'], a['label'].lower())} kini di luar {a['minutes']:g} minit ({a['lost']} daripada {a['normalWithin']}). Purata kelewatan {a['meanDelayMin'] if a['meanDelayMin'] is not None else '-'} minit."
                                if ms else f"{a['lostPct']}% of road nodes normally within {a['minutes']:g} min of {a['label'].lower()} are now outside {a['minutes']:g} min ({a['lost']} of {a['normalWithin']}). Mean delay {a['meanDelayMin'] if a['meanDelayMin'] is not None else '-'} min.")})
    for p in snap.get("routes", []):
        for c, r in p["byCategory"].items():
            if r.get("ok") and (r.get("delayMin") or 0) >= s.route_delay_alert_min:
                best = r["routes"][0]
                alt = r["routes"][1] if len(r["routes"]) > 1 else None
                msg = (f"Laluan terpantas kini {best['etaMinNow']} minit melalui {best['via'] or 'jalan tempatan'} (biasanya {r['normalBestEtaMin']} minit)." + (f" Alternatif: {alt['via'] or 'jalan tempatan'}, {alt['etaMinNow']} minit." if alt else "")
                       if ms else f"Fastest route now {best['etaMinNow']} min via {best['via'] or 'local roads'} (normally {r['normalBestEtaMin']} min)." + (f" Alternative: via {alt['via'] or 'local roads'}, {alt['etaMinNow']} min." if alt else ""))
                out.append({"key": f"route:{p['place']}:{c}", "kind": "route", "level": "warning", "title": L["route"](p["name"], c), "message": msg,
                            "data": {"place": p["place"], "category": c, "delayMin": r["delayMin"], "best": {k: best[k] for k in ("etaMinNow", "via", "from")}}})
            elif not r.get("ok") and r.get("normalBestEtaMin") is not None:
                out.append({"key": f"route:{p['place']}:{c}", "kind": "route", "level": "critical", "title": L["route_cut"](p["name"], c),
                            "message": r.get("message", ""), "data": {"place": p["place"], "category": c}})
    ch = snap.get("change")
    if ch and ch.get("meanRatio") is not None and ch["meanRatio"] <= -s.deterioration_drop:
        out.append({"key": "deterioration", "kind": "deterioration", "level": "warning", "title": L["deterioration"], "data": ch,
                    "message": (f"Purata nisbah kelajuan di titik pemantauan turun {abs(ch['meanRatio'])} sejak {ch['since']} (kini {snap['flow']['meanRatio']})."
                                if ms else f"Mean speed ratio at the monitoring points fell by {abs(ch['meanRatio'])} since {ch['since']} (now {snap['flow']['meanRatio']}).")})
    return out


def category_label_ms(cat: int) -> str:
    return ICON_CATEGORY_MS.get(cat, f"Kategori {cat}")
