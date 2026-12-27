"""Storage: PostgreSQL (Supabase or any PostgreSQL) in production, SQLite for local runs and tests.

Everything the worker collects is stored here, and the API only reads from here, so the website shows data the moment
it opens and keeps working while the worker restarts. Times are ISO 8601 UTC strings ("...Z").
"""
from __future__ import annotations

import time
from datetime import datetime, timedelta, timezone
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse

from sqlalchemy import (JSON, Boolean, Column, Float, Index, Integer, MetaData, String, Table, Text, and_, create_engine,
                        delete, func, insert, select, text, update)
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.engine import Engine
from sqlalchemy.exc import IntegrityError, OperationalError, ProgrammingError

from . import logs

MYT = timezone(timedelta(hours=8))


def now_iso(t: datetime | None = None) -> str:
    t = t or datetime.now(timezone.utc)
    return t.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"


def parse_iso(s: str | None) -> datetime | None:
    if not s:
        return None
    return datetime.fromisoformat(s.replace("Z", "+00:00"))


def month_key(t: datetime | None = None) -> str:
    return (t or datetime.now(timezone.utc)).astimezone(timezone.utc).strftime("%Y-%m")


def day_key(t: datetime | None = None) -> str:
    """Daily caps reset at midnight Malaysia time."""
    return "d" + (t or datetime.now(timezone.utc)).astimezone(MYT).strftime("%Y-%m-%d")


md = MetaData()
meta_t = Table("meta", md, Column("key", String(80), primary_key=True), Column("value", JSON), Column("updated_at", String(32)))
usage_t = Table("api_usage", md, Column("period", String(12), primary_key=True), Column("api", String(24), primary_key=True), Column("used", Integer, nullable=False))
runs_t = Table(
    "collection_runs", md,
    Column("id", Integer, primary_key=True, autoincrement=True), Column("kind", String(20), nullable=False),
    Column("started_at", String(32), nullable=False), Column("finished_at", String(32)), Column("status", String(20), nullable=False),
    Column("requested", Integer), Column("succeeded", Integer), Column("error", Text), Column("detail", JSON),
)
Index("ix_runs_kind_id", runs_t.c.kind, runs_t.c.id)
snap_t = Table(
    "latest_snapshots", md,
    Column("kind", String(32), primary_key=True), Column("retrieved_at", String(32)), Column("run_id", Integer),
    Column("data", JSON), Column("updated_at", String(32)),
)
inc_t = Table(
    "incidents", md,
    Column("id", String(120), primary_key=True), Column("first_seen", String(32)), Column("last_seen", String(32)), Column("active", Boolean),
    Column("category", Integer), Column("category_label", String(40)), Column("magnitude", Integer), Column("road", Text), Column("description", Text),
    Column("delay_s", Float), Column("length_m", Float), Column("start_time", String(40)), Column("end_time", String(40)), Column("inside", Boolean),
    Column("geometry", JSON),
)
points_t = Table(
    "monitoring_points", md,
    Column("id", String(40), primary_key=True), Column("rank", Integer), Column("kind", String(16)), Column("place", String(40)), Column("place_name", String(80)),
    Column("lon", Float), Column("lat", Float), Column("edge", Integer), Column("highway", String(30)), Column("road", Text), Column("importance", Integer),
    Column("active", Boolean), Column("segment", JSON), Column("segment_at", String(32)),
)
flow_t = Table(
    "flow_observations", md,
    Column("id", Integer, primary_key=True, autoincrement=True), Column("run_id", Integer), Column("point_id", String(40), nullable=False),
    Column("retrieved_at", String(32), nullable=False), Column("current_speed", Float), Column("free_flow_speed", Float),
    Column("current_tt", Float), Column("free_flow_tt", Float), Column("confidence", Float), Column("road_closure", Boolean), Column("frc", String(10)),
)
Index("ix_flow_point_id", flow_t.c.point_id, flow_t.c.id)
Index("ix_flow_retrieved", flow_t.c.retrieved_at)
analyses_t = Table(
    "analyses", md,
    Column("id", Integer, primary_key=True, autoincrement=True), Column("created_at", String(32), nullable=False), Column("severity", String(12)),
    Column("summary", JSON),
)
Index("ix_analyses_created", analyses_t.c.created_at)
alerts_t = Table(
    "alerts", md,
    Column("id", Integer, primary_key=True, autoincrement=True), Column("key", String(120), nullable=False), Column("kind", String(20)), Column("level", String(10)),
    Column("title", Text), Column("message", Text), Column("data", JSON), Column("opened_at", String(32)), Column("updated_at", String(32)),
    Column("cleared_at", String(32)), Column("absent_cycles", Integer), Column("last_notified_at", String(32)), Column("notify_status", Text),
)
Index("ix_alerts_key", alerts_t.c.key)
reports_t = Table(
    "reports", md,
    Column("id", Integer, primary_key=True, autoincrement=True), Column("created_at", String(32)), Column("kind", String(8)), Column("trigger", String(20)),
    Column("model", String(60)), Column("language", String(4)), Column("text", Text), Column("error", Text),
    Column("input_tokens", Integer), Column("output_tokens", Integer),
)
signals_t = Table(
    "signals", md,
    Column("id", String(48), primary_key=True), Column("created_at", String(32)), Column("updated_at", String(32)), Column("data", JSON),
)


