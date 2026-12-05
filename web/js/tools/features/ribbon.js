// Ribbon cable slot through a wall.
import { rectD, n } from './util.js';
import { wallFields, onWall } from './place.js';
import { fmt } from '../../core/expr.js';

export default {
  type: 'ribbon', label: 'Ribbon cable slot', group: 'wall', icon: 'ribbon',
  help: 'A thin slot for a flat ribbon cable to leave the case.',
  fields: () => [{ k: 'pins', label: 'Wires in the ribbon', type: 'expr', unit: '' }, ...wallFields],
  defaults: () => ({ pins: '10', wall: 'y+', u: '0', z: '4' }),
  plan(ctx, a) {
    const R = ctx.C.ribbon, pins = Math.max(2, Math.round(ctx.ev(a.pins, 10)));
    const W = pins * R.pitch + R.extra + 2 * ctx.fit, H = R.h + 2 * ctx.fit;
    const r = onWall(ctx, a, W, H, `Ribbon slot (${pins} wires)`);
    return { ...r, title: 'Ribbon slot', W, H, pins, open: { w: W, h: H }, info: [`Ribbon slot ${fmt(W, 1)} × ${fmt(H, 1)} mm for ${pins} wires.`], endpoint: r.F ? [r.u, r.F.thick + 3, r.z] : null };
  },
  build(ctx, a, r) { return { cut: [rectD(r.u, r.z, r.W, r.H, r.H / 2 - 0.01, -1, r.F.thick + 1)] }; },
};
