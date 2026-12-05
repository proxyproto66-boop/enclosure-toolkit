// Light from an LED on a board out through the case: a thin window, a printed light pipe, or a hole for a panel LED.
import { faceFields, onWall, surfaceBehind } from './place.js';
import { discD } from './common5.js';
import { cyl } from '../../core/shapes.js';
import { fmt } from '../../core/expr.js';

export default {
  type: 'led', label: 'LED window / light pipe', group: 'wall', faces: 'all', icon: 'led',
  help: 'Show an LED through the case: a thin skin of plastic it glows through, a printed light pipe, or a hole for a 3/5 mm LED.',
  fields: (C, K) => [{ k: 'style', label: 'Style', type: 'select', options: () => Object.entries(K.leds).map(([k, v]) => [k, v.label]) }, ...faceFields],
  defaults: () => ({ style: 'window', wall: 'top', u: '0', z: '0' }),
  plan(ctx, a) {
    const L = ctx.K.leds[a.style] || ctx.K.leds.window, d = L.d || L.hole;
    const r = onWall(ctx, a, (L.rim || d) + 2, (L.rim || d) + 2, 'LED');
    if (!r.F) return r;
    const info = [], s = surfaceBehind(ctx, r.F, r.u, r.z);
    if (a.style === 'window') info.push(`A ${L.skin} mm skin is left over the LED. It glows through best in white or light-coloured plastic.`);
    if (a.style === 'pipe') { if (!s) r.warn.push('Light pipe: no board behind it to reach.'); else info.push(`The light pipe is ${fmt(r.F.thick + Math.max(0, s.gap - 0.3), 1)} mm long and stops 0.3 mm above the ${s.what}. Print it in clear or natural PETG and sand the top for a soft glow.`); }
    if (a.style.startsWith('led')) r.bom = { [L.label.replace(', through the case', '')]: 1 };
    return { ...r, L, gap: s ? s.gap : 0, info };
  },
  build(ctx, a, r) {
    const L = r.L, t = r.F.thick, u = r.u, v = r.z, fit = ctx.fit;
    if (a.style === 'window') return { cut: [discD(u, v, L.d / 2, L.skin, t + 1)] };
    if (a.style === 'pipe') {
      const len = t + Math.max(0, r.gap - 0.3), rr = L.d / 2;
      const print = cyl(0, 0, 0, len, rr, 20).union(cyl(0, 0, len - t - L.flange, len - t, rr + 1.0, 20));
      const place = ([x, y, z]) => r.F.toWorld([u + x, t + Math.max(0, r.gap - 0.3) - z, v + y]);
      return { cut: [discD(u, v, rr + fit, -1, t + 1, 20)], parts: [{ name: 'Light pipe', key: 'pipe', print, place }] };
    }
    return { cut: [discD(u, v, L.hole / 2 + fit, -1, t + 1, 20)] };
  },
};
