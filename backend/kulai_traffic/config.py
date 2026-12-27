"""Settings from environment variables (set once on the server, e.g. in Render's Environment tab).

Secrets (TOMTOM_API_KEY, DATABASE_URL, TELEGRAM_BOT_TOKEN, ANTHROPIC_API_KEY) are read here only, never sent to a
browser, and removed from every log line and error message (see `Settings.redact`).
"""
from __future__ import annotations

import os
import re
from dataclasses import dataclass, field
from pathlib import Path
from urllib.parse import unquote, urlparse

HERE = Path(__file__).resolve().parent
DEFAULT_DATA_DIR = HERE.parent / "data"
DEFAULT_BBOX = (103.30, 1.50, 103.85, 1.95)  # approximate box around Kulai District (kulai_traffic_sources.json)
TOMTOM_FREE_MONTHLY = {"incidents": 2500, "flow": 20000, "routing": 20000, "tiles": 200000}


def _str(env, k, d=""):
    v = env.get(k)
    return d if v is None or str(v).strip() == "" else str(v).strip()


def _num(env, k, d, lo=None, hi=None, cast=float):
    v = env.get(k)
    try:
        x = cast(v) if v not in (None, "") else d
    except (TypeError, ValueError):
        x = d
    if lo is not None:
        x = max(lo, x)
    if hi is not None:
        x = min(hi, x)
    return x


_EMPTY = {"none", "-", "off", "no", "null", "skip", "n/a"}


def _opt(env, k):
    """An optional secret: empty, or a placeholder such as 'none' typed because a form insisted, means not set."""
    v = _str(env, k)
    return "" if v.lower() in _EMPTY else v


def db_userinfo(url: str) -> tuple[str, str]:
    """(user, raw password) of a database URL, also when the password has unencoded @ / # ? characters."""
    if "://" not in (url or ""):
        return "", ""
    rest = url.split("://", 1)[1]
    if "@" not in rest:
        return "", ""
    info = rest.rsplit("@", 1)[0]
    user, _, pw = info.partition(":")
    return user, pw


def _bool(env, k, d):
    v = env.get(k)
    if v in (None, ""):
        return d
    return str(v).strip().lower() in ("1", "true", "yes", "on")


