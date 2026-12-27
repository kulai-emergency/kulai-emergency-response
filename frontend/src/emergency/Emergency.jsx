import { useState } from "react";
import {
  LuBellRing,
  LuCircleAlert,
  LuLocateFixed,
  LuMapPin,
  LuRadioTower,
  LuSend,
  LuTrash2,
  LuX,
} from "react-icons/lu";
import {
  EMERGENCY_TYPES,
  NEARBY_MINUTES,
  STATUS_LABELS,
  askNotifications,
  clearLocalSignals,
  clearReport,
  consoleMatches,
  emergencyLabel,
  recipientsFor,
  respondToSignal,
  sendSignal,
  setConsole,
  setReport,
} from "./signals.js";
import { NearestHelpList } from "../map/NearestHelp.jsx";
import { gridRef } from "../map/grid.js";
import { getLocation } from "../map/places.js";
import { CATEGORIES } from "../map/styles.js";
import { useNow } from "../road/RouteParts.jsx";
import { getData, getMap, useResults } from "../state/analysis.js";
import { goToSection, setState, toast, useStore } from "../state/store.js";
import { MarkerIcon, Toggle } from "../ui/controls.jsx";
import { fmtDateTime, fmtDist } from "../ui/format.js";

const fmtEta = (t) => {
  if (t === null) {
    return "no road route";
  }
  return `${Math.max(1, Math.round(t / 60))} min`;
};

const facilityName = (t) => getData()?.facilities.find((e) => e.id === t)?.name ?? t;

