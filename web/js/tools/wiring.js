// Wiring planner: where every wire can start or end, a tidy route along the floor between them
// (around boards and screw posts, preferring to share a path with other wires), its length, what
// to buy, and clips along the way. Numbers only; the view draws the routes and the case adds the clips.
import * as M from '../core/mat.js';
import { fmt } from '../core/expr.js';

export function endpoints(insts, lib, featList = []) {
  const out = [];
  for (const it of insts) {
    const b = it.board, t = b.pcb.t, w = b.pcb.w, l = b.pcb.l;
    for (const p of b.ports) {
      const s = lib.ports[p.type]; if (!s) continue;
      const zc = p.side === 'bottom' ? -s.h / 2 : t + s.h / 2;
      const loc = { 'y-': [p.at, 0, zc], 'y+': [p.at, l, zc], 'x-': [0, p.at, zc], 'x+': [w, p.at, zc] }[p.edge]; if (!loc) continue;
      out.push({ key: `${it.uid}|port|${p.name}`, label: `${it.name}: ${p.name}`, world: M.xform(it.M, loc), uid: it.uid, kind: 'port', type: p.type });
    }
    for (const h of b.headers) {
      const n = h.pins - 1, cx = h.x + (h.axis === 'x' ? n * h.pitch / 2 : 0), cy = h.y + (h.axis === 'y' ? n * h.pitch / 2 : 0);
      out.push({ key: `${it.uid}|header|${h.name || 'Header'}`, label: `${it.name}: ${h.name || 'pin header'} (${h.pins} pins)`, world: M.xform(it.M, [cx, cy, h.side === 'bottom' ? -h.h : t + h.h]), uid: it.uid, kind: 'header', pins: h.pins });
    }
    // boards with no ports or headers listed can still be wired to "somewhere on the board"
    out.push({ key: `${it.uid}|board|`, label: `${it.name}: anywhere on the board`, world: M.xform(it.M, [w / 2, l / 2, t]), uid: it.uid, kind: 'board' });
  }
  for (const { f, r, name } of featList) if (r?.endWorld) out.push({ key: `feat|${f.fid}`, label: `${name} (inside)`, world: r.endWorld, kind: 'feature', fid: f.fid });
  return out;
}

const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

