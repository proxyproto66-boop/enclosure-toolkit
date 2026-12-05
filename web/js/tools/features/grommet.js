// Cable exit: a printed TPU grommet, a hole for a cable gland, or a plain hole.
import { holeD } from './util.js';
import { wallFields, onWall, behindClear } from './place.js';
import { cyl } from '../../core/shapes.js';
import { fmt } from '../../core/expr.js';

export default {
  type: 'grommet', label: 'Cable exit (grommet / gland)', group: 'wall', icon: 'ring',
  help: 'A round hole for a cable to leave the case, with a printed TPU grommet or a screw-in cable gland.',
  fields: C => [
    { k: 'kind', label: 'Type', type: 'select', options: () => Object.entries(C.glands).map(([k, v]) => [k, v.label]) },
    { k: 'cable', label: 'Cable Ø', type: 'expr', unit: 'mm' },
    ...wallFields],
  defaults: () => ({ kind: 'tpu', cable: '4', wall: 'y+', u: '0', z: '6' }),
  plan(ctx, a) {
    const g = ctx.C.glands[a.kind] || ctx.C.glands.tpu, G = ctx.C.grommet, cable = Math.max(1, ctx.ev(a.cable, 4)), fit = ctx.fit;
    let hole, outer, bom = {}, info = [];
    if (g.printed) { hole = cable + 2 * G.wall + 2 * fit; outer = hole + 2 * G.flange; bom = { 'Printed grommet (TPU, in the zip)': 1 }; }
    else if (g.plain) { hole = cable + 2 * fit + 0.4; outer = hole; }
    else { hole = g.hole + 2 * fit; outer = g.nutAF + 1; bom = { [g.label]: 1 }; }
    const r = onWall(ctx, a, outer, outer, g.label);
    if (!r.F) return r;
    if (g.range && (cable < g.range[0] || cable > g.range[1])) r.warn.push(`${g.label} grips ${g.range[0]}–${g.range[1]} mm cables; this one is ${fmt(cable, 1)} mm.`);
    if (!g.printed && !g.plain) { const hit = behindClear(ctx, r.F, r.u, r.z, g.nutAF, g.nutAF, 12); if (hit.length) r.warn.push(`The gland's nut needs room inside; it hits ${hit.join(', ')}.`); }
    if (g.printed) info.push(`Print the grommet in TPU (95A). It squeezes into a Ø${fmt(hole, 1)} mm hole and grips a Ø${fmt(cable, 1)} mm cable.`);
    return { ...r, title: g.label, g, hole, cable, info, bom, open: { w: hole, h: hole, cable }, endpoint: [r.u, r.F.thick + 3, r.z] };
  },
  build(ctx, a, r) {
    const out = { cut: [holeD(r.u, r.z, r.hole / 2, -1, r.F.thick + 1, 32)], parts: [] };
    if (r.g.printed) {
      const G = ctx.C.grommet, t = r.F.thick, ft = G.flangeT, R = r.hole / 2 - ctx.fit + G.squeeze / 2, Rf = r.hole / 2 + G.flange, bore = r.cable / 2 - G.squeeze / 2;
      const print = cyl(0, 0, 0, ft, Rf, 32).union(cyl(0, 0, ft - 0.01, ft + t + 0.01, R, 32)).union(cyl(0, 0, ft + t, 2 * ft + t, Rf, 32)).subtract(cyl(0, 0, -1, 2 * ft + t + 1, bore, 24));
      const place = ([x, y, z]) => r.F.toWorld([r.u - x, z - ft, r.z + y]);
      out.parts.push({ name: 'Grommet (TPU)', key: 'grommet', print, place });
    }
    return out;
  },
};
