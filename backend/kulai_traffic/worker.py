"""Background traffic worker: runs on Render as a Background Worker, around the clock, independent of any browser.

Every cycle: TomTom incidents for the Kulai box (1 request) and live speeds at the monitoring points (1 request
each), stored in PostgreSQL; then the analysis, de-duplicated alerts (Telegram) and, when configured, an AI
situation report. The month's TomTom requests are kept within the configured limits (pacing), errors are retried,
and a stuck process exits so that Render starts it again.

    python -m kulai_traffic.worker            # run forever (Render start command)
    python -m kulai_traffic.worker --once     # one full cycle now, print a summary, exit
"""
from __future__ import annotations

import argparse
import json
import os
import signal
import sys
import threading
import time
from datetime import datetime, timedelta, timezone

from . import __version__, logs
from .alerts import Alerts
from .analysis import Boundary, alert_candidates, analyse, incident_points, summary_of
from .config import Settings, is_real_tomtom, load_settings
from .db import Store, now_iso, parse_iso
from .network import Network, load_network
from .reports import Reporter
from .telegram import Telegram, escape
from .tomtom import ATTRIBUTION, ProviderError, TomTom, parse_incident

TICK_S = 15


def paced_interval(configured_s: int, per_cycle: int, limit: int, used: int, now: datetime, pacing: bool = True) -> dict:
    """Seconds between cycles that keep the rest of the month within `limit`, or None when the limit is used up."""
    if per_cycle <= 0:
        return {"intervalS": configured_s, "paced": False}
    month_end = (now.replace(day=1, hour=0, minute=0, second=0, microsecond=0) + timedelta(days=32)).replace(day=1)
    remaining = limit - used
    if remaining < per_cycle:
        return {"intervalS": None, "paced": True, "resumesAt": now_iso(month_end), "reason": "monthly limit reached"}
    if not pacing:
        return {"intervalS": configured_s, "paced": False}
    cycles = remaining // per_cycle
    min_s = (month_end - now).total_seconds() / cycles
    if min_s > configured_s:
        return {"intervalS": int(min_s) + 1, "paced": True, "reason": "keeps this month within the request limit"}
    return {"intervalS": configured_s, "paced": False}


