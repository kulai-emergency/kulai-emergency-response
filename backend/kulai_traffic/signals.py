"""Emergency signals between people who report an emergency on the dashboard map and the facilities near it.

Same endpoints as the dashboard's own server (/api/signals, /api/signals/stream, /api/signals/{id}/status), kept in
the database for 24 hours so a restart of the web service does not lose them, and pushed live to every open
dashboard with Server-Sent Events. Student demonstration: signals do not reach the real emergency services (999).
"""
from __future__ import annotations

import asyncio
import re
import time
from datetime import datetime, timedelta, timezone

from .db import now_iso

SIGNAL_TYPES = ("medical", "fire", "accident", "crime", "flood", "other")
SIGNAL_STATUSES = ("acknowledged", "responding", "resolved")
_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,24}$")
_GRID_RE = re.compile(r"^[A-Z]{1,2}\d{1,3}$")


class SignalHub:
    def __init__(self, store, facility_ids: set[str], bbox):
        self.store = store
        self.facility_ids = facility_ids
        self.bbox = bbox
        self.clients: set[asyncio.Queue] = set()
        self.loop: asyncio.AbstractEventLoop | None = None
        self.seq = 0

    def known(self, fid) -> bool:
        return isinstance(fid, str) and bool(_ID_RE.match(fid)) and (not self.facility_ids or fid in self.facility_ids)

    def validate(self, b: dict):
        try:
            lon, lat = float(b.get("lon")), float(b.get("lat"))
        except (TypeError, ValueError):
            return None, "lon and lat must be numbers."
        w, s, e, n = self.bbox
        if not (w <= lon <= e and s <= lat <= n):
            return None, "The location is outside the Kulai area served by this dashboard."
        if b.get("type") not in SIGNAL_TYPES:
            return None, f"type must be one of {', '.join(SIGNAL_TYPES)}."
        note = b.get("note") if isinstance(b.get("note"), str) else ""
        note = re.sub(r"[\x00-\x1f\x7f]", " ", note).strip()[:200]
        recipients = []
        for r in (b.get("recipients") or [])[:20] if isinstance(b.get("recipients"), list) else []:
            if not isinstance(r, dict) or not self.known(r.get("facilityId")):
                return None, "Unknown facility in recipients."

            def num(v):
                try:
                    f = float(v)
                    return round(f) if f >= 0 else None
                except (TypeError, ValueError):
                    return None

            recipients.append({"facilityId": r["facilityId"], "etaS": num(r.get("etaS")), "distM": num(r.get("distM")),
                               "reason": "within" if r.get("reason") == "within" else "nearest"})
        if not recipients:
            return None, "No facility to send the signal to."
        grid = b.get("grid") if isinstance(b.get("grid"), str) and _GRID_RE.match(b.get("grid")) else None
        return {"lon": round(lon, 6), "lat": round(lat, 6), "type": b["type"], "note": note, "recipients": recipients, "grid": grid}, None

    def recent(self) -> list[dict]:
        return self.store.signals_since(now_iso(datetime.now(timezone.utc) - timedelta(hours=24)))

    def create(self, sig: dict) -> dict:
        self.seq += 1
        t = now_iso()
        s = {"id": f"S{_b36(int(time.time() * 1000))}{_b36(self.seq)}", **sig, "createdAt": t, "updatedAt": t, "statuses": {}, "source": "server"}
        self.store.save_signal(s)
        self.broadcast(s)
        return s

    def set_status(self, sid: str, facility_id: str, status: str) -> dict | None:
        s = self.store.get_signal(sid)
        if not s:
            return None
        t = now_iso()
        s["statuses"] = {**(s.get("statuses") or {}), facility_id: {"status": status, "at": t}}
        s["updatedAt"] = t
        self.store.save_signal(s)
        self.broadcast(s)
        return s

    def broadcast(self, s: dict):
        import json

        msg = f"event: signal\ndata: {json.dumps(s)}\n\n"
        if not self.loop:
            return
        for q in list(self.clients):
            self.loop.call_soon_threadsafe(_put, q, msg)


def _put(q: asyncio.Queue, msg: str):
    try:
        q.put_nowait(msg)
    except asyncio.QueueFull:
        pass


def _b36(n: int) -> str:
    digits = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"
    out = ""
    while True:
        n, r = divmod(n, 36)
        out = digits[r] + out
        if not n:
            return out
