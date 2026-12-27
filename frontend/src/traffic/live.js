import { pointInPolygon } from "../geo/geometry.js";
import { refreshTrafficTiles, setTomtomKey, useServerTiles } from "../map/tiles.js";
import { isStale, matchLineToEdges, speedSamplePoints } from "../network/traffic.js";
import { getData, getEngine, getResults } from "../state/analysis.js";
import { newId } from "../state/scenario.js";
import { expandEdges, getState, setState, subscribe, toast } from "../state/store.js";
import {
  detectServer,
  serverFlow,
  serverIncidents,
  serverRoute,
  serverSource,
  serverSpeeds,
} from "./server.js";
import { TrafficError, fetchFlow, fetchIncidents, fetchRoute, storeKey } from "./tomtom.js";

let browserKey = "";

let incidentsTimer = 0;

let speedsTimer = 0;

let staleTimer = 0;

let speedsAbort = null;

let keyRejected = false;

let serverMode = false;

let serverPollTimer = 0;

let collector = null;

let lastSpeedsAt = "";

const trafficEnabled = () => {
  if (serverMode) {
    return getState().traffic.hasKey;
  }
  return !!browserKey;
};

const insideServerArea = (lon, lat) => {
  let a = getState().traffic.serverInfo?.bbox;
  return !a || (lon >= a[0] && lon <= a[2] && lat >= a[1] && lat <= a[3]);
};

export const INCIDENT_INTERVAL_MS = 300 * 1000;

export const SPEED_MAX_AGE_MS = 900 * 1000;

const STALE_GRACE_MS = 60 * 1000;

export const LIVE_SHARE = 0.5;

const LIVE_ETA_RULE = `\u201CLive ETA\u201D means at least ${LIVE_SHARE * 100}% of the route length has a TomTom live speed fetched in the last ${SPEED_MAX_AGE_MS / 60000} minutes. Otherwise the ETA is estimated from OSM maxspeed or the documented road-class speed (modelled).`;

const BACKOFF_START_MS = 60 * 1000;

const BACKOFF_MAX_MS = 1800 * 1000;

const MAX_QUOTA_HITS = 3;

export const getCollector = () => collector;

export const incidentsInterval = () => {
  if (collector) {
    return (collector.incidentsIntervalSeconds ?? 300) * 1000;
  }
  return INCIDENT_INTERVAL_MS;
};

export const speedsInterval = () => {
  if (collector) {
    return (collector.flowIntervalSeconds ?? 300) * 1000;
  }
  return SPEED_MAX_AGE_MS;
};

export const refreshInterval = () => {
  if (collector) {
    return collector.dashboardRefreshSeconds * 1000;
  }
  return INCIDENT_INTERVAL_MS;
};

const staleGrace = () => {
  if (collector) {
    return 120 * 1000 + collector.dashboardRefreshSeconds * 1000;
  }
  return STALE_GRACE_MS;
};

export function liveEtaRule() {
  if (collector) {
    return `\u201CLive ETA\u201D means at least ${LIVE_SHARE * 100}% of the route length has a TomTom live speed collected by the server in its last run (every ${Math.max(1, Math.round(speedsInterval() / 60000))} minute${Math.max(1, Math.round(speedsInterval() / 60000)) === 1 ? "" : "s"}). Otherwise the ETA is estimated from OSM maxspeed or the documented road-class speed (modelled).`;
  }
  return LIVE_ETA_RULE;
}

function isOld(t, e) {
  return isStale(t, e, staleGrace());
}

function updateStaleFlags() {
  let traffic = getState().traffic;
  let incidentsStale = isOld(traffic.incidentsAt, incidentsInterval());
  let speedsStale = isOld(traffic.speedsAt, speedsInterval());
  if (incidentsStale !== traffic.incidentsStale || speedsStale !== traffic.speedsStale) {
    setTraffic({
      incidentsStale,
      speedsStale,
    });
  }
}

export function retryWaitUntil() {
  let retryAt = getState().traffic.retryAt;
  if (retryAt && Date.parse(retryAt) > Date.now()) {
    return retryAt;
  }
  return null;
}

