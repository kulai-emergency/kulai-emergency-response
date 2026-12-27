export const BASEMAP_IDS = [
  "satellite",
  "navy",
  "hybrid",
  "offline",
  "satellite-tomtom",
  "osm",
  "osm-dark",
  "ops",
  "night",
  "paper",
];

export const BASEMAP_CHOICES = [
  {
    id: "satellite",
    label: "Satellite",
  },
  {
    id: "navy",
    label: "Street Map",
  },
  {
    id: "hybrid",
    label: "Hybrid",
  },
  {
    id: "offline",
    label: "Offline Map",
  },
];

export const FALLBACK_BASEMAP = {
  navy: "navy-vector",
  osm: "osm-vector",
  "osm-dark": "ops",
  satellite: "offline",
  hybrid: "offline",
  "satellite-tomtom": "offline",
};

const NAVY = {
  bg: "#081425",
  panel: "#0C1A2E",
  panel2: "#142338",
  border: "#24364F",
  text: "#F8FAFC",
  muted: "#94A3B8",
  cyan: "#38BDF8",
  red: "#EF4444",
};

const SATELLITE_STYLE = {
  tiles: true,
  tileBg: "#0C1A2E",
  tileTint: [
    {
      op: "source-over",
      color: NAVY.bg,
      alpha: 0.16,
    },
  ],
  bg: NAVY.bg,
  vignette: "rgba(3,9,20,0.3)",
  grid: "rgba(255,255,255,0.06)",
  gridLabel: "rgba(241,245,249,0.8)",
  context: "rgba(255,255,255,0)",
  roads: {
    major: "#FFD66B",
    primary: "#FFF1C2",
    link: "#FFE7A0",
    minor: "rgba(255,255,255,0.92)",
    local: "rgba(255,255,255,0.78)",
    service: "rgba(255,255,255,0.55)",
  },
  casing: {
    major: "rgba(8, 20, 37,0.85)",
    primary: "rgba(8, 20, 37,0.8)",
    link: "rgba(8, 20, 37,0.75)",
    minor: "rgba(8, 20, 37,0.7)",
    local: "rgba(8, 20, 37,0.6)",
    service: "rgba(8, 20, 37,0.45)",
  },
  private: "rgba(255,255,255,0.35)",
  track: "rgba(235,215,170,0.3)",
  label: "#FFFFFF",
  labelHalo: "rgba(0,0,0,0.78)",
  scale: "#F8FAFC",
};

