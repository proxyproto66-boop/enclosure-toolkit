// Shared helpers for the add-on tools (cable openings, strain reliefs, clips...).
// Wall tools work in a WALL FRAME: u = along the wall (to the right, seen from outside),
// d = into the wall (0 = outside face, wall thickness = inside face, negative = outside the case),
// z = height (world z). Floor tools work in world x/y around their own centre, turned by rz.
import { Solid } from '../../core/csg.js';
import { prism, circle, roundRect } from '../../core/shapes.js';

export const WALLS = [['y-', 'Front (−Y)'], ['y+', 'Back (+Y)'], ['x-', 'Left (−X)'], ['x+', 'Right (+X)']];
export const FACES = [...WALLS, ['top', 'Top (lid)'], ['bottom', 'Bottom']];

// A face frame: local [u, d, v]. u and v run across the face, d goes into it (0 = outside surface).
// Walls: v = world z. Top: u = x, v = y. Bottom: u = x, v = −y (so it reads unmirrored from below).
export function faceFrame(P, face) {
  const O = P.outer, cx = (O.min[0] + O.max[0]) / 2, cy = (O.min[1] + O.max[1]) / 2, room = (P.radius || 0) + 1;
  if (face === 'top' || face === 'bottom') {
    const top = face === 'top', zf = top ? O.max[2] : O.min[2];
    const toWorld = top ? ([u, d, v]) => [u, v, zf - d] : ([u, d, v]) => [u, -v, zf + d];
    const fromWorld = top ? ([x, y, z]) => [x, zf - z, y] : ([x, y, z]) => [x, z - zf, -y];
    const vy = top ? [O.min[1], O.max[1]] : [-O.max[1], -O.min[1]];
    return { face, isWall: false, top, thick: top ? P.lidT : P.floor, toWorld, fromWorld, uMin: O.min[0] + room, uMax: O.max[0] - room, vMin: vy[0] + room, vMax: vy[1] - room,
      len: O.max[0] - O.min[0], out: [0, 0, top ? 1 : -1], vOf: z => (top ? 1 : -1) * z, paramOf: v => (top ? 1 : -1) * v };
  }
  const f = {
    'y-': { o: [cx, O.min[1]], U: [1, 0], D: [0, 1], len: O.max[0] - O.min[0] },
    'y+': { o: [cx, O.max[1]], U: [-1, 0], D: [0, -1], len: O.max[0] - O.min[0] },
    'x-': { o: [O.min[0], cy], U: [0, -1], D: [1, 0], len: O.max[1] - O.min[1] },
    'x+': { o: [O.max[0], cy], U: [0, 1], D: [-1, 0], len: O.max[1] - O.min[1] },
  }[face];
  if (!f) return null;
  const toWorld = ([u, d, z]) => [f.o[0] + u * f.U[0] + d * f.D[0], f.o[1] + u * f.U[1] + d * f.D[1], z];
  const fromWorld = ([x, y, z]) => { const dx = x - f.o[0], dy = y - f.o[1]; return [dx * f.U[0] + dy * f.U[1], dx * f.D[0] + dy * f.D[1], z]; };
  return { face, isWall: true, wall: face, len: f.len, uMin: -f.len / 2 + room, uMax: f.len / 2 - room, vMin: O.min[2], vMax: O.max[2], thick: P.wall, toWorld, fromWorld, out: [-f.D[0], -f.D[1], 0],
    vOf: z => P.floorTop + z, paramOf: v => v - P.floorTop };
}
export const wallFrame = faceFrame;
export function wallOfCut(c) { return c.k === 0 ? (c.sg > 0 ? 'x+' : 'x-') : (c.sg > 0 ? 'y+' : 'y-'); }

export function floorFrame(P, x, y, rz = 0) {
  const a = rz * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), z0 = P.floorTop;
  return { toWorld: ([u, v, z]) => [x + u * c - v * s, y + u * s + v * c, z0 + z], z0 };
}

