"""API: the contract the existing dashboard reads, CORS, request limits, signals, health, and no secret in any answer."""

import pytest
from fastapi.testclient import TestClient

from fake_providers import TEST_TOMTOM_KEY
from kulai_traffic.api import Backend, create_app
from kulai_traffic.config import load_settings
from kulai_traffic.db import Store
from kulai_traffic.tomtom import TomTom
from kulai_traffic.worker import Worker


@pytest.fixture
def stack(env, net, boundary, fake):
    def build(extra=None, cycle=True, scenario="normal"):
        s = load_settings({**env, "ALLOWED_ORIGINS": "https://example-user.github.io", **(extra or {})})
        store = Store(s.database_url)
        store.init_schema()
        fake.scenario(scenario)
        if cycle:
            w = Worker(s, store, net, boundary, tomtom=TomTom(s.tomtom_key, s.tomtom_base, redact=s.redact, sleep=lambda x: None))
            w.ensure_points()
            w.tick(force=True)
        b = Backend(s, store=store, tomtom=TomTom(s.tomtom_key, s.tomtom_base, redact=s.redact, retries=1, sleep=lambda x: None))
        return TestClient(create_app(s, backend=b)), s, store
    return build


def no_secret(resp):
    assert TEST_TOMTOM_KEY not in resp.text


def test_status_matches_dashboard_parser(stack):
    c, s, _ = stack()
    with c:
        r = c.get("/api/traffic/status")
        no_secret(r)
        b = r.json()
        # what the dashboard's own parser (trafficApi.ts parseCollector / fetchBackendStatus) requires
        assert "Kulai" in b["service"] and b["configured"] is True and b["bbox"] == [103.3, 1.5, 103.85, 1.95]
        col = b["collector"]
        assert col["mode"] == "cloud" and col["alive"] is True
        for k in ("incidentsIntervalSeconds", "flowIntervalSeconds", "dashboardRefreshSeconds", "monitoringPoints", "paced", "configError"):
            assert k in col
        assert col["monitoringPoints"] == 8 and col["dashboardRefreshSeconds"] == 60
        assert col["realDataCheck"]["verified"] is False
        assert b["usage"]["incidents"] == 1 and b["usage"]["flow"] == 8


def test_stored_data_endpoints(stack):
    c, s, _ = stack(scenario="congested")
    with c:
        inc = c.get("/api/traffic/incidents").json()
        assert inc["type"] == "FeatureCollection" and len(inc["features"]) == 3 and inc["retrievedAt"]
        assert all(f["properties"].get("firstSeenAt") for f in inc["features"])
        sp = c.get("/api/traffic/speeds").json()
        assert sp["type"] == "FeatureCollection" and sp["points"] == 8
        props = sp["features"][0]["properties"]
        for k in ("frc", "currentSpeed", "freeFlowSpeed", "currentTravelTime", "freeFlowTravelTime", "confidence", "roadClosure", "retrievedAt", "road", "congestion"):
            assert k in props
        assert {f["properties"]["congestion"] for f in sp["features"]} <= {"free", "moderate", "heavy", "severe", "closed", "unknown"}
        assert "severe" in {f["properties"]["congestion"] for f in sp["features"]}
        sm = c.get("/api/traffic/summary").json()
        assert sm["severity"] in ("severe", "critical") and sm["incidents"]["closures"] == 1 and sm["attribution"] == "Traffic data © TomTom"
        assert all(i["status"] == "reported by TomTom" for i in sm["incidents"]["list"])
        al = c.get("/api/alerts").json()
        assert any(a["key"] == "closure:TEST-closure-1" for a in al["open"])
        rp = c.get("/api/reports/latest").json()
        assert rp["rule"]["text"].startswith("Kulai traffic status")
        h = c.get("/api/traffic/history", params={"hours": 2}).json()
        assert len(h["analyses"]) == 1
        er = c.get("/api/emergency-routes", params={"lat": 1.6012, "lon": 103.6447, "category": "fire"}).json()
        assert er["ok"] and er["routes"][0]["etaMinNow"] > 0 and er["normalBestEtaMin"] > 0
        assert c.get("/api/emergency-routes", params={"lat": 3.1, "lon": 101.6}).status_code == 400
        assert c.get("/api/emergency-routes", params={"lat": 1.6, "lon": 103.6, "category": "zoo"}).status_code == 400


