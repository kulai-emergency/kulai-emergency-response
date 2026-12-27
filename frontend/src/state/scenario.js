export const DISRUPTION_TYPES = [
  "Traffic Accident",
  "Traffic Congestion",
  "Flooding",
  "Fire Incident",
  "Landslide",
  "Road Maintenance",
  "Other Emergency Hazards",
];

const OLD_TYPE_NAMES = {
  "Fire Emergency": "Fire Incident",
  "Hazardous Material Incident": "Other Emergency Hazards",
  "Other Emergency Disruption": "Other Emergency Hazards",
};

function normaliseType(type) {
  if (DISRUPTION_TYPES.includes(type)) {
    return type;
  }
  return OLD_TYPE_NAMES[type] ?? "Other Emergency Hazards";
}

export function migrateScenario(t) {
  return {
    ...t,
    disruptions: t.disruptions.map((e) => ({
      ...e,
      type: normaliseType(e.type),
      condition: e.condition ?? (e.status === "closed" ? "complete" : "reduced"),
    })),
  };
}

export const CONDITION_LABELS = {
  complete: "Complete closure",
  partial: "Partial closure",
  reduced: "Reduced speed",
};

export const BOUNDARY_NOTE =
  "Approximate historical administrative boundary (GADM-derived, 2017 conversion), not a verified official boundary";

export const nowIso = () => new Date().toISOString();

export const newId = () => Math.random().toString(36).slice(2, 10);

export function newScenario(t = "Untitled disruption scenario") {
  return {
    id: newId(),
    name: t,
    disruptions: [],
    thresholdKm: 5,
    category: "all",
    createdAt: nowIso(),
    updatedAt: nowIso(),
  };
}
