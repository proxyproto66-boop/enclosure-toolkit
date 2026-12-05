// Speaker: a grille in the case and a holder behind it that the speaker presses into.
import { faceFields, onWall, behindClear } from './place.js';
import { holeGrid, slotGrid, throughD } from './util.js';
import { discD } from './common5.js';
import { circle, roundRect } from '../../core/shapes.js';

export default {
  type: 'speaker', label: 'Speaker grille + holder', group: 'wall', faces: 'all', icon: 'speaker',
  help: 'Holes or slots for sound, and a ring or frame behind them that holds the speaker against the case.',
  fields: (C, K) => [{ k: 'part', label: 'Speaker', type: 'select', options: () => Object.entries(K.speakers).map(([k, v]) => [k, v.label]) },
    { k: 'pattern', label: 'Grille', type: 'select', options: () => [['holes', 'Round holes'], ['slots', 'Slots']] }, ...faceFields],
  defaults: () => ({ part: 'round-28', pattern: 'holes', wall: 'top', u: '0', z: '0' }),
  plan(ctx, a) {
    const sp = ctx.K.speakers[a.part] || Object.values(ctx.K.speakers)[0], W = (sp.d || sp.w) + 4, H = (sp.d || sp.l) + 4;
    const r = onWall(ctx, a, W, H, sp.label);
    if (!r.F) return r;
    const hit = behindClear(ctx, r.F, r.u, r.z, W, H, sp.h + 1.5);
    if (hit.length) r.warn.push(`${sp.label}: needs ${sp.h + 1.5} mm behind the grille and hits ${hit.join(', ')}.`);
    return { ...r, sp, title: sp.label, bom: { [sp.label]: 1 }, info: ['Press the speaker into the holder; a dab of hot glue on the rim stops buzzing.'], endpoint: [r.u, r.F.thick + sp.h, r.z] };
  },
  build(ctx, a, r) {
    const sp = r.sp, G = ctx.K.grille, t = r.F.thick, u = r.u, v = r.z, fit = ctx.fit;
    const area = sp.shape === 'circle' ? { r: sp.d / 2 - 2.5 } : { w: sp.w - 4, h: sp.l - 4 };
    const cut = a.pattern === 'slots' ? slotGrid(u, v, area, G.slot, G.slot + 1.6, -1, t + 1) : holeGrid(u, v, area, G.hole, G.pitch, -1, t + 1);
    const wall = 1.2, h = sp.h + 0.6, d0 = t - 0.01, d1 = t + h;
    let holder;
    if (sp.shape === 'circle') {
      const ri = sp.d / 2 + fit;
      holder = discD(u, v, ri + wall, d0, d1, 40).subtract(discD(u, v, ri, d0 - 1, d1 + 1, 40));
      // three small lips at the back hold the speaker in
      for (let q = 0; q < 3; q++) { const ang = q * 2 * Math.PI / 3, cx = u + Math.cos(ang) * (ri - 0.3), cy = v + Math.sin(ang) * (ri - 0.3); holder = holder.union(discD(cx, cy, 1.0, d1 - 0.8, d1, 10)); }
    } else {
      const w = sp.w / 2 + fit, l = sp.l / 2 + fit;
      holder = throughD(roundRect(u - w - wall, v - l - wall, u + w + wall, v + l + wall, 1, 2), d0, d1).subtract(throughD(roundRect(u - w, v - l, u + w, v + l, 0.5, 2), d0 - 1, d1 + 1));
    }
    return { cut, add: [holder] };
  },
};
