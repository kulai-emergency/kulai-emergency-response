"""Browser tests of the website against the whole system running as separate processes (tests/stack.py):
the Leaflet live traffic page and the dashboard (frontend/, built with Vite) connected through backend-link.js.

Needs Chrome or Chromium (CHROME_PATH, /usr/bin/google-chrome, or Playwright's own browser). Skipped otherwise.
The providers are the TEST DOUBLE: the page must say the data is not verified live traffic.
"""
from __future__ import annotations

import json
import os
import re
import shutil
from pathlib import Path

import pytest

pw = pytest.importorskip("playwright.sync_api")
from stack import SITE_BUILD, Stack, ensure_site_built, free_port, wait_http  # noqa: E402

CHROME = os.environ.get("CHROME_PATH") or shutil.which("google-chrome") or shutil.which("chromium") or shutil.which("chromium-browser")
SHOTS = Path(os.environ.get("E2E_SCREENSHOTS", "/tmp/kulai-e2e-shots"))


@pytest.fixture(scope="module")
def stack(tmp_path_factory):
    db = os.environ.get("TEST_DATABASE_URL")
    if db:
        from kulai_traffic.db import Store, md
        s = Store(db)
        md.drop_all(s.engine)
        s.close()
    else:
        db = f"sqlite:///{tmp_path_factory.mktemp('e2e') / 'e2e.db'}"
    st = Stack(db, scenario="congested").start()
    try:
        st.wait_for(lambda: st.get("/api/traffic/status")["collector"]["lastSuccessfulCollection"]["speeds"], timeout=120)
        st.wait_for(lambda: st.get("/api/traffic/summary").get("routes"), timeout=60)
        yield st
    finally:
        st.stop_all()


@pytest.fixture(scope="module")
def browser():
    with pw.sync_playwright() as p:
        kw = {"args": ["--no-sandbox"]}
        if CHROME:
            kw["executable_path"] = CHROME
        try:
            b = p.chromium.launch(**kw)
        except Exception as e:  # noqa: BLE001
            pytest.skip(f"no browser: {e}")
        yield b
        b.close()


def open_page(browser, url, width=1400, height=900):
    ctx = browser.new_context(viewport={"width": width, "height": height})
    page = ctx.new_page()
    errors, requests = [], []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("request", lambda r: requests.append(r.url))
    # the map basemap comes from tile.openstreetmap.org; the test machine may be offline, so answer it locally
    page.route("https://tile.openstreetmap.org/**", lambda route: route.fulfill(status=204, body=""))
    page.route("https://fonts.googleapis.com/**", lambda route: route.fulfill(status=200, body="", content_type="text/css"))
    page.goto(url)
    return ctx, page, errors, requests


