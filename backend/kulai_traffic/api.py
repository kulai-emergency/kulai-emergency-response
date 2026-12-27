"""FastAPI backend for the Kulai Emergency Response website (Render Web Service).

The website (GitHub Pages) talks only to this API; the TomTom key stays here. Live traffic is read from the database
the background worker fills, so pages show data the moment they open and no visitor ever enters a key.

  GET  /api/traffic/status        configuration and worker health (never a key); the dashboard detects cloud mode here
  GET  /api/traffic/incidents     latest stored TomTom incidents (GeoJSON)
  GET  /api/traffic/speeds        latest stored live speeds at the monitoring points (GeoJSON lines)
  GET  /api/traffic/summary       latest analysis: severity, congestion, incidents, accessibility, corridors, routes
  GET  /api/traffic/history       analysis and speed history (?hours=24&point=ID)
  GET  /api/emergency-routes      routes from the nearest facility to a point under current conditions (?lat&lon&category)
  GET  /api/alerts                open and recent alerts
  GET  /api/reports/latest        latest rule-based and AI situation reports
  GET  /api/traffic/flow|route|tiles   on-demand TomTom requests for the dashboard (monthly and daily limits)
  GET  /api/sources/llm-closures|historical-incidents   optional public feeds
  *    /api/signals...            emergency signals (same as the dashboard's own server)
  GET  /healthz                   health for Render and uptime monitors

    uvicorn kulai_traffic.api:app --host 0.0.0.0 --port $PORT
"""
from __future__ import annotations

import asyncio
import json
import math
import re
import threading
import time
from collections import OrderedDict
from contextlib import asynccontextmanager
from datetime import datetime, timezone

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response, StreamingResponse

from . import __version__, logs
from .alerts import Alerts
from .analysis import Boundary, build_conditions, current_inputs, emergency_routes, flow_obs_from_rows, parse_incident
from .config import Settings, is_real_tomtom, load_settings
from .db import Store, day_key, month_key, now_iso, parse_iso
from .network import CATEGORY_LABEL, load_network
from .signals import SIGNAL_STATUSES, SignalHub
from .sources import Sources, load_source_config
from .telegram import Telegram
from .tomtom import ATTRIBUTION, ProviderError, TomTom, route_features

LATLON = re.compile(r"^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$")


def parse_latlon(v):
    m = LATLON.match(v or "")
    if not m:
        return None
    lat, lon = float(m.group(1)), float(m.group(2))
    return (lat, lon) if abs(lat) <= 90 and abs(lon) <= 180 else None


def tile_bounds(z, x, y):
    n = 2 ** z
    lon = lambda i: i / n * 360 - 180  # noqa: E731
    lat = lambda j: math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * j / n))))  # noqa: E731
    return lon(x), lat(y + 1), lon(x + 1), lat(y)


def nocache(body, status=200, headers=None):
    h = {"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", **(headers or {})}
    return JSONResponse(body, status_code=status, headers=h)


class RateLimiter:
    def __init__(self):
        self.hits: dict = {}
        self.lock = threading.Lock()

    def wait(self, key: str, per_minute: int) -> int:
        t = time.time()
        with self.lock:
            start, n = self.hits.get(key, (t, 0))
            if t - start >= 60:
                start, n = t, 0
            n += 1
            self.hits[key] = (start, n)
            if len(self.hits) > 20000:
                self.hits = {k: v for k, v in self.hits.items() if t - v[0] < 60}
        return int(start + 60 - t) + 1 if n > per_minute else 0


