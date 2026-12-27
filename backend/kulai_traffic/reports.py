"""Situation reports. A rule-based report is always written from the analysis; when ANTHROPIC_API_KEY is set, Claude
(Anthropic Messages API, called from the worker) also writes a short narrative from the same facts only.

Alerts never wait for the AI: they come from the fixed rules in analysis.py. The AI is told to use only the facts
it is given, to say "reported by TomTom" for incidents, and never to call an incident confirmed.
"""
from __future__ import annotations

import json

import httpx

from . import logs
from .alerts import fmt_myt

SEV = {
    "ms": {"normal": "Normal", "moderate": "Sederhana", "severe": "Teruk", "critical": "Kritikal", "unknown": "Tidak diketahui (data lapuk)"},
    "en": {"normal": "Normal", "moderate": "Moderate", "severe": "Severe", "critical": "Critical", "unknown": "Unknown (data stale)"},
}


def report_facts(snap: dict, open_alerts: list[dict]) -> dict:
    routes = []
    for p in snap.get("routes", []):
        for c, r in p["byCategory"].items():
            if r.get("ok"):
                b = r["routes"][0]
                routes.append({"place": p["name"], "category": c, "normalBestEtaMin": r["normalBestEtaMin"], "etaMinNow": b["etaMinNow"], "via": b["via"],
                               "from": (b["from"] or {}).get("name"), "delayMin": r["delayMin"],
                               "alternatives": [{"via": x["via"], "etaMinNow": x["etaMinNow"]} for x in r["routes"][1:]]})
            else:
                routes.append({"place": p["name"], "category": c, "noPassableRoute": True, "message": r.get("message")})
    return {
        "generatedAt": snap["at"], "timeZoneNote": "Times are ISO 8601 UTC; Malaysia time is UTC+8.",
        "dataTime": snap["dataAt"], "dataAgeMinutes": snap["ageMin"], "dataStale": snap["stale"], "severity": snap["severity"],
        "incidents": {**{k: v for k, v in snap["incidents"].items() if k != "list"},
                      "list": [{k: v for k, v in i.items() if k not in ("at",)} for i in snap["incidents"]["list"][:12]]},
        "flow": {**{k: v for k, v in snap["flow"].items() if k != "list"},
                 "list": [{k: v for k, v in p.items() if k not in ("lon", "lat", "matchedEdges")} for p in snap["flow"]["list"] if p["class"] != "free"][:12]},
        "accessibility": snap["access"], "affectedEmergencyCorridors": snap["corridors"][:8], "emergencyRoutesToKeyPlaces": routes,
        "changeSinceEarlier": snap.get("change"), "openAlerts": [{"level": a["level"], "title": a["title"], "since": a["opened_at"]} for a in open_alerts],
        "thresholds": snap["thresholds"], "coverage": snap["coverage"],
    }


def rule_report(snap: dict, lang: str = "en") -> str:
    ms = lang == "ms"
    s = [f"Status trafik Kulai: {SEV['ms'][snap['severity']]}." if ms else f"Kulai traffic status: {SEV['en'][snap['severity']]}."]
    stale = snap["stale"]["incidents"] or snap["stale"]["flow"]
    s.append((f"Data insiden {fmt_myt(snap['dataAt']['incidents'])}, kelajuan {fmt_myt(snap['dataAt']['flow'])}" + (" (sebahagian data lapuk dan tidak digunakan)" if stale else "") + ".")
             if ms else (f"Incident data {fmt_myt(snap['dataAt']['incidents'])}, speeds {fmt_myt(snap['dataAt']['flow'])}" + (" (some data is stale and was left out)" if stale else "") + "."))
    i = snap["incidents"]
    s.append(f"Insiden dilaporkan TomTom dalam sempadan anggaran: {i['insideBoundary']} ({i['closures']} jalan ditutup, {i['accidents']} kemalangan, {i['jams']} kesesakan)."
             if ms else f"Incidents reported by TomTom inside the approximate boundary: {i['insideBoundary']} ({i['closures']} road closures, {i['accidents']} accidents, {i['jams']} jams).")
    f = snap["flow"]
    if f["points"]:
        mr = "-" if f["meanRatio"] is None else f"{round(f['meanRatio'] * 100)}%"
        s.append(f"Titik pemantauan: {f['reliablePoints']}/{f['points']} bacaan boleh dipercayai, purata {mr} daripada kelajuan bebas; {f['severe']} sangat perlahan atau ditutup, {f['heavy']} perlahan."
                 if ms else f"Monitoring points: {f['reliablePoints']}/{f['points']} reliable readings, mean {mr} of free-flow speed; {f['severe']} very slow or closed, {f['heavy']} slow.")
    else:
        s.append("Tiada bacaan kelajuan semasa." if ms else "No current speed readings.")
    for a in snap["access"]["categories"]:
        if (a.get("lostPct") or 0) >= 1 or a.get("disconnected"):
            s.append(f"{a['label']}: {a['lostPct']}% kawasan {a['minutes']:g} minit hilang." if ms else f"{a['label']}: {a['lostPct']}% of the {a['minutes']:g}-minute area lost.")
    delayed = [(p["name"], c, r) for p in snap.get("routes", []) for c, r in p["byCategory"].items() if r.get("ok") and (r.get("delayMin") or 0) >= 1]
    if delayed:
        s.append(("Laluan kecemasan lebih lambat: " if ms else "Slower emergency routes: ") + "; ".join(f"{n} ({c}) +{r['delayMin']} min" for n, c, r in delayed[:6]) + ".")
    if snap["corridors"]:
        s.append(("Laluan kecemasan terjejas: " if ms else "Affected emergency corridors: ") + "; ".join(f"{c['road']} ({', '.join(c['reasons'])})" for c in snap["corridors"][:5]) + ".")
    ch = snap.get("change")
    if ch and ch.get("meanRatio") is not None:
        sign = "+" if ch["meanRatio"] > 0 else ""
        s.append(f"Perubahan nisbah kelajuan sejak {fmt_myt(ch['since'])}: {sign}{ch['meanRatio']}." if ms else f"Change in speed ratio since {fmt_myt(ch['since'])}: {sign}{ch['meanRatio']}.")
    s.append("Liputan: kelajuan langsung hanya di titik pemantauan; jalan lain guna kelajuan model." if ms else "Coverage: live speeds only at the monitoring points; other roads use modelled speeds.")
    return " ".join(s)


