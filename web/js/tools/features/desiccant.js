// Desiccant pocket: a slotted cup on the floor for a silica gel sachet, to keep moisture down in sealed cases.
import { box } from '../../core/shapes.js';
import { floorFields } from './place.js';
import { onFloor } from './clip.js';

export default {
  type: 'desiccant', label: 'Desiccant pocket', group: 'floor', icon: 'drop',
  help: 'A slotted cup on the floor that holds a small silica gel sachet.',
  fields: () => [{ k: 'w', label: 'Width', type: 'expr', unit: 'mm' }, { k: 'l', label: 'Length', type: 'expr', unit: 'mm' }, { k: 'h', label: 'Height', type: 'expr', unit: 'mm' }, ...floorFields],
  defaults: () => ({ w: '25', l: '20', h: '6', x: '0', y: '0', rz: 0 }),
  plan(ctx, a) {
    const w = Math.max(8, ctx.ev(a.w, 25)), l = Math.max(8, ctx.ev(a.l, 20)), h = Math.max(2, Math.min(ctx.ev(a.h, 6), ctx.P.inner.max[2] - ctx.P.floorTop - 1));
    const r = onFloor(ctx, a, w, l, 'Desiccant pocket');
    return { ...r, w, l, h, bom: { 'Silica gel sachet (1–2 g)': 1 }, info: ['Swap or dry the sachet now and then; it stops working when full.'] };
  },
  build(ctx, a, r) {
    const wt = 1.2, { w, l, h } = r;
    let cup = box(-w / 2, -l / 2, -0.01, w / 2, l / 2, h).subtract(box(-w / 2 + wt, -l / 2 + wt, 0.6, w / 2 - wt, l / 2 - wt, h + 1));
    for (let x = -w / 2 + 3; x <= w / 2 - 3; x += 3) cup = cup.subtract(box(x - 0.6, -l, 1.2, x + 0.6, l, h - 1));   // slots through the long walls
    return { add: [cup], frame: r.F };
  },
};
