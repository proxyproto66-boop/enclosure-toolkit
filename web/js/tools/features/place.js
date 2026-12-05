// Placement fields the face tools share, and the check that something fits where it was put.
import { WALLS, FACES, faceFrame } from './util.js';
import { fmt } from '../../core/expr.js';

const posFields = [
  { k: 'u', label: 'Across', type: 'expr', unit: 'mm', note: 'Walls: 0 = middle, + = right seen from outside. Top/bottom: X.' },
  { k: 'z', label: 'Up', type: 'expr', unit: 'mm', note: 'Walls: height above the inside floor. Top/bottom: Y.' },
];
export const wallFields = [{ k: 'wall', label: 'Wall', type: 'select', options: () => WALLS }, ...posFields];
export const faceFields = [{ k: 'wall', label: 'Face', type: 'select', options: () => FACES }, ...posFields];
export const floorFields = [
  { k: 'x', label: 'X', type: 'expr', unit: 'mm' },
  { k: 'y', label: 'Y', type: 'expr', unit: 'mm' },
  { k: 'rz', label: 'Turn', type: 'select', options: () => [[0, '0°'], [45, '45°'], [90, '90°'], [135, '135°']] },
];

// Resolve a face placement and check a w × h footprint fits. Returns { F, u, z (= v in the face frame), warn[] }.
export function onWall(ctx, a, w, h, name) {
  const P = ctx.P, F = faceFrame(P, a.wall), warn = [];
  if (!F) return { F: null, warn: [`${name}: pick a face.`] };
  const u = ctx.ev(a.u, 0), z = F.vOf(ctx.ev(a.z, F.isWall ? 5 : 0));
  if (u - w / 2 < F.uMin || u + w / 2 > F.uMax) warn.push(`${name} runs past the edge of the ${F.isWall ? 'wall' : F.face} (keep "Across" within ±${fmt(Math.max(0, F.uMax - w / 2), 1)} mm).`);
  if (F.isWall) {
    if (z - h / 2 < P.outer.min[2] + 0.8) warn.push(`${name} cuts into the bottom of the case; raise it.`);
    if (z + h / 2 > P.outer.max[2] - 0.8) warn.push(`${name} goes above the top of the case; lower it.`);
    else if (z - h / 2 < P.splitZ && z + h / 2 > P.splitZ) warn.push(`${name} crosses the joint between base and lid, so it is cut into both. Fine for round holes; for screws, move it below ${fmt(P.splitZ - P.floorTop - h / 2, 1)} mm.`);
  } else if (z - h / 2 < F.vMin || z + h / 2 > F.vMax) warn.push(`${name} runs past the edge of the ${F.face} (keep "Up" within ${fmt(F.paramOf(F.vMin + h / 2), 1)} to ${fmt(F.paramOf(F.vMax - h / 2), 1)} mm).`);
  return { F, u, z, warn };
}
// Boards inside the case that are in the way behind a face opening, `depth` mm deep.
export function behindClear(ctx, F, u, z, w, h, depth) {
  const pts = [[u - w / 2, F.thick, z - h / 2], [u + w / 2, F.thick + depth, z + h / 2]].map(F.toWorld);
  const bx = { min: [0, 1, 2].map(k => Math.min(pts[0][k], pts[1][k])), max: [0, 1, 2].map(k => Math.max(pts[0][k], pts[1][k])) };
  return [...ctx.insts].filter(it => [0, 1, 2].every(k => it.box.min[k] < bx.max[k] && it.box.max[k] > bx.min[k])).map(it => it.name);
}
// Room between the inside of a face and the nearest board directly behind a spot (for button pushers, light pipes).
export function gapBehind(ctx, F, u, z, r = 1) {
  let best = null;
  for (const it of ctx.insts) {
    const p = F.toWorld([u, F.thick, z]), q = F.toWorld([u, F.thick + 200, z]);
    const k = [0, 1, 2].find(i => Math.abs(q[i] - p[i]) > 1), sg = Math.sign(q[k] - p[k]);
    const inside = [0, 1, 2].every(i => i === k || (p[i] > it.box.min[i] - r && p[i] < it.box.max[i] + r));
    if (!inside) continue;
    const g = sg > 0 ? it.box.min[k] - p[k] : p[k] - it.box.max[k];
    if (g > -0.01 && (!best || g < best.gap)) best = { gap: g, it };
  }
  return best;
}

// What is directly behind a spot on the top or bottom face: the board part (or bare PCB) under it and the gap to it.
// For walls it falls back to the board's bounding box.
import * as M from '../../core/mat.js';
export function surfaceBehind(ctx, F, u, z) {
  if (F.isWall) return gapBehind(ctx, F, u, z, 0);
  const p = F.toWorld([u, F.thick, z]);
  let best = null;
  for (const it of ctx.insts) {
    const up = M.xdir(it.M, [0, 0, 1]); if (Math.abs(up[2]) < 0.99) continue;
    const l = M.xform(it.Minv, p), b = it.board, t = b.pcb.t;
    if (l[0] < 0 || l[1] < 0 || l[0] > b.pcb.w || l[1] > b.pcb.l) continue;
    const facesUs = (F.top ? 1 : -1) * up[2] > 0 ? 'top' : 'bottom';   // the side of the board looking at this face
    let h = 0, what = 'board';
    for (const q of b.parts) if (q.side === facesUs && (q.shape === 'cyl' ? Math.hypot(l[0] - q.x, l[1] - q.y) < (q.d || q.w) / 2 : l[0] >= q.x && l[0] <= q.x + q.w && l[1] >= q.y && l[1] <= q.y + q.l) && q.h > h) { h = q.h; what = q.name; }
    if (facesUs === 'top' && b.screen) { const o = b.screen.outline; if (l[0] >= o.x && l[0] <= o.x + o.w && l[1] >= o.y && l[1] <= o.y + o.l && o.h > h) { h = o.h; what = 'screen'; } }
    const zs = facesUs === 'top' ? t + h : -h, surf = M.xform(it.M, [l[0], l[1], zs])[2];
    const gap = F.top ? p[2] - surf : surf - p[2];
    if (gap > -0.01 && (!best || gap < best.gap)) best = { gap, it, what };
  }
  return best;
}
