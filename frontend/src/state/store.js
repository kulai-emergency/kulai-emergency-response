import { useSyncExternalStore } from "react";
import { SECTIONS } from "../app/sections.js";
import { DEFAULT_LAYERS } from "../map/styles.js";
import { DEFAULT_SETTINGS } from "../network/graph.js";
import { migrateScenario, newId, newScenario, nowIso } from "./scenario.js";

// Dark blue is the default look; the sun/moon button switches to light and the choice is remembered.
function savedTheme() {
  try {
    if (localStorage.getItem("ker.theme") === "light") {
      return "light";
    }
    return "dark";
  } catch {
    return "dark";
  }
}

export function setTheme(uiTheme) {
  try {
    localStorage.setItem("ker.theme", uiTheme);
  } catch {}
  setState({
    uiTheme,
  });
}

function sectionFromHash() {
  let t = typeof location !== "undefined" ? location.hash.replace("#", "") : "";
  if (SECTIONS.some((e) => e.id === t)) {
    return t;
  }
  return "overview";
}

const initialState = () => ({
  section: sectionFromHash(),
  settings: {
    ...DEFAULT_SETTINGS,
    speeds: {
      ...DEFAULT_SETTINGS.speeds,
    },
  },
  layers: {
    ...DEFAULT_LAYERS,
  },
  basemap: "offline",
  uiTheme: savedTheme(),
  tool: "pan",
  scenario: newScenario("Kulai Road Accident Scenario"),
  saved: loadSaved(),
  pending: null,
  draftType: "Traffic Accident",
  draftStatus: "closed",
  draftCondition: "complete",
  draftSpeedFactor: 0.5,
  draftRadius: 100,
  drawing: null,
  measure: null,
  highlightCategory: null,
  selectedFacility: null,
  highlight: null,
  route: {
    originMode: "facility",
    originFacilityId: null,
    originPoint: null,
    destPoint: null,
    objective: "distance",
    applyScenario: true,
    compareBaseline: true,
    showAlternative: true,
    option: 0,
  },
  userLocation: null,
  analysisView: "impact",
  swipe: false,
  facilityHeat: false,
  accessFacility: null,
  boundary: null,
  population: null,
  regional: null,
  traffic: {
    hasKey: false,
    status: "off",
    message: "Live traffic not connected",
    incidents: [],
    incidentEdges: {},
    incidentsAt: null,
    speeds: new Map(),
    speedsAt: null,
    samples: {
      requested: 0,
      matched: 0,
      closures: 0,
    },
    apply: true,
    autoRefresh: true,
    autoSpeeds: false,
    speedBudget: 60,
    incidentsStale: false,
    speedsStale: false,
    retryAt: null,
    quotaHits: 0,
    server: false,
    serverInfo: null,
    incidentsAll: [],
  },
  roadSample: null,
  trafficRoute: null,
  sources: {
    llm: {
      status: "off",
      data: null,
      message: "",
    },
    historical: {
      status: "off",
      data: null,
      message: "",
    },
  },
  trafficBusy: null,
  feed: {
    status: "not-connected",
    message: "Live road closure feed not connected.",
    lastChecked: null,
  },
  toasts: [],
  runCounter: 0,
  lastRunAt: null,
  compareIds: null,
  closureFilter: "all",
  panelWidth:
    typeof window !== "undefined" ? Math.min(820, Math.max(460, Math.round(window.innerWidth * 0.44))) : 640,
  panelCollapsed: false,
  dataPanelOpen: false,
  inspect: null,
  cursor: null,
  introDone: false,
  emergency: {
    link: "connecting",
    live: false,
    message: "Checking for the dashboard server…",
    signals: [],
    report: null,
    showRoutes: true,
    sent: [],
    sending: false,
    console: {
      facilityId: null,
      thresholdMin: 10,
      sound: true,
    },
    alertId: null,
    seen: [],
  },
});

let state = initialState();

const listeners = new Set();

export function getState() {
  return state;
}

export function setState(t) {
  let e = typeof t === "function" ? t(state) : t;
  state = {
    ...state,
    ...e,
  };
  listeners.forEach((a) => a());
}

export function subscribe(t) {
  listeners.add(t);
  return () => listeners.delete(t);
}

export function useStore(t) {
  return useSyncExternalStore(
    subscribe,
    () => t(state),
    () => t(state),
  );
}

const SAVED_KEY = "ker.saved-scenarios.v1";

function loadSaved() {
  try {
    let t = localStorage.getItem(SAVED_KEY);
    if (t) {
      return JSON.parse(t).map(migrateScenario);
    }
    return [];
  } catch {
    return [];
  }
}

export function persistSaved(t) {
  try {
    localStorage.setItem(SAVED_KEY, JSON.stringify(t));
  } catch {}
}

let toastSeq = 0;

export function toast(t, tone = "info") {
  let a = ++toastSeq;
  setState((r) => ({
    toasts: [
      ...r.toasts,
      {
        id: a,
        text: t,
        tone,
      },
    ].slice(-3),
  }));
  setTimeout(
    () =>
      setState((r) => ({
        toasts: r.toasts.filter((i) => i.id !== a),
      })),
    4200,
  );
}

let expandEdge = (t) => [t];

export function setEdgeExpander(t) {
  expandEdge = t;
}

export function expandEdges(t) {
  let e = [];
  for (let a of t) {
    e.push(...expandEdge(a));
  }
  return e;
}

export function scenarioModifiers(t) {
  let set = new Set();
  let map = new Map();
  for (let r of t.disruptions) {
    if (!(r.reopened || r.statusUnknown)) {
      for (let i of expandEdges(r.edges)) {
        if (r.status === "closed") {
          set.add(i);
        } else {
          map.set(i, Math.min(map.get(i) ?? 1, r.speedFactor));
        }
      }
    }
  }
  for (let r of set) {
    map.delete(r);
  }
  return {
    closed: set,
    restricted: map,
  };
}

export function updateScenario(t) {
  setState((e) => ({
    scenario: {
      ...t(e.scenario),
      updatedAt: nowIso(),
    },
  }));
}

export function addDisruption(t) {
  updateScenario((e) => ({
    ...e,
    disruptions: [
      ...e.disruptions,
      {
        ...t,
        id: newId(),
        createdAt: nowIso(),
        updatedAt: nowIso(),
      },
    ],
  }));
}

export function updateDisruption(t, e) {
  updateScenario((a) => ({
    ...a,
    disruptions: a.disruptions.map((r) => {
      if (r.id === t) {
        return {
          ...r,
          ...e,
          updatedAt: nowIso(),
        };
      }
      return r;
    }),
  }));
}

export function removeDisruption(t) {
  updateScenario((e) => ({
    ...e,
    disruptions: e.disruptions.filter((a) => a.id !== t),
  }));
}

export function goToSection(t, e = true) {
  setState({
    section: t,
  });
  let a = document.getElementById(`sec-${t}`);
  let r = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  a?.scrollIntoView({
    behavior: e && !r ? "smooth" : "auto",
    block: "start",
  });
  try {
    if (location.hash !== `#${t}`) {
      history.replaceState(null, "", `#${t}`);
    }
  } catch {}
}
