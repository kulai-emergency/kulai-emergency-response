import { createElement, useEffect, useRef, useState } from "react";
import { LuDatabase, LuMoon, LuSiren, LuSun, LuTriangleAlert } from "react-icons/lu";
import { AboutSection } from "../about/About.jsx";
import { AccessibilitySection } from "../access/Accessibility.jsx";
import { SECTIONS } from "./sections.js";
import { EmergencySection } from "../emergency/Emergency.jsx";
import {
  consoleMatches,
  dismissAlert,
  emergencyLabel,
  respondToSignal,
  startSignals,
} from "../emergency/signals.js";
import { Intro } from "../intro/Intro.jsx";
import { MapView } from "../map/MapView.jsx";
import { Clock, OverviewSection } from "../overview/Overview.jsx";
import { RoadSimulationSection } from "../road/RoadSimulation.jsx";
import { GisMapSection } from "../simulator/Simulator.jsx";
import { getData, getMap, initData, useResults } from "../state/analysis.js";
import { getState, goToSection, setState, setTheme, useStore } from "../state/store.js";
import { startTraffic } from "../traffic/live.js";
import { BrandMark } from "../ui/controls.jsx";
import { fmtDateTime, fmtDist } from "../ui/format.js";

function SignalAlert() {
  let t = useStore((o) => o.emergency.alertId);
  let originFacilityId = useStore((o) => o.emergency.console.facilityId);
  useStore((o) => o.emergency.signals);
  if (!t || !originFacilityId) {
    return null;
  }
  let a = consoleMatches().find((o) => o.signal.id === t);
  if (!a) {
    return null;
  }
  let a_signal = a.signal;
  let i = getData()?.facilities.find((o) => o.id === originFacilityId);
  let n = () => {
    goToSection("emergency");
    getMap()?.flyTo(a_signal.lon, a_signal.lat, 15);
  };
  return (
    <div
      className="signal-alert"
      role="alertdialog"
      aria-live="assertive"
      aria-label="Emergency signal received"
    >
      <div className="red-alert-frame on" aria-hidden="true" />
      <div className="signal-alert-card">
        <div className="sa-head">
          <LuSiren size={22} /> Emergency signal received
        </div>
        <div className="sa-type">{emergencyLabel(a_signal.type)}</div>
        <div className="sa-where">
          {a.etaS !== null
            ? `${Math.max(1, Math.round(a.etaS / 60))} min (${fmtDist(a.distM, 1)}) by road from ${i?.name ?? "your facility"}`
            : `No road route from ${i?.name ?? "your facility"} under the current scenario`}
          {a_signal.grid ? `, grid ${a_signal.grid}` : ""}
        </div>
        <div className="sa-sub">
          {a.addressed ? "Sent to your facility." : "Reported near your facility (not addressed to it)."}{" "}
          {a_signal.note ? `\u201C${a_signal.note}\u201D` : ""}
        </div>
        <div className="sa-sim">Student demonstration, not a real emergency call.</div>
        <div className="acts">
          <button
            className="btn primary"
            type="button"
            onClick={() => {
              respondToSignal(a_signal.id, originFacilityId, "acknowledged");
              n();
            }}
          >
            Acknowledge
          </button>
          <button
            className="btn"
            type="button"
            onClick={() => {
              respondToSignal(a_signal.id, originFacilityId, "responding");
              setState((o) => ({
                route: {
                  ...o.route,
                  originMode: "facility",
                  originFacilityId,
                  destPoint: [a_signal.lon, a_signal.lat],
                  objective: "time",
                  option: 0,
                },
              }));
              goToSection("road-simulation");
            }}
          >
            Respond: route to incident
          </button>
          <button className="btn ghost" type="button" onClick={dismissAlert}>
            Later
          </button>
        </div>
      </div>
    </div>
  );
}

