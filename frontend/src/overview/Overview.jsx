import { useEffect, useState } from "react";
import {
  LuChartBar,
  LuCloudOff,
  LuEye,
  LuLocate,
  LuMap,
  LuMapPin,
  LuRefreshCw,
  LuRoute,
  LuSearch,
  LuSiren,
  LuTriangleAlert,
  LuUpload,
} from "react-icons/lu";
import { readClosureCsv } from "../data/geojson.js";
import { CATEGORIES } from "../map/styles.js";
import { DataPanel } from "./DataPanel.jsx";
import { KeyFigures, MainTasks } from "./KeyFigures.jsx";
import { OtherSources } from "./OtherSources.jsx";
import {
  facilityInArea,
  getData,
  getEngine,
  getMap,
  outsideShare,
  studyArea,
  useResults,
} from "../state/analysis.js";
import { BOUNDARY_NOTE, DISRUPTION_TYPES } from "../state/scenario.js";
import {
  addDisruption,
  goToSection,
  removeDisruption,
  setState,
  toast,
  updateDisruption,
  useStore,
} from "../state/store.js";
import { LiveTrafficCard } from "../traffic/LiveTrafficCard.jsx";
import { checkClosureFeed } from "../traffic/feed.js";
import { refreshIncidents } from "../traffic/live.js";
import { CategoryBadge, CategoryGlyph } from "../ui/controls.jsx";
import { fmtDateTime, fmtDist } from "../ui/format.js";

export function outsideNote(edges) {
  let e = outsideShare(edges);
  if (e > 0.99) {
    return ", outside the study area";
  }
  if (e > 0.01) {
    return ", partly outside the study area";
  }
  return "";
}

