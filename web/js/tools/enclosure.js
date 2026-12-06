// Enclosure generator.
//   plan(): works out sizes and positions (walls, standoffs, screws, cutouts, windows) as plain numbers.
//           This is the "brain" the Fusion add-in will share.
//   build(): turns a plan into solids for the browser demo.
// Its settings form is generated from FIELDS; tuning numbers live in settings/enclosure.json.
import * as M from '../core/mat.js';
import { tryExpr, fmt } from '../core/expr.js';
import { unionAll, Solid } from '../core/csg.js';
import { box, cyl, hex, rbox, roundRect, prism, frustum, extrudeX } from '../core/shapes.js';
import { planFeatures, buildFeatures } from './features/index.js';
import { endpoints, planWiring } from './wiring.js';
import { clipSolid } from './features/clip.js';
import { floorFrame } from './features/util.js';
import { decorate } from './decor.js';
import { loft, rrPrism } from '../core/shapes.js';

// A board as solid blocks (PCB, tall parts, screen), slightly shrunk, for the clash check.
// Also used, unshrunk, to show the boards in Fusion.
export const boardSolid = it => boardProxy(it, 0, 0);
function boardProxy(it, e = 0.15, ez = 0.05) {
  const b = it.board, t = b.pcb.t, list = [box(e, e, ez, b.pcb.w - e, b.pcb.l - e, t - ez)];
  for (const q of b.parts) {
    const z0 = q.side === 'bottom' ? -q.h + ez : t, z1 = q.side === 'bottom' ? 0 : t + q.h - ez;
    if (q.shape === 'cyl') list.push(cyl(q.x, q.y, z0, z1, Math.max(0.2, (q.d || q.w) / 2 - e), 12));
    else list.push(box(q.x + e, q.y + e, z0, q.x + q.w - e, q.y + q.l - e, z1));
  }
  if (b.screen) { const o = b.screen.outline; list.push(box(o.x + e, o.y + e, t, o.x + o.w - e, o.y + o.l - e, t + o.h - ez)); }
  return unionAll(list).transform(p => M.xform(it.M, p));
}
function volume(s) { let v = 0; for (const { t: [a, b, c] } of s.triangles()) v += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6; return Math.abs(v); }

export const FIELDS = [
  { k: 'printer', label: 'Printer', type: 'select', group: 'Printing', options: t => Object.entries(t.printers).map(([k, v]) => [k, v.label]) },
  { k: 'fit', label: 'Fit gap', type: 'expr', unit: 'mm', group: 'Printing', note: 'Space around every board, screen and port' },
  { k: 'wall', label: 'Walls', type: 'expr', unit: 'mm', group: 'Shape' },
  { k: 'floor', label: 'Floor', type: 'expr', unit: 'mm', group: 'Shape' },
  { k: 'lidT', label: 'Lid', type: 'expr', unit: 'mm', group: 'Shape' },
  { k: 'room', label: 'Extra room', type: 'expr', unit: 'mm', group: 'Shape', note: 'Space between boards and walls, on top of the fit gap' },
  { k: 'radius', label: 'Corner size', type: 'expr', unit: 'mm', group: 'Shape' },
  { k: 'corner', label: 'Corners', type: 'select', group: 'Shape', options: () => [['auto', 'From the style'], ['round', 'Rounded'], ['chamfer', 'Chamfered']] },
  { k: 'topChamfer', label: 'Top edge bevel', type: 'expr', unit: 'mm', group: 'Shape', note: 'Empty = from the style' },
  { k: 'lidDepth', label: 'Lid depth', type: 'expr', unit: 'mm', group: 'Lid', note: '0 = flat lid. More = the lid is a deeper top half' },
  { k: 'lidFix', label: 'Lid held by', type: 'select', group: 'Lid', options: () => [['auto', 'Automatic'], ['board', 'Through the board'], ['screws', 'Corner screws'], ['snap', 'Snap fit']],
    note: 'Through the board: the board\'s own screws go in from underneath and hold the lid too, so the case hugs the board. Automatic uses it for a single screen with mounting holes.' },
  { k: 'lidScrew', label: 'Lid screws', type: 'select', group: 'Lid', options: t => Object.keys(t.screws).map(k => [k, k]) },
  { k: 'captive', label: 'Captive lid screws', type: 'bool', group: 'Lid', note: 'Screws stay in the lid when it is off' },
  { k: 'boardScrew', label: 'Board screws', type: 'select', group: 'Boards', options: t => [['auto', 'Match the holes']].concat(Object.keys(t.screws).map(k => [k, k])) },
  { k: 'fix', label: 'Screws go into', type: 'select', group: 'Boards', options: () => [['self-tap', 'Plastic (self-tapping)'], ['insert', 'Heat-set inserts'], ['nut', 'Nut traps'], ['through', 'Through, from below']] },
  { k: 'plugRoom', label: 'Room for cable plugs', type: 'bool', group: 'Openings', note: 'Make port holes big enough for the plug, not just the socket' },
  { k: 'window', label: 'Screen window', type: 'bool', group: 'Openings' },
  { k: 'bezel', label: 'Window bevel', type: 'expr', unit: 'mm', group: 'Openings' },
  { k: 'tilt', label: 'Tilt toward you', type: 'expr', unit: '°', group: 'Stand', note: 'Adds a wedge under the case so the top faces you' },
  { k: 'autoSplit', label: 'Split if too big', type: 'bool', group: 'Printing', note: 'Cut into parts that fit the printer, joined by inside plates' },
  { k: 'seal', label: 'Lid seal', type: 'select', group: 'Build', options: () => [['none', 'None'], ['gasket', 'TPU gasket in a groove']], note: 'For splash resistance. Needs walls of 3 mm or more.' },
  { k: 'extraPosts', label: 'Extra lid screws on long sides', type: 'bool', group: 'Build' },
  { k: 'stack', label: 'Stackable', type: 'bool', group: 'Build', note: 'Pegs on the lid and sockets underneath, so cases stack and stay put' },
  { k: 'stackHole', label: 'Wire hole through stack', type: 'expr', unit: 'mm', group: 'Build', note: '0 = none. A hole through the middle of the lid and floor for wires between stacked cases' },
];
export const DEFAULTS = { printer: 'p1s', fit: 'clearance', wall: 'wall', floor: '2', lidT: '2', room: '1.5', radius: '3', lidDepth: '0', lidFix: 'auto',
  lidScrew: 'M3', captive: false, boardScrew: 'auto', fix: 'self-tap', plugRoom: true, window: true, bezel: '1', tilt: '0', autoSplit: true,
  corner: 'auto', topChamfer: '', seal: 'none', extraPosts: false, stack: false, stackHole: '0',
  theme: 'none', intensity: 0.5, seed: 1, finish: 'none', finishFaces: 'walls', finishScale: '1' };

