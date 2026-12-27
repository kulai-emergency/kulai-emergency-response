export const fmtDist = (t, e = 2) => {
  if (t == null || !Number.isFinite(t)) {
    return "—";
  }
  if (Math.abs(t) < 1000) {
    return `${Math.round(t)} m`;
  }
  return `${(t / 1000).toFixed(e)} km`;
};

export const fmtTime = (timeS) => {
  if (timeS == null || !Number.isFinite(timeS)) {
    return "—";
  }
  if (timeS < 60) {
    return `${Math.round(timeS)} s`;
  }
  return `${(timeS / 60).toFixed(1)} min`;
};

export const fmtDelta = (t, e) => (t > 0 ? "+" : t < 0 ? "−" : "±") + e(Math.abs(t));

export const fmtDateTime = (t) => {
  if (t) {
    return new Date(t).toLocaleString("en-MY", {
      timeZone: "Asia/Kuala_Lumpur",
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  }
  return "—";
};
