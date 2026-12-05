// Fan mount: a guard grille and screw holes for a 25 / 30 / 40 mm fan.
import { faceFields, onWall, behindClear } from './place.js';
import { holeGrid, ringGrid } from './util.js';
import { discD } from './common5.js';

export default {
  type: 'fan', label: 'Fan mount', group: 'wall', faces: 'all', icon: 'fan',
  help: 'A finger-safe grille and four screw holes for a small fan.',
  fields: (C, K) => [{ k: 'part', label: 'Fan', type: 'select', options: () => Object.entries(K.fans).map(([k, v]) => [k, v.label]) },
    { k: 'pattern', label: 'Grille', type: 'select', options: () => [['rings', 'Rings'], ['holes', 'Hex holes']] }, ...faceFields],
  defaults: () => ({ part: '30', pattern: 'rings', wall: 'y+', u: '0', z: '8' }),
  plan(ctx, a) {
    const f = ctx.K.fans[a.part] || ctx.K.fans['30'], r = onWall(ctx, a, f.size, f.size, f.label);
    if (!r.F) return r;
    const hit = behindClear(ctx, r.F, r.u, r.z, f.size, f.size, f.depth + 2);
    if (hit.length) r.warn.push(`${f.label}: needs ${f.depth + 2} mm behind it and hits ${hit.join(', ')}.`);
    return { ...r, f, title: f.label, bom: { [f.label]: 1, [`${f.screw} × ${f.depth + 6} mm screw + nut (fan)`]: 4 }, info: ['Fans push air out of the side with the label. Add a vent somewhere else so air can get in.'], endpoint: [r.u, r.F.thick + f.depth, r.z] };
  },
  build(ctx, a, r) {
    const f = r.f, t = r.F.thick, s = ctx.T.screws[f.screw] || ctx.T.screws.M3, R = f.size / 2 - 1.5;
    const cut = a.pattern === 'holes' ? holeGrid(r.u, r.z, { r: R }, 4, 5, -1, t + 1) : ringGrid(r.u, r.z, R, 2.4, 4.2, -1, t + 1);
    for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) cut.push(discD(r.u + x * f.holes / 2, r.z + y * f.holes / 2, s.clear / 2, -1, t + 1, 14));
    return { cut };
  },
};