function TopBar({ data }) {
  let e = useStore((p) => p.section);
  let a = useStore((p) => p.scenario.name);
  let r = useStore((p) => p.scenario.disruptions);
  let i = useStore((p) => p.feed);
  let n = useResults((p) => !!p);
  let o = r.filter((p) => !p.reopened && !p.statusUnknown);
  let l = o.length > 0 && o.every((p) => p.source === "Simulated");
  let c = useStore((p) => p.traffic);
  let s = useStore((p) => p.emergency.console.facilityId);
  let d = useStore((p) => p.emergency.signals);
  let h = s ? d.filter((p) => p.recipients.some((x) => x.facilityId === s) && !p.statuses[s]).length : 0;
  let u = c.status === "ok" || i.status === "connected";
  let title = u
    ? [
        c.status === "ok" ? "Live traffic: TomTom" : "",
        i.status === "connected" ? "Road-closure feed connected" : "",
      ]
        .filter(Boolean)
        .join("; ")
    : `${c.message || "Live traffic not connected"}; ${i.message || "road-closure feed not connected"}`;
  return (
    <header className="nav top-nav">
      <div className="top-row1">
        <a
          className="brand"
          href="#overview"
          onClick={(p) => {
            p.preventDefault();
            goToSection("overview");
          }}
          aria-label="Kulai Emergency Response, overview"
        >
          <BrandMark />
          <span className="brand-text">
            <div className="brand-title">Kulai Emergency Response</div>
            <div className="brand-sub">Emergency services and road access in Kulai District, Johor</div>
          </span>
        </a>
        <div className="status-strip" role="group" aria-label="Status">
          <span className={`status live-ops${u ? " on" : ""}`} title={title}>
            <span className="status-dot" aria-hidden="true" />
            {u ? "Live traffic on" : "Live traffic off"}
          </span>
          <span
            className={`status sys${n ? " on" : ""}`}
            title={n ? "Data loaded and the road network is ready for analysis" : "Loading data"}
          >
            {n ? "Ready" : "Loading"}
          </span>
          {h > 0 ? (
            <a
              className="status alert red"
              role="status"
              href="#emergency"
              onClick={(p) => {
                p.preventDefault();
                goToSection("emergency");
              }}
              title="Emergency signals for your facility that have not been answered"
            >
              <LuSiren size={14} aria-hidden="true" />
              {`${h} emergency signal${h > 1 ? "s" : ""}`}
            </a>
          ) : (
            <span
              className={`status alert${o.length ? " red" : ""}`}
              role="status"
              title={o.length ? `${o.length} active disruption(s) in "${a}"` : "No disruption applied"}
            >
              <LuTriangleAlert size={14} aria-hidden="true" />
              {o.length
                ? `${o.length} road disruption${o.length > 1 ? "s" : ""}${l ? " (simulated)" : ""}`
                : "No active alerts"}
            </span>
          )}
          <Clock compact />
          <ThemeToggle />
        </div>
      </div>
      <div className="top-row2">
        <nav className="tabs" aria-label="Jump to section">
          {SECTIONS.map((p) => (
            <a
              key={p.id}
              href={`#${p.id}`}
              className="tab"
              aria-current={e === p.id ? "true" : undefined}
              onClick={(x) => {
                x.preventDefault();
                goToSection(p.id);
              }}
            >
              <span className="tab-long">{p.label}</span>
              <span className="tab-short">{p.short}</span>
            </a>
          ))}
        </nav>
        <div className="nav-right">
          <span
            className="chip"
            title={
              o.length
                ? `Active scenario: ${a}, ${o.length} disruption(s)`
                : "No disruption applied: baseline network"
            }
          >
            <span className={`dot ${o.length ? "sim" : "off"}`} />
            <strong>{o.length ? `${a} (${o.length})` : "Baseline network"}</strong>
          </span>
          <span
            className="chip hide-m osm"
            title="OpenStreetMap extract timestamp of the uploaded road network"
          >
            <LuDatabase size={12} />
            OSM {fmtDateTime(data.audit.generated_from.roads.osm_timestamp)}
          </span>
        </div>
      </div>
    </header>
  );
}

