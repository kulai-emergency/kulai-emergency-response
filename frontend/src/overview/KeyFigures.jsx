import {
  LuActivity,
  LuBuilding2,
  LuMap,
  LuRoute,
  LuShieldAlert,
  LuSiren,
  LuTrafficCone,
  LuTriangleAlert,
  LuUsers,
} from "react-icons/lu";
import { categoryLabel, getData, studyArea, useResults } from "../state/analysis.js";
import { goToSection, setState, useStore } from "../state/store.js";

function KeyFigure({ label, value, unit, foot, tone = "orange", icon, na }) {
  return (
    <div className={`intel tone-${tone}${na ? " na" : ""}`}>
      <div className="intel-h">
        <span className="intel-ic" aria-hidden="true">
          {icon}
        </span>
        {label}
      </div>
      <div className="intel-v">
        {na ? (
          <span className="intel-na">Not available</span>
        ) : (
          <>
            {value}
            {unit && <small>{unit}</small>}
          </>
        )}
      </div>
      <div className="intel-f">{foot}</div>
    </div>
  );
}

export function KeyFigures() {
  let t = getData();
  useResults((x) => x?.ms);
  let e = studyArea();
  let a = useResults((x) => x?.gap ?? null);
  let r = useResults((x) => x?.population ?? null);
  let i = useStore((x) => x.scenario.thresholdKm);
  let n = useStore((x) => x.scenario.category);
  let o = useStore((x) => x.scenario.disruptions);
  let l = useStore((x) => x.traffic);
  let c = o.filter((x) => !x.reopened && !x.statusUnknown);
  let length = c.filter((x) => x.source === "Simulated").length;
  let d = l.status === "ok" && !!l.incidentsAt;
  let h = Number(t.population.value_raw);
  let u = a ? a.lengthKm.reduce((acc, item) => acc + item, 0) : 0;
  let g = a ? a.lengthKm[1] + a.lengthKm[2] : 0;
  let p = Object.values(t.audit.graph.length_km_by_class).reduce((acc, item) => acc + item, 0);
  return (
    <section className="card intel-card" aria-label="Key figures">
      <div className="card-title">
        <LuActivity size={16} />
        Key figures
      </div>
      <div className="card-sub">
        From the loaded data and the current scenario. A figure without its data source says so.
      </div>
      <div className="intel-grid">
        <KeyFigure
          label="Emergency facilities"
          icon=<LuBuilding2 size={14} />
          value={t.facilities.length}
          foot=<>
            {e ? `${e.facilitiesInside} inside the study area` : "Study area not loaded"}; EMERGENCY
            SERVICE.kml
          </>
        />
        <KeyFigure
          label="Road network"
          icon=<LuMap size={14} />
          value={
            e
              ? e.roadKm.toLocaleString("en-MY", {
                  maximumFractionDigits: 0,
                })
              : p.toLocaleString("en-MY", {
                  maximumFractionDigits: 0,
                })
          }
          unit="km"
          foot={
            e
              ? `Inside the Kulai District Boundary (OpenStreetMap); ${p.toLocaleString("en-MY", {
                  maximumFractionDigits: 0,
                })} km in the whole extract`
              : "Whole OpenStreetMap extract"
          }
          tone="steel"
        />
        <KeyFigure
          label="Live traffic incidents"
          icon=<LuTrafficCone size={14} />
          value={l.incidents.length}
          tone="red"
          na={!d}
          foot={
            d
              ? l.incidents.length
                ? "Reported by TomTom in the last request, inside the study area"
                : "None in the last TomTom request; not proof that there are none"
              : `Live traffic is off: ${l.message || "not connected"}`
          }
        />
        <KeyFigure
          label="Road disruptions"
          icon=<LuTriangleAlert size={14} />
          value={c.length}
          tone={c.length ? "red" : "steel"}
          foot={
            c.length
              ? `${length} simulated, ${c.length - length} reported or live; current scenario`
              : "No disruption applied in the current scenario"
          }
        />
        <KeyFigure
          label="Population coverage"
          icon=<LuUsers size={14} />
          tone="pink"
          na={!r || !r.total}
          value={r && r.total ? ((100 * r.withinTDis) / r.total).toFixed(1) : ""}
          unit="%"
          foot={
            r && r.total
              ? `Within ${i} km by road (scenario applied), of ${r.total.toLocaleString("en-MY")} people in the uploaded layer`
              : `${Number.isFinite(h) ? `${h.toFixed(1)} thousand people (DOSM district total) have no locations` : "No population figure"}; upload a population layer with locations`
          }
        />
        <KeyFigure
          label="Roads with poor access"
          icon=<LuShieldAlert size={14} />
          tone="red"
          na={!a}
          value={g.toFixed(1)}
          unit="km"
          foot={
            a
              ? `Road beyond ${i} km or cut off from ${categoryLabel(n).toLowerCase()} (${u ? ((100 * g) / u).toFixed(1) : "0.0"}% of counted road), current scenario`
              : "Analysis not ready"
          }
        />
      </div>
    </section>
  );
}

