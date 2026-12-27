import { useEffect, useRef, useState } from "react";
import { LuChevronLeft, LuChevronRight, LuPause, LuPlay } from "react-icons/lu";
import { drawFacilityMarker } from "../map/markers.js";
import { CATEGORIES, ROAD_GROUP, SERVICE_BAND_COLORS } from "../map/styles.js";
import { searchFromLocations } from "../network/analysis.js";
import { NO_MODIFIERS } from "../network/graph.js";
import { getEngine, getResults, studyArea } from "../state/analysis.js";
import { DISRUPTION_TYPES } from "../state/scenario.js";
import { getState, setState, useStore } from "../state/store.js";
import { BrandMark, MarkerIcon } from "../ui/controls.jsx";

const SLIDE_MS = 7000;

const FADE_MS = 900;

const SLIDES = [
  {
    id: "title",
    name: "Kulai Emergency Response",
    accent: [217, 48, 37],
  },
  {
    id: "facilities",
    name: "Emergency facilities",
    accent: [217, 48, 37],
  },
  {
    id: "roads",
    name: "Road network",
    accent: [26, 102, 217],
  },
  {
    id: "scenarios",
    name: "Disruption scenarios",
    accent: [230, 120, 20],
  },
  {
    id: "access",
    name: "Accessibility",
    accent: [26, 102, 217],
  },
];

const INTRO_CATEGORIES = ["hospital", "clinic", "police", "fire", "apm"];

function tilesForBox(t, e) {
  let a = 2 ** e;
  let r = (c) => Math.floor(((c + 180) / 360) * a);
  let i = (c) =>
    Math.floor(
      ((1 - Math.log(Math.tan((c * Math.PI) / 180) + 1 / Math.cos((c * Math.PI) / 180)) / Math.PI) / 2) * a,
    );
  let n = (c) => (c / a) * 360 - 180;
  let o = (c) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * c) / a))) * 180) / Math.PI;
  let l = [];
  for (let c = r(t[0]); c <= r(t[2]); c++) {
    for (let s = i(t[3]); s <= i(t[1]); s++) {
      l.push({
        url: `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${e}/${s}/${c}`,
        west: n(c),
        east: n(c + 1),
        north: o(s),
        south: o(s + 1),
      });
    }
  }
  return l;
}

const easeOut = (t) => 1 - (1 - Math.max(0, Math.min(1, t))) ** 3;

const clamp01 = (t) => Math.max(0, Math.min(1, t));

function contourPath(t, e) {
  let path2D = new Path2D();
  let r = 18;
  let i = Math.ceil(t / r) + 1;
  let n = Math.ceil(e / r) + 1;
  let o = (c, s) =>
    Math.sin(c * 0.0052 + 1.3) * Math.cos(s * 0.0047 - 0.4) +
    0.6 * Math.sin((c + s) * 0.0033 + 2.1) +
    0.35 * Math.cos(c * 0.0101 - s * 0.0069);
  let l = [];
  for (let c = 0; c < n; c++) {
    for (let s = 0; s < i; s++) {
      l.push(o(s * r, c * r));
    }
  }
  for (let c = -1.5; c <= 1.5; c += 0.25) {
    for (let s = 0; s < n - 1; s++) {
      for (let d = 0; d < i - 1; d++) {
        let h = l[s * i + d];
        let u = l[s * i + d + 1];
        let g = l[(s + 1) * i + d + 1];
        let p = l[(s + 1) * i + d];
        let x = d * r;
        let y = s * r;
        let m = [];
        let f = (v, b, j, N, S, E) => {
          if (v < c != b < c) {
            let z = (c - v) / (b - v);
            m.push([j + z * (S - j), N + z * (E - N)]);
          }
        };
        f(h, u, x, y, x + r, y);
        f(u, g, x + r, y, x + r, y + r);
        f(g, p, x + r, y + r, x, y + r);
        f(p, h, x, y + r, x, y);
        for (let v = 0; v + 1 < m.length; v += 2) {
          path2D.moveTo(m[v][0], m[v][1]);
          path2D.lineTo(m[v + 1][0], m[v + 1][1]);
        }
      }
    }
  }
  return path2D;
}

