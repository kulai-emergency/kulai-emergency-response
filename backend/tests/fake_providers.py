"""TEST DOUBLE ONLY: a local stand-in for TomTom, Telegram and Anthropic so the tests run without keys or internet.

Nothing in the application imports this file. The answers are SYNTHETIC (shaped like the real APIs, placed on real
OSM roads of the Kulai network so that matching and analysis are exercised) and must never be shown as live traffic.
The worker records answers from this server as "not api.tomtom.com", so live traffic is never marked verified here.

Scenarios (set with POST /__scenario {"name": ...} or the FAKE_SCENARIO environment variable):
  normal     free-flowing speeds, one minor road works report
  congested  a road closure and a major jam on emergency corridors, an accident, very slow speeds on corridors
  keyfail    every TomTom request answers HTTP 403
  ratelimit  every TomTom request answers HTTP 429 with Retry-After: 120
  flaky      the first TomTom request of each kind answers HTTP 503, then normal
  down       the connection is closed without an answer

    python tests/fake_providers.py --port 9911          # standalone (used by the browser tests)
"""
from __future__ import annotations

import argparse
import json
import os
import struct
import sys
import threading
import zlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from kulai_traffic.network import load_network  # noqa: E402

TEST_TOMTOM_KEY = "test-tomtom-key-0000"
TEST_TELEGRAM_TOKEN = "123456:TEST-telegram-token"
TEST_ANTHROPIC_KEY = "sk-ant-test-0000000000"
DATA = Path(__file__).resolve().parents[1] / "data"


def _png_1x1() -> bytes:
    def chunk(t, d):
        return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)
    raw = b"\x00\x00\x00\x00\x00"
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", 1, 1, 8, 6, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b"")


class State:
    def __init__(self):
        self.scenario = os.environ.get("FAKE_SCENARIO", "normal")
        self.calls: list[dict] = []
        self.telegram: list[dict] = []
        self.anthropic: list[dict] = []
        self.flaky_seen: set = set()
        self.lock = threading.Lock()
        self.net = load_network(DATA)
        self._corridor_lines = None

    def corridor_lines(self):
        """Lines along real emergency-corridor roads, for synthetic closures and jams (stable choice)."""
        if self._corridor_lines is None:
            net = self.net
            pts = [p for p in net.monitoring_points if p["kind"] == "corridor"][:6]
            lines = []
            for p in pts:
                e = p["edge"]
                lines.append({"edge": e, "road": p["road"], "coords": [[round(x, 6), round(y, 6)] for x, y in net.edge_slice(e, 0.0, 1.0)]})
            self._corridor_lines = lines
        return self._corridor_lines

    def segment_near(self, lat: float, lon: float):
        net = self.net
        hit = net.nearest_edge(lon, lat, net.match_ok, 300)
        if not hit:
            return None, []
        e = hit[0]
        coords = [[round(x, 6), round(y, 6)] for x, y in net.edge_slice(e, 0.0, 1.0)]
        return e, coords


STATE: State | None = None