def normalise_url(url: str) -> str:
    """postgres:// and postgresql:// -> psycopg 3 driver; Supabase hosts get sslmode=require."""
    if url.startswith("postgres://"):
        url = "postgresql://" + url[len("postgres://"):]
    if url.startswith("postgresql://"):
        url = "postgresql+psycopg://" + url[len("postgresql://"):]
    if url.startswith("postgresql+psycopg://"):
        p = urlparse(url)
        q = dict(parse_qsl(p.query))
        if (p.hostname or "").endswith("supabase.com") or (p.hostname or "").endswith("supabase.co"):
            q.setdefault("sslmode", "require")
        url = urlunparse(p._replace(query=urlencode(q)))
    return url


def make_engine(url: str) -> Engine:
    url = normalise_url(url)
    if url.startswith("sqlite"):
        eng = create_engine(url, connect_args={"check_same_thread": False, "timeout": 30})
        with eng.begin() as c:
            c.exec_driver_sql("PRAGMA journal_mode=WAL")
        return eng
    return create_engine(
        url,
        pool_pre_ping=True,  # Render can reset long-lived outbound connections; reconnect transparently
        pool_recycle=280,
        pool_size=3,
        max_overflow=3,
        connect_args={"prepare_threshold": None, "connect_timeout": 10, "application_name": "kulai-traffic"},
    )