function ThemeToggle() {
  let t = useStore((a) => a.uiTheme);
  useEffect(() => {
    document.documentElement.dataset.theme = t;
  }, [t]);
  let e = t === "dark" ? "light" : "dark";
  return (
    <button
      type="button"
      className="btn sm ghost icon theme-toggle"
      aria-label={`Switch to ${e} mode`}
      title={`Switch to ${e} mode`}
      onClick={() => setTheme(e)}
    >
      {t === "dark" ? <LuSun size={15} /> : <LuMoon size={15} />}
    </button>
  );
}

function DisruptionBanner() {
  let e = useStore((n) => n.scenario.disruptions).filter((n) => !n.reopened && !n.statusUnknown);
  let aRef = useRef(e.length);
  let [r, setR] = useState(null);
  useEffect(() => {
    let e_length = e.length;
    let o = aRef.current ?? 0;
    aRef.current = e_length;
    if (e_length > o) {
      let l = e[e.length - 1];
      setR({
        key: Date.now(),
        text: `${l.type}: ${l.edges.length} road segment${l.edges.length === 1 ? "" : "s"} ${l.status === "closed" ? "closed" : "restricted"}`,
        sim: l.source === "Simulated",
      });
      let c = setTimeout(() => setR(null), 3200);
      return () => clearTimeout(c);
    }
  }, [e.length]);
  if (r) {
    return (
      <div key={r.key} className="red-alert">
        <div className="red-alert-banner" role="alert">
          <LuTriangleAlert size={20} aria-hidden="true" />
          <div>
            <b>Road disruption added{r.sim ? " (simulated)" : ""}</b>
            <span>{r.text}</span>
          </div>
        </div>
      </div>
    );
  }
  return null;
}

function Toasts() {
  let t = useStore((e) => e.toasts);
  return (
    <div className="toasts" role="status" aria-live="polite">
      {t.map((e) => (
        <div key={e.id} className={`toast ${e.tone}`}>
          {e.text}
        </div>
      ))}
    </div>
  );
}

const SECTION_COMPONENTS = {
  overview: OverviewSection,
  "gis-map": GisMapSection,
  "road-simulation": RoadSimulationSection,
  accessibility: AccessibilitySection,
  emergency: EmergencySection,
  about: AboutSection,
};

function SplitHandle() {
  let t = useStore((a) => a.panelWidth);
  return (
    <button
      className="split-handle"
      type="button"
      aria-label="Resize panels and map (arrow keys)"
      onPointerDown={(a) => {
        let a_clientX = a.clientX;
        let i = t;
        a.target.setPointerCapture?.(a.pointerId);
        let n = (l) =>
          setState({
            panelWidth: Math.min(window.innerWidth - 360, Math.max(420, i + (l.clientX - a_clientX))),
          });
        let o = () => {
          window.removeEventListener("pointermove", n);
          window.removeEventListener("pointerup", o);
        };
        window.addEventListener("pointermove", n);
        window.addEventListener("pointerup", o);
      }}
      onKeyDown={(a) => {
        if (a.key === "ArrowLeft") {
          setState({
            panelWidth: Math.max(420, t - 40),
          });
        }
        if (a.key === "ArrowRight") {
          setState({
            panelWidth: Math.min(window.innerWidth - 360, t + 40),
          });
        }
      }}
    />
  );
}

function SectionHead({ id }) {
  let e = SECTIONS.find((a) => a.id === id);
  return (
    <header className="sec-head">
      <h2>{e.title}</h2>
      <p>{e.blurb}</p>
    </header>
  );
}