// P: enclosure plan, wires: [{wid, from, to, cable, pins, clips}], eps: endpoints(), C: cables settings
export function planWiring(P, wires, eps, insts, C) {
  const R = C.routing, cs = R.cell, I = P.inner;
  const nx = Math.max(2, Math.ceil((I.max[0] - I.min[0]) / cs)), ny = Math.max(2, Math.ceil((I.max[1] - I.min[1]) / cs));
  const X = i => I.min[0] + (i + 0.5) * cs, Y = j => I.min[1] + (j + 0.5) * cs;
  const blocked = new Uint8Array(nx * ny), used = new Float32Array(nx * ny);
  // keep 1 cell off the walls, and out of board footprints, screw posts and standoffs
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
    const x = X(i), y = Y(j), k = i + j * nx;
    if (i === 0 || j === 0 || i === nx - 1 || j === ny - 1) blocked[k] = 1;
    for (const it of insts) if (x > it.box.min[0] - 0.8 && x < it.box.max[0] + 0.8 && y > it.box.min[1] - 0.8 && y < it.box.max[1] + 0.8) blocked[k] = 1;
    for (const p of [...P.posts, ...P.mounts]) if (Math.hypot(x - p.x, y - p.y) < p.od / 2 + cs * 0.6) blocked[k] = 1;
    for (const c of P.cradles) if (x > c.x0 - 0.8 && x < c.x1 + 0.8 && y > c.y0 - 0.8 && y < c.y1 + 0.8) blocked[k] = 1;
  }
  const cellOf = (x, y) => [Math.max(0, Math.min(nx - 1, Math.floor((x - I.min[0]) / cs))), Math.max(0, Math.min(ny - 1, Math.floor((y - I.min[1]) / cs)))];
  // nearest free cell (breadth-first from the endpoint)
  function free(x, y) {
    const [i0, j0] = cellOf(x, y), seen = new Uint8Array(nx * ny), q = [[i0, j0]]; seen[i0 + j0 * nx] = 1;
    while (q.length) {
      const [i, j] = q.shift(); if (!blocked[i + j * nx]) return [i, j];
      for (const [di, dj] of DIRS) { const a = i + di, b = j + dj; if (a >= 0 && b >= 0 && a < nx && b < ny && !seen[a + b * nx]) { seen[a + b * nx] = 1; q.push([a, b]); } }
    }
    return null;
  }
  function astar(s, e) {
    const N = nx * ny * 4, g = new Float32Array(N).fill(Infinity), from = new Int32Array(N).fill(-1), open = [];
    const push = (k, f) => { open.push([f, k]); let c = open.length - 1; while (c > 0) { const p = (c - 1) >> 1; if (open[p][0] <= open[c][0]) break; [open[p], open[c]] = [open[c], open[p]]; c = p; } };
    const pop = () => { const top = open[0], last = open.pop(); if (open.length) { open[0] = last; let c = 0; for (;;) { const l = 2 * c + 1, r = l + 1; let m = c; if (l < open.length && open[l][0] < open[m][0]) m = l; if (r < open.length && open[r][0] < open[m][0]) m = r; if (m === c) break; [open[m], open[c]] = [open[c], open[m]]; c = m; } } return top; };
    const h = (i, j) => Math.abs(i - e[0]) + Math.abs(j - e[1]);
    for (let d = 0; d < 4; d++) { const k = (s[0] + s[1] * nx) * 4 + d; g[k] = 0; push(k, h(...s)); }
    while (open.length) {
      const [, k] = pop(), cell = k >> 2, d = k & 3, i = cell % nx, j = (cell / nx) | 0;
      if (i === e[0] && j === e[1]) { const path = []; let c = k; while (c >= 0) { path.push([(c >> 2) % nx, ((c >> 2) / nx) | 0]); c = from[c]; } return path.reverse(); }
      for (let nd = 0; nd < 4; nd++) {
        const a = i + DIRS[nd][0], b = j + DIRS[nd][1]; if (a < 0 || b < 0 || a >= nx || b >= ny) continue;
        const c2 = a + b * nx; if (blocked[c2] && !(a === e[0] && b === e[1])) continue;
        const cost = g[k] + (used[c2] ? 0.7 : 1) + (nd !== d ? R.turnCost : 0), nk = c2 * 4 + nd;
        if (cost < g[nk]) { g[nk] = cost; from[nk] = k; push(nk, cost + h(a, b)); }
      }
    }
    return null;
  }

  const out = [], warn = [], bom = {}, clips = [];
  wires.forEach((w, n) => {
    const A = eps.find(e => e.key === w.from), B = eps.find(e => e.key === w.to), cab = C.cables[w.cable] || C.cables.dupont;
    const name = `Wire ${n + 1}`;
    if (!A || !B) { warn.push(`${name}: one of its ends is gone (a board or opening was removed).`); out.push({ w, ok: false }); return; }
    const pins = Math.max(1, Math.round(+w.pins || 1)), dc = cab.ribbon ? 1.2 : cab.d;
    const s = free(A.world[0], A.world[1]), e = free(B.world[0], B.world[1]);
    const path = s && e ? astar(s, e) : null;
    const rz = P.floorTop + R.height + dc / 2;
    let pts, over = false;
    if (!path) {
      // no way along the floor: go up and over the boards instead
      over = true;
      const top = Math.max(A.world[2], B.world[2], ...[...insts].map(it => it.box.max[2])) + 2;
      pts = [A.world, [A.world[0], A.world[1], top], [B.world[0], A.world[1], top], [B.world[0], B.world[1], top], B.world];
      if (top > P.inner.max[2]) warn.push(`${name} (${A.label} → ${B.label}) has no way along the floor and no room over the boards. Add some room (Extra room or Lid depth).`);
      else warn.push(`${name} (${A.label} → ${B.label}) has no way along the floor, so it goes over the boards. Leave room for it under the lid.`);
    } else {
      for (const [i, j] of path) used[i + j * nx] = 1;
      // simplify: keep corners only
      const corners = [path[0]];
      for (let q = 1; q < path.length - 1; q++) { const [a, b, c] = [path[q - 1], path[q], path[q + 1]]; if ((b[0] - a[0]) !== (c[0] - b[0]) || (b[1] - a[1]) !== (c[1] - b[1])) corners.push(b); }
      if (path.length > 1) corners.push(path[path.length - 1]);
      const floor = corners.map(([i, j]) => [X(i), Y(j), rz]);
      pts = [A.world, [floor[0][0], floor[0][1], A.world[2]], ...floor, [floor[floor.length - 1][0], floor[floor.length - 1][1], B.world[2]], B.world];
      // clips along the floor part of the route
      if (w.clips && !cab.ribbon) {
        let acc = 0; const K = C.clip, total = floor.reduce((t, p, q) => q ? t + M.dist(floor[q - 1], p) : 0, 0);
        for (let q = 1; q < floor.length; q++) {
          const a = floor[q - 1], b = floor[q], L = M.dist(a, b), dir = Math.abs(b[0] - a[0]) > Math.abs(b[1] - a[1]) ? 0 : 90;
          for (let t = (K.every - acc % K.every) % K.every; t <= L; t += K.every) {
            const at = acc + t; if (at < K.keepFromEnds || at > total - K.keepFromEnds) continue;
            const f = t / (L || 1); clips.push({ x: a[0] + (b[0] - a[0]) * f, y: a[1] + (b[1] - a[1]) * f, rz: dir, dc, count: pins });
          }
          acc += L;
        }
      }
    }
    let len = 0; for (let q = 1; q < pts.length; q++) len += M.dist(pts[q - 1], pts[q]);
    const need = len * (1 + R.slack) + R.extra;
    const buy = cab.buy ? (cab.buy.find(c => c * 10 >= need) || Math.ceil(need / 50) * 5) : Math.ceil(need / 50) * 5;
    const item = cab.ribbon ? `${pins}-wire ribbon cable, ${buy} cm` : cab.perPin ? `${cab.label}, ${buy} cm` : `${cab.label}, ${buy} cm`;
    bom[item] = (bom[item] || 0) + (cab.perPin ? pins : 1);
    out.push({ w, ok: true, over, A, B, pts, len, need, buy, name, dc, pins, label: `${fmt(len, 0)} mm` });
  });
  // clips that land on top of each other become one wider clip
  const merged = [];
  for (const c of clips) {
    const m = merged.find(o => Math.hypot(o.x - c.x, o.y - c.y) < 6 && o.rz === c.rz);
    if (m) { m.count += c.count; m.dc = Math.max(m.dc, c.dc); } else merged.push({ ...c });
  }
  return { routes: out, warn, bom, clips: merged, grid: { nx, ny, cs } };
}