class Store:
    def __init__(self, url: str):
        self.url = url
        self.engine = make_engine(url)
        self.is_sqlite = self.engine.dialect.name == "sqlite"

    # ------------------------------------------------------------------------------------------------ setup
    def init_schema(self, attempts: int = 30, wait_s: float = 5.0):
        """Create the tables (idempotent). Waits for the database instead of crashing when it is not reachable yet."""
        for i in range(attempts):
            try:
                md.create_all(self.engine, checkfirst=True)
                return
            except (IntegrityError, ProgrammingError):
                # the worker and the API started at the same moment and both created a table: try again
                time.sleep(1)
            except OperationalError as e:
                logs.warn("database not reachable yet; retrying", attempt=i + 1, error=str(e).splitlines()[0][:200])
                time.sleep(wait_s)
        md.create_all(self.engine, checkfirst=True)

    def ping(self) -> bool:
        try:
            with self.engine.connect() as c:
                c.execute(text("SELECT 1"))
            return True
        except Exception:  # noqa: BLE001
            return False

    def close(self):
        self.engine.dispose()

    def _upsert(self, c, table, keys: dict, values: dict):
        ins = (sqlite_insert if self.is_sqlite else pg_insert)(table).values(**keys, **values)
        c.execute(ins.on_conflict_do_update(index_elements=list(keys), set_=values))

    def _insert_ignore(self, c, table, values: dict, keys: list):
        ins = (sqlite_insert if self.is_sqlite else pg_insert)(table).values(**values)
        c.execute(ins.on_conflict_do_nothing(index_elements=keys))

    # ------------------------------------------------------------------------------------------------ meta
    def get_meta(self, key: str, default=None):
        with self.engine.connect() as c:
            r = c.execute(select(meta_t.c.value).where(meta_t.c.key == key)).first()
        return r[0] if r else default

    def set_meta(self, key: str, value):
        with self.engine.begin() as c:
            self._upsert(c, meta_t, {"key": key}, {"value": value, "updated_at": now_iso()})

    # ------------------------------------------------------------------------------------------------ request budget
    def _ensure_usage(self, c, period: str, api: str):
        self._insert_ignore(c, usage_t, {"period": period, "api": api, "used": 0}, ["period", "api"])

    def take_budget(self, api: str, n: int, limit: int, period: str | None = None) -> bool:
        """Reserve n requests of the period's limit atomically (shared by the worker and the API)."""
        if n <= 0:
            return True
        period = period or month_key()
        with self.engine.begin() as c:
            self._ensure_usage(c, period, api)
            r = c.execute(
                update(usage_t)
                .where(and_(usage_t.c.period == period, usage_t.c.api == api, usage_t.c.used + n <= limit))
                .values(used=usage_t.c.used + n)
            )
            return r.rowcount == 1

    def return_budget(self, api: str, n: int, period: str | None = None):
        if n <= 0:
            return
        period = period or month_key()
        with self.engine.begin() as c:
            c.execute(update(usage_t).where(and_(usage_t.c.period == period, usage_t.c.api == api)).values(used=func.max(usage_t.c.used - n, 0) if self.is_sqlite else func.greatest(usage_t.c.used - n, 0)))

    def used(self, api: str, period: str | None = None) -> int:
        period = period or month_key()
        with self.engine.connect() as c:
            r = c.execute(select(usage_t.c.used).where(and_(usage_t.c.period == period, usage_t.c.api == api))).first()
        return int(r[0]) if r else 0

    # ------------------------------------------------------------------------------------------------ runs
    def start_run(self, kind: str) -> int:
        with self.engine.begin() as c:
            r = c.execute(insert(runs_t).values(kind=kind, started_at=now_iso(), status="running").returning(runs_t.c.id))
            return int(r.scalar_one())

    def finish_run(self, run_id: int, status: str, requested: int = 0, succeeded: int = 0, error: str | None = None, detail=None):
        with self.engine.begin() as c:
            c.execute(update(runs_t).where(runs_t.c.id == run_id).values(finished_at=now_iso(), status=status, requested=requested, succeeded=succeeded, error=error, detail=detail))

    def close_dangling_runs(self) -> int:
        with self.engine.begin() as c:
            return c.execute(update(runs_t).where(runs_t.c.status == "running").values(status="failed", finished_at=now_iso(), error="interrupted (worker stopped)")).rowcount

    def last_run(self, kind: str, ok_only: bool = False):
        q = select(runs_t).where(runs_t.c.kind == kind)
        if ok_only:
            q = q.where(runs_t.c.status.in_(("ok", "partial")))
        with self.engine.connect() as c:
            r = c.execute(q.order_by(runs_t.c.id.desc()).limit(1)).mappings().first()
        return dict(r) if r else None

    def recent_runs(self, n: int = 20) -> list[dict]:
        with self.engine.connect() as c:
            return [dict(r) for r in c.execute(select(runs_t).order_by(runs_t.c.id.desc()).limit(n)).mappings()]

    # ------------------------------------------------------------------------------------------------ snapshots
    def set_snapshot(self, kind: str, retrieved_at: str | None, data, run_id: int | None = None):
        with self.engine.begin() as c:
            self._upsert(c, snap_t, {"kind": kind}, {"retrieved_at": retrieved_at, "run_id": run_id, "data": data, "updated_at": now_iso()})

    def get_snapshot(self, kind: str):
        with self.engine.connect() as c:
            r = c.execute(select(snap_t).where(snap_t.c.kind == kind)).mappings().first()
        return dict(r) if r else None

    # ------------------------------------------------------------------------------------------------ incidents
    def save_incidents(self, run_id: int, at: str, fc: dict, parsed: list[dict]):
        """Latest TomTom answer as one snapshot, plus one row per incident id (first and last time seen)."""
        self.set_snapshot("incidents", at, fc, run_id)
        ids = [p["id"] for p in parsed]
        with self.engine.begin() as c:
            existing = {r[0] for r in c.execute(select(inc_t.c.id).where(inc_t.c.id.in_(ids)))} if ids else set()
            for p in parsed:
                vals = dict(
                    last_seen=at, active=True, category=p["category"], category_label=p["categoryLabel"], magnitude=p["magnitude"],
                    road=p["road"] or None, description=p["description"] or None, delay_s=p["delayS"], length_m=p["lengthM"],
                    start_time=p["startTime"], end_time=p["endTime"], inside=bool(p.get("inside")), geometry=p["geometry"],
                )
                if p["id"] in existing:
                    c.execute(update(inc_t).where(inc_t.c.id == p["id"]).values(**vals))
                else:
                    c.execute(insert(inc_t).values(id=p["id"], first_seen=at, **vals))
            q = update(inc_t).where(inc_t.c.active.is_(True))
            if ids:
                q = q.where(inc_t.c.id.notin_(ids))
            c.execute(q.values(active=False))

    def incident_first_seen(self, ids: list[str]) -> dict:
        if not ids:
            return {}
        with self.engine.connect() as c:
            return {r[0]: r[1] for r in c.execute(select(inc_t.c.id, inc_t.c.first_seen).where(inc_t.c.id.in_(ids)))}

    # ------------------------------------------------------------------------------------------------ monitoring points + flow
    def replace_points(self, points: list[dict]):
        with self.engine.begin() as c:
            c.execute(update(points_t).values(active=False))
            have = {r[0] for r in c.execute(select(points_t.c.id))}
            for p in points:
                vals = dict(rank=p["rank"], kind=p["kind"], place=p.get("place"), place_name=p.get("placeName"), lon=p["lon"], lat=p["lat"],
                            edge=p["edge"], highway=p["highway"], road=p["road"], importance=p["importance"], active=True)
                if p["id"] in have:
                    c.execute(update(points_t).where(points_t.c.id == p["id"]).values(**vals))
                else:
                    c.execute(insert(points_t).values(id=p["id"], **vals))

    def active_points(self) -> list[dict]:
        with self.engine.connect() as c:
            return [dict(r) for r in c.execute(select(points_t).where(points_t.c.active.is_(True)).order_by(points_t.c.rank)).mappings()]

    def save_flow(self, run_id: int, point_id: str, o: dict):
        with self.engine.begin() as c:
            c.execute(insert(flow_t).values(
                run_id=run_id, point_id=point_id, retrieved_at=o["retrievedAt"], current_speed=o["currentSpeed"], free_flow_speed=o["freeFlowSpeed"],
                current_tt=o["currentTravelTime"], free_flow_tt=o["freeFlowTravelTime"], confidence=o["confidence"], road_closure=bool(o["roadClosure"]),
                frc=o.get("frc"),
            ))
            if o.get("coordinates"):
                c.execute(update(points_t).where(points_t.c.id == point_id).values(segment=o["coordinates"], segment_at=o["retrievedAt"]))

    def latest_flow(self, max_age_hours: float = 6.0) -> list[dict]:
        """Latest reading per active monitoring point (younger than max_age_hours), with the point and its segment."""
        since = now_iso(datetime.now(timezone.utc) - timedelta(hours=max_age_hours))
        sub = select(flow_t.c.point_id, func.max(flow_t.c.id).label("mid")).where(flow_t.c.retrieved_at >= since).group_by(flow_t.c.point_id).subquery()
        q = (
            select(flow_t, points_t.c.rank, points_t.c.kind, points_t.c.place, points_t.c.place_name, points_t.c.lon, points_t.c.lat,
                   points_t.c.edge, points_t.c.highway, points_t.c.road, points_t.c.importance, points_t.c.segment)
            .join(sub, flow_t.c.id == sub.c.mid)
            .join(points_t, points_t.c.id == flow_t.c.point_id)
            .where(points_t.c.active.is_(True))
            .order_by(points_t.c.rank)
        )
        with self.engine.connect() as c:
            return [dict(r) for r in c.execute(q).mappings()]

    def flow_history(self, point_id: str | None, hours: float) -> list[dict]:
        since = now_iso(datetime.now(timezone.utc) - timedelta(hours=hours))
        q = select(flow_t.c.point_id, flow_t.c.retrieved_at, flow_t.c.current_speed, flow_t.c.free_flow_speed, flow_t.c.confidence, flow_t.c.road_closure).where(flow_t.c.retrieved_at >= since)
        if point_id:
            q = q.where(flow_t.c.point_id == point_id)
        with self.engine.connect() as c:
            return [dict(r) for r in c.execute(q.order_by(flow_t.c.id).limit(20000)).mappings()]

    # ------------------------------------------------------------------------------------------------ analyses
    def save_analysis(self, full: dict, summary: dict):
        with self.engine.begin() as c:
            c.execute(insert(analyses_t).values(created_at=full["at"], severity=full["severity"], summary=summary))
        self.set_snapshot("analysis", full["at"], full)

    def latest_analysis(self) -> dict | None:
        s = self.get_snapshot("analysis")
        return s["data"] if s else None

    def analysis_before(self, iso: str) -> dict | None:
        with self.engine.connect() as c:
            r = c.execute(select(analyses_t.c.summary).where(analyses_t.c.created_at <= iso).order_by(analyses_t.c.id.desc()).limit(1)).first()
        return r[0] if r else None

    def analysis_history(self, hours: float) -> list[dict]:
        since = now_iso(datetime.now(timezone.utc) - timedelta(hours=hours))
        with self.engine.connect() as c:
            return [r[0] for r in c.execute(select(analyses_t.c.summary).where(analyses_t.c.created_at >= since).order_by(analyses_t.c.id).limit(5000))]

    # ------------------------------------------------------------------------------------------------ alerts
    def open_alerts(self) -> list[dict]:
        with self.engine.connect() as c:
            return [dict(r) for r in c.execute(select(alerts_t).where(alerts_t.c.cleared_at.is_(None)).order_by(alerts_t.c.id)).mappings()]

    def recent_alerts(self, n: int = 30) -> list[dict]:
        with self.engine.connect() as c:
            return [dict(r) for r in c.execute(select(alerts_t).order_by(alerts_t.c.id.desc()).limit(n)).mappings()]

    def insert_alert(self, a: dict) -> int:
        t = now_iso()
        with self.engine.begin() as c:
            r = c.execute(insert(alerts_t).values(
                key=a["key"], kind=a.get("kind"), level=a.get("level"), title=a.get("title"), message=a.get("message"), data=a.get("data"),
                opened_at=t, updated_at=t, absent_cycles=0,
            ).returning(alerts_t.c.id))
            return int(r.scalar_one())

    def update_alert(self, alert_id: int, **vals):
        with self.engine.begin() as c:
            c.execute(update(alerts_t).where(alerts_t.c.id == alert_id).values(**vals))

    # ------------------------------------------------------------------------------------------------ reports
    def save_report(self, **vals) -> int:
        with self.engine.begin() as c:
            r = c.execute(insert(reports_t).values(created_at=now_iso(), **vals).returning(reports_t.c.id))
            return int(r.scalar_one())

    def latest_report(self, kind: str) -> dict | None:
        q = select(reports_t).where(and_(reports_t.c.kind == kind, reports_t.c.text.is_not(None))).order_by(reports_t.c.id.desc()).limit(1)
        with self.engine.connect() as c:
            r = c.execute(q).mappings().first()
        return dict(r) if r else None

    def ai_reports_today(self) -> int:
        start = datetime.now(MYT).replace(hour=0, minute=0, second=0, microsecond=0)
        with self.engine.connect() as c:
            return int(c.execute(select(func.count()).select_from(reports_t).where(and_(reports_t.c.kind == "ai", reports_t.c.created_at >= now_iso(start)))).scalar_one())

    # ------------------------------------------------------------------------------------------------ emergency signals
    def save_signal(self, s: dict):
        with self.engine.begin() as c:
            self._upsert(c, signals_t, {"id": s["id"]}, {"created_at": s["createdAt"], "updated_at": s["updatedAt"], "data": s})

    def signals_since(self, iso: str, limit: int = 500) -> list[dict]:
        with self.engine.connect() as c:
            return [r[0] for r in c.execute(select(signals_t.c.data).where(signals_t.c.created_at >= iso).order_by(signals_t.c.created_at.desc()).limit(limit))]

    def get_signal(self, sid: str) -> dict | None:
        with self.engine.connect() as c:
            r = c.execute(select(signals_t.c.data).where(signals_t.c.id == sid)).first()
        return r[0] if r else None

    # ------------------------------------------------------------------------------------------------ retention
    def purge(self, days: int) -> dict:
        cut = now_iso(datetime.now(timezone.utc) - timedelta(days=days))
        sig_cut = now_iso(datetime.now(timezone.utc) - timedelta(days=2))
        out = {}
        with self.engine.begin() as c:
            out["flow"] = c.execute(delete(flow_t).where(flow_t.c.retrieved_at < cut)).rowcount
            out["analyses"] = c.execute(delete(analyses_t).where(analyses_t.c.created_at < cut)).rowcount
            out["runs"] = c.execute(delete(runs_t).where(runs_t.c.started_at < cut)).rowcount
            out["incidents"] = c.execute(delete(inc_t).where(and_(inc_t.c.active.is_(False), inc_t.c.last_seen < cut))).rowcount
            out["alerts"] = c.execute(delete(alerts_t).where(and_(alerts_t.c.cleared_at.is_not(None), alerts_t.c.cleared_at < cut))).rowcount
            out["reports"] = c.execute(delete(reports_t).where(reports_t.c.created_at < cut)).rowcount
            out["signals"] = c.execute(delete(signals_t).where(signals_t.c.created_at < sig_cut)).rowcount
            old_months = [m for (m,) in c.execute(select(usage_t.c.period).distinct()) if m < month_key(datetime.now(timezone.utc) - timedelta(days=400)) or (m.startswith("d") and m < day_key(datetime.now(timezone.utc) - timedelta(days=40)))]
            for m in old_months:
                c.execute(delete(usage_t).where(usage_t.c.period == m))
        return out