function onQuota(t) {
  let quotaHits = getState().traffic.quotaHits + 1;
  let r = t.retryAfterMs ?? Math.min(BACKOFF_MAX_MS, BACKOFF_START_MS * 2 ** (quotaHits - 1));
  let retryAt = new Date(Date.now() + r).toISOString();
  let n = quotaHits >= MAX_QUOTA_HITS;
  if (n) {
    setAutoRefresh(false);
    setAutoSpeeds(false);
  }
  let message = `${t.message} ${t.retryAfterMs !== null ? "TomTom asked to wait" : "Waiting"} until ${clockTime(retryAt)} before the next request${n ? `; automatic refresh switched off after ${quotaHits} refusals in a row` : ""}.`;
  setTraffic({
    status: "error",
    message,
    retryAt,
    quotaHits,
  });
  setState({
    feed: {
      status: "error",
      message: `TomTom Traffic: ${message}`,
      lastChecked: nowIsoTraffic(),
    },
  });
  toast(message, "warn");
}

function canRequest(t) {
  let e = retryWaitUntil();
  if (e) {
    if (!t) {
      toast(`TomTom rate limit: next request allowed at ${clockTime(e)}.`, "warn");
    }
    return false;
  }
  return true;
}

const nowIsoTraffic = () => new Date().toISOString();

const clockTime = (t) =>
  new Date(t).toLocaleTimeString("en-MY", {
    timeZone: "Asia/Kuala_Lumpur",
    hour: "2-digit",
    minute: "2-digit",
  });

function setTraffic(t) {
  setState((e) => ({
    traffic: {
      ...e.traffic,
      ...t,
    },
  }));
}

function incidentBox() {
  let t = getData()?.net.meta.bbox ?? [103.28, 1.51, 103.8, 1.81];
  return [t[0] - 0.03, t[1] - 0.03, t[2] + 0.03, t[3] + 0.03];
}

export async function startTraffic() {
  let serverInfo = await detectServer();
  if (serverInfo) {
    setTraffic({
      serverInfo,
    });
  }
  if (serverInfo?.configured) {
    serverMode = true;
    useServerTiles(serverInfo.tiles !== false, serverInfo.bbox);
    setTraffic({
      server: true,
      hasKey: true,
      message: "Server key configured; checking with TomTom…",
    });
    if (serverInfo.collector) {
      collector = serverInfo.collector;
      setTraffic({
        autoSpeeds: true,
        message: serverInfo.staticFiles
          ? "Live traffic collected on a schedule by GitHub Actions (about every 20 minutes)"
          : "Live traffic collected by the server in the background",
      });
    }
    refreshIncidents(true);
    if (collector) {
      loadServerSpeeds(true);
    }
  } else {
    storeKey("", false);
    setTraffic({
      message: serverInfo
        ? "Live traffic is not set up on the dashboard server (no TomTom key there)."
        : "Live traffic runs through the dashboard server; this copy has none.",
    });
  }
  setAutoRefresh(getState().traffic.autoRefresh);
  if (collector) {
    setAutoSpeeds(true);
  }
  clearInterval(staleTimer);
  staleTimer = window.setInterval(updateStaleFlags, 20000);
  clearInterval(serverPollTimer);
  serverPollTimer = window.setInterval(() => {
    if (getState().traffic.hasKey && !document.hidden) {
      refreshTrafficTiles();
    }
  }, 30000);
  refreshTrafficTiles();
  let boundary = getState().boundary;
  subscribe(() => {
    let a = getState();
    if (a.boundary !== boundary) {
      boundary = a.boundary;
      refilterIncidents();
    }
  });
}

function incidentInStudyArea(t) {
  let boundary = getState().boundary;
  if (!boundary || !boundary.limitAnalysis) {
    return true;
  }
  return (t.geometry.type === "Point" ? [t.geometry.coordinates] : t.geometry.coordinates).some(([r, i]) =>
    boundary.polygons.some((n) => pointInPolygon(r, i, n)),
  );
}

function refilterIncidents() {
  let traffic = getState().traffic;
  if (!traffic.incidentsAll.length && !traffic.incidents.length) {
    return;
  }
  let incidents = traffic.incidentsAll.filter(incidentInStudyArea);
  setTraffic({
    incidents,
  });
  applyIncidentClosures();
}