const fmtSignalTime = (t) =>
  new Date(t).toLocaleTimeString("en-MY", {
    timeZone: "Asia/Kuala_Lumpur",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

export function EmergencySection() {
  return (
    <>
      <div className="note box disclaimer" role="note">
        <LuCircleAlert size={14} />
        <span>
          Student demonstration. These signals do not reach the police, Bomba, hospitals or any real emergency
          service. In a real emergency call <b>999</b>.
        </span>
      </div>
      <ReportForm />
      <FacilityConsole />
      <SignalList />
    </>
  );
}

function LinkStatus() {
  let t = useStore((r) => r.emergency);
  let e = t.link === "server" ? (t.live ? "green" : "amber") : t.link === "local" ? "amber" : "";
  let a =
    t.link === "server"
      ? t.live
        ? "All devices (server)"
        : "Reconnecting"
      : t.link === "local"
        ? "This browser only"
        : "Checking…";
  return (
    <div className="row wrap signal-link">
      <span className={`badge ${e}`}>
        <LuRadioTower size={12} /> {a}
      </span>
      <span className="note grow">{t.message}</span>
    </div>
  );
}

function ReportForm() {
  let t = useStore((h) => h.emergency.report);
  let e = useStore((h) => h.emergency.sending);
  let a = useStore((h) => h.emergency.sent);
  let r = useStore((h) => h.emergency.signals);
  useResults((h) => h?.version ?? 0);
  let [i, setI] = useState("accident");
  let [o, setO] = useState("");
  let c = t ? recipientsFor(i, t.lon, t.lat) : [];
  let s = r.filter((h) => a.includes(h.id)).slice(0, 3);
  let d = async () => {
    try {
      let h = await getLocation();
      setState({
        userLocation: {
          ...h,
          at: new Date().toISOString(),
        },
      });
      setReport(h.lon, h.lat, `Your location (about ${Math.round(h.accuracy)} m)`);
      getMap()?.flyTo(h.lon, h.lat, 14.5);
    } catch (error) {
      toast(error.message, "warn");
    }
  };
  return (
    <div className="card report-card" id="report-emergency">
      <div className="card-title">
        <LuMapPin size={16} />
        Report an emergency
      </div>
      <div className="card-sub">
        For the public: click the place of the emergency on the map, or use your location. The nearest
        facilities by road are listed, and the signal goes to the right ones for the type of emergency.
      </div>
      <LinkStatus />
      <div className="row wrap">
        <button
          className="btn sm"
          type="button"
          onClick={() => {
            d();
          }}
        >
          <LuLocateFixed size={13} />
          Use my location
        </button>
        {t && (
          <button className="btn sm ghost" type="button" onClick={clearReport}>
            <LuX size={13} />
            Clear place
          </button>
        )}
      </div>
      {!t && <div className="empty-hint">Click any place on the map to choose the emergency location.</div>}
      {t && (
        <>
          <dl className="kv">
            <dt>Place</dt>
            <dd>{t.label}</dd>
            <dt>Coordinates</dt>
            <dd className="num">
              {t.lat.toFixed(6)}° N, {t.lon.toFixed(6)}° E
              {gridRef(t.lon, t.lat) ? `, grid ${gridRef(t.lon, t.lat)}` : ""}
            </dd>
          </dl>
          <div className="sub-h">Nearest emergency facilities</div>
          <NearestHelpList lon={t.lon} lat={t.lat} />
          <div className="group">
            <div className="field">
              <label htmlFor="em-type">Type of emergency</label>
              <select id="em-type" className="select" value={i} onChange={(h) => setI(h.target.value)}>
                {EMERGENCY_TYPES.map((h) => (
                  <option key={h.id} value={h.id}>
                    {h.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="em-note">What is happening (optional)</label>
              <input
                id="em-note"
                className="input"
                maxLength={200}
                value={o}
                placeholder="e.g. two cars, one person injured"
                onChange={(h) => setO(h.target.value)}
              />
            </div>
            <div className="note">
              Goes to the nearest{" "}
              {EMERGENCY_TYPES.find((h) => h.id === i)
                .cats.map((h) => CATEGORIES[h].label.toLowerCase())
                .join(", ")}{" "}
              and to any of these within {NEARBY_MINUTES} min by road
              {c.length ? `: ${c.map((h) => facilityName(h.facilityId)).join(", ")}` : ""}.
            </div>
            <button
              className="btn primary send-signal"
              type="button"
              disabled={e || !c.length}
              onClick={() => {
                sendSignal(i, o).then((h) => {
                  if (h) {
                    setO("");
                  }
                });
              }}
            >
              <LuSend size={14} />
              {e ? "Sending…" : "Send emergency signal"}
            </button>
          </div>
        </>
      )}
      {s.length > 0 && (
        <div className="group">
          <div className="sub-h">Your signals</div>
          {s.map((s_1) => (
            <SignalCard key={s_1.id} s={s_1} />
          ))}
        </div>
      )}
    </div>
  );
}

function SignalCard({ s: s_1, facilityId, etaS, distM, addressed }) {
  let n = Object.entries(s_1.statuses);
  let o = facilityId ? s_1.statuses[facilityId]?.status : undefined;
  let l = (c) => facilityId && void respondToSignal(s_1.id, facilityId, c);
  return (
    <div
      className={`signal-row${o === "resolved" || n.some(([, c]) => c.status === "resolved") ? " done" : ""}`}
      data-signal={s_1.id}
    >
      <div
        className="row"
        style={{
          alignItems: "flex-start",
        }}
      >
        <span className="signal-dot" aria-hidden="true">
          !
        </span>
        <div className="grow">
          <b>{emergencyLabel(s_1.type)}</b>{" "}
          <span className="faint">
            {fmtSignalTime(s_1.createdAt)}
            {s_1.grid ? `, grid ${s_1.grid}` : ""}
            {s_1.source === "local" ? ", this browser only" : ""}
          </span>
          {facilityId && (
            <div className="faint">
              {addressed ? "Sent to your facility" : "Near your facility (not addressed to it)"}
              {etaS !== undefined
                ? `: ${fmtEta(etaS ?? null)}${distM ? `, ${fmtDist(distM, 1)}` : ""} by road from you`
                : ""}
            </div>
          )}
          {s_1.note && <div className="signal-note">“{s_1.note}”</div>}
          <div className="faint">
            To:{" "}
            {s_1.recipients
              .map(
                (c) =>
                  `${facilityName(c.facilityId)}${s_1.statuses[c.facilityId] ? ` (${STATUS_LABELS[s_1.statuses[c.facilityId].status].toLowerCase()} ${fmtSignalTime(s_1.statuses[c.facilityId].at)})` : ""}`,
              )
              .join(", ")}
          </div>
          {n
            .filter(([c]) => !s_1.recipients.some((s) => s.facilityId === c))
            .map(([c, s]) => (
              <div key={c} className="faint">
                {facilityName(c)}: {STATUS_LABELS[s.status].toLowerCase()} {fmtSignalTime(s.at)}
              </div>
            ))}
        </div>
      </div>
      <div className="acts">
        <button className="btn sm ghost" type="button" onClick={() => getMap()?.flyTo(s_1.lon, s_1.lat, 15)}>
          Show on map
        </button>
        {facilityId && (
          <>
            <button
              className="btn sm cyan"
              type="button"
              onClick={() => {
                setState((c) => ({
                  route: {
                    ...c.route,
                    originMode: "facility",
                    originFacilityId: facilityId,
                    destPoint: [s_1.lon, s_1.lat],
                    objective: "time",
                    option: 0,
                  },
                }));
                goToSection("road-simulation");
              }}
            >
              Route to incident
            </button>
            {o !== "acknowledged" && o !== "responding" && o !== "resolved" && (
              <button className="btn sm" type="button" onClick={() => l("acknowledged")}>
                Acknowledge
              </button>
            )}
            {o !== "responding" && o !== "resolved" && (
              <button className="btn sm" type="button" onClick={() => l("responding")}>
                Responding
              </button>
            )}
            {o !== "resolved" && (
              <button className="btn sm ghost" type="button" onClick={() => l("resolved")}>
                Resolved
              </button>
            )}
            {o && <span className="badge green">{STATUS_LABELS[o]}</span>}
          </>
        )}
      </div>
    </div>
  );
}

function FacilityConsole() {
  let t = useStore((i) => i.emergency.console);
  useStore((i) => i.emergency.signals);
  useResults((i) => i?.version ?? 0);
  useNow(30000);
  let e = getData();
  let a = consoleMatches();
  let r = t.facilityId ? e?.facilities.find((i) => i.id === t.facilityId) : null;
  return (
    <div className="card console-card" id="facility-console">
      <div className="card-title">
        <LuBellRing size={16} />
        Facility console
      </div>
      <div className="card-sub">
        For facility staff: choose your facility. This device then raises an alarm when an emergency is
        reported for it or within your alert time by road, until you answer it.
      </div>
      <div className="row wrap">
        <div className="field grow">
          <label htmlFor="console-fac">Your facility</label>
          <select
            id="console-fac"
            className="select"
            value={t.facilityId ?? ""}
            onChange={(i) =>
              setConsole({
                facilityId: i.target.value || null,
              })
            }
          >
            <option value="">Not a facility (off)</option>
            {e?.facilities.map((i) => (
              <option key={i.id} value={i.id}>
                {i.name}
              </option>
            ))}
          </select>
        </div>
        <div
          className="field"
          style={{
            width: 150,
          }}
        >
          <label htmlFor="console-min">Alert time by road</label>
          <select
            id="console-min"
            className="select"
            value={t.thresholdMin}
            onChange={(i) =>
              setConsole({
                thresholdMin: Number(i.target.value),
              })
            }
          >
            {[5, 10, 15, 20, 30].map((i) => (
              <option key={i} value={i}>
                {i} min
              </option>
            ))}
          </select>
        </div>
      </div>
      {r && (
        <>
          <div className="row wrap">
            <span className="badge red console-on">
              <MarkerIcon cat={r.category} size={14} /> Listening as {r.name}
            </span>
            <Toggle
              checked={t.sound}
              onChange={(sound) =>
                setConsole({
                  sound,
                })
              }
            >
              Alarm sound
            </Toggle>
            {typeof Notification !== "undefined" && Notification.permission !== "granted" && (
              <button
                className="btn sm ghost"
                type="button"
                onClick={() => {
                  askNotifications().then((i) => toast(i));
                }}
              >
                Desktop notifications
              </button>
            )}
          </div>
          <div className="note">
            Anyone can choose a facility here: this demonstration has no staff sign-in. Keep this page open
            (any section) to receive signals.
          </div>
          {a.length === 0 && (
            <div className="empty-hint">No emergency signal for {r.name} in the last 24 hours.</div>
          )}
          {a.map((i) => (
            <SignalCard
              key={i.signal.id}
              s={i.signal}
              facilityId={r.id}
              etaS={i.etaS}
              distM={i.distM}
              addressed={i.addressed}
            />
          ))}
        </>
      )}
    </div>
  );
}

function SignalList() {
  let t = useStore((r) => r.emergency.signals);
  let e = useStore((r) => r.emergency.link);
  let length = t.filter((r) => !Object.values(r.statuses).some((i) => i.status === "resolved")).length;
  return (
    <div className="card" id="signal-log">
      <div className="row wrap">
        <div className="card-title grow">
          <LuRadioTower size={16} />
          Signals in the last 24 hours
        </div>
        <span className="badge">
          {t.length} signal{t.length === 1 ? "" : "s"}, {length} open
        </span>
      </div>
      {t.length === 0 && <div className="empty-hint">No emergency signal yet.</div>}
      {t.length > 0 && (
        <div className="tbl-wrap">
          <table className="tbl">
            <thead>
              <tr>
                <th>Time</th>
                <th>Type</th>
                <th>Grid</th>
                <th>Sent to</th>
                <th>Answers</th>
              </tr>
            </thead>
            <tbody>
              {t.slice(0, 30).map((r) => (
                <tr key={r.id}>
                  <td className="num">{fmtDateTime(r.createdAt)}</td>
                  <td>{emergencyLabel(r.type)}</td>
                  <td>{r.grid ?? "—"}</td>
                  <td>{r.recipients.length}</td>
                  <td>
                    {Object.keys(r.statuses).length
                      ? Object.entries(r.statuses)
                          .map(([i, n]) => `${facilityName(i)}: ${STATUS_LABELS[n.status].toLowerCase()}`)
                          .join("; ")
                      : "none yet"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {e === "local" && t.some((r) => r.source === "local") && (
        <button className="btn sm ghost" type="button" onClick={clearLocalSignals}>
          <LuTrash2 size={13} />
          Clear this browser's signals
        </button>
      )}
      <div className="note">
        Signals are kept for 24 hours
        {e === "server" ? " on the dashboard server (lost if it restarts)" : " in this browser"}.
      </div>
    </div>
  );
}
