#!/usr/bin/env python3
"""Check live traffic with REAL TomTom data: 2 requests (incidents for the Kulai box, speed at one monitoring point).

Run it where the key already is, never paste the key into a chat:
  - on Render: kulai-traffic-worker > Shell >  python scripts/verify_live.py
  - on your own computer: put TOMTOM_API_KEY in your shell environment, then  python backend/scripts/verify_live.py

Prints VERIFIED only when both answers came from https://api.tomtom.com. With DATABASE_URL set, the result is also
stored, so the website's Status tab shows it. The worker records the same check by itself on its first real cycle.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from kulai_traffic.config import is_real_tomtom, load_settings  # noqa: E402
from kulai_traffic.db import Store, now_iso  # noqa: E402
from kulai_traffic.network import load_network  # noqa: E402
from kulai_traffic.tomtom import ProviderError, TomTom, parse_incident  # noqa: E402


def main() -> int:
    s = load_settings()
    if not s.tomtom_key:
        print("TOMTOM_API_KEY is not set in this environment. On Render, open the worker's Shell (the key is set there).")
        return 2
    real = is_real_tomtom(s.tomtom_base)
    tt = TomTom(s.tomtom_key, s.tomtom_base, s.tomtom_timeout_s, redact=s.redact)
    net = load_network(s.data_dir)
    pt = net.monitoring_points[0]
    out = {"baseUrl": s.tomtom_base, "realTomTom": real, "at": now_iso()}
    store = None
    if s.database_url and not s.problems("api"):
        try:
            store = Store(s.database_url)
            store.init_schema(attempts=3)
            # these 2 requests count against the same monthly budget as the worker's
            if not (store.take_budget("incidents", 1, s.monthly["incidents"]) and store.take_budget("flow", 1, s.monthly["flow"])):
                print("The monthly TomTom request limit set on this server is used up; not sending requests.")
                return 1
        except Exception as e:  # noqa: BLE001
            print(f"(database not used: {s.redact(str(e))[:200]})")
            store = None
    tt.retries = 1
    ok = True
    try:
        feats = tt.incidents(s.bbox)
        inc = [parse_incident(f, i) for i, f in enumerate(feats)]
        out["incidents"] = {"ok": True, "returned": len(inc), "examples": [f"{i['categoryLabel']}: {i['road'] or '(no road name)'}" for i in inc[:3]]}
    except ProviderError as e:
        ok = False
        out["incidents"] = {"ok": False, "error": f"{e.kind}: {e}"}
    try:
        o = tt.flow_segment(pt["lat"], pt["lon"])
        out["flow"] = {"ok": True, "point": f"{pt['road']} near {pt.get('placeName') or 'Kulai'}", "currentKmh": o["currentSpeed"], "freeFlowKmh": o["freeFlowSpeed"],
                       "confidence": o["confidence"], "segmentPoints": len(o["coordinates"])}
    except ProviderError as e:
        ok = False
        out["flow"] = {"ok": False, "error": f"{e.kind}: {e}"}
    print(json.dumps(out, indent=2))
    verified = ok and real
    if store:
        try:
            v = store.get_meta("live_verification") or {}
            v["manualCheck"] = {**out, "verified": verified}
            if verified:
                v.update({"incidents": {"at": out["at"], "baseUrl": s.tomtom_base, "realTomTom": True, "incidentsReturned": out["incidents"]["returned"]},
                          "flow": {"at": out["at"], "baseUrl": s.tomtom_base, "realTomTom": True, "pointsOk": 1, "pointsRequested": 1},
                          "verified": True, "note": "Real TomTom answers were received for incidents and speeds."})
            store.set_meta("live_verification", v)
            store.close()
        except Exception as e:  # noqa: BLE001
            print(f"(result not stored: {s.redact(str(e))[:200]})")
    if verified:
        print("\nVERIFIED: both requests were answered by api.tomtom.com with real data.")
        return 0
    if ok and not real:
        print(f"\nPASSED AGAINST {s.tomtom_base}, WHICH IS NOT TOMTOM: live traffic is NOT verified.")
        return 1
    print("\nNOT VERIFIED: see the errors above (key_refused = wrong key or API not enabled; rate_limited = quota used up).")
    return 1


if __name__ == "__main__":
    sys.exit(main())