function TaskCard({ title, desc, status, detail, action, onAction, icon }) {
  return (
    <article className={`mission st-${status.tone}`} aria-label={title}>
      <header className="mission-h">
        <span className="mission-t">
          <span className="mission-ic" aria-hidden="true">
            {icon}
          </span>
          {title}
        </span>
        <span className={`mission-st st-${status.tone}`} title={status.meter}>
          {status.label}
        </span>
      </header>
      <p className="mission-d">{desc}</p>
      <div className="mission-x">{detail}</div>
      <button type="button" className="btn sm mission-go" onClick={onAction}>
        {action}
      </button>
    </article>
  );
}

export function MainTasks() {
  let t = useStore((v) => v.traffic);
  let e = useStore((v) => v.scenario.disruptions);
  let a = useStore((v) => v.scenario.name);
  let r = useStore((v) => v.scenario.thresholdKm);
  let i = useStore((v) => v.route.destPoint);
  let n = useResults((v) => v?.gap ?? null);
  let o = useResults((v) => v?.route ?? null);
  let l = e.filter((v) => !v.reopened && !v.statusUnknown);
  let c = t.status === "ok";
  let s = n ? n.lengthKm.reduce((acc, item) => acc + item, 0) : 0;
  let level = n && s ? n.lengthKm[0] / s : 0;
  let h = n ? n.lengthKm[1] + n.lengthKm[2] : 0;
  let u = o?.active?.status === "ok";
  let g = o?.alternative?.route ?? null;
  let p = c
    ? {
        label: "On",
        tone: "live",
        level: 1,
        meter: "Live traffic feed: connected",
      }
    : {
        label: "Off",
        tone: "off",
        level: 0,
        meter: "Live traffic feed: not connected",
      };
  let meter = `${(level * 100).toFixed(1)}% of counted road within ${r} km of a facility`;
  let y = n
    ? h > 0.05 * s
      ? {
          label: "Gaps found",
          tone: "alert",
          level,
          meter,
        }
      : {
          label: "Covered",
          tone: "ok",
          level,
          meter,
        }
    : {
        label: "Waiting",
        tone: "off",
        level: 0,
        meter: "Accessibility analysis not ready",
      };
  let m = l.length
    ? {
        label: `${l.length} active`,
        tone: "alert",
        level: Math.min(1, l.length / 10),
        meter: `${l.length} disruption(s) active`,
      }
    : {
        label: "None",
        tone: "off",
        level: 0,
        meter: "No disruption active",
      };
  let f = i
    ? u
      ? g
        ? {
            label: "2 routes ready",
            tone: "ok",
            level: 1,
            meter: "Route and alternative found",
          }
        : {
            label: "Route ready",
            tone: "ok",
            level: 2 / 3,
            meter: "Route found, no alternative needed or found",
          }
      : {
          label: "No route",
          tone: "alert",
          level: 1 / 3,
          meter: "Incident set, no route found",
        }
    : {
        label: "Choose an incident",
        tone: "warn",
        level: 0,
        meter: "No incident location set",
      };
  return (
    <section className="card missions-card" aria-label="Main tasks">
      <div className="card-title">
        <LuSiren size={16} />
        Main tasks
      </div>
      <div className="card-sub">
        Each button opens the part of the dashboard for that task. The status comes from the current data and
        scenario.
      </div>
      <div className="mission-grid">
        <TaskCard
          title="Check live traffic"
          icon=<LuTrafficCone size={16} />
          desc="See traffic conditions and congested roads."
          status={p}
          detail={
            c
              ? `${t.incidents.length} incident(s) in the last update; congestion layer from TomTom`
              : "Live traffic comes from the dashboard server; it is not available here, so no congestion is shown."
          }
          action="Open live traffic"
          onAction={() => {
            goToSection("overview");
            setTimeout(
              () =>
                document.getElementById("live-traffic")?.scrollIntoView({
                  behavior: "smooth",
                  block: "start",
                }),
              60,
            );
          }}
        />
        <TaskCard
          title="Find areas with poor access"
          icon=<LuShieldAlert size={16} />
          desc="Find roads that emergency services cannot reach quickly."
          status={y}
          detail={
            n
              ? `${h.toFixed(1)} km of road beyond ${r} km or cut off; ${(level * 100).toFixed(1)}% within reach`
              : "Analysis not ready"
          }
          action="Show service gaps"
          onAction={() => {
            setState({
              analysisView: "gap",
            });
            goToSection("accessibility");
          }}
        />
        <TaskCard
          title="Simulate a road closure"
          icon=<LuTriangleAlert size={16} />
          desc="Close or slow roads for an accident, flood or other hazard."
          status={m}
          detail={
            l.length ? `"${a}": ${l.length} disruption(s) applied` : "No disruption applied: normal network"
          }
          action="Open simulator"
          onAction={() => goToSection("gis-map")}
        />
        <TaskCard
          title="Plan an emergency route"
          icon=<LuRoute size={16} />
          desc="Get the route from a facility to an incident, and an alternative."
          status={f}
          detail={
            i
              ? u
                ? `Shortest ${(o.active.lengthM / 1000).toFixed(1)} km${g ? `; alternative ${(g.lengthM / 1000).toFixed(1)} km` : ""}`
                : "No Accessible Route Found"
              : "Pick an incident location to plan routes"
          }
          action="Plan routes"
          onAction={() => goToSection("road-simulation")}
        />
      </div>
    </section>
  );
}
