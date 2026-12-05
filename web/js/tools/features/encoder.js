// Rotary encoder or potentiometer: the panel hole and key slot, plus a printed knob for its D-shaft.
import { faceFields, onWall, behindClear } from './place.js';
import { partHole } from './common5.js';
import { cyl, prism, circle } from '../../core/shapes.js';

function knob(K, shaft) {
  const R = K.d / 2, H = K.h, n = K.ridges;
  // a ridged outline is not convex: build it as a round core plus thin ridges
  let k = cyl(0, 0, 0, H, R - K.ridge, 48);
  for (let i = 0; i < n; i++) { const t = i / n * Math.PI * 2, c = Math.cos(t), s = Math.sin(t), w = 0.6, a = R - K.ridge - 0.2, b = R;
    k = k.union(prism([[c * a - s * w, s * a + c * w], [c * a + s * w, s * a - c * w], [c * b + s * w, s * b - c * w], [c * b - s * w, s * b + c * w]], 0, H)); }
  // D-shaft bore from the bottom, leaving a solid top
  const bore = shaft.d / 2 + K.fit, flatAt = shaft.flat - shaft.d / 2 + K.fit;
  const D = circle(0, 0, bore, 24).map(([x, y]) => [x, Math.min(y, flatAt)]);
  k = k.subtract(prism(D, -1, H - K.top));
  if (K.pointer) k = k.subtract(prism([[-0.5, R - 4], [0.5, R - 4], [0.5, R + 1], [-0.5, R + 1]], H - 0.6, H + 1));
  return k;
}
export default {
  type: 'encoder', label: 'Rotary knob', group: 'wall', faces: 'all', icon: 'knob',
  help: 'Hole for an EC11 encoder or panel pot, plus a printed knob that fits its D-shaft.',
  fields: (C, K) => [{ k: 'part', label: 'Part', type: 'select', options: () => Object.entries(K.encoders).map(([k, v]) => [k, v.label]) },
    { k: 'knobD', label: 'Knob Ø', type: 'expr', unit: 'mm' }, { k: 'knobH', label: 'Knob height', type: 'expr', unit: 'mm' }, ...faceFields],
  defaults: () => ({ part: 'ec11', knobD: '20', knobH: '14', wall: 'top', u: '0', z: '0' }),
  plan(ctx, a) {
    const sp = ctx.K.encoders[a.part] || ctx.K.encoders.ec11, D = sp.d + 2 * ctx.fit, kd = Math.max(8, ctx.ev(a.knobD, 20));
    const r = onWall(ctx, a, kd + 2, kd + 2, sp.label);
    if (!r.F) return r;
    const hit = behindClear(ctx, r.F, r.u, r.z, 13, 13, sp.behind);
    if (hit.length) r.warn.push(`${sp.label}: its body goes ${sp.behind} mm inside and hits ${hit.join(', ')}.`);
    if (r.F.thick > 2.5) r.warn.push(`${sp.label}: only about 2–3 mm of the thread sticks through; a ${r.F.thick} mm face leaves little for the nut. Thin it here or recess the nut.`);
    return { ...r, sp, D, kd, kh: Math.max(6, ctx.ev(a.knobH, 14)), title: sp.label, bom: { [sp.label]: 1 }, info: [`The knob is a separate part in the zip. Its D-shaft bore is ${sp.shaft.d} mm with a ${sp.shaft.flat} mm flat${sp.src === 'estimate' ? ' (typical; check yours)' : ''}.`], endpoint: [r.u, r.F.thick + 3, r.z] };
  },
  build(ctx, a, r) {
    const shape = { shape: 'circle', d: r.sp.d, key: r.sp.key };
    const K = { ...ctx.K.knob, d: r.kd, h: r.kh }, print = knob(K, r.sp.shaft);
    const gap = 1.5;   // the knob sits this far off the case; its print-frame z points away from the case
    const place = ([x, y, z]) => r.F.toWorld([r.u + x, -gap - z, r.z + y]);
    return { cut: partHole(shape, r.u, r.z, ctx.fit, -1, r.F.thick + 1), parts: [{ name: 'Knob', key: 'knob', print, place }] };
  },
};
