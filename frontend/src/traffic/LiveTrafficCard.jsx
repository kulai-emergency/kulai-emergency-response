import { useState } from "react";
import { LuActivity, LuCircleAlert, LuGauge, LuRefreshCw } from "react-icons/lu";
import { CONGESTION_COLORS, CONGESTION_LABELS, INCIDENT_COLORS, congestionClass } from "../map/styles.js";
import { useNow } from "../road/RouteParts.jsx";
import { getEngine, getMap } from "../state/analysis.js";
import { setState, useStore } from "../state/store.js";
import {
  INCIDENT_INTERVAL_MS,
  SPEED_MAX_AGE_MS,
  cancelTraffic,
  fetchLiveSpeeds,
  getCollector,
  incidentsInterval,
  liveEtaRule,
  loadServerSpeeds,
  refreshIncidents,
  refreshInterval,
  retryWaitUntil,
  setApplyTraffic,
  setAutoRefresh,
  setAutoSpeeds,
  speedsInterval,
} from "./live.js";
import { DELAY_MAGNITUDE } from "./tomtom.js";
import { Toggle } from "../ui/controls.jsx";
import { fmtDateTime, fmtDist } from "../ui/format.js";

const fmtUpdated = (t) =>
  new Date(t).toLocaleTimeString("en-MY", {
    timeZone: "Asia/Kuala_Lumpur",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

export function LiveTrafficCard() {
  let t = useStore((f) => f.traffic);
  let e = useStore((f) => f.trafficBusy);
  let [a, setA] = useState(t.speedBudget);
  let i = getEngine();
  useNow(15000);
  let n = retryWaitUntil();
  let o = useStore((f) => f.boundary);
  let l = t.serverInfo?.bbox;
  let c = t.server ? getCollector() : null;
  let s = (f) => {
    let v = Math.max(1, Math.round(f / 60000));
    return `${v} minute${v === 1 ? "" : "s"}`;
  };
  let map = new Map();
  for (let f of t.incidents) {
    map.set(f.categoryLabel, (map.get(f.categoryLabel) ?? 0) + 1);
  }
  let h = [...t.incidents].sort(
    (f, v) =>
      (v.category === 8 ? 5 : v.magnitude) - (f.category === 8 ? 5 : f.magnitude) ||
      (v.delayS ?? 0) - (f.delayS ?? 0),
  );
  let length = t.incidents.filter((f) => !(t.incidentEdges[f.id] ?? []).length).length;
  let g = 0;
  let p = 0;
  let x = 0;
  let y = 0;
  let m = [0, 0, 0, 0];
  if (i) {
    for (let [f, v] of t.speeds) {
      if (f >= i.net.nEdges) {
        continue;
      }
      let b = i.net.eLen[f] / 1000;
      g += b;
      if (v.kmh > 0 && v.freeFlow > 0) {
        p += (v.kmh / v.freeFlow) * b;
        m[congestionClass(v.kmh / v.freeFlow)] += b;
      }
      x += v.confidence * b;
      y++;
    }
  }
  return (
    <div className="card live-traffic" id="live-traffic">
      <div className="row wrap">
        <div className="grow">
          <div className="card-title">
            <LuActivity size={16} />
            Live traffic (TomTom)
          </div>
          <div className="card-sub">
            Live incidents, road speeds and traffic tiles from TomTom, updated automatically in the
            background.
          </div>
        </div>
        <span
          className={`badge ${t.status === "ok" && !t.incidentsStale ? "green" : t.status === "error" || t.incidentsStale ? "amber" : ""}`}
        >
          {t.status === "ok"
            ? t.incidentsAt
              ? `${t.incidentsStale ? "Stale, u" : "U"}pdated ${fmtUpdated(t.incidentsAt)} (Malaysia time)`
              : "Connected"
            : t.status === "error"
              ? "Not available"
              : t.hasKey
                ? "Connecting…"
                : "Not available here"}
        </span>
      </div>
      {!t.hasKey && (
        <div className="note box">
          {t.serverInfo && !t.serverInfo.configured
            ? "Live traffic is not set up on the dashboard server yet, so no live traffic is shown."
            : "Live traffic is not available in this copy of the dashboard, so no live traffic is shown. It appears automatically when the dashboard is opened through its server (Buka-Dashboard-Trafik or a hosted copy)."}
        </div>
      )}
      {t.hasKey && (
        <>
          <div className="row wrap">
            <button
              className="btn sm"
              type="button"
              disabled={!!e || !!n}
              onClick={() => {
                refreshIncidents();
              }}
            >
              <LuRefreshCw size={13} />
              Refresh incidents
            </button>
            <Toggle checked={t.autoRefresh} onChange={setAutoRefresh}>
              {c
                ? `Check for new data every ${Math.round(refreshInterval() / 1000)} seconds`
                : `Refresh every ${INCIDENT_INTERVAL_MS / 60000} minutes`}
            </Toggle>
          </div>
          {c && (
            <div className="note" id="cloud-collector-note">
              The server collects incidents every {s(incidentsInterval())} and live speeds every{" "}
              {s(speedsInterval())}
              {c.monitoringPoints
                ? ` at ${c.monitoringPoints} monitoring points on the main emergency roads`
                : ""}
              , around the clock and stores them. This page reads the stored data; it sends no request to
              TomTom for it.
              {c.paced
                ? " The interval is stretched so that the month's TomTom requests stay within the server's limit."
                : ""}
            </div>
          )}
          {c && !c.alive && (
            <div className="note box" role="status">
              <LuCircleAlert size={13} /> The server's traffic collector is not running at the moment, so the
              data below may be old (see its time).
            </div>
          )}
          <Toggle checked={t.apply} onChange={setApplyTraffic}>
            Apply live road closures and speeds to the current network
          </Toggle>
          <div className="note">
            {t.apply
              ? "Live road closures are added to the scenario (source “Live (TomTom)”) and live speeds replace modelled speeds on the matched roads. The baseline stays the modelled normal network."
              : "Live data is shown on the map only; the analysis uses the scenario and modelled speeds."}
          </div>
        </>
      )}
      {e && (
        <div className="row osm-busy" role="status">
          <span className="spinner" aria-hidden="true" />
          <span className="grow">{e}</span>
          {e.startsWith("Live speeds") && (
            <button className="btn sm ghost" type="button" onClick={cancelTraffic}>
              Cancel
            </button>
          )}
        </div>
      )}
      {t.status === "error" && (
        <div className="note box" role="alert">
          <LuCircleAlert size={13} /> {t.message}
        </div>
      )}
      {n && t.status !== "error" && (
        <div className="note box" role="status">
          <LuCircleAlert size={13} /> TomTom rate limit: the next request is allowed at {fmtUpdated(n)}.
        </div>
      )}
      {t.incidentsAt && (
        <div className="group">
          <div className="sub-h">
            Live incidents{" "}
            <span className="faint">
              ({t.incidents.length}, fetched {fmtDateTime(t.incidentsAt)})
            </span>
            {t.incidentsStale && <span className="badge amber">Stale</span>}
          </div>
          {t.incidentsStale && (
            <div className="note">
              These incidents are older than {s(incidentsInterval())}. Refresh to see the current situation;
              closures from them stay in the scenario, labelled “Live (TomTom)”.
            </div>
          )}
          {t.incidents.length === 0 && (
            <div className="note">
              TomTom reported no incidents for this area at {fmtUpdated(t.incidentsAt)} (Malaysia time). This
              does not prove that there are none.
            </div>
          )}
          <div className="note">
            {o && o.limitAnalysis
              ? `${t.incidents.length} of ${t.incidentsAll.length} reported incident${t.incidentsAll.length === 1 ? "" : "s"} lie inside the ${o.builtIn ? "Kulai District Boundary (approximate)" : "uploaded boundary"}; only those are shown and applied.`
              : l
                ? `Area: the approximate box ${l[0].toFixed(2)} to ${l[2].toFixed(2)} \xB0E, ${l[1].toFixed(2)} to ${l[3].toFixed(2)} \xB0N, not the district boundary. Upload a boundary (Data & Methods) to keep only incidents inside it.`
                : "Area: an approximate box around the road data, not the district boundary. Upload a boundary (Data & Methods) to keep only incidents inside it."}{" "}
            Retrieved {fmtUpdated(t.incidentsAt)} (Malaysia time); this is the retrieval time, not when the
            traffic was observed.
          </div>
          {map.size > 0 && (
            <div
              className="row wrap"
              style={{
                gap: 6,
              }}
            >
              {[...map.entries()]
                .sort((f, v) => v[1] - f[1])
                .map(([f, v]) => (
                  <span key={f} className="badge">
                    {f}: {v}
                  </span>
                ))}
            </div>
          )}
          {h.length > 0 && (
            <ul className="inc-list" aria-label="Live incidents">
              {h.slice(0, 8).map((f) => {
                let v = t.incidentEdges[f.id] ?? [];
                let b = [f.roadNumbers.join("/"), f.from && f.to ? `${f.from} to ${f.to}` : f.from || f.to]
                  .filter(Boolean)
                  .join(", ");
                return (
                  <li key={f.id}>
                    <span
                      className="inc-dot"
                      style={{
                        background: INCIDENT_COLORS[Math.min(4, f.magnitude)],
                      }}
                      aria-hidden="true"
                    >
                      {f.category === 8 ? "×" : "!"}
                    </span>
                    <span className="grow">
                      <b>{f.categoryLabel}</b>
                      {b ? `: ${b}` : ""}
                      <span className="faint">
                        {" "}
                        {DELAY_MAGNITUDE[f.magnitude] ?? ""} delay
                        {f.delayS ? `, ${Math.round(f.delayS / 60)} min` : ""}
                        {f.lengthM ? `, ${fmtDist(f.lengthM)}` : ""}
                        {v.length ? "" : ", not matched to an OSM road"}
                      </span>
                    </span>
                    <button
                      className="btn sm ghost"
                      type="button"
                      onClick={() => {
                        if (v.length) {
                          setState({
                            highlight: {
                              edges: v,
                              label: f.categoryLabel,
                            },
                          });
                          getMap()?.fitEdges(v, 90);
                        } else {
                          let j =
                            f.geometry.type === "Point" ? f.geometry.coordinates : f.geometry.coordinates[0];
                          getMap()?.flyTo(j[0], j[1], 15);
                        }
                      }}
                    >
                      View
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {length > 0 && (
            <div className="note">
              {length} incident{length === 1 ? "" : "s"} could not be matched to an OSM road within 20 m;
              shown on the map, not applied.
            </div>
          )}
        </div>
      )}
      {t.hasKey && (
        <div className="group">
          <div className="sub-h">
            <LuGauge size={14} />
            Live speeds on main roads
          </div>
          {c ? (
            <>
              <div className="note">
                Collected by the server at its monitoring points on Kulai's main emergency roads (one TomTom
                request per point per run); each answer covers a stretch of road. Loaded here automatically.
              </div>
              <div className="row wrap">
                <button
                  className="btn sm cyan"
                  type="button"
                  disabled={!!e}
                  onClick={() => {
                    loadServerSpeeds();
                  }}
                >
                  Reload live speeds
                </button>
                <Toggle checked={t.autoSpeeds} onChange={setAutoSpeeds}>
                  Update automatically
                </Toggle>
              </div>
            </>
          ) : (
            <>
              <div className="note">
                One TomTom request per sample point on Kulai's motorway, trunk, primary and secondary roads;
                each answer covers a stretch of road. Requests count towards the dashboard's TomTom quota.
              </div>
              <div className="row wrap">
                <label
                  className="row"
                  style={{
                    gap: 6,
                    fontSize: 12.5,
                  }}
                >
                  Up to
                  <select
                    className="select"
                    style={{
                      width: 84,
                    }}
                    aria-label="Number of requests"
                    value={a}
                    onChange={(f) => setA(Number(f.target.value))}
                  >
                    {[20, 60, 120, 200].map((f) => (
                      <option key={f} value={f}>
                        {f}
                      </option>
                    ))}
                  </select>
                  requests
                </label>
                <button
                  className="btn sm cyan"
                  type="button"
                  disabled={!!e || !!n}
                  onClick={() => {
                    fetchLiveSpeeds(a);
                  }}
                >
                  Get live speeds
                </button>
              </div>
              <Toggle checked={t.autoSpeeds} disabled={!t.speedsAt} onChange={setAutoSpeeds}>
                Refresh live speeds every {SPEED_MAX_AGE_MS / 60000} minutes
                {t.speedsAt
                  ? ` (${t.speedBudget} requests each time, about ${t.speedBudget * (60 / (SPEED_MAX_AGE_MS / 60000))} per hour)`
                  : " (get live speeds once first)"}
              </Toggle>
            </>
          )}
          {t.speedsAt && (
            <>
              <div className="res-grid three">
                <div className="res">
                  <div className="v num">
                    {g.toFixed(1)}
                    <small>km</small>
                  </div>
                  <div className="k">road with a live speed</div>
                </div>
                <div className="res">
                  <div className="v num">
                    {g ? Math.round((100 * p) / g) : 0}
                    <small>%</small>
                  </div>
                  <div className="k">of free-flow speed (length-weighted)</div>
                </div>
                <div className="res">
                  <div className="v num">{g ? (x / g).toFixed(2) : "—"}</div>
                  <div className="k">TomTom confidence (1 = fully live)</div>
                </div>
              </div>
              <div className="traffic-bar" role="img" aria-label="Share of road by live speed class">
                {m.map((f, v) => {
                  if (f > 0) {
                    return (
                      <span
                        key={v}
                        style={{
                          flex: f,
                          background: CONGESTION_COLORS[v],
                        }}
                        title={`${CONGESTION_LABELS[v]}: ${f.toFixed(1)} km`}
                      />
                    );
                  }
                  return null;
                })}
              </div>
              <div className="note">
                {t.samples.requested} {c ? "monitoring point readings collected by the server" : "requests"}{" "}
                at {fmtUpdated(t.speedsAt)} (Malaysia time), {t.samples.matched} matched to OSM roads ({y}{" "}
                segments)
                {t.samples.closures ? `, ${t.samples.closures} marked closed` : ""}. Each answer is TomTom's
                nearest-road sample; the samples cover only these roads, not the whole district. Other roads
                keep modelled speeds.
              </div>
              {t.speedsStale && (
                <div className="note box" role="status">
                  <LuCircleAlert size={13} /> These speeds are older than {s(speedsInterval())}: they stay on
                  the map as stale, and ETAs use modelled speeds until{" "}
                  {c ? "the server collects new ones" : "you get live speeds again"}.
                </div>
              )}
            </>
          )}
        </div>
      )}
      <div className="note">{liveEtaRule()}</div>
      <div className="note">
        Traffic data © TomTom (a commercial service, not official government data). Shown as received, with
        its time; {c ? "kept by the server for its history and alerts." : "not stored."}
      </div>
    </div>
  );
}