class Worker:
    def __init__(self, s: Settings, store: Store, net: Network, boundary: Boundary, tomtom: TomTom | None = None,
                 telegram: Telegram | None = None, reporter: Reporter | None = None, clock=lambda: datetime.now(timezone.utc)):
        self.s = s
        self.store = store
        self.net = net
        self.boundary = boundary
        self.tomtom = tomtom or TomTom(s.tomtom_key, s.tomtom_base, s.tomtom_timeout_s, redact=s.redact)
        self.telegram = telegram or Telegram(s.telegram_token, s.telegram_chat_ids, s.telegram_base, redact=s.redact)
        self.alerts = Alerts(store, self.telegram, s)
        self.reporter = reporter or Reporter(s, store)
        self.clock = clock
        self.next_incidents = 0.0
        self.next_flow = 0.0
        self.last_ai = 0.0
        self.last_tick = time.monotonic()
        self.iv: dict = {}
        self.stopping = False
        self.tomtom.retry_guard = self._retry_guard

    def _retry_guard(self, path: str) -> bool:
        """Called before each retry of a TomTom request: retries count against the month's budget like any request."""
        if "incidentDetails" in path:
            ok = self.store.take_budget("incidents", 1, self.s.monthly["incidents"])
        elif "flowSegmentData" in path:
            ok = self.store.take_budget("flow", 1, self.s.flow_limit_for_collector)
        else:
            return False
        if not ok:
            logs.warn("TomTom retry skipped: monthly request limit reached", path=path.split("?")[0])
        return ok

    # ------------------------------------------------------------------------------------------------ points + pacing
    def ensure_points(self) -> list[dict]:
        sig = f"{self.net.meta.get('osmTimestamp')}|{self.net.n_edges}|{len(self.net.monitoring_points)}"
        if self.store.get_meta("points_signature") != sig or not self.store.active_points():
            self.store.replace_points(self.net.monitoring_points)
            self.store.set_meta("points_signature", sig)
            logs.info("monitoring points stored", count=len(self.net.monitoring_points))
        return self.store.active_points()

    def intervals(self) -> dict:
        now = self.clock()
        pts = min(self.s.flow_points_per_cycle, len(self.store.active_points()))
        inc = paced_interval(self.s.interval_s, 1, self.s.monthly["incidents"], self.store.used("incidents"), now, self.s.pacing)
        flow = paced_interval(self.s.interval_s, pts, self.s.flow_limit_for_collector, self.store.used("flow"), now, self.s.pacing)
        self.iv = {"incidents": inc, "flow": flow, "flowPoints": pts}
        return self.iv

    # ------------------------------------------------------------------------------------------------ provider errors
    def _on_error(self, kind: str, e: Exception):
        ms = self.s.language == "ms"
        wait = 0
        if isinstance(e, ProviderError) and e.kind == "rate_limited":
            wait = max(60, e.retry_after_s or 600)
            self.alerts.raise_system("system:rate", "warning", "TomTom: had kuota dicapai (HTTP 429)" if ms else "TomTom: quota or rate limit reached (HTTP 429)",
                                     f"Permintaan seterusnya selepas {round(wait / 60)} minit. Semak penggunaan di MyTomTom." if ms else f"Next request in {round(wait / 60)} min. Check usage in MyTomTom.")
        elif isinstance(e, ProviderError) and e.kind == "key_refused":
            wait = 1800
            self.alerts.raise_system("system:key", "critical", "TomTom menolak kunci API pelayan" if ms else "TomTom refused the server's API key", self.s.redact(str(e)))
        if wait:
            t = time.time() + wait
            if kind == "incidents":
                self.next_incidents = max(self.next_incidents, t)
            else:
                self.next_flow = max(self.next_flow, t)

    def _on_ok(self):
        self.alerts.resolve_system("system:key")
        self.alerts.resolve_system("system:rate")

    def _record_verification(self, kind: str, detail: dict):
        """First real answers from api.tomtom.com are recorded: this is what 'live traffic verified' means."""
        v = self.store.get_meta("live_verification") or {}
        real = is_real_tomtom(self.s.tomtom_base)
        v[kind] = {"at": now_iso(), "baseUrl": self.s.tomtom_base, "realTomTom": real, **detail}
        v["verified"] = bool(real and v.get("incidents", {}).get("realTomTom") and v.get("flow", {}).get("realTomTom"))
        v["note"] = ("Real TomTom answers were received for incidents and speeds." if v["verified"]
                     else "Waiting for successful real TomTom answers for both incidents and speeds." if real
                     else "Answers came from a test server, not api.tomtom.com: live traffic is NOT verified.")
        self.store.set_meta("live_verification", v)

    # ------------------------------------------------------------------------------------------------ collection
    def collect_incidents(self):
        ms = self.s.language == "ms"
        if not self.store.take_budget("incidents", 1, self.s.monthly["incidents"]):
            logs.warn("incidents skipped: monthly request limit reached", limit=self.s.monthly["incidents"])
            self.alerts.raise_system("system:budget:incidents", "warning", "Had bulanan permintaan insiden TomTom telah dicapai" if ms else "Monthly TomTom incident request limit reached",
                                     f"Had {self.s.monthly['incidents']} (TOMTOM_MONTHLY_LIMIT_INCIDENTS). Pengumpulan bersambung bulan depan." if ms
                                     else f"Limit {self.s.monthly['incidents']} (TOMTOM_MONTHLY_LIMIT_INCIDENTS). Collection resumes next month or after the limit is raised.")
            return None
        self.alerts.resolve_system("system:budget:incidents")
        run = self.store.start_run("incidents")
        try:
            features = self.tomtom.incidents(self.s.bbox)
        except Exception as e:  # noqa: BLE001
            self.store.finish_run(run, "failed", 1, 0, self.s.redact(str(e))[:500])
            logs.warn("incidents failed", run=run, kind=getattr(e, "kind", "error"), error=str(e))
            self._on_error("incidents", e)
            return None
        at = now_iso()
        parsed = []
        for i, f in enumerate(features):
            p = parse_incident(f, i)
            p["inside"] = any(self.boundary.inside(c[0], c[1]) for c in incident_points(p["geometry"]) if c and len(c) >= 2)
            parsed.append(p)
        fc = {
            "type": "FeatureCollection", "features": features, "retrievedAt": at, "bbox": list(self.s.bbox),
            "source": "TomTom Traffic Incident Details v5 (timeValidityFilter=present)", "attribution": ATTRIBUTION,
            "note": "Bounding box is approximate, not the district boundary. An empty list means no incidents were reported, not that there are none. Collected by the background worker.",
        }
        try:
            self.store.save_incidents(run, at, fc, parsed)
        except Exception as e:  # noqa: BLE001
            logs.error("incidents received but could not be stored", run=run, error=self.s.redact(str(e))[:300])
            try:
                self.store.finish_run(run, "failed", 1, 0, "storing failed: " + self.s.redact(str(e))[:300])
            except Exception:  # noqa: BLE001
                pass
            return None
        counts = {"total": len(parsed), "inside": sum(p["inside"] for p in parsed), "closures": sum(1 for p in parsed if p["inside"] and p["category"] == 8),
                  "accidents": sum(1 for p in parsed if p["inside"] and p["category"] == 1), "jams": sum(1 for p in parsed if p["inside"] and p["category"] == 6)}
        self.store.finish_run(run, "ok", 1, 1, detail=counts)
        self._on_ok()
        self._record_verification("incidents", {"incidentsReturned": len(parsed)})
        logs.info("incidents stored", run=run, **counts)
        return counts

    def collect_flow(self):
        ms = self.s.language == "ms"
        pts = self.store.active_points()[: self.s.flow_points_per_cycle]
        if not pts:
            return None
        limit = self.s.flow_limit_for_collector
        if not self.store.take_budget("flow", len(pts), limit):
            logs.warn("flow skipped: monthly request limit reached", limit=limit)
            self.alerts.raise_system("system:budget:flow", "warning", "Had bulanan permintaan kelajuan TomTom telah dicapai" if ms else "Monthly TomTom speed request limit reached",
                                     f"Had {limit} untuk pengumpul." if ms else f"Limit {limit} for the worker (TOMTOM_MONTHLY_LIMIT_FLOW minus the share kept for the dashboard).")
            return None
        self.alerts.resolve_system("system:budget:flow")
        run = self.store.start_run("flow")
        ok = sent = 0
        halt = None
        for p in pts:
            if self.stopping or halt:
                break
            self.heartbeat()
            sent += 1
            try:
                o = self.tomtom.flow_segment(p["lat"], p["lon"])
                o["retrievedAt"] = now_iso()
                self.store.save_flow(run, p["id"], o)
                ok += 1
            except ProviderError as e:
                if e.kind in ("key_refused", "rate_limited"):
                    halt = e
                else:
                    logs.warn("flow point failed", point=p["id"], error=str(e))
            except Exception as e:  # noqa: BLE001
                logs.warn("flow point failed", point=p["id"], error=self.s.redact(str(e)))
        self.store.return_budget("flow", len(pts) - sent)
        status = "ok" if ok == len(pts) else "partial" if ok else "failed"
        err = self.s.redact(str(halt)) if halt else (f"{sent - ok} point(s) failed" if ok < sent else None)
        self.store.finish_run(run, status, sent, ok, err)
        logs.info("flow stored", run=run, requested=sent, succeeded=ok)
        if halt:
            self._on_error("flow", halt)
        elif ok:
            self._on_ok()
            self._record_verification("flow", {"pointsOk": ok, "pointsRequested": sent})
        return {"requested": sent, "succeeded": ok}

    # ------------------------------------------------------------------------------------------------ analysis
    def analyse_now(self, trigger: str = "cycle") -> dict:
        now = self.clock()
        prev30 = self.store.analysis_before(now_iso(now - timedelta(minutes=25)))
        prev_last = self.store.analysis_before(now_iso(now))
        eff = {"incidentsS": (self.iv.get("incidents") or {}).get("intervalS"), "flowS": (self.iv.get("flow") or {}).get("intervalS")}
        snap, _ = analyse(self.net, self.boundary, self.s, self.store.get_snapshot("incidents"), self.store.latest_flow(), prev30, eff, now)
        self.store.save_analysis(snap, summary_of(snap))
        res = self.alerts.reconcile(alert_candidates(snap, prev_last, self.s), fresh={"incidents": not snap["stale"]["incidents"], "flow": not snap["stale"]["flow"]})
        triggered = bool(res["opened"] or res["escalated"])
        due_ai = self.s.ai_every_minutes > 0 and time.time() - self.last_ai >= self.s.ai_every_minutes * 60
        if (triggered and self.s.ai_on_alert) or due_ai or trigger == "once":
            self.last_ai = time.time()
            rep = self.reporter.write(snap, "alert" if triggered else "manual" if trigger == "once" else "schedule", self.store.open_alerts())
            if triggered and rep["kind"] == "ai" and self.telegram.enabled:
                ms = self.s.language == "ms"
                self.telegram.send(f"🤖 <b>{'Laporan situasi (AI, daripada data di atas)' if ms else 'Situation report (AI, from the data above)'}</b>\n{escape(rep['text'])}\n<i>Model: {escape(rep.get('model', ''))}</i>")
        logs.info("analysis stored", severity=snap["severity"], incidents=snap["incidents"]["insideBoundary"], points=snap["flow"]["points"],
                  opened=len(res["opened"]), cleared=len(res["cleared"]))
        return {"snap": snap, "alerts": res}

    def check_stale(self):
        ms = self.s.language == "ms"
        last = self.store.last_run("incidents", ok_only=True)
        eff = (self.iv.get("incidents") or {}).get("intervalS") or self.s.interval_s
        limit_min = max(self.s.stale_minutes, 3 * eff / 60)
        age = (self.clock() - parse_iso(last["finished_at"] or last["started_at"])).total_seconds() / 60 if last else float("inf")
        if age > limit_min and (last or self.store.recent_runs(1)):
            self.alerts.raise_system("system:stale", "warning", "Data trafik tidak dikemas kini" if ms else "Traffic data is not being updated",
                                     f"Pengumpulan insiden terakhir berjaya: {last['finished_at'] if last else 'tiada'}." if ms else f"Last successful incident collection: {last['finished_at'] if last else 'none'}.")
        elif age <= limit_min:
            self.alerts.resolve_system("system:stale")

    def heartbeat(self, **extra):
        self.last_tick = time.monotonic()  # progress: keeps the watchdog from ending a long but working cycle
        iv = self.iv
        self.store.set_meta("worker_heartbeat", {
            "at": now_iso(), "pid": os.getpid(), "version": __version__, "commit": self.s.commit or None,
            "configuredIntervalS": self.s.interval_s,
            "incidents": {"intervalS": (iv.get("incidents") or {}).get("intervalS"), "paced": bool((iv.get("incidents") or {}).get("paced")),
                          "resumesAt": (iv.get("incidents") or {}).get("resumesAt"), "nextAt": now_iso(datetime.fromtimestamp(self.next_incidents, timezone.utc)) if self.next_incidents else None},
            "flow": {"intervalS": (iv.get("flow") or {}).get("intervalS"), "paced": bool((iv.get("flow") or {}).get("paced")), "points": iv.get("flowPoints", 0),
                     "resumesAt": (iv.get("flow") or {}).get("resumesAt"), "nextAt": now_iso(datetime.fromtimestamp(self.next_flow, timezone.utc)) if self.next_flow else None},
            "limits": {**self.s.monthly, "flowForWorker": self.s.flow_limit_for_collector},
            "ai": {"enabled": self.reporter.enabled, "model": self.s.anthropic_model if self.reporter.enabled else None},
            "telegram": {"enabled": self.telegram.enabled},
            **extra,
        })

    def tick(self, force: bool = False) -> dict:
        self.last_tick = time.monotonic()
        iv = self.intervals()
        self.heartbeat()
        t = time.time()
        ran = {"incidents": None, "flow": None, "analysis": None}
        try:
            if force or (t >= self.next_incidents and iv["incidents"]["intervalS"]):
                # the next time is set before the request, so an error (even a crash in storing) never makes
                # requests more frequent than the paced interval
                self.next_incidents = max(self.next_incidents, t + (iv["incidents"]["intervalS"] or 3600))
                ran["incidents"] = self.collect_incidents()
                self.heartbeat()
            if iv["flowPoints"] and (force or (t >= self.next_flow and iv["flow"]["intervalS"])):
                self.next_flow = max(self.next_flow, t + (iv["flow"]["intervalS"] or 3600))
                ran["flow"] = self.collect_flow()
                self.heartbeat()
            if ran["incidents"] or ran["flow"] or force:
                ran["analysis"] = self.analyse_now("once" if force else "cycle")
            self.check_stale()
            last_purge = self.store.get_meta("last_purge")
            if not last_purge or (self.clock() - parse_iso(last_purge)).total_seconds() > 86400:
                p = self.store.purge(self.s.retention_days)
                self.store.set_meta("last_purge", now_iso())
                logs.info("retention purge", days=self.s.retention_days, **p)
        finally:
            self.heartbeat()
        return ran

    def resume_schedule(self):
        """After a restart, continue from the last stored runs (no burst of requests)."""
        iv = self.intervals()
        li, lf = self.store.last_run("incidents"), self.store.last_run("flow")
        if li and iv["incidents"]["intervalS"]:
            self.next_incidents = parse_iso(li["started_at"]).timestamp() + iv["incidents"]["intervalS"]
        if lf and iv["flow"]["intervalS"]:
            self.next_flow = parse_iso(lf["started_at"]).timestamp() + iv["flow"]["intervalS"]


