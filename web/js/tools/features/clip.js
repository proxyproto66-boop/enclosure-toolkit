// Cable clip on the floor: a snap clip, or an anchor to zip-tie a cable or bundle down.
import { box } from '../../core/shapes.js';
import { floorFrame } from './util.js';
import { floorFields } from './place.js';
import { fmt } from '../../core/expr.js';

export function onFloor(ctx, a, w, l, name) {
  const P = ctx.P, x = ctx.ev(a.x, 0), y = ctx.ev(a.y, 0), rz = +a.rz || 0, warn = [];
  const r = Math.hypot(w, l) / 2, I = P.inner;
  if (x - r < I.min[0] || x + r > I.max[0] || y - r < I.min[1] || y + r > I.max[1]) warn.push(`${name} at (${fmt(x, 0)}, ${fmt(y, 0)}) is too close to the wall or outside the case.`);
  const under = [...ctx.insts].filter(it => x + r > it.box.min[0] && x - r < it.box.max[0] && y + r > it.box.min[1] && y - r < it.box.max[1] && it.box.min[2] < P.floorTop + 8);
  if (under.length) warn.push(`${name} sits under ${under.map(i => i.name).join(', ')}; check there is room.`);
  return { x, y, rz, F: floorFrame(P, x, y, rz), warn };
}
export function clipSolid(C, T, style, dc, count, fit) {
  const K = C.clip, w = K.wall, L = K.length, Wb = count * dc + fit * 2;
  if (style === 'ziptie') {
    const Z = C.relief.zipTie, bu = Z.w + 3, h = Z.t + 2.4;
    return box(-bu / 2, -4, -0.01, bu / 2, 4, h).subtract(box(-Z.w / 2 - 0.2, -5, 1, Z.w / 2 + 0.2, 5, 1 + Z.t + 0.4));
  }
  const H = dc + 0.3, lip = Math.max(0.3, K.lip * dc), parts = [];
  for (const s of [-1, 1]) {
    const v0 = s > 0 ? Wb / 2 : -Wb / 2 - w, v1 = v0 + w;
    parts.push(box(-L / 2, v0, -0.01, L / 2, v1, H + 1.0));
    parts.push(s > 0 ? box(-L / 2, Wb / 2 - lip, H, L / 2, Wb / 2 + 0.01, H + 1.0) : box(-L / 2, -Wb / 2 - 0.01, H, L / 2, -Wb / 2 + lip, H + 1.0));
  }
  return parts.reduce((a, b) => a.union(b));
}

export default {
  type: 'clip', label: 'Cable clip', group: 'floor', icon: 'clip',
  help: 'Holds wires to the floor: a snap clip you press them into, or an anchor for a zip tie.',
  fields: () => [
    { k: 'style', label: 'Style', type: 'select', options: () => [['snap', 'Snap clip'], ['ziptie', 'Zip-tie anchor']] },
    { k: 'cable', label: 'Wire Ø', type: 'expr', unit: 'mm' },
    { k: 'count', label: 'Wires side by side', type: 'expr', unit: '' },
    ...floorFields],
  defaults: () => ({ style: 'snap', cable: '1.6', count: '3', x: '0', y: '0', rz: 0 }),
  plan(ctx, a) {
    const dc = Math.max(0.5, ctx.ev(a.cable, 1.6)), count = Math.max(1, Math.round(ctx.ev(a.count, 1)));
    const r = onFloor(ctx, a, ctx.C.clip.length + 2, count * dc + 4, 'Cable clip');
    return { ...r, dc, count, bom: a.style === 'ziptie' ? { 'Zip tie, 3.6 mm wide': 1 } : {} };
  },
  build(ctx, a, r) { return { add: [clipSolid(ctx.C, ctx.T, a.style, r.dc, r.count, ctx.fit)], frame: r.F }; },
};