def test_live_traffic_page(stack, browser):
    SHOTS.mkdir(parents=True, exist_ok=True)
    ctx, page, errors, requests = open_page(browser, stack.web + "/live-traffic.html")
    page.wait_for_function("document.querySelectorAll('#roads-body tr.row').length >= 8", timeout=30000)
    fresh = page.inner_text("#fresh-text")
    assert fresh.startswith("Live"), fresh
    assert "not api.tomtom.com" in page.inner_text("#banner")
    rows = page.query_selector_all("#roads-body tr.row")
    assert len(rows) == 8
    levels = page.eval_on_selector_all("#roads-body .lvl", "els => els.map(e => e.className)")
    assert any("lvl-severe" in c for c in levels)
    # coloured lines on the map for each monitored road (white casing + colour)
    colours = page.evaluate("() => { const out = []; window.__KLT__.map.eachLayer(l => { if (l.options && l.options.color && l.getLatLngs) out.push(l.options.color); }); return out; }")
    assert "#DC2626" in colours
    assert "Critical" in page.inner_text("#sev") or "Severe" in page.inner_text("#sev")
    counts = page.inner_text("#counts")
    assert "closures" in counts and "accidents" in counts
    page.screenshot(path=str(SHOTS / "live-desktop-roads.png"))
    page.click("button[data-tab=incidents]")
    cards = page.query_selector_all("#incidents-list .card")
    assert len(cards) == 3
    txt = page.inner_text("#incidents-list")
    assert "Reported by TomTom" in txt and "Road closed" in txt and "Accident" in txt
    page.click("button[data-tab=routes]")
    page.wait_for_selector("#route-detail .eta")
    assert "fastest now" in page.inner_text("#route-detail")
    page.select_option("#place", "sedenak")
    page.click("#cat button[data-cat=police]")
    assert "Sedenak: Police" in page.inner_text("#route-detail")
    page.screenshot(path=str(SHOTS / "live-desktop-routes.png"))
    # click on the map: routes to that point
    # an empty spot on the map (no marker or line under it), inside the Kulai box
    xy = page.evaluate("() => { const m = window.__KLT__.map; const p = m.latLngToContainerPoint([1.585, 103.52]); const r = m.getContainer().getBoundingClientRect(); return [r.left + p.x, r.top + p.y]; }")
    page.mouse.click(xy[0], xy[1])
    page.wait_for_function("document.querySelector('#route-detail h3') && document.querySelector('#route-detail h3').textContent.startsWith('Selected point')", timeout=15000)
    page.click("button[data-tab=alerts]")
    assert "Road closed on an emergency corridor" in page.inner_text("#alerts-list")
    assert "TEST DOUBLE REPORT" in page.inner_text("#alerts-list")
    page.click("button[data-tab=status]")
    st = page.inner_text("#status-detail")
    assert "NOT VERIFIED" in st and "running" in st
    page.screenshot(path=str(SHOTS / "live-desktop-status.png"))
    # every request for data went to the backend, none to the page's own server
    assert not [u for u in requests if u.startswith(stack.web + "/api/")]
    assert [u for u in requests if u.startswith(stack.api + "/api/traffic/")]
    assert not errors, errors
    ctx.close()


def test_live_traffic_page_mobile(stack, browser):
    ctx, page, errors, _ = open_page(browser, stack.web + "/live-traffic.html", 390, 844)
    page.wait_for_function("document.querySelectorAll('#roads-body tr.row').length >= 8", timeout=30000)
    page.screenshot(path=str(SHOTS / "live-mobile.png"), full_page=True)
    assert not errors, errors
    ctx.close()


def test_dashboard_uses_backend(stack, browser):
    ctx, page, errors, requests = open_page(browser, stack.web + "/index.html")
    page.wait_for_function("window.__KER__ && window.__KER__.getState().traffic && window.__KER__.getState().traffic.incidents.length > 0", timeout=60000)
    t = page.evaluate("() => { const t = window.__KER__.getState().traffic; return { n: t.incidents.length, speeds: t.speeds.size, status: t.status, message: t.message }; }")
    assert t["n"] == 3, t
    page.wait_for_function("window.__KER__.getState().traffic.speeds.size > 0", timeout=60000)
    em = page.evaluate("() => window.__KER__.getState().emergency.link")
    assert em == "server"  # emergency signals go through the backend (Server-Sent Events)
    assert not [u for u in requests if u.startswith(stack.web + "/api/")]
    assert [u for u in requests if u.startswith(stack.api + "/api/traffic/status")]
    assert [u for u in requests if u.startswith(stack.api + "/api/signals/stream")]
    page.screenshot(path=str(SHOTS / "dashboard.png"))
    assert not errors, errors
    ctx.close()


def test_signal_reaches_other_device(stack, browser, net):
    ctx, page, errors, _ = open_page(browser, stack.web + "/index.html")
    page.wait_for_function("window.__KER__ && window.__KER__.getState().emergency.link === 'server' && window.__KER__.getState().emergency.live", timeout=60000)
    import urllib.request
    fid = net.facilities[0]["id"]
    body = json.dumps({"type": "medical", "lon": 103.6, "lat": 1.65, "note": "e2e", "recipients": [{"facilityId": fid}]}).encode()
    req = urllib.request.Request(stack.api + "/api/signals", data=body, headers={"Content-Type": "application/json", "Origin": stack.web}, method="POST")
    sig = json.load(urllib.request.urlopen(req, timeout=10))
    page.wait_for_function(f"window.__KER__.getState().emergency.signals.some(s => s.id === '{sig['id']}')", timeout=20000)
    ctx.close()


