import { useMemo, useState } from "react";
import {
  LuCircleDot,
  LuCopy,
  LuGitCompare,
  LuLocate,
  LuMousePointerClick,
  LuOctagonX,
  LuPenTool,
  LuPlay,
  LuRotateCcw,
  LuSave,
  LuSearch,
  LuSiren,
  LuTrafficCone,
  LuTrash2,
  LuUpload,
  LuWaves,
  LuX,
} from "react-icons/lu";
import { THRESHOLDS_KM } from "../network/analysis.js";
import { categoryMatches } from "../network/engine.js";
import { outsideNote } from "../overview/Overview.jsx";
import {
  categoryLabel,
  finishDrawing,
  getData,
  getEngine,
  getMap,
  markRun,
  scenarioSummary,
  useResults,
} from "../state/analysis.js";
import { CONDITION_LABELS, DISRUPTION_TYPES, migrateScenario, newScenario } from "../state/scenario.js";
import {
  addDisruption,
  getState,
  persistSaved,
  removeDisruption,
  setState,
  toast,
  updateDisruption,
  updateScenario,
  useStore,
} from "../state/store.js";
import { AnimatedNumber, ResultTile, Segmented } from "../ui/controls.jsx";
import { fmtDelta, fmtDist } from "../ui/format.js";

export const CATEGORY_OPTIONS = [
  {
    value: "all",
    label: "All Facilities",
  },
  {
    value: "health",
    label: "Hospital and Clinics",
  },
  {
    value: "police",
    label: "Police",
  },
  {
    value: "fire",
    label: "Fire and Rescue",
  },
  {
    value: "apm",
    label: "APM/JPAM",
  },
];

function ThresholdField() {
  let t = useStore((e) => e.scenario.thresholdKm);
  return (
    <div className="field">
      <label>Network distance threshold</label>
      <Segmented
        label="Network distance threshold"
        value={t}
        options={THRESHOLDS_KM.map((e) => ({
          value: e,
          label: `${e} km`,
        }))}
        onChange={(e) =>
          updateScenario((a) => ({
            ...a,
            thresholdKm: e,
          }))
        }
      />
      <div className="note">
        Distance travelled along the routable road network, not a straight-line radius.
      </div>
    </div>
  );
}

export function CategorySelect({ id = "cat-select" }) {
  let e = useStore((a) => a.scenario.category);
  return (
    <div className="field">
      <label htmlFor={id}>Emergency service type</label>
      <select
        id={id}
        className="select"
        value={e}
        onChange={(a) =>
          updateScenario((r) => ({
            ...r,
            category: a.target.value,
          }))
        }
      >
        {CATEGORY_OPTIONS.map((a) => (
          <option key={a.value} value={a.value}>
            {a.label}
          </option>
        ))}
      </select>
    </div>
  );
}

