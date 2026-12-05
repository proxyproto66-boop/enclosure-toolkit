// Fusion-style move handle, drawn on a 2D canvas over the 3D view: arrows slide along X, Y or Z,
// small squares drag on a plane, arcs rotate about an axis, the centre ball moves freely in the
// screen plane. It works in world directions and keeps the same size on screen.
import * as M from '../core/mat.js';

const AXES = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
const COL = ['#e0574f', '#6cc56a', '#4f8fe8'], HOT = '#ffd23f';
const PX = 92;   // arrow length in screen pixels

export class Gizmo {
  constructor(canvas) { this.cv = canvas; this.parts = []; }
  // Which way each axis should face so squares and arcs sit on the side towards the camera.
  layout(cam, c) {
    const L = cam.mmPerPx(c) * PX, toEye = M.sub(cam.eye, c);
    const sg = AXES.map(a => (M.dot(a, toEye) >= 0 ? 1 : -1));
    return { L, sg };
  }
  draw(cam, c, { hover, active, label, tilt = true } = {}) {
    const cv = this.cv, dpr = Math.min(window.devicePixelRatio || 1, 2), W = cv.clientWidth, H = cv.clientHeight;
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    this.parts = [];
    if (!c) return;
    const { L, sg } = this.layout(cam, c), P = p => cam.project(p);
    const at = (...terms) => terms.reduce((acc, [v, k]) => M.add(acc, M.scale(v, k)), c);
    const on = id => id === hover || id === active;
    const dim = id => active && active !== id;
    // planes
    for (const [a, b, id] of [[0, 1, 'pxy'], [1, 2, 'pyz'], [0, 2, 'pxz']]) {
      const ea = M.scale(AXES[a], sg[a]), eb = M.scale(AXES[b], sg[b]);
      const pts = [[0.24, 0.24], [0.44, 0.24], [0.44, 0.44], [0.24, 0.44]].map(([u, v]) => P(at([ea, u * L], [eb, v * L])));
      if (dim(id)) continue;
      g.beginPath(); pts.forEach((p, k) => k ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])); g.closePath();
      const n = 3 - a - b; g.fillStyle = on(id) ? 'rgba(255,210,63,.55)' : hexA(COL[n], 0.35); g.fill();
      g.strokeStyle = on(id) ? HOT : COL[n]; g.lineWidth = 1.2; g.stroke();
      this.parts.push({ id, poly: pts });
    }
    // rotation arcs: a quarter circle between the other two axes
    if (tilt !== null) for (let k = 0; k < 3; k++) {
      const id = 'r' + 'xyz'[k]; if (dim(id)) continue;
      if (!tilt && k !== 2) continue;
      const a = (k + 1) % 3, b = (k + 2) % 3, ea = M.scale(AXES[a], sg[a]), eb = M.scale(AXES[b], sg[b]);
      const pts = [];
      for (let i = 0; i <= 16; i++) { const t = (0.12 + 0.76 * i / 16) * Math.PI / 2; pts.push(P(at([ea, Math.cos(t) * 0.78 * L], [eb, Math.sin(t) * 0.78 * L]))); }
      g.beginPath(); pts.forEach((p, i) => i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]));
      g.strokeStyle = on(id) ? HOT : COL[k]; g.lineWidth = on(id) ? 4 : 2.6; g.stroke();
      const m = pts[8]; g.beginPath(); g.arc(m[0], m[1], on(id) ? 6 : 4.5, 0, 7); g.fillStyle = on(id) ? HOT : COL[k]; g.fill();
      this.parts.push({ id, line: pts });
    }
    // arrows
    const o = P(c);
    for (let k = 0; k < 3; k++) {
      const id = 't' + 'xyz'[k]; if (dim(id)) continue;
      const s = P(at([AXES[k], 0.2 * L])), e = P(at([AXES[k], L]));
      const col = on(id) ? HOT : COL[k];
      g.strokeStyle = col; g.lineWidth = on(id) ? 4 : 2.6; g.beginPath(); g.moveTo(s[0], s[1]); g.lineTo(e[0], e[1]); g.stroke();
      const dx = e[0] - o[0], dy = e[1] - o[1], l = Math.hypot(dx, dy) || 1, ux = dx / l, uy = dy / l;
      if (l > 14) { g.beginPath(); g.moveTo(e[0] + ux * 13, e[1] + uy * 13); g.lineTo(e[0] - uy * 6, e[1] + ux * 6); g.lineTo(e[0] + uy * 6, e[1] - ux * 6); g.closePath(); g.fillStyle = col; g.fill(); }
      this.parts.push({ id, line: [s, [e[0] + ux * 13, e[1] + uy * 13]] });
    }
    // centre ball
    if (!dim('free')) {
      g.beginPath(); g.arc(o[0], o[1], on('free') ? 7.5 : 6, 0, 7); g.fillStyle = on('free') ? HOT : '#f2f4f6'; g.fill();
      g.strokeStyle = '#2a2c30'; g.lineWidth = 1.2; g.stroke();
      this.parts.push({ id: 'free', ball: o });
    }
    if (label) {
      g.font = '600 12px "Segoe UI", Arial, sans-serif'; const w = g.measureText(label.t).width + 14;
      g.fillStyle = 'rgba(15,16,18,.92)'; g.strokeStyle = '#0696d7'; g.lineWidth = 1;
      const x = label.x + 16, y = label.y + 14; rr(g, x, y, w, 22, 3); g.fill(); g.stroke();
      g.fillStyle = '#fff'; g.textBaseline = 'middle'; g.fillText(label.t, x + 7, y + 11.5);
    }
  }
  clear() { const g = this.cv.getContext('2d'); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, this.cv.width, this.cv.height); this.parts = []; }
  hit(x, y) {
    let best = null, bd = 9;
    for (const p of this.parts) {
      let d = 1e9;
      if (p.ball) d = Math.hypot(x - p.ball[0], y - p.ball[1]) - 4;
      else if (p.line) for (let i = 1; i < p.line.length; i++) d = Math.min(d, segD(x, y, p.line[i - 1], p.line[i]));
      else if (p.poly && inPoly(x, y, p.poly)) d = 3;
      if (d < bd || (d === bd && p.ball)) { bd = d; best = p.id; }
    }
    return best;
  }
}