export function App({ load }) {
  let [e, setE] = useState(null);
  let [r, setR] = useState("Loading road network…");
  let [n, setN] = useState(null);
  let lRef = useRef(null);
  let c = useStore((h) => h.introDone);
  let s = useStore((h) => h.panelWidth);
  let d = useStore((h) => h.panelCollapsed);
  useEffect(() => {
    load((u) =>
      setR(
        u.includes("network")
          ? "Loading road network (3.4 MB)…"
          : u.endsWith(".json")
            ? "Loading datasets…"
            : u,
      ),
    )
      .then((u) => {
        setR("Building routable graph and spatial index…");
        initData(u);
        setE(u);
        try {
          indexedDB.deleteDatabase("ker-regional-roads");
        } catch {}
        setTimeout(startTraffic, 400);
        setTimeout(() => {
          startSignals();
        }, 300);
        setR("Tracing the network outward from 13 emergency facilities");
      })
      .catch((u) => setN(`Could not load the datasets: ${u.message}`));
    let h = () => {
      let u = location.hash.replace("#", "");
      if (SECTIONS.some((g) => g.id === u)) {
        goToSection(u);
      }
    };
    window.addEventListener("hashchange", h);
    return () => window.removeEventListener("hashchange", h);
  }, [load]);
  useEffect(() => {
    if (!e || !c) {
      return;
    }
    let h = location.hash.replace("#", "");
    if (SECTIONS.some((u) => u.id === h) && h !== "overview") {
      goToSection(h, false);
    }
  }, [e, c]);
  useEffect(() => {
    let lRef_current = lRef.current;
    if (!lRef_current || !e) {
      return;
    }
    let u = 0;
    let g = () => {
      if (!u) {
        u = requestAnimationFrame(() => {
          u = 0;
          let top = lRef_current.getBoundingClientRect().top;
          let x = lRef_current.clientHeight * 0.35;
          let y = "overview";
          for (let m of SECTIONS) {
            let f = document.getElementById(`sec-${m.id}`);
            if (f && f.getBoundingClientRect().top - top <= x) {
              y = m.id;
            }
          }
          if (lRef_current.scrollTop + lRef_current.clientHeight >= lRef_current.scrollHeight - 4) {
            y = SECTIONS[SECTIONS.length - 1].id;
          }
          if (getState().section !== y) {
            setState({
              section: y,
            });
          }
        });
      }
    };
    lRef_current.addEventListener("scroll", g, {
      passive: true,
    });
    g();
    return () => lRef_current.removeEventListener("scroll", g);
  }, [e]);
  return (
    <div className="app">
      {e && <TopBar data={e} />}
      <main className="main" ref={lRef}>
        {e && (
          <div
            className={`page${d ? " collapsed" : ""}`}
            style={{
              "--content-w": `${s}px`,
            }}
          >
            <div className="content">
              {SECTIONS.map((h) => {
                let u = SECTION_COMPONENTS[h.id];
                return (
                  <section
                    key={h.id}
                    id={`sec-${h.id}`}
                    aria-label={h.title}
                    className={`page-section ${h.id === "overview" ? "ov-section" : "ws-section"}`}
                  >
                    {h.id !== "overview" && <SectionHead id={h.id} />}
                    {createElement(u, {})}
                  </section>
                );
              })}
              <footer className="page-foot">
                Kulai Emergency Response, built in Johor Bahru by MUHAMMAD FITRI, Norhamizah and Nur Farhana
                (Spatial Analysis and Modelling). Road data and basemap © OpenStreetMap contributors.
                Population: DOSM via OpenDOSM (CC BY 4.0). Simulated scenarios and modelled travel times for
                planning and research, not dispatch. In a real emergency call 999.
              </footer>
            </div>
            <SplitHandle />
            <aside className="mapcol" aria-label="Map">
              <MapView />
            </aside>
          </div>
        )}
      </main>
      <Intro data={e} status={r} error={n} />
      <Toasts />
      <DisruptionBanner />
      <SignalAlert />
      {!e && n && (
        <div
          className="card err"
          style={{
            position: "fixed",
            left: "50%",
            top: "60%",
            transform: "translateX(-50%)",
            zIndex: 300,
          }}
        >
          <LuSiren /> {n}
        </div>
      )}
    </div>
  );
}
