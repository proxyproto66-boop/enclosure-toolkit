// Basic solids for the generators: boxes, round-cornered blocks, cylinders, hex pockets, frustums, wedges.
import { Solid, Poly } from './csg.js';

// Join two convex outlines (same point count, counter-clockwise from above) into a solid.
export function loft(bottom, top, tag) {
  const n = bottom.length, polys = [];
  polys.push(new Poly(top.map(p => [...p]), tag));
  polys.push(new Poly(bottom.map(p => [...p]).reverse(), tag));
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n, q = [bottom[i], bottom[j], top[j], top[i]];
    if (Math.hypot(bottom[j][0] - bottom[i][0], bottom[j][1] - bottom[i][1], bottom[j][2] - bottom[i][2]) < 1e-9 && Math.hypot(top[j][0] - top[i][0], top[j][1] - top[i][1], top[j][2] - top[i][2]) < 1e-9) continue;   // repeated point: no side here
    // a side that isn't flat (e.g. rectangle lofted to a circle) must be two triangles, or the booleans go wrong
    if (flat(q)) polys.push(new Poly(q.map(v => [...v]), tag));
    else { polys.push(new Poly([[...q[0]], [...q[1]], [...q[2]]], tag)); polys.push(new Poly([[...q[0]], [...q[2]], [...q[3]]], tag)); }
  }
  return new Solid(polys).asConvex();
}
function flat([a, b, c, d]) {
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]], w = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
  const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(...n);
  if (l < 1e-12) return false;
  return Math.abs((n[0] * w[0] + n[1] * w[1] + n[2] * w[2]) / l) < 1e-6;
}
export function prism(pts, z0, z1, tag) {
  if (z1 - z0 < 1e-4) return new Solid();
  return loft(pts.map(([x, y]) => [x, y, z0]), pts.map(([x, y]) => [x, y, z1]), tag);
}
// rounded (seg > 1) or chamfered (seg = 1) rectangle, extruded; Fusion builds it with true round corners
export function rrPrism(x0, y0, x1, y1, r, seg, z0, z1) {
  const s = prism(roundRect(x0, y0, x1, y1, r, seg), z0, z1);
  if (s.polys.length) s.rx = { t: 'rr', x0, y0, x1, y1, r: Math.max(0, Math.min(r, (x1 - x0) / 2 - 1e-3, (y1 - y0) / 2 - 1e-3)), seg, z0, z1 };
  return s;
}
export const box = (x0, y0, z0, x1, y1, z1, tag) => (x1 - x0 < 1e-4 || y1 - y0 < 1e-4) ? new Solid() : prism([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], z0, z1, tag);
export function circle(cx, cy, r, seg = 20) { const p = []; for (let i = 0; i < seg; i++) { const a = i / seg * Math.PI * 2; p.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]); } return p; }
export function cyl(cx, cy, z0, z1, r, seg = 20, tag) {
  if (r <= 0 || z1 - z0 < 1e-4) return new Solid();
  const s = prism(circle(cx, cy, r, seg), z0, z1, tag); s.rx = { t: 'cyl', c: [cx, cy], r, z0, z1 }; return s;
}
export function hex(cx, cy, af, z0, z1, tag) { const r = af / Math.sqrt(3); const p = []; for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2; p.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]); } return prism(p, z0, z1, tag); }
export function roundRect(x0, y0, x1, y1, r, seg = 6) {
  r = Math.max(0, Math.min(r, (x1 - x0) / 2 - 1e-3, (y1 - y0) / 2 - 1e-3));
  if (r < 0.05) return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  const p = [], c = [[x1 - r, y0 + r, -90], [x1 - r, y1 - r, 0], [x0 + r, y1 - r, 90], [x0 + r, y0 + r, 180]];
  for (const [cx, cy, a0] of c) for (let i = 0; i <= seg; i++) { const a = (a0 + 90 * i / seg) * Math.PI / 180; p.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]); }
  return p;
}
export const rbox = (x0, y0, z0, x1, y1, z1, r) => rrPrism(x0, y0, x1, y1, r, 6, z0, z1);
// Box whose top outline is bigger than its bottom by `grow` on every side (a 45° chamfer when grow = height).
export function frustum(x0, y0, x1, y1, z0, z1, grow, tag) {
  const b = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0]];
  const t = [[x0 - grow, y0 - grow, z1], [x1 + grow, y0 - grow, z1], [x1 + grow, y1 + grow, z1], [x0 - grow, y1 + grow, z1]];
  return loft(b, t, tag);
}
// A prism whose cross-section (y,z points, counter-clockwise seen from +x) runs from x0 to x1.
export function extrudeX(profile, x0, x1, tag) {
  const a = profile.map(([y, z]) => [x0, y, z]), b = profile.map(([y, z]) => [x1, y, z]), n = profile.length, polys = [];
  polys.push(new Poly(b.map(p => [...p]), tag));
  polys.push(new Poly(a.map(p => [...p]).reverse(), tag));
  for (let i = 0; i < n; i++) { const j = (i + 1) % n; polys.push(new Poly([[...a[i]], [...a[j]], [...b[j]], [...b[i]]], tag)); }
  return new Solid(polys).asConvex();
}
