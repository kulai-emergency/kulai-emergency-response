import { useState } from "react";
import {
  LuColumns2,
  LuFlame,
  LuMapPin,
  LuRoute,
  LuShieldAlert,
  LuSiren,
  LuTrophy,
  LuUsers,
  LuZoomIn,
} from "react-icons/lu";
import { CATEGORIES, GAP_COLORS, IMPACT_LABELS } from "../map/styles.js";
import { GAP_LABELS, GAP_RULES, IMPACT_RULES } from "../network/analysis.js";
import { PopulationUpload } from "../overview/DataPanel.jsx";
import { CATEGORY_OPTIONS } from "../simulator/Simulator.jsx";
import {
  categoryLabel,
  facilityInArea,
  getData,
  getEngine,
  getMap,
  studyArea,
  useResults,
} from "../state/analysis.js";
import { getState, goToSection, setState, updateScenario, useStore } from "../state/store.js";
import { FacilityReachChart, ImpactBar, ImpactIcon } from "../ui/charts.jsx";
import { Segmented } from "../ui/controls.jsx";
import { fmtDelta, fmtDist, fmtTime } from "../ui/format.js";

function AccessControls() {
  let t = useStore((o) => o.scenario.category);
  let e = useStore((o) => o.accessFacility);
  let a = useStore((o) => o.scenario.thresholdKm);
  let r = useStore((o) => o.analysisView);
  let i = useStore((o) => o.swipe);
  let n = getData();
  return (
    <div className="acc-bar">
      <div className="field">
        <label htmlFor="acc-cat">Category</label>
        <select
          id="acc-cat"
          className="select"
          style={{
            width: 170,
          }}
          value={t}
          onChange={(o) => {
            updateScenario((l) => ({
              ...l,
              category: o.target.value,
            }));
            setState({
              accessFacility: null,
            });
          }}
        >
          {CATEGORY_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </div>
      <div className="field">
        <label htmlFor="acc-fac">Facility</label>
        <select
          id="acc-fac"
          className="select"
          style={{
            width: 210,
          }}
          value={e ?? ""}
          onChange={(o) =>
            setState({
              accessFacility: o.target.value || null,
              selectedFacility: o.target.value || null,
            })
          }
        >
          <option value="">All in category</option>
          {n.facilities.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
        </select>
      </div>
      <div className="field">
        <label>Threshold</label>
        <Segmented
          label="Threshold"
          value={a}
          onChange={(o) =>
            updateScenario((l) => ({
              ...l,
              thresholdKm: o,
            }))
          }
          options={[1, 3, 5, 10].map((o) => ({
            value: o,
            label: `${o} km`,
          }))}
        />
      </div>
      <div className="field">
        <label>Map</label>
        <Segmented
          label="Map view"
          value={r}
          onChange={(o) =>
            setState({
              analysisView: o,
            })
          }
          options={[
            {
              value: "service-baseline",
              label: "Baseline",
            },
            {
              value: "service-disrupted",
              label: "Disrupted",
            },
            {
              value: "impact",
              label: "Impact",
            },
            {
              value: "gap",
              label: "Gaps",
            },
          ]}
        />
      </div>
      <button
        className={`btn sm${i ? " active" : ""}`}
        type="button"
        aria-pressed={i}
        onClick={() =>
          setState({
            swipe: !i,
          })
        }
        title="Swipe to compare baseline and disrupted views with one synchronised extent"
      >
        <LuColumns2 size={14} />
        Swipe compare
      </button>
    </div>
  );
}

function ServiceAreaCard() {
  let t = useResults((n) => n);
  let e = useStore((n) => n.scenario.thresholdKm);
  if (!t) {
    return null;
  }
  let a = (t.serviceBase?.reachableM ?? 0) / 1000;
  let r = (t.serviceDis?.reachableM ?? 0) / 1000;
  let i = a > 0 ? ((r - a) / a) * 100 : 0;
  return (
    <div className="card">
      <div className="card-title">Network service area</div>
      <div className="card-sub">
        {t.serviceLabel}: road length reachable within {e} km along the network.
      </div>
      <div
        className="res-grid"
        style={{
          marginTop: 12,
        }}
      >
        <div className="res">
          <div className="v">
            {a.toFixed(1)}
            <small>km</small>
          </div>
          <div className="k">Baseline reachable road</div>
        </div>
        <div className={`res${r < a - 0.001 ? " alert" : ""}`}>
          <div className="v">
            {r.toFixed(1)}
            <small>km</small>
          </div>
          <div className="k">Disrupted ({i === 0 ? "no change" : `${i.toFixed(1)}%`})</div>
        </div>
      </div>
      <div
        className="note"
        style={{
          marginTop: 8,
        }}
      >
        Covered portions of each road are computed exactly from network distances and drawn in 0–1, 1–3, 3–5
        and 5–10 km bands. No circular buffers are used.
      </div>
      <StudyAreaNote />
    </div>
  );
}

function ImpactSummary() {
  let t = useResults((l) => l?.access ?? null);
  let e = useResults((l) => l?.summary ?? null);
  let [active, setActive] = useState(null);
  let i = getEngine();
  if (!t || !e || !i) {
    return null;
  }
  let onPick = (l) => {
    setActive(l);
    if (l === null) {
      setState({
        highlight: null,
      });
      return;
    }
    let c = [];
    for (let s = 0; s < t.edgeClass.length; s++) {
      if (t.edgeClass[s] === l) {
        c.push(s);
      }
    }
    setState({
      highlight:
        l === 0
          ? null
          : {
              edges: c,
              label: IMPACT_LABELS[l],
            },
      analysisView: "impact",
    });
    if (l > 0 && c.length) {
      getMap("access")?.fitEdges(c.slice(0, 4000), 50);
    }
  };
  let o = e.activeDisruptions === 0;
  return (
    <div className="card">
      <div className="card-title">Normal vs disrupted road conditions</div>
      <div className="card-sub">
        Nearest {categoryLabel(e.category).toLowerCase()} by network distance, for every road node. Click a
        class to highlight it on the map.
      </div>
      <div
        style={{
          marginTop: 12,
        }}
      >
        {o ? (
          <div className="empty">
            No active disruption: every location keeps its baseline accessibility. Add closures in the GIS Map
            simulator.
          </div>
        ) : (
          <ImpactBar lengthKm={t.lengthKm} counts={t.counts} active={active} onPick={onPick} />
        )}
      </div>
      <details
        className="disclose"
        style={{
          marginTop: 10,
        }}
      >
        <summary
          style={{
            fontSize: 12.5,
            fontWeight: 600,
          }}
        >
          Classification rules
        </summary>
        <ul
          className="note"
          style={{
            paddingLeft: 18,
            marginBottom: 0,
          }}
        >
          {IMPACT_RULES.text.map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
      </details>
    </div>
  );
}

function ServiceGapCard() {
  let t = useResults((n) => n?.gap ?? null);
  let e = useStore((n) => n.scenario.thresholdKm);
  let a = useStore((n) => n.scenario.category);
  let r = useStore((n) => n.analysisView);
  if (!t) {
    return null;
  }
  let i = t.lengthKm.reduce((acc, item) => acc + item, 0);
  return (
    <div className="card">
      <div className="row">
        <div className="grow">
          <div className="card-title">
            <LuShieldAlert size={16} />
            Service gap analysis
          </div>
          <div className="card-sub">
            Road length by access class for {categoryLabel(a).toLowerCase()}, {e} km network threshold,
            current scenario.
          </div>
        </div>
        <button
          className={`btn sm${r === "gap" ? " active" : ""}`}
          type="button"
          aria-pressed={r === "gap"}
          onClick={() =>
            setState({
              analysisView: r === "gap" ? "service-disrupted" : "gap",
            })
          }
        >
          {r === "gap" ? "Hide on map" : "Show on map"}
        </button>
      </div>
      <div
        className="gap-rows"
        style={{
          marginTop: 12,
        }}
      >
        {GAP_LABELS.map((n, o) => (
          <div key={n} className="gap-row">
            <span
              className={`gap-sw k${o}`}
              style={{
                "--c": GAP_COLORS[o],
              }}
              aria-hidden="true"
            />
            <span className="grow">{n}</span>
            <span className="num">{t.lengthKm[o].toFixed(1)} km</span>
            <span
              className="num faint"
              style={{
                width: 54,
                textAlign: "right",
              }}
            >
              {i ? ((100 * t.lengthKm[o]) / i).toFixed(1) : "0.0"}%
            </span>
          </div>
        ))}
      </div>
      <details
        className="disclose"
        style={{
          marginTop: 10,
        }}
      >
        <summary
          style={{
            fontSize: 12.5,
            fontWeight: 600,
          }}
        >
          How the classes are decided
        </summary>
        <ul
          className="note"
          style={{
            paddingLeft: 18,
            marginBottom: 0,
          }}
        >
          {GAP_RULES.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      </details>
    </div>
  );
}

const ACCESS_CATEGORIES = ["hospital", "clinic", "police", "fire", "apm"];

function ClosestFacilityCard() {
  let t = useResults((o) => o?.route ?? null);
  let e = useStore((o) => o.route.destPoint);
  let a = useStore((o) => o.tool);
  let r = useStore((o) => o.route.applyScenario);
  let i = getData();
  let n = new Map(i.facilities.map((o) => [o.id, o]));
  return (
    <div className="card">
      <div className="row">
        <div className="grow">
          <div className="card-title">
            <LuTrophy size={16} />
            Closest facility per category
          </div>
          <div className="card-sub">
            Fastest modelled travel time from each type of facility to the incident
            {r ? ", with the scenario applied" : ", normal network"}.
          </div>
        </div>
        <button
          className={`btn sm${a === "pick-destination" ? " danger-active" : ""}`}
          type="button"
          onClick={() =>
            setState({
              tool: a === "pick-destination" ? "pan" : "pick-destination",
            })
          }
        >
          <LuSiren size={14} />
          {e ? "Move incident" : "Pick incident"}
        </button>
      </div>
      {!e || !t?.dest ? (
        <div
          className="empty"
          style={{
            marginTop: 10,
          }}
        >
          {e ? t?.message : "Pick an incident location on the map to rank the closest facility of each type."}
        </div>
      ) : (
        <div
          className="tbl-wrap"
          style={{
            marginTop: 10,
          }}
        >
          <table className="tbl">
            <thead>
              <tr>
                <th>Category</th>
                <th>Closest accessible facility</th>
                <th className="r">Time</th>
                <th className="r">Distance</th>
              </tr>
            </thead>
            <tbody>
              {ACCESS_CATEGORIES.map((o) => {
                let l = t.board.filter((s) => n.get(s.id)?.category === o);
                let c = l.find((s) => s.timeS !== null);
                return (
                  <tr key={o}>
                    <td>
                      <span
                        style={{
                          color: CATEGORIES[o].color,
                        }}
                      >
                        ●
                      </span>{" "}
                      {CATEGORIES[o].plural}
                    </td>
                    <td>
                      {l.length ? (
                        c ? (
                          c.name
                        ) : (
                          <span
                            style={{
                              color: "var(--red-text)",
                            }}
                          >
                            No Accessible Route Found
                          </span>
                        )
                      ) : (
                        <span className="faint">None in the study area</span>
                      )}
                    </td>
                    <td className="r num">{c ? fmtTime(c.timeS) : "—"}</td>
                    <td className="r num">{c ? fmtDist(c.lengthM) : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <div
        className="note"
        style={{
          marginTop: 8,
        }}
      >
        Times use the dashboard's speed assumptions (OSM maxspeed where tagged), not observed
        emergency-vehicle times.
      </div>
    </div>
  );
}

function FacilityDensityCard() {
  let t = useStore((n) => n.facilityHeat);
  useResults((n) => n?.ms);
  let e = getData();
  let a = studyArea();
  let r = Number(e.population.value_raw);
  let i = e.facilities.filter((n) => facilityInArea(n));
  return (
    <div className="card">
      <div className="row">
        <div className="grow">
          <div className="card-title">
            <LuFlame size={16} />
            Facility distribution and density
          </div>
          <div className="card-sub">Facilities per area and per population, for the district as a whole.</div>
        </div>
        <button
          className={`btn sm${t ? " active" : ""}`}
          type="button"
          aria-pressed={t}
          onClick={() =>
            setState({
              facilityHeat: !t,
              analysisView: t ? getState().analysisView : "none",
            })
          }
        >
          {t ? "Hide visual heatmap" : "Show visual heatmap"}
        </button>
      </div>
      <div
        className="tbl-wrap"
        style={{
          marginTop: 10,
        }}
      >
        <table className="tbl">
          <thead>
            <tr>
              <th>Category</th>
              <th className="r">Facilities</th>
              <th className="r">Per 100 km²</th>
              <th className="r">Per 100 thousand people</th>
            </tr>
          </thead>
          <tbody>
            {[
              ...ACCESS_CATEGORIES.map((n) => ({
                label: CATEGORIES[n].plural,
                color: CATEGORIES[n].color,
                n: i.filter((o) => o.category === n).length,
              })),
              {
                label: "All facilities",
                color: "",
                n: i.length,
              },
            ].map((n) => (
              <tr key={n.label}>
                <td>
                  {n.color && (
                    <span
                      style={{
                        color: n.color,
                      }}
                    >
                      ●{" "}
                    </span>
                  )}
                  {n.label}
                </td>
                <td className="r num">{n.n}</td>
                <td className="r num">{a ? ((100 * n.n) / a.areaKm2).toFixed(2) : "Unavailable"}</td>
                <td className="r num">
                  {Number.isFinite(r) && r > 0 ? ((100 * n.n) / r).toFixed(2) : "Unavailable"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div
        className="note"
        style={{
          marginTop: 8,
        }}
      >
        Area:{" "}
        {a ? `${a.areaKm2.toFixed(1)} km\xB2 (Kulai District Boundary)` : "unavailable without a boundary"}.
        Population: {r.toFixed(1)} thousand (DOSM district total). Population density inside the district is
        not available (no sub-district figures), so facilities cannot be compared with where people live.
      </div>
      {t && (
        <div className="heat-note" role="note">
          <span className="heat-ramp" aria-hidden="true" />
          <span>
            <b>Visual heatmap</b> of facility locations (each facility smoothed over about 3 km). It shows
            where facilities cluster on the map. It is not a measure of accessibility or of population.
          </span>
        </div>
      )}
    </div>
  );
}

function FacilityReachCard() {
  let t = useResults((l) => l?.facilityReach ?? null);
  let selected = useStore((l) => l.accessFacility);
  let a = useStore((l) => l.scenario.thresholdKm);
  let [r, setR] = useState("chart");
  if (!t) {
    return null;
  }
  let n = getData();
  let onSelect = (l) => {
    let c = selected === l ? null : l;
    setState({
      accessFacility: c,
      selectedFacility: c,
      analysisView: "service-disrupted",
    });
    let s = n.facilities.find((d) => d.id === l);
    if (c) {
      getMap("access")?.flyTo(s.lon, s.lat, 13.5);
    }
  };
  return (
    <div className="card">
      <div className="row">
        <div className="grow">
          <div className="card-title">Facility accessibility summary</div>
          <div className="card-sub">
            Reachable road length within {a} km of each facility. Select a facility to map its service area.
          </div>
        </div>
        <Segmented
          label="View"
          value={r}
          onChange={setR}
          options={[
            {
              value: "chart",
              label: "Chart",
            },
            {
              value: "table",
              label: "Table",
            },
          ]}
        />
      </div>
      <div
        style={{
          marginTop: 12,
        }}
      >
        {r === "chart" ? (
          <FacilityReachChart rows={t} selected={selected} onSelect={onSelect} thresholdKm={a} />
        ) : (
          <div className="tbl-wrap">
            <table className="tbl">
              <thead>
                <tr>
                  <th>Facility</th>
                  <th className="r">Baseline km</th>
                  <th className="r">Disrupted km</th>
                  <th className="r">Change</th>
                </tr>
              </thead>
              <tbody>
                {t.map((l) => {
                  let c = l.baseKm ? ((l.disKm - l.baseKm) / l.baseKm) * 100 : 0;
                  return (
                    <tr
                      key={l.id}
                      className={selected === l.id ? "sel" : undefined}
                      onClick={() => onSelect(l.id)}
                      style={{
                        cursor: "pointer",
                      }}
                    >
                      <td>
                        <span
                          style={{
                            color: CATEGORIES[l.category].color,
                          }}
                        >
                          ●
                        </span>{" "}
                        {l.name}
                      </td>
                      <td className="r">{l.baseKm.toFixed(2)}</td>
                      <td className="r">{l.disKm.toFixed(2)}</td>
                      <td
                        className="r"
                        style={{
                          color: c < -0.01 ? "var(--red-text)" : undefined,
                        }}
                      >
                        {c < -0.01 ? `${c.toFixed(1)}%` : "0%"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

function AlternativeRoadCard() {
  let t = useResults((c) => c?.route ?? null);
  let e = useStore((c) => c.route);
  let a = useStore((c) => c.tool);
  let r = getData();
  let i = t?.baseline;
  let n = t?.disrupted;
  let o = i && i.status === "ok";
  let l = n?.status === "ok";
  return (
    <div className="card">
      <div className="card-title">
        <LuRoute size={16} />
        Alternative road analysis
      </div>
      <div className="card-sub">
        Shares the origin and incident with Road Simulation. The disrupted search excludes every closed edge
        and respects one-way rules.
      </div>
      <div
        className="row wrap"
        style={{
          marginTop: 10,
        }}
      >
        <select
          className="select"
          style={{
            flex: 1,
            minWidth: 180,
          }}
          aria-label="Origin facility"
          value={e.originMode === "facility" ? (e.originFacilityId ?? "") : ""}
          onChange={(c) =>
            setState((s) => ({
              route: {
                ...s.route,
                originMode: "facility",
                originFacilityId: c.target.value || null,
              },
            }))
          }
        >
          <option value="">Origin facility…</option>
          {r.facilities.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <button
          className={`btn sm${a === "pick-destination" ? " danger-active" : ""}`}
          type="button"
          onClick={() =>
            setState({
              tool: a === "pick-destination" ? "pan" : "pick-destination",
            })
          }
        >
          <LuSiren size={14} />
          {e.destPoint ? "Move incident" : "Pick incident"}
        </button>
      </div>
      {o ? (
        <>
          <table
            className="cmp"
            style={{
              marginTop: 10,
            }}
          >
            <tbody>
              <tr>
                <td>Original route (baseline)</td>
                <td>
                  {fmtDist(i.lengthM)}, {fmtTime(i.timeS)}
                </td>
              </tr>
              <tr>
                <td>Alternative route (disrupted network)</td>
                <td>
                  {n
                    ? l
                      ? `${fmtDist(n.lengthM)}, ${fmtTime(n.timeS)}`
                      : "No Alternative Road Route Available."
                    : "No disruption applied"}
                </td>
              </tr>
              <tr>
                <td>Additional distance</td>
                <td className={l && n.lengthM - i.lengthM > 0.5 ? "delta-up" : "delta-0"}>
                  {l ? fmtDelta(n.lengthM - i.lengthM, (c) => fmtDist(c)) : "—"}
                </td>
              </tr>
              <tr>
                <td>Additional estimated travel time</td>
                <td className={l && n.timeS - i.timeS > 1 ? "delta-up" : "delta-0"}>
                  {l ? fmtDelta((n.timeS - i.timeS) / 60, (c) => `${c.toFixed(1)} min`) : "—"}
                </td>
              </tr>
              <tr>
                <td>Connectivity status</td>
                <td>
                  {n
                    ? l
                      ? n.lengthM - i.lengthM > 0.5
                        ? "Connected via detour"
                        : "Connected, route unaffected"
                      : "Disconnected"
                    : "Connected (baseline)"}
                </td>
              </tr>
            </tbody>
          </table>
          {n && !l && (
            <div
              className="feed-banner"
              style={{
                marginTop: 10,
              }}
            >
              <LuSiren size={16} />
              <b>No Alternative Road Route Available.</b>
            </div>
          )}
          <div
            className="row"
            style={{
              marginTop: 10,
            }}
          >
            <button
              className="btn sm"
              type="button"
              onClick={() => {
                let coords = (l ? n : i).coords;
                getMap("access")?.fitCoords(coords, 70);
              }}
            >
              <LuZoomIn size={14} />
              Show on map
            </button>
            <button className="btn sm ghost" type="button" onClick={() => goToSection("road-simulation")}>
              Open in Road Simulation
            </button>
          </div>
        </>
      ) : (
        <div
          className="empty"
          style={{
            marginTop: 10,
          }}
        >
          {t?.message || "Choose an origin facility and an incident location."}
        </div>
      )}
    </div>
  );
}

function AffectedLocationsCard() {
  let t = useResults((e) => e?.affected ?? null);
  if (!t || !t.length) {
    return null;
  }
  return (
    <div className="card">
      <div className="card-title">
        <LuMapPin size={16} />
        Locations with the greatest reduction
      </div>
      <div className="card-sub">
        Roads grouped by name (or OSM way), ranked by worst class, then largest increase in distance to the
        nearest facility.
      </div>
      <div
        className="tbl-wrap"
        style={{
          marginTop: 10,
          maxHeight: 300,
        }}
      >
        <table className="tbl">
          <thead>
            <tr>
              <th>Road</th>
              <th>Class</th>
              <th className="r">Increase</th>
              <th className="r">Length</th>
            </tr>
          </thead>
          <tbody>
            {t.map((e) => (
              <tr
                key={e.key}
                style={{
                  cursor: "pointer",
                }}
                onClick={() => {
                  setState({
                    highlight: {
                      edges: e.edges,
                      label: e.label,
                    },
                    analysisView: "impact",
                  });
                  getMap("access")?.fitEdges(e.edges, 80);
                }}
              >
                <td>{e.label}</td>
                <td>
                  <span
                    className="row"
                    style={{
                      gap: 6,
                    }}
                  >
                    <span
                      className="impact-legend"
                      style={{
                        display: "contents",
                      }}
                    >
                      <ImpactIcon k={e.worstClass} />
                    </span>
                    {IMPACT_LABELS[e.worstClass].split(" ")[0]}
                  </span>
                </td>
                <td className="r">
                  {Number.isFinite(e.maxDeltaM) ? `+${fmtDist(e.maxDeltaM)}` : "No Accessible Route Found"}
                </td>
                <td className="r">{fmtDist(e.lengthM)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function PopulationCard() {
  let t = useResults((r) => r?.population ?? null);
  let e = useStore((r) => r.scenario.thresholdKm);
  let a = getData();
  return (
    <div className="card">
      <div className="card-title">
        <LuUsers size={16} />
        Population and accessibility
      </div>
      <div className="card-sub">
        District total: {Number(a.population.value_raw).toFixed(1)} thousand persons ({a.population.date_raw},
        OpenDOSM). Usable only as a district-level figure.
      </div>
      <details
        className="disclose"
        style={{
          marginTop: 8,
        }}
        open={!t}
      >
        <summary
          style={{
            fontSize: 12.5,
            fontWeight: 600,
          }}
        >
          Method
        </summary>
        <ul
          className="note"
          style={{
            paddingLeft: 18,
            marginBottom: 0,
          }}
        >
          <li>
            The DOSM figure is one total for the district with no location, so it cannot say how many people
            are within {e} km of a facility. The dashboard does not spread it over the map or estimate it from
            roads or buildings.
          </li>
          <li>
            Population accessibility is computed only from an uploaded point layer (for example census blocks
            or a grid as points) with a population field.
          </li>
          <li>
            Each point is snapped to the nearest routable road within 1 km. It counts as within the threshold
            when the network distance from the nearest facility of the chosen type at that road position is{" "}
            {e} km or less, first on the normal network and then with the scenario applied.
          </li>
          <li>
            Points further than 1 km from a road are reported as not matched. Points outside the study area
            are left out.
          </li>
        </ul>
      </details>
      {t ? (
        <div
          className="stack"
          style={{
            marginTop: 10,
          }}
        >
          <div className="res-grid">
            <div className="res">
              <div className="v">{Math.round(t.withinTBase).toLocaleString()}</div>
              <div className="k">within {e} km, baseline</div>
            </div>
            <div className={`res${t.withinTDis < t.withinTBase ? " alert" : ""}`}>
              <div className="v">{Math.round(t.withinTDis).toLocaleString()}</div>
              <div className="k">within {e} km, disrupted</div>
            </div>
          </div>
          <table className="cmp">
            <tbody>
              {IMPACT_LABELS.map((r, i) => (
                <tr key={r}>
                  <td>
                    <span
                      className="impact-legend"
                      style={{
                        display: "inline",
                      }}
                    >
                      <ImpactIcon k={i} />
                    </span>{" "}
                    {r}
                  </td>
                  <td>{Math.round(t.byClass[i]).toLocaleString()}</td>
                </tr>
              ))}
              <tr>
                <td>Not matched to the network</td>
                <td>{Math.round(t.unmatched).toLocaleString()}</td>
              </tr>
            </tbody>
          </table>
          <PopulationUpload />
        </div>
      ) : (
        <div
          style={{
            marginTop: 10,
          }}
        >
          <PopulationUpload />
        </div>
      )}
    </div>
  );
}

export function AccessibilitySection() {
  return (
    <div className="sec-body">
      <div className="panel-head">
        <div className="grow">
          <h2>Accessibility Analysis & Alternative Routes</h2>
          <p>
            Emergency service accessibility and road network resilience, before and after the disruption
            scenario. The map beside shows the view chosen below.
          </p>
        </div>
      </div>
      <AccessControls />
      <ServiceAreaCard />
      <ImpactSummary />
      <ServiceGapCard />
      <ClosestFacilityCard />
      <FacilityReachCard />
      <FacilityDensityCard />
      <AlternativeRoadCard />
      <AffectedLocationsCard />
      <PopulationCard />
    </div>
  );
}

function StudyAreaNote() {
  let t = useStore((e) => e.boundary);
  if (t) {
    if (t.limitAnalysis) {
      return (
        <div className="note">
          Study area: Kulai District Boundary
          {t.builtIn ? " (approximate historical administrative boundary, not official)" : ` (${t.fileName})`}
          . Node counts and road length are counted inside it; searches still run on the whole network, so
          routes and coverage may pass through roads outside the district.
        </div>
      );
    }
    return (
      <div className="note">
        The district boundary is shown but not used: statistics cover the whole road data extent.
      </div>
    );
  }
  return <div className="note">Study area: the whole road data extent (no district boundary loaded).</div>;
}
