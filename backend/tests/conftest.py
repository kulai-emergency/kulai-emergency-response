"""Shared fixtures. The tests use the TEST DOUBLE in fake_providers.py (never the real TomTom) and run on SQLite and,
when TEST_DATABASE_URL is set (GitHub Actions starts a PostgreSQL service), on PostgreSQL as well."""
from __future__ import annotations

import json
import os
import sys
import urllib.request
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import fake_providers  # noqa: E402
from kulai_traffic.analysis import Boundary  # noqa: E402
from kulai_traffic.config import load_settings  # noqa: E402
from kulai_traffic.db import Store, md  # noqa: E402
from kulai_traffic.network import load_network  # noqa: E402

DATA = ROOT / "data"


@pytest.fixture(scope="session")
def net():
    return load_network(DATA)


@pytest.fixture(scope="session")
def boundary():
    return Boundary(json.loads((DATA / "kulai_boundary.json").read_text()))


@pytest.fixture(scope="session")
def fake():
    srv, url = fake_providers.start(0)

    class F:
        base = url
        state = fake_providers.STATE

        def scenario(self, name):
            self.state.scenario = name
            self.state.flaky_seen.clear()

        def reset(self):
            self.state.calls.clear(); self.state.telegram.clear(); self.state.anthropic.clear(); self.state.flaky_seen.clear()
            self.state.scenario = "normal"

        def calls(self, kind=None):
            return [c for c in self.state.calls if kind is None or c["kind"] == kind]

    yield F()
    srv.shutdown()


def _backends():
    out = ["sqlite"]
    if os.environ.get("TEST_DATABASE_URL"):
        out.append("postgres")
    return out


@pytest.fixture(params=_backends())
def db_url(request, tmp_path):
    if request.param == "sqlite":
        yield f"sqlite:///{tmp_path / 'test.db'}"
        return
    url = os.environ["TEST_DATABASE_URL"]
    s = Store(url)
    md.drop_all(s.engine)
    s.close()
    yield url


@pytest.fixture
def env(fake, db_url):
    fake.reset()
    return {
        "TOMTOM_API_KEY": fake_providers.TEST_TOMTOM_KEY, "TOMTOM_BASE_URL": fake.base, "DATABASE_URL": db_url,
        "TELEGRAM_BOT_TOKEN": fake_providers.TEST_TELEGRAM_TOKEN, "TELEGRAM_CHAT_IDS": "1001", "TELEGRAM_BASE_URL": fake.base,
        "ANTHROPIC_BASE_URL": fake.base, "LOG_LEVEL": "WARNING", "POLL_INTERVAL_SECONDS": "300",
    }


@pytest.fixture
def settings(env):
    return load_settings(env)


@pytest.fixture
def store(settings):
    s = Store(settings.database_url)
    s.init_schema()
    yield s
    s.close()
