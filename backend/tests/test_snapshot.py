"""GitHub-only mode: the scheduled run collects (TEST DOUBLE providers) and saves the API's answers as static files."""
from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

from fake_providers import TEST_TOMTOM_KEY

BACKEND = Path(__file__).resolve().parents[1]


def run_snapshot(tmp_path, fake, out, extra=None, args=()):
    env = dict(os.environ)
    for k in ("TELEGRAM_BOT_TOKEN", "TELEGRAM_CHAT_IDS", "ANTHROPIC_API_KEY", "TEST_DATABASE_URL"):
        env.pop(k, None)
    env.update({"TOMTOM_API_KEY": TEST_TOMTOM_KEY, "TOMTOM_BASE_URL": fake.base, "DATABASE_URL": f"sqlite:///{tmp_path / 'state.db'}",
                "POLL_INTERVAL_SECONDS": "1200", "LOG_LEVEL": "WARNING", "PYTHONPATH": str(BACKEND)})
    env.update(extra or {})
    r = subprocess.run([sys.executable, "-m", "kulai_traffic.snapshot", "--out", str(out), *args], cwd=BACKEND, env=env, capture_output=True, text=True, timeout=180)
    assert r.returncode == 0, r.stdout + r.stderr
    return json.loads(r.stdout[r.stdout.index("{\n"):])


def test_scheduled_runs_collect_within_pacing_and_publish_files(tmp_path, fake):
    fake.reset()
    fake.scenario("congested")
    out = tmp_path / "traffic"
    first = run_snapshot(tmp_path, fake, out)
    assert first["collected"]["incidents"]["total"] == 3
    assert first["collected"]["flow"]["succeeded"] == 8
    names = {p.name for p in out.iterdir()}
    assert {"status.json", "incidents.json", "speeds.json", "summary.json", "alerts.json", "reports-latest.json"} <= names
    st = json.loads((out / "status.json").read_text())
    assert "Kulai" in st["service"] and st["static"] is True and st["tiles"] is False and st["onDemand"] is False
    assert st["configured"] is True
    c = st["collector"]
    assert c["mode"] == "cloud" and c["incidentsIntervalSeconds"] >= 1800 and c["flowIntervalSeconds"] >= 1800
    assert c["lastSuccessfulCollection"]["incidents"] and c["lastSuccessfulCollection"]["speeds"]
    assert c["realDataCheck"]["verified"] is False  # the test double is never real TomTom
    assert len(json.loads((out / "incidents.json").read_text())["features"]) == 3
    assert len(json.loads((out / "speeds.json").read_text())["features"]) == 8
    calls = len(fake.calls())
    # a second run soon after: the paced interval has not passed, so no TomTom request, but the files are refreshed
    second = run_snapshot(tmp_path, fake, out)
    assert second["collected"]["incidents"] is None and second["collected"]["flow"] is None
    assert len(fake.calls()) == calls
    st2 = json.loads((out / "status.json").read_text())
    assert st2["usage"]["incidents"] == 1 and st2["usage"]["flow"] == 8
    assert st2["collector"]["lastSuccessfulCollection"] == c["lastSuccessfulCollection"]
    for p in out.iterdir():
        assert TEST_TOMTOM_KEY not in p.read_text(), p.name


def test_without_key_publishes_not_configured(tmp_path, fake):
    fake.reset()
    out = tmp_path / "traffic"
    r = run_snapshot(tmp_path, fake, out, {"TOMTOM_API_KEY": ""})
    assert r["collected"] is None
    st = json.loads((out / "status.json").read_text())
    assert st["configured"] is False
    assert not fake.calls()
    inc = json.loads((out / "incidents.json").read_text())
    assert "error" in inc  # the website shows "no data", never invented traffic


def test_run_by_hand_collects_at_once(tmp_path, fake):
    fake.reset()
    out = tmp_path / "traffic"
    run_snapshot(tmp_path, fake, out)
    calls = len(fake.calls())
    again = run_snapshot(tmp_path, fake, out, args=["--now"])  # e.g. right after the key was fixed
    assert again["collected"]["incidents"] is not None and again["collected"]["flow"]["requested"] == 8
    assert len(fake.calls()) > calls
    st = json.loads((out / "status.json").read_text())
    assert st["usage"]["incidents"] == 2  # still counted against the month's limit
