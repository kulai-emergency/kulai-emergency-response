#!/usr/bin/env python3
"""Check the live traffic files of GitHub-only mode from outside (used by the scheduled GitHub Action).

    python backend/scripts/check_static.py https://your-name.github.io/kulai-emergency-response/

Exit 0 only when traffic/status.json is published, the last incident and speed collections are recent (the schedule
runs about every 20 minutes, so older than 60 minutes counts as stopped) and real TomTom data has been verified.
Standard library only.
"""
from __future__ import annotations

import json
import sys
import time
import urllib.request
from datetime import datetime, timezone

MAX_AGE_MIN = 60


def age_min(iso):
    if not iso:
        return None
    t = datetime.fromisoformat(iso.replace("Z", "+00:00"))
    return (datetime.now(timezone.utc) - t).total_seconds() / 60


def main() -> int:
    if len(sys.argv) < 2:
        print(__doc__)
        return 2
    url = sys.argv[1].rstrip("/") + f"/traffic/status.json?t={int(time.time())}"
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "kulai-health-check"}), timeout=60) as r:
            st = json.load(r)
    except Exception as e:  # noqa: BLE001
        print(f"FAIL: {url} could not be read ({e}). Has the Publish website workflow run with the TOMTOM_API_KEY secret?")
        return 1
    c = st.get("collector") or {}
    last = c.get("lastSuccessfulCollection") or {}
    problems = []
    for kind in ("incidents", "speeds"):
        a = age_min(last.get(kind))
        print(f"last {kind}: {last.get(kind)} ({'never' if a is None else f'{a:.0f} min ago'})")
        if a is None or a > MAX_AGE_MIN:
            problems.append(f"{kind} not collected in the last {MAX_AGE_MIN} min")
    run = c.get("lastRun") or {}
    if run.get("status") not in (None, "ok"):
        problems.append(f"last run {run.get('kind')}: {run.get('status')} {run.get('error') or ''}".strip())
    v = c.get("realDataCheck") or {}
    print("real TomTom data:", "VERIFIED" if v.get("verified") else "NOT VERIFIED", "-", v.get("note", ""))
    if not v.get("verified"):
        problems.append("real TomTom data not verified yet")
    for p in problems:
        print("PROBLEM:", p)
    print("OK" if not problems else "FAIL")
    return 0 if not problems else 1


if __name__ == "__main__":
    sys.exit(main())
