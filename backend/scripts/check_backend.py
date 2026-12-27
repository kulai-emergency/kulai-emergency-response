#!/usr/bin/env python3
"""Check the deployed backend from outside (used by the scheduled GitHub Action; works from any computer).

    python backend/scripts/check_backend.py https://kulai-traffic-api.onrender.com

Exit 0 only when: the service answers, the database is reachable, the worker is alive, the traffic data is fresh,
and real TomTom data has been verified. Standard library only, so it needs no installation.
"""
from __future__ import annotations

import json
import sys
import time
import urllib.error
import urllib.request


def get(url: str, tries: int = 4):
    last = None
    for i in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "kulai-health-check"}), timeout=90) as r:
                return r.status, json.load(r)
        except urllib.error.HTTPError as e:
            try:
                return e.code, json.load(e)
            except Exception:  # noqa: BLE001
                return e.code, None
        except Exception as e:  # noqa: BLE001  (a sleeping free instance can take a minute to wake)
            last = e
            time.sleep(15 * (i + 1))
    raise SystemExit(f"FAIL: {url} did not answer ({last})")


def main() -> int:
    if len(sys.argv) < 2:
        print(__doc__)
        return 2
    base = sys.argv[1].rstrip("/")
    problems = []
    code, h = get(base + "/healthz")
    print(f"/healthz -> HTTP {code}: {json.dumps(h)}")
    if code != 200 or not h:
        problems.append("the web service or its database is down")
    code, s = get(base + "/api/traffic/status")
    if code != 200 or not s:
        problems.append(f"/api/traffic/status answered HTTP {code}")
    else:
        c = s.get("collector", {})
        v = c.get("realDataCheck") or {}
        print(json.dumps({
            "workerAlive": c.get("alive"), "heartbeatAgeSeconds": c.get("heartbeatAgeSeconds"), "configError": c.get("configError"),
            "incidentsEverySeconds": c.get("incidentsIntervalSeconds"), "speedsEverySeconds": c.get("flowIntervalSeconds"), "paced": c.get("paced"),
            "lastSuccessfulCollection": c.get("lastSuccessfulCollection"), "realDataVerified": v.get("verified"), "usage": s.get("usage"),
        }, indent=2))
        if c.get("configError"):
            problems.append("worker configuration error: " + " ".join(c["configError"]))
        if not c.get("alive"):
            problems.append("the worker is not running (no heartbeat)")
        if h and h.get("status") != "ok":
            problems.append(f"traffic data is not fresh (health status {h.get('status')}, last incidents {h.get('lastSuccessfulIncidents')})")
        if not v.get("verified"):
            problems.append("real TomTom data has not been verified yet (" + (v.get("note") or "no successful real answer recorded") + ")")
    if problems:
        print("\nFAIL:\n- " + "\n- ".join(problems))
        return 1
    print("\nOK: backend up, worker running, data fresh, real TomTom data verified.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
