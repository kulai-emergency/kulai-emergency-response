const TOMTOM_API = "https://api.tomtom.com";

const KEY_STORAGE = "ker.tomtom.key";

export function storeKey(t, e) {
  try {
    localStorage.removeItem(KEY_STORAGE);
    sessionStorage.removeItem(KEY_STORAGE);
  } catch {}
  if (t) {
    try {
      (e ? localStorage : sessionStorage).setItem(KEY_STORAGE, t);
    } catch {}
  }
}

export class TrafficError extends Error {
  kind;
  retryAfterMs = null;
  constructor(a, r) {
    super(a);
    this.kind = r;
  }
}

function parseRetryAfter(t, e = Date.now()) {
  if (!t) {
    return null;
  }
  let a = t.trim();
  if (/^\d+$/.test(a)) {
    return Number(a) * 1000;
  }
  let r = Date.parse(a);
  if (Number.isFinite(r)) {
    return Math.max(0, r - e);
  }
  return null;
}

function unreachableMessage() {
  let t = typeof location !== "undefined" ? location.hostname : "";
  if (/claude\.(ai|com)|claudeusercontent|anthropic/.test(t)) {
    return "The claude.ai viewer does not allow this page to contact api.tomtom.com. Open the downloaded dashboard with the launcher (Buka-Dashboard) to use live traffic.";
  }
  if (typeof location !== "undefined" && location.protocol === "file:") {
    return "api.tomtom.com could not be reached from this local file. Open the dashboard with the launcher (Buka-Dashboard).";
  }
  return "api.tomtom.com could not be reached (offline or blocked by a firewall).";
}

async function tomtomGet(t, e, a) {
  let r = `${TOMTOM_API}${t}${t.includes("?") ? "&" : "?"}key=${encodeURIComponent(e)}`;
  let i;
  try {
    i = await fetch(r, {
      signal: a,
    });
  } catch (error) {
    throw error.name === "AbortError" ? error : new TrafficError(unreachableMessage(), "blocked");
  }
  if (i.status === 403 || i.status === 401) {
    throw new TrafficError(
      `TomTom refused the API key (HTTP ${i.status}). Check the key and that the Traffic API is enabled for it.`,
      "key",
    );
  }
  if (i.status === 429) {
    let n = new TrafficError("TomTom quota or rate limit reached (HTTP 429).", "quota");
    try {
      n.retryAfterMs = parseRetryAfter(i.headers.get("Retry-After"));
    } catch {}
    throw n;
  }
  if (!i.ok) {
    let n = (await i.text().catch(() => "")).slice(0, 160);
    throw new TrafficError(`TomTom answered HTTP ${i.status}${n ? `: ${n}` : ""}`, "http");
  }
  try {
    return await i.json();
  } catch {
    throw new TrafficError("TomTom answer was not JSON.", "data");
  }
}

const ICON_CATEGORY = {
  0: "Unknown",
  1: "Accident",
  2: "Fog",
  3: "Dangerous conditions",
  4: "Rain",
  5: "Ice",
  6: "Jam",
  7: "Lane closed",
  8: "Road closed",
  9: "Road works",
  10: "Wind",
  11: "Flooding",
  14: "Broken down vehicle",
};

export const DELAY_MAGNITUDE = {
  0: "Unknown",
  1: "Minor",
  2: "Moderate",
  3: "Major",
  4: "Undefined",
};

const INCIDENT_FIELDS =
  "{incidents{type,geometry{type,coordinates},properties{id,iconCategory,magnitudeOfDelay,events{description,code,iconCategory},startTime,endTime,from,to,length,delay,roadNumbers}}}";

export async function fetchIncidents(t, e, a) {
  let r = e.map((n) => n.toFixed(5)).join(",");
  let i = await tomtomGet(
    `/traffic/services/5/incidentDetails?bbox=${r}&fields=${encodeURIComponent(INCIDENT_FIELDS)}&language=en-GB&timeValidityFilter=present`,
    t,
    a,
  );
  if (!i || !Array.isArray(i.incidents)) {
    throw new TrafficError("TomTom incident answer had no 'incidents' list.", "data");
  }
  return parseIncidents(i.incidents);
}

