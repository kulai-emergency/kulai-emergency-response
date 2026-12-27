"""Worker: pacing, collection, analysis, de-duplicated alerts, error handling, restarts, and no secret in the database."""
import json
from datetime import datetime, timezone

from sqlalchemy import text

from fake_providers import TEST_TELEGRAM_TOKEN, TEST_TOMTOM_KEY
from kulai_traffic.config import load_settings
from kulai_traffic.tomtom import TomTom
from kulai_traffic.worker import Worker, paced_interval


def make_worker(settings, store, net, boundary):
    tt = TomTom(settings.tomtom_key, settings.tomtom_base, redact=settings.redact, sleep=lambda s: None)
    w = Worker(settings, store, net, boundary, tomtom=tt)
    w.ensure_points()
    return w


def test_pacing_free_tier_mid_month():
    now = datetime(2026, 12, 1, 0, 0, tzinfo=timezone.utc)
    inc = paced_interval(300, 1, 2500, 0, now)
    assert inc["paced"] and 1000 < inc["intervalS"] < 1100  # 31 days / 2500 requests ≈ 17.9 min
    flow = paced_interval(300, 8, 18000, 0, now)
    assert flow["paced"] and 1150 < flow["intervalS"] < 1250  # 8 points per cycle within 18,000 ≈ 19.8 min
    assert paced_interval(300, 1, 1_000_000, 0, now) == {"intervalS": 300, "paced": False}
    done = paced_interval(300, 8, 18000, 17995, now)
    assert done["intervalS"] is None and done["resumesAt"].startswith("2027-01-01")
    assert paced_interval(300, 1, 2500, 0, now, pacing=False)["intervalS"] == 300


def test_normal_cycle_stores_everything(settings, store, net, boundary, fake):
    w = make_worker(settings, store, net, boundary)
    r = w.tick(force=True)
    assert r["incidents"]["total"] == 1 and r["flow"] == {"requested": 8, "succeeded": 8}
    snap = store.latest_analysis()
    assert snap["severity"] in ("normal", "moderate") and not snap["stale"]["incidents"] and not snap["stale"]["flow"]
    assert len(snap["routes"]) == 7 and all(set(p["byCategory"]) == {"fire", "health", "police"} for p in snap["routes"])
    assert all(r_["ok"] for p in snap["routes"] for r_ in p["byCategory"].values())
    assert store.used("incidents") == 1 and store.used("flow") == 8
    v = store.get_meta("live_verification")
    assert v["verified"] is False and "NOT verified" in v["note"]  # answers came from the test double, not api.tomtom.com
    assert store.get_meta("worker_heartbeat")["at"]


def test_alerts_open_once_then_clear(settings, store, net, boundary, fake):
    fake.scenario("congested")
    w = make_worker(settings, store, net, boundary)
    w.tick(force=True)
    keys1 = {a["key"] for a in store.open_alerts()}
    assert {"closure:TEST-closure-1", "jam:TEST-jam-1"} <= keys1
    msgs1 = len(fake.state.telegram)
    assert msgs1 >= len(keys1)
    w.tick(force=True)  # same conditions: no new alert for the same keys; "slow" needs two readings in a row
    keys2 = {a["key"] for a in store.open_alerts()}
    assert keys1 <= keys2 and "slow" in keys2
    new_titles = [m["text"] for m in fake.state.telegram[msgs1:]]
    assert not any("TEST-closure" in t or "T1, Test A to Test B" in t for t in new_titles)
    assert len(store.open_alerts()) == len(keys2)
    fake.scenario("normal")
    w.tick(force=True)
    assert {a["key"] for a in store.open_alerts()} >= {"closure:TEST-closure-1"}  # absent once: kept
    w.tick(force=True)
    left = {a["key"] for a in store.open_alerts()}
    assert "closure:TEST-closure-1" not in left and "jam:TEST-jam-1" not in left
    assert any("Cleared" in m["text"] for m in fake.state.telegram)


def test_key_refused_raises_system_alert_and_backs_off(settings, store, net, boundary, fake):
    fake.scenario("keyfail")
    w = make_worker(settings, store, net, boundary)
    w.tick(force=True)
    assert any(a["key"] == "system:key" and a["level"] == "critical" for a in store.open_alerts())
    assert w.next_incidents - datetime.now(timezone.utc).timestamp() > 1700
    runs = store.recent_runs(5)
    assert any(r["status"] == "failed" and TEST_TOMTOM_KEY not in (r["error"] or "") for r in runs)
    fake.scenario("normal")
    w.tick(force=True)
    assert not any(a["key"] == "system:key" for a in store.open_alerts())


def test_rate_limit_waits_for_retry_after(settings, store, net, boundary, fake):
    fake.scenario("ratelimit")
    w = make_worker(settings, store, net, boundary)
    w.tick(force=True)
    assert any(a["key"] == "system:rate" for a in store.open_alerts())
    assert w.next_incidents - datetime.now(timezone.utc).timestamp() >= 110
    assert len(fake.calls("flow")) == 1  # the flow run stops at the first 429 instead of using up the budget
    assert store.used("flow") == 1


