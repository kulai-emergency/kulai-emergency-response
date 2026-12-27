"""Telegram Bot API notifications (optional: set TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_IDS on the worker)."""
from __future__ import annotations

import html
import time

import httpx

from . import logs


def escape(s) -> str:
    return html.escape(str(s if s is not None else ""), quote=False)


class Telegram:
    def __init__(self, token: str, chat_ids: list[str], base: str = "https://api.telegram.org", client: httpx.Client | None = None,
                 redact=lambda s: s, sleep=time.sleep):
        self.token = token
        self.chat_ids = chat_ids
        self.base = base.rstrip("/")
        self.client = client or httpx.Client(timeout=15)
        self.redact = redact
        self.sleep = sleep

    @property
    def enabled(self) -> bool:
        return bool(self.token and self.chat_ids)

    def send(self, html_text: str) -> dict:
        if not self.enabled:
            return {"ok": False, "skipped": True, "errors": []}
        errors = []
        sent = 0
        for n, chat in enumerate(self.chat_ids, start=1):
            label = f"chat {n} of {len(self.chat_ids)}"  # chat ids are not repeated in errors (they end up in /api/alerts)
            for attempt in range(3):
                try:
                    r = self.client.post(f"{self.base}/bot{self.token}/sendMessage",
                                         json={"chat_id": chat, "text": html_text[:4000], "parse_mode": "HTML", "disable_web_page_preview": True})
                except httpx.HTTPError as e:
                    err = f"{label}: {type(e).__name__}"
                else:
                    if r.status_code == 200:
                        sent += 1
                        err = None
                        break
                    if r.status_code == 429 or r.status_code >= 500:
                        try:
                            wait = float(r.json().get("parameters", {}).get("retry_after", 2))
                        except Exception:  # noqa: BLE001
                            wait = 2.0
                        err = f"{label}: HTTP {r.status_code}"
                        self.sleep(min(wait, 30))
                        continue
                    err = f"{label}: HTTP {r.status_code} {self.redact(r.text[:120]).replace(str(chat), '***')}"
                    break
                self.sleep(2)
            if err:
                errors.append(self.redact(err))
        if errors:
            logs.warn("telegram send failed", errors=errors)
        return {"ok": sent == len(self.chat_ids), "skipped": False, "errors": errors}
