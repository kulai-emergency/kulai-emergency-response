"""TomTom Traffic API client (server side only: the key is read from the environment and never leaves the server).

Requests are the same as the dashboard's own traffic server:
- Traffic Incident Details v5 for the Kulai box (timeValidityFilter=present): accidents, jams, closures, road works ...
- Traffic Flow Segment Data v4 (absolute, zoom 16) for one point: current and free-flow speed of the nearest road
- Calculate Route v1 (car, traffic=true) and raster flow tiles, on demand for the dashboard

Errors are classified so the worker can react: a refused key stops requests for 30 minutes and raises an alert,
HTTP 429 waits for Retry-After, network errors and 5xx answers are retried up to 3 times with back-off.
"""
from __future__ import annotations

import time
from urllib.parse import quote

import httpx

from . import logs

INCIDENT_FIELDS = (
    "{incidents{type,geometry{type,coordinates},properties{id,iconCategory,magnitudeOfDelay,events{description,code,iconCategory},"
    "startTime,endTime,from,to,length,delay,roadNumbers}}}"
)
ATTRIBUTION = "Traffic data © TomTom"
ICON_CATEGORY = {
    0: "Unknown", 1: "Accident", 2: "Fog", 3: "Dangerous conditions", 4: "Rain", 5: "Ice", 6: "Jam", 7: "Lane closed",
    8: "Road closed", 9: "Road works", 10: "Wind", 11: "Flooding", 14: "Broken down vehicle",
}
ICON_CATEGORY_MS = {
    0: "Tidak diketahui", 1: "Kemalangan", 2: "Kabus", 3: "Keadaan berbahaya", 4: "Hujan", 5: "Ais", 6: "Kesesakan", 7: "Lorong ditutup",
    8: "Jalan ditutup", 9: "Kerja jalan", 10: "Angin", 11: "Banjir", 14: "Kenderaan rosak",
}
MAGNITUDE = {0: "Unknown", 1: "Minor", 2: "Moderate", 3: "Major", 4: "Undefined"}
ROUTE_QUERY = "traffic=true&travelMode=car&routeType=fastest&maxAlternatives=2&computeTravelTimeFor=all&sectionType=traffic&routeRepresentation=polyline"


class ProviderError(Exception):
    """kind: key_refused | rate_limited | upstream_error | unreachable | bad_format"""

    def __init__(self, kind: str, message: str, status: int | None = None, retry_after_s: float | None = None):
        super().__init__(message)
        self.kind = kind
        self.status = status
        self.retry_after_s = retry_after_s


