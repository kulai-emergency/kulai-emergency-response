"""Alert lifecycle: open -> (update | escalate | remind) -> clear, stored in the database, sent to Telegram.

Each condition has one key (for example "closure:<TomTom incident id>" or "route:senai:fire"). While an alert with
that key is open, the same condition only updates it, so the same incident never alerts twice. A condition must be
absent for ALERT_CLEAR_AFTER_CYCLES analyses before the alert is cleared, so alerts do not flap.
"""
from __future__ import annotations

from datetime import timedelta, timezone

from . import logs
from .db import now_iso, parse_iso
from .telegram import Telegram, escape

LEVEL = {"info": 0, "warning": 1, "critical": 2}
# the data each kind of alert is judged on: an alert is only cleared when that data is current, so a failed or
# stale collection never reads as "the road is clear again"
KIND_SOURCES = {
    "closure": ("incidents",), "accident": ("incidents",), "jam": ("incidents",),
    "slow": ("flow",), "deterioration": ("flow",),
    "access": ("incidents", "flow"), "route": ("incidents", "flow"),
}
ICON = {"info": "ℹ️", "warning": "⚠️", "critical": "🚨", "cleared": "✅"}
MYT = timezone(timedelta(hours=8))


def fmt_myt(iso: str | None) -> str:
    t = parse_iso(iso)
    return t.astimezone(MYT).strftime("%d %b %H:%M MYT") if t else "-"


class Alerts:
    def __init__(self, store, telegram: Telegram, settings):
        self.store = store
        self.telegram = telegram
        self.s = settings

    def format(self, a: dict, state: str) -> str:
        ms = self.s.language == "ms"
        if state == "cleared":
            head = f"{ICON['cleared']} <b>{'Selesai' if ms else 'Cleared'}:</b> {escape(a['title'])}"
            body = (f"Keadaan ini tidak lagi dikesan sejak {fmt_myt(now_iso())}." if ms else f"No longer detected since {fmt_myt(now_iso())}.")
        else:
            tag = {"escalated": " (lebih teruk)" if ms else " (escalated)", "reminder": " (masih berlaku)" if ms else " (still active)"}.get(state, "")
            head = f"{ICON.get(a.get('level'), '')} <b>{escape(a['title'])}</b>{tag}"
            body = escape(a.get("message") or "")
        src = ("Sumber: TomTom (data trafik komersial, dilaporkan), analisis automatik Kulai Emergency Response." if ms
               else "Source: TomTom (commercial traffic data, as reported), automatic Kulai Emergency Response analysis.")
        link = f"\n{escape(self.s.public_url)}" if self.s.public_url else ""
        return f"{head}\n{body}\n<i>{src}</i>{link}"

    def _notify(self, a: dict, state: str):
        r = self.telegram.send(self.format(a, state))
        status = "not configured" if r.get("skipped") else f"sent {state}" if r["ok"] else f"failed: {'; '.join(r['errors'])}"
        self.store.update_alert(a["id"], last_notified_at=now_iso(), notify_status=status[:500])

    def reconcile(self, candidates: list[dict], fresh: dict | None = None) -> dict:
        """fresh: {"incidents": bool, "flow": bool}, whether that data was current in this analysis."""
        fresh = fresh or {"incidents": True, "flow": True}
        t = now_iso()
        open_ = [a for a in self.store.open_alerts() if not a["key"].startswith("system:")]
        by_key = {a["key"]: a for a in open_}
        seen, opened, escalated, cleared = set(), [], [], []
        for c in candidates:
            if c["key"] in seen:
                continue
            seen.add(c["key"])
            cur = by_key.get(c["key"])
            if not cur:
                aid = self.store.insert_alert(c)
                a = {**c, "id": aid}
                opened.append(a)
                self._notify(a, "opened")
                continue
            up = LEVEL.get(c["level"], 0) > LEVEL.get(cur["level"], 0)
            self.store.update_alert(cur["id"], level=c["level"], title=c["title"], message=c["message"], data=c.get("data"), updated_at=t, absent_cycles=0)
            a = {**cur, **c, "id": cur["id"]}
            if up:
                escalated.append(a)
                self._notify(a, "escalated")
            elif cur.get("last_notified_at") and (parse_iso(t) - parse_iso(cur["last_notified_at"])).total_seconds() >= self.s.remind_minutes * 60:
                self._notify(a, "reminder")
        kept_unknown = []
        for a in open_:
            if a["key"] in seen:
                continue
            if not all(fresh.get(src, False) for src in KIND_SOURCES.get(a.get("kind") or "", ("incidents", "flow"))):
                kept_unknown.append(a["key"])  # condition cannot be judged: keep the alert open, do not count a miss
                continue
            n = (a.get("absent_cycles") or 0) + 1
            if n >= self.s.clear_after_cycles:
                self.store.update_alert(a["id"], cleared_at=t, updated_at=t, absent_cycles=n)
                cleared.append(a)
                self._notify(a, "cleared")
            else:
                self.store.update_alert(a["id"], absent_cycles=n, updated_at=t)
        if opened or escalated or cleared or kept_unknown:
            logs.info("alerts reconciled", opened=[a["key"] for a in opened], escalated=[a["key"] for a in escalated], cleared=[a["key"] for a in cleared],
                      kept_data_unavailable=kept_unknown)
        return {"opened": opened, "escalated": escalated, "cleared": cleared, "keptDataUnavailable": kept_unknown}

    def raise_system(self, key: str, level: str, title: str, message: str, data=None) -> int:
        cur = next((a for a in self.store.open_alerts() if a["key"] == key), None)
        t = now_iso()
        if cur:
            self.store.update_alert(cur["id"], level=level, title=title, message=message, data=data, updated_at=t)
            if cur.get("last_notified_at") and (parse_iso(t) - parse_iso(cur["last_notified_at"])).total_seconds() >= self.s.remind_minutes * 60:
                self._notify({**cur, "level": level, "title": title, "message": message}, "reminder")
            return cur["id"]
        aid = self.store.insert_alert({"key": key, "kind": "system", "level": level, "title": title, "message": message, "data": data})
        self._notify({"id": aid, "key": key, "level": level, "title": title, "message": message}, "opened")
        return aid

    def resolve_system(self, key: str) -> bool:
        cur = next((a for a in self.store.open_alerts() if a["key"] == key), None)
        if not cur:
            return False
        t = now_iso()
        self.store.update_alert(cur["id"], cleared_at=t, updated_at=t)
        self._notify(cur, "cleared")
        return True