def incidents_body(st: State) -> dict:
    lines = st.corridor_lines()
    if st.scenario == "congested":
        closure, jam, acc = lines[0], lines[1], lines[2]
        mid = acc["coords"][len(acc["coords"]) // 2]
        return {"incidents": [
            {"type": "Feature", "geometry": {"type": "LineString", "coordinates": closure["coords"]},
             "properties": {"id": "TEST-closure-1", "iconCategory": 8, "magnitudeOfDelay": 4, "events": [{"description": "Closed (test)", "code": 401, "iconCategory": 8}],
                            "startTime": "2026-12-27T00:00:00Z", "endTime": None, "from": "Test A", "to": "Test B", "length": 800.0, "delay": 0, "roadNumbers": ["T1"]}},
            {"type": "Feature", "geometry": {"type": "LineString", "coordinates": jam["coords"]},
             "properties": {"id": "TEST-jam-1", "iconCategory": 6, "magnitudeOfDelay": 3, "events": [{"description": "Stationary traffic (test)", "code": 101, "iconCategory": 6}],
                            "startTime": "2026-12-27T00:00:00Z", "endTime": None, "from": "Test C", "to": "Test D", "length": 1200.0, "delay": 540, "roadNumbers": ["T2"]}},
            {"type": "Feature", "geometry": {"type": "Point", "coordinates": mid},
             "properties": {"id": "TEST-accident-1", "iconCategory": 1, "magnitudeOfDelay": 2, "events": [{"description": "Accident (test)", "code": 201, "iconCategory": 1}],
                            "startTime": "2026-12-27T00:00:00Z", "endTime": None, "from": "Test E", "to": "", "length": 100.0, "delay": 120, "roadNumbers": []}},
        ]}
    w = lines[3]
    return {"incidents": [
        {"type": "Feature", "geometry": {"type": "Point", "coordinates": w["coords"][0]},
         "properties": {"id": "TEST-works-1", "iconCategory": 9, "magnitudeOfDelay": 1, "events": [{"description": "Roadworks (test)", "code": 701, "iconCategory": 9}],
                        "startTime": "2026-12-20T00:00:00Z", "endTime": "2027-01-31T00:00:00Z", "from": "Test F", "to": "Test G", "length": 300.0, "delay": 30, "roadNumbers": []}},
    ]}


def flow_body(st: State, lat: float, lon: float) -> dict | None:
    e, coords = st.segment_near(lat, lon)
    if e is None:
        return None
    ff = round(float(st.net.base_speed[e]), 1)
    corridor = int(st.net.importance[e]) >= 200
    cur = round(ff * (0.25 if (st.scenario == "congested" and corridor) else 0.92), 1)
    length = float(st.net.elen[e])
    return {"flowSegmentData": {
        "frc": "FRC2", "currentSpeed": cur, "freeFlowSpeed": ff, "currentTravelTime": round(length / (cur / 3.6)), "freeFlowTravelTime": round(length / (ff / 3.6)),
        "confidence": 0.95, "roadClosure": False, "coordinates": {"coordinate": [{"latitude": c[1], "longitude": c[0]} for c in coords]},
        "@version": "test-double",
    }}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def _send(self, code, body=b"", ctype="application/json", headers=None):
        if isinstance(body, (dict, list)):
            body = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        for k, v in (headers or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        st = STATE
        u = urlparse(self.path)
        q = parse_qs(u.query)
        if u.path == "/__calls":
            return self._send(200, {"calls": st.calls, "telegram": st.telegram, "anthropic": st.anthropic, "scenario": st.scenario})
        if not u.path.startswith(("/traffic/", "/routing/")):
            return self._send(404, {"error": "not found"})
        kind = "incidents" if "incidentDetails" in u.path else "flow" if "flowSegmentData" in u.path else "tiles" if "/map/" in u.path else "routing"
        with st.lock:
            st.calls.append({"kind": kind, "path": u.path, "keyOk": q.get("key", [""])[0] == TEST_TOMTOM_KEY})
        if q.get("key", [""])[0] != TEST_TOMTOM_KEY or st.scenario == "keyfail":
            return self._send(403, {"detailedError": {"code": "Forbidden", "message": "test double: key refused"}})
        if st.scenario == "ratelimit":
            return self._send(429, {"error": "test double: too many requests"}, headers={"Retry-After": "120"})
        if st.scenario == "down":
            self.close_connection = True
            self.connection.close()
            return
        if st.scenario == "flaky" and kind not in st.flaky_seen:
            st.flaky_seen.add(kind)
            return self._send(503, {"error": "test double: temporary failure"})
        if kind == "incidents":
            return self._send(200, incidents_body(st))
        if kind == "flow":
            lat, lon = map(float, q["point"][0].split(","))
            b = flow_body(st, lat, lon)
            return self._send(200, b) if b else self._send(400, {"error": "no road near point (test double)"})
        if kind == "tiles":
            return self._send(200, _png_1x1(), "image/png")
        # routing: a straight two-point route, clearly a test double
        loc = u.path.split("/calculateRoute/")[1].split("/")[0]
        (a, b) = [tuple(map(float, x.split(","))) for x in loc.split(":")]
        return self._send(200, {"routes": [{"summary": {"lengthInMeters": 1000, "travelTimeInSeconds": 120, "trafficDelayInSeconds": 10, "noTrafficTravelTimeInSeconds": 110},
                                            "legs": [{"points": [{"latitude": a[0], "longitude": a[1]}, {"latitude": b[0], "longitude": b[1]}]}], "sections": []}]})

    def do_POST(self):
        st = STATE
        u = urlparse(self.path)
        n = int(self.headers.get("Content-Length") or 0)
        body = json.loads(self.rfile.read(n) or b"{}")
        if u.path == "/__scenario":
            st.scenario = body.get("name", "normal")
            st.flaky_seen.clear()
            return self._send(200, {"scenario": st.scenario})
        if u.path == "/__reset":
            st.calls.clear(); st.telegram.clear(); st.anthropic.clear(); st.flaky_seen.clear()
            return self._send(200, {"ok": True})
        if u.path.startswith("/bot") and u.path.endswith("/sendMessage"):
            if u.path != f"/bot{TEST_TELEGRAM_TOKEN}/sendMessage":
                return self._send(401, {"ok": False, "description": "Unauthorized"})
            st.telegram.append(body)
            return self._send(200, {"ok": True, "result": {"message_id": len(st.telegram)}})
        if u.path == "/v1/messages":
            if self.headers.get("x-api-key") != TEST_ANTHROPIC_KEY:
                return self._send(401, {"type": "error", "error": {"type": "authentication_error", "message": "invalid x-api-key"}})
            st.anthropic.append(body)
            return self._send(200, {"id": "msg_test", "type": "message", "role": "assistant", "model": body.get("model"),
                                    "content": [{"type": "text", "text": "TEST DOUBLE REPORT: situation summary written from the facts given."}],
                                    "usage": {"input_tokens": 1200, "output_tokens": 60}})
        return self._send(404, {"error": "not found"})


def start(port: int = 0, scenario: str | None = None) -> tuple[ThreadingHTTPServer, str]:
    global STATE
    STATE = State()
    if scenario:
        STATE.scenario = scenario
    srv = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, f"http://127.0.0.1:{srv.server_address[1]}"


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=9911)
    ap.add_argument("--scenario", default=None)
    a = ap.parse_args()
    srv, url = start(a.port, a.scenario)
    print(f"TEST DOUBLE providers on {url} (scenario {STATE.scenario})", flush=True)
    threading.Event().wait()
