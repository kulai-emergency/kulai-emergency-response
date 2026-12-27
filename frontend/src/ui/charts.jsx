import { useState } from "react";
import { CATEGORIES, COLORS, IMPACT_COLORS, IMPACT_LABELS } from "../map/styles.js";

function ChartTooltip({ tip }) {
  if (tip) {
    return (
      <div
        className="tooltip-box"
        style={{
          left: tip.x + 14,
          top: tip.y + 12,
        }}
      >
        {tip.content}
      </div>
    );
  }
  return null;
}

export function FacilityReachChart({ rows, selected, onSelect, thresholdKm }) {
  let [tip, setTip] = useState(null);
  let width = 520;
  let l = 170;
  let c = 30;
  let height = 8;
  let d = 2;
  let h = 18;
  let u = Math.max(1, ...rows.map((m) => Math.max(m.baseKm, m.disKm)));
  let g = niceStep(u);
  let p = (m) => l + (m / g) * (width - l - 84);
  let y2_1 = h + rows.length * c + 4;
  let y = [0, g / 2, g];
  return (
    <div>
      <div className="chart-legend">
        <span>
          <i
            style={{
              background: COLORS.chartBaseline,
            }}
          />
          Baseline network
        </span>
        <span>
          <i
            style={{
              background: COLORS.chartDisrupted,
            }}
          />
          Disrupted network
        </span>
      </div>
      <svg
        className="chart"
        viewBox={`0 0 ${width} ${y2_1}`}
        role="img"
        aria-label={`Reachable road length within ${thresholdKm} km of each facility, baseline and disrupted`}
      >
        {y.map((m) => (
          <g key={m}>
            <line className="grid" x1={p(m)} x2={p(m)} y1={h - 6} y2={y2_1} />
            <text x={p(m)} y={10} textAnchor="middle">
              {m.toFixed(0)} km
            </text>
          </g>
        ))}
        {rows.map((m, f) => {
          let v = h + f * c;
          let b = m.baseKm - m.disKm;
          let j = selected === m.id;
          return (
            <g
              key={m.id}
              className={j ? "sel" : undefined}
              onMouseMove={(N) =>
                setTip({
                  x: N.clientX,
                  y: N.clientY,
                  content: (
                    <div>
                      <b>{m.name}</b>
                      <br />
                      Baseline: {m.baseKm.toFixed(1)} km
                      <br />
                      Disrupted: {m.disKm.toFixed(1)} km
                      {b > 0.001 ? (
                        <>
                          <br />
                          <span
                            style={{
                              color: "var(--red-text)",
                            }}
                          >
                            Lost: {b.toFixed(2)} km
                          </span>
                        </>
                      ) : null}
                    </div>
                  ),
                })
              }
              onMouseLeave={() => setTip(null)}
              onClick={() => onSelect(m.id)}
            >
              <rect className="hit" x={0} y={v} width={width} height={c - 2} rx={6} />
              <circle cx={8} cy={v + c / 2 - 1} r={4} fill={CATEGORIES[m.category].color} />
              <text
                x={18}
                y={v + c / 2 + 3}
                style={{
                  fill: j ? "var(--text)" : undefined,
                  fontWeight: j ? 600 : 400,
                }}
              >
                {m.name.length > 25 ? `${m.name.slice(0, 24)}…` : m.name}
              </text>
              <rect
                className="bar"
                x={l}
                y={v + c / 2 - height - d / 2}
                width={Math.max(2, p(m.baseKm) - l)}
                height={height}
                rx={3}
                fill={COLORS.chartBaseline}
              />
              <rect
                className="bar"
                x={l}
                y={v + c / 2 + d / 2}
                width={Math.max(2, p(m.disKm) - l)}
                height={height}
                rx={3}
                fill={COLORS.chartDisrupted}
              />
              <text className="val" x={p(Math.max(m.baseKm, m.disKm)) + 6} y={v + c / 2 + 4}>
                {m.disKm.toFixed(0)}
                {b > 0.001 ? ` (\u2212${b < 0.95 ? b.toFixed(2) : b.toFixed(1)})` : ""}
              </text>
            </g>
          );
        })}
      </svg>
      <ChartTooltip tip={tip} />
    </div>
  );
}

function niceStep(t) {
  let e = 10 ** Math.floor(Math.log10(t));
  for (let a of [1, 2, 2.5, 5, 10]) {
    if (a * e >= t) {
      return a * e;
    }
  }
  return 10 * e;
}

export function ImpactIcon({ k }) {
  let e = ["✓", "!", "!!", "×"][k];
  return (
    <span
      className="ic"
      style={{
        background: IMPACT_COLORS[k],
      }}
      aria-hidden="true"
    >
      {e}
    </span>
  );
}

export function ImpactBar({ lengthKm, counts, active, onPick }) {
  let i = lengthKm.reduce((acc, item) => acc + item, 0) || 1;
  return (
    <div>
      <div className="impact-bar" role="img" aria-label="Road length by accessibility impact class">
        {lengthKm.map((n, o) => {
          if (n > 0) {
            return (
              <div
                key={o}
                style={{
                  flexGrow: n / i,
                  background: IMPACT_COLORS[o],
                  opacity: active === null || active === o ? 1 : 0.35,
                }}
                title={`${IMPACT_LABELS[o]}: ${n.toFixed(1)} km`}
                onClick={() => onPick(active === o ? null : o)}
              />
            );
          }
          return null;
        })}
      </div>
      <div className="impact-legend">
        {IMPACT_LABELS.map((n, o) => (
          <button
            key={n}
            type="button"
            aria-pressed={active === o}
            onClick={() => onPick(active === o ? null : o)}
            title="Highlight these roads on the map"
          >
            <ImpactIcon k={o} />
            <span>{n}</span>
            <span className="num muted">{lengthKm[o].toFixed(1)} km</span>
            <span
              className="num faint"
              style={{
                minWidth: 70,
                textAlign: "right",
              }}
            >
              {counts[o].toLocaleString()} nodes
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

export function BaseVsDisruptedChart({ base, dis, unit, label }) {
  let i = [base, dis].map((s) => {
    if (s === null || !Number.isFinite(s)) {
      return null;
    }
    return s;
  });
  let n = Math.max(0.001, ...i.map((s) => s ?? 0));
  let o = 240;
  let l = 64;
  let c = o - 118;
  return (
    <div>
      <div className="sub-h">{label}</div>
      <svg
        className="chart"
        viewBox={`0 0 ${o} ${l}`}
        role="img"
        aria-label={`${label}: baseline ${i[0] ?? "n/a"}, disrupted ${i[1] ?? "no route"}`}
      >
        {["Baseline", "Disrupted"].map((s, d) => {
          let h = i[d];
          let u = 8 + d * 28;
          return (
            <g key={s}>
              <text x={0} y={u + 12}>
                {s}
              </text>
              {h === null ? (
                <text
                  x={70}
                  y={u + 12}
                  style={{
                    fill: "var(--red-text)",
                    fontWeight: 600,
                  }}
                >
                  {d === 1 && base !== null ? "No Accessible Route Found" : "—"}
                </text>
              ) : (
                <>
                  <rect
                    className="bar"
                    x={70}
                    y={u + 2}
                    width={Math.max(2, (h / n) * c)}
                    height={14}
                    rx={4}
                    fill={d ? COLORS.chartDisrupted : COLORS.chartBaseline}
                  />
                  <text className="val" x={70 + Math.max(2, (h / n) * c) + 5} y={u + 13}>
                    {h.toFixed(unit === "km" ? 2 : 1)}
                  </text>
                </>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}