export function parseIncidents(t) {
  let e = [];
  t.forEach((a, r) => {
    let i = a.properties ?? {};
    let a_geometry = a.geometry;
    if (!a_geometry || (a_geometry.type !== "Point" && a_geometry.type !== "LineString")) {
      return;
    }
    let category = Number(i.iconCategory ?? 0);
    let l = i.events ?? [];
    e.push({
      id: String(i.id ?? `incident-${r}`),
      category,
      categoryLabel: ICON_CATEGORY[category] ?? `Category ${category}`,
      magnitude: Number(i.magnitudeOfDelay ?? 0),
      description: l
        .map((c) => c.description)
        .filter(Boolean)
        .join("; "),
      from: String(i.from ?? ""),
      to: String(i.to ?? ""),
      roadNumbers: i.roadNumbers ?? [],
      delayS: typeof i.delay === "number" ? i.delay : null,
      lengthM: typeof i.length === "number" ? i.length : null,
      startTime: i.startTime ?? null,
      endTime: i.endTime ?? null,
      geometry: a_geometry,
    });
  });
  return e;
}

const ROUTE_PARAMS =
  "traffic=true&travelMode=car&routeType=fastest&maxAlternatives=2&computeTravelTimeFor=all&sectionType=traffic&routeRepresentation=polyline";

const numOrNull = (t) => {
  if (t != null && Number.isFinite(Number(t))) {
    return Number(t);
  }
  return null;
};

function parseRoutes(t) {
  if (!t || !Array.isArray(t.routes)) {
    throw new TrafficError("TomTom route answer had no 'routes' list.", "data");
  }
  return t.routes.map((e, a) => {
    let r = [];
    for (let n of e.legs ?? []) {
      for (let o of n.points ?? []) {
        let l = [Number(o.longitude), Number(o.latitude)];
        if (l.every(Number.isFinite)) {
          r.push(l);
        }
      }
    }
    let i = e.summary ?? {};
    return {
      primary: a === 0,
      coords: r,
      lengthM: numOrNull(i.lengthInMeters),
      timeS: numOrNull(i.travelTimeInSeconds),
      delayS: numOrNull(i.trafficDelayInSeconds),
      noTrafficS: numOrNull(i.noTrafficTravelTimeInSeconds),
      arrivalTime: typeof i.arrivalTime === "string" ? i.arrivalTime : null,
      trafficSections: (e.sections ?? []).filter((n) => n.sectionType === "TRAFFIC").length,
    };
  });
}

export function parseRouteFeatures(features) {
  return features.map((e, a) => {
    let r = e.properties ?? {};
    return {
      primary: r.primary === true || a === 0,
      coords: (e.geometry?.coordinates ?? []).filter((i) => i.every(Number.isFinite)),
      lengthM: numOrNull(r.lengthInMeters),
      timeS: numOrNull(r.travelTimeInSeconds),
      delayS: numOrNull(r.trafficDelayInSeconds),
      noTrafficS: numOrNull(r.noTrafficTravelTimeInSeconds),
      arrivalTime: typeof r.arrivalTime === "string" ? r.arrivalTime : null,
      trafficSections: Array.isArray(r.trafficSections) ? r.trafficSections.length : 0,
    };
  });
}

export async function fetchRoute(t, e, a, r) {
  let i = `${e[0].toFixed(6)},${e[1].toFixed(6)}:${a[0].toFixed(6)},${a[1].toFixed(6)}`;
  return parseRoutes(await tomtomGet(`/routing/1/calculateRoute/${i}/json?${ROUTE_PARAMS}`, t, r));
}

export async function fetchFlow(t, lat, lon, signal) {
  let n = (
    await tomtomGet(
      `/traffic/services/4/flowSegmentData/absolute/16/json?point=${lat.toFixed(6)},${lon.toFixed(6)}&unit=KMPH`,
      t,
      signal,
    )
  )?.flowSegmentData;
  if (!n) {
    throw new TrafficError("TomTom flow answer had no 'flowSegmentData'.", "data");
  }
  let coordinates = (n.coordinates?.coordinate ?? [])
    .map((l) => [Number(l.longitude), Number(l.latitude)])
    .filter((l) => l.every(Number.isFinite));
  return {
    frc: String(n.frc ?? ""),
    currentSpeed: Number(n.currentSpeed),
    freeFlowSpeed: Number(n.freeFlowSpeed),
    currentTravelTime: Number(n.currentTravelTime),
    freeFlowTravelTime: Number(n.freeFlowTravelTime),
    confidence: Number(n.confidence ?? 0),
    roadClosure: n.roadClosure === true || n.roadClosure === "true",
    coordinates,
  };
}
