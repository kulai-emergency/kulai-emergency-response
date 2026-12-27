"""GitHub-only mode: one collection run, then the API's answers saved as static files for GitHub Pages.

The Publish website workflow runs this about every 20 minutes (GitHub Actions schedule). It does what the Render
worker does in one cycle (TomTom incidents for the Kulai box, live speeds at the monitoring points, the analysis and
alerts) and then asks the same FastAPI app the questions the website asks, saving each answer as a JSON file:

    traffic/status.json  incidents.json  speeds.json  summary.json  alerts.json  reports-latest.json  sources-*.json

The website reads these files instead of a backend (config.js: trafficData). The TomTom key comes from the
repository secret TOMTOM_API_KEY through the workflow's environment; it is never written to the files. State
(request budget, last readings, open alerts) is kept in a SQLite file that the workflow carries from run to run.

    DATABASE_URL=sqlite:////tmp/state/kulai.db python -m kulai_traffic.snapshot --out ../frontend/dist/traffic
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
from pathlib import Path

from . import logs
from .analysis import Boundary
from .config import load_settings
from .db import Store, now_iso
from .network import load_network

EXPORTS = {
    "status.json": "/api/traffic/status",
    "incidents.json": "/api/traffic/incidents",
    "speeds.json": "/api/traffic/speeds",
    "summary.json": "/api/traffic/summary",
    "alerts.json": "/api/alerts",
    "reports-latest.json": "/api/reports/latest",
    "sources-llm-closures.json": "/api/sources/llm-closures",
    "sources-historical-incidents.json": "/api/sources/historical-incidents",
}
# GitHub starts scheduled runs late at busy times, so data counts as current for this long (not 20 minutes)
DEFAULT_REPORTED_INTERVAL_S = 1800
# a run may start this much before the paced time and still collect, so small delays of the schedule do not skip a cycle
EARLY_TOLERANCE_S = 240


def collect(s, store: Store, now: bool = False) -> dict:
    """One worker cycle, at most as often as the month's TomTom limits allow (the paced interval).

    now=True (a run started by hand, e.g. after fixing the key) collects at once instead of waiting for the paced time;
    the month's request limits still apply to every request."""
    from .worker import Worker  # imported here so --no-collect needs no TomTom client

    net = load_network(s.data_dir)
    boundary = Boundary(json.loads((s.data_dir / "kulai_boundary.json").read_text(encoding="utf-8")))
    w = Worker(s, store, net, boundary)
    w.ensure_points()
    w.resume_schedule()
    w.next_incidents = 0.0 if now else max(0.0, w.next_incidents - EARLY_TOLERANCE_S)
    w.next_flow = 0.0 if now else max(0.0, w.next_flow - EARLY_TOLERANCE_S)
    ran = w.tick()
    return {"incidents": ran["incidents"], "flow": ran["flow"], "analysed": bool(ran["analysis"]),
            "intervals": {k: (w.iv.get(k) or {}).get("intervalS") for k in ("incidents", "flow")}}


def export(s, out: Path, reported_interval_s: int) -> dict:
    """Save the API's answers for the website. Error answers are saved too (they carry an "error" field)."""
    from fastapi.testclient import TestClient

    from .api import Backend, create_app

    b = Backend(s, store=Store(s.database_url))
    app = create_app(settings=s, backend=b)
    out.mkdir(parents=True, exist_ok=True)
    written = {}
    with TestClient(app) as client:
        for name, path in EXPORTS.items():
            r = client.get(path)
            try:
                body = r.json()
            except ValueError:
                body = {"error": "no_answer", "message": f"HTTP {r.status_code}"}
            if r.status_code >= 400 and isinstance(body, dict) and "error" not in body:
                body = {"error": "http", "message": f"HTTP {r.status_code}", **body}
            if name == "status.json":
                body = static_status(body, reported_interval_s)
            tmp = out / (name + ".tmp")
            tmp.write_text(json.dumps(body, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
            tmp.replace(out / name)
            written[name] = r.status_code
    return written


def static_status(st: dict, reported_interval_s: int) -> dict:
    """The status answer, marked as static files: no map tiles or on-demand requests, and the schedule's real pace."""
    st = dict(st)
    st["service"] = "Kulai Emergency Response live traffic (GitHub Actions schedule, static files on GitHub Pages)"
    st["static"] = True
    st["tiles"] = False
    st["onDemand"] = False
    st["note"] = ("Collected by a scheduled GitHub Actions run (about every 20 minutes; GitHub may start a run later) and "
                  "published as static files. A configured key is not proof of access: data counts as live only after a "
                  "TomTom request succeeded (see lastSuccessfulCollection and realDataCheck).")
    c = dict(st.get("collector") or {})
    for k in ("incidentsIntervalSeconds", "flowIntervalSeconds"):
        if c.get(k):
            c[k] = max(int(c[k]), reported_interval_s)
    c["schedule"] = "GitHub Actions, about every 20 minutes"
    c["exportedAt"] = now_iso()
    st["collector"] = c
    return st


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="GitHub-only live traffic: one collection run, saved as static files")
    ap.add_argument("--out", required=True, help="folder for the JSON files (inside the built website)")
    ap.add_argument("--no-collect", action="store_true", help="only export what is stored (no TomTom request)")
    ap.add_argument("--now", action="store_true", help="collect at once (a run started by hand), within the monthly limits")
    args = ap.parse_args(argv)
    s = load_settings()
    logs.setup_logging("snapshot", s)
    if not s.database_url:
        logs.error("DATABASE_URL is not set (the workflow uses a SQLite file, e.g. sqlite:////tmp/state/kulai.db)")
        return 2
    reported = int(os.environ.get("REPORTED_INTERVAL_SECONDS") or DEFAULT_REPORTED_INTERVAL_S)
    store = Store(s.database_url)
    store.init_schema()
    t0 = time.time()
    result = {"collected": None}
    if not args.no_collect and s.tomtom_key:
        n = store.close_dangling_runs()
        if n:
            logs.warn("runs interrupted by an earlier stop were marked failed", count=n)
        try:
            result["collected"] = collect(s, store, now=args.now)
        except Exception as e:  # noqa: BLE001  (a failed run still publishes the last data, marked by its age)
            logs.error("collection failed", error=s.redact(repr(e))[:500])
    elif not s.tomtom_key:
        logs.warn("TOMTOM_API_KEY is not set: exporting without collecting (the website shows that live traffic is not set up)")
    store.close()
    result["files"] = export(s, Path(args.out), reported)
    result["seconds"] = round(time.time() - t0, 1)
    logs.info("snapshot written", out=str(args.out), **{k: v for k, v in result.items() if k != "collected"},
              incidents=(result["collected"] or {}).get("incidents"), flow=(result["collected"] or {}).get("flow"))
    print(json.dumps(result, indent=2, default=str))
    return 0


if __name__ == "__main__":
    sys.exit(main())
