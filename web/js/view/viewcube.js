// Fusion-style ViewCube: a cube drawn with the camera's current rotation. Each face is split
// 3×3, so the middle of a face looks straight at that face, the strips look from an edge and
// the corner squares look from a corner. Dragging the cube orbits the view.
import * as M from '../core/mat.js';

const FACES = [
  { n: [0, -1, 0], u: [1, 0, 0], v: [0, 0, 1], t: 'FRONT' },
  { n: [0, 1, 0], u: [-1, 0, 0], v: [0, 0, 1], t: 'BACK' },
  { n: [1, 0, 0], u: [0, 1, 0], v: [0, 0, 1], t: 'RIGHT' },
  { n: [-1, 0, 0], u: [0, -1, 0], v: [0, 0, 1], t: 'LEFT' },
  { n: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0], t: 'TOP' },
  { n: [0, 0, -1], u: [1, 0, 0], v: [0, -1, 0], t: 'BOTTOM' },
];
const B = 0.62;   // inner square of each face (the rest is edge and corner strips)
const SEG = [[-1, -B], [-B, B], [B, 1]];

export class ViewCube {
  constructor(canvas, cam, { onPick, onOrbit, onRedraw }) {
    this.cv = canvas; this.cam = cam; this.onPick = onPick; this.onOrbit = onOrbit; this.onRedraw = onRedraw;
    this.hover = null; this.polys = [];
    let down = null, moved = 0;
    canvas.addEventListener('pointerdown', e => { canvas.setPointerCapture(e.pointerId); down = [e.clientX, e.clientY]; moved = 0; });
    canvas.addEventListener('pointermove', e => {
      if (down) {
        const dx = e.clientX - down[0], dy = e.clientY - down[1]; moved += Math.abs(dx) + Math.abs(dy); down = [e.clientX, e.clientY];
        if (moved > 3) { this.onOrbit(dx, dy); return; }
      }
      const h = this.hit(...this.xy(e)); if (h?.key !== this.hover?.key) { this.hover = h; this.draw(); }
    });
    canvas.addEventListener('pointerup', e => { if (down && moved <= 3) { const h = this.hit(...this.xy(e)); if (h) this.onPick(h.dir); } down = null; });
    canvas.addEventListener('pointerleave', () => { if (this.hover) { this.hover = null; this.draw(); } });
  }
  xy(e) { const r = this.cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }
  draw() {
    const cv = this.cv, dpr = Math.min(window.devicePixelRatio || 1, 2), W = cv.clientWidth, H = cv.clientHeight;
    if (cv.width !== Math.round(W * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    const V = this.cam.viewM; if (!V) return;
    const s = W * 0.27, cx = W / 2, cy = H / 2 + 4;
    const rot = p => M.xdir(V, p);
    const scr = p => { const q = rot(p); return [cx + q[0] * s, cy - q[1] * s, q[2]]; };
    // axis triad behind the cube, from the front-left-bottom corner (X red, Y green, Z blue)
    const o = [-1, -1, -1], so = scr(o);
    for (const [d, c] of [[[1, 0, 0], '#e0574f'], [[0, 1, 0], '#6cc56a'], [[0, 0, 1], '#4f8fe8']]) {
      const e = scr(M.add(o, M.scale(d, 2.9)));
      g.strokeStyle = c; g.lineWidth = 2; g.beginPath(); g.moveTo(so[0], so[1]); g.lineTo(e[0], e[1]); g.stroke();
    }
    this.polys = [];
    const faces = FACES.map(f => ({ ...f, depth: rot(f.n)[2] })).filter(f => f.depth > 0.02).sort((a, b) => a.depth - b.depth);
    for (const f of faces) {
      const shade = 0.78 + 0.22 * f.depth;
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
        const [a0, a1] = SEG[i], [b0, b1] = SEG[j];
        const pts = [[a0, b0], [a1, b0], [a1, b1], [a0, b1]].map(([a, b]) => scr(M.add(f.n, M.add(M.scale(f.u, a), M.scale(f.v, b)))));
        const dir = M.add(f.n, M.add(M.scale(f.u, i - 1), M.scale(f.v, j - 1)));
        const key = dir.join(',');
        const hov = this.hover?.key === key;
        const base = i === 1 && j === 1 ? 214 : 200;
        const c = Math.round(base * shade);
        g.fillStyle = hov ? '#4cb6ff' : `rgb(${c},${c + 2},${c + 5})`;
        g.beginPath(); pts.forEach((p, k) => k ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])); g.closePath(); g.fill();
        g.strokeStyle = 'rgba(70,74,80,.55)'; g.lineWidth = 0.6; g.stroke();
        this.polys.push({ pts, dir, key });
      }
      // label, drawn in the face's own plane
      const O = scr(f.n), U = scr(M.add(f.n, f.u)), Vv = scr(M.add(f.n, f.v));
      g.save();
      g.setTransform(dpr * (U[0] - O[0]), dpr * (U[1] - O[1]), dpr * (O[0] - Vv[0]), dpr * (O[1] - Vv[1]), dpr * O[0], dpr * O[1]);
      g.fillStyle = this.hover?.key === f.n.join(',') ? '#fff' : '#3b3f45';
      g.font = '600 0.36px "Segoe UI", Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
      const w = g.measureText(f.t).width; const k = Math.min(1, 1.15 / w);
      g.scale(k, k); g.fillText(f.t, 0, 0.02);
      g.restore();
    }
    // outline
    g.strokeStyle = 'rgba(30,32,35,.9)'; g.lineWidth = 1;
    for (const f of faces) {
      const pts = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => scr(M.add(f.n, M.add(M.scale(f.u, a), M.scale(f.v, b)))));
      g.beginPath(); pts.forEach((p, k) => k ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])); g.closePath(); g.stroke();
    }
  }
  hit(x, y) {
    for (let i = this.polys.length - 1; i >= 0; i--) if (inPoly(x, y, this.polys[i].pts)) return this.polys[i];
    return null;
  }
}
function inPoly(x, y, p) {
  let c = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) if ((p[i][1] > y) !== (p[j][1] > y) && x < (p[j][0] - p[i][0]) * (y - p[i][1]) / (p[j][1] - p[i][1]) + p[i][0]) c = !c;
  return c;
}
