import { TrafficError, parseIncidents, parseRouteFeatures } from "./tomtom.js";

function collectorInfo(collector) {
  let e = collector;
  if (!e || e.mode !== "cloud") {
    return null;
  }
  let a = (r) => {
    if (Number.isFinite(Number(r)) && Number(r) > 0) {
      return Number(r);
    }
    return null;
  };
  // a heartbeat that is much older than the collection interval means the collector stopped (for the static files
  // of GitHub-only mode the saved "alive" flag is never updated, so it is judged here, in the browser)
  let beat = Date.parse(e.heartbeatAt ?? "");
  let every = Math.max(a(e.incidentsIntervalSeconds) ?? 0, a(e.flowIntervalSeconds) ?? 0, 300);
  let beatOld = Number.isFinite(beat) && Date.now() - beat > Math.max(900, 2 * every) * 1000;
  return {
    mode: "cloud",
    alive: e.alive === true && !beatOld,
    staticFiles: e.schedule ? String(e.schedule) : null,
    incidentsIntervalSeconds: a(e.incidentsIntervalSeconds),
    flowIntervalSeconds: a(e.flowIntervalSeconds),
    dashboardRefreshSeconds: Math.min(300, Math.max(30, a(e.dashboardRefreshSeconds) ?? 60)),
    monitoringPoints: Number(e.monitoringPoints) || 0,
    paced: e.paced === true,
    configError: Array.isArray(e.configError) ? e.configError.map(String) : null,
  };
}

export async function detectServer() {
  if (typeof location === "undefined" || !/^https?:$/.test(location.protocol)) {
    return null;
  }
  try {
    let t = await fetch("/api/traffic/status", {
      cache: "no-store",
      signal: AbortSignal.timeout(4000),
    });
    if (!t.ok || !(t.headers.get("content-type") ?? "").includes("json")) {
      return null;
    }
    let e = await t.json();
    if (typeof e?.service !== "string" || !e.service.includes("Kulai")) {
      return null;
    }
    return {
      configured: !!e.configured,
      staticFiles: e.static === true,
      tiles: e.tiles !== false,
      onDemand: e.onDemand !== false,
      bbox: Array.isArray(e.bbox) ? e.bbox.map(Number) : [103.3, 1.5, 103.85, 1.95],
      boundaryNote: String(e.boundaryNote ?? "Approximate bounding box, not district boundary"),
      pollingIntervalSeconds: Number(e.pollingIntervalSeconds) || 300,
      sources: e.sources ?? {
        llmClosures: false,
        historicalIncidents: false,
        arcgisWorldTraffic: "not connected",
      },
      collector: collectorInfo(e.collector),
    };
  } catch {
    return null;
  }
}

async function serverGet(t, e) {
  let a;
  try {
    a = await fetch(t, {
      cache: "no-store",
      signal: e,
    });
  } catch (error) {
    throw error.name === "AbortError"
      ? error
      : new TrafficError("The dashboard's traffic server could not be reached.", "blocked");
  }
  let r = {};
  try {
    r = await a.json();
  } catch {}
  let i = typeof r.message === "string" ? r.message : `HTTP ${a.status}`;
  if (a.ok) {
    return r;
  }
  if (r.error === "not_configured") {
    throw new TrafficError(i, "config");
  }
  if (r.error === "key_refused") {
    throw new TrafficError(i, "key");
  }
  if (a.status === 429) {
    let n = new TrafficError(i, "quota");
    let o = a.headers.get("Retry-After");
    if (o && /^\d+$/.test(o)) {
      n.retryAfterMs = Number(o) * 1000;
    }
    throw n;
  }
  throw r.error === "upstream_unreachable" ? new TrafficError(i, "blocked") : new TrafficError(i, "http");
}

export async function serverIncidents(t) {
  let e = await serverGet("/api/traffic/incidents", t);
  if (!Array.isArray(e.features)) {
    throw new TrafficError("The traffic server's incident answer had no features.", "data");
  }
  return {
    incidents: parseIncidents(e.features),
    retrievedAt: String(e.retrievedAt),
  };
}

export async function serverFlow(lat, lon, signal) {
  let r = await serverGet(`/api/traffic/flow?point=${lat.toFixed(6)},${lon.toFixed(6)}`, signal);
  let i = r.properties ?? {};
  let n = r.geometry ?? {};
  return {
    frc: String(i.frc ?? ""),
    currentSpeed: Number(i.currentSpeed),
    freeFlowSpeed: Number(i.freeFlowSpeed),
    currentTravelTime: Number(i.currentTravelTime),
    freeFlowTravelTime: Number(i.freeFlowTravelTime),
    confidence: Number(i.confidence ?? 0),
    roadClosure: i.roadClosure === true,
    coordinates: (n.coordinates ?? []).filter((o) => o.every(Number.isFinite)),
    retrievedAt: String(r.retrievedAt),
  };
}

export async function serverSpeeds(t) {
  let e = await serverGet("/api/traffic/speeds", t);
  if (!Array.isArray(e.features)) {
    throw new TrafficError("The traffic server's speed answer had no features.", "data");
  }
  let a = e.features.map((r) => {
    let i = r.properties ?? {};
    return {
      frc: String(i.frc ?? ""),
      currentSpeed: Number(i.currentSpeed),
      freeFlowSpeed: Number(i.freeFlowSpeed),
      currentTravelTime: Number(i.currentTravelTime),
      freeFlowTravelTime: Number(i.freeFlowTravelTime),
      confidence: Number(i.confidence ?? 0),
      roadClosure: i.roadClosure === true,
      coordinates: (r.geometry?.coordinates ?? []).filter((n) => n.every(Number.isFinite)),
      retrievedAt: String(i.retrievedAt ?? e.retrievedAt),
      road: String(i.road ?? ""),
    };
  });
  return {
    segments: a,
    retrievedAt: String(e.retrievedAt),
    points: Number(e.points) || a.length,
  };
}

export async function serverRoute(t, e, a) {
  let r = await serverGet(
    `/api/traffic/route?start=${t[0].toFixed(6)},${t[1].toFixed(6)}&end=${e[0].toFixed(6)},${e[1].toFixed(6)}`,
    a,
  );
  if (!Array.isArray(r.features)) {
    throw new TrafficError("The traffic server's route answer had no features.", "data");
  }
  return {
    routes: parseRouteFeatures(r.features),
    retrievedAt: String(r.retrievedAt),
  };
}

export async function serverSource(t, e) {
  let a = await serverGet(`/api/sources/${t}`, e);
  if (!Array.isArray(a.features)) {
    throw new TrafficError("The source answer had no features.", "data");
  }
  return a;
}
