import { LuNavigation, LuSiren } from "react-icons/lu";
import { nearestHelp, setReport } from "../emergency/signals.js";
import { CATEGORIES } from "./styles.js";
import { useResults } from "../state/analysis.js";
import { goToSection, setState, useStore } from "../state/store.js";
import { MarkerIcon } from "../ui/controls.jsx";
import { fmtDist } from "../ui/format.js";

const fmtMinutes = (etaS) => `${Math.max(1, Math.round(etaS / 60))} min`;

export function NearestHelpList({ lon, lat, compact = false }) {
  useResults((n) => n?.version ?? 0);
  let r = nearestHelp(lon, lat);
  if (!r) {
    return <div className="note">No routable road within 5 km of this place.</div>;
  }
  let r_perCategory = r.perCategory;
  return (
    <div className="nearest" aria-label="Nearest emergency facilities by road">
      {!r.inArea && (
        <div className="note box">
          This place is outside the Kulai area served by the dashboard; signals cannot be sent from here.
        </div>
      )}
      {r_perCategory.length === 0 && (
        <div className="note box">No facility can reach this place by road under the current scenario.</div>
      )}
      <ul className="nearest-list">
        {r_perCategory.map((n, o) => (
          <li key={n.facility.id} className={o === 0 ? "first" : ""} data-facility={n.facility.id}>
            <MarkerIcon cat={n.facility.category} size={compact ? 16 : 18} />
            <span className="grow">
              <b>{n.facility.name}</b>
              <span className="faint"> {CATEGORIES[n.facility.category].label}</span>
            </span>
            <span
              className="nearest-eta num"
              title="Modelled drive time and road distance under the current scenario"
            >
              {fmtMinutes(n.etaS)}
              <small>{fmtDist(n.distM, 1)}</small>
            </span>
            {!compact && (
              <button
                className="btn sm ghost icon"
                type="button"
                aria-label={`Route from ${n.facility.name}`}
                title="Open this route in Road Simulation"
                onClick={() => {
                  setState((l) => ({
                    route: {
                      ...l.route,
                      originMode: "facility",
                      originFacilityId: n.facility.id,
                      destPoint: [lon, lat],
                      objective: "time",
                      option: 0,
                    },
                  }));
                  goToSection("road-simulation");
                }}
              >
                <LuNavigation size={13} />
              </button>
            )}
          </li>
        ))}
      </ul>
      {r.unreachable.length > 0 && (
        <div className="note">
          No road route under the current scenario from: {r.unreachable.map((n) => n.name).join(", ")}.
        </div>
      )}
      <div className="note">
        Nearest of each kind by modelled drive time on the road network (current scenario)
        {r.grid ? `; grid ${r.grid}` : ""}.
      </div>
    </div>
  );
}

export function NearestHelpBlock({ lon, lat, label, onDone }) {
  let i = useStore(
    (n) => !!n.emergency.report && n.emergency.report.lon === lon && n.emergency.report.lat === lat,
  );
  return (
    <div className="group nearest-block">
      <div className="sub-h">
        <LuSiren size={14} />
        Nearest emergency help
      </div>
      <NearestHelpList lon={lon} lat={lat} compact />
      <div className="acts">
        <button
          className="btn sm primary"
          type="button"
          onClick={() => {
            setReport(lon, lat, label);
            onDone();
            goToSection("emergency");
          }}
        >
          Send emergency signal
        </button>
        <button
          className="btn sm ghost"
          type="button"
          aria-pressed={i}
          onClick={() => setReport(lon, lat, label)}
        >
          Show routes
        </button>
      </div>
    </div>
  );
}
