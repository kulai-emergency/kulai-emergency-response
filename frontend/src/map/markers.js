import { CATEGORIES } from "./styles.js";

export function drawFacilityMarker(t, e, a, r, i, n) {
  let color = CATEGORIES[e].color;
  let l = (e === "hospital" ? 1.12 : 1) * i;
  if (n) {
    t.beginPath();
    t.arc(a, r, l + 6, 0, Math.PI * 2);
    t.fillStyle = "rgba(26,102,217,0.18)";
    t.fill();
    t.lineWidth = 2;
    t.strokeStyle = "#1A66D9";
    t.stroke();
  }
  t.beginPath();
  t.arc(a, r, l + 1.8, 0, Math.PI * 2);
  t.fillStyle = "#FFFFFF";
  t.fill();
  t.beginPath();
  t.arc(a, r, l, 0, Math.PI * 2);
  t.fillStyle = color;
  t.fill();
  t.fillStyle = "#fff";
  let c = i * 0.5;
  if (e === "hospital" || e === "clinic") {
    let s = e === "hospital" ? c * 0.42 : c * 0.24;
    t.fillRect(a - s, r - c, 2 * s, 2 * c);
    t.fillRect(a - c, r - s, 2 * c, 2 * s);
  } else {
    switch (e) {
      case "police":
        t.beginPath();
        t.moveTo(a, r - c * 1.1);
        t.lineTo(a + c * 0.95, r - c * 0.6);
        t.quadraticCurveTo(a + c * 0.9, r + c * 0.6, a, r + c * 1.15);
        t.quadraticCurveTo(a - c * 0.9, r + c * 0.6, a - c * 0.95, r - c * 0.6);
        t.closePath();
        t.fill();
        break;
      case "fire":
        t.beginPath();
        t.moveTo(a, r - c * 1.2);
        t.bezierCurveTo(a + c * 1.3, r - c * 0.2, a + c * 0.9, r + c * 1.1, a, r + c * 1.1);
        t.bezierCurveTo(a - c * 0.9, r + c * 1.1, a - c * 1.1, r + c * 0.1, a - c * 0.35, r - c * 0.4);
        t.bezierCurveTo(a - c * 0.3, r, a - c * 0.05, r + c * 0.1, a + c * 0.05, r - c * 0.15);
        t.closePath();
        t.fill();
        break;
      default:
        t.beginPath();
        t.moveTo(a, r - c * 1.05);
        t.lineTo(a + c * 1, r + c * 0.7);
        t.lineTo(a - c * 1, r + c * 0.7);
        t.closePath();
        t.fill();
    }
  }
}