def test_dashboard_simulation_and_route(stack, browser):
    """The rebuilt dashboard: every section renders, a simulated closure changes the results, a route is found."""
    ctx, page, errors, _ = open_page(browser, stack.web + "/index.html", width=1500, height=950)
    page.wait_for_function("window.__KER__ && window.__KER__.getResults() && window.__KER__.getResults().base", timeout=90000)
    page.get_by_role("button", name="Skip intro").click()
    for sec in ["overview", "gis-map", "road-simulation", "accessibility", "emergency", "about"]:
        assert page.locator(f"#sec-{sec}").count() == 1, sec
    assert "354.2" in page.inner_text("#sec-overview")
    assert "MUHAMMAD FITRI" in page.inner_text("#sec-about")
    page.evaluate("""() => { const K = window.__KER__; const e = K.getEngine(); const base = K.getResults().base;
        const edges = e.edgesNearPoint(base, 103.6019, 1.6606, 120); const now = new Date().toISOString();
        K.setState(s => ({ scenario: { ...s.scenario, disruptions: [...s.scenario.disruptions, { id: 'e2e', createdAt: now, updatedAt: now,
          type: 'Flooding', mode: 'point', edges, status: 'closed', speedFactor: 0.5, reopened: false, label: e.edgeLabel(edges[0]), source: 'Simulated' }] } })); }""")
    page.get_by_role("button", name="Run Simulation").first.click()
    page.wait_for_function("window.__KER__.getResults().summary.closedSegments > 0", timeout=30000)
    summary = page.evaluate("() => window.__KER__.getResults().summary")
    # the test-double traffic feed also adds its live road closure, so count at least our simulated one
    assert summary["activeDisruptions"] >= 1 and summary["disconnectedNodes"] > 0, summary
    assert re.search(r"\d+ road disruptions?", page.inner_text("header"))
    page.evaluate("""() => { const K = window.__KER__; const f = K.getData().facilities.find(x => x.category === 'fire');
        K.setState(s => ({ route: { ...s.route, originMode: 'facility', originFacilityId: f.id, destPoint: [103.6105, 1.6672], objective: 'time' } })); }""")
    page.wait_for_function("window.__KER__.getResults().route && window.__KER__.getResults().route.active && window.__KER__.getResults().route.active.status === 'ok'", timeout=30000)
    route = page.evaluate("() => { const r = window.__KER__.getResults().route.active; return { usesClosed: r.usesClosed, km: r.lengthM / 1000 }; }")
    assert not route["usesClosed"] and 1 < route["km"] < 30, route
    page.wait_for_function("document.querySelector('#sec-road-simulation').innerText.includes('Arrival times')", timeout=30000)
    page.screenshot(path=str(SHOTS / "dashboard-simulation.png"))
    assert not errors, errors
    ctx.close()


def test_outdated_and_unreachable(stack, browser):
    from kulai_traffic.db import Store, runs_t
    from sqlalchemy import update
    stack.stop("worker")
    s = Store(stack.db_url)
    hb = s.get_meta("worker_heartbeat")
    hb["at"] = "2026-01-01T00:00:00.000Z"
    s.set_meta("worker_heartbeat", hb)
    ctx, page, errors, _ = open_page(browser, stack.web + "/live-traffic.html")
    page.wait_for_function("document.querySelector('#fresh-text').textContent.startsWith('Delayed')", timeout=30000)
    with s.engine.begin() as c:
        c.execute(update(runs_t).values(finished_at="2026-01-01T00:00:00.000Z"))
    page.click("#refresh")
    page.wait_for_function("document.querySelector('#fresh-text').textContent.startsWith('Outdated')", timeout=30000)
    assert "Data outdated" in page.inner_text("#sev")
    page.screenshot(path=str(SHOTS / "live-outdated.png"))
    stack.stop("api")
    page.click("#refresh")
    page.wait_for_function("document.querySelector('#fresh-text').textContent.includes('not reachable')", timeout=30000)
    page.screenshot(path=str(SHOTS / "live-unreachable.png"))
    s.close()
    ctx.close()


