import { useEffect, useMemo, useRef, useState } from "react";
import {
  LuBuilding,
  LuCrosshair,
  LuGlobe,
  LuInfo,
  LuLayers,
  LuList,
  LuLocateFixed,
  LuMap,
  LuMapPin,
  LuMaximize,
  LuMinus,
  LuNavigation,
  LuPanelLeftClose,
  LuPanelLeftOpen,
  LuPause,
  LuPlay,
  LuPlus,
  LuRotateCcw,
  LuRoute,
  LuRuler,
  LuSatellite,
  LuSearch,
  LuSquare,
  LuTrafficCone,
  LuX,
} from "react-icons/lu";
import { LayersPanel } from "./LayersPanel.jsx";
import { NearestHelpBlock } from "./NearestHelp.jsx";
import { gridRef } from "./grid.js";
import { getLocation, searchPlaces } from "./places.js";
import { MALAYSIA_BBOX, regional } from "./regional.js";
import {
  BASEMAPS,
  BASEMAP_CHOICES,
  BASEMAP_IDS,
  CATEGORIES,
  COLORS,
  CONGESTION_COLORS,
  CONGESTION_LABELS,
  FALLBACK_BASEMAP,
  GAP_COLORS,
  IMPACT_COLORS,
  IMPACT_LABELS,
  INCIDENT_COLORS,
  SERVICE_BAND_COLORS,
  SERVICE_BAND_LABELS,
  congestionClass,
} from "./styles.js";
import {
  allTileSources,
  hasTomtomKey,
  isTileSourceUsable,
  tileSourceFor,
  trafficTiles,
  trafficTilesAvailable,
} from "./tiles.js";
import { GAP_LABELS } from "../network/analysis.js";
import {
  attachMap,
  facilityInArea,
  getData,
  getEngine,
  getMap,
  polylineLength,
  useResults,
} from "../state/analysis.js";
import { BOUNDARY_NOTE } from "../state/scenario.js";
import {
  addDisruption,
  expandEdges,
  getState,
  goToSection,
  setState,
  toast,
  useStore,
} from "../state/store.js";
import { sampleRoad } from "../traffic/live.js";
import { CategoryGlyph, MarkerIcon } from "../ui/controls.jsx";
import { fmtDist } from "../ui/format.js";

function useRegionalReady() {
  let [t, setT] = useState(regional.state === "ok");
  useEffect(() => regional.onChange(() => setT(regional.state === "ok")), []);
  return t;
}

function MiniMap({ variant }) {
  let eRef = useRef(null);
  let a = useRegionalReady();
  useEffect(() => {
    let r = getMap(variant);
    let eRef_current = eRef.current;
    if (!a || !r || !eRef_current || !regional.data) {
      return;
    }
    let n = 176;
    let o = 96;
    let l = Math.min(window.devicePixelRatio || 1, 2);
    eRef_current.width = n * l;
    eRef_current.height = o * l;
    let [c, s, d, h] = [
      MALAYSIA_BBOX[0] - 0.6,
      MALAYSIA_BBOX[1] - 0.6,
      MALAYSIA_BBOX[2] + 0.6,
      MALAYSIA_BBOX[3] + 0.6,
    ];
    let u = n / (d - c);
    let g = o / (h - s);
    let p = Math.min(u, g);
    let x = (n - (d - c) * p) / 2;
    let y = (o - (h - s) * p) / 2;
    let m = (N) => x + (N - c) * p;
    let f = (N) => o - y - (N - s) * p;
    let v = () => {
      let N = eRef_current.getContext("2d");
      N.setTransform(l, 0, 0, l, 0, 0);
      N.fillStyle = "#050E1C";
      N.fillRect(0, 0, n, o);
      let S = (q, lt) => {
        N.beginPath();
        for (let T of q) {
          T.forEach(([ot, Rt], K) => {
            if (K) {
              return N.lineTo(m(ot), f(Rt));
            }
            return N.moveTo(m(ot), f(Rt));
          });
        }
        N.fillStyle = lt;
        N.fill("evenodd");
      };
      for (let q of regional.data.land) {
        S(q, "#0C1A2E");
      }
      let E = regional.data.countries.find((q) => q.id === "MYS");
      if (E) {
        for (let q of E.polygons) {
          S(q, "#1B3A60");
        }
      }
      N.fillStyle = "#94A3B8";
      N.font = "700 9px Inter, system-ui, sans-serif";
      N.fillText("MALAYSIA", m(101.2), f(5.6));
      let [z, Z, kt, Pt] = r.getBounds();
      let D = m(z);
      let L = m(kt);
      let F = f(Pt);
      let V = f(Z);
      let G = L - D < 6;
      N.strokeStyle = "#EF4444";
      N.lineWidth = 2;
      if (G) {
        N.beginPath();
        N.arc((D + L) / 2, (F + V) / 2, 5, 0, Math.PI * 2);
        N.stroke();
      } else {
        N.strokeRect(D, F, L - D, V - F);
      }
    };
    v();
    let b = r.onView(() => v());
    let j = (N) => {
      let S = eRef_current.getBoundingClientRect();
      let E = c + (N.clientX - S.left - x) / p;
      let z = s + (o - (N.clientY - S.top) - y) / p;
      r.flyTo(E, z, Math.max(r.getView().zoom, 10));
    };
    eRef_current.addEventListener("click", j);
    return () => {
      b();
      eRef_current.removeEventListener("click", j);
    };
  }, [a]);
  if (a) {
    return (
      <div
        className="map-inset glass"
        title="Malaysia: the red box is this map's current view. Click to jump."
      >
        <canvas
          ref={eRef}
          style={{
            width: 176,
            height: 96,
          }}
          aria-label="Locator map of Malaysia showing the current map extent"
          role="img"
        />
        <div className="map-inset-cap">Malaysia (Natural Earth)</div>
      </div>
    );
  }
  return null;
}

function useTileStatus() {
  let t = useStore((r) => r.basemap);
  let e = tileSourceFor(BASEMAPS[t].tileSource);
  let [, setA] = useState(0);
  useEffect(() => {
    let r = allTileSources().map((i) => i.onChange(() => setA((n) => n + 1)));
    return () => r.forEach((i) => i());
  }, []);
  return {
    ...e.status,
  };
}

const TILE_SOURCE_NAMES = {
  osm: "Street Map tiles (OpenStreetMap)",
  esri: "Satellite imagery (Esri World Imagery)",
  "tomtom-sat": "Satellite imagery (TomTom)",
};

const SECTION_MAP_VARIANT = {
  overview: "overview",
  "gis-map": "gis",
  "road-simulation": "route",
  accessibility: "access",
};