export async function connectTraffic(t) {
  browserKey = t.trim();
  keyRejected = false;
  setTomtomKey(browserKey);
  setTraffic({
    hasKey: !!browserKey,
  });
  if (browserKey) {
    await refreshIncidents();
  }
}

export function disconnectTraffic() {
  browserKey = "";
  setTomtomKey("");
  if (serverMode) {
    useServerTiles(false, null);
  } else {
    storeKey("", false);
  }
  speedsAbort?.abort();
  replaceLiveDisruptions([]);
  setState((t) => ({
    traffic: {
      ...t.traffic,
      hasKey: false,
      status: "off",
      message: serverMode ? "Live traffic turned off" : "Live traffic not connected",
      incidents: [],
      incidentsAll: [],
      incidentEdges: {},
      incidentsAt: null,
      speeds: new Map(),
      speedsAt: null,
      samples: {
        requested: 0,
        matched: 0,
        closures: 0,
      },
      incidentsStale: false,
      speedsStale: false,
      retryAt: null,
      quotaHits: 0,
    },
    feed: {
      status: "not-connected",
      message: "Live road closure feed not connected.",
      lastChecked: null,
    },
    trafficBusy: null,
    roadSample: null,
    trafficRoute: null,
  }));
}

export function setAutoRefresh(autoRefresh) {
  setTraffic({
    autoRefresh,
  });
  clearInterval(incidentsTimer);
  if (autoRefresh) {
    incidentsTimer = window.setInterval(() => {
      if (
        trafficEnabled() &&
        !keyRejected &&
        !document.hidden &&
        (collector || getState().traffic.incidentsAt) &&
        !retryWaitUntil()
      ) {
        refreshIncidents(true);
      }
    }, refreshInterval());
  }
}

export function setAutoSpeeds(autoSpeeds) {
  setTraffic({
    autoSpeeds,
  });
  clearInterval(speedsTimer);
  if (autoSpeeds && collector) {
    speedsTimer = window.setInterval(() => {
      if (trafficEnabled() && !document.hidden) {
        loadServerSpeeds(true);
      }
    }, refreshInterval());
  } else if (autoSpeeds) {
    speedsTimer = window.setInterval(() => {
      let traffic = getState().traffic;
      if (
        trafficEnabled() &&
        !keyRejected &&
        !document.hidden &&
        traffic.speedsAt &&
        !retryWaitUntil() &&
        !getState().trafficBusy
      ) {
        fetchLiveSpeeds(traffic.speedBudget, true);
      }
    }, SPEED_MAX_AGE_MS);
  }
}

export function setApplyTraffic(apply) {
  setTraffic({
    apply,
  });
  applyIncidentClosures();
}

function onTrafficError(t) {
  let e = t;
  if (e.name === "AbortError") {
    return;
  }
  if (t instanceof TrafficError && t.kind === "quota") {
    onQuota(t);
    return;
  }
  if (t instanceof TrafficError && t.kind === "key") {
    keyRejected = true;
    if (!serverMode) {
      setTomtomKey("");
    }
  }
  let e_message = e.message;
  let r = getState().traffic.status === "error" && getState().traffic.message === e_message;
  setTraffic({
    status: "error",
    message: e_message,
  });
  setState({
    feed: {
      status: "error",
      message: `TomTom Traffic: ${e_message}`,
      lastChecked: nowIsoTraffic(),
    },
  });
  if (!r) {
    toast(e_message, "warn");
  }
}

