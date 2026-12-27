const feedUrl = null;

export async function checkClosureFeed() {
  let checkedAt = new Date().toISOString();
  if (!feedUrl) {
    return {
      status: "not-connected",
      message: "Live road closure feed not connected.",
      closures: [],
      checkedAt,
    };
  }
  try {
    let e = await feedUrl.fetchClosures();
    return {
      status: "connected",
      message: `${feedUrl.name}: ${e.length} record(s)`,
      closures: e,
      checkedAt,
    };
  } catch (error) {
    return {
      status: "error",
      message: `${feedUrl.name} failed: ${error.message}`,
      closures: [],
      checkedAt,
    };
  }
}

export const TRAFFIC_STATUS_OFF = {
  connected: false,
  label: "Live traffic not connected",
  detail:
    "Travel times are modelled from OSM maxspeed where tagged, otherwise from the documented speed assumptions.",
};
