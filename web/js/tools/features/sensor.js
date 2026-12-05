// Sensor windows. "Thin window" leaves a thin skin (radar, light sensors see through plastic);
// "Hole + clear insert" has a recess for a glued-in clear disc; "Gas sensor chamber" walls a sensor board off
// from the warm electronics and gives it its own vents to the outside.
import { faceFields, onWall } from './place.js';
import { throughD, slotGrid, faceFrame } from './util.js';
import { discD } from './common5.js';
import { box, roundRect } from '../../core/shapes.js';
import { fmt } from '../../core/expr.js';

const STYLES = [['thin', 'Thin window'], ['insert', 'Hole + clear insert'], ['gas', 'Gas sensor chamber']];
export default {
  type: 'sensor', label: 'Sensor window', group: 'wall', faces: 'all', icon: 'sensor',
  help: 'A thin window for radar or light sensors, a hole for a clear insert, or a separate vented chamber for a gas sensor.',
  fields: () => [{ k: 'style', label: 'Style', type: 'select', options: () => STYLES },
    { k: 'board', label: 'Sensor board', type: 'select', options: ctx => [['', 'Pick a board…'], ...ctx.boardOptions()], when: a => a.style === 'gas' },
    { k: 'w', label: 'Width', type: 'expr', unit: 'mm', when: a => a.style !== 'gas' }, { k: 'h', label: 'Height', type: 'expr', unit: 'mm', when: a => a.style === 'thin' },
    ...faceFields.map(f => ({ ...f, when: a => a.style !== 'gas' }))],
  defaults: () => ({ style: 'thin', board: '', w: '16', h: '30', wall: 'top', u: '0', z: '0' }),
  plan(ctx, a) {
    const S = ctx.K.sensor;
    if (a.style !== 'gas') {
      const w = Math.max(2, ctx.ev(a.w, 16)), h = a.style === 'thin' ? Math.max(2, ctx.ev(a.h, 30)) : w;
      const r = onWall(ctx, a, w + 2, h + 2, 'Sensor window');
      if (!r.F) return r;
      if (a.style === 'thin') r.info = [`Leaves a ${S.windowSkin} mm skin. Radar sees through plastic without paint or metal; light sensors want white or clear.`];
      else r.info = [`Recess for a ${fmt(w + 2, 1)} mm clear disc (cut from acrylic or PETG sheet), glued in from inside.`];
      return { ...r, w, h };
    }
    // gas chamber around a board
    const it = ctx.insts.find(i => i.uid === a.board || i.name === a.board) || null, P = ctx.P, warn = [], info = [];
    if (!it) return { warn: ['Gas sensor chamber: pick the sensor board.'] };
    const g = S.chamberGap, cw = S.chamberWall, I = P.inner;
    let x0 = it.box.min[0] - g, x1 = it.box.max[0] + g, y0 = it.box.min[1] - g, y1 = it.box.max[1] + g;
    const dist = { 'x-': x0 - I.min[0], 'x+': I.max[0] - x1, 'y-': y0 - I.min[1], 'y+': I.max[1] - y1 }, wall = Object.keys(dist).sort((p, q) => dist[p] - dist[q])[0];
    if (wall === 'x-') x0 = I.min[0] - 0.5; if (wall === 'x+') x1 = I.max[0] + 0.5; if (wall === 'y-') y0 = I.min[1] - 0.5; if (wall === 'y+') y1 = I.max[1] + 0.5;
    const others = ctx.insts.filter(o => o !== it && o.box.min[0] < x1 + cw && o.box.max[0] > x0 - cw && o.box.min[1] < y1 + cw && o.box.max[1] > y0 - cw);
    if (others.length) warn.push(`The gas sensor chamber around ${it.name} runs into ${others.map(o => o.name).join(', ')}. Move ${it.name} to a wall, away from the other boards.`);
    if (dist[wall] > 15) warn.push(`${it.name} is ${fmt(dist[wall], 0)} mm from the nearest wall, so its chamber is long. Move it closer to a wall for faster readings.`);
    info.push(`${it.name} gets its own chamber with vents in the ${{ 'x-': 'left', 'x+': 'right', 'y-': 'front', 'y+': 'back' }[wall]} wall, away from the heat of the other boards. Seal the wire notch with a dab of putty or hot glue.`);
    return { warn, info, it, wall, x0, x1, y0, y1, F: faceFrame(P, wall), gasBox: true };
  },
  build(ctx, a, r) {
    const S = ctx.K.sensor;
    if (a.style === 'thin') return { cut: [throughD(roundRect(r.u - r.w / 2, r.z - r.h / 2, r.u + r.w / 2, r.z + r.h / 2, 1, 3), S.windowSkin, r.F.thick + 1)] };
    if (a.style === 'insert') return { cut: [discD(r.u, r.z, r.w / 2, -1, r.F.thick + 1, 32), discD(r.u, r.z, r.w / 2 + 1, r.F.thick - 0.8, r.F.thick + 1, 32)] };
    if (!r.it) return {};
    const P = ctx.P, cw = S.chamberWall, z0 = P.floorTop - 0.01, z1 = P.inner.max[2] - ctx.fit, { x0, x1, y0, y1 } = r;
    // chamber walls (world frame), open on the outside wall
    const ring = box(x0 - cw, y0 - cw, z0, x1 + cw, y1 + cw, z1).subtract(box(x0, y0, z0 - 1, x1, y1, z1 + 1));
    let walls = ring;
    const I = P.inner;
    // no chamber wall inside the outer wall itself
    walls = walls.subtract(box(...{ 'x-': [I.min[0] - 5, y0 - cw - 1, z0 - 1, I.min[0] + 0.01, y1 + cw + 1, z1 + 1], 'x+': [I.max[0] - 0.01, y0 - cw - 1, z0 - 1, I.max[0] + 5, y1 + cw + 1, z1 + 1], 'y-': [x0 - cw - 1, I.min[1] - 5, z0 - 1, x1 + cw + 1, I.min[1] + 0.01, z1 + 1], 'y+': [x0 - cw - 1, I.max[1] - 0.01, z0 - 1, x1 + cw + 1, I.max[1] + 5, z1 + 1] }[r.wall]));
    // wire notch at the floor, on the side facing into the case
    const n = S.wireNotch, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    const notch = { 'x-': box(x1 - 1, cy - n / 2, z0 - 1, x1 + cw + 1, cy + n / 2, z0 + n), 'x+': box(x0 - cw - 1, cy - n / 2, z0 - 1, x0 + 1, cy + n / 2, z0 + n), 'y-': box(cx - n / 2, y1 - 1, z0 - 1, cx + n / 2, y1 + cw + 1, z0 + n), 'y+': box(cx - n / 2, y0 - cw - 1, z0 - 1, cx + n / 2, y0 + 1, z0 + n) }[r.wall];
    walls = walls.subtract(notch);
    // vent slots through the outer wall in front of the chamber
    const F = r.F, a0 = F.fromWorld([x0, y0, 0])[0], a1 = F.fromWorld([x1, y1, 0])[0], uc = (a0 + a1) / 2, uw = Math.abs(a1 - a0) - 2;
    const vz0 = P.floorTop + 1.5, vz1 = Math.min(P.splitZ, P.inner.max[2]) - 1.5;
    const vents = uw > 3 && vz1 - vz0 > 3 ? slotGrid(uc, (vz0 + vz1) / 2, { w: uw, h: vz1 - vz0 }, S.ventSlot, S.ventPitch, -1, F.thick + 1) : [];
    return { add: [walls], cut: vents.map(s => s.transform(F.toWorld)), frame: { toWorld: p => p, isWall: true } };
  },
};