export async function refreshIncidents(t = false) {
  let e = getEngine();
  if (!(!trafficEnabled() || !e || !canRequest(t))) {
    setState({
      trafficBusy: collector
        ? "Loading the incidents the server collected…"
        : "Fetching live incidents from TomTom…",
    });
    try {
      let a = serverMode
        ? await serverIncidents()
        : {
            incidents: await fetchIncidents(browserKey, incidentBox()),
            retrievedAt: nowIsoTraffic(),
          };
      let incidentsAll = a.incidents;
      let i = getResults()?.base;
      let incidentEdges = {};
      for (let d of incidentsAll) {
        let h = [];
        if (d.geometry.type === "LineString") {
          h = matchLineToEdges(e, d.geometry.coordinates, {
            directed: true,
          });
        } else if (i) {
          h = e.edgesNearPoint(i, d.geometry.coordinates[0], d.geometry.coordinates[1], 20);
        }
        incidentEdges[d.id] = h;
      }
      let o = a.retrievedAt;
      let incidents = incidentsAll.filter(incidentInStudyArea);
      let c = incidents.filter((d) => d.category === 8);
      let s = incidents.length === 0;
      setTraffic({
        status: "ok",
        incidents,
        incidentsAll,
        incidentEdges,
        incidentsAt: o,
        incidentsStale: isOld(o, incidentsInterval()),
        retryAt: null,
        quotaHits: 0,
        message: s
          ? "No incidents reported by TomTom (not proof that there are none)"
          : `${incidents.length} live incident${incidents.length === 1 ? "" : "s"}, ${c.length} road closure${c.length === 1 ? "" : "s"}`,
      });
      setState({
        feed: {
          status: "connected",
          message: `TomTom Traffic${serverMode ? (getState().traffic.serverInfo?.staticFiles ? " (collected by GitHub Actions)" : " (via the dashboard server)") : ""}: ${incidents.length} incident(s) reported, ${c.length} road closure(s)`,
          lastChecked: o,
        },
      });
      applyIncidentClosures();
      if (!t) {
        toast(
          s
            ? `TomTom reported no incidents at ${clockTime(o)} (this does not prove there are none).`
            : `Live traffic: ${incidents.length} incident(s) from TomTom at ${clockTime(o)}; ${c.length} road closure(s).`,
          "ok",
        );
      }
    } catch (error) {
      onTrafficError(error);
    } finally {
      setState({
        trafficBusy: null,
      });
    }
  }
}

function applyIncidentClosures() {
  let traffic = getState().traffic;
  let a = getEngine();
  if (!a) {
    return;
  }
  let r = [];
  if (traffic.apply) {
    for (let n of traffic.incidents) {
      if (n.category !== 8) {
        continue;
      }
      let o = traffic.incidentEdges[n.id] ?? [];
      if (!o.length) {
        continue;
      }
      let l = [n.roadNumbers.join("/"), n.from && n.to ? `${n.from} to ${n.to}` : n.from || n.to]
        .filter(Boolean)
        .join(" ");
      r.push({
        type: "Other Emergency Hazards",
        mode: "import",
        edges: o,
        status: "closed",
        speedFactor: 0.3,
        reopened: false,
        label: l || a.edgeLabel(o[0]),
        source: "Live (TomTom)",
        sourceDetail: `TomTom incident ${n.id}: ${n.categoryLabel}${n.description ? `, ${n.description}` : ""}; fetched ${traffic.incidentsAt ? clockTime(traffic.incidentsAt) : ""}`,
      });
    }
    let i = [...traffic.speeds.entries()].filter(([, n]) => n.kmh === 0).map(([n]) => n);
    if (i.length) {
      r.push({
        type: "Other Emergency Hazards",
        mode: "import",
        edges: i,
        status: "closed",
        speedFactor: 0.3,
        reopened: false,
        label: `${a.edgeLabel(i[0])}${i.length > 1 ? ` and ${i.length - 1} more segment(s)` : ""}`,
        source: "Live (TomTom)",
        sourceDetail: `TomTom flow data marks the road closed; fetched ${traffic.speedsAt ? clockTime(traffic.speedsAt) : ""}`,
      });
    }
  }
  replaceLiveDisruptions(r);
}

function replaceLiveDisruptions(t) {
  let e = nowIsoTraffic();
  setState((a) => {
    let r = a.scenario.disruptions.filter((n) => n.source !== "Live (TomTom)");
    if (!(a.scenario.disruptions.length - r.length) && !t.length) {
      return {};
    }
    return {
      scenario: {
        ...a.scenario,
        disruptions: [
          ...r,
          ...t.map((n) => ({
            ...n,
            id: newId(),
            createdAt: e,
            updatedAt: e,
          })),
        ],
        updatedAt: e,
      },
    };
  });
}

