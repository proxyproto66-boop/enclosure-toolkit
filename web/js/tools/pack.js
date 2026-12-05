// Auto-pack: lay the boards out flat in a small, squarish footprint.
// Tries each board at all four turns and at the corners of boards already placed, and prefers
// spots where the board's ports (USB etc.) end up facing an outside wall, so the case can have openings.
import * as M from '../core/mat.js';
import { place } from '../core/doc.js';

const DIRS = { 'y-': [0, -1, 0], 'y+': [0, 1, 0], 'x-': [-1, 0, 0], 'x+': [1, 0, 0] };

export function pack(insts, gap, portLib = {}, portWeight = 3) {
  const items = [...insts].map(it => {
    const base = Math.round(it.rz / 90) * 90;
    const opts = [0, 90, 180, 270].map(add => {
      const rz = ((base + add) % 360 + 360) % 360;
      const probe = { board: it.board, flip: it.flip, rz, rx: it.rx, ry: it.ry, pos: [0, 0, it.pos[2]] }; place(probe);
      const bx = probe.box, b = it.board;
      // ports, relative to the board's box corner, with the way they face
      const ports = b.ports.filter(p => DIRS[p.edge] && !portLib[p.type]?.inside).map(p => {
        const at = { 'y-': [p.at, 0], 'y+': [p.at, b.pcb.l], 'x-': [0, p.at], 'x+': [b.pcb.w, p.at] }[p.edge];
        const w = M.xform(probe.M, [at[0], at[1], 0]), d = M.xdir(probe.M, DIRS[p.edge]);
        return { x: w[0] - bx.min[0], y: w[1] - bx.min[1], d: [Math.round(d[0]), Math.round(d[1])] };
      });
      return { rz, w: bx.max[0] - bx.min[0], l: bx.max[1] - bx.min[1], cx: (bx.min[0] + bx.max[0]) / 2, cy: (bx.min[1] + bx.max[1]) / 2, zmin: bx.min[2], ports };
    });
    return { it, opts, area: opts[0].w * opts[0].l };
  }).sort((a, b) => b.area - a.area);

  const placed = [];
  const clash = (x, y, w, l) => placed.some(p => x < p.x + p.w + gap - 1e-6 && x + w + gap > p.x + 1e-6 && y < p.y + p.l + gap - 1e-6 && y + l + gap > p.y + 1e-6);
  // how far each port is from the outside of the layout, in the direction it faces
  const portCost = (list, W, L) => list.reduce((s, p) => s + p.o.ports.reduce((t, q) => {
    const px = p.x + q.x, py = p.y + q.y;
    return t + (q.d[0] > 0 ? W - px : q.d[0] < 0 ? px : q.d[1] > 0 ? L - py : py);
  }, 0), 0);
  for (const item of items) {
    const cands = [[0, 0]];
    for (const p of placed) cands.push([p.x + p.w + gap, p.y], [p.x, p.y + p.l + gap], [p.x + p.w + gap, 0], [0, p.y + p.l + gap]);
    let best = null;
    for (const o of item.opts) for (const [x, y] of cands) {
      if (clash(x, y, o.w, o.l)) continue;
      const W = Math.max(x + o.w, ...placed.map(p => p.x + p.w)), L = Math.max(y + o.l, ...placed.map(p => p.y + p.l));
      const all = [...placed, { x, y, o }];
      const score = W * L + Math.abs(W - L) * 2 + portWeight * Math.sqrt(W * L) * portCost(all, W, L) / 10;
      if (!best || score < best.score - 1e-6) best = { score, x, y, o };
    }
    placed.push({ item, x: best.x, y: best.y, w: best.o.w, l: best.o.l, o: best.o });
  }
  const W = Math.max(...placed.map(p => p.x + p.w)), L = Math.max(...placed.map(p => p.y + p.l));
  return placed.map(p => {
    const it = p.item.it, cx = p.x + p.w / 2 - W / 2, cy = p.y + p.l / 2 - L / 2;
    // the board's own centre point sits off its box centre when parts stick out; correct for that
    return { uid: it.uid, x: +(cx - p.o.cx).toFixed(2), y: +(cy - p.o.cy).toFixed(2), z: +(it.pos[2] - p.o.zmin).toFixed(2), rz: p.o.rz };
  });
}
