const NOMINATIM_URL = "https://nominatim.openstreetmap.org/search";

let lastPlaceSearch = 0;

export async function searchPlaces(t, e, a) {
  let r = Math.max(0, 1100 - (Date.now() - lastPlaceSearch));
  if (r) {
    await new Promise((resolve) => setTimeout(resolve, r));
  }
  lastPlaceSearch = Date.now();
  let [i, n, o, l] = e;
  let c = `${NOMINATIM_URL}?format=jsonv2&limit=8&countrycodes=my&accept-language=en,ms&q=${encodeURIComponent(t)}&viewbox=${i.toFixed(3)},${l.toFixed(3)},${o.toFixed(3)},${n.toFixed(3)}`;
  let s;
  try {
    s = await fetch(c, {
      signal: a,
      headers: {
        Accept: "application/json",
      },
    });
  } catch (error) {
    if (error.name === "AbortError") {
      throw error;
    }
    let u = typeof location !== "undefined" ? location.hostname : "";
    throw new Error(
      /claude\.(ai|com)|claudeusercontent|anthropic/.test(u)
        ? "Place search needs the internet: the claude.ai viewer does not allow this page to contact OpenStreetMap. Open the dashboard with the launcher."
        : "OpenStreetMap place search could not be reached (offline or blocked).",
    );
  }
  if (!s.ok) {
    throw new Error(
      `OpenStreetMap place search answered HTTP ${s.status}${s.status === 429 ? " (too many searches; wait a moment)" : ""}.`,
    );
  }
  let d = await s.json();
  return (Array.isArray(d) ? d : [])
    .map((h) => {
      let u = String(h.display_name ?? "").split(", ");
      let g = h.name || u[0] || "Unnamed place";
      return {
        name: g,
        detail: u
          .filter((p) => p !== g)
          .slice(0, 3)
          .join(", "),
        lon: Number(h.lon),
        lat: Number(h.lat),
        kind: [h.category, h.type].filter(Boolean).join(": "),
      };
    })
    .filter((h) => Number.isFinite(h.lon) && Number.isFinite(h.lat));
}

export function getLocation() {
  return new Promise((resolve, reject) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      return reject(new Error("This browser cannot share its location."));
    }
    navigator.geolocation.getCurrentPosition(
      (a) =>
        resolve({
          lon: a.coords.longitude,
          lat: a.coords.latitude,
          accuracy: a.coords.accuracy,
        }),
      (a) =>
        reject(
          new Error(
            a.code === 1
              ? "Location permission was not given (or this viewer does not allow it, as inside claude.ai)."
              : "Your location could not be found.",
          ),
        ),
      {
        enableHighAccuracy: true,
        timeout: 12000,
        maximumAge: 30000,
      },
    );
  });
}
