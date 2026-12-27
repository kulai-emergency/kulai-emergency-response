import { LuLayers } from "react-icons/lu";
import {
  BASEMAPS,
  BASEMAP_CHOICES,
  BASEMAP_IDS,
  CATEGORIES,
  COLORS,
  IMPACT_COLORS,
  SERVICE_BAND_COLORS,
} from "./styles.js";
import { hasTomtomKey } from "./tiles.js";
import { setState, useStore } from "../state/store.js";
import { Toggle } from "../ui/controls.jsx";

export function LayersPanel() {
  let t = useStore((h) => h.layers);
  let e = useStore((h) => h.boundary);
  let a = useStore((h) => h.population);
  let r = useStore((h) => h.analysisView);
  let i = useStore((h) => h.settings);
  let n = useStore((h) => h.basemap);
  let o = useStore((h) => h.traffic);
  let l = (h, u) =>
    setState((g) => ({
      layers: {
        ...g.layers,
        [h]: u,
      },
    }));
  let c = (h) =>
    setState({
      analysisView: h,
    });
  let s = BASEMAPS[n];
  let d = [
    {
      k: "roads",
      label: "Kulai Road Network",
      sw: s.roads.primary,
    },
    {
      k: "trafficTiles",
      label: "Traffic Layer, Whole Map (TomTom)",
      sw: "#2BC82B",
      disabled: o.hasKey ? undefined : "Live traffic not connected",
    },
    {
      k: "traffic",
      label: "Live Traffic Speeds (TomTom)",
      sw: "#F59E0B",
      disabled: o.speeds.size ? undefined : "No live speeds loaded",
    },
    {
      k: "incidents",
      label: "Live Traffic Incidents (TomTom)",
      sw: "#D6336C",
      disabled: o.incidentsAt ? undefined : "Live traffic not connected",
    },
    {
      k: "health",
      label: "Hospital and Clinics",
      sw: CATEGORIES.hospital.color,
    },
    {
      k: "police",
      label: "Police Stations",
      sw: CATEGORIES.police.color,
    },
    {
      k: "fire",
      label: "Fire and Rescue Facilities",
      sw: CATEGORIES.fire.color,
    },
    {
      k: "apm",
      label: "APM/JPAM",
      sw: CATEGORIES.apm.color,
    },
    {
      k: "boundary",
      label: "Kulai District Boundary",
      sw: "#F87171",
      disabled: e ? undefined : "No district boundary loaded",
    },
    {
      k: "population",
      label: "Population Spatial Layer",
      sw: "#C9D4E3",
      disabled: a ? undefined : "No spatial population uploaded",
    },
    {
      k: "closures",
      label: "Road Closure Layer",
      sw: COLORS.red,
    },
    {
      k: "scenario",
      label: "Disruption Scenario Layer",
      sw: COLORS.redBright,
    },
    {
      k: "routes",
      label: "Shortest Path and Alternative Routes",
      sw: COLORS.cyan,
    },
  ];
  return (
    <>
      <div>
        <div className="sub-h">
          <LuLayers size={15} />
          Map layers
        </div>
        {d.map((h) => (
          <div key={h.k} className={`layer-item${h.disabled ? " disabled" : ""}`}>
            <Toggle checked={t[h.k] && !h.disabled} disabled={!!h.disabled} onChange={(u) => l(h.k, u)}>
              <span
                className="row"
                style={{
                  gap: 7,
                }}
              >
                <span
                  className="lsw"
                  style={{
                    background: h.sw,
                  }}
                />
                {h.label}
              </span>
            </Toggle>
          </div>
        ))}
        {d
          .filter((h) => h.disabled)
          .map((h) => (
            <div
              key={h.k}
              className="note"
              style={{
                marginLeft: 40,
              }}
            >
              {h.label}: {h.disabled?.toLowerCase()}.
            </div>
          ))}
        <div className="layer-item">
          <Toggle checked={t.context} onChange={(h) => l("context", h)}>
            <span
              className="row"
              style={{
                gap: 7,
              }}
            >
              <span
                className="lsw"
                style={{
                  background: s.context,
                }}
              />
              Non-routable ways (footpaths etc.)
            </span>
          </Toggle>
        </div>
      </div>
      <div>
        <div className="sub-h">Analysis overlay</div>
        <div
          className="stack"
          style={{
            gap: 4,
          }}
        >
          {[
            ["none", "None", "transparent"],
            ["service-baseline", "Network Service Areas (baseline)", SERVICE_BAND_COLORS[1]],
            ["service-disrupted", "Network Service Areas (disrupted)", SERVICE_BAND_COLORS[2]],
            ["impact", "Accessibility Impact Results", IMPACT_COLORS[3]],
          ].map(([h, u, background]) => (
            <label
              key={h}
              className="layer-item"
              style={{
                cursor: "pointer",
              }}
            >
              <input type="radio" name="analysis-overlay" checked={r === h} onChange={() => c(h)} />
              <span
                className="lsw"
                style={{
                  background,
                  border: h === "none" ? "1px solid var(--border)" : undefined,
                }}
              />
              {u}
            </label>
          ))}
        </div>
      </div>
      <div>
        <div className="sub-h">Network access rules</div>
        <div
          className="stack"
          style={{
            gap: 6,
          }}
        >
          <Toggle
            checked={i.allowPrivate}
            onChange={(allowPrivate) =>
              setState((u) => ({
                settings: {
                  ...u.settings,
                  allowPrivate,
                },
              }))
            }
          >
            Allow access=private roads
          </Toggle>
          <Toggle
            checked={i.allowTracks}
            onChange={(allowTracks) =>
              setState((u) => ({
                settings: {
                  ...u.settings,
                  allowTracks,
                },
              }))
            }
          >
            Include highway=track
          </Toggle>
          <div className="note">
            Off by default: OSM marks these as restricted or unsuitable. Turn on to test sensitivity (e.g.
            emergency access through gated estates).
          </div>
        </div>
      </div>
      <div>
        <div className="sub-h">Basemap style</div>
        <select
          className="select"
          aria-label="Basemap style"
          value={n}
          onChange={(h) =>
            setState({
              basemap: h.target.value,
            })
          }
        >
          <optgroup label="Main basemaps (also on the map)">
            {BASEMAP_CHOICES.map((h) => (
              <option key={h.id} value={h.id}>
                {BASEMAPS[h.id].name}
              </option>
            ))}
          </optgroup>
          <optgroup label="More styles">
            {BASEMAP_IDS.filter(
              (h) => !BASEMAP_CHOICES.some((u) => u.id === h) && (h !== "satellite-tomtom" || hasTomtomKey()),
            ).map((h) => (
              <option key={h} value={h}>
                {BASEMAPS[h].name}
              </option>
            ))}
          </optgroup>
        </select>
        <div
          className="note"
          style={{
            marginTop: 6,
          }}
        >
          Satellite and Hybrid (Esri World Imagery, or TomTom through the dashboard server) and the Street Map
          tiles load when the dashboard runs from the launcher or a web server. If they cannot load (no
          internet, or inside claude.ai), the map switches to the Offline Map by itself: it is drawn from the
          dashboard's OSM road data and Natural Earth, and every layer and analysis keeps working.
        </div>
      </div>
    </>
  );
}