// ----- drag maths: start with begin(), then call update() with each new mouse position -----
export function beginDrag(id, cam, c, px, py) {
  const r = cam.ray(px, py), D = { id, c, px, py, acc: 0 };
  if (id[0] === 't') { D.k = 'xyz'.indexOf(id[1]); D.t0 = lineParam(r, c, AXES[D.k]); }
  else if (id[0] === 'p') { const n = { pxy: 2, pyz: 0, pxz: 1 }[id]; D.n = AXES[n]; D.h0 = planeHit(r, c, D.n); }
  else if (id === 'free') { D.n = M.norm(M.sub(cam.eye, c)); D.h0 = planeHit(r, c, D.n); }
  else if (id[0] === 'r') {
    D.k = 'xyz'.indexOf(id[1]); D.ax = AXES[D.k];
    // Facing the ring: follow the mouse round the circle. Seen edge-on: drag along the ring's tangent instead.
    D.edge = Math.abs(M.dot(r.d, D.ax)) < 0.35;
    const h = planeHit(r, c, D.ax), R = cam.mmPerPx(c) * PX * 0.78;
    let g = h ? M.sub(h, c) : M.cross(D.ax, M.sub(cam.eye, c));
    g = M.scale(M.norm(M.sub(g, M.scale(D.ax, M.dot(g, D.ax)))), R);
    const T = M.norm(M.cross(D.ax, g)), a = cam.project(M.add(c, g)), b = cam.project(M.add(M.add(c, g), M.scale(T, R)));
    D.st = [b[0] - a[0], b[1] - a[1]];
    D.h0 = D.edge ? null : h; D.prev = D.h0;
  }
  return D;
}
// Returns { move: [dx,dy,dz] } or { axis: k, deg }.
export function updateDrag(D, cam, px, py) {
  const r = cam.ray(px, py);
  if (D.id[0] === 't') { const t = lineParam(r, D.c, AXES[D.k]); if (t === null || D.t0 === null) return { move: [0, 0, 0], k: D.k, d: 0 }; const d = t - D.t0, v = [0, 0, 0]; v[D.k] = d; return { move: v, k: D.k, d }; }
  if (D.id[0] === 'p' || D.id === 'free') { const h = planeHit(r, D.c, D.n); if (!h || !D.h0) return { move: [0, 0, 0] }; return { move: M.sub(h, D.h0) }; }
  // rotation
  if (D.edge || !D.prev) { const l2 = D.st[0] * D.st[0] + D.st[1] * D.st[1] || 1; D.acc = ((px - D.px) * D.st[0] + (py - D.py) * D.st[1]) / l2 * 180 / Math.PI; return { axis: D.k, deg: D.acc }; }
  const h = planeHit(r, D.c, D.ax); if (!h || !D.prev) return { axis: D.k, deg: D.acc };
  const a = M.sub(D.prev, D.c), b = M.sub(h, D.c);
  if (M.len(a) > 1e-6 && M.len(b) > 1e-6) D.acc += Math.atan2(M.dot(M.cross(a, b), D.ax), M.dot(a, b)) * 180 / Math.PI;
  D.prev = h;
  return { axis: D.k, deg: D.acc };
}
// Rotation matrix about a world axis through the origin.
export function axisRot(k, deg) { return [M.rotX, M.rotY, M.rotZ][k](deg); }

function lineParam(r, c, a) {
  // closest point on the line c + t·a to the mouse ray
  const w = M.sub(r.o, c), b = M.dot(r.d, a), d = M.dot(r.d, w), e = M.dot(a, w), den = 1 - b * b;
  if (den < 1e-6) return null;
  return (e - b * d) / den;
}
function planeHit(r, c, n) {
  const den = M.dot(r.d, n); if (Math.abs(den) < 1e-6) return null;
  const t = M.dot(M.sub(c, r.o), n) / den; return t > 0 ? M.add(r.o, M.scale(r.d, t)) : null;
}
function segD(x, y, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / l));
  return Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy);
}
function inPoly(x, y, p) {
  let c = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) if ((p[i][1] > y) !== (p[j][1] > y) && x < (p[j][0] - p[i][0]) * (y - p[i][1]) / (p[j][1] - p[i][1]) + p[i][0]) c = !c;
  return c;
}
function rr(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
function hexA(h, a) { const n = parseInt(h.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; }
