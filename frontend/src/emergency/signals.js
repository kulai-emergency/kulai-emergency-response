import { gridRef } from "../map/grid.js";
import { getData, getEngine, getResults } from "../state/analysis.js";
import { getState, setState, toast } from "../state/store.js";

export const EMERGENCY_TYPES = [
  {
    id: "medical",
    label: "Medical emergency",
    cats: ["hospital", "clinic"],
  },
  {
    id: "accident",
    label: "Road accident",
    cats: ["hospital", "police", "fire"],
  },
  {
    id: "fire",
    label: "Fire",
    cats: ["fire", "apm"],
  },
  {
    id: "crime",
    label: "Crime or security",
    cats: ["police"],
  },
  {
    id: "flood",
    label: "Flood or disaster",
    cats: ["apm", "fire", "police"],
  },
  {
    id: "other",
    label: "Other emergency",
    cats: ["hospital", "clinic", "police", "fire", "apm"],
  },
];

export const emergencyLabel = (t) => EMERGENCY_TYPES.find((e) => e.id === t)?.label ?? "Emergency";

export const STATUS_LABELS = {
  acknowledged: "Acknowledged",
  responding: "Responding",
  resolved: "Resolved",
};

const ALL_CATEGORIES = ["hospital", "clinic", "police", "fire", "apm"];

export const NEARBY_MINUTES = 10;

const SIGNAL_BBOX = [103.3, 1.5, 103.85, 1.95];

const SIGNAL_TTL_MS = 24 * 3600000;

const CONSOLE_WINDOW_MS = 15 * 60000;

const setEmergency = (t) =>
  setState((e) => ({
    emergency: {
      ...e.emergency,
      ...t,
    },
  }));

const emergencyState = () => getState().emergency;

const helpCache = new Map();

export function nearestHelp(t, e) {
  let a = getEngine();
  let r = getResults();
  let i = getData();
  if (!a || !r || !i) {
    return null;
  }
  let n = `${t.toFixed(6)},${e.toFixed(6)}|${r.version}`;
  if (helpCache.has(n)) {
    return helpCache.get(n);
  }
  let inArea = t >= SIGNAL_BBOX[0] && t <= SIGNAL_BBOX[2] && e >= SIGNAL_BBOX[1] && e <= SIGNAL_BBOX[3];
  let l = a.snap(r.base, t, e, "Emergency location");
  let c = null;
  if (l) {
    let all = [];
    let unreachable = [];
    for (let facility of i.facilities) {
      let g = r.facLoc.get(facility.id);
      if (!g) {
        unreachable.push(facility);
        continue;
      }
      let p = a.route(r.dis, "time", [g], l);
      if (p.status === "ok") {
        all.push({
          facility,
          etaS: p.timeS,
          distM: p.lengthM,
          coords: p.coords,
        });
      } else {
        unreachable.push(facility);
      }
    }
    all.sort((u, g) => u.etaS - g.etaS);
    let perCategory = ALL_CATEGORIES.map((u) => all.find((g) => g.facility.category === u))
      .filter((u) => !!u)
      .sort((u, g) => u.etaS - g.etaS);
    c = {
      lon: t,
      lat: e,
      grid: gridRef(t, e),
      snapM: l.snapDistance ?? null,
      road: a.edgeLabel(l.edge),
      all,
      perCategory,
      unreachable,
      inArea,
    };
  }
  if (helpCache.size > 30) {
    helpCache.delete(helpCache.keys().next().value);
  }
  helpCache.set(n, c);
  return c;
}

const haversine = (t, e) => {
  let a = 6371008.8;
  let r = Math.PI / 180;
  let i = (e.lat - t.lat) * r;
  let n = (e.lon - t.lon) * r;
  let o = Math.sin(i / 2) ** 2 + Math.cos(t.lat * r) * Math.cos(e.lat * r) * Math.sin(n / 2) ** 2;
  return 2 * a * Math.asin(Math.sqrt(o));
};

export function recipientsFor(t, e, a) {
  let r = nearestHelp(e, a);
  let i = getData();
  if (!i) {
    return [];
  }
  let cats = EMERGENCY_TYPES.find((l) => l.id === t).cats;
  let map = new Map();
  for (let l of cats) {
    let c = r?.all.find((s) => s.facility.category === l);
    if (c) {
      map.set(c.facility.id, {
        facilityId: c.facility.id,
        etaS: Math.round(c.etaS),
        distM: Math.round(c.distM),
        reason: "nearest",
      });
    } else {
      let s = i.facilities
        .filter((d) => d.category === l)
        .sort(
          (d, h) =>
            haversine(d, {
              lon: e,
              lat: a,
            }) -
            haversine(h, {
              lon: e,
              lat: a,
            }),
        )[0];
      if (s) {
        map.set(s.id, {
          facilityId: s.id,
          etaS: null,
          distM: Math.round(
            haversine(s, {
              lon: e,
              lat: a,
            }),
          ),
          reason: "nearest",
        });
      }
    }
  }
  for (let l of r?.all ?? []) {
    if (cats.includes(l.facility.category) && l.etaS <= NEARBY_MINUTES * 60 && !map.has(l.facility.id)) {
      map.set(l.facility.id, {
        facilityId: l.facility.id,
        etaS: Math.round(l.etaS),
        distM: Math.round(l.distM),
        reason: "within",
      });
    }
  }
  return [...map.values()].sort((l, c) => (l.etaS ?? Infinity) - (c.etaS ?? Infinity));
}

