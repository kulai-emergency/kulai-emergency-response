import { createElement, useEffect, useState } from "react";
import {
  LuArrowUp,
  LuArrowUpLeft,
  LuArrowUpRight,
  LuCircleDot,
  LuClock,
  LuCornerUpLeft,
  LuCornerUpRight,
  LuFlag,
  LuMerge,
  LuRotateCw,
  LuUndo2,
} from "react-icons/lu";
import { CATEGORIES, CONGESTION_COLORS } from "../map/styles.js";
import { OPTION_RULES } from "../network/directions.js";
import { getMap, useResults } from "../state/analysis.js";
import { goToSection, setState, useStore } from "../state/store.js";
import { compareTomtomRoute, liveEtaRule, routeKey } from "../traffic/live.js";
import { CategoryGlyph } from "../ui/controls.jsx";
import { fmtDist } from "../ui/format.js";

export function useNow(t = 30000) {
  let [e, setE] = useState(() => Date.now());
  useEffect(() => {
    let r = window.setInterval(() => setE(Date.now()), t);
    return () => clearInterval(r);
  }, [t]);
  return e;
}

const fmtClockTime = (t) =>
  new Date(t).toLocaleTimeString("en-MY", {
    timeZone: "Asia/Kuala_Lumpur",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

const fmtDuration = (t) => {
  let e = Math.max(1, Math.round(t / 60));
  if (e < 60) {
    return `${e} min`;
  }
  return `${Math.floor(e / 60)} h ${e % 60} min`;
};

function delayLabel(t) {
  let e = t.route.timeS - t.normalTimeS;
  if (Math.abs(e) < 60) {
    return {
      text: "Usual travel time",
      tone: "ok",
    };
  }
  let a = e / Math.max(60, t.normalTimeS);
  return {
    text: `${e > 0 ? "+" : "−"}${fmtDuration(Math.abs(e))} vs normal`,
    tone: e <= 0 ? "ok" : a < 0.25 ? "warn" : "bad",
  };
}

function CongestionBar({ o }) {
  let o_congestion = o.congestion;
  if (o_congestion.byClass.reduce((acc, item) => acc + item, 0) + o_congestion.noData <= 0) {
    return null;
  }
  return (
    <div className="traffic-bar" role="img" aria-label="Live traffic along this route">
      {o_congestion.byClass.map((r, i) => {
        if (r > 0) {
          return (
            <span
              key={i}
              style={{
                flex: r,
                background: CONGESTION_COLORS[i],
              }}
            />
          );
        }
        return null;
      })}
      {o_congestion.noData > 0 && (
        <span
          style={{
            flex: o_congestion.noData,
            background: "rgba(56, 189, 248,0.45)",
          }}
          title="No live data"
        />
      )}
    </div>
  );
}

const CATEGORY_NOUN = {
  hospital: "hospital",
  clinic: "clinic",
  police: "police",
  fire: "fire & rescue",
  apm: "APM",
};

export function RouteChoices() {
  let t = useResults((d) => d?.route.options ?? []);
  let e = useStore((d) => d.route.option);
  let a = useStore((d) => d.route.showAlternative);
  let r = useStore((d) => d.traffic.speeds.size > 0);
  let i = useStore((d) => d.traffic.speedsStale);
  let n = useNow();
  if (!t.length) {
    return null;
  }
  let o = Math.min(e, t.length - 1);
  let l = t.reduce((acc, item, index) => {
    if (item.route.timeS < t[acc].route.timeS) {
      return index;
    }
    return acc;
  }, 0);
  let c = t.reduce((acc, item, index) => {
    if (item.route.lengthM < t[acc].route.lengthM) {
      return index;
    }
    return acc;
  }, 0);
  let s = a ? t : [t[o]];
  return (
    <div className="route-choices" role="radiogroup" aria-label="Route choices">
      {s.map((o_1) => {
        let h = t.indexOf(o_1);
        let u = delayLabel(o_1);
        let worst = o_1.congestion.worst;
        return (
          <button
            key={h}
            type="button"
            role="radio"
            aria-checked={h === o}
            className={`choice${h === o ? " sel" : ""}`}
            onClick={() =>
              setState((p) => ({
                route: {
                  ...p.route,
                  option: h,
                },
              }))
            }
          >
            <div
              className="row wrap"
              style={{
                alignItems: "baseline",
                rowGap: 2,
              }}
            >
              <span className={`dur ${u.tone}`}>{fmtDuration(o_1.route.timeS)}</span>
              <span className="grow eta">Arrive {fmtClockTime(n + o_1.route.timeS * 1000)}</span>
              <span className="num muted">{fmtDist(o_1.route.lengthM)}</span>
            </div>
            <div className="via">
              {o_1.via ? `via ${o_1.via}` : `Route ${h + 1}`}
              {h === l && t.length > 1 && <span className="badge cyan">Fastest</span>}
              {h === c && h !== l && <span className="badge">Shortest</span>}
              <span className={`badge eta-kind${o_1.liveEta ? " green" : ""}`}>
                {o_1.liveEta ? "Live ETA" : "Estimated ETA (modelled speeds)"}
              </span>
            </div>
            <div className={`sub ${u.tone}`}>
              {u.text}
              {r && !i
                ? o_1.liveShare > 0
                  ? `; live speeds on ${Math.round(o_1.liveShare * 100)}% of the route${worst ? `, ${worst.cls === 3 ? "very slow" : "heavy"} on ${worst.name} (${fmtDist(worst.lengthM)})` : ""}`
                  : "; no live speeds on this route"
                : r
                  ? "; live speeds are stale, so modelled speeds are used"
                  : "; live traffic not connected"}
            </div>
            {o_1.outsideM > 50 && (
              <div className="sub">
                Leaves the study area for {fmtDist(o_1.outsideM)} (allowed: emergency routes may use roads
                outside the district)
              </div>
            )}
            {o_1.trafficDelayS !== null && (
              <div className="sub">
                {Math.abs(o_1.trafficDelayS) < 30
                  ? "No traffic delay on the live-covered roads"
                  : `Traffic delay ${o_1.trafficDelayS > 0 ? "+" : "−"}${fmtDuration(Math.abs(o_1.trafficDelayS))} vs free flow on the live-covered roads (TomTom)`}
              </div>
            )}
            {r && !i && <CongestionBar o={o_1} />}
          </button>
        );
      })}
      {a && t.length === 1 && (
        <div className="note">No other route is distinct enough to offer. {OPTION_RULES.text}</div>
      )}
      <div className="note eta-rule">{liveEtaRule()}</div>
    </div>
  );
}

const TURN_ICONS = {
  depart: LuCircleDot,
  continue: LuArrowUp,
  "slight-left": LuArrowUpLeft,
  "slight-right": LuArrowUpRight,
  left: LuCornerUpLeft,
  right: LuCornerUpRight,
  "sharp-left": LuCornerUpLeft,
  "sharp-right": LuCornerUpRight,
  uturn: LuUndo2,
  ramp: LuArrowUpRight,
  merge: LuMerge,
  roundabout: LuRotateCw,
  arrive: LuFlag,
};

export function Directions() {
  let t = useResults((n) => n?.route.options ?? []);
  let e = useStore((n) => n.route.option);
  let a = useNow();
  if (!t.length) {
    return null;
  }
  let r = t[Math.min(e, t.length - 1)];
  let i = 0;
  return (
    <details className="disclose group" open>
      <summary>
        <span className="chev" aria-hidden="true">
          ›
        </span>
        Directions ({r.steps.length - 1} steps, {fmtDist(r.route.lengthM)})
      </summary>
      <ol className="steps-list">
        {r.steps.map((n, o) => {
          let l = TURN_ICONS[n.maneuver];
          let c = a + i * 1000;
          i += n.timeS;
          return (
            <li key={o}>
              <button type="button" onClick={() => getMap()?.flyTo(n.lon, n.lat, 17)}>
                <span className={`mv ${n.maneuver}`} aria-hidden="true">
                  {createElement(l, {
                    size: 16,
                  })}
                </span>
                <span className="grow">
                  <span className="txt">{n.text}</span>
                  {n.maneuver !== "arrive" ? (
                    <span className="faint">
                      {fmtDist(n.distanceM)}
                      {n.timeS >= 30 ? `, ${fmtDuration(n.timeS)}` : ""}
                    </span>
                  ) : (
                    <span className="faint">at {fmtClockTime(c)}</span>
                  )}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
      <div className="note">
        Directions follow OpenStreetMap road names, one-way and roundabout tags. Arrival times assume leaving
        now.
      </div>
    </details>
  );
}

export function ArrivalBoard() {
  let t = useResults((n) => n?.route.board ?? []);
  let e = useStore((n) => n.traffic.speeds.size > 0 && !n.traffic.speedsStale);
  let a = useNow();
  if (!t.length) {
    return null;
  }
  let set = new Set();
  let set_1 = new Set();
  for (let n of t) {
    if (n.timeS !== null && !set_1.has(n.category)) {
      set_1.add(n.category);
      set.add(n.id);
    }
  }
  return (
    <div className="group">
      <div className="sub-h">
        <LuClock size={14} />
        Arrival times at the incident, all facilities
      </div>
      <div className="tbl-wrap">
        <table className="tbl eta-board">
          <thead>
            <tr>
              <th>Facility</th>
              <th className="r">Time</th>
              <th className="r">Arrive</th>
              <th className="r">Distance</th>
              <th>ETA</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {t.map((n, o) => (
              <tr key={n.id} className={o === 0 && n.timeS !== null ? "first" : ""}>
                <td>
                  <span
                    className="row"
                    style={{
                      gap: 7,
                    }}
                  >
                    <span
                      style={{
                        color: CATEGORIES[n.category].color,
                        display: "inline-flex",
                      }}
                    >
                      <CategoryGlyph cat={n.category} size={14} />
                    </span>
                    <span>{n.name}</span>
                    {set.has(n.id) && (
                      <span
                        className="badge cyan fastest-cat"
                        title={`Fastest ${CATEGORIES[n.category].label.toLowerCase()} to reach the incident`}
                      >
                        Fastest {CATEGORY_NOUN[n.category]}
                      </span>
                    )}
                  </span>
                </td>
                <td className="r num">
                  {n.timeS === null ? "No Accessible Route Found" : fmtDuration(n.timeS)}
                </td>
                <td className="r num">{n.timeS === null ? "—" : fmtClockTime(a + n.timeS * 1000)}</td>
                <td className="r num">{n.lengthM === null ? "—" : fmtDist(n.lengthM)}</td>
                <td>
                  {n.timeS === null ? (
                    "—"
                  ) : (
                    <span
                      className={`eta-basis${n.liveEta ? " live" : ""}`}
                      title={
                        n.liveEta
                          ? `Live speeds on ${Math.round(n.liveShare * 100)}% of the route`
                          : n.liveShare > 0
                            ? `Live speeds on only ${Math.round(n.liveShare * 100)}% of the route`
                            : "No live speeds on this route"
                      }
                    >
                      {n.liveEta ? "Live" : "Estimated"}
                    </span>
                  )}
                </td>
                <td className="r">
                  {n.timeS !== null && (
                    <button
                      className="btn sm ghost"
                      type="button"
                      onClick={() => {
                        setState((l) => ({
                          route: {
                            ...l.route,
                            originMode: "facility",
                            originFacilityId: n.id,
                            option: 0,
                          },
                          selectedFacility: n.id,
                        }));
                        goToSection("road-simulation");
                      }}
                    >
                      Route
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="note">
        Sorted by travel time by road (not distance), leaving now, on the same network as the route above
        {e
          ? " (live TomTom speeds where measured, modelled elsewhere)"
          : " (modelled speeds; connect live traffic for live times)"}
        . “Fastest” marks the quickest facility of each category. No emergency-vehicle priority is modelled.{" "}
        {liveEtaRule()}
      </div>
    </div>
  );
}

export function TomtomRouteCard() {
  let t = useResults((d) => d?.route ?? null);
  let e = useStore((d) => d.route.destPoint);
  let a = useStore((d) => d.traffic.hasKey && d.traffic.status === "ok");
  // GitHub-only mode publishes files on a schedule: there is no backend to ask TomTom for a route on demand
  let onDemand = useStore((d) => d.traffic.serverInfo?.onDemand !== false);
  let r = useStore((d) => d.trafficRoute);
  let i = useStore((d) =>
    d.scenario.disruptions.some((h) => !h.reopened && h.status === "closed" && h.source !== "Live (TomTom)"),
  );
  let n = useNow();
  let o = t?.origin ? [t.origin.lon, t.origin.lat] : null;
  if (!o || !e || !onDemand) {
    return null;
  }
  let l = routeKey(o, e);
  let c = r && r.key === l ? r : null;
  let s = (timeS) => {
    if (timeS === null) {
      return "—";
    }
    return fmtDuration(timeS);
  };
  return (
    <div className="group tt-route">
      <div className="sub-h">TomTom route with live traffic (car)</div>
      <div className="note">
        Car routing from TomTom between the same origin and incident, with TomTom's current traffic. It is not
        a verified emergency-vehicle travel time, and the simulated closures of this dashboard are not sent to
        TomTom.
      </div>
      <div className="row wrap">
        <button
          className="btn sm cyan"
          type="button"
          disabled={!a || c?.status === "loading"}
          onClick={() => {
            compareTomtomRoute(o, e);
          }}
        >
          {c?.status === "loading" ? "Asking TomTom…" : c ? "Ask TomTom again" : "Get TomTom route"}
        </button>
        {!a && <span className="note">Needs live traffic, which comes from the dashboard server.</span>}
        {r && r.key !== l && <span className="note">The origin or incident changed: ask TomTom again.</span>}
      </div>
      {c?.status === "error" && (
        <div className="note box" role="alert">
          TomTom route unavailable: {c.message}
        </div>
      )}
      {c?.status === "ok" && c.routes.length === 0 && <div className="note">TomTom returned no route.</div>}
      {c?.status === "ok" &&
        c.routes.map((d, h) => (
          <div key={h} className="choice">
            <div
              className="row wrap"
              style={{
                alignItems: "baseline",
                rowGap: 2,
              }}
            >
              <span className="dur">{s(d.timeS)}</span>
              <span className="grow eta">
                {d.timeS !== null
                  ? `Arrive ${fmtClockTime(d.arrivalTime ? Date.parse(d.arrivalTime) : n + d.timeS * 1000)}`
                  : ""}
              </span>
              <span className="num muted">{d.lengthM !== null ? fmtDist(d.lengthM) : "—"}</span>
            </div>
            <div className="via">{d.primary ? "TomTom's best route" : `Alternative ${h}`}</div>
            <div className="sub">
              Traffic delay{" "}
              {d.delayS === null ? "not given" : d.delayS < 30 ? "none" : `+${fmtDuration(d.delayS)}`}
              {d.noTrafficS !== null ? `; without traffic ${fmtDuration(d.noTrafficS)}` : ""}
            </div>
            <div className={`sub ${d.simulatedClosures ? "warn-sim" : "ok-sim"}`}>
              {d.simulatedClosures
                ? `Runs through ${d.simulatedClosures} simulated closure segment(s): TomTom does not know about them.`
                : i
                  ? `No simulated closure on the part matched to the OSM roads (about ${Math.round(d.matchedShare * 100)}% of the route).`
                  : `No simulated closures in the scenario (route matched to the OSM roads for about ${Math.round(d.matchedShare * 100)}%).`}
            </div>
          </div>
        ))}
      {c?.status === "ok" && c.retrievedAt && (
        <div className="note">
          Retrieved {fmtClockTime(Date.parse(c.retrievedAt))} (Malaysia time). Drawn as violet dashed lines on
          the map. Routing © TomTom.
        </div>
      )}
    </div>
  );
}