export function Clock({ compact }) {
  let [e, setE] = useState(() => new Date());
  useEffect(() => {
    let o = setInterval(() => setE(new Date()), 1000);
    return () => clearInterval(o);
  }, []);
  let timeZone = "Asia/Kuala_Lumpur";
  let i = e.toLocaleTimeString("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  let n = e.toLocaleDateString("en-GB", {
    timeZone,
    weekday: "short",
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
  if (compact) {
    return (
      <div className="clock" aria-label={`${i} Malaysia Time, ${n}`}>
        <b>{i.slice(0, 5)}</b>
        <span className="date">{n.replace(/,/g, "")}</span>
      </div>
    );
  }
  return (
    <div className="status-time">
      <div>
        <div className="t">{i}</div>
        <div className="faint">{n}, Malaysia Time (UTC+8)</div>
      </div>
    </div>
  );
}

function DataSources() {
  let t = getData();
  let e = useStore((o) => o.feed);
  let a = useStore((o) => o.scenario.disruptions.filter((l) => !l.reopened && !l.statusUnknown).length);
  let r = useStore((o) => o.traffic);
  let i = useStore((o) => o.boundary);
  let n = [
    i
      ? {
          dot: i.limitAnalysis ? "live" : "off",
          what: "Study area",
          src: i.builtIn
            ? "Kulai District Boundary: approximate historical boundary (GADM-derived, 2017), not official"
            : `${i.name} (uploaded ${i.fileName})`,
          when: i.limitAnalysis ? "In use" : "Shown only",
        }
      : {
          dot: "off",
          what: "Study area",
          src: "No district boundary: statistics cover the road data extent",
          when: "Not loaded",
        },
    {
      dot: "live",
      what: "Road network",
      src: "OpenStreetMap via Overpass (KML upload)",
      when: fmtDateTime(t.audit.generated_from.roads.osm_timestamp),
    },
    {
      dot: "live",
      what: "Emergency facilities",
      src: `${t.facilities.length} records from EMERGENCY SERVICE.kml`,
      when: "Uploaded file",
    },
    {
      dot: "live",
      what: "District population",
      src: "DOSM / OpenDOSM population_district",
      when: `Ref. ${new Date(t.population.date_raw).toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
      })}`,
    },
    {
      dot: a ? "sim" : "off",
      what: "Disruption scenario",
      src: a ? `${a} simulated disruption(s) active` : "No disruptions applied",
      when: "Simulated",
    },
    {
      dot: e.status === "connected" ? "live" : "off",
      what: "Live road closure feed",
      src: e.message,
      when: e.lastChecked ? `Checked ${fmtDateTime(e.lastChecked)}` : "Offline",
    },
    r.speedsAt
      ? {
          dot: "live",
          what: "Live traffic speeds",
          src: `TomTom, ${r.speeds.size} road segments; elsewhere modelled`,
          when: fmtDateTime(r.speedsAt),
        }
      : {
          dot: "off",
          what: "Live traffic speeds",
          src: r.hasKey
            ? "TomTom connected; speeds not requested yet"
            : "Not connected; travel times are modelled",
          when: "Offline",
        },
  ];
  return (
    <div className="status-list">
      {n.map((o) => (
        <div key={o.what} className="status-item">
          <span className={`dot ${o.dot}`} aria-hidden="true" />
          <div>
            <div className="what">{o.what}</div>
            <div className="src">{o.src}</div>
          </div>
          <div className="when">{o.when}</div>
        </div>
      ))}
    </div>
  );
}

const OVERVIEW_CATEGORIES = ["hospital", "clinic", "police", "fire", "apm"];

const ROAD_GROUPS = [
  ["major", "Motorway and trunk"],
  ["primary", "Primary and secondary"],
  ["link", "Link roads"],
  ["minor", "Tertiary and unclassified"],
  ["local", "Residential and local"],
  ["service", "Service, track and path"],
];

function StudyAreaCard() {
  let t = getData();
  let e = useStore((c) => c.boundary);
  useResults((c) => c?.ms);
  let a = studyArea();
  let t_population = t.population;
  let i = Number(t_population.value_raw);
  let n = (c) => {
    if (c) {
      return new Date(c).toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "Asia/Kuala_Lumpur",
      });
    }
    return "Not stated";
  };
  let o = getEngine()?.net.meta.osm_timestamp ?? t.audit.generated_from.roads.osm_timestamp;
  let l = <span className="faint">Unavailable</span>;
  return (
    <div className="card study-card">
      <div className="card-title">
        <LuMapPin size={16} />
        Study area
      </div>
      <div className="card-sub">
        {e
          ? `${e.name}. ${e.builtIn ? BOUNDARY_NOTE : "Uploaded boundary"}.`
          : "No boundary loaded: area, density and road length inside the district are unavailable."}
      </div>
      <dl className="study-facts">
        <div>
          <dt>Name</dt>
          <dd>Kulai District (Daerah Kulai), Johor</dd>
        </div>
        <div>
          <dt>Area</dt>
          <dd>
            {a ? (
              <>
                <b className="num">{a.areaKm2.toFixed(1)}</b> km²
              </>
            ) : (
              l
            )}
            <small>
              {a
                ? `Measured on the WGS 84 ellipsoid from the boundary${a.fileAreaKm2 !== null ? `; the file states about ${a.fileAreaKm2} km\xB2` : ""}.`
                : ""}
            </small>
          </dd>
        </div>
        <div>
          <dt>Population</dt>
          <dd>
            {Number.isFinite(i) ? (
              <>
                <b className="num">{i.toFixed(1)}</b> thousand
              </>
            ) : (
              l
            )}
            <small>
              DOSM district total, reference date {n(t_population.date_raw)}. No spatial breakdown.
            </small>
          </dd>
        </div>
        <div>
          <dt>Population density</dt>
          <dd>
            {a && Number.isFinite(i) ? (
              <>
                <b className="num">{(i / a.areaKm2).toFixed(3)}</b> thousand per km²
              </>
            ) : (
              l
            )}
            <small>
              {a && Number.isFinite(i)
                ? `${i.toFixed(1)} thousand \xF7 ${a.areaKm2.toFixed(1)} km\xB2. District average only; real density varies within the district.`
                : "Needs both a boundary and a population figure."}
            </small>
          </dd>
        </div>
        <div>
          <dt>Road length inside</dt>
          <dd>
            {a ? (
              <>
                <b className="num">
                  {a.roadKm.toLocaleString("en-MY", {
                    maximumFractionDigits: 0,
                  })}
                </b>{" "}
                km
              </>
            ) : (
              l
            )}
            <small>
              {a
                ? "OpenStreetMap road graph; a segment counts when its middle point lies inside the boundary."
                : ""}
            </small>
          </dd>
        </div>
        <div>
          <dt>Facilities inside</dt>
          <dd>
            {a ? (
              <>
                <b className="num">{a.facilitiesInside}</b> of {a.facilitiesTotal}
              </>
            ) : (
              l
            )}
            <small>EMERGENCY SERVICE.kml</small>
          </dd>
        </div>
        <div>
          <dt>Data dates</dt>
          <dd className="dates">
            <span>Roads (OSM): {n(o)}</span>
            <span>Population: {n(t_population.date_raw)}</span>
            <span>Boundary: 2017 public conversion (historical)</span>
            <span>Facilities: date not stated in the file</span>
          </dd>
        </div>
      </dl>
    </div>
  );
}