const near = (a, b, e = 1e-3) => Math.abs(a - b) < e;
const axisOf = v => { const a = v.map(Math.abs); return a[0] >= a[1] && a[0] >= a[2] ? 0 : a[1] >= a[2] ? 1 : 2; };

// ------------------------------------------------------------------ plan
export function plan(insts, args, params, lib, T) {
  const A = { ...DEFAULTS, ...args }, warn = [], info = [];
  const ev = (e, fb) => { const r = tryExpr(e, params, fb); if (r.err) warn.push(`${e}: ${r.err}`); return r.v; };
  const fit = Math.max(0, ev(A.fit, 0.2)), wall = Math.max(0.8, ev(A.wall, 2)), floor = Math.max(0.6, ev(A.floor, 2)), lidT = Math.max(0.6, ev(A.lidT, 2));
  // the style (theme or finish) may set the corner shape
  const th = T.themes?.themes?.[A.theme], tShape = A.finish === 'faceted' ? { corner: 'chamfer', radius: 5, topChamfer: 1.6 } : th?.ops?.find(o => o.op === 'shape');
  const corner = A.corner === 'auto' ? (tShape?.corner || 'round') : A.corner;
  const list = [...insts];
  // how the lid is held: "board" = through the board's own holes (the case hugs the board)
  const flatUp = it => M.xdir(it.M, [0, 0, 1])[2] > 0.99;
  const holed = list.filter(it => it.board.holes.length >= 2 && flatUp(it));
  let lidFix = A.lidFix === 'auto' ? (list.length === 1 && list[0].board.kind === 'display' && list[0].board.holes.length >= 4 && flatUp(list[0]) ? 'board' : 'screws') : A.lidFix;
  if (lidFix === 'board' && !holed.length) { warn.push('"Through the board" needs a board with mounting holes, lying screen-up; using corner screws instead.'); lidFix = 'screws'; }
  const room = Math.max(0, lidFix === 'board' && String(A.room) === DEFAULTS.room ? 0.5 : ev(A.room, 1.5)), radius = Math.max(0, A.corner === 'auto' && tShape?.radius != null && String(A.radius) === DEFAULTS.radius ? tShape.radius : ev(A.radius, 3)), lidDepth = Math.max(0, ev(A.lidDepth, 0)), bezel = Math.max(0, ev(A.bezel, 1));
  const tilt = Math.max(0, Math.min(60, ev(A.tilt, 0)));
  if (!list.length) return { empty: true, warn: ['Add a board first.'] };
  const S = T.screws, lidS = S[A.lidScrew] || S.M3, bw = T.boss.wall;

  // content box (boards + their parts)
  const cmin = [1e9, 1e9, 1e9], cmax = [-1e9, -1e9, -1e9];
  for (const it of list) for (let k = 0; k < 3; k++) { cmin[k] = Math.min(cmin[k], it.box.min[k]); cmax[k] = Math.max(cmax[k], it.box.max[k]); }
  for (const it of list) {
    const up = M.xdir(it.M, [0, 0, 1]);
    if (Math.abs(up[2]) < 0.99) warn.push(`${it.name} is tilted, so it gets no standoffs and the case is sized around its tilted outline. Check that it is held in place.`);
  }
  const postOD = lidS.pilot + 2 * bw;
  const xPad = lidFix === 'screws' ? postOD : 0;
  const inner = { min: [cmin[0] - fit - room - xPad, cmin[1] - fit - room, cmin[2] - fit], max: [cmax[0] + fit + room + xPad, cmax[1] + fit + room, cmax[2] + fit] };
  const floorTop = inner.min[2];
  const outer = { min: [inner.min[0] - wall, inner.min[1] - wall, floorTop - floor], max: [inner.max[0] + wall, inner.max[1] + wall, inner.max[2] + lidT] };
  const Ro = Math.min(radius, (outer.max[0] - outer.min[0]) / 2 - 0.5, (outer.max[1] - outer.min[1]) / 2 - 0.5), Ri = Math.max(0.3, Ro - wall);
  let splitZ = inner.max[2] - Math.min(lidDepth, inner.max[2] - floorTop - 2);
  const flatLid = lidDepth < 0.01;
  if (flatLid) splitZ = inner.max[2];

  // board mounts
  const mounts = [], cradles = [], lidBosses = [], bom = {};
  const addBom = (k, n = 1) => bom[k] = (bom[k] || 0) + n;
  const stdLen = l => [3, 4, 5, 6, 8, 10, 12, 14, 16, 20, 25, 30].find(s => s >= l - 0.3) || Math.ceil(l);
  for (const it of list) {
    const b = it.board, t = b.pcb.t, mz = it.pos[2], h = mz - floorTop;
    if (Math.abs(M.xdir(it.M, [0, 0, 1])[2]) < 0.99) continue;   // tilted: no standoffs (warned above)
    if (b.holes.length) {
      for (const hole of b.holes) {
        const size = A.boardScrew !== 'auto' ? A.boardScrew : hole.d >= S.M3.clear - 0.05 ? 'M3' : hole.d >= S['M2.5'].clear - 0.1 ? 'M2.5' : 'M2';
        const s = S[size], p = M.xform(it.M, [hole.x, hole.y, 0]);
        if (lidFix === 'board' && holed.includes(it)) {
          // one screw from underneath: through the standoff and the board, into a boss under the lid
          const top = mz + t, bossH = Math.max(0, inner.max[2] - top - 0.05), ins = A.fix === 'insert' && bossH + lidT >= s.insertLen + 0.8;
          const lidHole = ins ? s.insert : s.pilot, lidDepth2 = ins ? s.insertLen + 0.5 : Math.min(T.boss.pilotDepth, bossH + lidT - 0.8);
          const m = { x: p[0], y: p[1], z0: floorTop, z1: mz, od: s.clear + 2 * bw, size, fix: 'through', holeD: s.clear, board: it.name, head: { d: s.head + T.lid.counterbore, h: s.headH } };
          mounts.push(m);
          lidBosses.push({ x: p[0], y: p[1], z0: top + 0.05, od: Math.max(lidHole + 2 * bw, s.head * 0.9), hole: lidHole, depth: lidDepth2 });
          if (A.fix === 'insert' && !ins) info.push(`The bosses under the lid are too short for ${size} inserts, so the screws tap into plastic there.`);
          if (ins) addBom(`${size} heat-set insert (lid)`);
          addBom(`${size} × ${stdLen(floor + h + t + Math.min(lidDepth2, 8) - s.headH)} mm screw (from underneath, through the board into the lid)`);
          if (Math.abs(hole.d - s.clear) > 0.6) info.push(`${it.name}: holes look like Ø${fmt(hole.d, 1)} mm; using ${size}.`);
          continue;
        }
        const holeD = A.fix === 'insert' ? s.insert : A.fix === 'self-tap' ? s.pilot : s.clear;
        const od = holeD + 2 * bw;
        const m = { x: p[0], y: p[1], z0: floorTop, z1: mz, od, size, fix: A.fix, holeD, board: it.name };
        if (A.fix === 'self-tap') { m.depth = Math.min(h + floor - 0.6, T.boss.pilotDepth); addBom(`${size} × ${stdLen(t + Math.min(m.depth, 8) - 0.5)} mm self-tapping (plastic) screw`); }
        if (A.fix === 'insert') { m.depth = s.insertLen + 0.5; if (h + floor < s.insertLen + 1) warn.push(`Standoffs under ${it.name} are ${fmt(h, 1)} mm tall: too short for ${size} inserts. Raise the board or use another fixing.`); addBom(`${size} heat-set insert`); addBom(`${size} × ${stdLen(t + s.insertLen)} mm screw`); }
        if (A.fix === 'nut') { m.nut = { af: s.nutAF + 2 * fit, t: s.nutT + 0.3 }; addBom(`${size} nut`); addBom(`${size} × ${stdLen(t + h + floor)} mm screw`); }
        if (A.fix === 'through') { m.head = { d: s.head + T.lid.counterbore, h: s.headH }; addBom(`${size} × ${stdLen(t + h + floor - s.headH)} mm screw + ${size} nut`); }
        if (Math.abs(hole.d - s.clear) > 0.6) info.push(`${it.name}: holes look like Ø${fmt(hole.d, 1)} mm; using ${size}.`);
        mounts.push(m);
      }
      if (h < T.boss.minHeight) info.push(`${it.name} sits ${fmt(h, 1)} mm above the floor; standoffs are short.`);
    } else {
      // no holes: L-shaped corner brackets hold it
      const c = T.cradle, g = fit, top = M.xform(it.M, [0, 0, it.flip ? 0 : t])[2] + c.above;
      const w = b.pcb.w, l = b.pcb.l;
      const blocked = (edge, at) => b.ports.some(p => p.edge === edge && Math.abs(p.at - at) < (lib.ports[p.type]?.w || 9) / 2 + c.arm + 1);
      for (const [cx, cy, sx, sy] of [[0, 0, -1, -1], [w, 0, 1, -1], [w, l, 1, 1], [0, l, -1, 1]]) {
        const ox = cx + sx * g, oy = cy + sy * g;
        const arms = [];
        if (!blocked(sy < 0 ? 'y-' : 'y+', cx)) arms.push([ox + sx * c.wall, oy, ox - sx * c.arm, oy + sy * c.wall]);   // along x
        if (!blocked(sx < 0 ? 'x-' : 'x+', cy)) arms.push([ox, oy + sy * c.wall, ox + sx * c.wall, oy - sy * c.arm]);   // along y
        for (const [x0, y0, x1, y1] of arms) {
          const P = [M.xform(it.M, [x0, y0, 0]), M.xform(it.M, [x1, y1, 0])];
          cradles.push({ x0: Math.min(P[0][0], P[1][0]), x1: Math.max(P[0][0], P[1][0]), y0: Math.min(P[0][1], P[1][1]), y1: Math.max(P[0][1], P[1][1]), z0: floorTop, z1: top, board: it.name });
        }
      }
      info.push(`${it.name} has no mounting holes, so corner brackets hold it in place.`);
    }
  }

  // lid screw posts
  const posts = [];
  if (lidFix === 'board') info.push(`The lid is held by ${holed.map(it => it.name).join(', ')}'s own screws: put them in from underneath, through the board, into the lid.`);
  if (lidFix === 'screws') {
    const r = postOD / 2;
    // big rounded or chamfered corners cut into the corner: move the posts in so they stay inside the outside wall
    const c = Ro - wall, keep = 0.8;
    const a = Math.max(r, corner === 'chamfer' ? (Ro - 2 * wall + r * Math.SQRT2 + keep * Math.SQRT2) / 2 : c - (Ro - keep - r) / Math.SQRT2);
    for (const [x, y] of [[inner.min[0] + a, inner.min[1] + a], [inner.max[0] - a, inner.min[1] + a], [inner.max[0] - a, inner.max[1] - a], [inner.min[0] + a, inner.max[1] - a]])
      posts.push({ x, y, od: postOD, pilot: lidS.pilot, clear: lidS.clear, head: lidS.head + T.lid.counterbore, headH: lidS.headH });
    if (A.extraPosts) {
      const cx = (inner.min[0] + inner.max[0]) / 2, cy = (inner.min[1] + inner.max[1]) / 2, more = [];
      if (inner.max[0] - inner.min[0] > 80) more.push([cx, inner.min[1] + r], [cx, inner.max[1] - r]);
      if (inner.max[1] - inner.min[1] > 80) more.push([inner.min[0] + r, cy], [inner.max[0] - r, cy]);
      for (const [x, y] of more) {
        const hitB = list.find(it => x + r + fit > it.box.min[0] && x - r - fit < it.box.max[0] && y + r + fit > it.box.min[1] && y - r - fit < it.box.max[1]);
        if (hitB) warn.push(`An extra lid screw at (${fmt(x, 0)}, ${fmt(y, 0)}) would hit ${hitB.name}, so it was left out. Add some room or move the board.`);
        else posts.push({ x, y, od: postOD, pilot: lidS.pilot, clear: lidS.clear, head: lidS.head + T.lid.counterbore, headH: lidS.headH });
      }
      if (!more.length) info.push('The case is small enough that four lid screws are plenty.');
    }
    addBom(`${A.lidScrew} × ${stdLen(lidT + Math.min(T.boss.pilotDepth, 6))} mm self-tapping screw (lid)`, posts.length);
  } else if (!flatLid) warn.push('Snap fit with a deep lid works best with screws; check the fit with a test print.');

  // port openings
  const cuts = [];
  for (const it of list) for (const p of it.board.ports) {
    const s = lib.ports[p.type]; if (!s || s.inside) continue;   // inside connectors (antenna, JST wiring) need no opening
    const b = it.board, t = b.pcb.t, w = b.pcb.w, l = b.pcb.l;
    const zc = p.side === 'bottom' ? -s.h / 2 : t + s.h / 2;
    const loc = { 'y-': [[p.at, 0, zc], [0, -1, 0]], 'y+': [[p.at, l, zc], [0, 1, 0]], 'x-': [[0, p.at, zc], [-1, 0, 0]], 'x+': [[w, p.at, zc], [1, 0, 0]] }[p.edge];
    if (!loc) continue;
    const c = M.xform(it.M, loc[0]), n = M.xdir(it.M, loc[1]), k = axisOf(n), sg = Math.sign(n[k]);
    if (k === 2) continue;
    if (Math.abs(n[k]) < 0.995) { warn.push(`${p.name} on ${it.name} doesn't face a wall square-on (the board is tilted or turned at an angle), so no opening was made.`); continue; }
    const dist = sg > 0 ? inner.max[k] - c[k] : c[k] - inner.min[k];
    const big = A.plugRoom && s.plug, cw = (big ? s.plug.w : s.w) + 2 * fit, ch = (big ? s.plug.h : s.h) + 2 * fit;
    if (dist > T.ports.maxDistance + room + fit + xPad * (k === 0 ? 1 : 0)) { warn.push(`${p.name} on ${it.name} is ${fmt(dist, 1)} mm from the wall, so no opening was made. Move the board to the edge or use an extension cable.`); continue; }
    cuts.push({ name: `${p.name} (${it.name})`, k, sg, c, mouth: c[k], w: cw, h: ch, r: Math.min((s.r || 0) + fit, cw / 2 - 0.01, ch / 2 - 0.01),
      from: sg > 0 ? inner.max[k] - 0.6 : outer.min[k] - 1, to: sg > 0 ? outer.max[k] + 1 : inner.min[k] + 0.6, plug: !!big });
    if (c[2] - ch / 2 < outer.min[2] + 0.6) warn.push(`The opening for ${p.name} on ${it.name} would cut through the bottom of the case; raise the board ${fmt(outer.min[2] + 0.6 - (c[2] - ch / 2), 1)} mm.`);
  }

  // screen windows
  const windows = [];
  if (A.window) for (const it of list) {
    const sc = it.board.screen; if (!sc?.active) continue;
    const up = M.xdir(it.M, [0, 0, 1]);
    const t = it.board.pcb.t, a = sc.active, zt = t + sc.outline.h;
    const top = M.xform(it.M, [a.x, a.y, zt])[2];
    if (up[2] < 0.9) { warn.push(`The screen on ${it.name} faces down, so no window was cut.`); continue; }
    if (inner.max[2] - top > T.screen.nearTop) { warn.push(`The screen on ${it.name} is ${fmt(inner.max[2] - top, 1)} mm below the lid; raise it to the top for a window.`); continue; }
    const pts = [[a.x, a.y], [a.x + a.w, a.y], [a.x + a.w, a.y + a.l], [a.x, a.y + a.l]].map(([x, y]) => M.xform(it.M, [x, y, zt]));
    const xs = pts.map(q => q[0]), ys = pts.map(q => q[1]), mg = T.screen.margin;
    if (lidFix === 'board' && holed.includes(it) && sc.outline) {   // open up to the glass, keeping a thin lip over its edge
      const o = sc.outline, lp = T.screen.lip ?? 1;
      const G = [[o.x + lp, o.y + lp], [o.x + o.w - lp, o.y + o.l - lp]].map(([x, y]) => M.xform(it.M, [x, y, zt]));
      windows.push({ x0: Math.min(G[0][0], G[1][0], Math.min(...xs) - mg), y0: Math.min(G[0][1], G[1][1], Math.min(...ys) - mg), x1: Math.max(G[0][0], G[1][0], Math.max(...xs) + mg), y1: Math.max(G[0][1], G[1][1], Math.max(...ys) + mg), bezel: Math.min(bezel, lidT - 0.2), name: it.name });
      continue;
    }
    windows.push({ x0: Math.min(...xs) - mg, y0: Math.min(...ys) - mg, x1: Math.max(...xs) + mg, y1: Math.max(...ys) + mg, bezel: Math.min(bezel, lidT - 0.2), name: it.name });
  }

  // keep-out zones: warn about metal (screws, inserts, nuts) in front of antennas and radars
  for (const it of list) for (const ko of it.board.keepouts) {
    const t = it.board.pcb.t, r = ko.reach || 10;
    const z0 = ko.dir === 'bottom' ? -r : ko.dir === 'both' ? -r : t, z1 = ko.dir === 'bottom' ? 0 : t + r;
    const P = [[ko.x, ko.y, z0], [ko.x + ko.w, ko.y + ko.l, z1]].map(q => M.xform(it.M, q));
    const bx = { min: [0, 1, 2].map(k => Math.min(P[0][k], P[1][k])), max: [0, 1, 2].map(k => Math.max(P[0][k], P[1][k])) };
    const inside = (x, y) => x > bx.min[0] && x < bx.max[0] && y > bx.min[1] && y < bx.max[1];
    const metal = [...posts.map(p => ['lid screw', p.x, p.y]), ...mounts.filter(m => m.board !== it.name).map(m => ['board screw', m.x, m.y])].filter(([, x, y]) => inside(x, y));
    if (metal.length) warn.push(`A ${metal[0][0]} sits in front of the ${ko.name.toLowerCase()} on ${it.name}. Metal there weakens the signal; move the board or the screw.`);
    if (ko.kind === 'radar') info.push(`The ${it.name} radar looks through the ${ko.dir === 'top' ? fmt(lidT, 1) + ' mm lid' : 'case'}. Keep that area free of metal, paint and labels.`);
  }

  // print fit + splitting
  const printer = T.printers[A.printer] || Object.values(T.printers)[0];
  const size = [0, 1, 2].map(k => outer.max[k] - outer.min[k]);
  const tiltRad = tilt * Math.PI / 180;
  const tiltedH = size[2] * Math.cos(tiltRad) + size[1] * Math.sin(tiltRad);
  const baseH = splitZ - outer.min[2], lidH = outer.max[2] - splitZ;
  const fits = size[0] <= printer.bed[0] && size[1] <= printer.bed[1] && Math.max(baseH + (tilt ? size[1] * Math.sin(tiltRad) : 0), lidH) <= printer.bed[2];
  let split = null;
  if (!fits && A.autoSplit) {
    const k = size[0] / printer.bed[0] >= size[1] / printer.bed[1] ? 0 : 1, n = Math.ceil(size[k] / (printer.bed[k] - T.split.edge));
    if (tilt) warn.push('This case is too big for the printer, and splitting does not work with a tilted stand yet. Turn tilt off or pick a bigger printer.');
    else if (n > 1) { split = { k, at: [] }; for (let i = 1; i < n; i++) split.at.push(outer.min[k] + size[k] * i / n); info.push(`Too big for the ${printer.label}, so it is split into ${n} parts along ${'XY'[k]}.`);
      if (size[1 - k] > printer.bed[1 - k]) warn.push(`It is also ${fmt(size[1 - k], 0)} mm along ${'XY'[1 - k]}, more than the ${printer.label} bed. Splitting both ways is not supported yet; pick a bigger printer or a smaller layout.`); }
  } else if (!fits) warn.push(`At ${size.map(v => fmt(v, 0)).join(' × ')} mm this is too big for the ${printer.label}. Turn on "Split if too big" or pick another printer.`);

  // weight balance for the tilted stand
  let stand = null;
  if (tilt > 0.5) {
    const pivot = [0, outer.min[1], outer.min[2]];
    const R = p => { const y = p[1] - pivot[1], z = p[2] - pivot[2]; return [p[0], pivot[1] + y * Math.cos(tiltRad) - z * Math.sin(tiltRad), pivot[2] + y * Math.sin(tiltRad) + z * Math.cos(tiltRad)]; };
    // rough centre of weight: shell volume + board volumes (boards about twice as dense as the printed shell)
    const shellV = size[0] * size[1] * size[2] - (inner.max[0] - inner.min[0]) * (inner.max[1] - inner.min[1]) * (inner.max[2] - inner.min[2]);
    let m = shellV, c = M.scale([(outer.min[0] + outer.max[0]) / 2, (outer.min[1] + outer.max[1]) / 2, (outer.min[2] + outer.max[2]) / 2], shellV);
    for (const it of list) { const v = 2 * (it.box.max[0] - it.box.min[0]) * (it.box.max[1] - it.box.min[1]) * (it.box.max[2] - it.box.min[2]) * 0.35; m += v; c = M.add(c, M.scale(it.box.min.map((a, k) => (a + it.box.max[k]) / 2), v)); }
    const cg = R(M.scale(c, 1 / m)), back = pivot[1] + size[1] * Math.cos(tiltRad);
    const margin = Math.min(cg[1] - pivot[1], back - cg[1]);
    stand = { tilt, pivot, cgY: cg[1], cgZ: cg[2], front: pivot[1], back, margin, stable: margin > 5 };
    if (!stand.stable) warn.push(`At ${fmt(tilt, 0)}° the weight sits only ${fmt(margin, 1)} mm inside the stand's edge, so it could tip. Use less tilt.`);
    else info.push(`Stable at ${fmt(tilt, 0)}°: the weight sits ${fmt(margin, 0)} mm inside the stand's edges.`);
  }

  // seal, stacking
  const seal = A.seal === 'gasket';
  if (seal && (flatLid ? wall < 2.8 : wall < 3.8)) warn.push(`A gasket needs walls of at least ${flatLid ? 3 : 4} mm (now ${fmt(wall, 1)}). Set Walls to ${flatLid ? 3 : 4}.`);
  if (seal) { addBom('TPU gasket (printed, in the zip)', 1); if (lidFix === 'snap') warn.push('A gasket needs the lid screwed down to squeeze it; set "Lid held by" to screws.'); info.push('Splash-resistant, not waterproof: use cable glands for any cable exits, and keep openings on the underside or covered.'); }
  const topChamfer = Math.max(0, Math.min(lidT - 0.4, A.topChamfer === '' || A.topChamfer == null ? (tShape?.topChamfer || 0) : ev(A.topChamfer, 0)));
  const stack = A.stack ? { h: Math.max(0.8, Math.min(2.4, floor - 0.6)), d: 5, hole: Math.max(0, ev(A.stackHole, 0)) } : null;
  if (stack && floor < 2) warn.push('Stacking sockets need a floor of at least 2 mm.');
  if (stack?.hole) for (const it of list) { const cx = (outer.min[0] + outer.max[0]) / 2, cy = (outer.min[1] + outer.max[1]) / 2, r = stack.hole / 2 + 1; if (cx + r > it.box.min[0] && cx - r < it.box.max[0] && cy + r > it.box.min[1] && cy - r < it.box.max[1]) warn.push(`The wire hole through the middle is over ${it.name}.`); }
  // boards that overlap each other
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) { const a = list[i].box, b = list[j].box; if ([0, 1, 2].every(k => a.min[k] < b.max[k] - 0.2 && b.min[k] < a.max[k] - 0.2)) warn.push(`${list[i].name} and ${list[j].name} overlap.`); }

  const P = { A, fit, wall, floor, lidT, room, radius: Ro, Ri, corner, topChamfer, seal, stack, insts: list, inner, outer, splitZ, floorTop, flatLid, lidDepth, lidFix, lidBosses, mounts, cradles, posts, cuts, windows, split, stand, tilt,
    printer, size, tiltedH, fits, bom, warn, info, lip: T.lid.lip, lipWall: T.lid.lipWall };

  // add-ons (cable openings, strain reliefs, clips...) and the wiring plan
  const C = T.cables;
  if (C) {
    P.features = planFeatures(P, A.features || [], { T, C, lib, insts: list, params });
    for (const { r } of P.features.list) { warn.push(...(r.warn || [])); info.push(...(r.info || [])); for (const [k, n] of Object.entries(r.bom || {})) addBom(k, n); }
    P.endpoints = endpoints(list, lib, P.features.list);
    P.wiring = planWiring(P, A.wires || [], P.endpoints, list, C);
    warn.push(...P.wiring.warn);
    for (const [k, n] of Object.entries(P.wiring.bom)) addBom(k, n);
    const clipN = P.wiring.clips.filter(c => c).length;
    if (clipN) info.push(`${clipN} wire clip${clipN > 1 ? 's' : ''} added along the routes.`);
  }
  return P;
}