// Solids along d (through the wall). profile: [[u, z], ...] counter-clockwise seen from outside.
export function throughD(profile, d0, d1, tag) {
  // build along z with (a=u, b=z, c=-d), then swap: a positive-determinant map, so faces stay outward
  return prism(profile, -d1, -d0, tag).transform(([a, b, c]) => [a, -c, b]);
}
export const holeD = (u, z, r, d0, d1, seg = 28) => throughD(circle(u, z, r, seg), d0, d1);
export const rectD = (u, z, w, h, r, d0, d1) => throughD(roundRect(u - w / 2, z - h / 2, u + w / 2, z + h / 2, r, 4), d0, d1);
export function dflatD(u, z, r, flat, d0, d1, seg = 28) {   // round hole with one flat (SMA / anti-rotation)
  const pts = circle(u, z, r, seg).map(([a, b]) => [a, Math.min(b, z + flat - r)]);
  return throughD(pts, d0, d1);
}
// Box in wall frame: u0..u1, d0..d1, z0..z1
export const boxL = (u0, d0, z0, u1, d1, z1) => throughD([[u0, z0], [u1, z0], [u1, z1], [u0, z1]], d0, d1);

export const toWorldSolid = (s, toWorld) => s.transform(toWorld);
export const empty = () => new Solid();
export const n = (v, d = 0) => { const x = typeof v === 'string' ? parseFloat(v) : v; return Number.isFinite(x) ? x : d; };

// ---- strokes and patterns (all in face coordinates u, v; cut or added between depths d0..d1)
// A line of width w through a list of points, with round joints.
export function strokeD(pts, w, d0, d1) {
  const out = [], r = w / 2;
  for (let i = 1; i < pts.length; i++) {
    const [a, b] = [pts[i - 1], pts[i]], dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy); if (L < 1e-4) continue;
    const nx = -dy / L * r, ny = dx / L * r;
    out.push(throughD([[a[0] - nx, a[1] - ny], [b[0] - nx, b[1] - ny], [b[0] + nx, b[1] + ny], [a[0] + nx, a[1] + ny]], d0, d1));
  }
  for (const p of pts) out.push(throughD(circle(p[0], p[1], r, 10), d0, d1));
  return out;
}
// Hole patterns inside a circle (r) or rectangle (w × h) centred on (u, v).
export function holeGrid(u, v, area, hole, pitch, d0, d1) {
  const out = [], rows = Math.ceil((area.h || 2 * area.r) / (pitch * 0.866)) + 2, cols = Math.ceil((area.w || 2 * area.r) / pitch) + 2;
  for (let j = -rows; j <= rows; j++) for (let i = -cols; i <= cols; i++) {
    const x = i * pitch + (j % 2 ? pitch / 2 : 0), y = j * pitch * 0.866;
    const ok = area.r ? Math.hypot(x, y) <= area.r - hole / 2 : Math.abs(x) <= area.w / 2 - hole / 2 && Math.abs(y) <= area.h / 2 - hole / 2;
    if (ok) out.push(throughD(circle(u + x, v + y, hole / 2, hole > 2.5 ? 12 : 8), d0, d1));
  }
  return out;
}
export function slotGrid(u, v, area, slot, pitch, d0, d1) {   // horizontal slots
  const out = [], H = area.h || 2 * area.r;
  for (let y = -H / 2 + pitch / 2; y <= H / 2 - pitch / 2 + 1e-6; y += pitch) {
    const half = area.r ? Math.sqrt(Math.max(0, area.r * area.r - y * y)) - slot : area.w / 2 - slot / 2;
    if (half > slot) out.push(throughD(roundRect(u - half, v + y - slot / 2, u + half, v + y + slot / 2, slot / 2 - 0.01, 3), d0, d1));
  }
  return out;
}
export function ringGrid(u, v, r, slot, pitch, d0, d1) {   // concentric rings with 4 spokes left solid (fan style)
  const out = [], seg = 32;
  for (let rr = pitch; rr <= r - slot / 2; rr += pitch) for (let q = 0; q < 4; q++) {
    const a0 = q * Math.PI / 2 + 0.18, a1 = (q + 1) * Math.PI / 2 - 0.18, pts = [];
    const n = Math.max(3, Math.round(seg / 4));
    for (let i = 0; i <= n; i++) { const t = a0 + (a1 - a0) * i / n; pts.push([u + Math.cos(t) * (rr + slot / 2), v + Math.sin(t) * (rr + slot / 2)]); }
    for (let i = n; i >= 0; i--) { const t = a0 + (a1 - a0) * i / n; pts.push([u + Math.cos(t) * (rr - slot / 2), v + Math.sin(t) * (rr - slot / 2)]); }
    // an arc band is not convex: split it into small convex quads
    for (let i = 0; i < n; i++) out.push(throughD([pts[i], pts[i + 1], pts[2 * n + 1 - i - 1], pts[2 * n + 1 - i]], d0, d1));
  }
  out.push(throughD(circle(u, v, Math.min(pitch - slot / 2, r) * 0.55, 16), d0, d1));
  return out;
}