def system_prompt(lang: str) -> str:
    language = "Bahasa Melayu (Malaysian Malay)" if lang == "ms" else "English"
    return "\n".join([
        "You write short traffic situation reports for emergency responders in the Kulai Emergency Response GIS project (Kulai District, Johor, Malaysia).",
        "Use ONLY the facts in the JSON the user sends. Do not add roads, places, incidents, numbers, causes, forecasts or advice that the facts do not contain.",
        "Incidents are reports from TomTom's traffic data: say 'reported by TomTom' and never describe an incident as confirmed.",
        "If something is missing or stale, say it is not available. Never call stale data current.",
        "Live speeds exist only at the listed monitoring points; route times are modelled car travel times; say so briefly.",
        "Convert times to Malaysia time (UTC+8) and write them as HH:MM.",
        f"Write in {language}, plain text without Markdown, at most 180 words, in this order:",
        "1) overall status and data time; 2) significant congestion, closures and accidents reported; 3) emergency routes to key places and facility accessibility affected, with alternatives where given; 4) change since the earlier analysis; 5) data limits in one sentence.",
    ])


class Reporter:
    def __init__(self, settings, store, client: httpx.Client | None = None):
        self.s = settings
        self.store = store
        self.client = client or httpx.Client(timeout=60)

    @property
    def enabled(self) -> bool:
        return bool(self.s.anthropic_key)

    def write(self, snap: dict, trigger: str, open_alerts: list[dict]) -> dict:
        lang = self.s.language
        facts = report_facts(snap, open_alerts)
        rule_text = rule_report(snap, lang)
        self.store.save_report(kind="rule", trigger=trigger, language=lang, text=rule_text)
        if not self.enabled:
            return {"kind": "rule", "text": rule_text}
        if self.store.ai_reports_today() >= self.s.ai_max_per_day:
            return {"kind": "rule", "text": rule_text, "aiSkipped": "daily cap"}
        try:
            r = self.client.post(
                f"{self.s.anthropic_base}/v1/messages",
                headers={"x-api-key": self.s.anthropic_key, "anthropic-version": "2023-06-01", "content-type": "application/json"},
                json={"model": self.s.anthropic_model, "max_tokens": self.s.ai_max_tokens, "system": system_prompt(lang),
                      "messages": [{"role": "user", "content": "Facts (JSON):\n" + json.dumps(facts, ensure_ascii=False)}]},
            )
            body = r.json() if r.headers.get("content-type", "").startswith("application/json") else {}
            if r.status_code != 200:
                raise RuntimeError(f"Anthropic API HTTP {r.status_code}: {(body.get('error') or {}).get('message', '')}")
            text = "\n".join(c.get("text", "") for c in body.get("content", []) if c.get("type") == "text").strip()
            if not text:
                raise RuntimeError("Anthropic API answered without text.")
            usage = body.get("usage") or {}
            self.store.save_report(kind="ai", trigger=trigger, model=body.get("model", self.s.anthropic_model), language=lang, text=text,
                                   input_tokens=usage.get("input_tokens"), output_tokens=usage.get("output_tokens"))
            return {"kind": "ai", "text": text, "model": body.get("model", self.s.anthropic_model)}
        except Exception as e:  # noqa: BLE001
            msg = self.s.redact(str(e))[:300]
            self.store.save_report(kind="ai", trigger=trigger, model=self.s.anthropic_model, language=lang, text=None, error=msg)
            logs.warn("AI report failed; the rule-based report stands", error=msg)
            return {"kind": "rule", "text": rule_text, "aiError": msg}