function RoadSearch() {
  let [t, setT] = useState("");
  let a = getEngine();
  let r = useMemo(() => {
    if (a && t.trim().length >= 2) {
      return a.net.roadNames.filter((i) => i.toLowerCase().includes(t.trim().toLowerCase())).slice(0, 6);
    }
    return [];
  }, [t, a]);
  if (a) {
    return (
      <div
        className="stack"
        style={{
          gap: 6,
        }}
      >
        <div className="row">
          <LuSearch size={14} className="faint" aria-hidden="true" />
          <input
            className="input"
            placeholder="Search a road to disrupt"
            aria-label="Search a road to disrupt"
            value={t}
            onChange={(i) => setT(i.target.value)}
          />
        </div>
        {r.map((i) => {
          let n = a.net.roadIndex.get(i.toLowerCase()) ?? [];
          let o = n.reduce((acc, item) => acc + a.net.eLen[item], 0);
          return (
            <div
              key={i}
              className="row"
              style={{
                fontSize: 12.5,
              }}
            >
              <span
                className="grow"
                style={{
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {i}{" "}
                <span className="faint">
                  ({n.length} seg., {fmtDist(o)})
                </span>
              </span>
              <button
                className="btn sm ghost"
                type="button"
                onClick={() => {
                  setState({
                    highlight: {
                      edges: n,
                      label: i,
                    },
                  });
                  getMap("gis")?.fitEdges(n);
                }}
              >
                Show
              </button>
              <button
                className="btn sm"
                type="button"
                title="Select every segment of this road; then refine with the segment tool"
                onClick={() => {
                  setState({
                    pending: {
                      mode: "road",
                      edges: n,
                      label: i,
                    },
                    tool: "select-segments",
                  });
                  getMap("gis")?.fitEdges(n);
                }}
              >
                Select
              </button>
            </div>
          );
        })}
        {t.trim().length >= 2 && !r.length && <div className="note">No named road matches.</div>}
      </div>
    );
  }
  return null;
}

function DraftDisruption() {
  let t = useStore((u) => u.pending);
  let e = useStore((u) => u.draftType);
  let a = useStore((u) => u.draftStatus);
  let condition = useStore((u) => u.draftCondition);
  let speedFactor = useStore((u) => u.draftSpeedFactor);
  let n = useStore((u) => u.draftRadius);
  let o = useStore((u) => u.tool);
  let l = useStore((u) => u.drawing);
  let c = getEngine();
  if (o === "area" && l && l.length) {
    return (
      <div
        className="group"
        style={{
          borderColor: "rgba(248, 113, 113,0.5)",
        }}
      >
        <div className="sub-h">Drawing affected area ({l.length} vertices)</div>
        <div className="row">
          <button className="btn sm" type="button" disabled={l.length < 3} onClick={finishDrawing}>
            Close area
          </button>
          <button
            className="btn sm ghost"
            type="button"
            onClick={() =>
              setState({
                drawing: null,
              })
            }
          >
            Discard
          </button>
        </div>
      </div>
    );
  }
  if (!t || !c) {
    if (o === "point") {
      return (
        <div className="field">
          <label>Radius rule for point disruptions</label>
          <Segmented
            label="Radius"
            value={n}
            onChange={(u) =>
              setState({
                draftRadius: u,
              })
            }
            options={[25, 50, 100, 250, 500].map((u) => ({
              value: u,
              label: `${u} m`,
            }))}
          />
        </div>
      );
    }
    return null;
  }
  let s = t.edges.reduce((acc, edge) => acc + c.net.eLen[edge], 0);
  let d =
    t.mode === "point"
      ? `Rule: every routable segment whose geometry lies within ${n} m of the point.`
      : t.mode === "area"
        ? "Rule: every routable segment that intersects or lies inside the drawn area."
        : t.mode === "road"
          ? "Rule: every segment carrying this road name. Click segments to remove them before adding."
          : "Rule: only the segments you clicked.";
  let h = () => {
    if (!t.edges.length) {
      toast("The selection contains no road segments.", "warn");
      return;
    }
    addDisruption({
      type: e,
      mode: t.mode === "road" ? "segments" : t.mode,
      edges: t.edges,
      status: a,
      condition,
      speedFactor,
      reopened: false,
      label: t.label,
      source: "Simulated",
      point: t.point,
      polygon: t.polygon,
    });
    setState({
      pending: null,
      tool: "pan",
    });
    toast(
      `Added: ${e}, ${t.edges.length} segment(s), ${CONDITION_LABELS[condition].toLowerCase()}${a === "closed" ? "" : ` (speed reduced by ${Math.round((1 - speedFactor) * 100)}%)`}.`,
      "ok",
    );
  };
  return (
    <div
      className="group"
      style={{
        borderColor: "rgba(248, 113, 113,0.5)",
      }}
    >
      <div className="sub-h">
        Pending selection{" "}
        <span className="faint">
          {t.edges.length} segment(s), {fmtDist(s)}
        </span>
      </div>
      <div
        style={{
          fontSize: 12.5,
          fontWeight: 600,
        }}
      >
        {t.label}
      </div>
      {t.mode === "point" && (
        <Segmented
          label="Radius"
          value={n}
          onChange={(u) =>
            setState({
              draftRadius: u,
            })
          }
          options={[25, 50, 100, 250, 500].map((u) => ({
            value: u,
            label: `${u} m`,
          }))}
        />
      )}
      <div className="note">{d}</div>
      <div className="row">
        <button className="btn sm primary" type="button" onClick={h} disabled={!t.edges.length}>
          <LuSiren size={14} />
          Add to scenario
        </button>
        <button
          className="btn sm ghost"
          type="button"
          onClick={() =>
            setState({
              pending: null,
            })
          }
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

function DisruptionList() {
  let t = useStore((a) => a.scenario.disruptions);
  let e = getEngine();
  if (t.length) {
    return (
      <div className="dlist">
        {t.map((a) => {
          let r = e ? a.edges.reduce((acc, edge) => acc + e.net.eLen[edge], 0) : 0;
          return (
            <div
              key={a.id}
              className={`ditem${a.reopened ? " reopened" : a.status === "restricted" ? " restricted" : ""}`}
            >
              <div className="t" title={a.label}>
                {a.label}
              </div>
              <div className="acts">
                <button
                  className="btn sm ghost icon"
                  type="button"
                  title="Zoom to disruption"
                  aria-label="Zoom to disruption"
                  onClick={() => {
                    setState({
                      highlight: {
                        edges: a.edges,
                        label: a.label,
                      },
                    });
                    getMap("gis")?.fitEdges(a.edges, 80);
                  }}
                >
                  <LuLocate size={14} />
                </button>
                <button
                  className="btn sm ghost icon"
                  type="button"
                  title="Remove disruption"
                  aria-label="Remove disruption"
                  onClick={() => removeDisruption(a.id)}
                >
                  <LuX size={14} />
                </button>
              </div>
              <div className="m">
                <div
                  className="row wrap"
                  style={{
                    gap: 6,
                    marginTop: 4,
                  }}
                >
                  <select
                    className="select"
                    style={{
                      width: "auto",
                      padding: "3px 26px 3px 7px",
                      fontSize: 12,
                    }}
                    aria-label="Disruption type"
                    value={a.type}
                    onChange={(i) =>
                      updateDisruption(a.id, {
                        type: i.target.value,
                      })
                    }
                  >
                    {DISRUPTION_TYPES.map((i) => (
                      <option key={i}>{i}</option>
                    ))}
                  </select>
                  <Segmented
                    label="Status"
                    value={a.reopened ? "reopened" : a.status}
                    onChange={(i) =>
                      updateDisruption(
                        a.id,
                        i === "reopened"
                          ? {
                              reopened: true,
                            }
                          : {
                              reopened: false,
                              status: i,
                              condition:
                                i === "closed"
                                  ? "complete"
                                  : a.condition === "partial"
                                    ? "partial"
                                    : "reduced",
                            },
                      )
                    }
                    options={[
                      {
                        value: "closed",
                        label: "Closed",
                      },
                      {
                        value: "restricted",
                        label: `${a.condition === "partial" ? "Partial" : "Reduced"} \u2212${Math.round((1 - a.speedFactor) * 100)}%`,
                      },
                      {
                        value: "reopened",
                        label: "Reopened",
                      },
                    ]}
                  />
                </div>
                <div
                  style={{
                    marginTop: 4,
                  }}
                >
                  {a.edges.length} segment(s), {fmtDist(r)}
                  {outsideNote(a.edges)}.{" "}
                  {a.source === "Simulated"
                    ? "Simulated"
                    : a.source === "Live (TomTom)"
                      ? "Live: TomTom"
                      : a.source === "Reported (LLM feed)"
                        ? "Reported: LLM feed (unverified)"
                        : "Manually reported"}
                  .
                </div>
              </div>
            </div>
          );
        })}
      </div>
    );
  }
  return (
    <div className="empty">
      No disruptions yet. Pick a location tool above, or click a road on the map and choose “Close segment”.
    </div>
  );
}

function ScenarioResults() {
  let t = useResults((c) => c);
  let e = useStore((c) => c.lastRunAt);
  if (!t) {
    return <div className="empty">Computing baseline…</div>;
  }
  let t_summary = t.summary;
  let r = (c) => {
    if (t_summary.nodesConsidered) {
      return (100 * c) / t_summary.nodesConsidered;
    }
    return 0;
  };
  let i = t.facilityReach
    .filter((c) => c.disKm < c.baseKm - 0.001)
    .sort((c, s) => s.baseKm - s.disKm - (c.baseKm - c.disKm));
  let t_route = t.route;
  let o =
    t_route.disrupted &&
    t_route.baseline &&
    t_route.disrupted.status === "ok" &&
    t_route.baseline.status === "ok"
      ? t_route.disrupted.lengthM - t_route.baseline.lengthM
      : null;
  let l =
    t_route.disrupted &&
    t_route.baseline &&
    t_route.disrupted.status === "ok" &&
    t_route.baseline.status === "ok"
      ? t_route.disrupted.timeS - t_route.baseline.timeS
      : null;
  return (
    <div className="stack" aria-live="polite">
      <div className="row">
        <div
          className="sub-h grow"
          style={{
            margin: 0,
          }}
        >
          Scenario results
        </div>
        <span
          className="faint"
          style={{
            fontSize: 11.5,
          }}
        >
          {e
            ? `Run ${new Date(e).toLocaleTimeString("en-GB", {
                timeZone: "Asia/Kuala_Lumpur",
              })}`
            : "Live"}
          , {t.ms.toFixed(0)} ms
        </span>
      </div>
      <div className="res-grid">
        <ResultTile
          v=<AnimatedNumber value={t_summary.closedSegments} format={(c) => Math.round(c).toString()} />
          k="closed road segments"
          alert={t_summary.closedSegments > 0}
        />
        <ResultTile
          v=<>
            {t_summary.closedKm.toFixed(2)}
            <small>km</small>
          </>
          k={`closed length (+${t_summary.restrictedKm.toFixed(2)} km restricted)`}
        />
        <ResultTile
          v=<>
            {t_summary.components.baseComponents} → {t_summary.components.disComponents}
          </>
          k={`network components; ${t_summary.components.isolatedNodes.toLocaleString()} nodes cut from the main network`}
          alert={t_summary.components.isolatedNodes > 0}
        />
        <ResultTile
          v=<>
            {t_summary.facilitiesReduced}
            <small>of {t.facilityReach.length}</small>
          </>
          k={`facilities with less reachable road within ${t_summary.thresholdKm} km`}
          alert={t_summary.facilitiesReduced > 0}
        />
        <ResultTile
          v=<>
            {r(t_summary.withinTDis).toFixed(1)}
            <small>%</small>
          </>
          k={`nodes reachable within ${t_summary.thresholdKm} km (baseline ${r(t_summary.withinTBase).toFixed(1)}%)`}
        />
        <ResultTile
          v=<AnimatedNumber
            value={t_summary.disconnectedNodes}
            format={(c) => Math.round(c).toLocaleString()}
          />
          k="destinations with no route (disconnected)"
          alert={t_summary.disconnectedNodes > 0}
        />
      </div>
      <table className="cmp">
        <thead>
          <tr>
            <th>Indicator</th>
            <th>Baseline</th>
            <th>Disrupted</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>Nodes within {t_summary.thresholdKm} km</td>
            <td>{t_summary.withinTBase.toLocaleString()}</td>
            <td>{t_summary.withinTDis.toLocaleString()}</td>
          </tr>
          <tr>
            <td>Unreachable nodes</td>
            <td>0</td>
            <td>{t_summary.disconnectedNodes.toLocaleString()}</td>
          </tr>
          <tr>
            <td>Mean increase, affected nodes</td>
            <td>—</td>
            <td>{t_summary.meanDeltaM ? `+${fmtDist(t_summary.meanDeltaM)}` : "—"}</td>
          </tr>
          <tr>
            <td>Route distance{t_route.originLabel ? "" : " (no route set)"}</td>
            <td>{fmtDist(t_route.baseline?.status === "ok" ? t_route.baseline.lengthM : null)}</td>
            <td>
              {t_route.disrupted
                ? t_route.disrupted.status === "ok"
                  ? `${fmtDist(t_route.disrupted.lengthM)} (${fmtDelta(o ?? 0, (c) => fmtDist(c))})`
                  : "No Accessible Route Found"
                : "—"}
            </td>
          </tr>
          <tr>
            <td>Modelled travel time</td>
            <td>
              {t_route.baseline?.status === "ok" ? `${(t_route.baseline.timeS / 60).toFixed(1)} min` : "—"}
            </td>
            <td>
              {t_route.disrupted?.status === "ok"
                ? `${(t_route.disrupted.timeS / 60).toFixed(1)} min (${fmtDelta((l ?? 0) / 60, (c) => c.toFixed(1))})`
                : t_route.disrupted
                  ? "No Accessible Route Found"
                  : "—"}
            </td>
          </tr>
        </tbody>
      </table>
      <div className="note">
        Service type: {categoryLabel(t_summary.category)}. Network measures in metres along roads; time is
        modelled.
      </div>
      <IncidentAccess />
      {i.length > 0 && (
        <div>
          <div className="sub-h">Facilities with reduced reachability</div>
          {i.map((c) => (
            <div
              key={c.id}
              className="row"
              style={{
                fontSize: 12.5,
                padding: "3px 0",
              }}
            >
              <span className="grow">{c.name}</span>
              <span
                className="num"
                style={{
                  color: "var(--red-text)",
                }}
              >
                −{(c.baseKm - c.disKm).toFixed(2)} km
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function IncidentAccess() {
  let t = useResults((u) => u?.route ?? null);
  let e = useStore((u) => u.scenario.category);
  let a = useStore((u) => u.route.destPoint);
  let r = useStore((u) => u.route.applyScenario);
  let i = getData();
  if (!t || !i) {
    return null;
  }
  if (!a) {
    return (
      <div className="empty">
        Set the incident location (<b>Set incident</b> above) to list the accessible facilities, the nearest
        accessible facility, and the shortest and alternative routes.
      </div>
    );
  }
  if (!t.dest) {
    return <div className="note">{t.message}</div>;
  }
  let n = new Map(i.facilities.map((u) => [u.id, u]));
  let o = t.board.filter((u) => {
    let g = n.get(u.id);
    if (g) {
      return categoryMatches(g, e);
    }
    return false;
  });
  let l = o.filter((u) => u.timeS !== null);
  let c = l[0] ?? null;
  let t_active = t.active;
  let d = t.alternative?.route ?? null;
  let h = (timeS) => `${(timeS / 60).toFixed(1)} min`;
  return (
    <div className="group">
      <div className="sub-h">
        Response to the incident
        {r ? " (scenario applied)" : " (scenario not applied to routing)"}
      </div>
      <dl className="kv">
        <dt>Accessible facilities</dt>
        <dd>
          {o.length
            ? `${l.length} of ${o.length} (${categoryLabel(e)})`
            : "No facilities of this type on the network"}
        </dd>
        <dt>Nearest accessible facility</dt>
        <dd>
          {c ? (
            <>
              {c.name}:{" "}
              <span className="num">
                {h(c.timeS)}, {fmtDist(c.lengthM)}
              </span>
            </>
          ) : (
            "No Accessible Route Found"
          )}
        </dd>
        <dt>Shortest route ({t.originLabel || "origin"})</dt>
        <dd>
          {t_active?.status === "ok" ? (
            <span className="num">
              {fmtDist(t_active.lengthM)}, {h(t_active.timeS)}
            </span>
          ) : t_active ? (
            "No Accessible Route Found"
          ) : (
            t.message
          )}
        </dd>
        <dt>Alternative route</dt>
        <dd>
          {d ? (
            <span className="num">
              {fmtDist(d.lengthM)}, {h(d.timeS)} ({Math.round(t.alternative.overlap * 100)}% shared with the
              shortest)
            </span>
          ) : (
            t.alternative?.note ||
            (t_active?.status === "ok" ? "Turn on “Show alternative” in Road Simulation" : "—")
          )}
        </dd>
      </dl>
      {o.length > l.length && (
        <div
          className="note"
          style={{
            color: "var(--red-text)",
          }}
        >
          {o.length - l.length} facilit
          {o.length - l.length === 1 ? "y has" : "ies have"} no route to the incident: No Accessible Route
          Found.
        </div>
      )}
    </div>
  );
}

const PRESETS = [
  {
    id: "closure",
    label: "Road closure",
    hint: "Complete closure",
    type: "Traffic Accident",
    condition: "complete",
    icon: <LuOctagonX size={18} />,
  },
  {
    id: "congestion",
    label: "Traffic congestion",
    hint: "Speed cut by 60%",
    type: "Traffic Congestion",
    condition: "reduced",
    factor: 0.4,
    icon: <LuTrafficCone size={18} />,
  },
  {
    id: "flood",
    label: "Flood disruption",
    hint: "Complete closure",
    type: "Flooding",
    condition: "complete",
    icon: <LuWaves size={18} />,
  },
];

function CompareDialog({ onClose }) {
  let e = useStore((g) => g.saved);
  let a = useStore((g) => g.scenario);
  let r = [a, ...e.filter((g) => g.id !== a.id)];
  let [i, setI] = useState(r[0]?.id ?? "");
  let [o, setO] = useState(r[1]?.id ?? r[0]?.id ?? "");
  let c = r.find((g) => g.id === i);
  let s = r.find((g) => g.id === o);
  let d = useMemo(() => {
    if (c) {
      return scenarioSummary(c);
    }
    return null;
  }, [c]);
  let h = useMemo(() => {
    if (s) {
      return scenarioSummary(s);
    }
    return null;
  }, [s]);
  let u = [
    ["Threshold / category", (g, p) => `${p.thresholdKm} km, ${categoryLabel(p.category)}`],
    ["Active disruptions", (g, p) => String(p.disruptions.filter((x) => !x.reopened).length)],
    ["Closed segments", (g) => String(g.closed)],
    ["Closed length", (g) => `${g.closedKm.toFixed(2)} km`],
    ["Restricted segments", (g) => String(g.restricted)],
    ["Nodes within threshold", (g) => `${g.withinT.toLocaleString()} of ${g.considered.toLocaleString()}`],
    ["Disconnected nodes", (g) => g.disconnected.toLocaleString()],
    ["Significant reduction (nodes)", (g) => g.significant.toLocaleString()],
    ["Reduced (nodes)", (g) => g.reduced.toLocaleString()],
    [
      "Mean increase (affected)",
      (g) => {
        if (g.meanDeltaM) {
          return `+${fmtDist(g.meanDeltaM)}`;
        }
        return "—";
      },
    ],
    ["Facilities with reduced reach", (g) => String(g.facilitiesReduced)],
  ];
  return (
    <div
      className="modal-back"
      role="dialog"
      aria-modal="true"
      aria-label="Compare scenarios"
      onClick={onClose}
    >
      <div className="card modal" onClick={(g) => g.stopPropagation()}>
        <div className="row">
          <div className="card-title grow">
            <LuGitCompare size={16} />
            Compare scenarios
          </div>
          <button className="btn ghost icon" type="button" aria-label="Close" onClick={onClose}>
            <LuX size={16} />
          </button>
        </div>
        {r.length < 2 ? (
          <div
            className="empty"
            style={{
              marginTop: 12,
            }}
          >
            Save at least one scenario to compare it with the current one.
          </div>
        ) : (
          <>
            <div
              className="row wrap"
              style={{
                margin: "12px 0",
              }}
            >
              <select
                className="select"
                style={{
                  flex: 1,
                }}
                aria-label="Scenario A"
                value={i}
                onChange={(g) => setI(g.target.value)}
              >
                {r.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.id === a.id ? `Current: ${g.name}` : g.name}
                  </option>
                ))}
              </select>
              <span className="faint">vs</span>
              <select
                className="select"
                style={{
                  flex: 1,
                }}
                aria-label="Scenario B"
                value={o}
                onChange={(g) => setO(g.target.value)}
              >
                {r.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.id === a.id ? `Current: ${g.name}` : g.name}
                  </option>
                ))}
              </select>
            </div>
            {d && h && c && s && (
              <table className="cmp">
                <thead>
                  <tr>
                    <th>Indicator</th>
                    <th>{c.name}</th>
                    <th>{s.name}</th>
                  </tr>
                </thead>
                <tbody>
                  {u.map(([g, p]) => (
                    <tr key={g}>
                      <td>{g}</td>
                      <td>{p(d, c)}</td>
                      <td>{p(h, s)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <div
              className="note"
              style={{
                marginTop: 10,
              }}
            >
              Both scenarios are evaluated with the current network settings and speed assumptions.
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function SavedScenarios() {
  let t = useStore((r) => r.saved);
  if (!t.length) {
    return null;
  }
  let e = (r) => {
    setState({
      scenario: {
        ...r,
      },
      pending: null,
    });
    toast(`Loaded scenario \u201C${r.name}\u201D.`, "ok");
  };
  let a = (r) => {
    let i = getState().saved.filter((n) => n.id !== r);
    persistSaved(i);
    setState({
      saved: i,
    });
  };
  return (
    <div>
      <div className="sub-h">
        Saved scenarios <span className="faint">(this browser only)</span>
      </div>
      {t.map((r) => (
        <div
          key={r.id}
          className="row"
          style={{
            fontSize: 12.5,
            padding: "3px 0",
          }}
        >
          <span
            className="grow"
            style={{
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            {r.name} <span className="faint">({r.disruptions.length})</span>
          </span>
          <button className="btn sm ghost" type="button" onClick={() => e(r)}>
            Load
          </button>
          <button
            className="btn sm ghost icon"
            type="button"
            aria-label={`Delete ${r.name}`}
            onClick={() => a(r.id)}
          >
            <LuX size={13} />
          </button>
        </div>
      ))}
    </div>
  );
}

function SimulatorPanel() {
  let t = useStore((u) => u.scenario);
  let e = useStore((u) => u.tool);
  let a = useStore((u) => u.draftType);
  let r = useStore((u) => u.draftStatus);
  let i = useStore((u) => u.draftCondition);
  let n = useStore((u) => u.draftSpeedFactor);
  let [o, setO] = useState(false);
  let c = (u) =>
    setState({
      tool: e === u ? "pan" : u,
      pending: null,
      drawing: null,
      inspect: null,
    });
  let s = () => {
    let u = getState();
    let g = {
      ...u.scenario,
      updatedAt: new Date().toISOString(),
    };
    let p = [g, ...u.saved.filter((x) => x.id !== g.id)].slice(0, 20);
    persistSaved(p);
    setState({
      saved: p,
    });
    toast(`Saved \u201C${g.name}\u201D in this browser. Use Copy JSON to keep a portable copy.`, "ok");
  };
  let d = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(getState().scenario, null, 1));
      toast("Scenario JSON copied.", "ok");
    } catch {
      toast("Clipboard not available in this view.", "warn");
    }
  };
  let h = async (u) => {
    try {
      let g = JSON.parse(await u.text());
      if (!Array.isArray(g.disruptions)) {
        throw new Error("missing disruptions");
      }
      let p = getEngine().net.nEdges;
      g.disruptions = g.disruptions.map((x) => ({
        ...x,
        edges: x.edges.filter((y) => y >= 0 && y < p),
      }));
      setState({
        scenario: migrateScenario({
          ...newScenario(),
          ...g,
        }),
      });
      toast(`Imported scenario \u201C${g.name}\u201D.`, "ok");
    } catch (error) {
      toast(`Not a scenario file: ${error.message}`, "warn");
    }
  };
  return (
    <>
      <div className="panel-head">
        <div className="grow">
          <h2>Emergency Disruption Scenario Simulator</h2>
          <p>Hypothetical scenarios. Closures here are simulated, never reported as live incidents.</p>
        </div>
      </div>
      <div className="field">
        <label htmlFor="sc-name">Scenario name</label>
        <input
          id="sc-name"
          className="input"
          list="sc-examples"
          value={t.name}
          onChange={(u) =>
            updateScenario((g) => ({
              ...g,
              name: u.target.value,
            }))
          }
        />
        <datalist id="sc-examples">
          <option value="Kulai Road Accident Scenario" />
          <option value="Senai Flood Disruption" />
          <option value="Bandar Baru Kulai Fire Incident" />
        </datalist>
      </div>
      <div className="field">
        <label id="presets-l">Quick presets</label>
        <div className="presets" role="group" aria-labelledby="presets-l">
          {PRESETS.map((u) => (
            <button
              key={u.id}
              type="button"
              className={`preset${a === u.type && i === u.condition ? " on" : ""}`}
              onClick={() => {
                setState({
                  draftType: u.type,
                  draftCondition: u.condition,
                  draftStatus: u.condition === "complete" ? "closed" : "restricted",
                  ...(u.factor
                    ? {
                        draftSpeedFactor: u.factor,
                      }
                    : {}),
                  tool: "select-segments",
                  pending: null,
                });
                toast(`${u.label}: click the roads to disrupt, then add them to the scenario.`);
              }}
            >
              <span className="preset-ic" aria-hidden="true">
                {u.icon}
              </span>
              <span>
                <b>{u.label}</b>
                <small>{u.hint}</small>
              </span>
            </button>
          ))}
        </div>
      </div>
      <div
        className="row"
        style={{
          alignItems: "flex-end",
        }}
      >
        <div className="field grow">
          <label htmlFor="dtype">Disruption type</label>
          <select
            id="dtype"
            className="select"
            value={a}
            onChange={(u) =>
              setState({
                draftType: u.target.value,
              })
            }
          >
            {DISRUPTION_TYPES.map((u) => (
              <option key={u}>{u}</option>
            ))}
          </select>
        </div>
      </div>
      <div className="field">
        <label>Road condition</label>
        <div className="row wrap">
          <Segmented
            red
            label="Road condition"
            value={i}
            onChange={(draftCondition) =>
              setState({
                draftCondition,
                draftStatus: draftCondition === "complete" ? "closed" : "restricted",
              })
            }
            options={["complete", "partial", "reduced"].map((u) => ({
              value: u,
              label: CONDITION_LABELS[u],
            }))}
          />
          {r === "restricted" && (
            <label
              className="row"
              style={{
                fontSize: 12,
                gap: 6,
              }}
            >
              speed reduction
              <input
                type="range"
                min={0.1}
                max={0.9}
                step={0.05}
                value={Math.round((1 - n) * 100) / 100}
                onChange={(u) =>
                  setState({
                    draftSpeedFactor: Math.round((1 - Number(u.target.value)) * 100) / 100,
                  })
                }
                aria-label="Speed reduction percentage"
              />
              <span className="num">{Math.round((1 - n) * 100)}%</span>
            </label>
          )}
        </div>
        <div
          className="faint"
          style={{
            fontSize: 11.5,
          }}
        >
          {i === "complete"
            ? "The segments are removed from the network until reopened."
            : i === "partial"
              ? "Modelled as a lower travel speed on the segments: the road data has no lane counts, so lost lanes cannot be modelled directly."
              : "Travel speed on the segments drops by the reduction you set."}
        </div>
      </div>
      <div className="group">
        <div className="sub-h">Disruption location</div>
        <div className="tool-grid">
          <button
            type="button"
            className="tool-btn"
            aria-pressed={e === "select-segments"}
            onClick={() => c("select-segments")}
          >
            <LuMousePointerClick size={15} />
            Select segments
          </button>
          <button type="button" className="tool-btn" aria-pressed={e === "point"} onClick={() => c("point")}>
            <LuCircleDot size={15} />
            Point + radius
          </button>
          <button type="button" className="tool-btn" aria-pressed={e === "area"} onClick={() => c("area")}>
            <LuPenTool size={15} />
            Draw area
          </button>
          <button
            type="button"
            className="tool-btn"
            aria-pressed={e === "pick-destination"}
            onClick={() => c("pick-destination")}
          >
            <LuSiren size={15} />
            Set incident
          </button>
        </div>
        <RoadSearch />
        <DraftDisruption />
      </div>
      <div>
        <div className="sub-h">
          Disruptions in this scenario <span className="faint">({t.disruptions.length})</span>
        </div>
        <DisruptionList />
      </div>
      <ThresholdField />
      <CategorySelect />
      <div className="row wrap">
        <button
          className="btn primary"
          type="button"
          onClick={() => {
            markRun();
            toast("Simulation run: results updated across all sections.", "ok");
          }}
        >
          <LuPlay size={15} />
          Run Simulation
        </button>
        <button
          className="btn"
          type="button"
          onClick={() => {
            setState({
              scenario: newScenario(),
              pending: null,
              tool: "pan",
              highlight: null,
            });
            toast("Scenario reset to the baseline network.");
          }}
        >
          <LuRotateCcw size={15} />
          Reset Scenario
        </button>
        <button
          className="btn"
          type="button"
          disabled={!t.disruptions.length}
          onClick={() =>
            updateScenario((u) => ({
              ...u,
              disruptions: [],
            }))
          }
        >
          <LuTrash2 size={15} />
          Clear Barriers
        </button>
        <button className="btn" type="button" onClick={s}>
          <LuSave size={15} />
          Save Scenario
        </button>
        <button className="btn" type="button" onClick={() => setO(true)}>
          <LuGitCompare size={15} />
          Compare Results
        </button>
      </div>
      <div className="row wrap">
        <button className="btn sm ghost" type="button" onClick={d}>
          <LuCopy size={13} />
          Copy JSON
        </button>
        <label className="btn sm ghost">
          <LuUpload size={13} />
          Import JSON
          <input
            type="file"
            accept=".json"
            hidden
            onChange={(u) => {
              let g = u.target.files?.[0];
              if (g) {
                h(g);
              }
              u.target.value = "";
            }}
          />
        </label>
      </div>
      <SavedScenarios />
      <div className="divider" />
      <ScenarioResults />
      {o && <CompareDialog onClose={() => setO(false)} />}
    </>
  );
}

export function GisMapSection() {
  return (
    <div className="sec-body">
      <SimulatorPanel />
    </div>
  );
}