class TomTom:
    def __init__(self, key: str, base: str = "https://api.tomtom.com", timeout_s: float = 15.0, client: httpx.Client | None = None,
                 redact=lambda s: s, retries: int = 3, sleep=time.sleep):
        self.key = key
        self.base = base.rstrip("/")
        self.client = client or httpx.Client(timeout=timeout_s, headers={"Accept": "application/json", "User-Agent": "kulai-emergency-response/2"})
        self.redact = redact
        self.retries = retries
        self.sleep = sleep
        # called with the request path before each retry; returning False stops retrying (the worker counts every
        # retry against the monthly request budget, so retries can never exceed the limit)
        self.retry_guard = None

    def _url(self, path: str) -> str:
        return f"{self.base}{path}{'&' if '?' in path else '?'}key={quote(self.key, safe='')}"

    def get(self, path: str, as_json: bool = True):
        if not self.key:
            raise ProviderError("key_refused", "TOMTOM_API_KEY is not set on the server.")
        last: ProviderError | None = None
        for attempt in range(1, self.retries + 1):
            try:
                res = self.client.get(self._url(path))
            except httpx.TimeoutException:
                last = ProviderError("unreachable", "TomTom did not answer in time (timeout).")
            except httpx.HTTPError as e:
                last = ProviderError("unreachable", f"TomTom could not be reached ({self.redact(type(e).__name__)}).")
            else:
                if res.status_code in (401, 403):
                    raise ProviderError("key_refused", f"TomTom refused the API key (HTTP {res.status_code}): {self.redact(res.text[:160])}", res.status_code)
                if res.status_code == 429:
                    ra = res.headers.get("retry-after")
                    try:
                        ra_s = float(ra) if ra else None
                    except ValueError:
                        ra_s = None
                    raise ProviderError("rate_limited", "TomTom answered HTTP 429 (quota or rate limit reached).", 429, ra_s)
                if res.status_code >= 500:
                    last = ProviderError("upstream_error", f"TomTom answered HTTP {res.status_code}.", res.status_code)
                elif res.status_code >= 400:
                    raise ProviderError("upstream_error", f"TomTom answered HTTP {res.status_code}: {self.redact(res.text[:160])}", res.status_code)
                else:
                    if not as_json:
                        return res.content
                    try:
                        return res.json()
                    except ValueError:
                        raise ProviderError("bad_format", "TomTom's answer was not valid JSON.") from None
            if attempt < self.retries:
                if self.retry_guard is not None and not self.retry_guard(path):
                    break
                wait = (2, 5, 10)[min(attempt - 1, 2)]
                logs.warn("TomTom request failed; retrying", attempt=attempt, wait_s=wait, kind=last.kind, error=str(last))
                self.sleep(wait)
        raise last  # type: ignore[misc]

    # ------------------------------------------------------------------------------------------------ endpoints
    def incidents(self, bbox) -> list[dict]:
        """Incident Details v5 for a box [w, s, e, n]: GeoJSON features (Point and LineString only)."""
        b = ",".join(f"{v:g}" for v in bbox)
        body = self.get(f"/traffic/services/5/incidentDetails?bbox={b}&fields={quote(INCIDENT_FIELDS, safe='')}&language=en-GB&timeValidityFilter=present")
        if not isinstance(body, dict) or not isinstance(body.get("incidents"), list):
            raise ProviderError("bad_format", "TomTom's incident answer had no 'incidents' list.")
        return [
            {"type": "Feature", "geometry": i["geometry"], "properties": i.get("properties") or {}}
            for i in body["incidents"]
            if isinstance(i, dict) and isinstance(i.get("geometry"), dict) and i["geometry"].get("type") in ("Point", "LineString")
        ]

    def flow_segment(self, lat: float, lon: float) -> dict:
        """Flow Segment Data v4 (absolute, zoom 16): the road segment TomTom finds nearest to the point."""
        body = self.get(f"/traffic/services/4/flowSegmentData/absolute/16/json?point={lat:.6f},{lon:.6f}&unit=KMPH")
        f = body.get("flowSegmentData") if isinstance(body, dict) else None
        if not f:
            raise ProviderError("bad_format", "TomTom's flow answer had no 'flowSegmentData'.")
        coords = []
        for c in (f.get("coordinates") or {}).get("coordinate") or []:
            try:
                coords.append([float(c["longitude"]), float(c["latitude"])])
            except (KeyError, TypeError, ValueError):
                continue
        try:
            o = {
                "frc": f.get("frc"),
                "currentSpeed": float(f["currentSpeed"]),
                "freeFlowSpeed": float(f["freeFlowSpeed"]),
                "currentTravelTime": float(f.get("currentTravelTime", 0) or 0),
                "freeFlowTravelTime": float(f.get("freeFlowTravelTime", 0) or 0),
                "confidence": float(f.get("confidence", 0) or 0),
                "roadClosure": f.get("roadClosure") in (True, "true"),
                "coordinates": coords,
            }
        except (KeyError, TypeError, ValueError):
            raise ProviderError("bad_format", "TomTom's flow answer had no speeds.") from None
        return o

    def route(self, start, end) -> dict:
        loc = f"{start[0]:.6f},{start[1]:.6f}:{end[0]:.6f},{end[1]:.6f}"
        body = self.get(f"/routing/1/calculateRoute/{loc}/json?{ROUTE_QUERY}")
        if not isinstance(body, dict) or not isinstance(body.get("routes"), list):
            raise ProviderError("bad_format", "TomTom's route answer had no 'routes' list.")
        return body

    def flow_tile(self, z: int, x: int, y: int) -> bytes:
        return self.get(f"/traffic/map/4/tile/flow/relative0/{z}/{x}/{y}.png?tileSize=256", as_json=False)