@dataclass
class Settings:
    tomtom_key: str = ""
    tomtom_base: str = "https://api.tomtom.com"
    tomtom_timeout_s: float = 15.0
    database_url: str = ""
    data_dir: Path = DEFAULT_DATA_DIR
    bbox: tuple = DEFAULT_BBOX
    interval_s: int = 300
    flow_points_per_cycle: int = 8
    pacing: bool = True
    monthly: dict = field(default_factory=lambda: dict(TOMTOM_FREE_MONTHLY))
    flow_reserve_share: float = 0.1
    on_demand_daily: int = 300
    tiles_daily: int = 5000
    retention_days: int = 30
    cycle_timeout_s: int = 240
    # analysis thresholds (reported with every result)
    severe_ratio: float = 0.4
    heavy_ratio: float = 0.6
    moderate_ratio: float = 0.8
    min_confidence: float = 0.5
    access_minutes: float = 10.0
    access_warn_pct: float = 5.0
    access_critical_pct: float = 15.0
    corridor_min_nodes: int = 200
    jam_magnitude_alert: int = 3
    apply_jam_delays: bool = True
    deterioration_drop: float = 0.15
    route_delay_alert_min: float = 5.0
    # alerts
    language: str = "en"
    clear_after_cycles: int = 2
    remind_minutes: int = 120
    stale_minutes: int = 45
    collector_stall_minutes: int = 10
    telegram_token: str = ""
    telegram_chat_ids: list = field(default_factory=list)
    telegram_base: str = "https://api.telegram.org"
    # AI reports (optional)
    anthropic_key: str = ""
    anthropic_base: str = "https://api.anthropic.com"
    anthropic_model: str = "claude-haiku-5-5"
    ai_max_tokens: int = 700
    ai_max_per_day: int = 48
    ai_every_minutes: int = 60
    ai_on_alert: bool = True
    # web
    allowed_origins: list = field(default_factory=lambda: ["*"])
    refresh_s: int = 60
    collector_alive_s: int = 180
    public_url: str = ""
    trust_proxy: bool = True
    log_level: str = "INFO"
    commit: str = ""

    @property
    def flow_limit_for_collector(self) -> int:
        return int(self.monthly["flow"] * (1 - self.flow_reserve_share))

    def secrets(self) -> list[str]:
        out = [self.tomtom_key, self.telegram_token, self.anthropic_key]
        _, pw = db_userinfo(self.database_url)
        if pw:
            # the password as written, decoded, and each piece of it: a password with an unencoded "@" makes the
            # driver show its tail as part of a host name in error messages
            out += [pw, unquote(pw)] + [x for x in re.split(r"[@/#?:]", pw) if len(x) >= 4]
        return sorted({x for x in out if x and len(x) >= 4}, key=len, reverse=True)

    def redact(self, text) -> str:
        s = str(text)
        s = re.sub(r"(://)[^\s/]*@", r"\1***@", s)  # any user:password@ in a URL
        for sec in self.secrets():
            s = s.replace(sec, "***")
        return s

    def problems(self, role: str) -> list[str]:
        """Configuration errors that stop a role from working (shown on /api/traffic/status, never secrets)."""
        out = []
        if not self.database_url:
            out.append("DATABASE_URL is not set (use the Supabase 'Session pooler' connection string).")
        else:
            _, pw = db_userinfo(self.database_url)
            if re.search(r"[@/#?\s\[\]]", pw or ""):
                out.append("DATABASE_URL: the password contains a character that must be percent-encoded in a URL (@ / # ? space [ ]). "
                           "Write @ as %40, / as %2F, # as %23, ? as %3F, or reset the Supabase database password to letters and digits only.")
            if "[YOUR-PASSWORD]" in self.database_url:
                out.append("DATABASE_URL still contains [YOUR-PASSWORD]: replace it with your Supabase database password.")
        if role == "worker" and not self.tomtom_key:
            out.append("TOMTOM_API_KEY is not set on the worker. Add it in Render > kulai-traffic-worker > Environment.")
        if self.telegram_token and not self.telegram_chat_ids:
            out.append("TELEGRAM_BOT_TOKEN is set but TELEGRAM_CHAT_IDS is empty, so no alert can be sent.")
        return out


