import {
  LuChevronRight,
  LuCloudOff,
  LuMapPin,
  LuNavigation,
  LuRotateCcw,
  LuRuler,
  LuSiren,
  LuTimer,
  LuZoomIn,
} from "react-icons/lu";
import { getLocation } from "../map/places.js";
import { DEFAULT_SPEEDS } from "../network/graph.js";
import { ALT_RULES } from "../network/routing.js";
import { ArrivalBoard, Directions, RouteChoices, TomtomRouteCard } from "./RouteParts.jsx";
import { CategorySelect } from "../simulator/Simulator.jsx";
import { getData, getEngine, getMap, useResults } from "../state/analysis.js";
import { setState, toast, useStore } from "../state/store.js";
import { TRAFFIC_STATUS_OFF } from "../traffic/feed.js";
import { LIVE_SHARE } from "../traffic/live.js";
import { BaseVsDisruptedChart } from "../ui/charts.jsx";
import { Segmented, Toggle } from "../ui/controls.jsx";
import { fmtDelta, fmtDist, fmtTime } from "../ui/format.js";

function roadsAlong(t) {
  let e = getEngine();
  if (!e) {
    return [];
  }
  let a = [];
  for (let r of t.pieces) {
    let i = e.edgeLabel(r.edge);
    let m = Math.abs(r.t1 - r.t0) * e.net.eLen[r.edge];
    let o = a[a.length - 1];
    if (o && o.label === i) {
      o.m += m;
      o.edges.push(r.edge);
    } else {
      a.push({
        label: i,
        m,
        edges: [r.edge],
      });
    }
  }
  return a.filter((r) => r.m >= 1);
}

function SpeedSettings() {
  let t = useStore((r) => r.settings);
  let e = [
    "motorway",
    "motorway_link",
    "trunk",
    "trunk_link",
    "primary",
    "secondary",
    "tertiary",
    "unclassified",
    "residential",
    "service",
    "living_street",
    "track",
  ];
  let a = (r, i) =>
    setState((n) => ({
      settings: {
        ...n.settings,
        speeds: {
          ...n.settings.speeds,
          [r]: i,
        },
      },
    }));
  return (
    <details className="disclose group">
      <summary>
        <LuChevronRight className="chev" size={15} />
        Speed assumptions (km/h)
      </summary>
      <div
        className="stack"
        style={{
          marginTop: 8,
        }}
      >
        <Toggle
          checked={t.useOsmMaxspeed}
          onChange={(useOsmMaxspeed) =>
            setState((i) => ({
              settings: {
                ...i.settings,
                useOsmMaxspeed,
              },
            }))
          }
        >
          Use OSM maxspeed where tagged
        </Toggle>
        <div className="speeds">
          {e.map((r) => (
            <label
              key={r}
              style={{
                display: "contents",
              }}
            >
              <span className="muted">{r.replace(/_/g, " ")}</span>
              <input
                className="input"
                type="number"
                min={5}
                max={120}
                step={5}
                value={t.speeds[r]}
                aria-label={`${r} speed km/h`}
                onChange={(i) => {
                  let n = Number(i.target.value);
                  if (n >= 5 && n <= 120) {
                    a(r, n);
                  }
                }}
              />
            </label>
          ))}
        </div>
        <button
          className="btn sm ghost"
          type="button"
          style={{
            alignSelf: "flex-start",
          }}
          onClick={() =>
            setState((r) => ({
              settings: {
                ...r.settings,
                speeds: {
                  ...DEFAULT_SPEEDS,
                },
              },
            }))
          }
        >
          Restore defaults
        </button>
        <div className="note">
          Free-flow planning assumptions for roads without an OSM maxspeed, documented and editable. No
          congestion or emergency-vehicle priority is modelled.
        </div>
      </div>
    </details>
  );
}

function liveShareOf(t, e) {
  if (!t || t.status !== "ok" || !e) {
    return 0;
  }
  let a = getEngine()?.net;
  if (!a) {
    return 0;
  }
  let r = 0;
  let i = 0;
  for (let n of t.pieces) {
    let o = Math.abs(n.t1 - n.t0) * a.eLen[n.edge];
    i += o;
    if (e.speedSource[n.edge] === 2) {
      r += o;
    }
  }
  if (i > 0) {
    return r / i;
  }
  return 0;
}