def test_budget_exhausted_makes_no_request(env, net, boundary, fake, db_url):
    s = load_settings({**env, "TOMTOM_MONTHLY_LIMIT_INCIDENTS": "1", "TOMTOM_MONTHLY_LIMIT_FLOW": "5"})
    from kulai_traffic.db import Store
    store = Store(s.database_url)
    store.init_schema()
    w = make_worker(s, store, net, boundary)
    w.tick(force=True)
    assert len(fake.calls("incidents")) == 1 and len(fake.calls("flow")) == 0  # 8 points do not fit in 5 * 0.9
    w.tick(force=True)
    assert len(fake.calls("incidents")) == 1
    keys = {a["key"] for a in store.open_alerts()}
    assert {"system:budget:incidents", "system:budget:flow"} <= keys
    iv = w.intervals()
    assert iv["incidents"]["intervalS"] is None and iv["incidents"]["resumesAt"]
    store.close()


def test_restart_resumes_without_burst(settings, store, net, boundary, fake):
    w = make_worker(settings, store, net, boundary)
    w.tick(force=True)
    n = len(fake.calls())
    w2 = make_worker(settings, store, net, boundary)  # a new process after a crash or deploy
    w2.resume_schedule()
    w2.tick()
    assert len(fake.calls()) == n
    assert w2.next_incidents > datetime.now(timezone.utc).timestamp()


def test_flaky_provider_recovers(settings, store, net, boundary, fake):
    fake.scenario("flaky")
    w = make_worker(settings, store, net, boundary)
    r = w.tick(force=True)
    assert r["incidents"] is not None and r["flow"]["succeeded"] == 8


def test_stale_data_is_not_current(settings, store, net, boundary, fake):
    w = make_worker(settings, store, net, boundary)
    w.tick(force=True)
    later = datetime.now(timezone.utc).replace(microsecond=0)
    from datetime import timedelta
    w.clock = lambda: later + timedelta(hours=3)
    w.analyse_now()
    snap = store.latest_analysis()
    assert snap["stale"] == {"incidents": True, "flow": True} and snap["severity"] == "unknown"
    assert snap["flow"]["points"] == 0 and snap["routes"] == []


def test_no_secret_stored(settings, store, net, boundary, fake):
    fake.scenario("congested")
    w = make_worker(settings, store, net, boundary)
    w.tick(force=True)
    with store.engine.connect() as c:
        for t in ("meta", "api_usage", "collection_runs", "latest_snapshots", "incidents", "monitoring_points", "flow_observations",
                  "analyses", "alerts", "reports", "signals"):
            for row in c.execute(text(f"SELECT * FROM {t}")):
                blob = json.dumps([str(v) for v in row])
                assert TEST_TOMTOM_KEY not in blob and TEST_TELEGRAM_TOKEN not in blob, t


def test_config_problems():
    s = load_settings({"DATABASE_URL": "sqlite:///x.db"})
    assert any("TOMTOM_API_KEY" in p for p in s.problems("worker"))
    assert s.problems("api") == []
    assert any("DATABASE_URL" in p for p in load_settings({}).problems("api"))


def test_ai_report_uses_facts_and_cap(env, net, boundary, fake):
    from fake_providers import TEST_ANTHROPIC_KEY
    from kulai_traffic.db import Store
    s = load_settings({**env, "ANTHROPIC_API_KEY": TEST_ANTHROPIC_KEY, "AI_MAX_REPORTS_PER_DAY": "1"})
    store = Store(s.database_url)
    store.init_schema()
    fake.scenario("congested")
    w = make_worker(s, store, net, boundary)
    w.tick(force=True)
    assert len(fake.state.anthropic) == 1
    req = fake.state.anthropic[0]
    assert req["model"] == "claude-haiku-5-5" and "Use ONLY the facts" in req["system"] and "never describe an incident as confirmed" in req["system"]
    facts = json.loads(req["messages"][0]["content"].split("\n", 1)[1])
    assert facts["incidents"]["closures"] == 1 and len(facts["emergencyRoutesToKeyPlaces"]) == 21
    assert store.latest_report("ai")["text"].startswith("TEST DOUBLE")
    w.tick(force=True)
    assert len(fake.state.anthropic) == 1  # daily cap of 1
    store.close()


# ------------------------------------------------------------------------------------------------ review findings
def _age(store, minutes, incidents=True, flow_point=None, all_flow=False):
    """Make stored data look `minutes` old (as if collections had stopped)."""
    from datetime import timedelta
    from sqlalchemy import update
    from kulai_traffic.db import flow_t, now_iso, runs_t, snap_t
    old = now_iso(datetime.now(timezone.utc) - timedelta(minutes=minutes))
    with store.engine.begin() as c:
        if incidents:
            c.execute(update(snap_t).where(snap_t.c.kind == "incidents").values(retrieved_at=old))
        if flow_point:
            c.execute(update(flow_t).where(flow_t.c.point_id == flow_point).values(retrieved_at=old))
        if all_flow:
            c.execute(update(flow_t).values(retrieved_at=old))
            c.execute(update(runs_t).values(finished_at=old, started_at=old))


