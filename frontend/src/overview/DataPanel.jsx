import { useState } from "react";
import { LuChevronRight, LuCopy, LuDatabase, LuUpload, LuX } from "react-icons/lu";
import { readBoundaryFile, readPopulationFile } from "../data/geojson.js";
import { IMPACT_RULES } from "../network/analysis.js";
import { ALT_RULES } from "../network/routing.js";
import { builtInBoundary, getData, getMap } from "../state/analysis.js";
import { BOUNDARY_NOTE } from "../state/scenario.js";
import { setState, toast, useStore } from "../state/store.js";
import { Toggle } from "../ui/controls.jsx";
import { fmtDist } from "../ui/format.js";

function BoundaryUpload() {
  let t = useStore((a) => a.boundary);
  let e = async (a) => {
    try {
      let r = readBoundaryFile(a.name, await a.text());
      setState({
        boundary: {
          name: r.name,
          fileName: a.name,
          polygons: r.polygons,
          limitAnalysis: true,
          featureCount: r.featureCount,
        },
      });
      getMap("overview")?.fitCoords(
        r.polygons.flatMap((i) => i[0]),
        30,
      );
      toast(`Boundary loaded: ${r.name} (${r.featureCount} polygon(s))`, "ok");
    } catch (error) {
      toast(`Boundary not loaded: ${error.message}`, "warn");
    }
  };
  return (
    <div className="stack">
      {t ? (
        <>
          <div className="row">
            <span className="badge cyan">Loaded</span>
            <span
              className="grow"
              style={{
                fontWeight: 600,
              }}
            >
              {t.name}
            </span>
            <button
              className="btn sm ghost icon"
              type="button"
              aria-label="Remove boundary"
              onClick={() =>
                setState({
                  boundary: null,
                })
              }
            >
              <LuX size={14} />
            </button>
          </div>
          <div className="note">
            {t.fileName}, {t.featureCount} polygon(s)
            {t.meta?.areaKm2 ? `, about ${t.meta.areaKm2} km\xB2 (value given in the file)` : ""}. Displayed
            as supplied: coordinates and shape are not simplified or edited.
          </div>
          {t.builtIn && (
            <div className="note box">
              <b>{BOUNDARY_NOTE}.</b> Source given in the file: {t.meta?.source || "not stated"}
              {t.meta?.sourceUrl ? (
                <>
                  {" "}
                  (
                  <a href={t.meta.sourceUrl} target="_blank" rel="noreferrer">
                    source
                  </a>
                  )
                </>
              ) : null}
              . {t.meta?.note} Replace it with official geometry when it is available.
            </div>
          )}
          <Toggle
            checked={t.limitAnalysis}
            onChange={(limitAnalysis) =>
              setState({
                boundary: {
                  ...t,
                  limitAnalysis,
                },
              })
            }
          >
            Use as the study area
          </Toggle>
          <div className="note">
            {t.limitAnalysis
              ? "On: accessibility statistics, service-area road length, facilities, uploaded population and live incidents are kept inside the boundary; roads outside are dimmed on the map but stay in the road graph, so emergency routes and alternatives may leave the district when that is faster or needed."
              : "Off: the boundary is only drawn; statistics cover the whole road data extent."}
          </div>
        </>
      ) : (
        <div className="note box">
          No district boundary is loaded: statistics cover the road data extent. Upload a boundary (GeoJSON or
          KML polygon in WGS 84)
          {builtInBoundary() ? " or restore the bundled Kulai District Boundary" : ""}.
        </div>
      )}
      {(!t || !t.builtIn) && builtInBoundary() && (
        <button
          className="btn sm ghost"
          type="button"
          style={{
            alignSelf: "flex-start",
          }}
          onClick={() => {
            let a = builtInBoundary();
            setState({
              boundary: a,
            });
            getMap("overview")?.fitCoords(
              a.polygons.flatMap((r) => r[0]),
              30,
            );
          }}
        >
          Use the bundled Kulai District Boundary
        </button>
      )}
      <label
        className="btn sm"
        style={{
          alignSelf: "flex-start",
        }}
      >
        <LuUpload size={14} />
        {t ? "Replace boundary" : "Upload boundary (.geojson / .kml)"}
        <input
          type="file"
          accept=".geojson,.json,.kml"
          hidden
          onChange={(a) => {
            let r = a.target.files?.[0];
            if (r) {
              e(r);
            }
            a.target.value = "";
          }}
        />
      </label>
    </div>
  );
}