def parse_incident(f: dict, i: int = 0) -> dict:
    """An incident feature as the fields the analysis, the database and the map use (values as TomTom reported them)."""
    p = f.get("properties") or {}
    try:
        cat = int(p.get("iconCategory") or 0)
    except (TypeError, ValueError):
        cat = 0
    try:
        mag = int(p.get("magnitudeOfDelay") or 0)
    except (TypeError, ValueError):
        mag = 0
    events = p.get("events") if isinstance(p.get("events"), list) else []
    road_numbers = [str(r) for r in p.get("roadNumbers") or []] if isinstance(p.get("roadNumbers"), list) else []
    frm, to = str(p.get("from") or ""), str(p.get("to") or "")
    road = ", ".join(x for x in ["/".join(road_numbers), f"{frm} to {to}" if frm and to else frm or to] if x)
    return {
        "id": str(p.get("id") or f"incident-{i}"),
        "category": cat,
        "categoryLabel": ICON_CATEGORY.get(cat, f"Category {cat}"),
        "magnitude": mag,
        "magnitudeLabel": MAGNITUDE.get(mag, "Unknown"),
        "description": "; ".join(str(e.get("description")) for e in events if isinstance(e, dict) and e.get("description")),
        "from": frm,
        "to": to,
        "roadNumbers": road_numbers,
        "road": road,
        "delayS": float(p["delay"]) if isinstance(p.get("delay"), (int, float)) else None,
        "lengthM": float(p["length"]) if isinstance(p.get("length"), (int, float)) else None,
        "startTime": p.get("startTime"),
        "endTime": p.get("endTime"),
        "geometry": f.get("geometry"),
    }


def route_features(body: dict) -> list[dict]:
    """TomTom routes as GeoJSON features with the fields the dashboard reads."""
    def num(v):
        try:
            return float(v)
        except (TypeError, ValueError):
            return None

    out = []
    for i, rt in enumerate(body.get("routes") or []):
        coords = []
        for leg in rt.get("legs") or []:
            for pt in leg.get("points") or []:
                try:
                    coords.append([float(pt["longitude"]), float(pt["latitude"])])
                except (KeyError, TypeError, ValueError):
                    continue
        s = rt.get("summary") or {}
        out.append({
            "type": "Feature",
            "geometry": {"type": "LineString", "coordinates": coords},
            "properties": {
                "index": i, "primary": i == 0,
                "lengthInMeters": num(s.get("lengthInMeters")), "travelTimeInSeconds": num(s.get("travelTimeInSeconds")),
                "trafficDelayInSeconds": num(s.get("trafficDelayInSeconds")), "noTrafficTravelTimeInSeconds": num(s.get("noTrafficTravelTimeInSeconds")),
                "historicTrafficTravelTimeInSeconds": num(s.get("historicTrafficTravelTimeInSeconds")),
                "liveTrafficIncidentsTravelTimeInSeconds": num(s.get("liveTrafficIncidentsTravelTimeInSeconds")),
                "departureTime": s.get("departureTime"), "arrivalTime": s.get("arrivalTime"),
                "trafficSections": [
                    {"startPointIndex": x.get("startPointIndex"), "endPointIndex": x.get("endPointIndex"), "simpleCategory": x.get("simpleCategory"),
                     "magnitudeOfDelay": x.get("magnitudeOfDelay"), "delayInSeconds": num(x.get("delayInSeconds")), "effectiveSpeedInKmh": num(x.get("effectiveSpeedInKmh"))}
                    for x in rt.get("sections") or [] if x.get("sectionType") == "TRAFFIC"
                ],
            },
        })
    return out