const STYLES = {
  satellite: {
    ...SATELLITE_STYLE,
    name: "Satellite (Esri World Imagery)",
    tileSource: "esri",
  },
  hybrid: {
    ...SATELLITE_STYLE,
    name: "Hybrid (Esri imagery with road and place names)",
    tileSource: "esri",
    roadAlpha: 0.55,
    tileOverlays: [
      {
        source: "esri-roads",
        alpha: 0.95,
        stage: "under",
      },
      {
        source: "esri-labels",
        alpha: 1,
        stage: "top",
      },
    ],
  },
  "satellite-tomtom": {
    ...SATELLITE_STYLE,
    name: "Satellite (TomTom)",
    tileSource: "tomtom-sat",
  },
  navy: {
    name: "Street Map (OpenStreetMap, dashboard navy)",
    tiles: true,
    tileBg: "#F2EFE9",
    tileTint: [
      {
        op: "difference",
        color: "#FFFFFF",
        alpha: 1,
      },
      {
        op: "saturation",
        color: "#808080",
        alpha: 0.85,
      },
      {
        op: "color",
        color: "#2C5A92",
        alpha: 0.9,
      },
      {
        op: "source-over",
        color: NAVY.bg,
        alpha: 0.28,
      },
    ],
    bg: NAVY.bg,
    vignette: "rgba(3,9,20,0.35)",
    grid: "rgba(56, 189, 248,0.05)",
    gridLabel: "rgba(165,180,200,0.7)",
    context: "rgba(120,150,185,0)",
    roads: {
      major: "rgba(211,222,236,0.78)",
      primary: "rgba(159,180,208,0.72)",
      link: "rgba(138,160,190,0.66)",
      minor: "rgba(120,146,182,0.58)",
      local: "rgba(100,128,166,0.46)",
      service: "rgba(86,112,150,0.36)",
    },
    private: "rgba(140,160,190,0.32)",
    track: "rgba(170,150,120,0.32)",
    label: NAVY.text,
    labelHalo: "rgba(8, 20, 37,0.92)",
    scale: NAVY.muted,
  },
  "navy-vector": {
    name: "Dashboard navy (vector)",
    bg: NAVY.bg,
    land: NAVY.panel,
    water: "#050E1C",
    border: "rgba(56, 189, 248,0.75)",
    coast: "rgba(56, 189, 248,0.42)",
    river: "rgba(56, 189, 248,0.26)",
    vignette: "rgba(3,9,20,0.45)",
    grid: "rgba(56, 189, 248,0.05)",
    gridLabel: "rgba(165,180,200,0.6)",
    context: "rgba(120,150,185,0.16)",
    roads: {
      major: "#D3DEEC",
      primary: "#9FB4D0",
      link: "#8AA0BE",
      minor: "#6A84A8",
      local: "#4A6488",
      service: "#3A5274",
    },
    casing: {
      major: NAVY.bg,
      primary: NAVY.bg,
      link: NAVY.bg,
      minor: "#081629",
      local: "#09182C",
      service: "#09182C",
    },
    private: "rgba(140,160,190,0.4)",
    track: "rgba(170,150,120,0.4)",
    label: NAVY.text,
    labelHalo: "rgba(8, 20, 37,0.92)",
    scale: NAVY.muted,
  },
  "osm-vector": {
    name: "OpenStreetMap style (vector)",
    light: true,
    bg: "#F2EFE9",
    land: "#F2EFE9",
    water: "#AAD3DF",
    border: "rgba(130,100,150,0.85)",
    coast: "rgba(90,140,170,0.7)",
    river: "#AAD3DF",
    vignette: "rgba(255,255,255,0)",
    grid: "rgba(20, 35, 56,0.06)",
    gridLabel: "rgba(12, 26, 46,0.7)",
    context: "rgba(160,120,100,0.45)",
    roads: {
      major: "#E892A2",
      primary: "#FCD6A4",
      link: "#FCE2BE",
      minor: "#FFFFFF",
      local: "#FFFFFF",
      service: "#FFFFFF",
    },
    casing: {
      major: "#C9516F",
      primary: "#B98A42",
      link: "#C8A36A",
      minor: "#A9A9A9",
      local: "#BEBEBE",
      service: "#CFCFCF",
    },
    private: "rgba(150,150,150,0.6)",
    track: "rgba(150,110,60,0.6)",
    label: "#0C1A2E",
    labelHalo: "rgba(255,255,255,0.94)",
    scale: "#0C1A2E",
  },
  osm: {
    name: "OpenStreetMap",
    tiles: true,
    light: true,
    bg: "#F2EFE9",
    vignette: "rgba(255,255,255,0)",
    grid: "rgba(20, 35, 56,0.07)",
    gridLabel: "rgba(12, 26, 46,0.75)",
    context: "rgba(20, 35, 56,0)",
    roads: {
      major: "rgba(20, 35, 56,0.55)",
      primary: "rgba(20, 35, 56,0.5)",
      link: "rgba(20, 35, 56,0.42)",
      minor: "rgba(20, 35, 56,0.38)",
      local: "rgba(20, 35, 56,0.28)",
      service: "rgba(20, 35, 56,0.2)",
    },
    private: "rgba(20, 35, 56,0.25)",
    track: "rgba(120,95,60,0.3)",
    label: "#0C1A2E",
    labelHalo: "rgba(255,255,255,0.94)",
    scale: "#0C1A2E",
  },
  "osm-dark": {
    name: "OpenStreetMap (dark)",
    tiles: true,
    tileFilter: "invert(1) hue-rotate(180deg) brightness(0.88) contrast(0.92) saturate(0.55)",
    bg: "#0E1726",
    vignette: "rgba(3,9,20,0.3)",
    grid: "rgba(56, 189, 248,0.05)",
    gridLabel: "rgba(200,212,228,0.7)",
    context: "rgba(120,150,185,0)",
    roads: {
      major: "rgba(120,160,215,0.6)",
      primary: "rgba(110,150,205,0.55)",
      link: "rgba(100,140,195,0.5)",
      minor: "rgba(90,130,185,0.45)",
      local: "rgba(80,120,175,0.35)",
      service: "rgba(70,110,165,0.28)",
    },
    private: "rgba(120,140,170,0.3)",
    track: "rgba(150,135,110,0.3)",
    label: "#F8FAFC",
    labelHalo: "rgba(8, 20, 37,0.92)",
    scale: "#C9D4E3",
  },
  ops: {
    name: "Road data only, navy (offline)",
    bg: "#081425",
    land: "#0E223D",
    water: "#061120",
    border: "rgba(165,180,200,0.45)",
    coast: "rgba(56, 189, 248,0.35)",
    river: "rgba(56, 189, 248,0.25)",
    vignette: "rgba(3,9,20,0.55)",
    grid: "rgba(56, 189, 248,0.06)",
    gridLabel: "rgba(165,180,200,0.55)",
    context: "rgba(120,150,185,0.16)",
    roads: {
      major: "#5A7EAE",
      primary: "#4D6F9C",
      link: "#43638D",
      minor: "#36557D",
      local: "#2C4869",
      service: "#243D5B",
    },
    private: "rgba(120,140,170,0.35)",
    track: "rgba(150,135,110,0.35)",
    label: "#F8FAFC",
    labelHalo: "rgba(8, 20, 37,0.92)",
    scale: "#94A3B8",
  },
  night: {
    name: "Road data only, night (offline)",
    bg: "#02070F",
    land: "#0A1422",
    water: "#010409",
    border: "rgba(165,180,200,0.4)",
    coast: "rgba(56, 189, 248,0.3)",
    river: "rgba(56, 189, 248,0.2)",
    vignette: "rgba(0,0,0,0.6)",
    grid: "rgba(56, 189, 248,0.05)",
    gridLabel: "rgba(165,180,200,0.5)",
    context: "rgba(140,160,190,0.14)",
    roads: {
      major: "#8FB3E3",
      primary: "#7397C6",
      link: "#5F82AF",
      minor: "#4C6B94",
      local: "#3A5578",
      service: "#2E4562",
    },
    private: "rgba(140,160,190,0.35)",
    track: "rgba(170,150,120,0.35)",
    label: "#F8FAFC",
    labelHalo: "rgba(2,7,15,0.92)",
    scale: "#94A3B8",
  },
  paper: {
    name: "Road data only, light (offline)",
    light: true,
    tactical: true,
    bg: "#E9EEF4",
    land: "#E9EEF4",
    water: "#C5D6E6",
    border: "rgba(20, 35, 56,0.45)",
    coast: "rgba(20, 35, 56,0.35)",
    river: "#C5D6E6",
    vignette: "rgba(255,255,255,0)",
    grid: "rgba(20, 35, 56,0.09)",
    gridLabel: "rgba(20, 35, 56,0.5)",
    context: "rgba(20, 35, 56,0.12)",
    roads: {
      major: "#2E4B73",
      primary: "#46658F",
      link: "#5876A0",
      minor: "#7C93B3",
      local: "#A2B2C7",
      service: "#BAC6D5",
    },
    private: "rgba(20, 35, 56,0.25)",
    track: "rgba(120,95,60,0.35)",
    label: "#0C1A2E",
    labelHalo: "rgba(233,238,244,0.92)",
    scale: "#24364F",
  },
};