// ------------------------------------------------------------------ build
export function build(P, T) {
  if (P.empty) return { parts: [] };
  const { inner: I, outer: O, splitZ: sz, floorTop: ft, radius: R, Ri, fit } = P;
  const lip = P.lip, lw = P.lipWall;
  // case outlines: rounded or chamfered corners
  const seg = P.corner === 'chamfer' ? 1 : 6, rb = (x0, y0, z0, x1, y1, z1, r) => rrPrism(x0, y0, x1, y1, r, seg, z0, z1);
  // base
  const baseAdd = [], baseCut = [], lidAdd = [], lidCut = [];
  // hollow out first, so everything added inside (standoffs, posts, holders) stays
  let base = rb(O.min[0], O.min[1], O.min[2], O.max[0], O.max[1], sz, R).subtract(rb(I.min[0], I.min[1], ft, I.max[0], I.max[1], sz + 1, Ri));
  let lid = rb(O.min[0], O.min[1], sz, O.max[0], O.max[1], O.max[2] - P.topChamfer, R);
  if (P.topChamfer > 0.05) {   // bevelled top edge
    const c = P.topChamfer, zt = O.max[2], a = roundRect(O.min[0], O.min[1], O.max[0], O.max[1], R, seg), b = roundRect(O.min[0] + c, O.min[1] + c, O.max[0] - c, O.max[1] - c, R, seg);
    if (a.length === b.length) lid = lid.union(loft(a.map(([x, y]) => [x, y, zt - c - 0.01]), b.map(([x, y]) => [x, y, zt])));
    else lid = lid.union(rb(O.min[0], O.min[1], zt - c - 0.01, O.max[0], O.max[1], zt, R));
  }
  if (!P.flatLid) {
    lid = lid.subtract(rb(I.min[0], I.min[1], sz - 1, I.max[0], I.max[1], I.max[2], Ri));
    // lip on the base (inner half of the wall), groove in the lid
    const h = P.wall / 2;
    const ring = rb(I.min[0] - h, I.min[1] - h, sz, I.max[0] + h, I.max[1] + h, sz + lip, Ri + h).subtract(rb(I.min[0], I.min[1], sz - 1, I.max[0], I.max[1], sz + lip + 1, Ri));
    baseAdd.push(ring);
    lidCut.push(rb(I.min[0] - h - fit, I.min[1] - h - fit, sz - 1, I.max[0] + h + fit, I.max[1] + h + fit, sz + lip + fit, Ri + h + fit));
  } else if (P.lidFix !== 'board') {
    // flat lid with a short skirt that drops inside the walls (not needed when the board's screws line the lid up)
    let skirt = rb(I.min[0] + fit, I.min[1] + fit, sz - lip, I.max[0] - fit, I.max[1] - fit, sz + 0.01, Math.max(0.2, Ri - fit))
      .subtract(rb(I.min[0] + fit + lw, I.min[1] + fit + lw, sz - lip - 1, I.max[0] - fit - lw, I.max[1] - fit - lw, sz + 1, Math.max(0.2, Ri - fit - lw)));
    const notches = P.posts.map(p => cyl(p.x, p.y, sz - lip - 1, sz + 1, p.od / 2 + fit, 20));
    if (notches.length) skirt = skirt.subtract(unionAll(notches));
    lidAdd.push(skirt);
  }
  // snap fit: bumps on the skirt / lip, matching dents in the other part
  if (P.lidFix === 'snap') {
    const bh = T.lid.snapBump, bwid = T.lid.snapWidth, zc = P.flatLid ? sz - lip / 2 : sz + lip / 2;
    const cx = (I.min[0] + I.max[0]) / 2, cy = (I.min[1] + I.max[1]) / 2;
    const ox = P.flatLid ? fit + lw : -P.wall / 2, oy = ox;   // face the bump sticks out from
    const bumps = [
      box(cx - bwid / 2, I.min[1] + ox - bh, zc - 0.5, cx + bwid / 2, I.min[1] + ox + 0.01, zc + 0.5), box(cx - bwid / 2, I.max[1] - ox - 0.01, zc - 0.5, cx + bwid / 2, I.max[1] - ox + bh, zc + 0.5),
      box(I.min[0] + oy - bh, cy - bwid / 2, zc - 0.5, I.min[0] + oy + 0.01, cy + bwid / 2, zc + 0.5), box(I.max[0] - oy - 0.01, cy - bwid / 2, zc - 0.5, I.max[0] - oy + bh, cy + bwid / 2, zc + 0.5)];
    const grow = (s, g) => { const b = s.bounds(); return box(b.min[0] - g, b.min[1] - g, b.min[2] - g, b.max[0] + g, b.max[1] + g, b.max[2] + g); };
    if (P.flatLid) {
      // skirt is inside the base wall: bumps point outward from the skirt into dents in the base wall
      const out = [box(cx - bwid / 2, I.min[1] + fit - bh, zc - 0.5, cx + bwid / 2, I.min[1] + fit + 0.01, zc + 0.5), box(cx - bwid / 2, I.max[1] - fit - 0.01, zc - 0.5, cx + bwid / 2, I.max[1] - fit + bh, zc + 0.5),
        box(I.min[0] + fit - bh, cy - bwid / 2, zc - 0.5, I.min[0] + fit + 0.01, cy + bwid / 2, zc + 0.5), box(I.max[0] - fit - 0.01, cy - bwid / 2, zc - 0.5, I.max[0] - fit + bh, cy + bwid / 2, zc + 0.5)];
      lidAdd.push(...out); baseCut.push(...out.map(b => grow(b, fit)));
    } else { baseAdd.push(...bumps); lidCut.push(...bumps.map(b => grow(b, fit))); }
  }
  // lid screw posts
  for (const p of P.posts) {
    baseAdd.push(cyl(p.x, p.y, ft - 0.01, sz, p.od / 2, 24));
    baseCut.push(cyl(p.x, p.y, sz - Math.min(T.boss.pilotDepth, sz - ft - 0.6), sz + 1, p.pilot / 2, 16));
    if (!P.flatLid) lidAdd.push(cyl(p.x, p.y, sz + 0.01, P.inner.max[2] + 0.01, p.od / 2, 24));
    const capt = P.A.captive ? T.lid.captive : 0;
    lidCut.push(cyl(p.x, p.y, sz + capt, O.max[2] + 1, p.clear / 2, 16));
    if (capt) lidCut.push(cyl(p.x, p.y, sz - 1, sz + capt, (p.pilot + 0.15) / 2, 16));
    lidCut.push(cyl(p.x, p.y, O.max[2] - p.headH, O.max[2] + 1, p.head / 2, 20));
  }
  // bosses under the lid for screws that come up through the board
  for (const b of P.lidBosses || []) {
    lidAdd.push(cyl(b.x, b.y, b.z0, I.max[2] + 0.01, b.od / 2, 24));
    lidCut.push(cyl(b.x, b.y, b.z0 - 1, b.z0 + b.depth, b.hole / 2, 16));
  }
  // board standoffs
  for (const m of P.mounts) {
    baseAdd.push(cyl(m.x, m.y, ft - 0.01, m.z1, m.od / 2, 24));
    if (m.fix === 'self-tap' || m.fix === 'insert') baseCut.push(cyl(m.x, m.y, m.z1 - m.depth, m.z1 + 1, m.holeD / 2, 16));
    else {
      baseCut.push(cyl(m.x, m.y, O.min[2] - 1, m.z1 + 1, m.holeD / 2, 16));
      if (m.nut) baseCut.push(hex(m.x, m.y, m.nut.af, O.min[2] - 1, O.min[2] + m.nut.t));
      if (m.head) baseCut.push(cyl(m.x, m.y, O.min[2] - 1, O.min[2] + m.head.h, m.head.d / 2, 20));
    }
  }
  for (const c of P.cradles) baseAdd.push(box(c.x0, c.y0, c.z0 - 0.01, c.x1, c.y1, c.z1));
  // port openings (cut through whichever part they reach)
  for (const c of P.cuts) {
    const prof = roundRect(-c.w / 2, c.c[2] - c.h / 2, c.w / 2, c.c[2] + c.h / 2, c.r, 4);
    let s = extrudeX(prof, c.from, c.to);
    if (c.k === 0) s = s.transform(p => [p[0], p[1] + c.c[1], p[2]]);
    else s = s.transform(p => [-p[1] + c.c[0], p[0], p[2]]);
    baseCut.push(s); lidCut.push(s);
  }
  // screen windows with a bevel
  for (const w of P.windows) {
    lidCut.push(box(w.x0, w.y0, P.inner.max[2] - 2, w.x1, w.y1, O.max[2] + 1));
    if (w.bezel > 0.05) lidCut.push(frustum(w.x0, w.y0, w.x1, w.y1, O.max[2] - w.bezel, O.max[2] + 0.01, w.bezel + 0.01));
  }
  // lid seal: a groove around the top of the base wall and a TPU gasket to sit in it
  let extrasPre = [];
  if (P.seal) {
    const off = P.flatLid ? P.wall / 2 : P.wall * 0.75, gw = P.flatLid ? Math.min(1.6, P.wall - 1.4) : Math.min(1.4, P.wall / 2 - 1.0), gd = 1.2;
    if (gw > 0.6) {
      const ring = (o1, o2, z0, z1) => rb(I.min[0] - o2, I.min[1] - o2, z0, I.max[0] + o2, I.max[1] + o2, z1, Ri + o2).subtract(rb(I.min[0] - o1, I.min[1] - o1, z0 - 1, I.max[0] + o1, I.max[1] + o1, z1 + 1, Math.max(0.2, Ri + o1)));
      baseCut.push(ring(off - gw / 2, off + gw / 2, sz - gd, sz + 2));
      let gasket = ring(off - gw / 2 + 0.15, off + gw / 2 - 0.15, sz - gd + 0.01, sz + 0.5);
      for (const p of P.posts) gasket = gasket.subtract(cyl(p.x, p.y, sz - 5, sz + 5, p.od / 2 + 0.2, 20));
      extrasPre.push({ name: 'Gasket (TPU)', key: 'gasket', solid: gasket, printSolid: gasket, print: 'asis', extra: true });
      for (const p of P.posts) baseAdd.push(cyl(p.x, p.y, sz - gd - 0.5, sz, p.od / 2 + 0.01, 20));   // keep post tops solid
    }
  }
  // stacking: pegs on the lid, sockets under the floor, optional wire hole through both
  if (P.stack) {
    const cx = (O.min[0] + O.max[0]) / 2, cy = (O.min[1] + O.max[1]) / 2, inset = 8, st = P.stack;
    for (const [x, y] of [[O.min[0] + inset, cy], [O.max[0] - inset, cy], [cx, O.min[1] + inset], [cx, O.max[1] - inset]]) {
      lidAdd.push(cyl(x, y, O.max[2] - 0.01, O.max[2] + st.h - 0.3, st.d / 2, 24));
      baseCut.push(cyl(x, y, O.min[2] - 1, O.min[2] + st.h, st.d / 2 + fit + 0.1, 24));
    }
    if (st.hole > 0) { const h = cyl(cx, cy, O.min[2] - 1, O.max[2] + 3, st.hole / 2, 24); baseCut.push(h); lidCut.push(h); }
  }
  // themes and surface finishes
  const style = { theme: P.A.theme, intensity: +P.A.intensity, seed: +P.A.seed || 1, finish: P.A.finish, finishFaces: P.A.finishFaces, finishScale: P.A.finishScale };
  const DEC = (P.A.theme && P.A.theme !== 'none') || (P.A.finish && P.A.finish !== 'none') ? decorate(P, T, style) : null;
  if (DEC) { baseCut.push(...DEC.baseCut); lidCut.push(...DEC.lidCut); baseAdd.push(...DEC.baseAdd); lidAdd.push(...DEC.lidAdd); P.decorCount = DEC.count; }

  // add-ons and wire clips
  let extras = [];
  if (P.features) {
    const FX = buildFeatures(P, P.features, P.features.ctx);
    baseAdd.push(...FX.baseAdd); baseCut.push(...FX.baseCut); lidAdd.push(...FX.lidAdd); lidCut.push(...FX.lidCut); extras = FX.parts;
    for (const c of P.wiring?.clips || []) baseAdd.push(clipSolid(T.cables, T, 'snap', c.dc, c.count, P.fit).transform(floorFrame(P, c.x, c.y, c.rz).toWorld));
  }
  base = unionAll([base, ...baseAdd]);
  if (baseCut.length) base = base.subtract(unionAll(baseCut));
  lid = unionAll([lid, ...lidAdd]);
  if (lidCut.length) lid = lid.subtract(unionAll(lidCut));

  // clash check: does any board touch the case where it shouldn't?
  const clashes = [];
  for (const it of P.insts || []) {
    const pr = boardProxy(it); if (!pr) continue;
    for (const [nm, sol] of [['base', base], ['lid', lid]]) { const v = volume(pr.intersect(sol)); if (v > 0.5) clashes.push({ board: it.name, part: nm, v }); }
  }
  P.clashes = clashes;
  let parts = [{ name: 'Base', key: 'base', solid: base, print: 'up' }, { name: 'Lid', key: 'lid', solid: lid, print: 'flip' }, ...extrasPre];

  // split into printable pieces, with plates inside the walls across each seam
  if (P.split) {
    const k = P.split.k, cuts = [O.min[k] - 1, ...P.split.at, O.max[k] + 1], out = [], j = 1 - k, ov = T.split.overlap, th = T.split.plate;
    for (const part of parts) {
      for (let i = 0; i < cuts.length - 1; i++) {
        const lo = [O.min[0] - 1, O.min[1] - 1, O.min[2] - 1], hi = [O.max[0] + 1, O.max[1] + 1, O.max[2] + 1];
        lo[k] = cuts[i]; hi[k] = cuts[i + 1];
        let piece = part.solid.intersect(box(...lo, ...hi));
        if (i < cuts.length - 2 && part.key === 'base') {
          const c = cuts[i + 1], z0 = ft + 0.5, z1 = sz - 1;
          for (const side of [0, 1]) {
            const a = side ? I.max[j] - th - fit : I.min[j] + fit, bnd = [a, a + th];
            const L = [0, 0, z0], H = [0, 0, z1]; L[k] = c - ov; H[k] = c + ov; L[j] = bnd[0]; H[j] = bnd[1];
            piece = piece.union(box(...L, ...H));
          }
        }
        out.push({ name: `${part.name} ${i + 1}`, key: part.key + (i + 1), solid: piece, print: part.print, piece: i, of: cuts.length - 1 });
      }
    }
    parts = out;
  }
  parts.push(...extras);
  // tilted stand: rotate about the front-bottom edge and add a wedge under it
  if (P.stand) {
    const t = P.tilt * Math.PI / 180, pv = P.stand.pivot, D = O.max[1] - O.min[1];
    const rot = p => { const y = p[1] - pv[1], z = p[2] - pv[2]; return [p[0], pv[1] + y * Math.cos(t) - z * Math.sin(t), pv[2] + y * Math.sin(t) + z * Math.cos(t)]; };
    parts = parts.map(p => ({ ...p, solid: p.solid.transform(rot) }));
    // the stand: two side rails and a back brace, not a solid block (saves a lot of plastic)
    const prof = [[pv[1], pv[2]], [pv[1] + D * Math.cos(t), pv[2]], [pv[1] + D * Math.cos(t), pv[2] + D * Math.sin(t)]], x0 = O.min[0] + R * 0.3, x1 = O.max[0] - R * 0.3, rw = Math.min(8, (x1 - x0) / 4);
    const brace = extrudeX([[pv[1] + D * Math.cos(t) - 6, pv[2]], [pv[1] + D * Math.cos(t), pv[2]], [pv[1] + D * Math.cos(t), pv[2] + D * Math.sin(t)], [pv[1] + D * Math.cos(t) - 6, pv[2] + Math.max(0, (D * Math.cos(t) - 6) * Math.tan(t))]], x0, x1);
    const wedge = unionAll([extrudeX(prof, x0, x0 + rw), extrudeX(prof, x1 - rw, x1), brace]);
    const bi = parts.findIndex(p => p.key === 'base');
    if (bi >= 0) parts[bi] = { ...parts[bi], solid: parts[bi].solid.union(wedge) };
    // lift everything so the stand sits on the original floor height
    P.tiltM = M.chain(M.trans(0, pv[1], pv[2]), M.rotX(P.tilt), M.trans(0, -pv[1], -pv[2]));
  }
  return { parts };
}

// ------------------------------------------------------------------ printability
// Faces that hang over air when printed: more than `maxAngle` past vertical and not on the bed.
export function overhangs(solid, print, T) {
  const lim = Math.cos((90 - T.overhang.maxAngle) * Math.PI / 180), b = solid.bounds();
  let area = 0; const flags = [];
  for (const tr of solid.triangles()) {
    const nz = print === 'flip' ? -tr.n[2] : tr.n[2];
    const zs = tr.t.map(v => print === 'flip' ? b.max[2] - v[2] : v[2] - b.min[2]);
    const bad = nz < -lim && Math.min(...zs) > 0.15;
    flags.push(bad);
    if (bad) { const [p, q, r] = tr.t, u = M.sub(q, p), v = M.sub(r, p); area += M.len(M.cross(u, v)) / 2; }
  }
  return { flags, area };
}