export async function fetchLiveSpeeds(speedBudget, e = false) {
  if (collector) {
    return loadServerSpeeds(e);
  }
  let a = getEngine();
  if (!trafficEnabled() || !a || !canRequest(e)) {
    return;
  }
  setTraffic({
    speedBudget,
  });
  speedsAbort?.abort();
  let abortController = new AbortController();
  speedsAbort = abortController;
  let i = speedSamplePoints(a).filter((m) => !serverMode || insideServerArea(m.lon, m.lat));
  let map = new Map();
  let set = new Set();
  let requested = 0;
  let c = 0;
  let s = 0;
  let d = 0;
  let h = {
    err: null,
  };
  let u = () => {
    while (d < i.length && (map.has(i[d].edge) || set.has(i[d].edge))) {
      d++;
    }
    if (d < i.length) {
      return i[d++];
    }
    return null;
  };
  let g = async () => {
    while (!h.err && !abortController.signal.aborted && requested < speedBudget) {
      let m = u();
      if (!m) {
        return;
      }
      set.add(m.edge);
      requested++;
      setState({
        trafficBusy: `Live speeds from TomTom: ${requested} of up to ${speedBudget} requests`,
      });
      try {
        let f = serverMode
          ? await serverFlow(m.lat, m.lon, abortController.signal)
          : await fetchFlow(browserKey, m.lat, m.lon, abortController.signal);
        let v =
          f.coordinates.length >= 2
            ? matchLineToEdges(a, f.coordinates, {
                directed: true,
              })
            : [];
        if (v.length) {
          c++;
        }
        if (f.roadClosure) {
          s++;
        }
        let b = f.roadClosure ? 0 : f.currentSpeed;
        if (Number.isFinite(b)) {
          for (let j of v) {
            map.set(j, {
              kmh: b,
              freeFlow: f.freeFlowSpeed,
              confidence: f.confidence,
            });
          }
        }
      } catch (error) {
        if (error.name === "AbortError") {
          return;
        }
        if (error instanceof TrafficError && error.kind !== "http" && error.kind !== "data") {
          h.err = error;
          return;
        }
      }
    }
  };
  await Promise.all([g(), g(), g(), g()]);
  setState({
    trafficBusy: null,
  });
  if (abortController.signal.aborted) {
    return;
  }
  let h_err = h.err;
  if (h_err && !map.size) {
    onTrafficError(h_err);
    return;
  }
  let speedsAt = nowIsoTraffic();
  setTraffic({
    speeds: map,
    speedsAt,
    speedsStale: false,
    samples: {
      requested,
      matched: c,
      closures: s,
    },
    status: "ok",
    ...(h_err
      ? {}
      : {
          retryAt: null,
          quotaHits: 0,
        }),
  });
  applyIncidentClosures();
  if (h_err instanceof TrafficError && h_err.kind === "quota") {
    onQuota(h_err);
  }
  let y = 0;
  for (let m of map.keys()) {
    y += a.net.eLen[m] / 1000;
  }
  if (!e || h_err) {
    toast(
      `Live speeds from TomTom on ${y.toFixed(1)} km of road (${requested} requests, ${c} matched to OSM roads).${h_err ? ` Stopped early: ${h_err.message}` : ""}`,
      h_err ? "warn" : "ok",
    );
  }
}