export const BASEMAPS = {
  ...STYLES,
  offline: {
    ...STYLES["navy-vector"],
    name: "Offline Map (no internet needed)",
    tactical: true,
    bg: "#0E1826",
    border: "rgba(148,163,184,0.4)",
    coast: "rgba(96,165,250,0.35)",
    river: "rgba(96,165,250,0.22)",
    vignette: "rgba(2,8,18,0.35)",
    grid: "rgba(148,163,184,0.10)",
    gridLabel: "rgba(186,198,214,0.6)",
    context: "rgba(96,165,250,0.14)",
    roads: {
      major: "#A9CCF5",
      primary: "#6FA6E8",
      link: "#5A93D8",
      minor: "#4677B4",
      local: "#355C8C",
      service: "#2A496E",
    },
    casing: {
      major: "#0A1320",
      primary: "#0A1320",
      link: "#0A1320",
      minor: "#0C1624",
      local: "#0D1826",
      service: "#0D1826",
    },
    label: "#E8EEF5",
    labelHalo: "rgba(4,12,24,0.92)",
  },
};

export const ROAD_GROUP = {
  motorway: "major",
  trunk: "major",
  primary: "primary",
  secondary: "primary",
  motorway_link: "link",
  trunk_link: "link",
  primary_link: "link",
  secondary_link: "link",
  tertiary_link: "link",
  tertiary: "minor",
  unclassified: "minor",
  residential: "local",
  living_street: "local",
  road: "local",
  service: "service",
  path: "service",
  cycleway: "service",
  track: "service",
  other: "service",
};