def test_before_first_cycle(stack):
    c, s, _ = stack(cycle=False)
    with c:
        assert c.get("/api/traffic/incidents").status_code == 503
        assert c.get("/api/traffic/speeds").status_code == 503
        assert c.get("/api/traffic/summary").status_code == 503
        st = c.get("/api/traffic/status").json()
        assert st["collector"]["alive"] is False and st["collector"]["lastSuccessfulCollection"] == {"incidents": None, "speeds": None}
        h = c.get("/healthz")
        assert h.status_code == 200 and h.json()["status"] == "degraded"
        assert c.get("/healthz?strict=1").status_code == 503


def test_cors(stack):
    c, s, _ = stack()
    with c:
        ok = c.get("/api/traffic/status", headers={"Origin": "https://example-user.github.io"})
        assert ok.headers.get("access-control-allow-origin") == "https://example-user.github.io"
        bad = c.get("/api/traffic/status", headers={"Origin": "https://evil.example"})
        assert "access-control-allow-origin" not in bad.headers
        pre = c.options("/api/signals", headers={"Origin": "https://example-user.github.io", "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type"})
        assert pre.status_code == 200


def test_on_demand_tomtom_limits(stack, fake):
    c, s, store = stack(extra={"ON_DEMAND_DAILY_LIMIT": "2", "TILES_DAILY_LIMIT": "3"})
    with c:
        r = c.get("/api/traffic/flow", params={"point": "1.6012,103.6447"})
        no_secret(r)
        assert r.status_code == 200 and r.json()["properties"]["currentSpeed"] > 0
        assert c.get("/api/traffic/flow", params={"point": "1.6012,103.6447"}).json()["cached"] is True
        assert c.get("/api/traffic/route", params={"start": "1.60,103.64", "end": "1.66,103.60"}).status_code == 200
        assert c.get("/api/traffic/flow", params={"point": "1.6500,103.6000"}).status_code == 429  # daily cap of 2 used
        assert c.get("/api/traffic/flow", params={"point": "3.1,101.6"}).status_code == 400
        for i in range(3):
            assert c.get(f"/api/traffic/tiles/12/{3223 + i}/2028.png").status_code == 200
        assert c.get("/api/traffic/tiles/12/3226/2028.png").status_code == 429
        assert c.get("/api/traffic/tiles/12/3223/2028.png").status_code == 200  # cached tile, no new request
        assert c.get("/api/traffic/tiles/3/1/1.png").status_code == 400
        assert store.used("routing") == 1


def test_provider_errors_are_reported_without_key(stack, fake):
    c, s, _ = stack()
    with c:
        fake.scenario("keyfail")
        r = c.get("/api/traffic/flow", params={"point": "1.6100,103.6400"})
        assert r.status_code == 502 and r.json()["error"] == "key_refused"
        no_secret(r)
        fake.scenario("ratelimit")
        r = c.get("/api/traffic/route", params={"start": "1.60,103.64", "end": "1.66,103.60"})
        assert r.status_code == 429 and r.headers["retry-after"] == "120"