export function PopulationUpload() {
  let t = useStore((n) => n.population);
  let [e, setE] = useState(null);
  let r = (fileName, o, field) => {
    let skipped = 0;
    let points = o.rows
      .map((d) => ({
        lon: d.lon,
        lat: d.lat,
        value: Number(d.props[field]),
      }))
      .filter((d) => {
        let h = Number.isFinite(d.value) && d.value >= 0;
        if (!h) {
          skipped++;
        }
        return h;
      });
    setState({
      population: {
        fileName,
        field,
        fields: o.fields,
        points,
        total: points.reduce((acc, point) => acc + point.value, 0),
        method: o.method,
        skipped,
      },
    });
    toast(`Population layer applied: ${points.length} features using \u201C${field}\u201D.`, "ok");
  };
  let i = async (n) => {
    try {
      let p = readPopulationFile(n.name, await n.text());
      if (!p.fields.length) {
        throw new Error("No numeric attribute found to use as population.");
      }
      setE({
        file: n.name,
        p,
      });
      let l = p.fields.find((c) => /pop|penduduk|jumlah|total/i.test(c)) ?? p.fields[0];
      r(n.name, p, l);
    } catch (error) {
      toast(`Population layer not loaded: ${error.message}`, "warn");
    }
  };
  return (
    <div className="stack">
      {t ? (
        <>
          <div className="row">
            <span className="badge cyan">Loaded</span>
            <span
              className="grow"
              style={{
                fontWeight: 600,
              }}
            >
              {t.fileName}
            </span>
            <button
              className="btn sm ghost icon"
              type="button"
              aria-label="Remove population layer"
              onClick={() => {
                setState({
                  population: null,
                });
                setE(null);
              }}
            >
              <LuX size={14} />
            </button>
          </div>
          <div className="field">
            <label htmlFor="pop-field">Population attribute</label>
            <select
              id="pop-field"
              className="select"
              value={t.field}
              onChange={(n) => e && r(e.file, e.p, n.target.value)}
              disabled={!e}
            >
              {t.fields.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </div>
          <div className="note">
            {t.points.length} features, total {t.total.toLocaleString()}. {t.method}.
            {t.skipped ? ` ${t.skipped} feature(s) without a valid value were skipped.` : ""}
          </div>
        </>
      ) : (
        <div className="note box">
          Population-weighted accessibility is disabled: the uploaded CSV holds one district total (354.2
          thousand), which has no location inside the district. Upload neighbourhood polygons, population
          points or residential areas with a numeric population field to enable it.
        </div>
      )}
      <label
        className="btn sm"
        style={{
          alignSelf: "flex-start",
        }}
      >
        <LuUpload size={14} />
        {t ? "Replace layer" : "Upload population layer (.geojson / .csv)"}
        <input
          type="file"
          accept=".geojson,.json,.csv"
          hidden
          onChange={(n) => {
            let o = n.target.files?.[0];
            if (o) {
              i(o);
            }
            n.target.value = "";
          }}
        />
      </label>
    </div>
  );
}

export function DataPanel() {
  let t = getData();
  let open = useStore((c) => c.dataPanelOpen);
  let a = useStore((c) => c.boundary);
  let r = useStore((c) => c.population);
  let t_audit = t.audit;
  let i_graph = t_audit.graph;
  let o = t_audit.connectivity["default (core only)"];
  let l = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(t_audit, null, 1));
      toast("Audit report copied to clipboard as JSON.", "ok");
    } catch {
      toast("Clipboard not available in this view.", "warn");
    }
  };
  return (
    <div className="card" id="data-methods">
      <details
        className="disclose"
        open={open}
        onToggle={(c) =>
          setState({
            dataPanelOpen: c.target.open,
          })
        }
      >
        <summary>
          <LuChevronRight className="chev" size={16} />
          <LuDatabase
            size={16}
            style={{
              color: "var(--text-3)",
            }}
          />
          <span className="grow">Data audit, methods and additional layers</span>
          <span className="badge">
            {t_audit.generated_from.roads.placemarks.toLocaleString()} ways, {t.facilities.length} facilities,
            1 population record
          </span>
        </summary>
        <div
          style={{
            marginTop: 14,
          }}
          className="stack"
        >
          <div className="tbl-wrap">
            <table className="tbl">
              <thead>
                <tr>
                  <th>Dataset</th>
                  <th>Records</th>
                  <th>Geometry</th>
                  <th>Reference system</th>
                  <th>Key fields</th>
                  <th>Notes</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>
                    <b>roadnetworkkulai.kml</b>
                    <div className="faint">
                      OSM via overpass-turbo, {t_audit.generated_from.roads.osm_timestamp}
                    </div>
                  </td>
                  <td className="num">{t_audit.generated_from.roads.placemarks.toLocaleString()}</td>
                  <td>
                    {Object.entries(t_audit.generated_from.roads.geometry_types)
                      .map(([c, s]) => `${s.toLocaleString()} ${c}`)
                      .join(", ")}
                  </td>
                  <td>WGS 84 lon/lat (KML)</td>
                  <td>
                    @id, highway, name, oneway, maxspeed, access, bridge, tunnel, layer (
                    {t_audit.generated_from.roads.distinct_tag_keys} tag keys)
                  </td>
                  <td>
                    Extent {t_audit.generated_from.roads.bbox_lonlat.map((c) => c.toFixed(3)).join(", ")};
                    wider than Kulai district. No duplicate or invalid geometries found.
                  </td>
                </tr>
                <tr>
                  <td>
                    <b>EMERGENCY SERVICE.kml</b>
                  </td>
                  <td className="num">{t.facilities.length}</td>
                  <td>Point</td>
                  <td>WGS 84 lon/lat (KML)</td>
                  <td>name, folder</td>
                  <td>
                    Folders:{" "}
                    {Object.entries(t_audit.generated_from.facilities.folders)
                      .map(([c, s]) => `${c} (${s})`)
                      .join(", ")}
                    . Hospital vs clinic split by name within HOSPITAL/KLINIK.
                  </td>
                </tr>
                <tr>
                  <td>
                    <b>population_kulai_overall.csv</b>
                  </td>
                  <td className="num">
                    {t_audit.generated_from.population.records} (+
                    {t_audit.generated_from.population.blank_rows_ignored} blank)
                  </td>
                  <td>None (table)</td>
                  <td>—</td>
                  <td>{t_audit.generated_from.population.header.join(", ")}</td>
                  <td>{t.population.unit_evidence}</td>
                </tr>
                <tr>
                  <td>
                    <b>kulai_boundary.json</b>
                    <div className="faint">{a?.builtIn && a.meta ? a.meta.source : "Bundled boundary"}</div>
                  </td>
                  <td className="num">1</td>
                  <td>Polygon, 85 vertices</td>
                  <td>WGS 84 lon/lat (EPSG:4326)</td>
                  <td>name, district, state, source, source_note, area_km2_approx</td>
                  <td>
                    Approximate historical administrative boundary, not official. Closed ring, no repeated
                    vertices; about 757.46 km² stated, 757.46 km² measured on the WGS 84 ellipsoid.
                  </td>
                </tr>
                <tr>
                  <td>
                    <b>kulai_traffic_sources.json</b>
                    <div className="faint">Source registry for the optional traffic server</div>
                  </td>
                  <td>—</td>
                  <td>None</td>
                  <td>—</td>
                  <td>project, sources, implementation</td>
                  <td>Lists traffic sources and their terms. It holds no traffic observations itself.</td>
                </tr>
              </tbody>
            </table>
          </div>
          <div
            className="sub-h"
            style={{
              marginTop: 6,
            }}
          >
            Missing data and what it disables
          </div>
          <div className="tbl-wrap">
            <table className="tbl">
              <thead>
                <tr>
                  <th>Missing</th>
                  <th>Effect in the dashboard</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>Official, current district boundary</td>
                  <td>
                    The approximate historical boundary is used and labelled; area and inside/outside tests
                    are approximate.
                  </td>
                </tr>
                <tr>
                  <td>Population by sub-district, grid or block</td>
                  <td>
                    {r
                      ? "A spatial population layer is uploaded, so population accessibility is on."
                      : "Population accessibility and density inside the district are disabled until a spatial population layer is uploaded."}
                  </td>
                </tr>
                <tr>
                  <td>Facility contact details, capacity, vehicles</td>
                  <td>Shown as “Not in source data”.</td>
                </tr>
                <tr>
                  <td>Observed emergency-vehicle travel times</td>
                  <td>Travel times are modelled, not validated against real responses.</td>
                </tr>
                <tr>
                  <td>Live traffic and incidents</td>
                  <td>
                    Off unless a provider key is configured on the dashboard's server; shown as unavailable,
                    never as zero or free-flow.
                  </td>
                </tr>
                <tr>
                  <td>Official road closure feed</td>
                  <td>
                    None connected; closures are simulated, entered manually, or read from the listed sources
                    with their status.
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <div className="note">
            The full inspection (missing values, duplicates, field lists) is in docs/DATA_INSPECTION.md,
            generated from the files by preprocess/inspect_data.py.
          </div>
          <div className="methods">
            <div>
              <h4>Routable graph</h4>
              <ul>
                <li>
                  {i_graph.nodes.toLocaleString()} nodes, {i_graph.edges.toLocaleString()} directed-capable
                  edges, {i_graph.total_length_km.toLocaleString()} km;{" "}
                  {i_graph.oneway_edges.toLocaleString()} one-way, {i_graph.bridge_edges} bridge,{" "}
                  {i_graph.tunnel_edges} tunnel edges.
                </li>
                <li>{String(t_audit.rules.topology)}</li>
                <li>{String(t_audit.rules.oneway)}</li>
                <li>{String(t_audit.rules.access)}</li>
                <li>
                  {String(t_audit.rules.track)} {String(t_audit.rules.non_motor)}
                </li>
                <li>
                  Default network: {o.weak_components} weakly connected components; the largest holds{" "}
                  {o.largest_weak_component_nodes.toLocaleString()} of {o.nodes.toLocaleString()} nodes.
                  Origins and destinations snap to that component.
                </li>
              </ul>
            </div>
            <div>
              <h4>Measurement</h4>
              <ul>
                <li>
                  {String(t_audit.rules.projection)} UTM vs haversine difference: mean{" "}
                  {(i_graph.haversine_vs_utm_length_relative_difference.mean * 100).toFixed(2)}
                  %.
                </li>
                <li>
                  Display geometry simplified ({i_graph.vertices_before_simplification.toLocaleString()} to{" "}
                  {i_graph.vertices_after_simplification.toLocaleString()} vertices, 0.3 m tolerance); lengths
                  use full-resolution geometry.
                </li>
                <li>
                  Service areas are network distances along roads (1, 3, 5, 10 km), drawn as covered road
                  segments, never circular buffers.
                </li>
              </ul>
            </div>
            <div>
              <h4>Travel time model (modelled, not live)</h4>
              <ul>
                <li>
                  Only {(i_graph.share_of_length_with_osm_maxspeed * 100).toFixed(1)}% of road length carries
                  an OSM maxspeed. Tagged speeds are used where present; elsewhere the editable class
                  assumptions in Road Simulation apply.
                </li>
                <li>
                  No congestion, signals, turn penalties or emergency-vehicle priority are modelled. Results
                  are for planning, not dispatch.
                </li>
              </ul>
            </div>
            <div>
              <h4>Accessibility impact classes</h4>
              <ul>
                {IMPACT_RULES.text.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
            </div>
            <div>
              <h4>Alternative routes</h4>
              <ul>
                <li>{ALT_RULES.text}</li>
                <li>
                  Closed edges are never traversed; a location lying on a closed segment can still be
                  approached up to that point.
                </li>
              </ul>
            </div>
            <div>
              <h4>Issues found (reported, not auto-fixed)</h4>
              <ul>
                <li>
                  {t_audit.issues.grade_separated_shared_vertices_not_connected.length} shared vertex between
                  a bridge/tunnel interior and a different-layer road was left unconnected.
                </li>
                <li>
                  {t_audit.issues.possible_undershoots_within_3m_not_connected.length} dead-ends lie within 3
                  m of another road without a shared node (possible OSM undershoots), max gap{" "}
                  {Math.max(
                    ...t_audit.issues.possible_undershoots_within_3m_not_connected.map((c) => c.gap_m),
                  ).toFixed(2)}{" "}
                  m.
                </li>
                <li>
                  {t_audit.issues.dangling_endpoints.toLocaleString()} dangling road ends in total (normal for
                  cul-de-sacs and the data extent edge).
                </li>
              </ul>
            </div>
            <div>
              <h4>Facility network access points</h4>
              <ul>
                {t_audit.facility_snapping.map((c) => (
                  <li key={c.id}>
                    {c.name}: {fmtDist(c.distance_m)} to {c.road_name ?? `unnamed ${c.highway}`} ({c.osm_way})
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <h4>Missing or external data</h4>
              <ul>
                <li>
                  Project presentation PDF (Canva) was referenced but not attached; objectives were taken from
                  the brief.
                </li>
                <li>
                  Kulai administrative boundary: no verified official geometry. The bundled{" "}
                  <code>kulai_boundary.json</code> is an approximate historical boundary (GADM-derived
                  district data, 2017 public conversion named Kulaijaya; main mainland ring only, as described
                  in the file) used as the study area until official geometry is available.
                </li>
                <li>Spatial population (neighbourhood level): not supplied (upload below).</li>
                <li>
                  Live traffic: TomTom Traffic API (incidents, flow speeds, flow tiles, car routing). Through
                  the dashboard's own server when it runs (<code>server/kulai-live-traffic.mjs</code>, key
                  kept on the server in <code>TOMTOM_API_KEY</code>), otherwise with the user's own key in the
                  Live traffic card. Times shown are retrieval times, not observation times.
                </li>
                <li>
                  Other sources (<code>kulai_traffic_sources.json</code>), through the server on request: LLM
                  road closures feature layer (records and update frequency unverified; changes the analysis
                  only if a record is added by the user), historical traffic incidents (historical only, never
                  live). ArcGIS World Traffic: not connected (needs an eligible ArcGIS account; display only).
                  Other official agency closure feeds: not connected; connector interface in{" "}
                  <code>src/services/closureFeed.ts</code>.
                </li>
                <li>
                  Basemap tiles: the hosted page cannot load external tiles, so the basemap is rendered from
                  the OSM road data itself.
                </li>
              </ul>
            </div>
          </div>
          <div className="split2">
            <div className="group">
              <div className="sub-h">Kulai District Boundary (study area)</div>
              <BoundaryUpload />
            </div>
            <div className="group">
              <div className="sub-h">Population spatial layer</div>
              <PopulationUpload />
            </div>
          </div>
          <div className="row">
            <button className="btn sm" type="button" onClick={l}>
              <LuCopy size={14} />
              Copy audit report (JSON)
            </button>
          </div>
        </div>
      </details>
    </div>
  );
}