export function setReport(lon, lat, a = "Selected place") {
  setEmergency({
    report: {
      lon,
      lat,
      label: a,
    },
    showRoutes: true,
  });
}

export function clearReport() {
  setEmergency({
    report: null,
  });
}

let signalStream = null;

let signalChannel = null;

const SIGNALS_KEY = "ker.signals.v1";

const CONSOLE_KEY = "ker.console.v1";

const SEEN_KEY = "ker.signals.seen";

function readJson(t, e) {
  try {
    let a = localStorage.getItem(t);
    if (a) {
      return JSON.parse(a);
    }
    return e;
  } catch {
    return e;
  }
}

function writeJson(t, e) {
  try {
    localStorage.setItem(t, JSON.stringify(e));
  } catch {}
}

const freshSignals = (t) =>
  t.filter((e) => Date.now() - Date.parse(e.createdAt) < SIGNAL_TTL_MS).slice(0, 200);

function isSignal(t) {
  let e = t;
  return (
    !!e &&
    typeof e.id === "string" &&
    typeof e.lon === "number" &&
    typeof e.lat === "number" &&
    typeof e.createdAt === "string" &&
    EMERGENCY_TYPES.some((a) => a.id === e.type) &&
    Array.isArray(e.recipients)
  );
}

function mergeSignals(t) {
  let e = new Map(emergencyState().signals.map((r) => [r.id, r]));
  for (let r of t) {
    if (isSignal(r)) {
      e.set(r.id, {
        ...r,
        statuses: r.statuses ?? {},
        note: String(r.note ?? ""),
      });
    }
  }
  let signals = freshSignals(
    [...e.values()].sort((r, i) => Date.parse(i.createdAt) - Date.parse(r.createdAt)),
  );
  setEmergency({
    signals,
  });
  if (emergencyState().link === "local") {
    writeJson(
      SIGNALS_KEY,
      signals.filter((r) => r.source === "local"),
    );
  }
  checkAlerts();
}

export async function startSignals() {
  let t = readJson(CONSOLE_KEY, null);
  if (t && typeof t === "object") {
    setEmergency({
      console: {
        facilityId: typeof t.facilityId === "string" ? t.facilityId : null,
        thresholdMin: Number(t.thresholdMin) || 10,
        sound: t.sound !== false,
      },
    });
  }
  setEmergency({
    seen: readJson(SEEN_KEY, []).slice(-300),
  });
  if (typeof location !== "undefined" && /^https?:$/.test(location.protocol)) {
    try {
      let a = await fetch("/api/signals", {
        cache: "no-store",
        signal: AbortSignal.timeout(4000),
      });
      let r = a.ok && (a.headers.get("content-type") ?? "").includes("json") ? await a.json() : null;
      if (r?.mode === "server" && Array.isArray(r.signals)) {
        setEmergency({
          link: "server",
          message:
            "Connected to the dashboard server: signals reach every device that has this dashboard open.",
        });
        mergeSignals(r.signals);
        openSignalStream();
        return;
      }
    } catch {}
  }
  setEmergency({
    link: "local",
    live: true,
    message:
      "No dashboard server: signals reach only other tabs of this dashboard in this browser. Run the dashboard server (Buka-Dashboard-Trafik) or a hosted copy for other devices.",
  });
  try {
    signalChannel = new BroadcastChannel("ker-signals");
    signalChannel.onmessage = (a) => {
      if (Array.isArray(a.data)) {
        mergeSignals(a.data);
      }
    };
  } catch {
    signalChannel = null;
  }
  try {
    window.addEventListener("storage", (a) => {
      if (a.key === SIGNALS_KEY && a.newValue) {
        try {
          mergeSignals(JSON.parse(a.newValue));
        } catch {}
      }
    });
  } catch {}
  mergeSignals(readJson(SIGNALS_KEY, []));
}