export const ROAD_WIDTH = {
  major: 2.8,
  primary: 2.2,
  link: 1.5,
  minor: 1.5,
  local: 1,
  service: 0.7,
};

export const ROAD_ORDER = ["service", "local", "minor", "link", "primary", "major"];

export const COLORS = {
  navy: "#081425",
  red: "#FF1744",
  redBright: "#FF5252",
  cyan: "#38BDF8",
  blue: "#3B82F6",
  green: "#22C55E",
  chartBaseline: "#0EA5E9",
  chartDisrupted: "#EF4444",
  white: "#F8FAFC",
  amber: "#F59E0B",
  restricted: "#F97316",
};

export const SERVICE_BAND_COLORS = ["#BAE6FD", "#38BDF8", "#0EA5E9", "#0369A1"];

export const SERVICE_BAND_LABELS = ["0-1 km", "1-3 km", "3-5 km", "5-10 km"];

export const GAP_COLORS = ["#4FA3FF", "#FF8C00", "#B71C1C", "#7F8A97"];

export const NEAREST_ROUTE_COLOR = "#C2185B";

export const IMPACT_COLORS = ["#4FA3FF", "#FFB300", "#FF8C00", "#B71C1C"];

export const IMPACT_LABELS = [
  "Accessible",
  "Reduced Accessibility",
  "Significant Accessibility Reduction",
  "Disconnected (No Accessible Route Found)",
];

export const CATEGORIES = {
  hospital: {
    color: "#DC2626",
    label: "Hospital",
    plural: "Hospital",
  },
  clinic: {
    color: "#DB2777",
    label: "Health clinic",
    plural: "Health Clinics",
  },
  police: {
    color: "#2563EB",
    label: "Police",
    plural: "Police Stations",
  },
  fire: {
    color: "#EA580C",
    label: "Fire and rescue",
    plural: "Fire and Rescue Stations",
  },
  apm: {
    color: "#7C3AED",
    label: "Civil defence (APM)",
    plural: "Civil Defence (APM/JPAM)",
  },
};

export const CONGESTION_COLORS = ["#4FA3FF", "#FFB300", "#FF8C00", "#FF1744"];

export const CONGESTION_LABELS = [
  "Normal road conditions (85% or more of free-flow speed)",
  "Light congestion (60 to 85%)",
  "Moderate congestion (35 to 60%)",
  "Critical congestion (under 35%)",
];

export const congestionClass = (t) => {
  if (t >= 0.85) {
    return 0;
  }
  if (t >= 0.6) {
    return 1;
  }
  if (t >= 0.35) {
    return 2;
  }
  return 3;
};

export const INCIDENT_COLORS = ["#94A3B8", "#F59E0B", "#F08A3C", "#D6336C", "#EF4444"];

export const DEFAULT_LAYERS = {
  roads: true,
  context: true,
  health: true,
  police: true,
  fire: true,
  apm: true,
  boundary: true,
  population: true,
  closures: true,
  scenario: true,
  routes: true,
  service: true,
  impact: true,
  linked: true,
  traffic: true,
  incidents: true,
  trafficTiles: true,
};

export const EMPTY_OVERLAYS = {
  analysisRight: null,
  analysisLeft: null,
  closed: [],
  closedVerified: [],
  restricted: [],
  reopened: [],
  pending: null,
  disruptionShapes: [],
  selectedEdges: [],
  highlightEdges: [],
  routePrimary: null,
  routeRole: "original",
  routeBaseline: null,
  routeAlternative: null,
  measure: null,
  disruptionMarkers: [],
  heat: null,
  selectedFacility: null,
  focusFacilities: null,
  origin: null,
  destination: null,
  boundary: null,
  population: null,
  drawing: null,
  trafficSpeeds: null,
  incidents: null,
  routeOptions: null,
  routeCongestion: null,
  userLocation: null,
  tomtomRoutes: null,
  sourceFeatures: null,
  helpRoutes: null,
  reportPoint: null,
  signals: null,
};

export const CATEGORY_LAYER = {
  hospital: "health",
  clinic: "health",
  police: "police",
  fire: "fire",
  apm: "apm",
};
