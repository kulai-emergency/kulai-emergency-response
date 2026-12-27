"""JSON-line logging with secret redaction (Render shows these lines in the service's Logs tab)."""
from __future__ import annotations

import json
import logging
import sys
from datetime import datetime, timezone

_redact = lambda s: s  # noqa: E731


class _JsonFormatter(logging.Formatter):
    def __init__(self, role: str):
        super().__init__()
        self.role = role

    def format(self, record: logging.LogRecord) -> str:
        out = {
            "t": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z",
            "level": record.levelname.lower(),
            "role": self.role,
            "msg": _redact(record.getMessage()),
        }
        extra = getattr(record, "fields", None)
        if extra:
            out.update({k: _redact(v) if isinstance(v, str) else v for k, v in extra.items()})
        if record.exc_info:
            out["error"] = _redact(self.formatException(record.exc_info))
        return json.dumps(out, default=str)


def setup_logging(role: str, settings) -> logging.Logger:
    global _redact
    _redact = settings.redact
    h = logging.StreamHandler(sys.stdout)
    h.setFormatter(_JsonFormatter(role))
    root = logging.getLogger()
    root.handlers[:] = [h]
    root.setLevel(settings.log_level if settings.log_level in ("DEBUG", "INFO", "WARNING", "ERROR") else "INFO")
    # request logs from httpx would print full URLs; the key is never in a URL we log, but keep them quiet anyway
    logging.getLogger("httpx").setLevel(logging.WARNING)
    logging.getLogger("httpcore").setLevel(logging.WARNING)
    return logging.getLogger("kulai")


log = logging.getLogger("kulai")


def info(msg: str, **fields):
    log.info(msg, extra={"fields": fields})


def warn(msg: str, **fields):
    log.warning(msg, extra={"fields": fields})


def error(msg: str, **fields):
    log.error(msg, extra={"fields": fields})