export function Intro({ data, status, error }) {
  let r = useStore((D) => D.introDone);
  let i = useStore((D) => D.boundary);
  let nRef = useRef(null);
  let oRef = useRef(null);
  let lRef = useRef(null);
  let [c, setC] = useState(0);
  let [d, setD] = useState(false);
  let [u, setU] = useState(0);
  let [p, setP] = useState(false);
  let [y, setY] = useState("loading");
  let f = typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  let current = useRef({
    cur: 0,
    prev: -1,
    changedAt: 0,
  }).current;
  let b = () => {
    setP(true);
    setTimeout(
      () =>
        setState({
          introDone: true,
        }),
      f ? 0 : 450,
    );
  };
  let j = (D) => {
    let L = (D + SLIDES.length) % SLIDES.length;
    let current_cur = current.cur;
    if (current_cur !== L) {
      current.prev = current_cur;
      current.cur = L;
      current.changedAt = performance.now();
    }
    setC(L);
    setU((V) => V + 1);
  };
  useEffect(() => {
    if (!data) {
      return;
    }
    let D = (L) => {
      if (L.key === "Escape") {
        b();
      } else if (L.key === "ArrowRight") {
        j(current.cur + 1);
      } else if (L.key === "ArrowLeft") {
        j(current.cur - 1);
      } else if (L.key === " " && L.target?.tagName !== "BUTTON") {
        L.preventDefault();
        setD((F) => !F);
      }
    };
    window.addEventListener("keydown", D);
    lRef.current?.focus({
      preventScroll: true,
    });
    return () => window.removeEventListener("keydown", D);
  }, [data]);
  useEffect(() => {
    if (!data || !nRef.current || !oRef.current) {
      return;
    }
    let D = getEngine();
    if (!D) {
      return;
    }
    let L = Math.min(window.devicePixelRatio || 1, 2);
    let nRef_current = nRef.current;
    let oRef_current = oRef.current;
    let V_clientWidth = oRef_current.clientWidth;
    let V_clientHeight = oRef_current.clientHeight;
    for (let U of [nRef_current, oRef_current]) {
      U.width = Math.round(V_clientWidth * L);
      U.height = Math.round(V_clientHeight * L);
    }
    let lt = nRef_current.getContext("2d");
    let T = oRef_current.getContext("2d");
    let data_net = data.net;
    let Rt = i?.polygons ?? null;
    let bbox = data_net.meta.bbox;
    if (Rt) {
      let U = Rt.flatMap((I) => I[0].map(($) => $[0]));
      let J = Rt.flatMap((I) => I[0].map(($) => $[1]));
      bbox = [Math.min(...U), Math.min(...J), Math.max(...U), Math.max(...J)];
    }
    let ft =
      V_clientWidth > 900
        ? {
            x: V_clientWidth * 0.4,
            y: 70,
            w: V_clientWidth * 0.57,
            h: V_clientHeight - 170,
          }
        : {
            x: 10,
            y: 64,
            w: V_clientWidth - 20,
            h: V_clientHeight * 0.38,
          };
    let Xt = Math.cos((((bbox[1] + bbox[3]) / 2) * Math.PI) / 180);
    let oe = Math.min(ft.w / ((bbox[2] - bbox[0]) * Xt), ft.h / (bbox[3] - bbox[1])) * 0.94;
    let le = ft.x + ft.w / 2;
    let ce = ft.y + ft.h / 2;
    let ve = (U) => le + (U - (bbox[0] + bbox[2]) / 2) * Xt * oe;
    let Xe = (U) => ce - (U - (bbox[1] + bbox[3]) / 2) * oe;
    let Ht = () => {
      let canvasElement = document.createElement("canvas");
      canvasElement.width = oRef_current.width;
      canvasElement.height = oRef_current.height;
      let J = canvasElement.getContext("2d");
      J.scale(L, L);
      return {
        k: canvasElement,
        x: J,
      };
    };
    let Ve = Ht();
    let pe = false;
    let no = tilesForBox([bbox[0] - 0.05, bbox[1] - 0.05, bbox[2] + 0.05, bbox[3] + 0.05], 11);
    let El = 0;
    let oo = 0;
    for (let U of no) {
      let J = new Image();
      J.onload = () => {
        El++;
        Ve.x.drawImage(J, ve(U.west), Xe(U.north), ve(U.east) - ve(U.west), Xe(U.south) - Xe(U.north));
        if (El === no.length) {
          pe = true;
          setY("ok");
        }
      };
      J.onerror = () => {
        oo++;
        if (oo === 1) {
          setY("none");
        }
      };
      J.src = U.url;
    }
    let an = setTimeout(() => {
      if (!pe) {
        setY("none");
      }
    }, 3000);
    let lo = Ht();
    let Rl = Ht();
    let rn = [];
    for (let U = 0; U < data_net.nEdges; U++) {
      let J = data_net.gOff[U];
      let I = data_net.gOff[U + 1];
      let $ = ROAD_GROUP[data_net.hwCodes[data_net.eHw[U]]] ?? "service";
      for (let [mt, X] of [
        [
          lo.x,
          {
            c: $ === "major" || $ === "primary" ? "rgba(148,197,253,0.55)" : "rgba(125,211,252,0.32)",
            w: $ === "major" ? 1.3 : $ === "primary" ? 1 : 0.6,
          },
        ],
        [
          Rl.x,
          $ === "major"
            ? {
                c: "#E2E8F0",
                w: 2,
              }
            : $ === "primary"
              ? {
                  c: "#93C5FD",
                  w: 1.4,
                }
              : $ === "link" || $ === "minor"
                ? {
                    c: "rgba(96,165,250,0.75)",
                    w: 0.9,
                  }
                : {
                    c: "rgba(96,165,250,0.28)",
                    w: 0.55,
                  },
        ],
      ]) {
        mt.strokeStyle = X.c;
        mt.lineWidth = X.w;
        mt.beginPath();
        mt.moveTo(ve(data_net.gLon[J]), Xe(data_net.gLat[J]));
        for (let et = J + 1; et < I; et++) {
          mt.lineTo(ve(data_net.gLon[et]), Xe(data_net.gLat[et]));
        }
        mt.stroke();
      }
      if (($ === "major" || $ === "primary") && I - J >= 2) {
        rn.push(U);
      }
    }
    let nn = rn
      .map((U) => {
        let J = data_net.gOff[U];
        let I = data_net.gOff[U + 1];
        let $ = [];
        let mt = [];
        let X = [0];
        for (let et = J; et < I; et++) {
          $.push(ve(data_net.gLon[et]));
          mt.push(Xe(data_net.gLat[et]));
        }
        for (let et = 1; et < $.length; et++) {
          X.push(X[et - 1] + Math.hypot($[et] - $[et - 1], mt[et] - mt[et - 1]));
        }
        return {
          xs: $,
          ys: mt,
          cum: X,
          len: X[X.length - 1],
        };
      })
      .filter((U) => U.len > 4);
    let Se = () => Math.floor(Math.random() * nn.length);
    let ia = Array.from(
      {
        length: Math.min(160, nn.length),
      },
      () => ({
        e: Se(),
        s: 0,
        v: 30 + Math.random() * 50,
        life: Math.random(),
      }),
    );
    for (let U of ia) {
      U.s = Math.random() * nn[U.e].len;
    }
    let eu = (U, J) => {
      let I = 1;
      while (I < U.cum.length - 1 && U.cum[I] < J) {
        I++;
      }
      let $ = (J - U.cum[I - 1]) / (U.cum[I] - U.cum[I - 1] || 1);
      return [U.xs[I - 1] + $ * (U.xs[I] - U.xs[I - 1]), U.ys[I - 1] + $ * (U.ys[I] - U.ys[I - 1])];
    };
    let Sp = getResults();
    let Bp = Sp?.base ?? D.model(getState().settings, NO_MODIFIERS);
    let I6 = [...(Sp?.facLoc ?? D.facilityLocations(Bp, data.facilities)).values()];
    let Ap = searchFromLocations(D.graph, Bp, I6);
    let Hl = [];
    let Dl = new Float64Array(data_net.nEdges);
    for (let U = 0; U < data_net.nEdges; U++) {
      let J = Math.min(Ap.dist[data_net.eU[U]], Ap.dist[data_net.eV[U]]);
      Dl[U] = J;
      if (J <= 10000) {
        Hl.push(U);
      }
    }
    Hl.sort((U, J) => Dl[U] - Dl[J]);
    let ri = Ht();
    let Ds = 0;
    let Z6 = (U) => {
      while (Ds < Hl.length && Dl[Hl[Ds]] <= U) {
        let J = Hl[Ds++];
        let I = Dl[J];
        ri.x.strokeStyle = SERVICE_BAND_COLORS[I <= 1000 ? 0 : I <= 3000 ? 1 : I <= 5000 ? 2 : 3];
        ri.x.lineWidth = I <= 1000 ? 1.6 : 1.1;
        ri.x.beginPath();
        let $ = data_net.gOff[J];
        let mt = data_net.gOff[J + 1];
        ri.x.moveTo(ve(data_net.gLon[$]), Xe(data_net.gLat[$]));
        for (let X = $ + 1; X < mt; X++) {
          ri.x.lineTo(ve(data_net.gLon[X]), Xe(data_net.gLat[X]));
        }
        ri.x.stroke();
      }
    };
    let Np = () => {
      ri.x.clearRect(0, 0, V_clientWidth, V_clientHeight);
      Ds = 0;
    };
    let G6 = (Rt ?? []).map((U) => {
      let pts = U[0].map(($) => [ve($[0]), Xe($[1])]);
      let I = [0];
      for (let $ = 1; $ < pts.length; $++) {
        I.push(I[$ - 1] + Math.hypot(pts[$][0] - pts[$ - 1][0], pts[$][1] - pts[$ - 1][1]));
      }
      return {
        pts,
        cum: I,
      };
    });
    let _s = (U, J, I) => {
      for (let $ of G6) {
        let mt = $.cum[$.cum.length - 1] * U;
        T.beginPath();
        T.moveTo($.pts[0][0], $.pts[0][1]);
        let X = 1;
        for (; X < $.pts.length && $.cum[X] <= mt; X++) {
          T.lineTo($.pts[X][0], $.pts[X][1]);
        }
        if (X < $.pts.length) {
          let et = (mt - $.cum[X - 1]) / ($.cum[X] - $.cum[X - 1] || 1);
          T.lineTo(
            $.pts[X - 1][0] + et * ($.pts[X][0] - $.pts[X - 1][0]),
            $.pts[X - 1][1] + et * ($.pts[X][1] - $.pts[X - 1][1]),
          );
        }
        T.lineJoin = "round";
        T.globalAlpha = J * 0.3;
        T.strokeStyle = "#EF4444";
        T.lineWidth = 6;
        T.stroke();
        T.globalAlpha = J;
        T.lineWidth = 1.8;
        T.stroke();
        T.strokeStyle = "#EF4444";
        if (I && U >= 1) {
          T.closePath();
          T.globalAlpha = J * 0.05;
          T.fillStyle = "#EF4444";
          T.fill();
        }
      }
      T.globalAlpha = 1;
    };
    let $6 = data.facilities.map((U) => ({
      x: ve(U.lon),
      y: Xe(U.lat),
      cat: U.category,
    }));
    let Tp = (U, J, I) => {
      $6.forEach(($, mt) => {
        let X = clamp01((U - 300 - mt * 110) / 500);
        if (X <= 0) {
          return;
        }
        let color = CATEGORIES[$.cat].color;
        if (I && !f) {
          for (let re = 0; re < 2; re++) {
            let $e = (U / 2600 + re * 0.5 + mt * 0.07) % 1;
            T.beginPath();
            T.arc($.x, $.y, 6 + $e * 34, 0, Math.PI * 2);
            T.strokeStyle = color;
            T.globalAlpha = J * 0.55 * (1 - $e);
            T.lineWidth = 1.2;
            T.stroke();
          }
        }
        T.globalAlpha = J;
        drawFacilityMarker(T, $.cat, $.x, $.y, 6.5 * easeOut(X), false);
      });
      T.globalAlpha = 1;
    };
    let It = (() => {
      let I = (zt) => ft.x + ft.w * (0.12 + (0.76 * zt) / 4);
      let $ = (zt) => ft.y + ft.h * (0.2 + (0.6 * zt) / 2);
      let mt = [
        [0, 6, -8, 4, 0],
        [-6, 0, 7, -5, 3],
        [5, -7, 0, 6, -4],
      ];
      let X = [];
      for (let zt = 0; zt < 3; zt++) {
        for (let Qe = 0; Qe < 5; Qe++) {
          X.push([I(Qe) + mt[zt][Qe], $(zt) + mt[(zt + 1) % 3][Qe]]);
        }
      }
      let et = (zt, Qe) => Qe * 5 + zt;
      let re = [];
      for (let zt = 0; zt < 3; zt++) {
        for (let Qe = 0; Qe < 5; Qe++) {
          if (Qe + 1 < 5) {
            re.push([et(Qe, zt), et(Qe + 1, zt)]);
          }
          if (zt + 1 < 3) {
            re.push([et(Qe, zt), et(Qe, zt + 1)]);
          }
        }
      }
      let original = [et(0, 1), et(1, 1), et(2, 1), et(3, 1), et(4, 1)];
      let alternative = [et(0, 1), et(1, 1), et(1, 0), et(2, 0), et(3, 0), et(3, 1), et(4, 1)];
      return {
        nodes: X,
        edges: re,
        original,
        alternative,
        closed: [et(2, 1), et(3, 1)],
      };
    })();
    let jp = (U, J) => {
      let I = U.map((et) => It.nodes[et]);
      let $ = [0];
      for (let et = 1; et < I.length; et++) {
        $.push($[et - 1] + Math.hypot(I[et][0] - I[et - 1][0], I[et][1] - I[et - 1][1]));
      }
      let mt = $[$.length - 1] * J;
      T.beginPath();
      T.moveTo(I[0][0], I[0][1]);
      let X = 1;
      for (; X < I.length && $[X] <= mt; X++) {
        T.lineTo(I[X][0], I[X][1]);
      }
      if (X < I.length) {
        let et = (mt - $[X - 1]) / ($[X] - $[X - 1] || 1);
        T.lineTo(I[X - 1][0] + et * (I[X][0] - I[X - 1][0]), I[X - 1][1] + et * (I[X][1] - I[X - 1][1]));
      }
    };
    let ii = (U, J, I, $, mt, X = "center") => {
      T.globalAlpha = mt;
      T.font = "600 12px Inter, system-ui, sans-serif";
      T.textAlign = X;
      T.textBaseline = "middle";
      T.fillStyle = $;
      T.fillText(U, J, I);
      T.textAlign = "start";
      T.globalAlpha = 1;
    };
    let P6 = (U, J) => {
      let I = f ? 9000000000 : U % SLIDE_MS;
      T.lineCap = "round";
      for (let [re, $e] of It.edges) {
        T.globalAlpha = J * 0.5;
        T.strokeStyle = "#33506F";
        T.lineWidth = 3;
        T.beginPath();
        T.moveTo(It.nodes[re][0], It.nodes[re][1]);
        T.lineTo(It.nodes[$e][0], It.nodes[$e][1]);
        T.stroke();
      }
      T.globalAlpha = J;
      jp(It.original, easeOut(I / 1400));
      T.strokeStyle = "#3B82F6";
      T.lineWidth = 4;
      T.stroke();
      let $ = clamp01((I - 1700) / 400);
      if ($ > 0) {
        let [re, $e] = [It.nodes[It.closed[0]], It.nodes[It.closed[1]]];
        T.globalAlpha = J * $;
        T.strokeStyle = "#EF4444";
        T.lineWidth = 5;
        T.setLineDash([8, 6]);
        T.beginPath();
        T.moveTo(re[0], re[1]);
        T.lineTo($e[0], $e[1]);
        T.stroke();
        T.setLineDash([]);
        let wr = (re[0] + $e[0]) / 2;
        let zt = (re[1] + $e[1]) / 2;
        T.beginPath();
        T.moveTo(wr, zt - 13);
        T.lineTo(wr + 12, zt + 9);
        T.lineTo(wr - 12, zt + 9);
        T.closePath();
        T.fillStyle = "#EF4444";
        T.fill();
        ii("!", wr, zt + 2, "#FFFFFF", J * $);
        ii("Closure", wr, zt + 26, "#FCA5A5", J * $);
      }
      let mt = easeOut((I - 2400) / 1600);
      if (mt > 0) {
        T.globalAlpha = J;
        jp(It.alternative, mt);
        T.strokeStyle = "#22C55E";
        T.lineWidth = 4;
        T.stroke();
      }
      for (let re = 0; re < It.nodes.length; re++) {
        T.globalAlpha = J;
        T.beginPath();
        T.arc(It.nodes[re][0], It.nodes[re][1], 4, 0, Math.PI * 2);
        T.fillStyle = "#94A3B8";
        T.fill();
      }
      let X = It.nodes[It.original[0]];
      let et = It.nodes[It.original[It.original.length - 1]];
      T.globalAlpha = J;
      T.fillStyle = "#3B82F6";
      T.fillRect(X[0] - 9, X[1] - 9, 18, 18);
      T.save();
      T.translate(et[0], et[1]);
      T.rotate(Math.PI / 4);
      T.fillStyle = "#EF4444";
      T.fillRect(-8, -8, 16, 16);
      T.restore();
      ii("Facility", X[0], X[1] + 24, "#CBD5E1", J);
      ii("Incident", et[0], et[1] + 24, "#CBD5E1", J);
      ii(
        "Original route",
        It.nodes[It.original[1]][0] + 30,
        It.nodes[It.original[1]][1] + 18,
        "#93C5FD",
        J * clamp01(I / 1400),
      );
      if (mt > 0) {
        ii(
          "Alternative route",
          It.nodes[It.alternative[3]][0],
          It.nodes[It.alternative[3]][1] - 18,
          "#86EFAC",
          J * mt,
        );
      }
      ii("Illustration: not a real road or closure", ft.x + 8, ft.y + 4, "#7C8CA3", J, "left");
      T.globalAlpha = 1;
    };
    let q6 = contourPath(V_clientWidth * 1.2, V_clientHeight * 1.2);
    let Os = [...SLIDES[current.cur].accent];
    let K6 = (U) => {
      lt.setTransform(L, 0, 0, L, 0, 0);
      lt.fillStyle = "#0B121E";
      lt.fillRect(0, 0, V_clientWidth, V_clientHeight);
      let accent = SLIDES[current.cur].accent;
      Os = Os.map((mt, X) => mt + (accent[X] - mt) * (f ? 1 : 0.04));
      let I = lt.createRadialGradient(
        V_clientWidth * 0.22,
        V_clientHeight * 0.62,
        0,
        V_clientWidth * 0.22,
        V_clientHeight * 0.62,
        Math.max(V_clientWidth, V_clientHeight) * 0.75,
      );
      I.addColorStop(0, `rgba(${Os.map(Math.round).join(",")},0.13)`);
      I.addColorStop(1, "rgba(11,18,30,0)");
      lt.fillStyle = I;
      lt.fillRect(0, 0, V_clientWidth, V_clientHeight);
      lt.lineWidth = 1;
      let $ = f ? 0 : U;
      lt.save();
      lt.translate(
        -V_clientWidth * 0.1 + Math.sin($ / 9000) * 40,
        -V_clientHeight * 0.1 + Math.cos($ / 11000) * 30,
      );
      lt.strokeStyle = `rgba(${Os.map(Math.round).join(",")},0.10)`;
      lt.stroke(q6);
      lt.restore();
    };
    let Wp = {
      title: 0,
      facilities: 0,
      roads: 0,
      scenarios: 0,
      access: 0,
    };
    let Ep = (U, J, I, $) => {
      if (I <= 0.001) {
        return;
      }
      let mt = f ? 1000000000 : J;
      if (U === "title") {
        T.globalAlpha = I * (pe ? 0.45 : 0) * easeOut(mt / 900);
        T.drawImage(Ve.k, 0, 0, V_clientWidth, V_clientHeight);
        let X = ft.x - 20 + (ft.w + 40) * easeOut((mt - 300) / 2200);
        T.save();
        T.beginPath();
        T.rect(0, 0, X, V_clientHeight);
        T.clip();
        T.globalAlpha = I;
        T.drawImage(lo.k, 0, 0, V_clientWidth, V_clientHeight);
        T.restore();
        if (mt > 300 && mt < 2600) {
          T.globalAlpha = I * 0.6;
          T.fillStyle = "rgba(125,211,252,0.6)";
          T.fillRect(X, ft.y - 10, 1.5, ft.h + 20);
        }
        _s(easeOut(mt / 1800), I, true);
      } else if (U === "facilities") {
        T.globalAlpha = I * (pe ? 0.35 : 0);
        T.drawImage(Ve.k, 0, 0, V_clientWidth, V_clientHeight);
        T.globalAlpha = I * 0.45;
        T.drawImage(lo.k, 0, 0, V_clientWidth, V_clientHeight);
        _s(1, I * 0.8, true);
        Tp(mt, I, true);
      } else if (U === "roads") {
        T.globalAlpha = I;
        T.drawImage(Rl.k, 0, 0, V_clientWidth, V_clientHeight);
        _s(1, I * 0.7, false);
        if (!f) {
          T.globalCompositeOperation = "lighter";
          for (let X of ia) {
            let et = nn[X.e];
            X.s += X.v * $;
            if (X.s >= et.len) {
              X.e = Se();
              X.s = 0;
              X.v = 30 + Math.random() * 50;
              continue;
            }
            let [re, $e] = eu(et, X.s);
            let wr = Math.min(1, X.s / 12, (et.len - X.s) / 12);
            let zt = T.createRadialGradient(re, $e, 0, re, $e, 6);
            zt.addColorStop(0, `rgba(224,242,254,${0.9 * wr * I})`);
            zt.addColorStop(1, "rgba(56,189,248,0)");
            T.globalAlpha = 1;
            T.fillStyle = zt;
            T.fillRect(re - 6, $e - 6, 12, 12);
          }
          T.globalCompositeOperation = "source-over";
        }
      } else if (U === "scenarios") {
        P6(mt, I);
      } else {
        T.globalAlpha = I * 0.3;
        T.drawImage(lo.k, 0, 0, V_clientWidth, V_clientHeight);
        let X = 10000 * easeOut((mt - 200) / 4800);
        Z6(X);
        T.globalAlpha = I;
        T.drawImage(ri.k, 0, 0, V_clientWidth, V_clientHeight);
        _s(1, I * 0.7, false);
        Tp(1000000000, I, false);
        ii(`${(X / 1000).toFixed(1)} km along roads`, ft.x + 8, ft.y + 4, "#BAE6FD", I, "left");
      }
      Wp[U] = J;
      T.globalAlpha = 1;
    };
    let au = 0;
    let Rp = performance.now();
    let current_cur = current.cur;
    let Dp = performance.now();
    let ru = (U) => {
      let J = Math.min(0.05, (U - Rp) / 1000);
      Rp = U;
      let I = current;
      if (I.cur !== current_cur) {
        current_cur = I.cur;
        Dp = U;
        if (SLIDES[I.cur].id === "access") {
          Np();
        }
      }
      K6(U);
      T.setTransform(L, 0, 0, L, 0, 0);
      T.clearRect(0, 0, V_clientWidth, V_clientHeight);
      let $ = f ? 1 : clamp01((U - I.changedAt) / FADE_MS);
      if (I.prev >= 0 && $ < 1) {
        Ep(SLIDES[I.prev].id, Wp[SLIDES[I.prev].id] + J * 1000, 1 - $, J);
      }
      Ep(SLIDES[I.cur].id, U - Dp, I.prev >= 0 ? $ : 1, J);
      if (!f) {
        au = requestAnimationFrame(ru);
      }
    };
    if (SLIDES[current.cur].id === "access") {
      Np();
    }
    au = requestAnimationFrame(ru);
    let _p = f ? setInterval(() => requestAnimationFrame(ru), 300) : 0;
    return () => {
      cancelAnimationFrame(au);
      clearTimeout(an);
      if (_p) {
        clearInterval(_p);
      }
    };
  }, [data, i, f]);
  if (r) {
    return null;
  }
  let N = data ? studyArea() : null;
  let S = data ? Number(data.population.value_raw) : NaN;
  let E = data
    ? INTRO_CATEGORIES.map((c_1) => ({
        c: c_1,
        n: data.facilities.filter((L) => L.category === c_1).length,
      }))
    : [];
  let z = data
    ? new Date(data.audit.generated_from.roads.osm_timestamp).toLocaleDateString("en-GB", {
        day: "numeric",
        month: "long",
        year: "numeric",
        timeZone: "Asia/Kuala_Lumpur",
      })
    : "";
  let Z = SLIDES[c];
  let kt = c === SLIDES.length - 1;
  let Pt = !d && !f && !!data;
  return (
    <div
      className={`intro slides${p ? " out" : ""}`}
      role="dialog"
      aria-modal="true"
      aria-label="Kulai Emergency Response GIS, introduction"
      aria-hidden={p}
      data-slide={Z.id}
    >
      <canvas ref={nRef} className="is-bg" aria-hidden="true" />
      <canvas ref={oRef} className="is-stage" aria-hidden="true" />
      <div className="intro-shade" aria-hidden="true" />
      <div className="intro-brand is-brand">
        <BrandMark />
        <span>
          <b>Kulai Emergency Response</b>Kulai District, Johor, Malaysia
        </span>
      </div>
      {data && (
        <button className="btn sm ghost intro-skip" type="button" onClick={b}>
          Skip intro
        </button>
      )}
      <div className="is-panel" aria-live={Pt ? "off" : "polite"} aria-roledescription="carousel">
        <div className="is-count" aria-hidden="true">
          {c + 1} / {SLIDES.length}
        </div>
        <div className="is-slides">
          <section
            className={`is-slide${Z.id === "title" ? " on" : ""}`}
            aria-hidden={Z.id !== "title"}
            aria-roledescription="slide"
            aria-label={`1 of 5: ${SLIDES[0].name}`}
          >
            <h1 className="intro-title">Kulai Emergency Response</h1>
            <p className="intro-sub">GIS-Based Emergency Response and Road Network Accessibility Analysis</p>
            <p className="intro-text">
              Simulate road closures from accidents, floods, fires and other hazards, then see how they change
              routes, travel times and the road network each emergency facility can reach.
            </p>
          </section>
          <section
            className={`is-slide${Z.id === "facilities" ? " on" : ""}`}
            aria-hidden={Z.id !== "facilities"}
            aria-roledescription="slide"
            aria-label={`2 of 5: ${SLIDES[1].name}`}
          >
            <h2 className="is-h">
              <em>{data?.facilities.length ?? "…"}</em> emergency facilities
            </h2>
            <p className="intro-text">
              Every analysis starts from the facilities recorded in EMERGENCY SERVICE.kml, at their recorded
              positions.
            </p>
            <ul className="is-list">
              {E.map(({ c, n }) => (
                <li key={c}>
                  <MarkerIcon cat={c} size={18} />
                  <b className="num">{n}</b> {n === 1 ? CATEGORIES[c].label : CATEGORIES[c].plural}
                </li>
              ))}
            </ul>
            <p className="is-note">Positions from the file; the pulsing rings are decorative.</p>
          </section>
          <section
            className={`is-slide${Z.id === "roads" ? " on" : ""}`}
            aria-hidden={Z.id !== "roads"}
            aria-roledescription="slide"
            aria-label={`3 of 5: ${SLIDES[2].name}`}
          >
            <h2 className="is-h">
              {N ? (
                <>
                  <em>
                    {N.roadKm.toLocaleString("en-MY", {
                      maximumFractionDigits: 0,
                    })}{" "}
                    km
                  </em>{" "}
                  of road
                </>
              ) : (
                "The road network"
              )}
            </h2>
            <p className="intro-text">
              {N ? "Mapped inside the Kulai District Boundary, " : ""}from OpenStreetMap ({z}). Routes follow
              the real network with its one-way and access rules.
            </p>
            <ul className="is-list">
              <li>
                <b className="num">{data?.audit.graph.nodes.toLocaleString() ?? "…"}</b> junctions and{" "}
                <b className="num">{data?.audit.graph.edges.toLocaleString() ?? "…"}</b> road segments in the
                routing graph
              </li>
              <li>Distances in metres along the roads, never straight-line buffers</li>
            </ul>
            <p className="is-note">
              Road colours show the road class. The moving lights are decorative, not traffic.
            </p>
          </section>
          <section
            className={`is-slide${Z.id === "scenarios" ? " on" : ""}`}
            aria-hidden={Z.id !== "scenarios"}
            aria-roledescription="slide"
            aria-label={`4 of 5: ${SLIDES[3].name}`}
          >
            <h2 className="is-h">Simulate a disruption</h2>
            <p className="intro-text">
              Close or slow roads and the shortest route, travel time and alternative route are recomputed at
              once.
            </p>
            <ul className="is-list cols">
              {DISRUPTION_TYPES.map((D) => (
                <li key={D}>{D}</li>
              ))}
            </ul>
            <p className="is-note">
              Complete closure, partial closure or reduced speed. Simulated closures are always labelled as
              simulated.
            </p>
          </section>
          <section
            className={`is-slide${Z.id === "access" ? " on" : ""}`}
            aria-hidden={Z.id !== "access"}
            aria-roledescription="slide"
            aria-label={`5 of 5: ${SLIDES[4].name}`}
          >
            <h2 className="is-h">Measure accessibility</h2>
            <p className="intro-text">
              Service areas grow outward from the {data?.facilities.length ?? 13} facilities by network
              distance, then show what a disruption takes away.
            </p>
            <ul className="is-list">
              {["0 to 1 km", "1 to 3 km", "3 to 5 km", "5 to 10 km"].map((D, L) => (
                <li key={D}>
                  <span
                    className="is-dot"
                    style={{
                      background: SERVICE_BAND_COLORS[L],
                    }}
                  />
                  {D} along roads
                </li>
              ))}
            </ul>
            <p className="is-note">
              {N ? `${N.areaKm2.toFixed(1)} km\xB2 study area` : "Study area"}
              {Number.isFinite(S) ? `, ${S.toFixed(1)} thousand people (DOSM district total)` : ""}. Computed
              from the data under normal conditions.
            </p>
          </section>
        </div>
        <div className="intro-actions">
          {data && (
            <button ref={lRef} className="btn primary intro-go" type="button" onClick={b}>
              Explore Dashboard
            </button>
          )}
          <span className="intro-status" role="status">
            {error ? (
              <span
                style={{
                  color: "var(--red-text)",
                }}
              >
                {error}
              </span>
            ) : data ? (
              ""
            ) : (
              status
            )}
          </span>
        </div>
        {data && (
          <div className="is-ctl">
            <div className="is-progress" role="tablist" aria-label="Slides">
              {SLIDES.map((D, L) => (
                <button
                  key={D.id}
                  type="button"
                  role="tab"
                  aria-selected={L === c}
                  aria-label={`Slide ${L + 1} of ${SLIDES.length}: ${D.name}`}
                  onClick={() => j(L)}
                >
                  <span className={`is-fill${L < c ? " full" : ""}${L === c && f ? " full" : ""}`}>
                    {L === c && !f && (
                      <span
                        key={u}
                        className="is-run"
                        style={{
                          animationDuration: `${SLIDE_MS}ms`,
                          animationPlayState: d ? "paused" : "running",
                        }}
                        onAnimationEnd={() => {
                          if (!kt) {
                            j(c + 1);
                          }
                        }}
                      />
                    )}
                  </span>
                </button>
              ))}
            </div>
            <button
              type="button"
              className="btn sm ghost icon"
              aria-label="Previous slide"
              onClick={() => j(c - 1)}
            >
              <LuChevronLeft size={16} />
            </button>
            {!f && (
              <button
                type="button"
                className="btn sm ghost icon"
                aria-label={d ? "Play slides" : "Pause slides"}
                onClick={() => setD((D) => !D)}
              >
                {d ? <LuPlay size={15} /> : <LuPause size={15} />}
              </button>
            )}
            <button
              type="button"
              className="btn sm ghost icon"
              aria-label="Next slide"
              onClick={() => j(c + 1)}
            >
              <LuChevronRight size={16} />
            </button>
          </div>
        )}
      </div>
      {data && (
        <div className="intro-credit">
          {y === "ok"
            ? "Aerial imagery: Esri World Imagery. Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community"
            : y === "none"
              ? "Aerial imagery unavailable here: road data shown on its own"
              : "Loading aerial imagery…"}
        </div>
      )}
    </div>
  );
}
