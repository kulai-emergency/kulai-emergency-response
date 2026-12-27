import { useEffect, useRef, useState } from "react";
import { LuFlame, LuHospital, LuShield, LuStethoscope } from "react-icons/lu";
import { drawFacilityMarker } from "../map/markers.js";
import { CATEGORIES } from "../map/styles.js";

export function Segmented({ value, options, onChange, red, label }) {
  return (
    <div className={`seg${red ? " red" : ""}`} role="group" aria-label={label}>
      {options.map((n) => (
        <button
          key={String(n.value)}
          type="button"
          aria-pressed={n.value === value}
          title={n.title}
          onClick={() => onChange(n.value)}
        >
          {n.label}
        </button>
      ))}
    </div>
  );
}

export function Toggle({ checked, onChange, children, disabled }) {
  return (
    <label
      className="toggle"
      style={
        disabled
          ? {
              opacity: 0.5,
              cursor: "not-allowed",
            }
          : undefined
      }
    >
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(i) => onChange(i.target.checked)}
      />
      <span className="sw" aria-hidden="true" />
      <span>{children}</span>
    </label>
  );
}

function ApmGlyph({ size = 18 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="10" fill="#A855F7" />
      <path d="M12 5.2 L18.2 16.4 H5.8 Z" fill="#FFFFFF" />
    </svg>
  );
}

export function CategoryGlyph({ cat, size = 18 }) {
  switch (cat) {
    case "hospital":
      return <LuHospital size={size} />;
    case "clinic":
      return <LuStethoscope size={size} />;
    case "police":
      return <LuShield size={size} />;
    case "fire":
      return <LuFlame size={size} />;
    default:
      return <ApmGlyph size={size} />;
  }
}

export function CategoryBadge({ cat }) {
  let color = CATEGORIES[cat].color;
  return (
    <span
      style={{
        width: 26,
        height: 26,
        borderRadius: 8,
        display: "grid",
        placeItems: "center",
        color,
        background: `${color}22`,
        border: `1px solid ${color}66`,
      }}
    >
      <CategoryGlyph cat={cat} size={15} />
    </span>
  );
}

export function AnimatedNumber({ value, format }) {
  let [a, setA] = useState(value);
  useEffect(() => {
    if (!Number.isFinite(value)) {
      setA(value);
      return;
    }
    let i = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    let n = Number.isFinite(a) ? a : value;
    if (i || n === value) {
      setA(value);
      return;
    }
    let o = performance.now();
    let l = 0;
    let c = (s) => {
      let d = Math.min(1, (s - o) / 550);
      let h = 1 - (1 - d) ** 3;
      setA(n + (value - n) * h);
      if (d < 1) {
        l = requestAnimationFrame(c);
      }
    };
    l = requestAnimationFrame(c);
    return () => cancelAnimationFrame(l);
  }, [value]);
  return <span className="num">{format(a)}</span>;
}

export function ResultTile({ v, k, alert, title }) {
  return (
    <div className={`res${alert ? " alert" : ""}`} title={title}>
      <div className="v">{v}</div>
      <div className="k">{k}</div>
    </div>
  );
}

export function BrandMark() {
  return (
    <svg className="brand-mark app-mark" viewBox="0 0 40 40" aria-hidden="true">
      <rect x="1" y="1" width="38" height="38" rx="10" fill="#D93025" />
      <path d="M16.6 9 h6.8 v7.6 h7.6 v6.8 h-7.6 v7.6 h-6.8 v-7.6 H9 v-6.8 h7.6 Z" fill="#FFFFFF" />
    </svg>
  );
}

export function MarkerIcon({ cat, size = 18 }) {
  let aRef = useRef(null);
  useEffect(() => {
    let aRef_current = aRef.current;
    if (!aRef_current) {
      return;
    }
    let i = Math.min(window.devicePixelRatio || 1, 2);
    aRef_current.width = size * i;
    aRef_current.height = size * i;
    let n = aRef_current.getContext("2d");
    n.scale(i, i);
    drawFacilityMarker(n, cat, size / 2, size / 2, size * 0.36, false);
  }, [cat, size]);
  return (
    <canvas
      ref={aRef}
      className="marker-icon"
      style={{
        width: size,
        height: size,
        flex: "none",
      }}
      aria-hidden="true"
    />
  );
}