def test_signals_roundtrip_and_stream(stack, net):
    c, s, store = stack()
    fid = net.facilities[0]["id"]
    with c:
        assert c.get("/api/signals").json()["mode"] == "server"
        bad = c.post("/api/signals", json={"type": "fire", "lon": 101.0, "lat": 3.0, "recipients": [{"facilityId": fid}]})
        assert bad.status_code == 400
        bad2 = c.post("/api/signals", json={"type": "fire", "lon": 103.6, "lat": 1.65, "recipients": [{"facilityId": "NOPE"}]})
        assert bad2.status_code == 400
        r = c.post("/api/signals", json={"type": "fire", "lon": 103.6, "lat": 1.65, "note": "test", "recipients": [{"facilityId": fid, "etaS": 300, "distM": 2000}]})
        assert r.status_code == 201
        sig = r.json()
        assert sig["id"].startswith("S") and sig["source"] == "server"
        up = c.post(f"/api/signals/{sig['id']}/status", json={"facilityId": fid, "status": "responding"})
        assert up.status_code == 200 and up.json()["statuses"][fid]["status"] == "responding"
        assert c.post("/api/signals/NOSUCH/status", json={"facilityId": fid, "status": "responding"}).status_code == 404
        assert any(x["id"] == sig["id"] for x in c.get("/api/signals").json()["signals"])
        assert store.get_signal(sig["id"])["statuses"][fid]["status"] == "responding"


def test_health_and_root(stack):
    c, s, _ = stack()
    with c:
        h = c.get("/healthz")
        assert h.status_code == 200 and h.json()["status"] == "ok" and h.json()["db"] == "ok"
        assert c.head("/healthz").status_code == 200
        assert c.get("/").json()["service"].startswith("Kulai")


def test_rate_limit(stack):
    c, s, _ = stack()
    with c:
        codes = [c.get("/api/traffic/status").status_code for _ in range(125)]
        assert codes[-1] == 429 and codes[0] == 200


def test_watchdog_alerts_when_worker_stops(stack, fake):
    c, s, store = stack()
    with c:
        hb = store.get_meta("worker_heartbeat")
        hb["at"] = "2026-01-01T00:00:00.000Z"
        store.set_meta("worker_heartbeat", hb)
        from kulai_traffic.api import Backend
        b = Backend(s, store=store)
        b.watchdog()
        assert any(a["key"] == "system:worker" and a["level"] == "critical" for a in store.open_alerts())
        assert c.get("/api/traffic/status").json()["collector"]["alive"] is False


def test_freshness_is_judged_at_request_time(stack):
    from datetime import datetime, timedelta, timezone
    from sqlalchemy import update
    from kulai_traffic.db import flow_t, now_iso, snap_t
    c, s, store = stack(scenario="congested")
    old = now_iso(datetime.now(timezone.utc) - timedelta(hours=5))
    with store.engine.begin() as cx:
        cx.execute(update(snap_t).where(snap_t.c.kind == "incidents").values(retrieved_at=old))
        cx.execute(update(flow_t).values(retrieved_at=old))
    with c:
        er = c.get("/api/emergency-routes", params={"lat": 1.6012, "lon": 103.6447, "category": "fire"}).json()
        assert er["stale"] == {"incidents": True, "flow": True} and er["liveReadingsUsed"] == 0 and er["outdatedReadingsLeftOut"] == 8
        assert er["routes"][0]["incidentIdsOnRoute"] == [] and er["routes"][0]["liveSpeedShare"] == 0
        sm = c.get("/api/traffic/summary").json()
        assert sm["now"]["stale"] == {"incidents": True, "flow": True} and sm["stale"] == {"incidents": False, "flow": False}
        sp = c.get("/api/traffic/speeds").json()
        assert all(f["properties"]["outdated"] for f in sp["features"]) and sp["outdatedPoints"] == 8


def test_forged_forwarded_for_does_not_bypass_limits(stack):
    c, s, _ = stack()
    with c:
        codes = [c.get("/api/traffic/flow", params={"point": f"1.60{i:02d},103.6400"}, headers={"X-Forwarded-For": f"10.0.0.{i}, 203.0.113.7"}).status_code for i in range(12)]
        assert codes.count(429) >= 2
