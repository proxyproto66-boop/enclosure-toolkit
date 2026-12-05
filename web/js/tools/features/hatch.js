// Service hatch: a removable panel (battery door, SD access) that sits flush in a recess and screws down.
import { onWall, behindClear } from './place.js';
import { boxL, throughD } from './util.js';
import { discD } from './common5.js';
import { box, roundRect, cyl } from '../../core/shapes.js';
import { FACES } from './util.js';

export default {
  type: 'hatch', label: 'Service hatch', group: 'wall', faces: 'all', icon: 'hatch',
  help: 'A removable cover (battery door, SD card access) held by two small screws, flush with the case.',
  fields: () => [{ k: 'w', label: 'Opening width', type: 'expr', unit: 'mm' }, { k: 'h', label: 'Opening height', type: 'expr', unit: 'mm' },
    { k: 'wall', label: 'Face', type: 'select', options: () => FACES }, { k: 'u', label: 'Across', type: 'expr', unit: 'mm' }, { k: 'z', label: 'Up', type: 'expr', unit: 'mm' }],
  defaults: () => ({ w: '30', h: '20', wall: 'bottom', u: '0', z: '0' }),
  plan(ctx, a) {
    const w = Math.max(6, ctx.ev(a.w, 30)), h = Math.max(6, ctx.ev(a.h, 20)), ledge = 2.5, scr = 5;
    const r = onWall(ctx, a, w + 2 * ledge + 2 * scr, h + 2 * ledge, 'Service hatch');
    if (!r.F) return r;
    if (r.F.thick < 1.6) r.warn.push(`The hatch needs a ${r.F.isWall ? 'wall' : r.F.face} of at least 1.6 mm to have a ledge to sit on.`);
    const hit = behindClear(ctx, r.F, r.u, r.z, w + 2 * ledge + 2 * scr, h + 2 * ledge, 4.5);
    if (hit.length) r.warn.push(`The hatch's screw bosses need about 4.5 mm inside; ${hit.join(', ')} is in the way.`);
    return { ...r, w, h, ledge, scr, title: 'Service hatch', open: { w, h }, bom: { 'M2 × 6 mm self-tapping screw (hatch)': 2 }, info: ['The hatch cover is a separate part in the zip.'] };
  },
  build(ctx, a, r) {
    const t = r.F.thick, fit = ctx.fit, s = ctx.T.screws.M2, { w, h, ledge, scr, u } = r, v = r.z, pt = Math.max(0.8, t * 0.55);
    const W = w + 2 * ledge, cut = [], add = [];
    cut.push(throughD(roundRect(u - w / 2, v - h / 2, u + w / 2, v + h / 2, 1, 3), -1, t + 1));                          // the opening
    cut.push(throughD(roundRect(u - W / 2 - scr, v - h / 2 - ledge, u + W / 2 + scr, v + h / 2 + ledge, 1.5, 3), -1, pt));   // recess for the cover
    for (const sg of [-1, 1]) {
      const x = u + sg * (W / 2 + scr / 2);
      add.push(discD(x, v, 2.6, t - 0.01, t + 4.5, 20));                       // boss inside
      cut.push(discD(x, v, s.pilot / 2, pt - 0.01, t + 4, 14));
    }
    // cover: printed outside face down
    let cover = box(-W / 2 - scr + fit, -h / 2 - ledge + fit, 0, W / 2 + scr - fit, h / 2 + ledge - fit, pt - 0.05);
    for (const sg of [-1, 1]) cover = cover.subtract(cyl(sg * (W / 2 + scr / 2), 0, -1, pt + 1, s.clear / 2, 14)).subtract(cyl(sg * (W / 2 + scr / 2), 0, -1, 0.9, s.head / 2 + 0.2, 16));
    const place = ([x, y, z]) => r.F.toWorld([u - x, z, v + y]);
    return { cut, add, parts: [{ name: 'Hatch cover', key: 'hatch', print: cover, place }] };
  },
};