function RouteComparison({ r: r_1, title, tone, live = 0 }) {
  if (r_1) {
    if (r_1.status !== "ok") {
      return (
        <div
          className="group"
          style={{
            borderColor: "rgba(248, 113, 113,0.6)",
          }}
        >
          <div
            className="sub-h"
            style={{
              color: "var(--red-text)",
            }}
          >
            {title}: No Accessible Route Found
          </div>
          <div className="note">
            The selected origin cannot reach the destination on this network. No straight-line or fabricated
            connection is drawn.
          </div>
        </div>
      );
    }
    return (
      <div className="res-grid">
        <div className={`res${tone === "red" ? " alert" : ""}`}>
          <div className="v">
            {(r_1.lengthM / 1000).toFixed(2)}
            <small>km</small>
          </div>
          <div className="k">
            <LuRuler size={11} /> {title} distance
          </div>
        </div>
        <div className="res">
          <div className="v">
            {(r_1.timeS / 60).toFixed(1)}
            <small>min</small>
          </div>
          <div className="k">
            <LuTimer size={11} />{" "}
            {live >= LIVE_SHARE
              ? `Live ETA (live speeds on ${Math.round(live * 100)}% of route)`
              : live > 0
                ? `Estimated ETA, modelled speeds (live on only ${Math.round(live * 100)}%)`
                : "Estimated ETA (modelled speeds)"}
          </div>
        </div>
      </div>
    );
  }
  return null;
}