def test_alerts_not_cleared_when_incident_data_is_missing(settings, store, net, boundary, fake):
    fake.scenario("congested")
    w = make_worker(settings, store, net, boundary)
    w.tick(force=True)
    assert "closure:TEST-closure-1" in {a["key"] for a in store.open_alerts()}
    sent = len(fake.state.telegram)
    _age(store, 120)  # incident collection stopped two hours ago; speeds still arrive
    w.analyse_now()
    w.analyse_now()
    w.analyse_now()
    keys = {a["key"] for a in store.open_alerts()}
    assert {"closure:TEST-closure-1", "jam:TEST-jam-1", "accident:TEST-accident-1"} <= keys
    assert not any("Cleared" in m["text"] for m in fake.state.telegram[sent:])
    assert store.latest_analysis()["stale"]["incidents"] is True


def test_outdated_reading_is_left_out(settings, store, net, boundary, fake):
    w = make_worker(settings, store, net, boundary)
    w.tick(force=True)
    pid = store.active_points()[0]["id"]
    _age(store, 300, incidents=False, flow_point=pid)
    w.analyse_now()
    snap = store.latest_analysis()
    assert snap["flow"]["points"] == 7 and snap["flow"]["outdatedPoints"] == 1
    assert pid not in {p["pointId"] for p in snap["flow"]["list"]}
    assert snap["stale"]["flow"] is False


def test_storage_failure_does_not_repeat_requests(settings, store, net, boundary, fake, monkeypatch):
    w = make_worker(settings, store, net, boundary)

    def boom(*a, **k):
        raise RuntimeError("disk full (test)")

    monkeypatch.setattr(store, "save_incidents", boom)
    for _ in range(4):
        w.tick()
    assert len(fake.calls("incidents")) == 1
    assert store.last_run("incidents")["status"] == "failed" and "storing failed" in store.last_run("incidents")["error"]


def test_retries_count_against_the_budget(settings, store, net, boundary, fake):
    fake.scenario("flaky")  # the first request of each kind answers HTTP 503, then it works
    w = make_worker(settings, store, net, boundary)
    w.tick(force=True)
    assert len(fake.calls("incidents")) == 2 and store.used("incidents") == 2
    assert store.used("flow") == len(fake.calls("flow")) == 9


def test_retry_stops_at_the_monthly_limit(env, net, boundary, fake):
    from kulai_traffic.db import Store
    s = load_settings({**env, "TOMTOM_MONTHLY_LIMIT_INCIDENTS": "1"})
    store = Store(s.database_url)
    store.init_schema()
    fake.scenario("down")
    w = make_worker(s, store, net, boundary)
    w.tick(force=True)
    assert len(fake.calls("incidents")) == 1 and store.used("incidents") == 1
    store.close()


def test_database_password_with_special_characters():
    s = load_settings({"DATABASE_URL": "postgresql://postgres.abcd:pa55word@xyz/q@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres", "TOMTOM_API_KEY": "k" * 32})
    assert any("percent-encoded" in p for p in s.problems("worker"))
    msg = s.redact("could not translate host name \"xyz/q@aws-0-ap-southeast-1\" for postgresql://postgres.abcd:pa55word@xyz/q@aws-0 pa55word")
    assert "pa55word" not in msg and "postgres.abcd:" not in msg
    ok = load_settings({"DATABASE_URL": "postgresql://postgres.abcd:Pa55%40word@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres"})
    assert ok.problems("api") == []
    assert "Pa55%40word" not in ok.redact("postgresql://postgres.abcd:Pa55%40word@aws-0") and "Pa55@word" not in ok.redact("Pa55@word")
    assert load_settings({"TELEGRAM_BOT_TOKEN": "none", "ANTHROPIC_API_KEY": "-"}).telegram_token == ""


def test_telegram_errors_do_not_show_chat_ids(env, net, boundary, fake):
    from kulai_traffic.db import Store
    s = load_settings({**env, "TELEGRAM_BOT_TOKEN": "999:WRONG-token-for-test", "TELEGRAM_CHAT_IDS": "-100123456789"})
    store = Store(s.database_url)
    store.init_schema()
    fake.scenario("congested")
    w = make_worker(s, store, net, boundary)
    w.tick(force=True)
    statuses = [a["notify_status"] or "" for a in store.open_alerts()]
    assert statuses and all("-100123456789" not in x for x in statuses) and any("chat 1 of 1" in x for x in statuses)
    store.close()


def test_heartbeat_during_slow_collection(settings, store, net, boundary, fake, monkeypatch):
    w = make_worker(settings, store, net, boundary)
    beats = []
    orig = w.heartbeat
    monkeypatch.setattr(w, "heartbeat", lambda **k: (beats.append(1), orig(**k)))
    w.tick(force=True)
    assert len(beats) >= 8 + 2  # one before each speed request, plus around the steps
