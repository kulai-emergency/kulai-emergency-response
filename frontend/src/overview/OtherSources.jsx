import { useState } from "react";
import { LuDatabase } from "react-icons/lu";
import { getMap } from "../state/analysis.js";
import { useStore } from "../state/store.js";
import { addReportedClosure, clearSource, loadSource } from "../traffic/live.js";

const fmtRetrieved = (t) =>
  new Date(t).toLocaleString("en-MY", {
    timeZone: "Asia/Kuala_Lumpur",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

function geometryPoint({ coordinates }) {
  while (Array.isArray(coordinates) && Array.isArray(coordinates[0])) {
    coordinates = coordinates[0];
  }
  if (Array.isArray(coordinates) && typeof coordinates[0] === "number") {
    return [coordinates[0], coordinates[1]];
  }
  return null;
}

function propertySummary(t) {
  return (
    Object.entries(t)
      .filter(([, e]) => e !== null && e !== "" && typeof e !== "object")
      .slice(0, 4)
      .map(([e, a]) => `${e}: ${String(a).slice(0, 40)}`)
      .join("; ") || "no attributes"
  );
}

function SourceBlock({ name, title, st, server }) {
  let [i, setI] = useState(false);
  let st_data = st.data;
  let l = st_data ? (i ? st_data.features : st_data.features.slice(0, 5)) : [];
  return (
    <div className="group src-block" data-source={name}>
      <div className="row wrap">
        <b className="grow">{title}</b>
        {st.status !== "ok" ? (
          <button
            className="btn sm"
            type="button"
            disabled={!server || st.status === "loading"}
            onClick={() => {
              loadSource(name);
            }}
          >
            {st.status === "loading" ? "Loading…" : "Load"}
          </button>
        ) : (
          <button className="btn sm ghost" type="button" onClick={() => clearSource(name)}>
            Hide
          </button>
        )}
      </div>
      {name === "llm" && (
        <div className="note">
          Lembaga Lebuhraya Malaysia feature layer (TMP_LLM/2). Its records and update frequency are
          unverified: they are shown as reported and change the analysis only if you add a record yourself.
        </div>
      )}
      {name === "historical" && (
        <div className="note">
          Historical incident records from a file on GitHub. Historical only, never shown as live traffic.
        </div>
      )}
      {!server && (
        <div className="note">Needs the dashboard's traffic server (open it with Buka-Dashboard-Trafik).</div>
      )}
      {st.status === "error" && (
        <div className="note box" role="alert">
          {st.message}
        </div>
      )}
      {st_data && (
        <>
          <div className="note">
            {st_data.recordsInArea} of {st_data.recordsTotal} record
            {st_data.recordsTotal === 1 ? "" : "s"} in the Kulai box
            {st_data.recordsWithoutCoordinates
              ? ` (${st_data.recordsWithoutCoordinates} without coordinates, not shown)`
              : ""}
            ; retrieved {fmtRetrieved(st_data.retrievedAt)} (Malaysia time).
            {st_data.sourceTimestampInData ? ` Timestamp in the data: ${st_data.sourceTimestampInData}.` : ""}
            {st_data.sourceTimestampConfigured
              ? ` Source timestamp in the source list: ${fmtRetrieved(st_data.sourceTimestampConfigured)}.`
              : ""}
          </div>
          {st_data.recordsInArea === 0 && (
            <div className="note">No records in this area. That is not proof that there were none.</div>
          )}
          {l.length > 0 && (
            <ul className="inc-list">
              {l.map((c, s) => (
                <li key={s}>
                  <span className={`inc-dot src-${name}`} aria-hidden="true" />
                  <span className="grow">
                    {propertySummary(c.properties ?? {})}
                    <span className="faint"> ({c.geometry.type})</span>
                  </span>
                  {name === "llm" && (
                    <button
                      className="btn sm ghost"
                      type="button"
                      onClick={() => addReportedClosure(st_data.features.indexOf(c))}
                    >
                      Add as closure
                    </button>
                  )}
                  <button
                    className="btn sm ghost"
                    type="button"
                    onClick={() => {
                      let d = geometryPoint(c.geometry);
                      if (d) {
                        getMap()?.flyTo(d[0], d[1], 15);
                      }
                    }}
                  >
                    View
                  </button>
                </li>
              ))}
            </ul>
          )}
          {st_data.features.length > 5 && (
            <button className="btn sm ghost" type="button" onClick={() => setI(!i)}>
              {i ? "Show fewer" : `Show all ${st_data.features.length}`}
            </button>
          )}
        </>
      )}
    </div>
  );
}

export function OtherSources() {
  let t = useStore((a) => a.sources);
  let server = useStore((a) => !!a.traffic.serverInfo);
  return (
    <div className="card other-sources" id="other-sources">
      <div className="card-title">
        <LuDatabase size={16} />
        Other traffic sources
      </div>
      <div className="card-sub">
        From the dashboard's source list (kulai_traffic_sources.json), loaded only when you ask.
      </div>
      <SourceBlock name="llm" title="LLM road closures" st={t.llm} server={server} />
      <SourceBlock name="historical" title="Historical traffic incidents" st={t.historical} server={server} />
      <div className="group">
        <b>ArcGIS World Traffic</b>
        <div className="note">
          Not connected: it needs an eligible ArcGIS account and is for display only (it cannot supply routing
          speeds).
        </div>
      </div>
    </div>
  );
}