export async function loadServerSpeeds(t = false) {
  let e = getEngine();
  if (!(!collector || !trafficEnabled() || !e)) {
    try {
      let a = await serverSpeeds();
      if (a.retrievedAt === lastSpeedsAt && getState().traffic.speedsAt) {
        updateStaleFlags();
        return;
      }
      lastSpeedsAt = a.retrievedAt;
      let speeds = new Map();
      let i = 0;
      let n = 0;
      for (let l of a.segments) {
        let c =
          l.coordinates.length >= 2
            ? matchLineToEdges(e, l.coordinates, {
                directed: true,
              })
            : [];
        if (c.length) {
          i++;
        }
        if (l.roadClosure) {
          n++;
        }
        let s = l.roadClosure ? 0 : l.currentSpeed;
        if (Number.isFinite(s)) {
          for (let d of c) {
            speeds.set(d, {
              kmh: s,
              freeFlow: l.freeFlowSpeed,
              confidence: l.confidence,
            });
          }
        }
      }
      let speedsStale = isOld(a.retrievedAt, speedsInterval());
      setTraffic({
        speeds,
        speedsAt: a.retrievedAt,
        speedsStale,
        samples: {
          requested: a.segments.length,
          matched: i,
          closures: n,
        },
        ...(getState().traffic.status === "off"
          ? {
              status: "ok",
            }
          : {}),
      });
      applyIncidentClosures();
      if (!t) {
        toast(
          `Live speeds collected by the server at ${clockTime(a.retrievedAt)}: ${a.segments.length} monitoring point(s), ${i} matched to OSM roads.`,
          "ok",
        );
      }
    } catch (error) {
      if (error.name === "AbortError") {
        return;
      }
      if (!t) {
        toast(error.message, "warn");
      }
    }
  }
}

export function cancelTraffic() {
  speedsAbort?.abort();
  setState({
    trafficBusy: null,
  });
}

export function liveSpeedMap() {
  let traffic = getState().traffic;
  if (!traffic.apply || !traffic.speeds.size || traffic.speedsStale) {
    return;
  }
  let map = new Map();
  for (let [a, r] of traffic.speeds) {
    if (r.kmh > 0) {
      map.set(a, r.kmh);
    }
  }
  return map;
}

let roadSampleAbort = null;

export async function sampleRoad(edge, lon, lat) {
  let r = getEngine();
  if (!trafficEnabled() || !r || retryWaitUntil()) {
    return;
  }
  if (serverMode && !insideServerArea(lon, lat)) {
    setState({
      roadSample: {
        edge,
        status: "error",
        flow: null,
        retrievedAt: null,
        match: null,
        message: "Outside the area the traffic server covers.",
      },
    });
    return;
  }
  roadSampleAbort?.abort();
  let abortController = new AbortController();
  roadSampleAbort = abortController;
  setState({
    roadSample: {
      edge,
      status: "loading",
      flow: null,
      retrievedAt: null,
      match: null,
      message: "",
    },
  });
  try {
    let flow = serverMode
      ? await serverFlow(lat, lon, abortController.signal)
      : await fetchFlow(browserKey, lat, lon, abortController.signal);
    if (abortController.signal.aborted) {
      return;
    }
    let o =
      flow.coordinates.length >= 2
        ? matchLineToEdges(r, flow.coordinates, {
            directed: true,
          })
        : [];
    let l =
      o.includes(edge) || flow.coordinates.length < 2
        ? o
        : matchLineToEdges(r, flow.coordinates, {
            directed: false,
          });
    let match = o.includes(edge) ? "same" : l.includes(edge) ? "same-road-opposite" : "different";
    setState({
      roadSample: {
        edge,
        status: "ok",
        flow,
        retrievedAt: flow.retrievedAt ?? nowIsoTraffic(),
        match,
        message: "",
      },
    });
  } catch (error) {
    if (error.name === "AbortError") {
      return;
    }
    if (error instanceof TrafficError && error.kind === "quota") {
      onQuota(error);
    }
    setState({
      roadSample: {
        edge,
        status: "error",
        flow: null,
        retrievedAt: null,
        match: null,
        message: error.message,
      },
    });
  }
}