function openSignalStream() {
  try {
    signalStream?.close();
    signalStream = new EventSource("/api/signals/stream");
    signalStream.onopen = () =>
      setEmergency({
        live: true,
        message:
          "Connected to the dashboard server: signals reach every device that has this dashboard open.",
      });
    signalStream.addEventListener("signal", (t) => {
      try {
        mergeSignals([JSON.parse(t.data)]);
      } catch {}
    });
    signalStream.onerror = () =>
      setEmergency({
        live: false,
        message: "Connection to the dashboard server lost; reconnecting…",
      });
  } catch {
    setEmergency({
      live: false,
      message: "This browser cannot keep a live connection to the server.",
    });
  }
}

function broadcast(t) {
  try {
    signalChannel?.postMessage(t);
  } catch {}
}

export async function sendSignal(t, e) {
  let report = emergencyState().report;
  if (!report) {
    toast("Choose the emergency location first: click the map or use your location.", "warn");
    return null;
  }
  if (
    report.lon < SIGNAL_BBOX[0] ||
    report.lon > SIGNAL_BBOX[2] ||
    report.lat < SIGNAL_BBOX[1] ||
    report.lat > SIGNAL_BBOX[3]
  ) {
    toast("That place is outside the Kulai area served by this dashboard.", "warn");
    return null;
  }
  let recipients = recipientsFor(t, report.lon, report.lat);
  if (!recipients.length) {
    toast("No facility to send the signal to.", "warn");
    return null;
  }
  let i = {
    type: t,
    lon: report.lon,
    lat: report.lat,
    note: e.trim().slice(0, 200),
    recipients,
    grid: gridRef(report.lon, report.lat),
  };
  setEmergency({
    sending: true,
  });
  try {
    let n;
    if (emergencyState().link === "server") {
      let c = await fetch("/api/signals", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(i),
      });
      let s = await c.json().catch(() => null);
      if (!c.ok || !isSignal(s)) {
        toast(`Signal not sent: ${s?.message ?? `server answered ${c.status}`}`, "warn");
        return null;
      }
      n = s;
    } else {
      let c = new Date().toISOString();
      n = {
        id: `L${Date.now().toString(36).toUpperCase()}${Math.random().toString(36).slice(2, 5).toUpperCase()}`,
        ...i,
        note: i.note,
        createdAt: c,
        updatedAt: c,
        statuses: {},
        source: "local",
      };
    }
    setEmergency({
      sent: [...emergencyState().sent, n.id],
    });
    mergeSignals([n]);
    if (n.source === "local") {
      broadcast([n]);
    }
    let o = getData();
    let l = n.recipients.map((c) => o.facilities.find((s) => s.id === c.facilityId)?.name ?? c.facilityId);
    toast(
      `${emergencyLabel(t)} signal sent to ${l.length} facilit${l.length === 1 ? "y" : "ies"}${n.source === "local" ? " (this browser only)" : ""}.`,
      "ok",
    );
    return n;
  } catch (error) {
    toast(`Signal not sent: ${error.message}`, "warn");
    return null;
  } finally {
    setEmergency({
      sending: false,
    });
  }
}

export async function respondToSignal(t, e, a) {
  let r = emergencyState().signals.find((o) => o.id === t);
  if (!r) {
    return;
  }
  markSeen(t);
  if (emergencyState().alertId === t) {
    stopAlarm();
    setEmergency({
      alertId: null,
    });
  }
  if (r.source === "server" && emergencyState().link === "server") {
    try {
      let o = await fetch(`/api/signals/${encodeURIComponent(t)}/status`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          facilityId: e,
          status: a,
        }),
      });
      let l = await o.json().catch(() => null);
      if (!o.ok || !isSignal(l)) {
        toast(`Not saved: ${l?.message ?? `server answered ${o.status}`}`, "warn");
        return;
      }
      mergeSignals([l]);
    } catch (error) {
      toast(`Not saved: ${error.message}`, "warn");
    }
    return;
  }
  let i = new Date().toISOString();
  let n = {
    ...r,
    statuses: {
      ...r.statuses,
      [e]: {
        status: a,
        at: i,
      },
    },
    updatedAt: i,
  };
  mergeSignals([n]);
  broadcast([n]);
}

export function clearLocalSignals() {
  writeJson(SIGNALS_KEY, []);
  setEmergency({
    signals: emergencyState().signals.filter((t) => t.source !== "local"),
    alertId: null,
  });
  stopAlarm();
}

export function setConsole(t) {
  let console = {
    ...emergencyState().console,
    ...t,
  };
  setEmergency({
    console,
  });
  writeJson(CONSOLE_KEY, console);
  if (t.facilityId !== undefined) {
    unlockAudio();
    setEmergency({
      alertId: null,
    });
    stopAlarm();
    checkAlerts();
  }
  if (t.thresholdMin !== undefined) {
    checkAlerts();
  }
  if (t.sound === false) {
    stopAlarm();
  }
}