def load_settings(env=None) -> Settings:
    env = os.environ if env is None else env
    s = Settings()
    s.tomtom_key = _str(env, "TOMTOM_API_KEY")
    s.tomtom_base = _str(env, "TOMTOM_BASE_URL", s.tomtom_base).rstrip("/")
    s.tomtom_timeout_s = _num(env, "TOMTOM_TIMEOUT_SECONDS", 15.0, 3, 60)
    s.database_url = _str(env, "DATABASE_URL")
    s.data_dir = Path(_str(env, "DATA_DIR", str(DEFAULT_DATA_DIR)))
    s.interval_s = int(_num(env, "POLL_INTERVAL_SECONDS", 300, 60, 86400))
    s.flow_points_per_cycle = int(_num(env, "FLOW_POINTS_PER_CYCLE", 8, 0, 40))
    s.pacing = _bool(env, "BUDGET_PACING", True)
    s.monthly = {
        "incidents": int(_num(env, "TOMTOM_MONTHLY_LIMIT_INCIDENTS", TOMTOM_FREE_MONTHLY["incidents"], 0)),
        "flow": int(_num(env, "TOMTOM_MONTHLY_LIMIT_FLOW", TOMTOM_FREE_MONTHLY["flow"], 0)),
        "routing": int(_num(env, "TOMTOM_MONTHLY_LIMIT_ROUTING", TOMTOM_FREE_MONTHLY["routing"], 0)),
        "tiles": int(_num(env, "TOMTOM_MONTHLY_LIMIT_TILES", TOMTOM_FREE_MONTHLY["tiles"], 0)),
    }
    s.flow_reserve_share = _num(env, "FLOW_RESERVE_SHARE", 0.1, 0, 0.9)
    s.on_demand_daily = int(_num(env, "ON_DEMAND_DAILY_LIMIT", 300, 0))
    s.tiles_daily = int(_num(env, "TILES_DAILY_LIMIT", 5000, 0))
    s.retention_days = int(_num(env, "RETENTION_DAYS", 30, 1, 3650))
    s.cycle_timeout_s = int(_num(env, "CYCLE_TIMEOUT_SECONDS", 240, 30, 1800))
    s.severe_ratio = _num(env, "SEVERE_SPEED_RATIO", 0.4, 0.05, 0.95)
    s.heavy_ratio = _num(env, "HEAVY_SPEED_RATIO", 0.6, 0.05, 0.95)
    s.moderate_ratio = _num(env, "MODERATE_SPEED_RATIO", 0.8, 0.05, 0.99)
    s.min_confidence = _num(env, "MIN_FLOW_CONFIDENCE", 0.5, 0, 1)
    s.access_minutes = _num(env, "ACCESS_THRESHOLD_MINUTES", 10, 1, 60)
    s.access_warn_pct = _num(env, "ACCESS_LOSS_WARN_PCT", 5, 0, 100)
    s.access_critical_pct = _num(env, "ACCESS_LOSS_CRITICAL_PCT", 15, 0, 100)
    s.corridor_min_nodes = int(_num(env, "CORRIDOR_MIN_NODES", 200, 0))
    s.jam_magnitude_alert = int(_num(env, "JAM_MAGNITUDE_ALERT", 3, 1, 4))
    s.apply_jam_delays = _bool(env, "APPLY_JAM_DELAYS", True)
    s.deterioration_drop = _num(env, "DETERIORATION_DROP", 0.15, 0.01, 1)
    s.route_delay_alert_min = _num(env, "ROUTE_DELAY_ALERT_MINUTES", 5, 0.5, 120)
    lang = _str(env, "REPORT_LANGUAGE", "en").lower()
    s.language = lang if lang in ("en", "ms") else "en"
    s.clear_after_cycles = int(_num(env, "ALERT_CLEAR_AFTER_CYCLES", 2, 1, 20))
    s.remind_minutes = int(_num(env, "ALERT_REMIND_MINUTES", 120, 10))
    s.stale_minutes = int(_num(env, "STALE_ALERT_MINUTES", 45, 5))
    s.collector_stall_minutes = int(_num(env, "COLLECTOR_STALL_ALERT_MINUTES", 10, 2))
    s.telegram_token = _opt(env, "TELEGRAM_BOT_TOKEN")
    s.telegram_chat_ids = [c.strip() for c in _opt(env, "TELEGRAM_CHAT_IDS").split(",") if c.strip() and c.strip().lower() not in _EMPTY]
    s.telegram_base = _str(env, "TELEGRAM_BASE_URL", s.telegram_base).rstrip("/")
    s.anthropic_key = _opt(env, "ANTHROPIC_API_KEY")
    s.anthropic_base = _str(env, "ANTHROPIC_BASE_URL", s.anthropic_base).rstrip("/")
    s.anthropic_model = _str(env, "ANTHROPIC_MODEL", s.anthropic_model)
    s.ai_max_tokens = int(_num(env, "AI_MAX_TOKENS", 700, 100, 4000))
    s.ai_max_per_day = int(_num(env, "AI_MAX_REPORTS_PER_DAY", 48, 0))
    s.ai_every_minutes = int(_num(env, "AI_REPORT_EVERY_MINUTES", 60, 0))
    s.ai_on_alert = _bool(env, "AI_REPORT_ON_ALERT", True)
    origins = [o.strip().rstrip("/") for o in _str(env, "ALLOWED_ORIGINS", "*").split(",") if o.strip()]
    s.allowed_origins = origins or ["*"]
    s.refresh_s = int(_num(env, "DASHBOARD_REFRESH_SECONDS", 60, 30, 300))
    s.collector_alive_s = int(_num(env, "COLLECTOR_ALIVE_SECONDS", 180, 60))
    s.public_url = _str(env, "PUBLIC_URL").rstrip("/")
    s.trust_proxy = _bool(env, "TRUST_PROXY", True)
    s.log_level = _str(env, "LOG_LEVEL", "INFO").upper()
    s.commit = _str(env, "RENDER_GIT_COMMIT", _str(env, "GIT_COMMIT"))[:12]
    return s


def is_real_tomtom(base: str) -> bool:
    try:
        return urlparse(base).hostname == "api.tomtom.com" and urlparse(base).scheme == "https"
    except ValueError:
        return False
