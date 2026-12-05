// Cable comb: a row of slots that keeps a set of wires in order.
import { box } from '../../core/shapes.js';
import { floorFields } from './place.js';
import { onFloor } from './clip.js';

export default {
  type: 'comb', label: 'Cable comb', group: 'floor', icon: 'comb',
  help: 'A row of snap-in slots that keeps wires apart and tidy.',
  fields: () => [{ k: 'slots', label: 'Slots', type: 'expr', unit: '' }, { k: 'cable', label: 'Wire Ø', type: 'expr', unit: 'mm' }, ...floorFields],
  defaults: () => ({ slots: '4', cable: '1.6', x: '0', y: '0', rz: 0 }),
  plan(ctx, a) {
    const K = ctx.C.comb, n = Math.max(1, Math.round(ctx.ev(a.slots, 4))), dc = Math.max(0.5, ctx.ev(a.cable, 1.6));
    const W = n * (dc + K.wall) + K.wall;
    return { ...onFloor(ctx, a, W, K.depth, 'Cable comb'), n, dc, W };
  },
  build(ctx, a, r) {
    const K = ctx.C.comb, H = r.dc + K.height + 0.6, sw = r.dc * 0.9;
    let s = box(-r.W / 2, -K.depth / 2, -0.01, r.W / 2, K.depth / 2, H);
    for (let i = 0; i < r.n; i++) {
      const c = -r.W / 2 + K.wall + (r.dc + K.wall) * i + r.dc / 2;
      s = s.subtract(box(c - sw / 2, -K.depth, H - r.dc - 0.2, c + sw / 2, K.depth, H + 1));
      s = s.subtract(box(c - r.dc / 2, -K.depth, H - r.dc - 0.2, c + r.dc / 2, K.depth, H - r.dc * 0.45));   // round-ish seat below the snap
    }
    return { add: [s], frame: r.F };
  },
};