function OverviewCharts() {
  let t = getData();
  useResults((s) => s?.ms);
  let e = studyArea();
  let a = useStore((s) => s.scenario.disruptions);
  let r = useStore((s) => s.traffic);
  let i = t.facilities.filter((s) => facilityInArea(s));
  let n = a.filter((s) => !s.reopened && !s.statusUnknown);
  let o = DISRUPTION_TYPES.map((s) => ({
    label: s,
    value: n.filter((d) => d.type === s).length,
  })).filter((s) => s.value > 0);
  let l = r.status === "ok" && !!r.incidentsAt;
  let map = new Map();
  for (let s of r.incidents) {
    map.set(s.categoryLabel, (map.get(s.categoryLabel) ?? 0) + 1);
  }
  return (
    <div className="card">
      <div className="card-title">
        <LuChartBar size={16} />
        Overview charts
      </div>
      <div className="card-sub">
        Counts and lengths from the loaded data. Where a source is missing the chart says so instead of
        showing zero.
      </div>
      <div className="ov-charts">
        <HBars
          title="Facilities by category"
          unit=""
          rows={OVERVIEW_CATEGORIES.map((s) => ({
            label: CATEGORIES[s].plural,
            value: i.filter((d) => d.category === s).length,
            color: CATEGORIES[s].color,
          }))}
        />
        {e ? (
          <HBars
            title="Road length inside the study area"
            unit="km"
            digits={0}
            rows={ROAD_GROUPS.map(([s, d]) => ({
              label: d,
              value: e.roadKmByGroup[s],
            }))}
          />
        ) : (
          <ChartUnavailable
            title="Road length inside the study area"
            why="No study area boundary is loaded."
          />
        )}
        {n.length ? (
          <HBars
            title="Active disruptions by type (current scenario)"
            unit=""
            rows={o.map((s) => ({
              label: s.label,
              value: s.value,
              color: "#EF4444",
            }))}
          />
        ) : (
          <ChartUnavailable
            title="Active disruptions by type (current scenario)"
            why="No disruption is applied in the current scenario."
            tone="none"
          />
        )}
        {l ? (
          r.incidents.length ? (
            <HBars
              title="Live incidents by category (TomTom)"
              unit=""
              rows={[...map].map(([s, d]) => ({
                label: s,
                value: d,
                color: "#F59E0B",
              }))}
            />
          ) : (
            <ChartUnavailable
              title="Live incidents by category (TomTom)"
              why="The last successful request returned no incidents in the area. That is not proof that there are none."
              tone="none"
            />
          )
        ) : (
          <ChartUnavailable
            title="Live incidents by category (TomTom)"
            why="Unavailable: the live incident feed is not connected, so there is no count to show."
          />
        )}
        <ChartUnavailable
          title="Population by sub-district (mukim)"
          why="Unavailable: the population source gives one total for the whole district."
        />
      </div>
    </div>
  );
}

