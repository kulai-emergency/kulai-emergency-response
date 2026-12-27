#!/usr/bin/env python3
"""Fail if anything that looks like a real secret is in the repository (run by CI before the tests).

Looks for TomTom-style keys assigned in files, Anthropic keys, Telegram bot tokens, database URLs with a password,
and .env files. The test-double constants in backend/tests/fake_providers.py are allowed (they are not real keys).
"""
from __future__ import annotations

import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
# test-double values used by the tests (not real secrets)
ALLOWED = {"test-tomtom-key-0000", "123456:TEST-telegram-token", "sk-ant-test-0000000000", "kulai-ci-only", "pa55word", "Pa55%40word"}
PATTERNS = {
    "TomTom key": re.compile(r"TOMTOM_API_KEY\s*[=:]\s*['\"]?([A-Za-z0-9]{20,})"),
    "key in a TomTom URL": re.compile(r"api\.tomtom\.com[^\s'\"]*[?&]key=([A-Za-z0-9]{20,})"),
    "Anthropic key": re.compile(r"(sk-ant-[A-Za-z0-9_-]{20,})"),
    "Telegram bot token": re.compile(r"\b(\d{6,12}:[A-Za-z0-9_-]{30,})\b"),
    "database URL with password": re.compile(r"postgres(?:ql)?(?:\+psycopg)?://[^:\s/'\"]+:([^@\s'\"]{6,})@(?!127\.0\.0\.1|localhost)"),
}
SKIP_DIRS = {".git", "node_modules", "__pycache__", ".venv", "venv"}
SKIP_EXT = {".png", ".jpg", ".gz", ".ico", ".woff", ".woff2", ".pdf", ".zip"}


def files():
    try:
        out = subprocess.run(["git", "ls-files"], cwd=ROOT, capture_output=True, text=True, check=True).stdout.split("\n")
        return [ROOT / f for f in out if f]
    except Exception:  # noqa: BLE001
        return [p for p in ROOT.rglob("*") if p.is_file() and not set(p.relative_to(ROOT).parts) & SKIP_DIRS]


def main() -> int:
    bad = []
    for p in files():
        rel = p.relative_to(ROOT).as_posix()
        if p.name == ".env" or p.name.endswith(".env") and p.name != ".env.example":
            bad.append(f"{rel}: .env files must not be committed")
            continue
        if p.suffix.lower() in SKIP_EXT or not p.is_file() or p.stat().st_size > 6_000_000:
            continue
        try:
            text = p.read_text(encoding="utf-8")
        except (UnicodeDecodeError, OSError):
            continue
        for name, rx in PATTERNS.items():
            for m in rx.finditer(text):
                val = m.group(1)
                if val in ALLOWED or "YOUR" in val.upper() or set(val) <= {"x", "X", "*", "."}:
                    continue
                line = text.count("\n", 0, m.start()) + 1
                bad.append(f"{rel}:{line}: possible {name}")
    if bad:
        print("Possible secrets found:\n" + "\n".join(bad))
        return 1
    print(f"No secrets found ({len(files())} files checked).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