def _standby(s: Settings, problems: list[str]):
    """Configuration error: stay up without calling TomTom (no restart loop); the website shows the cause."""
    for p in problems:
        logs.error(p)
    store = None
    db_ok = s.database_url and not any(p.startswith("DATABASE_URL") for p in problems)
    while True:
        try:
            if store is None and db_ok:
                store = Store(s.database_url)
                store.init_schema(attempts=1)
            if store:
                store.set_meta("worker_heartbeat", {"at": now_iso(), "pid": os.getpid(), "version": __version__, "configError": problems})
        except Exception as e:  # noqa: BLE001
            logs.warn("standby: database not reachable", error=s.redact(str(e))[:200])
            store = None
        time.sleep(60)


def main(argv=None):
    ap = argparse.ArgumentParser(description="Kulai live traffic worker")
    ap.add_argument("--once", action="store_true", help="run one full cycle now and exit")
    args = ap.parse_args(argv)
    s = load_settings()
    logs.setup_logging("worker", s)
    problems = s.problems("worker")
    if problems:
        _standby(s, problems)
        return
    store = Store(s.database_url)
    store.init_schema()
    n = store.close_dangling_runs()
    if n:
        logs.warn("runs interrupted by the previous stop were marked failed", count=n)
    t0 = time.time()
    net = load_network(s.data_dir)
    boundary = Boundary(json.loads((s.data_dir / "kulai_boundary.json").read_text(encoding="utf-8")))
    logs.info("road network loaded", seconds=round(time.time() - t0, 2), nodes=net.n_nodes, edges=net.n_edges, facilities=len(net.facilities))
    w = Worker(s, store, net, boundary)
    w.ensure_points()
    iv = w.intervals()
    logs.info("worker started", version=__version__, commit=s.commit or None, tomtom_key="set (not shown)", configured_interval_s=s.interval_s,
              incidents_interval_s=iv["incidents"]["intervalS"], flow_interval_s=iv["flow"]["intervalS"], flow_points=iv["flowPoints"],
              pacing=s.pacing, telegram=w.telegram.enabled, ai=w.reporter.enabled, real_tomtom=is_real_tomtom(s.tomtom_base))
    if iv["incidents"].get("paced") or iv["flow"].get("paced"):
        logs.warn("the monthly request limits do not allow the configured interval; collection is paced to stay within them",
                  incidents_interval_s=iv["incidents"]["intervalS"], flow_interval_s=iv["flow"]["intervalS"], limits=s.monthly)
    if args.once:
        r = w.tick(force=True)
        print(json.dumps({"incidents": r["incidents"], "flow": r["flow"], "severity": (r["analysis"] or {}).get("snap", {}).get("severity"),
                          "liveVerification": store.get_meta("live_verification")}, indent=2))
        return
    w.resume_schedule()

    def stop(sig, _frame):
        logs.info("stopping", signal=sig)
        w.stopping = True

    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)

    def watchdog():
        limit = max(3 * s.cycle_timeout_s, 600)
        while not w.stopping:
            time.sleep(30)
            idle = time.monotonic() - w.last_tick
            if idle > limit:
                logs.error("watchdog: the worker has been stuck; exiting so that Render starts it again", idle_s=round(idle))
                os._exit(2)

    threading.Thread(target=watchdog, daemon=True).start()
    failures = 0
    while not w.stopping:
        try:
            w.tick()
            failures = 0
        except Exception as e:  # noqa: BLE001  (a failed cycle never ends the worker; the next tick tries again)
            failures += 1
            logs.error("cycle failed", error=s.redact(repr(e))[:500], failures=failures)
            time.sleep(min(300, 15 * failures))
        for _ in range(TICK_S):
            if w.stopping:
                break
            time.sleep(1)
    store.close()
    logs.info("stopped")


if __name__ == "__main__":
    sys.exit(main())