function HBars({ title, rows, unit, digits = 0 }) {
  let i = Math.max(1, ...rows.map((n) => n.value));
  return (
    <figure className="hbars">
      <figcaption>{title}</figcaption>
      <table className="sr-only">
        <thead>
          <tr>
            <th>Item</th>
            <th>Value{unit ? ` (${unit})` : ""}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((n) => (
            <tr key={n.label}>
              <td>{n.label}</td>
              <td>{n.value.toFixed(digits)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div aria-hidden="true">
        {rows.map((n) => (
          <div
            key={n.label}
            className="hb-row"
            title={`${n.label}: ${n.value.toLocaleString("en-MY", {
              maximumFractionDigits: digits,
            })}${unit ? ` ${unit}` : ""}`}
          >
            <span className="hb-l">{n.label}</span>
            <span className="hb-track">
              <span
                className="hb-bar"
                style={{
                  width: `${(100 * n.value) / i}%`,
                  background: n.color ?? "var(--blue)",
                }}
              />
            </span>
            <span className="hb-v num">
              {n.value.toLocaleString("en-MY", {
                maximumFractionDigits: digits,
              })}
              {unit ? <small> {unit}</small> : null}
            </span>
          </div>
        ))}
      </div>
    </figure>
  );
}

function ChartUnavailable({ title, why, tone = "na" }) {
  return (
    <figure className={`hbars unavailable ${tone}`}>
      <figcaption>{title}</figcaption>
      <div className="hb-na">
        {tone === "na" ? <b>Data unavailable</b> : <b>None to show</b>}
        <span>{why}</span>
      </div>
    </figure>
  );
}

function CategoryCards({ value, onChange }) {
  let a = getData();
  return (
    <div className="cats">
      {OVERVIEW_CATEGORIES.map((r) => {
        let length = a.facilities.filter((n) => n.category === r).length;
        return (
          <button
            key={r}
            type="button"
            className="cat"
            aria-pressed={value === r}
            style={{
              "--cat-color": CATEGORIES[r].color,
            }}
            onClick={() => onChange(value === r ? null : r)}
            title={
              value === r
                ? "Show all categories"
                : `Highlight ${CATEGORIES[r].plural} on the map and filter the directory`
            }
          >
            <span className="cat-icon">
              <CategoryGlyph cat={r} size={20} />
            </span>
            <span>
              <div className="cat-n">{length}</div>
              <div className="cat-l">{CATEGORIES[r].plural}</div>
            </span>
          </button>
        );
      })}
    </div>
  );
}

function FacilityDirectory({ cat, setCat }) {
  let a = getData();
  let [r, setR] = useState("");
  let n = useStore((h) => h.selectedFacility);
  let o = useResults((h) => h?.facLoc ?? null);
  let l = useStore((h) => {
    if (h.boundary && h.boundary.limitAnalysis) {
      return h.boundary;
    }
    return null;
  });
  let c = a.facilities.filter((h) => facilityInArea(h));
  let s = c.filter((h) => (!cat || h.category === cat) && h.name.toLowerCase().includes(r.toLowerCase()));
  let d = (h, u) => {
    let g = a.facilities.find((p) => p.id === h);
    setState({
      selectedFacility: h,
      inspect: {
        lon: g.lon,
        lat: g.lat,
        edge: null,
        facilityId: h,
        variant: "overview",
      },
    });
    if (u) {
      getMap("overview")?.flyTo(g.lon, g.lat, u);
    }
  };
  return (
    <div className="card">
      <div className="card-title">
        <LuMapPin size={16} />
        Emergency facilities directory
      </div>
      <div className="card-sub">
        Names and coordinates exactly as recorded in EMERGENCY SERVICE.kml.
        {l
          ? ` ${c.length} of ${a.facilities.length} lie inside the study area (Kulai District Boundary)${c.length < a.facilities.length ? "; the others are left out of the analysis" : ""}.`
          : ""}
      </div>
      <div className="dir-tools">
        <div
          className="glass"
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            padding: "0 10px",
            flex: 1,
            minWidth: 180,
            borderRadius: 8,
          }}
        >
          <LuSearch size={14} aria-hidden="true" />
          <input
            className="input"
            style={{
              border: 0,
              background: "transparent",
              padding: "8px 0",
            }}
            placeholder="Search facilities"
            aria-label="Search facilities"
            value={r}
            onChange={(h) => setR(h.target.value)}
          />
        </div>
        <select
          className="select"
          style={{
            width: 200,
          }}
          aria-label="Filter by category"
          value={cat ?? ""}
          onChange={(h) => setCat(h.target.value || null)}
        >
          <option value="">All categories</option>
          {OVERVIEW_CATEGORIES.map((h) => (
            <option key={h} value={h}>
              {CATEGORIES[h].plural}
            </option>
          ))}
        </select>
      </div>
      <div className="dir-list" role="list">
        {s.length === 0 && <div className="empty">No facility matches this search.</div>}
        {s.map((h) => {
          let u = o?.get(h.id);
          return (
            <div
              key={h.id}
              role="listitem"
              className={`fac-row${n === h.id ? " sel" : ""}`}
              onClick={() => d(h.id, null)}
            >
              <CategoryBadge cat={h.category} />
              <div
                style={{
                  minWidth: 0,
                }}
              >
                <div className="fac-name">{h.name}</div>
                <div className="fac-meta">
                  {CATEGORIES[h.category].label}. {h.lat.toFixed(5)}° N, {h.lon.toFixed(5)}° E
                  {u ? `. Network access ${fmtDist(u.snapDistance)}` : ""}
                </div>
              </div>
              <div className="fac-actions" onClick={(g) => g.stopPropagation()}>
                <button
                  className="btn sm ghost icon"
                  type="button"
                  title="View on map"
                  aria-label={`View ${h.name} on map`}
                  onClick={() => d(h.id, 14)}
                >
                  <LuEye size={15} />
                </button>
                <button
                  className="btn sm ghost icon"
                  type="button"
                  title="Zoom to facility"
                  aria-label={`Zoom to ${h.name}`}
                  onClick={() => d(h.id, 17.5)}
                >
                  <LuLocate size={15} />
                </button>
                <button
                  className="btn sm ghost icon"
                  type="button"
                  title="Route from this facility to a destination you pick"
                  aria-label={`Route from ${h.name}`}
                  onClick={() => {
                    setState((g) => ({
                      selectedFacility: h.id,
                      route: {
                        ...g.route,
                        originMode: "facility",
                        originFacilityId: h.id,
                      },
                      inspect: null,
                    }));
                    goToSection("road-simulation");
                    setState({
                      tool: "pick-destination",
                    });
                  }}
                >
                  <LuRoute size={15} />
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function closureStatus(t) {
  if (t.statusUnknown) {
    return {
      label: "Unknown",
      cls: "unknown",
    };
  }
  if (t.reopened) {
    return {
      label: "Reopened",
      cls: "reopened",
    };
  }
  if (t.status === "closed") {
    return {
      label: "Closed",
      cls: "closed",
    };
  }
  return {
    label: "Restricted",
    cls: "restricted",
  };
}

function ClosureMonitoring() {
  let t = useStore((d) => d.scenario.disruptions);
  let e = useStore((d) => d.closureFilter);
  let a = useStore((d) => d.feed);
  let [r, setR] = useState(false);
  let n = getEngine();
  let o = t.filter((d) => {
    switch (e) {
      case "all":
        return true;
      case "active":
        return !d.reopened && !d.statusUnknown;
      case "simulated":
        return d.source === "Simulated";
      case "live":
        return d.source === "Live (TomTom)";
      default:
        return d.reopened;
    }
  });
  let l = useStore((d) => d.traffic.hasKey);
  let c = async () => {
    setR(true);
    if (l) {
      await refreshIncidents();
      setR(false);
      return;
    }
    let d = await checkClosureFeed();
    setState({
      feed: {
        status: d.status,
        message: d.message,
        lastChecked: d.checkedAt,
      },
    });
    setR(false);
    toast(d.message, d.status === "connected" ? "ok" : "warn");
  };
  let s = async (d) => {
    if (n) {
      try {
        let h = readClosureCsv(d.name, await d.text());
        let u = new Map();
        for (let p = 0; p < n.net.nEdges; p++) {
          let x = n.net.ways[n.net.eWay[p]].osmId;
          if (!u.has(x)) {
            u.set(x, []);
          }
          u.get(x).push(p);
        }
        let g = 0;
        for (let p of h.wayIds) {
          let x = u.get(p);
          if (!x) {
            continue;
          }
          g++;
          let y = h.notes.get(p) ?? {};
          let m = (y.status ?? "closed").toLowerCase();
          addDisruption({
            type: "Other Emergency Hazards",
            mode: "import",
            edges: x,
            status: m === "restricted" ? "restricted" : "closed",
            speedFactor: 0.3,
            reopened: m === "reopened",
            statusUnknown: !["closed", "restricted", "reopened", ""].includes(m),
            label: `${n.edgeLabel(x[0])} (way/${p})`,
            source: "Manually reported",
            sourceDetail: `${d.name}${y.reportedBy ? `, reported by ${y.reportedBy}` : ""}${y.reportedAt ? ` at ${y.reportedAt}` : ""}${y.note ? `: ${y.note}` : ""}`,
          });
        }
        toast(
          `${g} of ${h.wayIds.length} reported OSM ways matched the road graph and were added as \u201CManually reported\u201D.`,
          g ? "ok" : "warn",
        );
      } catch (error) {
        toast(`Could not import closure report: ${error.message}`, "warn");
      }
    }
  };
  return (
    <div className="card closures">
      <div className="row wrap">
        <div className="grow">
          <div className="card-title">
            <LuTriangleAlert size={16} />
            Road Closure Monitoring
          </div>
          <div className="card-sub">
            {a.status === "connected"
              ? "Closures from the scenario, manually reported files and the live TomTom feed, each labelled with its source and linked to the map."
              : "Closures from the active scenario and any manually reported file, linked to the map. Nothing here is a verified live incident."}
          </div>
        </div>
      </div>
      <div className="tools">
        <div className="seg" role="group" aria-label="Closure filter">
          {[
            ["all", "All Roads"],
            ["active", "Active Closures"],
            ["simulated", "Simulated Closures"],
            ["live", "Live (TomTom)"],
            ["reopened", "Reopened Roads"],
          ].map(([d, h]) => (
            <button
              key={d}
              type="button"
              aria-pressed={e === d}
              onClick={() =>
                setState({
                  closureFilter: d,
                })
              }
            >
              {h}
            </button>
          ))}
        </div>
        <button className="btn sm" type="button" onClick={c} disabled={r}>
          <LuRefreshCw size={14} className={r ? "spin" : undefined} />
          Refresh Status
        </button>
        <label
          className="btn sm ghost"
          title="CSV with osm_way_id (+ status, note, reported_by, reported_at) or GeoJSON with @id"
        >
          <LuUpload size={14} />
          Import reported closures
          <input
            type="file"
            accept=".csv,.json,.geojson"
            hidden
            onChange={(d) => {
              let h = d.target.files?.[0];
              if (h) {
                s(h);
              }
              d.target.value = "";
            }}
          />
        </label>
        <button
          className="btn sm primary"
          type="button"
          style={{
            marginLeft: "auto",
          }}
          onClick={() => goToSection("gis-map")}
        >
          <LuSiren size={14} />
          Simulate a closure
        </button>
      </div>
      {a.status !== "connected" && (
        <div className="feed-banner" role="status">
          <LuCloudOff size={16} />
          <span>
            <b>{a.status === "error" ? "Live road closure feed not available." : a.message}</b> Closures below
            are simulated or manually reported and are labelled as such.
            {a.status === "error"
              ? ` (${a.message})`
              : " Connect TomTom live traffic below to add live closures."}
          </span>
        </div>
      )}
      {a.status === "connected" && (
        <div className="feed-banner live" role="status">
          <span className="dot live" aria-hidden="true" />
          <span>
            <b>{a.message}</b>, checked {fmtDateTime(a.lastChecked)}. Live closures are labelled “Live:
            TomTom”.
          </span>
        </div>
      )}
      <div
        className="tbl-wrap"
        style={{
          marginTop: 12,
          maxHeight: 320,
        }}
      >
        <table className="tbl">
          <thead>
            <tr>
              <th>Road / segment</th>
              <th>Disruption category</th>
              <th>Status</th>
              <th>Reported source</th>
              <th>Last updated</th>
              <th className="r">Length</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {o.length === 0 && (
              <tr>
                <td colSpan={7}>
                  <div
                    className="empty"
                    style={{
                      margin: 6,
                    }}
                  >
                    {t.length
                      ? "No closures match this filter."
                      : "No closures yet. Use the GIS Map simulator to close or restrict road segments."}
                  </div>
                </td>
              </tr>
            )}
            {o.map((d) => {
              let h = closureStatus(d);
              let u = n ? d.edges.reduce((acc, edge) => acc + n.net.eLen[edge], 0) : 0;
              return (
                <tr key={d.id}>
                  <td
                    style={{
                      maxWidth: 260,
                    }}
                  >
                    <div
                      style={{
                        fontWeight: 600,
                      }}
                    >
                      {d.label}
                    </div>
                    <div
                      className="faint"
                      style={{
                        fontSize: 11.5,
                      }}
                    >
                      {d.edges.length} segment(s),{" "}
                      {d.mode === "point"
                        ? "point rule"
                        : d.mode === "area"
                          ? "area rule"
                          : d.mode === "import"
                            ? "imported"
                            : "selected segments"}
                      {outsideNote(d.edges)}
                    </div>
                  </td>
                  <td>{d.type}</td>
                  <td>
                    <span className={`status-pill ${h.cls}`}>
                      <span
                        className="dot"
                        style={{
                          background: "currentColor",
                        }}
                      />
                      {h.label}
                    </span>
                  </td>
                  <td>
                    {d.source === "Simulated"
                      ? "Simulated Closure"
                      : d.source === "Live (TomTom)"
                        ? "Live: TomTom"
                        : d.source === "Reported (LLM feed)"
                          ? "Reported: LLM feed (unverified)"
                          : "Manually Reported"}
                    {d.sourceDetail ? (
                      <div
                        className="faint"
                        style={{
                          fontSize: 11,
                        }}
                      >
                        {d.sourceDetail}
                      </div>
                    ) : null}
                  </td>
                  <td className="num">{fmtDateTime(d.updatedAt)}</td>
                  <td className="r">{fmtDist(u)}</td>
                  <td>
                    <div
                      className="row"
                      style={{
                        gap: 4,
                        justifyContent: "flex-end",
                      }}
                    >
                      <button
                        className="btn sm"
                        type="button"
                        onClick={() => {
                          setState({
                            highlight: {
                              edges: d.edges,
                              label: d.label,
                            },
                          });
                          getMap("overview")?.fitEdges(d.edges, 80);
                        }}
                      >
                        View on Map
                      </button>
                      {d.statusUnknown ? null : d.reopened ? (
                        <button
                          className="btn sm ghost"
                          type="button"
                          onClick={() =>
                            updateDisruption(d.id, {
                              reopened: false,
                            })
                          }
                        >
                          Re-apply
                        </button>
                      ) : (
                        <button
                          className="btn sm ghost"
                          type="button"
                          onClick={() =>
                            updateDisruption(d.id, {
                              reopened: true,
                            })
                          }
                        >
                          Reopen
                        </button>
                      )}
                      <button
                        className="btn sm ghost"
                        type="button"
                        aria-label="Remove"
                        title="Remove from scenario"
                        onClick={() => removeDisruption(d.id)}
                      >
                        ×
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function OverviewSection() {
  let t = useStore((r) => r.highlightCategory);
  let e = (highlightCategory) => {
    setState({
      highlightCategory,
    });
    let i = getData();
    if (highlightCategory && i) {
      getMap("overview")?.fitCoords(
        i.facilities.filter((n) => n.category === highlightCategory).map((n) => [n.lon, n.lat]),
        90,
      );
    }
  };
  let a = getData();
  return (
    <div className="ov-wrap">
      <div className="ov">
        <div className="hero">
          <div className="card hero-main">
            <h1>Kulai Emergency Response</h1>
            <p className="subtitle">
              <b>GIS-based emergency response and road network accessibility analysis.</b> Simulate road
              disruptions and see how they change routes, travel times and service coverage from{" "}
              {a.facilities.length} emergency facilities.
            </p>
            <div className="area">
              <LuMapPin size={15} />
              Kulai District, Johor, Malaysia
            </div>
            <div className="cta">
              <button className="btn primary" type="button" onClick={() => goToSection("gis-map")}>
                <LuMap size={16} />
                Open the map and simulator
              </button>
              <button className="btn cyan" type="button" onClick={() => goToSection("road-simulation")}>
                <LuRoute size={16} />
                Plan a response route
              </button>
            </div>
          </div>
          <div className="card status-card">
            <Clock />
            <DataSources />
          </div>
        </div>
        <KeyFigures />
        <MainTasks />
        <StudyAreaCard />
        <CategoryCards value={t} onChange={e} />
        <OverviewCharts />
        <FacilityDirectory cat={t} setCat={e} />
        <ClosureMonitoring />
        <LiveTrafficCard />
        <OtherSources />
        <DataPanel />
      </div>
    </div>
  );
}