export function MapView() {
  let tRef = useRef(null);
  let eRef = useRef(null);
  let variant = SECTION_MAP_VARIANT[useStore((L) => L.section)] ?? "overview";
  let [r, setR] = useState(false);
  let nRef = useRef(false);
  let [o, setO] = useState(false);
  let c = useStore((L) => L.panelCollapsed);
  useEffect(() => {
    if (tRef.current) {
      attachMap(tRef.current);
    }
  }, []);
  let [s, setS] = useState(1000);
  useEffect(() => {
    let eRef_current = eRef.current;
    if (!eRef_current) {
      return;
    }
    let F = new ResizeObserver(() => {
      setS(eRef_current.clientWidth);
      if (!nRef.current && eRef_current.clientWidth > 0) {
        nRef.current = true;
        setR(eRef_current.clientWidth >= 1000 && eRef_current.clientHeight > 640);
      }
    });
    F.observe(eRef_current);
    return () => F.disconnect();
  }, []);
  let h = useTileStatus();
  let u = useRegionalReady();
  let g = useStore((L) => L.basemap);
  let tool = useStore((L) => L.tool);
  let x = useStore((L) => L.drawing);
  let y = useStore(
    (L) =>
      (L.traffic.speeds.size > 0 && L.layers.traffic) ||
      (L.traffic.incidents.length > 0 && L.layers.incidents),
  );
  let f = useStore((L) => L.traffic.hasKey && L.layers.trafficTiles) && trafficTilesAvailable();
  let v = () => {
    let L = getData();
    if (!L) {
      return;
    }
    let F = currentState();
    if (F.boundary) {
      let V = F.boundary.polygons.flatMap((G) => G[0]);
      getMap(variant)?.fitCoords(V, 30);
    } else {
      getMap(variant)?.fitLonLat(L.net.meta.bbox, 20);
    }
  };
  let b = () => {
    let L = getData();
    if (L) {
      getMap(variant)?.fitCoords(
        L.facilities.map((F) => [F.lon, F.lat]),
        60,
      );
    }
  };
  let j = useStore((L) => L.traffic.hasKey);
  let N = useStore((L) => L.layers.trafficTiles);
  let S = j && trafficTilesAvailable() ? N : null;
  let E = async () => {
    try {
      let L = await getLocation();
      setState({
        userLocation: {
          ...L,
          at: new Date().toISOString(),
        },
        inspect: {
          lon: L.lon,
          lat: L.lat,
          edge: null,
          facilityId: null,
          variant,
          label: "Your location",
          detail: `Accuracy about ${Math.round(L.accuracy)} m`,
        },
      });
      getMap(variant)?.flyTo(L.lon, L.lat, 15);
    } catch (error) {
      toast(error.message, "warn");
    }
  };
  let z = BASEMAPS[g].tileSource ?? "osm";
  let Z = !!BASEMAPS[g].tiles && isTileSourceUsable(BASEMAPS[g].tileSource) && h.state !== "blocked";
  let kt = g === "satellite" || g === "satellite-tomtom" || g === "hybrid";
  let Pt = () => {
    let L = kt ? "offline" : "satellite";
    setState({
      basemap: L,
    });
    toast(`Basemap style: ${BASEMAPS[L].name}`);
  };
  let D = () => {
    let L = BASEMAP_IDS.filter((V) => V !== "satellite-tomtom" || hasTomtomKey());
    let F = L[(L.indexOf(g) + 1) % L.length];
    setState({
      basemap: F,
    });
    toast(`Basemap style: ${BASEMAPS[F].name}`);
  };
  return (
    <div className="map-slot" ref={eRef}>
      <div
        ref={tRef}
        style={{
          position: "absolute",
          inset: 0,
        }}
      />
      <div className="map-scan" aria-hidden="true" />
      <div className={`map-ui${s < 780 ? " narrow" : ""}${s < 420 ? " tiny" : ""}`}>
        <CoordHud variant={variant} />
        <BasemapSwitch />
        <BoundaryChip />
        <MapSearch variant={variant} />
        <div className="map-ctrls">
          <div className="glass">
            <button
              type="button"
              title="Zoom in"
              aria-label="Zoom in"
              onClick={() => getMap(variant)?.zoomBy(1.8)}
            >
              <LuPlus size={16} />
            </button>
            <button
              type="button"
              title="Zoom out"
              aria-label="Zoom out"
              onClick={() => getMap(variant)?.zoomBy(1 / 1.8)}
            >
              <LuMinus size={16} />
            </button>
          </div>
          <div className="glass">
            <button
              type="button"
              title="Fit to the study area (Kulai District Boundary, or the road data extent without a boundary)"
              aria-label="Fit to study area"
              onClick={v}
            >
              <LuCrosshair size={16} />
            </button>
            <button
              type="button"
              title="Fit to emergency facilities"
              aria-label="Fit to facilities"
              onClick={b}
            >
              <LuBuilding size={16} />
            </button>
            <button type="button" title="Show my location" aria-label="Show my location" onClick={E}>
              <LuLocateFixed size={16} />
            </button>
            <button
              type="button"
              title="Measure distance (straight-line between clicked points)"
              aria-label="Measure distance"
              aria-pressed={tool === "measure"}
              onClick={() =>
                setState(
                  tool === "measure"
                    ? {
                        tool: "pan",
                        measure: null,
                      }
                    : {
                        tool: "measure",
                        measure: null,
                        drawing: null,
                      },
                )
              }
            >
              <LuRuler size={16} />
            </button>
            <button
              type="button"
              title={kt ? "Switch to the map view" : "Switch to satellite view"}
              aria-label="Satellite view"
              aria-pressed={kt}
              onClick={Pt}
            >
              <LuSatellite size={16} />
            </button>
            {S !== null && (
              <button
                type="button"
                title={S ? "Hide live traffic (TomTom)" : "Show live traffic (TomTom)"}
                aria-label="Live traffic layer"
                aria-pressed={S}
                onClick={() =>
                  setState((L) => ({
                    layers: {
                      ...L.layers,
                      trafficTiles: !L.layers.trafficTiles,
                    },
                  }))
                }
              >
                <LuTrafficCone size={16} />
              </button>
            )}
            <button
              type="button"
              title="Zoom out to the whole of Malaysia"
              aria-label="Show Malaysia"
              onClick={() => getMap(variant)?.fitLonLat(MALAYSIA_BBOX, 10)}
            >
              <LuGlobe size={16} />
            </button>
            <button
              type="button"
              title="Full screen"
              aria-label="Full screen"
              onClick={() => eRef.current && getMap(variant)?.toggleFullscreen(eRef.current)}
            >
              <LuMaximize size={16} />
            </button>
            <button
              type="button"
              title={`Basemap style: ${BASEMAPS[g].name} (click to switch)`}
              aria-label="Switch basemap style"
              onClick={D}
            >
              <LuMap size={16} />
            </button>
            <button
              type="button"
              title="Map layers"
              aria-label="Map layers"
              aria-pressed={o}
              onClick={() => setO((L) => !L)}
            >
              <LuLayers size={16} />
            </button>
            <button
              type="button"
              title="Legend"
              aria-label="Toggle legend"
              aria-pressed={r}
              onClick={() => setR((L) => !L)}
            >
              <LuList size={16} />
            </button>
            <button
              type="button"
              className="hide-m"
              title={c ? "Show the dashboard panels" : "Expand the map (hide the panels)"}
              aria-label={c ? "Show panels" : "Expand map"}
              onClick={() =>
                setState({
                  panelCollapsed: !c,
                })
              }
            >
              {c ? <LuPanelLeftOpen size={16} /> : <LuPanelLeftClose size={16} />}
            </button>
          </div>
          <div className="glass north" title="North is up (map is not rotated)" aria-label="North arrow">
            <svg width="20" height="24" viewBox="0 0 20 24" aria-hidden="true">
              <path d="M10 2 L16 20 L10 16 L4 20 Z" fill="#F8FAFC" />
              <path d="M10 2 L10 16 L4 20 Z" fill="#EF4444" />
            </svg>
          </div>
        </div>
        {tool !== "pan" && <MeasureHud tool={tool} drawing={x?.length ?? 0} />}
        {tool === "pan" && <AnimationControls variant={variant} />}
        {o && (
          <div className="map-layers-pop glass" role="dialog" aria-label="Map layers">
            <div className="row">
              <b className="grow">Layers and basemap</b>
              <button
                className="btn ghost icon"
                type="button"
                aria-label="Close layers"
                onClick={() => setO(false)}
              >
                <LuX size={14} />
              </button>
            </div>
            <LayersPanel />
          </div>
        )}
        {r && <MapLegend variant={variant} />}
        <FeatureInspector variant={variant} />
        <MiniMap variant={variant} />
        {BASEMAPS[g].tiles && (h.state === "blocked" || h.state === "file") && (
          <TileNotice text={h.message} source={BASEMAPS[g].tileSource} retry={h.state === "blocked"} />
        )}
        {g === "satellite-tomtom" && !hasTomtomKey() && (
          <div className="tile-notice glass" role="status">
            <span>
              <b>TomTom satellite imagery is not available here.</b> The drawn map is shown; choose Satellite
              for Esri imagery.
            </span>
          </div>
        )}
        {S && trafficTiles.status.state === "blocked" && (
          <div className="tile-notice glass" role="status">
            <span>
              <b>Live traffic tiles could not load.</b> {trafficTiles.status.message}
            </span>
          </div>
        )}
        <div className="map-attrib">
          {Z && z === "esri" && (
            <>
              Imagery{BASEMAPS[g].tileOverlays ? " and labels" : ""}: Powered by{" "}
              <a href="https://www.esri.com/" target="_blank" rel="noreferrer">
                Esri
              </a>
              ; Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community.{" "}
            </>
          )}
          {Z && z === "tomtom-sat" && (
            <>
              Imagery ©{" "}
              <a href="https://www.tomtom.com/" target="_blank" rel="noreferrer">
                TomTom
              </a>
              .{" "}
            </>
          )}
          ©{" "}
          <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
            OpenStreetMap
          </a>{" "}
          contributors
          {Z && z === "osm" ? " (map tiles and road data)" : " (road data, ODbL)"}
          {!Z && u ? (
            <>
              ; land and borders:{" "}
              <a href="https://www.naturalearthdata.com/" target="_blank" rel="noreferrer">
                Natural Earth
              </a>
            </>
          ) : null}
          {y || f ? (
            <>
              ; traffic ©{" "}
              <a href="https://www.tomtom.com/" target="_blank" rel="noreferrer">
                TomTom
              </a>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function retryTiles() {
  let t = BASEMAPS[getState().basemap];
  if (t.tiles) {
    tileSourceFor(t.tileSource).reset();
    for (let e of t.tileOverlays ?? []) {
      tileSourceFor(e.source).reset();
    }
  }
}

function TileNotice({ text, source, retry }) {
  let [r, setR] = useState(false);
  return (
    <div className="tile-notice glass" role="status">
      <span>
        <b>{TILE_SOURCE_NAMES[source ?? "osm"]} could not load</b>, so the Offline Map is shown (drawn from
        the dashboard's OSM road data
        {regional.state === "ok" ? " and Natural Earth" : ""}). All layers and analyses keep working.
      </span>
      {retry && (
        <button className="btn sm" type="button" onClick={retryTiles}>
          Try again
        </button>
      )}
      <button className="btn sm ghost" type="button" aria-expanded={r} onClick={() => setR(!r)}>
        {r ? "Hide" : "Why?"}
      </button>
      {r && (
        <span
          style={{
            flexBasis: "100%",
          }}
        >
          {text}
        </span>
      )}
    </div>
  );
}

function BoundaryChip() {
  let t = useStore((r) => r.boundary);
  let e = useStore((r) => r.layers.boundary);
  if (!t) {
    return null;
  }
  let a = t.builtIn ? BOUNDARY_NOTE : `${t.name} (uploaded ${t.fileName})`;
  return (
    <button
      type="button"
      className={`boundary-toggle glass${e ? " on" : ""}`}
      aria-pressed={e}
      title={`${a}. ${e ? "Click to hide" : "Click to show"}; the study area stays in use for the analysis.`}
      onClick={() =>
        setState((r) => ({
          layers: {
            ...r.layers,
            boundary: !r.layers.boundary,
          },
        }))
      }
    >
      <span className="bt-sw" aria-hidden="true" />
      Kulai District Boundary
      {t.builtIn && <span className="bt-tag">approx.</span>}
    </button>
  );
}

function BasemapSwitch() {
  let t = useStore((n) => n.basemap);
  useTileStatus();
  let e = BASEMAP_CHOICES.some((n) => n.id === t);
  let a = BASEMAPS[t];
  let r = !!a.tiles && !isTileSourceUsable(a.tileSource);
  let i = (n) => {
    if (
      n !== t &&
      (setState({
        basemap: n,
      }),
      BASEMAPS[n].tiles)
    ) {
      let o = BASEMAPS[n];
      for (let l of [
        tileSourceFor(o.tileSource),
        ...(o.tileOverlays ?? []).map((c) => tileSourceFor(c.source)),
      ]) {
        if (l.status.state === "blocked") {
          l.reset();
        }
      }
    }
  };
  return (
    <div className="basemap-switch glass" role="radiogroup" aria-label="Basemap">
      {BASEMAP_CHOICES.map((n) => {
        let o = n.id === t;
        let l = n.id === "offline" && r;
        return (
          <button
            key={n.id}
            type="button"
            role="radio"
            aria-checked={o}
            className={`${o ? "on" : ""}${o && r ? " failed" : ""}${l ? " auto" : ""}`}
            title={l ? "Shown automatically: the selected imagery could not load" : BASEMAPS[n.id].name}
            onClick={() => i(n.id)}
          >
            {n.label}
            {l && (
              <span className="auto-tag" aria-label="(in use automatically)">
                auto
              </span>
            )}
          </button>
        );
      })}
      {!e && (
        <span className="bm-other" title={a.name}>
          Other style
        </span>
      )}
    </div>
  );
}

function RoadSampleCard({ edge, lon, lat }) {
  // live speed of a clicked road is an on-demand request: not offered when traffic comes from scheduled files
  let r = useStore((l) => l.traffic.hasKey && l.traffic.status === "ok" && l.traffic.serverInfo?.onDemand !== false);
  let i = useStore((l) => l.roadSample);
  useEffect(() => {
    if (r) {
      sampleRoad(edge, lon, lat);
    }
  }, [edge, lon, lat, r]);
  if (!r) {
    return null;
  }
  let n = i && i.edge === edge ? i : null;
  let o = n?.retrievedAt
    ? new Date(n.retrievedAt).toLocaleTimeString("en-MY", {
        timeZone: "Asia/Kuala_Lumpur",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      })
    : "";
  return (
    <div className="road-sample" role="status">
      <div className="faint">TomTom nearest-road sample</div>
      {(!n || n.status === "loading") && <div>Asking TomTom…</div>}
      {n?.status === "error" && <div>Live speed unavailable: {n.message}</div>}
      {n?.status === "ok" && n.flow && (
        <>
          {n.match === "different" ? (
            <div>
              TomTom answered with a different road nearby, so its speed is not shown for this segment.
            </div>
          ) : (
            <>
              <div className="rs-v">
                {n.flow.roadClosure
                  ? "Road closed (TomTom)"
                  : `${Math.round(n.flow.currentSpeed)} km/h of ${Math.round(n.flow.freeFlowSpeed)} km/h free flow`}
              </div>
              <div>
                {!n.flow.roadClosure && n.flow.freeFlowSpeed > 0
                  ? `${CONGESTION_LABELS[congestionClass(n.flow.currentSpeed / n.flow.freeFlowSpeed)]}. `
                  : ""}
                Travel time on TomTom's segment {Math.round(n.flow.currentTravelTime)} s (free flow{" "}
                {Math.round(n.flow.freeFlowTravelTime)} s), confidence {n.flow.confidence.toFixed(2)}.
              </div>
              <div className="faint">
                {n.match === "same"
                  ? "Matched to this OSM segment."
                  : "Matched to this road, opposite direction."}
              </div>
            </>
          )}
          <div className="faint">
            Retrieved {o} (Malaysia time). One point's sample, not a complete road-network dataset. Traffic
            data © TomTom.
          </div>
        </>
      )}
    </div>
  );
}

function currentState() {
  return getState();
}

const ANIMATION_SPEEDS = [0.5, 1, 2, 4];

function AnimationControls({ variant }) {
  let [e, setE] = useState(null);
  let [r, setR] = useState("route");
  let [n, setN] = useState(false);
  let l = getMap(variant);
  useEffect(() => {
    if (l) {
      return l.onPlayback(setE);
    }
  }, [l]);
  let c = useResults((b) => b?.route.active?.status === "ok");
  let s = useStore((b) => b.layers.routes);
  let d = useStore((b) => b.analysisView);
  let h = useStore((b) => b.swipe);
  let u = useStore((b) => b.scenario.thresholdKm);
  let g = !!c && s && (variant === "route" || variant === "access" || variant === "gis");
  let p = (variant === "access" || variant === "gis") && d.startsWith("service") && !h;
  let x = r === "service" ? (p ? "service" : "route") : g ? "route" : "service";
  useEffect(() => {
    if (e?.kind && ((e.kind === "route" && !g) || (e.kind === "service" && !p))) {
      l?.stopPlayback();
    }
  }, [g, p, e?.kind, l]);
  if (!l || (!g && !p)) {
    return null;
  }
  let y = e?.kind === x;
  let m = y && !!e?.playing;
  let f = y ? e.progress : 0;
  let v = e?.speed ?? 1;
  if (n) {
    return (
      <div className="anim-player glass" role="group" aria-label="Animation controls">
        {g && p && (
          <AnimationKind
            value={x}
            onChange={(b) => {
              l.stopPlayback();
              setR(b);
            }}
          />
        )}
        <div className="anim-btns">
          <button
            type="button"
            className="btn sm icon"
            aria-label={m ? "Pause" : "Play"}
            title={m ? "Pause" : "Play"}
            onClick={() => {
              if (m) {
                return l.pause();
              }
              return l.play(x);
            }}
          >
            {m ? <LuPause size={15} /> : <LuPlay size={15} />}
          </button>
          <button
            type="button"
            className="btn sm icon"
            aria-label="Replay"
            title="Replay from the start"
            onClick={() => l.play(x, true)}
          >
            <LuRotateCcw size={15} />
          </button>
          <button
            type="button"
            className="btn sm icon"
            aria-label="Stop"
            title="Stop and show the full result"
            disabled={!y}
            onClick={() => l.stopPlayback()}
          >
            <LuSquare size={13} />
          </button>
          <input
            type="range"
            className="anim-seek"
            min={0}
            max={1}
            step={0.01}
            value={f}
            aria-label="Animation progress"
            disabled={!y}
            onChange={(b) => l.seek(Number(b.target.value))}
          />
          <select
            className="select anim-speed"
            aria-label="Animation speed"
            value={v}
            onChange={(b) => l.setPlaybackSpeed(Number(b.target.value))}
          >
            {ANIMATION_SPEEDS.map((b) => (
              <option key={b} value={b}>
                {b}×
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn sm ghost icon"
            aria-label="Hide animation controls"
            title="Hide"
            onClick={() => {
              l.stopPlayback();
              setN(false);
            }}
          >
            <LuX size={13} />
          </button>
        </div>
        <div className="anim-cap">
          {x === "route"
            ? "Vehicle symbol for illustration only; playback speed is not travel time."
            : y && e?.radiusM !== null && e?.radiusM !== undefined
              ? `Service area by network distance: ${(e.radiusM / 1000).toFixed(2)} of ${u} km`
              : `Grows the service area outward by network distance, 0 to ${u} km.`}
        </div>
      </div>
    );
  }
  return (
    <button
      type="button"
      className="anim-open glass"
      onClick={() => setN(true)}
      aria-label="Show animation controls"
    >
      <LuPlay size={13} />
      Animate
    </button>
  );
}

function AnimationKind({ value, onChange }) {
  return (
    <div className="seg anim-kind" role="radiogroup" aria-label="What to animate">
      {["route", "service"].map((a) => (
        <button
          key={a}
          type="button"
          role="radio"
          aria-checked={value === a}
          aria-pressed={value === a}
          onClick={() => onChange(a)}
        >
          {a === "route" ? "Route" : "Service area"}
        </button>
      ))}
    </div>
  );
}

function fmtLength(t) {
  if (t >= 1000) {
    return `${(t / 1000).toFixed(t >= 10000 ? 1 : 2)} km`;
  }
  return `${Math.round(t)} m`;
}

function MeasureHud({ tool, drawing }) {
  let a = useStore((i) => i.measure);
  useEffect(() => {
    let i = (n) => {
      let n_target = n.target;
      if (!(
        n_target &&
        (n_target.tagName === "INPUT" || n_target.tagName === "TEXTAREA" || n_target.isContentEditable)
      )) {
        if (n.key === "Escape") {
          setState({
            tool: "pan",
            drawing: null,
            measure: null,
          });
        } else if (n.key === "Backspace" && tool === "measure") {
          setState((l) => ({
            measure: l.measure && l.measure.length > 1 ? l.measure.slice(0, -1) : null,
          }));
        }
      }
    };
    window.addEventListener("keydown", i);
    return () => window.removeEventListener("keydown", i);
  }, [tool]);
  if (tool === "measure") {
    let i = a?.length ?? 0;
    return (
      <div className="map-tooltip-tool glass" role="status" aria-live="polite">
        <span>
          {i < 2 ? (
            `Click points on the map to measure (${i} placed).`
          ) : (
            <>
              Distance <b className="tnum">{fmtLength(polylineLength(a))}</b> over {i - 1} leg
              {i > 2 ? "s" : ""}. Straight-line, not along roads.
            </>
          )}
        </span>
        {i > 0 && (
          <button
            className="btn sm ghost"
            type="button"
            onClick={() =>
              setState({
                measure: null,
              })
            }
          >
            Clear
          </button>
        )}
        <button
          className="btn sm ghost"
          type="button"
          onClick={() =>
            setState({
              tool: "pan",
              measure: null,
            })
          }
        >
          Done
        </button>
      </div>
    );
  }
  let r = {
    "select-segments": "Click road segments to add or remove them from the selection.",
    point: "Click the map to place a disruption point; roads within the radius are selected.",
    area:
      drawing < 3
        ? `Click to add vertices (${drawing} placed). Three or more needed.`
        : "Double-click or click the first vertex to close the area.",
    "pick-origin": "Click the map to set the route origin.",
    "pick-destination": "Click the map to set the incident / destination.",
  };
  return (
    <div className="map-tooltip-tool glass" role="status">
      <span>{r[tool]}</span>
      <button
        className="btn sm ghost"
        type="button"
        onClick={() =>
          setState({
            tool: "pan",
            drawing: null,
          })
        }
      >
        Done
      </button>
    </div>
  );
}

function MapSearch({ variant }) {
  let [e, setE] = useState("");
  let [r, setR] = useState(false);
  let [n, setN] = useState(null);
  let [l, setL] = useState(null);
  let s = getData();
  let d = async () => {
    let p = e.trim();
    if (!(p.length < 3 || !s)) {
      setL("Searching OpenStreetMap…");
      setN(null);
      setR(true);
      try {
        let x = s.net.meta.bbox;
        let y = await searchPlaces(p, [x[0] - 0.3, x[1] - 0.3, x[2] + 0.3, x[3] + 0.3]);
        setN(y);
        setL(y.length ? null : `No place in Malaysia matches \u201C${p}\u201D in OpenStreetMap.`);
      } catch (error) {
        setL(error.message);
      }
    }
  };
  let h = (p) => {
    setState({
      inspect: {
        lon: p.lon,
        lat: p.lat,
        edge: null,
        facilityId: null,
        variant,
        label: p.name,
        detail: p.detail,
      },
    });
    getMap(variant)?.flyTo(p.lon, p.lat, 16);
    setR(false);
  };
  let u = useMemo(() => {
    if (!s || e.trim().length < 2) {
      return [];
    }
    let p = e.trim().toLowerCase();
    let x = s.facilities
      .filter((m) => m.name.toLowerCase().includes(p))
      .map((m) => ({
        kind: "Facility",
        label: m.name,
        id: m.id,
      }));
    let y = s.net.roadNames
      .filter((m) => m.toLowerCase().includes(p))
      .slice(0, 12)
      .map((m) => ({
        kind: "Road",
        label: m,
        id: m.toLowerCase(),
      }));
    return [...x, ...y].slice(0, 16);
  }, [e, s]);
  let g = (p) => {
    let x = getMap(variant);
    if (p.kind === "Facility") {
      let y = s.facilities.find((m) => m.id === p.id);
      setState({
        selectedFacility: y.id,
        inspect: {
          lon: y.lon,
          lat: y.lat,
          edge: null,
          facilityId: y.id,
          variant,
        },
      });
      x?.flyTo(y.lon, y.lat, 16);
    } else {
      let y = s.net.roadIndex.get(p.id) ?? [];
      setState({
        highlight: {
          edges: y,
          label: p.label,
        },
      });
      x?.fitEdges(y);
      toast(`${p.label}: ${y.length} network segment(s) highlighted`);
    }
    setR(false);
  };
  return (
    <div className="map-search">
      <div className="glass inp">
        <LuSearch size={15} aria-hidden="true" />
        <input
          value={e}
          placeholder="Search facility or road name"
          aria-label="Search facility or road name"
          onChange={(p) => {
            setE(p.target.value);
            setR(true);
            setN(null);
            setL(null);
          }}
          onFocus={() => setR(true)}
          onKeyDown={(p) => {
            if (p.key === "Enter") {
              if (u[0]) {
                g(u[0]);
              } else {
                d();
              }
            }
            if (p.key === "Escape") {
              setR(false);
            }
          }}
        />
        {e && (
          <button
            className="btn ghost icon"
            type="button"
            aria-label="Clear search"
            onClick={() => {
              setE("");
              setState({
                highlight: null,
              });
            }}
          >
            <LuX size={14} />
          </button>
        )}
      </div>
      {r && e.trim().length >= 2 && (
        <div className="glass search-res" role="listbox">
          {u.map((p) => (
            <button key={p.kind + p.id} type="button" onClick={() => g(p)}>
              {p.kind === "Facility" ? <LuMapPin size={14} /> : <LuRoute size={14} />}
              <span>{p.label}</span>
              <span className="kind">{p.kind}</span>
            </button>
          ))}
          {!u.length && !n && !l && (
            <div
              className="note"
              style={{
                padding: 8,
              }}
            >
              No facility or named road matches “{e}”.
            </div>
          )}
          {n?.map((p, x) => (
            <button key={`p${x}`} type="button" className="place" onClick={() => h(p)}>
              <LuMapPin size={14} />
              <span>
                <span>{p.name}</span>
                {p.detail && <span className="faint place-detail">{p.detail}</span>}
              </span>
              <span className="kind">Place</span>
            </button>
          ))}
          {l && (
            <div
              className="note"
              style={{
                padding: 8,
              }}
              role="status"
            >
              {l}
            </div>
          )}
          {e.trim().length >= 3 && !n && l === null && (
            <button
              type="button"
              className="find-places"
              onClick={() => {
                d();
              }}
            >
              <LuSearch size={14} />
              <span>Search places and addresses for “{e.trim()}”</span>
              <span className="kind">OpenStreetMap</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function CoordHud({ variant }) {
  let e = useStore((i) => i.cursor);
  if (!e) {
    return null;
  }
  let a = gridRef(e.lon, e.lat);
  let r = getMap(variant)?.getView().zoom;
  return (
    <div className="coord-hud map-coords" aria-hidden="true">
      <span>
        {e.lat.toFixed(5)}° N, {e.lon.toFixed(5)}° E
      </span>
      <span>
        <i>Grid</i>
        {a ?? "—"}
      </span>
      {r !== undefined && (
        <span>
          <i>Zoom</i>
          {r.toFixed(1)}
        </span>
      )}
    </div>
  );
}

function Swatch({ color, dash, w: height = 4 }) {
  return (
    <span
      className={`sw${dash ? " dash" : ""}`}
      style={{
        background: dash ? undefined : color,
        color,
        height,
      }}
    />
  );
}

function MapLegend({ variant }) {
  let e = useStore((D) => D.analysisView);
  let a = useStore((D) => D.swipe);
  let r = useStore((D) => D.settings);
  let i = useStore((D) => D.scenario.disruptions.some((L) => !L.reopened));
  let n = useStore((D) => D.basemap);
  useTileStatus();
  let o =
    BASEMAPS[n].tiles && !isTileSourceUsable(BASEMAPS[n].tileSource)
      ? BASEMAPS[FALLBACK_BASEMAP[n] ?? "navy-vector"]
      : BASEMAPS[n];
  let l = useStore((D) => D.traffic.speeds.size > 0 && D.layers.traffic);
  let c = useStore((D) => D.trafficRoute?.status === "ok" && D.trafficRoute.routes.length > 0);
  let s = useStore((D) => !!D.sources.llm.data);
  let d = useStore((D) => !!D.sources.historical.data);
  let h = useStore((D) => {
    if (D.boundary && D.layers.boundary) {
      return D.boundary;
    }
    return null;
  });
  let u = useStore((D) => D.traffic.speedsAt);
  let g = useStore((D) => D.traffic.speedsStale);
  let p = useStore((D) => D.traffic.incidents.length > 0 && D.layers.incidents);
  let y = useStore((D) => D.traffic.hasKey && D.layers.trafficTiles) && trafficTilesAvailable();
  let m = useStore((D) => D.traffic.speeds.size > 0);
  let f = useResults((D) => !!D?.route.active);
  let v = m && variant === "route" && f;
  let b = useResults((D) => !!D?.route.active);
  let j = useStore((D) => D.scenario.disruptions.some((L) => !L.reopened && L.source === "Live (TomTom)"));
  let N = useStore((D) => D.scenario.disruptions.some((L) => !L.reopened && L.source === "Simulated"));
  let S = useStore((D) =>
    D.scenario.disruptions.some(
      (L) =>
        !L.reopened &&
        L.status === "closed" &&
        (L.source === "Manually reported" || L.source === "Reported (LLM feed)"),
    ),
  );
  let E = useStore((D) => D.scenario.disruptions.some((L) => !L.reopened && L.status === "restricted"));
  let z = variant !== "overview" && (e.startsWith("service") || (a && variant === "access"));
  let Z = variant !== "overview" && e === "impact" && i;
  let kt = variant !== "overview" && e === "gap";
  let Pt = useStore((D) => D.facilityHeat) && variant === "access";
  return (
    <div className="map-legend glass show" aria-label="Map legend">
      {h && (
        <>
          <div className="legend-title">Study area</div>
          <div className="legend-row">
            <span className="sw boundary-sw" aria-hidden="true" />
            Kulai District Boundary
          </div>
          {h.builtIn && (
            <div className="legend-row faint">
              Approximate historical administrative boundary (GADM-derived, 2017), not official
            </div>
          )}
          {h.limitAnalysis && (
            <div className="legend-row faint">Roads outside: dimmed, still used for emergency routes</div>
          )}
        </>
      )}
      <div className="legend-title">Road network (OSM)</div>
      <div className="legend-row">
        <Swatch color={o.roads.major} w={4} />
        Motorway / trunk
      </div>
      <div className="legend-row">
        <Swatch color={o.roads.primary} w={3} />
        Primary / secondary
      </div>
      <div className="legend-row">
        <Swatch color={o.roads.local} w={2} />
        Local and service
      </div>
      {(r.allowPrivate || variant === "gis") && (
        <div className="legend-row">
          <Swatch color={o.private} dash />
          Private access{r.allowPrivate ? "" : " (not routed)"}
        </div>
      )}
      <div className="legend-title">Facilities</div>
      <div
        className="row wrap"
        style={{
          gap: "4px 10px",
        }}
      >
        {["hospital", "clinic", "police", "fire", "apm"].map((D) => (
          <span key={D} className="legend-row">
            <MarkerIcon cat={D} size={18} />
            <span
              style={{
                color: "var(--text-2)",
              }}
            >
              {CATEGORIES[D].label}
            </span>
          </span>
        ))}
      </div>
      {(i || (variant !== "overview" && b)) && <div className="legend-title">Scenario and routes</div>}
      {i && N && (
        <div className="legend-row">
          <Swatch color={COLORS.red} w={5} />
          Disrupted road, closed (simulated)
        </div>
      )}
      {i && S && (
        <div className="legend-row">
          <Swatch color={COLORS.red} w={5} />
          Closed road (reported, not verified)
        </div>
      )}
      {i && j && (
        <div className="legend-row">
          <Swatch color={COLORS.red} w={4} dash />
          Verified closure (live provider: TomTom)
        </div>
      )}
      {i && (
        <div className="legend-row">
          <span className="lg-tri" aria-hidden="true">
            !
          </span>
          Disruption location (red: closed, orange: restricted)
        </div>
      )}
      {E && (
        <div className="legend-row">
          <Swatch color={COLORS.restricted} dash />
          Restricted road
        </div>
      )}
      {variant !== "overview" && b && (
        <>
          <div className="legend-row">
            <Swatch color={COLORS.blue} w={4} />
            Original route (normal network)
          </div>
          <div className="legend-row">
            <Swatch color={COLORS.green} w={4} />
            Alternative route (avoids the disruption, or another choice)
          </div>
          {variant === "route" && (
            <div className="legend-row">
              <Swatch color="#8EA0B8" />
              Other route choices (click the time label to choose)
            </div>
          )}
        </>
      )}
      {(c || s || d) && <div className="legend-title">Other traffic sources</div>}
      {c && (
        <div className="legend-row">
          <Swatch color="#C9B8FF" dash />
          TomTom car route with traffic (not the dashboard's routing)
        </div>
      )}
      {s && (
        <div className="legend-row">
          <Swatch color="#B79CFF" dash />
          LLM feature layer (reported, unverified)
        </div>
      )}
      {d && (
        <div className="legend-row">
          <span
            className="lg-inc"
            style={{
              background: "#9AA8BC",
            }}
            aria-hidden="true"
          />
          Historical incidents (not live)
        </div>
      )}
      {(l || p || y) && <div className="legend-title">Live traffic (TomTom)</div>}
      {y && (
        <>
          <div className="legend-row">
            <span className="lg-ramp" aria-hidden="true">
              <i
                style={{
                  background: "#2EAB30",
                }}
              />
              <i
                style={{
                  background: "#F1BF40",
                }}
              />
              <i
                style={{
                  background: "#F18237",
                }}
              />
              <i
                style={{
                  background: "#E70704",
                }}
              />
            </span>
            Traffic layer (TomTom relative0): 75%+, 35 to 75%, 15 to 35%, under 15% of free-flow speed
          </div>
          <div className="legend-row">
            <Swatch color="#C1272D" dash />
            Road closed (traffic layer)
          </div>
          <div className="legend-row faint">No colour: no TomTom data, not free-flowing traffic</div>
        </>
      )}
      {v && (
        <div className="legend-row">
          <Swatch color={COLORS.cyan} w={4} />
          Route: traffic colours where live speeds exist
        </div>
      )}
      {l &&
        CONGESTION_LABELS.map((D, L) => (
          <div key={D} className="legend-row">
            <Swatch color={CONGESTION_COLORS[L]} w={4} />
            {D}
          </div>
        ))}
      {l && u && (
        <div className="legend-row faint">
          Speeds fetched{" "}
          {new Date(u).toLocaleTimeString("en-MY", {
            timeZone: "Asia/Kuala_Lumpur",
            hour: "2-digit",
            minute: "2-digit",
            hour12: false,
          })}
          {g ? " (stale: not used for ETAs)" : ""}; other roads: no live data
        </div>
      )}
      {p && (
        <>
          <div className="legend-row">
            <span
              className="lg-inc"
              style={{
                background: INCIDENT_COLORS[3],
              }}
              aria-hidden="true"
            >
              !
            </span>
            Incident (colour: delay minor, moderate, major)
          </div>
          <div className="legend-row">
            <span
              className="lg-inc"
              style={{
                background: INCIDENT_COLORS[4],
              }}
              aria-hidden="true"
            >
              ×
            </span>
            Road closed (live)
          </div>
        </>
      )}
      {z && (
        <>
          <div className="legend-title">Network service area</div>
          {SERVICE_BAND_LABELS.map((D, L) => (
            <div key={D} className="legend-row">
              <Swatch color={SERVICE_BAND_COLORS[L]} />
              {D} along roads
            </div>
          ))}
        </>
      )}
      {kt && (
        <>
          <div className="legend-title">Service gaps</div>
          {GAP_LABELS.map((D, L) => (
            <div key={D} className="legend-row">
              <Swatch color={GAP_COLORS[L]} dash={L >= 2} />
              {D}
            </div>
          ))}
        </>
      )}
      {Pt && (
        <>
          <div className="legend-title">Visual heatmap</div>
          <div className="legend-row">
            <span
              className="heat-ramp"
              aria-hidden="true"
              style={{
                marginRight: 8,
                width: 30,
              }}
            />
            Facility locations, smoothed (display only)
          </div>
        </>
      )}
      {Z && (
        <>
          <div className="legend-title">Accessibility impact</div>
          {IMPACT_LABELS.map((D, L) => (
            <div key={D} className="legend-row">
              <Swatch color={IMPACT_COLORS[L]} dash={L === 3} />
              {D}
            </div>
          ))}
        </>
      )}
    </div>
  );
}

function accessStatusText(t, disruptions) {
  if (t === null) {
    return "Unknown (not snapped to the network)";
  }
  let a = disruptions.filter((i) => !i.reopened && !i.statusUnknown);
  let r = a.find((i) => expandEdges(i.edges).includes(t));
  if (r) {
    if (r.status === "closed") {
      return "Access road closed by a disruption";
    }
    return "Access road restricted (reduced speed)";
  }
  if (a.length) {
    return "Access road open (other roads disrupted)";
  }
  return "Access road open (no disruption applied)";
}

function FeatureInspector({ variant }) {
  let e = useStore((p) => p.inspect);
  let a = useStore((p) => p.draftType);
  let r = useStore((p) => p.scenario);
  let i = useResults((p) => p?.base ?? null);
  let n = useResults((p) => p?.facLoc ?? null);
  let o = useStore((p) => p.traffic.speeds);
  let l = useStore((p) => p.traffic.speedsStale);
  let c = getEngine();
  let s = getData();
  if (!e || !c || !s) {
    return null;
  }
  let d = () =>
    setState({
      inspect: null,
    });
  if (e.facilityId) {
    let p = s.facilities.find((y) => y.id === e.facilityId);
    let x = n?.get(p.id);
    return (
      <div className="inspector glass" role="dialog" aria-label={`Facility: ${p.name}`}>
        <div
          className="row"
          style={{
            alignItems: "flex-start",
          }}
        >
          <span
            style={{
              color: CATEGORIES[p.category].color,
              marginTop: 2,
            }}
          >
            <CategoryGlyph cat={p.category} size={18} />
          </span>
          <div className="grow">
            <h4>{p.name}</h4>
            <div className="faint">
              {CATEGORIES[p.category].label} (KML folder “{p.folder}”)
            </div>
          </div>
          <button className="btn ghost icon" type="button" aria-label="Close" onClick={d}>
            <LuX size={14} />
          </button>
        </div>
        <dl
          className="kv"
          style={{
            marginTop: 10,
          }}
        >
          <dt>Coordinates (KML)</dt>
          <dd>
            {p.lat.toFixed(7)}, {p.lon.toFixed(7)}
          </dd>
          <dt>Contact</dt>
          <dd className="faint">Not in source data</dd>
          <dt>Source</dt>
          <dd>EMERGENCY SERVICE.kml</dd>
          <dt>Study area</dt>
          <dd>
            {facilityInArea(p) ? "Inside" : "Outside"} the {BOUNDARY_NOTE}
          </dd>
          <dt>Network access point</dt>
          <dd>{x ? `${fmtDist(x.snapDistance)} away` : "not snapped"}</dd>
          <dt>Access road</dt>
          <dd>{x ? c.edgeLabel(x.edge) : "—"}</dd>
          <dt>Access under scenario</dt>
          <dd>{accessStatusText(x?.edge ?? null, r.disruptions)}</dd>
        </dl>
        <div className="acts">
          <button
            className="btn sm cyan"
            type="button"
            onClick={() => {
              setState((y) => ({
                route: {
                  ...y.route,
                  originMode: "facility",
                  originFacilityId: p.id,
                },
                inspect: null,
              }));
              goToSection("road-simulation");
            }}
          >
            Route from here
          </button>
          <button
            className="btn sm"
            type="button"
            onClick={() => {
              setState({
                accessFacility: p.id,
                analysisView: "service-baseline",
                inspect: null,
              });
              goToSection("accessibility");
            }}
          >
            Service area
          </button>
          <button
            className="btn sm ghost"
            type="button"
            onClick={() => getMap(variant)?.flyTo(p.lon, p.lat, 17)}
          >
            Zoom
          </button>
        </div>
      </div>
    );
  }
  let h = () => {
    setState((p) => ({
      route: {
        ...p.route,
        destPoint: [e.lon, e.lat],
      },
      inspect: null,
    }));
    if (variant !== "route") {
      toast("Incident location set. Open Road Simulation to see the response route.", "ok");
    }
  };
  let u = () => {
    setState((p) => ({
      route: {
        ...p.route,
        originMode: "point",
        originPoint: [e.lon, e.lat],
      },
      inspect: null,
    }));
    if (variant !== "route") {
      goToSection("road-simulation");
    }
  };
  let g = () => {
    setState((p) => ({
      route: {
        ...p.route,
        destPoint: [e.lon, e.lat],
        option: 0,
      },
      inspect: null,
    }));
    if (variant !== "route") {
      goToSection("road-simulation");
    }
  };
  if (e.edge !== null) {
    let p = e.edge;
    let x = c.net;
    let y = x.ways[x.eWay[p]];
    let m = x.eFlags[p];
    let f = i ? i.allowed[p] === 1 : true;
    let v = r.disruptions.find((S) => S.edges.includes(p));
    let b = i ? i.speedKmh[p] : 0;
    let j = o.get(p);
    let N = (S) => {
      addDisruption({
        type: a,
        mode: "segments",
        edges: [p],
        status: S,
        condition: S === "closed" ? "complete" : "reduced",
        speedFactor: getState().draftSpeedFactor,
        reopened: false,
        label: c.edgeLabel(p),
        source: "Simulated",
      });
      setState({
        inspect: null,
      });
      toast(`${S === "closed" ? "Closed" : "Restricted"}: ${c.edgeLabel(p)} (simulated)`, "ok");
    };
    return (
      <div className="inspector glass" role="dialog" aria-label={`Road segment: ${c.edgeLabel(p)}`}>
        <div
          className="row"
          style={{
            alignItems: "flex-start",
          }}
        >
          <LuRoute
            size={18}
            style={{
              color: "var(--cyan)",
              marginTop: 2,
            }}
          />
          <div className="grow">
            <h4>{c.edgeLabel(p)}</h4>
            <div className="faint">
              highway={y.highway}
              {y.ref ? `, ref ${y.ref}` : ""}
            </div>
          </div>
          <button className="btn ghost icon" type="button" aria-label="Close" onClick={d}>
            <LuX size={14} />
          </button>
        </div>
        {m & 64 ? (
          <div
            className="badge cyan"
            style={{
              marginTop: 8,
            }}
          >
            Linked road, other district (uploaded OSM export)
          </div>
        ) : null}
        <dl
          className="kv"
          style={{
            marginTop: 10,
          }}
        >
          <dt>OSM way</dt>
          <dd>
            <a href={`https://www.openstreetmap.org/way/${y.osmId}`} target="_blank" rel="noreferrer">
              way/{y.osmId}
            </a>
          </dd>
          <dt>Segment length</dt>
          <dd>{fmtDist(x.eLen[p])}</dd>
          <dt>Direction</dt>
          <dd>{m & 1 ? "One-way" : "Two-way"}</dd>
          <dt>Speed used</dt>
          <dd>{b ? `${Math.round(b)} km/h (${y.maxspeed ? "OSM maxspeed" : "assumption"})` : "—"}</dd>
          {j && (
            <>
              <dt>Live speed (TomTom)</dt>
              <dd>
                {j.kmh === 0
                  ? "road closed"
                  : `${Math.round(j.kmh)} km/h of ${Math.round(j.freeFlow)} free-flow: ${j.freeFlow > 0 ? CONGESTION_LABELS[congestionClass(j.kmh / j.freeFlow)] : "class unknown"}`}
                , confidence {j.confidence.toFixed(2)}
                {l ? " (stale: not used for ETAs)" : ""}
              </dd>
            </>
          )}
          {y.accessRaw && (
            <>
              <dt>Access</dt>
              <dd>{y.accessRaw}</dd>
            </>
          )}
          {(m & 6) > 0 && (
            <>
              <dt>Structure</dt>
              <dd>
                {m & 2 ? "Bridge" : "Tunnel"} (layer {y.layer})
              </dd>
            </>
          )}
          <dt>Routable now</dt>
          <dd>{f ? "Yes" : m & 8 ? "No (private access off)" : m & 16 ? "No (tracks off)" : "No"}</dd>
          {v && (
            <>
              <dt>Scenario</dt>
              <dd>
                {v.reopened
                  ? "Reopened"
                  : v.status === "closed"
                    ? "Closed (simulated)"
                    : "Restricted (simulated)"}
              </dd>
            </>
          )}
        </dl>
        <RoadSampleCard edge={p} lon={e.lon} lat={e.lat} />
        <div className="acts">
          {f && !v && (
            <button className="btn sm primary" type="button" onClick={() => N("closed")}>
              Close segment
            </button>
          )}
          {f && !v && (
            <button className="btn sm" type="button" onClick={() => N("restricted")}>
              Restrict
            </button>
          )}
          <button className="btn sm cyan" type="button" onClick={h}>
            Set incident here
          </button>
          <button className="btn sm ghost" type="button" onClick={u}>
            <LuNavigation size={12} />
            Route from here
          </button>
        </div>
        <NearestHelpBlock lon={e.lon} lat={e.lat} label={c.edgeLabel(p)} onDone={d} />
      </div>
    );
  }
  return (
    <div
      className="inspector glass"
      role="dialog"
      aria-label={e.label ? `Place: ${e.label}` : "Map location"}
    >
      <div
        className="row"
        style={{
          alignItems: "flex-start",
        }}
      >
        {e.label ? (
          <LuMapPin
            size={16}
            style={{
              color: "var(--cyan)",
              marginTop: 2,
            }}
          />
        ) : (
          <LuInfo
            size={16}
            style={{
              color: "var(--text-3)",
            }}
          />
        )}
        <div className="grow">
          {e.label && <h4>{e.label}</h4>}
          {e.detail && <div className="faint">{e.detail}</div>}
          <div className={e.label ? "faint num" : "num"}>
            {e.lat.toFixed(6)}° N, {e.lon.toFixed(6)}° E
          </div>
        </div>
        <button className="btn ghost icon" type="button" aria-label="Close" onClick={d}>
          <LuX size={14} />
        </button>
      </div>
      {!e.label && (
        <div
          className="note"
          style={{
            marginTop: 6,
          }}
        >
          No road segment under the cursor. Locations are snapped to the nearest routable road.
        </div>
      )}
      <div className="acts">
        <button className="btn sm cyan" type="button" onClick={g}>
          <LuNavigation size={12} />
          Directions to here
        </button>
        <button className="btn sm ghost" type="button" onClick={u}>
          Route from here
        </button>
        {!e.label && (
          <button className="btn sm ghost" type="button" onClick={h}>
            Set incident here
          </button>
        )}
      </div>
      <NearestHelpBlock lon={e.lon} lat={e.lat} label={e.label ?? "Selected place"} onDone={d} />
    </div>
  );
}