function RoadSimulationPanel() {
  let t = useStore((y) => y.route);
  let e = useStore((y) => y.tool);
  let a = useStore((y) => y.scenario.name);
  let r = useStore((y) => y.scenario.disruptions.some((m) => !m.reopened && !m.statusUnknown));
  let i = useResults((y) => y?.route ?? null);
  let n = useResults((y) => y?.dis ?? null);
  let o = useStore((y) => y.traffic.apply && y.traffic.speeds.size > 0);
  let l = getData();
  let c = (y) =>
    setState((m) => ({
      route: {
        ...m.route,
        ...y,
      },
    }));
  let r_1 = i?.active ?? null;
  let d = i?.baseline ?? null;
  let h = i?.disrupted ?? null;
  let u = i?.alternative ?? null;
  let g = r_1 && r_1.status === "ok" ? roadsAlong(r_1) : [];
  let p = d?.status === "ok";
  let x = h?.status === "ok";
  return (
    <>
      <div className="panel-head">
        <div className="grow">
          <h2>Road Network Simulation</h2>
          <p>
            Shortest available emergency routes on the real road graph (Dijkstra), under normal and disrupted
            conditions.
          </p>
        </div>
      </div>
      <div className="row wrap">
        {o ? (
          <>
            <span className="badge green">Live traffic: TomTom</span>
            <span className="badge">Travel time live where measured, modelled elsewhere</span>
          </>
        ) : (
          <>
            <span className="badge amber">
              <LuCloudOff size={12} />
              {TRAFFIC_STATUS_OFF.label}
            </span>
            <span className="badge">Modelled Travel Time</span>
          </>
        )}
      </div>
      <div className="group">
        <div className="sub-h">Origin</div>
        <Segmented
          label="Origin type"
          value={t.originMode}
          onChange={(originMode) =>
            c({
              originMode,
            })
          }
          options={[
            {
              value: "facility",
              label: "Facility",
            },
            {
              value: "nearest",
              label: "Nearest in category",
            },
            {
              value: "point",
              label: "Map point",
            },
          ]}
        />
        {t.originMode === "facility" && (
          <div className="field">
            <label htmlFor="origin-fac">Select starting facility</label>
            <select
              id="origin-fac"
              className="select"
              value={t.originFacilityId ?? ""}
              onChange={(y) => {
                c({
                  originFacilityId: y.target.value || null,
                });
                setState({
                  selectedFacility: y.target.value || null,
                });
              }}
            >
              <option value="">Choose a facility…</option>
              {l.facilities.map((y) => (
                <option key={y.id} value={y.id}>
                  {y.name}
                </option>
              ))}
            </select>
          </div>
        )}
        {t.originMode === "nearest" && (
          <>
            <CategorySelect id="route-cat" />
            <div className="note">
              The facility with the shortest network {t.objective === "time" ? "travel time" : "distance"} to
              the incident is chosen automatically.
            </div>
          </>
        )}
        {t.originMode === "point" && (
          <div className="row">
            <button
              className={`btn sm${e === "pick-origin" ? " active" : ""}`}
              type="button"
              onClick={() =>
                setState({
                  tool: e === "pick-origin" ? "pan" : "pick-origin",
                })
              }
            >
              <LuMapPin size={14} />
              Pick origin on map
            </button>
            <button
              className="btn sm ghost"
              type="button"
              onClick={async () => {
                try {
                  let y = await getLocation();
                  setState((m) => ({
                    userLocation: {
                      ...y,
                      at: new Date().toISOString(),
                    },
                    route: {
                      ...m.route,
                      originMode: "point",
                      originPoint: [y.lon, y.lat],
                      option: 0,
                    },
                  }));
                } catch (error) {
                  toast(error.message, "warn");
                }
              }}
            >
              Use my location
            </button>
            <span
              className="faint num"
              style={{
                fontSize: 12,
              }}
            >
              {t.originPoint ? `${t.originPoint[1].toFixed(5)}, ${t.originPoint[0].toFixed(5)}` : "not set"}
            </span>
          </div>
        )}
      </div>
      <div className="group">
        <div className="sub-h">Destination (incident)</div>
        <div className="row wrap">
          <button
            className={`btn sm${e === "pick-destination" ? " danger-active" : ""}`}
            type="button"
            onClick={() =>
              setState({
                tool: e === "pick-destination" ? "pan" : "pick-destination",
              })
            }
          >
            <LuSiren size={14} />
            Select destination on map
          </button>
          {t.destPoint && (
            <button
              className="btn sm ghost"
              type="button"
              onClick={() =>
                c({
                  destPoint: null,
                })
              }
            >
              Clear
            </button>
          )}
        </div>
        {i?.dest ? (
          <div className="note">
            Snapped {fmtDist(i.dest.snapDistance)} to {getEngine()?.edgeLabel(i.dest.edge)} (
            {i.dest.lat.toFixed(5)}, {i.dest.lon.toFixed(5)}).
          </div>
        ) : (
          <div className="note">{i?.message || "Click the map to place the incident."}</div>
        )}
      </div>
      <div className="row wrap">
        <button
          className={`btn${t.objective === "distance" ? " cyan" : ""}`}
          type="button"
          aria-pressed={t.objective === "distance"}
          onClick={() =>
            c({
              objective: "distance",
            })
          }
        >
          <LuNavigation size={15} />
          Calculate Shortest Route
        </button>
        <button
          className={`btn${t.objective === "time" ? " cyan" : ""}`}
          type="button"
          aria-pressed={t.objective === "time"}
          onClick={() =>
            c({
              objective: "time",
            })
          }
        >
          <LuTimer size={15} />
          Calculate Fastest Estimated Route
        </button>
      </div>
      <div
        className="stack"
        style={{
          gap: 7,
        }}
      >
        <Toggle
          checked={t.applyScenario}
          onChange={(applyScenario) =>
            c({
              applyScenario,
            })
          }
        >
          Apply current disruption scenario {r ? "" : <span className="faint">(none active)</span>}
        </Toggle>
        <Toggle
          checked={t.compareBaseline}
          onChange={(compareBaseline) =>
            c({
              compareBaseline,
            })
          }
        >
          Compare with baseline
        </Toggle>
        <Toggle
          checked={t.showAlternative}
          onChange={(showAlternative) =>
            c({
              showAlternative,
            })
          }
        >
          Show other route choices
        </Toggle>
      </div>
      <button
        className="btn ghost"
        type="button"
        style={{
          alignSelf: "flex-start",
        }}
        onClick={() =>
          setState((y) => ({
            route: {
              ...y.route,
              originPoint: null,
              destPoint: null,
              originFacilityId: null,
            },
            tool: "pan",
          }))
        }
      >
        <LuRotateCcw size={15} />
        Reset Route
      </button>
      <div className="divider" />
      {r_1 ? (
        <div className="stack" aria-live="polite">
          <div className="row">
            <div className="grow">
              <div
                style={{
                  fontWeight: 700,
                }}
              >
                {i?.originLabel} → incident
              </div>
              <div
                className="faint"
                style={{
                  fontSize: 12,
                }}
              >
                Scenario: {t.applyScenario && r ? a : "Baseline (no disruption)"}; objective:{" "}
                {t.objective === "distance" ? "shortest distance" : "fastest modelled time"}
              </div>
            </div>
            {r_1.status === "ok" && (
              <button
                className="btn sm ghost"
                type="button"
                onClick={() => getMap("route")?.fitCoords(r_1.coords, 70)}
              >
                <LuZoomIn size={14} />
                Zoom
              </button>
            )}
          </div>
          <RouteChoices />
          <span
            className={`badge ${r_1.status === "ok" ? "cyan" : "red"}`}
            style={{
              alignSelf: "flex-start",
            }}
          >
            Route status:{" "}
            {r_1.status === "ok"
              ? `Available${r_1.usesClosed ? " (approaches closure point)" : ""}`
              : "No Accessible Route Found"}
          </span>
          <RouteComparison
            r={r_1}
            title={t.applyScenario && h ? "Disrupted" : "Route"}
            tone={t.applyScenario && h ? "red" : "cyan"}
            live={t.applyScenario && h ? liveShareOf(r_1, n) : 0}
          />
          {t.compareBaseline && (
            <>
              <table className="cmp">
                <thead>
                  <tr>
                    <th>Indicator</th>
                    <th>Normal Network</th>
                    <th>{o ? "Current Network (scenario + live traffic)" : "Disrupted Network"}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>
                      <span
                        className="hdot"
                        style={{
                          background: "#0EA5E9",
                        }}
                      />
                      Shortest distance
                    </td>
                    <td>{p ? fmtDist(d.lengthM) : "No Accessible Route Found"}</td>
                    <td>
                      {h ? (x ? fmtDist(h.lengthM) : "No Accessible Route Found") : "(no disruption applied)"}
                    </td>
                  </tr>
                  <tr>
                    <td>Travel time ({o ? "normal: modelled; current: live where measured" : "modelled"})</td>
                    <td>{p ? fmtTime(d.timeS) : "—"}</td>
                    <td>{h && x ? fmtTime(h.timeS) : "—"}</td>
                  </tr>
                  <tr>
                    <td>Route availability</td>
                    <td>{p ? "Available" : "Unavailable"}</td>
                    <td>{h ? (x ? "Available" : "Unavailable") : "—"}</td>
                  </tr>
                  <tr>
                    <td>Responding facility</td>
                    <td>{i?.baselineOriginLabel || "—"}</td>
                    <td>{(h && i?.disruptedOriginLabel) || "—"}</td>
                  </tr>
                  <tr>
                    <td>Alternative route</td>
                    <td
                      colSpan={2}
                      style={{
                        textAlign: "right",
                      }}
                    >
                      {u?.route
                        ? `${fmtDist(u.route.lengthM)}, ${fmtTime(u.route.timeS)} (${Math.round(u.overlap * 100)}% shared)`
                        : t.showAlternative
                          ? (u?.note ?? "—")
                          : "hidden"}
                    </td>
                  </tr>
                  {p && x && (
                    <tr>
                      <td>
                        <b>Difference</b>
                      </td>
                      <td
                        colSpan={2}
                        className={h.lengthM - d.lengthM > 0.5 ? "delta-up" : "delta-0"}
                        style={{
                          textAlign: "right",
                        }}
                      >
                        {fmtDelta(h.lengthM - d.lengthM, (y) => fmtDist(y))},{" "}
                        {fmtDelta((h.timeS - d.timeS) / 60, (y) => `${y.toFixed(1)} min`)}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
              <div className="res-grid">
                <BaseVsDisruptedChart
                  label="Distance (km)"
                  unit="km"
                  base={p ? d.lengthM / 1000 : null}
                  dis={h ? (x ? h.lengthM / 1000 : null) : p ? d.lengthM / 1000 : null}
                />
                <BaseVsDisruptedChart
                  label={o ? "Travel time (min)" : "Modelled time (min)"}
                  unit="min"
                  base={p ? d.timeS / 60 : null}
                  dis={h ? (x ? h.timeS / 60 : null) : p ? d.timeS / 60 : null}
                />
              </div>
            </>
          )}
          <Directions />
          <ArrivalBoard />
          <TomtomRouteCard />
          {g.length > 0 && (
            <details className="disclose group">
              <summary>
                <LuChevronRight className="chev" size={15} />
                Road segments used ({r_1.pieces.length} edges, {g.length} roads)
              </summary>
              <div
                style={{
                  marginTop: 6,
                  maxHeight: 240,
                  overflow: "auto",
                }}
              >
                {g.map((y, m) => (
                  <button
                    key={m}
                    type="button"
                    className="row"
                    style={{
                      width: "100%",
                      border: 0,
                      background: "transparent",
                      padding: "4px 2px",
                      fontSize: 12.5,
                      cursor: "pointer",
                      textAlign: "left",
                    }}
                    onClick={() => {
                      setState({
                        highlight: {
                          edges: y.edges,
                          label: y.label,
                        },
                      });
                      getMap("route")?.fitEdges(y.edges, 90);
                    }}
                  >
                    <span
                      className="faint num"
                      style={{
                        width: 22,
                      }}
                    >
                      {m + 1}
                    </span>
                    <span className="grow">{y.label}</span>
                    <span className="num muted">{fmtDist(y.m)}</span>
                  </button>
                ))}
              </div>
            </details>
          )}
          <div className="note">{ALT_RULES.text}</div>
        </div>
      ) : (
        <div className="empty">
          {i?.message || "Choose an origin and an incident location to calculate a route."}
        </div>
      )}
      <SpeedSettings />
    </>
  );
}

export function RoadSimulationSection() {
  return (
    <div className="sec-body">
      <RoadSimulationPanel />
    </div>
  );
}