# ---------------------------------------------------------------------------------------------- GitHub-only mode
@pytest.fixture(scope="module")
def static_site(tmp_path_factory, fake):
    """The built website with traffic/*.json from one scheduled run (TEST DOUBLE providers), as GitHub Pages serves it."""
    import subprocess
    import sys
    from test_snapshot import run_snapshot
    ensure_site_built()
    root = tmp_path_factory.mktemp("static")
    site = root / "site"
    shutil.copytree(SITE_BUILD, site)
    fake.reset()
    fake.scenario("congested")
    run_snapshot(root, fake, site / "traffic")
    (site / "config.js").write_text('window.KER_CONFIG = { backendUrl: "", trafficData: "traffic/" };\n')
    port = free_port()
    p = subprocess.Popen([sys.executable, "-m", "http.server", str(port), "--bind", "127.0.0.1", "--directory", str(site)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    url = f"http://127.0.0.1:{port}"
    wait_http(url + "/index.html")
    yield {"url": url, "site": site}
    p.terminate()
    p.wait(10)


def test_github_only_dashboard_reads_published_files(static_site, browser):
    ctx, page, errors, requests = open_page(browser, static_site["url"] + "/index.html")
    page.wait_for_function("window.__KER__ && window.__KER__.getState().traffic.incidents.length > 0", timeout=60000)
    page.wait_for_function("window.__KER__.getState().traffic.speeds.size > 0", timeout=60000)
    t = page.evaluate("() => { const t = window.__KER__.getState().traffic; return { n: t.incidents.length, status: t.status, staticFiles: t.serverInfo.staticFiles, tiles: t.serverInfo.tiles, stale: [t.incidentsStale, t.speedsStale], message: t.message }; }")
    assert t["n"] == 3 and t["status"] == "ok" and t["staticFiles"] is True and t["tiles"] is False and t["stale"] == [False, False], t
    assert page.evaluate("() => window.__KER__.getState().emergency.link") == "local"  # signals stay in this browser
    assert [u for u in requests if "/traffic/status.json" in u]
    assert not [u for u in requests if "/api/traffic/tiles" in u or "api.tomtom.com" in u]
    page.get_by_role("button", name="Skip intro").click()
    page.wait_for_function("document.querySelector('header').innerText.includes('Live traffic on')", timeout=20000)
    page.screenshot(path=str(SHOTS / "github-only-dashboard.png"))
    assert not errors, errors
    ctx.close()


def test_github_only_live_page_and_outdated_files(static_site, browser):
    ctx, page, errors, _ = open_page(browser, static_site["url"] + "/live-traffic.html")
    page.route("https://*.tile.openstreetmap.org/**", lambda route: route.fulfill(status=204, body=""))
    page.wait_for_function("document.querySelectorAll('#roads-body tr.row').length >= 8", timeout=30000)
    page.wait_for_function("document.querySelector('#fresh-text').textContent.startsWith('Live')", timeout=20000)
    assert "test server" in page.inner_text("#banner")  # the test double is labelled, never shown as verified
    page.screenshot(path=str(SHOTS / "github-only-live.png"))
    # the schedule stopped: the files stay as they were, three hours old
    d = static_site["site"] / "traffic"
    old = "2026-01-01T00:00:00.000Z"
    st = json.loads((d / "status.json").read_text())
    st["collector"]["lastSuccessfulCollection"] = {"incidents": old, "speeds": old}
    st["collector"]["heartbeatAt"] = old
    (d / "status.json").write_text(json.dumps(st))
    for name in ("incidents.json", "speeds.json"):
        body = json.loads((d / name).read_text())
        body["retrievedAt"] = old
        for f in body.get("features", []):
            if "retrievedAt" in (f.get("properties") or {}):
                f["properties"]["retrievedAt"] = old
        (d / name).write_text(json.dumps(body))
    page.click("#refresh")
    page.wait_for_function("document.querySelector('#fresh-text').textContent.startsWith('Outdated')", timeout=30000)
    ctx.close()
    ctx2, dash, errors2, _ = open_page(browser, static_site["url"] + "/index.html")
    dash.wait_for_function("window.__KER__ && window.__KER__.getState().traffic.incidentsAt", timeout=60000)
    dash.wait_for_function("window.__KER__.getState().traffic.incidentsStale && window.__KER__.getState().traffic.speedsStale", timeout=60000)
    assert not errors and not errors2, (errors, errors2)
    ctx2.close()
