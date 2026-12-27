"""Start the whole system locally as separate processes, like on Render and GitHub Pages:
TEST DOUBLE providers, the worker, the FastAPI web service (uvicorn) and a static server for the website.

    python tests/stack.py --db sqlite:////tmp/kulai.db          # keeps running; Ctrl+C stops everything

Used by test_e2e_browser.py. The providers are the test double: this never shows real traffic.
"""
from __future__ import annotations

import argparse
import json
import os
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]
FRONTEND = BACKEND.parent / "frontend"
SITE_BUILD = FRONTEND / "dist"  # made by `npm ci && npm run build` in frontend/ (CI does this before the tests)
sys.path.insert(0, str(Path(__file__).resolve().parent))
from fake_providers import TEST_ANTHROPIC_KEY, TEST_TELEGRAM_TOKEN, TEST_TOMTOM_KEY  # noqa: E402


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def wait_http(url: str, timeout: float = 60) -> None:
    t = time.time()
    while time.time() - t < timeout:
        try:
            urllib.request.urlopen(url, timeout=2)
            return
        except Exception:  # noqa: BLE001
            time.sleep(0.3)
    raise TimeoutError(url)


def ensure_site_built() -> None:
    """The website is a Vite project: serve its build. Build it once if it is missing and npm is available."""
    if (SITE_BUILD / "index.html").exists():
        return
    npm = shutil.which("npm")
    if not npm:
        raise RuntimeError("frontend/dist is missing: run `npm ci && npm run build` in frontend/ first")
    if not (FRONTEND / "node_modules").exists():
        subprocess.run([npm, "ci"], cwd=FRONTEND, check=True)
    subprocess.run([npm, "run", "build"], cwd=FRONTEND, check=True)


class Stack:
    def __init__(self, db_url: str, scenario: str = "normal", extra_env: dict | None = None, logdir: str | None = None):
        self.db_url = db_url
        self.scenario = scenario
        self.extra = extra_env or {}
        self.procs: dict[str, subprocess.Popen] = {}
        self.logdir = Path(logdir or tempfile.mkdtemp(prefix="kulai-stack-"))
        self.p_fake, self.p_api, self.p_web = free_port(), free_port(), free_port()
        self.fake = f"http://127.0.0.1:{self.p_fake}"
        self.api = f"http://127.0.0.1:{self.p_api}"
        self.web = f"http://127.0.0.1:{self.p_web}"
        self.site = self.logdir / "site"

    def env(self) -> dict:
        e = dict(os.environ)
        e.update({
            "TOMTOM_API_KEY": TEST_TOMTOM_KEY, "TOMTOM_BASE_URL": self.fake, "DATABASE_URL": self.db_url,
            "TELEGRAM_BOT_TOKEN": TEST_TELEGRAM_TOKEN, "TELEGRAM_CHAT_IDS": "1001", "TELEGRAM_BASE_URL": self.fake,
            "ANTHROPIC_API_KEY": TEST_ANTHROPIC_KEY, "ANTHROPIC_BASE_URL": self.fake,
            "ALLOWED_ORIGINS": self.web, "POLL_INTERVAL_SECONDS": "60", "LOG_LEVEL": "INFO", "PYTHONUNBUFFERED": "1",
            "PYTHONPATH": str(BACKEND),
        })
        e.update(self.extra)
        return e

    def _start(self, name: str, args: list[str], cwd: Path):
        log = open(self.logdir / f"{name}.log", "ab")
        self.procs[name] = subprocess.Popen(args, cwd=cwd, env=self.env(), stdout=log, stderr=subprocess.STDOUT, start_new_session=True)

    def start_fake(self):
        self._start("fake", [sys.executable, str(BACKEND / "tests" / "fake_providers.py"), "--port", str(self.p_fake), "--scenario", self.scenario], BACKEND)
        wait_http(self.fake + "/__calls")

    def start_worker(self):
        self._start("worker", [sys.executable, "-m", "kulai_traffic.worker"], BACKEND)

    def start_api(self):
        self._start("api", [sys.executable, "-m", "uvicorn", "kulai_traffic.api:app", "--host", "127.0.0.1", "--port", str(self.p_api)], BACKEND)
        wait_http(self.api + "/healthz")

    def start_web(self):
        ensure_site_built()
        if self.site.exists():
            shutil.rmtree(self.site)
        shutil.copytree(SITE_BUILD, self.site)
        (self.site / "config.js").write_text(f'window.KER_CONFIG = {{ backendUrl: "{self.api}" }};\n')
        self._start("web", [sys.executable, "-m", "http.server", str(self.p_web), "--bind", "127.0.0.1", "--directory", str(self.site)], BACKEND)
        wait_http(self.web + "/index.html")

    def start(self):
        self.start_fake()
        self.start_api()
        self.start_worker()
        self.start_web()
        return self

    def stop(self, name: str):
        p = self.procs.pop(name, None)
        if p and p.poll() is None:
            os.killpg(p.pid, signal.SIGTERM)
            try:
                p.wait(10)
            except subprocess.TimeoutExpired:
                os.killpg(p.pid, signal.SIGKILL)

    def kill(self, name: str):
        p = self.procs.pop(name, None)
        if p and p.poll() is None:
            os.killpg(p.pid, signal.SIGKILL)
            p.wait(10)

    def stop_all(self):
        for n in list(self.procs):
            self.stop(n)

    def get(self, path: str):
        with urllib.request.urlopen(self.api + path, timeout=10) as r:
            return json.load(r)

    def fake_calls(self):
        with urllib.request.urlopen(self.fake + "/__calls", timeout=10) as r:
            return json.load(r)

    def set_scenario(self, name: str):
        req = urllib.request.Request(self.fake + "/__scenario", data=json.dumps({"name": name}).encode(), headers={"Content-Type": "application/json"}, method="POST")
        urllib.request.urlopen(req, timeout=10)

    def wait_for(self, pred, timeout: float = 90, every: float = 1.0):
        t = time.time()
        last = None
        while time.time() - t < timeout:
            try:
                last = pred()
                if last:
                    return last
            except Exception as e:  # noqa: BLE001
                last = e
            time.sleep(every)
        raise TimeoutError(f"condition not met: {last!r}")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--db", default="sqlite:////tmp/kulai-stack.db")
    ap.add_argument("--scenario", default="normal")
    a = ap.parse_args()
    st = Stack(a.db, a.scenario).start()
    print(json.dumps({"site": st.web + "/live-traffic.html", "dashboard": st.web + "/index.html", "api": st.api, "providers (TEST DOUBLE)": st.fake, "logs": str(st.logdir)}, indent=2), flush=True)
    try:
        signal.pause()
    finally:
        st.stop_all()