class Backend:
    def __init__(self, s: Settings, store: Store | None = None, tomtom: TomTom | None = None, telegram: Telegram | None = None, sources: Sources | None = None):
        self.s = s
        self.store = store or Store(s.database_url)
        self.net = load_network(s.data_dir)
        self.boundary = Boundary(json.loads((s.data_dir / "kulai_boundary.json").read_text(encoding="utf-8")))
        self.tomtom = tomtom or TomTom(s.tomtom_key, s.tomtom_base, s.tomtom_timeout_s, redact=s.redact, retries=1)
        self.telegram = telegram or Telegram(s.telegram_token, s.telegram_chat_ids, s.telegram_base, redact=s.redact)
        self.alerts = Alerts(self.store, self.telegram, s)
        self.src_cfg = load_source_config(s.data_dir)
        self.sources = sources or Sources(self.src_cfg, s.bbox)
        self.signals = SignalHub(self.store, {f["id"] for f in self.net.facilities}, s.bbox)
        self.rate = RateLimiter()
        self.tiles: OrderedDict = OrderedDict()
        self.flow_cache: dict = {}
        self.cond_cache: tuple | None = None
        self.started = time.time()

    # ------------------------------------------------------------------------------------------------ worker health
    def heartbeat(self) -> dict:
        hb = self.store.get_meta("worker_heartbeat") or {}
        at = parse_iso(hb.get("at"))
        age = (datetime.now(timezone.utc) - at).total_seconds() if at else None
        return {**hb, "ageS": round(age) if age is not None else None, "alive": age is not None and age < self.s.collector_alive_s}

    def effective(self) -> dict:
        hb = self.store.get_meta("worker_heartbeat") or {}
        return {"incidentsS": (hb.get("incidents") or {}).get("intervalS"), "flowS": (hb.get("flow") or {}).get("intervalS")}

    def current(self, rows=None) -> dict:
        """What of the stored data is still current right now (judged at request time, not when it was analysed)."""
        inc = self.store.get_snapshot("incidents")
        rows = self.store.latest_flow() if rows is None else rows
        return current_inputs(self.s, inc, rows, self.effective(), datetime.now(timezone.utc)) | {"rows": rows}

    def status(self) -> dict:
        hb = self.heartbeat()
        li, lf = self.store.last_run("incidents", ok_only=True), self.store.last_run("flow", ok_only=True)
        last_any = (self.store.recent_runs(1) or [None])[0]
        inc, flow = hb.get("incidents") or {}, hb.get("flow") or {}
        sc = self.src_cfg or {}
        return {
            "service": "Kulai Emergency Response live traffic backend (Render: background worker + FastAPI)",
            "version": __version__, "commit": self.s.commit or None,
            "configured": bool(self.s.tomtom_key),
            "note": "A configured key is not proof of access: data counts as live only after a TomTom request succeeded (see lastSuccessfulCollection and realDataCheck).",
            "bbox": list(self.s.bbox),
            "boundaryNote": (sc.get("study_area") or {}).get("boundary_note", "Approximate bounding box, not district boundary"),
            "pollingIntervalSeconds": inc.get("intervalS") or self.s.interval_s,
            "sources": {"llmClosures": bool(self.sources.llm_url), "historicalIncidents": bool(self.sources.hist_url), "arcgisWorldTraffic": "not connected (requires an eligible ArcGIS account)"},
            "collector": {
                "mode": "cloud",
                "alive": hb["alive"], "heartbeatAt": hb.get("at"), "heartbeatAgeSeconds": hb["ageS"],
                "configError": hb.get("configError"),
                "incidentsIntervalSeconds": inc.get("intervalS"), "flowIntervalSeconds": flow.get("intervalS"),
                "configuredIntervalSeconds": self.s.interval_s, "paced": bool(inc.get("paced") or flow.get("paced")),
                "resumesAt": inc.get("resumesAt") or flow.get("resumesAt"), "monitoringPoints": flow.get("points", 0),
                "lastSuccessfulCollection": {"incidents": (li or {}).get("finished_at"), "speeds": (lf or {}).get("finished_at")},
                "lastRun": {"kind": last_any["kind"], "status": last_any["status"], "at": last_any["finished_at"] or last_any["started_at"], "error": last_any["error"]} if last_any else None,
                "dashboardRefreshSeconds": self.s.refresh_s,
                "aiReports": bool((hb.get("ai") or {}).get("enabled")), "telegram": bool((hb.get("telegram") or {}).get("enabled")),
                "workerVersion": hb.get("version"), "workerCommit": hb.get("commit"),
                "realDataCheck": self.store.get_meta("live_verification"),
            },
            "usage": {"month": month_key(), **{k: self.store.used(k) for k in ("incidents", "flow", "routing", "tiles")}, "limits": self.s.monthly,
                      "today": {"onDemand": self.store.used("ondemand", day_key()), "tiles": self.store.used("tiles", day_key()),
                                "limits": {"onDemand": self.s.on_demand_daily, "tiles": self.s.tiles_daily}}},
            "attribution": ATTRIBUTION, "time": now_iso(),
        }

    def health(self) -> tuple[int, dict]:
        db_ok = self.store.ping()
        hb = self.heartbeat() if db_ok else {"alive": False, "ageS": None}
        li = self.store.last_run("incidents", ok_only=True) if db_ok else None
        age_min = round((datetime.now(timezone.utc) - parse_iso(li["finished_at"])).total_seconds() / 60, 1) if li and li.get("finished_at") else None
        eff = (hb.get("incidents") or {}).get("intervalS") or self.s.interval_s
        fresh_limit = max(self.s.stale_minutes, 3 * eff / 60)
        status = "down" if not db_ok else ("ok" if hb["alive"] and not hb.get("configError") and age_min is not None and age_min <= fresh_limit else "degraded")
        body = {"status": status, "web": "ok", "db": "ok" if db_ok else "error", "version": __version__, "commit": self.s.commit or None,
                "worker": {"alive": hb.get("alive"), "heartbeatAgeSeconds": hb.get("ageS"), "configError": hb.get("configError")},
                "lastSuccessfulIncidents": (li or {}).get("finished_at"), "lastSuccessfulIncidentsAgeMinutes": age_min, "freshWithinMinutes": round(fresh_limit)}
        return (200 if db_ok else 503), body

    # ------------------------------------------------------------------------------------------------ stored data
    def incidents(self):
        snap = self.store.get_snapshot("incidents")
        if not snap or not snap.get("data"):
            return 503, {"error": "no_data", "message": "The background worker has not stored any TomTom incidents yet.", "retrievedAt": None}
        fc = snap["data"]
        first = self.store.incident_first_seen([str((f.get("properties") or {}).get("id")) for f in fc.get("features", [])])
        feats = [{**f, "properties": {**(f.get("properties") or {}), "firstSeenAt": first.get(str((f.get("properties") or {}).get("id")))}} for f in fc.get("features", [])]
        return 200, {**fc, "features": feats, "retrievedAt": snap["retrieved_at"], "cached": True, "collectedBy": "background worker"}

    def speeds(self):
        rows = self.store.latest_flow()
        if not rows:
            return 503, {"error": "no_data", "message": "The background worker has not stored any live speeds yet.", "retrievedAt": None}
        s = self.s
        cur = self.current(rows)
        fresh_ids = {o["pointId"] for o in cur["flow"]}
        feats = []
        for o in flow_obs_from_rows(rows):
            if len(o["coordinates"]) < 2:
                continue
            ratio = o["ratio"]
            cls = "closed" if o["roadClosure"] else "unknown" if ratio is None else "severe" if ratio < s.severe_ratio else "heavy" if ratio < s.heavy_ratio else "moderate" if ratio < s.moderate_ratio else "free"
            feats.append({"type": "Feature", "geometry": {"type": "LineString", "coordinates": o["coordinates"]}, "properties": {
                "pointId": o["pointId"], "road": o["road"], "highway": o["highway"], "place": o["placeName"], "frc": o["frc"],
                "currentSpeed": o["currentSpeed"], "freeFlowSpeed": o["freeFlowSpeed"], "currentTravelTime": o["currentTravelTime"], "freeFlowTravelTime": o["freeFlowTravelTime"],
                "confidence": o["confidence"], "roadClosure": o["roadClosure"], "ratio": round(ratio, 3) if ratio is not None else None, "congestion": cls,
                "reliable": (o["confidence"] or 0) >= s.min_confidence, "retrievedAt": o["retrievedAt"], "requestedPoint": [o["lon"], o["lat"]],
                "outdated": o["pointId"] not in fresh_ids,
            }})
        at = max(o["retrieved_at"] for o in rows)
        hb = self.heartbeat()
        return 200, {
            "type": "FeatureCollection", "retrievedAt": at, "points": len(feats), "intervalSeconds": (hb.get("flow") or {}).get("intervalS") or s.interval_s,
            "features": feats, "outdatedPoints": cur["outdatedPoints"], "outdatedAfterMinutes": cur["limits"]["flowMin"],
            "thresholds": {"severe": s.severe_ratio, "heavy": s.heavy_ratio, "moderate": s.moderate_ratio, "minConfidence": s.min_confidence},
            "source": "TomTom Traffic Flow Segment Data v4, one request per monitoring point", "attribution": ATTRIBUTION,
            "note": "Nearest-road samples at the monitoring points only, not the whole road network. retrievedAt is when the worker fetched each reading.",
        }

    def conditions(self):
        """Current road conditions from the stored data that is still current now (cached until that changes)."""
        cur = self.current()
        key = (cur["incAt"], cur["incStale"], tuple(sorted(o["pointId"] + o["retrievedAt"] for o in cur["flow"])))
        if self.cond_cache and self.cond_cache[0] == key:
            return self.cond_cache[1], cur
        incidents = [parse_incident(f, i) for i, f in enumerate(cur["features"])]
        cond = build_conditions(self.net, cur["flow"], incidents, self.s.apply_jam_delays)
        self.cond_cache = (key, cond)
        return cond, cur

    # ------------------------------------------------------------------------------------------------ on-demand TomTom
    def take_on_demand(self, api: str, monthly_limit: int) -> bool:
        if not self.store.take_budget("ondemand", 1, self.s.on_demand_daily, day_key()):
            return False
        if not self.store.take_budget(api, 1, monthly_limit):
            self.store.return_budget("ondemand", 1, day_key())
            return False
        return True

    def provider_fail(self, e: Exception):
        if isinstance(e, ProviderError):
            st = 429 if e.kind == "rate_limited" else 502
            hdr = {"Retry-After": str(int(e.retry_after_s or 60))} if e.kind == "rate_limited" else {}
            return nocache({"error": e.kind, "message": self.s.redact(str(e)), "retrievedAt": None}, st, hdr)
        return nocache({"error": "server_error", "message": "The request to TomTom failed.", "retrievedAt": None}, 502)

    # ------------------------------------------------------------------------------------------------ watchdog (in the web process)
    def watchdog(self):
        ms = self.s.language == "ms"
        hb = self.heartbeat()
        if hb.get("at") and hb["ageS"] is not None and hb["ageS"] > self.s.collector_stall_minutes * 60:
            self.alerts.raise_system("system:worker", "critical", "Pekerja trafik tidak berjalan" if ms else "The traffic worker is not running",
                                     (f"Tiada denyutan daripada pekerja sejak {hb['at']}. Semak Render > kulai-traffic-worker > Logs." if ms
                                      else f"No heartbeat from the worker since {hb['at']}. Check Render > kulai-traffic-worker > Logs and Events."))
        elif hb.get("at"):
            self.alerts.resolve_system("system:worker")


