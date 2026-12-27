#!/usr/bin/env python3
"""Check render.yaml: both services present, secrets asked at creation (never written in the file), commands right."""
from __future__ import annotations

import sys
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[2]
SECRETS = {"TOMTOM_API_KEY", "DATABASE_URL", "TELEGRAM_BOT_TOKEN", "ANTHROPIC_API_KEY"}


def main() -> int:
    bp = yaml.safe_load((ROOT / "render.yaml").read_text())
    svc = {s["name"]: s for s in bp["services"]}
    errors = []
    w, a = svc.get("kulai-traffic-worker"), svc.get("kulai-traffic-api")
    if not w or w.get("type") != "worker":
        errors.append("kulai-traffic-worker (type worker) missing")
    if not a or a.get("type") != "web":
        errors.append("kulai-traffic-api (type web) missing")
    for s in (w, a):
        if not s:
            continue
        if s.get("runtime") != "python" or s.get("rootDir") != "backend" or s.get("region") != "singapore":
            errors.append(f"{s['name']}: runtime/rootDir/region")
        if s.get("autoDeployTrigger") not in ("checksPass", "commit", "off"):
            errors.append(f"{s['name']}: autoDeployTrigger")
        for e in s.get("envVars", []):
            if e.get("key") in SECRETS and "value" in e:
                errors.append(f"{s['name']}: {e['key']} must not have a value in render.yaml")
            if e.get("key") in SECRETS and not (e.get("sync") is False or "fromService" in e):
                errors.append(f"{s['name']}: {e['key']} must be sync: false or fromService")
    if w and "kulai_traffic.worker" not in w.get("startCommand", ""):
        errors.append("worker startCommand")
    if a and ("kulai_traffic.api:app" not in a.get("startCommand", "") or "$PORT" not in a.get("startCommand", "")):
        errors.append("web startCommand")
    if a and a.get("healthCheckPath") != "/healthz":
        errors.append("web healthCheckPath")
    if errors:
        print("render.yaml problems:\n- " + "\n- ".join(errors))
        return 1
    print("render.yaml OK: worker + web service, secrets asked at creation, health check /healthz.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