export async function compareTomtomRoute(t, e) {
  let a = getEngine();
  if (!trafficEnabled() || !a || !canRequest(false)) {
    return;
  }
  let r = routeKey(t, e);
  setState({
    trafficRoute: {
      key: r,
      status: "loading",
      routes: [],
      retrievedAt: null,
      message: "",
    },
  });
  try {
    let i = serverMode
      ? await serverRoute([t[1], t[0]], [e[1], e[0]])
      : {
          routes: await fetchRoute(browserKey, [t[1], t[0]], [e[1], e[0]]),
          retrievedAt: nowIsoTraffic(),
        };
    let n = new Set();
    for (let l of getState().scenario.disruptions) {
      if (!(l.reopened || l.status !== "closed" || l.source === "Live (TomTom)")) {
        for (let c of expandEdges(l.edges)) {
          n.add(c);
        }
      }
    }
    let routes = i.routes.map((l) => {
      let c =
        l.coords.length >= 2
          ? matchLineToEdges(a, l.coords, {
              directed: true,
            })
          : [];
      let s = 0;
      for (let d of c) {
        s += a.net.eLen[d];
      }
      return {
        ...l,
        matchedShare: l.lengthM ? Math.min(1, s / l.lengthM) : 0,
        simulatedClosures: c.filter((d) => n.has(d)).length,
      };
    });
    setState({
      trafficRoute: {
        key: r,
        status: "ok",
        routes,
        retrievedAt: i.retrievedAt,
        message: routes.length ? "" : "TomTom returned no route.",
      },
    });
  } catch (error) {
    if (error instanceof TrafficError && error.kind === "quota") {
      onQuota(error);
    }
    setState({
      trafficRoute: {
        key: r,
        status: "error",
        routes: [],
        retrievedAt: null,
        message: error.message,
      },
    });
  }
}

export const routeKey = (t, e) =>
  `${t[0].toFixed(5)},${t[1].toFixed(5)}>${e[0].toFixed(5)},${e[1].toFixed(5)}`;

function setSource(name, e) {
  setState((a) => ({
    sources: {
      ...a.sources,
      [name]: e,
    },
  }));
}

export async function loadSource(name) {
  if (!getState().traffic.serverInfo) {
    setSource(name, {
      status: "error",
      data: null,
      message: "Needs the dashboard's traffic server (open it with Buka-Dashboard-Trafik).",
    });
    return;
  }
  setSource(name, {
    status: "loading",
    data: null,
    message: "",
  });
  try {
    let e = await serverSource(name === "llm" ? "llm-closures" : "historical-incidents");
    setSource(name, {
      status: "ok",
      data: e,
      message: "",
    });
  } catch (error) {
    setSource(name, {
      status: "error",
      data: null,
      message: error.message,
    });
  }
}

export function clearSource(name) {
  setSource(name, {
    status: "off",
    data: null,
    message: "",
  });
}

export function addReportedClosure(t) {
  let e = getEngine();
  let a = getResults()?.base;
  let r = getState().sources.llm.data?.features[t];
  if (!e || !a || !r) {
    return;
  }
  let r_geometry = r.geometry;
  let n = [];
  let o =
    r_geometry.type === "LineString"
      ? [r_geometry.coordinates]
      : r_geometry.type === "MultiLineString"
        ? r_geometry.coordinates
        : r_geometry.type === "Polygon"
          ? [r_geometry.coordinates[0]]
          : [];
  for (let d of o) {
    n.push(
      ...matchLineToEdges(e, d, {
        directed: false,
      }),
    );
  }
  if (r_geometry.type === "Point") {
    let [d, h] = r_geometry.coordinates;
    n = e.edgesNearPoint(a, d, h, 20);
  }
  n = [...new Set(n)];
  if (!n.length) {
    toast("This record could not be matched to an OSM road within 20 m; nothing was added.", "warn");
    return;
  }
  let l = nowIsoTraffic();
  let c = getState().sources.llm.data?.retrievedAt;
  let s = {
    id: newId(),
    createdAt: l,
    updatedAt: l,
    type: "Other Emergency Hazards",
    mode: "import",
    edges: n,
    status: "closed",
    speedFactor: 0.3,
    reopened: false,
    label: e.edgeLabel(n[0]),
    source: "Reported (LLM feed)",
    sourceDetail: `LLM feature layer record ${t + 1}, retrieved ${c ? clockTime(c) : ""}; records and update frequency unverified`,
  };
  setState((d) => ({
    scenario: {
      ...d.scenario,
      disruptions: [...d.scenario.disruptions, s],
      updatedAt: l,
    },
  }));
  toast(
    `Added as a reported closure on ${n.length} road segment(s). It is labelled "Reported (LLM feed)" and can be removed like any closure.`,
    "ok",
  );
}