def create_app(settings: Settings | None = None, backend: Backend | None = None) -> FastAPI:
    s = settings or load_settings()
    logs.setup_logging("api", s)
    state: dict = {}

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        b = backend
        if b is None:
            problems = s.problems("api")
            for p in problems:
                logs.error(p)
            db_ok = s.database_url and not any(p.startswith("DATABASE_URL") for p in problems)
            store = Store(s.database_url) if db_ok else None
            if store:
                await asyncio.to_thread(store.init_schema)
            b = Backend(s, store=store) if store else None
        state["b"] = b
        if b:
            b.signals.loop = asyncio.get_running_loop()
            stop = threading.Event()

            def watch():
                while not stop.wait(60):
                    try:
                        b.watchdog()
                    except Exception as e:  # noqa: BLE001
                        logs.warn("watchdog failed", error=s.redact(str(e))[:200])

            threading.Thread(target=watch, daemon=True).start()
            logs.info("api started", version=__version__, commit=s.commit or None, origins=s.allowed_origins, tomtom_key="set (not shown)" if s.tomtom_key else "missing",
                      real_tomtom=is_real_tomtom(s.tomtom_base))
            if s.allowed_origins == ["*"]:
                logs.warn("ALLOWED_ORIGINS is '*': any website may read this API. Set it to your GitHub Pages address, e.g. https://USER.github.io")
        yield
        if b:
            stop.set()
            b.store.close()

    app = FastAPI(title="Kulai Emergency Response live traffic API", version=__version__, lifespan=lifespan, docs_url="/docs", redoc_url=None)
    app.add_middleware(CORSMiddleware, allow_origins=s.allowed_origins, allow_methods=["GET", "POST", "HEAD", "OPTIONS"], allow_headers=["Content-Type"],
                       expose_headers=["X-Retrieved-At"], max_age=600)

    def B() -> Backend:
        b = state.get("b")
        if b is None:
            raise RuntimeError("backend not configured")
        return b

    def ip(req: Request) -> str:
        if s.trust_proxy:
            parts = [p.strip() for p in req.headers.get("x-forwarded-for", "").split(",") if p.strip()]
            if parts:
                return parts[-1]  # added by the platform's proxy; the left-most entries can be forged by the client
        return req.client.host if req.client else "unknown"

    def limited(req: Request, kind: str, per_min: int):
        w = B().rate.wait(f"{kind}|{ip(req)}", per_min)
        return nocache({"error": "rate_limited", "message": "Too many requests from this client; try again shortly."}, 429, {"Retry-After": str(w)}) if w else None

    @app.exception_handler(RuntimeError)
    async def not_configured(_req, exc):
        return nocache({"error": "not_configured", "message": "The API has no database configured (DATABASE_URL)."}, 503)

    # ---------------------------------------------------------------------------------------------- info + health
    @app.get("/")
    def root():
        return nocache({"service": "Kulai Emergency Response live traffic API", "version": __version__, "status": "/healthz",
                        "endpoints": ["/api/traffic/status", "/api/traffic/incidents", "/api/traffic/speeds", "/api/traffic/summary", "/api/traffic/history",
                                      "/api/emergency-routes", "/api/alerts", "/api/reports/latest", "/docs"], "attribution": ATTRIBUTION})

    @app.api_route("/healthz", methods=["GET", "HEAD"])
    def healthz(req: Request):
        b = state.get("b")
        if b is None:
            return nocache({"status": "down", "db": "not configured"}, 503)
        code, body = b.health()
        if req.query_params.get("strict") == "1" and body["status"] != "ok":
            code = 503
        return nocache(body, code)

    # ---------------------------------------------------------------------------------------------- stored traffic
    @app.get("/api/traffic/status")
    def status(req: Request):
        return limited(req, "status", 120) or nocache(B().status())

    @app.get("/api/traffic/incidents")
    def incidents(req: Request):
        r = limited(req, "api", 120)
        if r:
            return r
        code, body = B().incidents()
        return nocache(body, code)

    @app.get("/api/traffic/speeds")
    def speeds(req: Request):
        r = limited(req, "api", 120)
        if r:
            return r
        code, body = B().speeds()
        return nocache(body, code)

    @app.get("/api/traffic/summary")
    def summary(req: Request):
        r = limited(req, "api", 120)
        if r:
            return r
        b = B()
        a = b.store.latest_analysis()
        if not a:
            return nocache({"error": "no_data", "message": "No analysis yet: the worker has not completed a cycle."}, 503)
        cur = b.current()
        return nocache({**a, "now": {"stale": {"incidents": cur["incStale"], "flow": cur["flowStale"]}, "ageMin": {"incidents": cur["ageInc"], "flow": cur["ageFlow"]},
                                     "outdatedPoints": cur["outdatedPoints"], "staleAfterMin": cur["limits"]}, "attribution": ATTRIBUTION})

    @app.get("/api/traffic/history")
    def history(req: Request, hours: float = 24, point: str | None = None):
        r = limited(req, "api", 60)
        if r:
            return r
        hours = max(1.0, min(hours, 24 * 30))
        b = B()
        return nocache({"hours": hours, "analyses": b.store.analysis_history(hours), "speeds": b.store.flow_history(point, hours) if point else None})

    @app.get("/api/emergency-routes")
    def routes(req: Request, lat: float, lon: float, category: str = "all", facility: str | None = None):
        r = limited(req, "routes", 30)
        if r:
            return r
        w, so, e, n = s.bbox
        if not (w <= lon <= e and so <= lat <= n):
            return nocache({"error": "outside_extent", "message": "The point is outside the Kulai extent served by this backend."}, 400)
        if category not in CATEGORY_LABEL:
            return nocache({"error": "bad_category", "message": f"category must be one of {', '.join(CATEGORY_LABEL)}."}, 400)
        b = B()
        cond, cur = b.conditions()
        out = emergency_routes(b.net, cond, lon, lat, category, s, facility_id=facility)
        return nocache({**out, "dataAt": {"incidents": cur["incAt"], "flow": cur["flowAt"]}, "stale": {"incidents": cur["incStale"], "flow": cur["flowStale"]},
                        "liveReadingsUsed": len(cur["flow"]), "outdatedReadingsLeftOut": cur["outdatedPoints"],
                        "note": "Modelled car travel times on the OSM network with TomTom live speeds where measured and TomTom-reported closures; not verified emergency-vehicle times."})

    @app.get("/api/alerts")
    def alerts(req: Request):
        r = limited(req, "api", 60)
        if r:
            return r
        b = B()
        return nocache({"open": b.store.open_alerts(), "recent": b.store.recent_alerts(30)})

    @app.get("/api/reports/latest")
    def reports(req: Request):
        r = limited(req, "api", 60)
        if r:
            return r
        b = B()
        return nocache({"ai": b.store.latest_report("ai"), "rule": b.store.latest_report("rule")})

    # ---------------------------------------------------------------------------------------------- on-demand TomTom (dashboard)
    @app.get("/api/traffic/flow")
    def flow(req: Request, point: str = ""):
        r = limited(req, "ondemand", 10)
        if r:
            return r
        p = parse_latlon(point)
        if not p:
            return nocache({"error": "bad_point", "message": "Use point=LAT,LON (decimal degrees)."}, 400)
        w, so, e, n = s.bbox
        if not (w <= p[1] <= e and so <= p[0] <= n):
            return nocache({"error": "outside_extent", "message": "The point is outside the Kulai extent served by this backend."}, 400)
        if not s.tomtom_key:
            return nocache({"error": "not_configured", "message": "Live traffic is not configured on this server (TOMTOM_API_KEY is not set)."}, 503)
        b = B()
        key = f"{p[0]:.5f},{p[1]:.5f}"
        hit = b.flow_cache.get(key)
        if hit and time.time() - hit[0] < 120:
            return nocache({**hit[1], "cached": True})
        if not b.take_on_demand("flow", s.monthly["flow"]):
            return nocache({"error": "daily_limit", "message": "The server's TomTom request limit for on-demand requests is used up.", "retrievedAt": None}, 429, {"Retry-After": "3600"})
        try:
            o = b.tomtom.flow_segment(p[0], p[1])
        except Exception as ex:  # noqa: BLE001
            return b.provider_fail(ex)
        v = {"type": "Feature", "geometry": {"type": "LineString", "coordinates": o["coordinates"]},
             "properties": {k: o[k] for k in ("frc", "currentSpeed", "freeFlowSpeed", "currentTravelTime", "freeFlowTravelTime", "confidence", "roadClosure")} | {"units": {"speed": "km/h", "time": "s"}},
             "requestedPoint": [p[1], p[0]], "retrievedAt": now_iso(), "source": "TomTom Traffic Flow Segment Data v4", "attribution": ATTRIBUTION,
             "note": "Nearest-road sample for one point, not a complete road-network dataset."}
        b.flow_cache[key] = (time.time(), v)
        if len(b.flow_cache) > 2000:
            b.flow_cache.clear()
        return nocache({**v, "cached": False})

    @app.get("/api/traffic/route")
    def route(req: Request, start: str = "", end: str = ""):
        r = limited(req, "ondemand", 10)
        if r:
            return r
        a, z = parse_latlon(start), parse_latlon(end)
        if not a or not z:
            return nocache({"error": "bad_point", "message": "Use start=LAT,LON&end=LAT,LON (decimal degrees)."}, 400)
        w, so, e, n = s.bbox
        if not all(w <= q[1] <= e and so <= q[0] <= n for q in (a, z)):
            return nocache({"error": "outside_extent", "message": "Start and end must be inside the Kulai extent served by this backend."}, 400)
        if not s.tomtom_key:
            return nocache({"error": "not_configured", "message": "Live traffic is not configured on this server (TOMTOM_API_KEY is not set)."}, 503)
        b = B()
        if not b.take_on_demand("routing", s.monthly["routing"]):
            return nocache({"error": "daily_limit", "message": "The server's TomTom request limit for on-demand requests is used up.", "retrievedAt": None}, 429, {"Retry-After": "3600"})
        try:
            body = b.tomtom.route(a, z)
        except Exception as ex:  # noqa: BLE001
            return b.provider_fail(ex)
        return nocache({"type": "FeatureCollection", "features": route_features(body), "retrievedAt": now_iso(),
                        "source": "TomTom Routing API Calculate Route v1 (travelMode=car, traffic=true)", "attribution": ATTRIBUTION,
                        "note": "Car routing with TomTom's traffic data, not verified emergency-vehicle travel time. Simulated road closures are not sent to TomTom."})

    @app.get("/api/traffic/tiles/{z}/{x}/{y}.png")
    def tile(req: Request, z: int, x: int, y: int):
        r = limited(req, "tiles", 600)
        if r:
            return r
        if not (8 <= z <= 22) or x < 0 or y < 0 or x >= 2 ** z or y >= 2 ** z:
            return nocache({"error": "bad_tile", "message": "Tiles are served for zoom 8 to 22."}, 400)
        tb = tile_bounds(z, x, y)
        bb = s.bbox
        if not (tb[0] <= bb[2] and tb[2] >= bb[0] and tb[1] <= bb[3] and tb[3] >= bb[1]):
            return nocache({"error": "outside_extent", "message": "Tile outside the Kulai extent."}, 404)
        if not s.tomtom_key:
            return nocache({"error": "not_configured", "message": "Live traffic is not configured on this server."}, 503)
        b = B()
        k = f"{z}/{x}/{y}"
        hit = b.tiles.get(k)
        if hit and time.time() - hit[0] < 240:
            b.tiles.move_to_end(k)
            return Response(hit[1], media_type="image/png", headers={"Cache-Control": "public, max-age=120", "X-Retrieved-At": hit[2]})
        if not b.store.take_budget("tiles", 1, s.tiles_daily, day_key()):
            return nocache({"error": "daily_limit", "message": "The server's daily tile limit is used up."}, 429, {"Retry-After": "3600"})
        if not b.store.take_budget("tiles", 1, s.monthly["tiles"]):
            return nocache({"error": "monthly_limit", "message": "The server's monthly tile limit is used up."}, 429, {"Retry-After": "86400"})
        try:
            png = b.tomtom.flow_tile(z, x, y)
        except Exception as ex:  # noqa: BLE001
            return b.provider_fail(ex)
        at = now_iso()
        b.tiles[k] = (time.time(), png, at)
        while len(b.tiles) > 3000:
            b.tiles.popitem(last=False)
        return Response(png, media_type="image/png", headers={"Cache-Control": "public, max-age=120", "X-Retrieved-At": at})

    # ---------------------------------------------------------------------------------------------- public feeds
    @app.get("/api/sources/llm-closures")
    def llm(req: Request):
        r = limited(req, "api", 30)
        if r:
            return r
        code, body = B().sources.llm()
        return nocache(body, code)

    @app.get("/api/sources/historical-incidents")
    def hist(req: Request):
        r = limited(req, "api", 30)
        if r:
            return r
        code, body = B().sources.historical()
        return nocache(body, code)

    # ---------------------------------------------------------------------------------------------- emergency signals
    @app.get("/api/signals")
    def signals_list():
        return nocache({"mode": "server", "signals": B().signals.recent(), "time": now_iso(),
                        "note": "Student demonstration: signals do not reach the real emergency services."})

    @app.post("/api/signals")
    async def signals_post(req: Request):
        r = limited(req, "report", 6)
        if r:
            return r
        raw = await req.body()
        if len(raw) > 8192:
            return nocache({"error": "too_large", "message": "Request body too large."}, 413)
        try:
            body = json.loads(raw or b"{}")
        except ValueError:
            return nocache({"error": "invalid", "message": "Body is not JSON."}, 400)
        hub = B().signals
        sig, err = hub.validate(body if isinstance(body, dict) else {})
        if err:
            return nocache({"error": "invalid", "message": err}, 400)
        return nocache(await asyncio.to_thread(hub.create, sig), 201)

    @app.post("/api/signals/{sid}/status")
    async def signal_status(req: Request, sid: str):
        r = limited(req, "status-update", 60)
        if r:
            return r
        if not re.fullmatch(r"[A-Za-z0-9]{1,40}", sid):
            return nocache({"error": "not_found", "message": "No such signal."}, 404)
        raw = await req.body()
        try:
            body = json.loads(raw[:2048] or b"{}")
        except ValueError:
            return nocache({"error": "invalid", "message": "Body is not JSON."}, 400)
        hub = B().signals
        if not isinstance(body, dict) or not hub.known(body.get("facilityId")) or body.get("status") not in SIGNAL_STATUSES:
            return nocache({"error": "invalid", "message": "facilityId and a valid status are required."}, 400)
        out = await asyncio.to_thread(hub.set_status, sid, body["facilityId"], body["status"])
        if not out:
            return nocache({"error": "not_found", "message": "No such signal (signals are kept for 24 hours)."}, 404)
        return nocache(out)

    @app.get("/api/signals/stream")
    async def signals_stream(req: Request):
        hub = B().signals
        q: asyncio.Queue = asyncio.Queue(maxsize=200)
        hub.clients.add(q)

        async def gen():
            try:
                yield f"retry: 3000\n: connected {now_iso()}\n\n"
                while True:
                    if await req.is_disconnected():
                        break
                    try:
                        msg = await asyncio.wait_for(q.get(), timeout=25)
                        yield msg
                    except asyncio.TimeoutError:
                        yield f": {now_iso()}\n\n"
            finally:
                hub.clients.discard(q)

        return StreamingResponse(gen(), media_type="text/event-stream", headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"})

    return app


def _lazy_app():
    return create_app()


class _LazyASGI:
    """`uvicorn kulai_traffic.api:app` builds the app on first use, so importing this module in tests has no side effects."""

    def __init__(self):
        self._app = None

    async def __call__(self, scope, receive, send):
        if self._app is None:
            self._app = _lazy_app()
        await self._app(scope, receive, send)


app = _LazyASGI()