function markSeen(t) {
  let seen = [...new Set([...emergencyState().seen, t])].slice(-300);
  setEmergency({
    seen,
  });
  writeJson(SEEN_KEY, seen);
}

const consoleCache = new Map();

function routeToSignal(facilityId, e) {
  let a = getResults();
  let r = `${facilityId}|${e.id}|${a?.version ?? 0}`;
  let i = consoleCache.get(r);
  if (i) {
    return i;
  }
  let n = getEngine();
  let o = a?.facLoc.get(facilityId);
  let l = n && a ? n.snap(a.base, e.lon, e.lat, "Emergency location") : null;
  let c = n && a && o && l ? n.route(a.dis, "time", [o], l) : null;
  let s =
    c && c.status === "ok"
      ? {
          etaS: c.timeS,
          distM: c.lengthM,
        }
      : {
          etaS: null,
          distM: null,
        };
  if (consoleCache.size > 2000) {
    consoleCache.clear();
  }
  consoleCache.set(r, s);
  return s;
}

export function consoleMatches() {
  let { facilityId, thresholdMin } = emergencyState().console;
  if (!facilityId) {
    return [];
  }
  let a = [];
  for (let r of emergencyState().signals) {
    let i = r.recipients.find((l) => l.facilityId === facilityId);
    let { etaS, distM } = routeToSignal(facilityId, r);
    if (i || (etaS !== null && etaS <= thresholdMin * 60)) {
      a.push({
        signal: r,
        addressed: !!i,
        etaS,
        distM,
      });
    }
  }
  return a;
}

function checkAlerts() {
  let { facilityId } = emergencyState().console;
  if (!facilityId || emergencyState().alertId) {
    return;
  }
  let e = new Set(emergencyState().seen);
  let a = consoleMatches().find(
    (r) =>
      !e.has(r.signal.id) &&
      !r.signal.statuses[facilityId] &&
      Date.now() - Date.parse(r.signal.createdAt) < CONSOLE_WINDOW_MS,
  );
  if (a) {
    setEmergency({
      alertId: a.signal.id,
    });
    startAlarm();
    notify(a);
  }
}

export function dismissAlert() {
  let alertId = emergencyState().alertId;
  if (alertId) {
    markSeen(alertId);
  }
  setEmergency({
    alertId: null,
  });
  stopAlarm();
  queueMicrotask(checkAlerts);
}

let audio = null;

let alarmTimer = 0;

function unlockAudio() {
  try {
    let t = window.AudioContext ?? window.webkitAudioContext;
    if (!audio && t) {
      audio = new t();
    }
    audio?.resume();
  } catch {
    audio = null;
  }
}

function beep() {
  if (!audio || audio.state !== "running") {
    return;
  }
  let xr_currentTime = audio.currentTime;
  for (let [e, a] of [
    [0, 880],
    [1, 660],
  ]) {
    let r = audio.createOscillator();
    let i = audio.createGain();
    r.type = "square";
    r.frequency.value = a;
    i.gain.setValueAtTime(0.0001, xr_currentTime + e * 0.28);
    i.gain.exponentialRampToValueAtTime(0.08, xr_currentTime + e * 0.28 + 0.02);
    i.gain.exponentialRampToValueAtTime(0.0001, xr_currentTime + e * 0.28 + 0.24);
    r.connect(i).connect(audio.destination);
    r.start(xr_currentTime + e * 0.28);
    r.stop(xr_currentTime + e * 0.28 + 0.26);
  }
}

function startAlarm() {
  stopAlarm();
  if (emergencyState().console.sound) {
    beep();
    alarmTimer = window.setInterval(() => {
      if (emergencyState().alertId && emergencyState().console.sound) {
        beep();
      } else {
        stopAlarm();
      }
    }, 1600);
  }
}

function stopAlarm() {
  clearInterval(alarmTimer);
  alarmTimer = 0;
}

export async function askNotifications() {
  if (typeof Notification === "undefined") {
    return "This browser has no desktop notifications.";
  }
  if ((await Notification.requestPermission()) === "granted") {
    return "Desktop notifications on.";
  }
  return "Desktop notifications were not allowed.";
}

function notify(t) {
  try {
    if (typeof Notification === "undefined" || Notification.permission !== "granted" || !document.hidden) {
      return;
    }
    let e = t.etaS !== null ? `, ${Math.max(1, Math.round(t.etaS / 60))} min by road` : "";
    new Notification(`Emergency signal: ${emergencyLabel(t.signal.type)}`, {
      body: `${t.signal.grid ? `Grid ${t.signal.grid}` : "Kulai"}${e}. ${t.signal.note}`.trim(),
      tag: t.signal.id,
    });
  } catch {}
}
