// Vents: an area of slots or holes for air. Horizontal slots print fine on walls (short bridges).
import { faceFields, onWall } from './place.js';
import { holeGrid, slotGrid, throughD } from './util.js';
import { hex as hexP } from '../../core/shapes.js';

export default {
  type: 'vent', label: 'Vents', group: 'wall', faces: 'all', icon: 'vent',
  help: 'A patch of slots, round holes or hexagons to let air in or out.',
  fields: () => [{ k: 'pattern', label: 'Pattern', type: 'select', options: () => [['slots', 'Slots'], ['holes', 'Round holes'], ['hex', 'Hexagons']] },
    { k: 'w', label: 'Width', type: 'expr', unit: 'mm' }, { k: 'h', label: 'Height', type: 'expr', unit: 'mm' }, ...faceFields],
  defaults: () => ({ pattern: 'slots', w: '30', h: '8', wall: 'y+', u: '0', z: '6' }),
  plan(ctx, a) {
    const w = Math.max(4, ctx.ev(a.w, 30)), h = Math.max(3, ctx.ev(a.h, 8)), r = onWall(ctx, a, w, h, 'Vents');
    if (r.F && !r.F.isWall && r.F.top) (r.info = r.info || []).push('Vents in the lid let dust and drips in; vents low on the walls or underneath are safer.');
    return { ...r, w, h, title: 'Vents', open: { w, h } };
  },
  build(ctx, a, r) {
    const t = r.F.thick, area = { w: r.w, h: r.h };
    if (a.pattern === 'holes') return { cut: holeGrid(r.u, r.z, area, 2.0, 3.2, -1, t + 1) };
    if (a.pattern === 'hex') {
      const out = [], af = 3.2, px = af + 1.2, py = px * 0.866, rr = af / Math.sqrt(3);
      for (let y = -r.h / 2 + rr, row = 0; y <= r.h / 2 - rr; y += py, row++) for (let x = -r.w / 2 + af / 2 + (row % 2) * px / 2; x <= r.w / 2 - af / 2; x += px) {
        const pts = []; for (let i = 0; i < 6; i++) { const q = (i / 6 + 1 / 12) * Math.PI * 2; pts.push([r.u + x + Math.cos(q) * rr, r.z + y + Math.sin(q) * rr]); }
        out.push(throughD(pts, -1, t + 1));
      }
      return { cut: out };
    }
    return { cut: slotGrid(r.u, r.z, area, 1.6, 3.4, -1, t + 1) };
  },
};
