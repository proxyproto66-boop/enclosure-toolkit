// Button pusher: lets you press a small switch on a board (BOOT, RESET, a tactile button) through the case.
// "Printed cap" is a separate plunger with a flange that can't fall out; "Flexure" is a springy tab cut into the case.
import { faceFields, onWall, surfaceBehind } from './place.js';
import { boxL } from './util.js';
import { discD } from './common5.js';
import { cyl } from '../../core/shapes.js';
import { fmt } from '../../core/expr.js';

export default {
  type: 'button', label: 'Button pusher', group: 'wall', faces: 'all', icon: 'button',
  help: 'Press a button on a board through the case: a printed plunger, or a flexible tab cut into the lid.',
  fields: () => [{ k: 'style', label: 'Style', type: 'select', options: () => [['cap', 'Printed plunger'], ['flex', 'Flexure (springy tab)']] }, ...faceFields],
  defaults: () => ({ style: 'cap', wall: 'top', u: '0', z: '0' }),
  plan(ctx, a) {
    const B = ctx.K.button, flex = a.style === 'flex', size = flex ? [B.flexW + 2 * B.flexGap, B.flexL + B.flexGap] : [B.hole + 2 * B.flangeW, B.hole + 2 * B.flangeW];
    const r = onWall(ctx, a, size[0], size[1], 'Button pusher');
    if (!r.F) return r;
    const s = surfaceBehind(ctx, r.F, r.u, r.z), info = [];
    if (!s) { r.warn.push('Button pusher: there is no board behind it. Put it over the button you want to press.'); return { ...r, gap: null }; }
    const gap = s.gap;
    if (!flex && gap < B.flange + 0.4) r.warn.push(`Button pusher: only ${fmt(gap, 1)} mm between the case and the ${s.what}; the plunger's flange needs ${fmt(B.flange + 0.4, 1)} mm. Use the flexure style.`);
    if (gap > 15) r.warn.push(`Button pusher: the ${s.what} is ${fmt(gap, 1)} mm away. That's a long plunger; it may wobble.`);
    info.push(`Over the ${s.what} on ${s.it.name}, ${fmt(gap, 1)} mm below the inside of the case.${flex ? '' : ' The plunger is a separate part in the zip.'}`);
    return { ...r, gap, info };
  },
  build(ctx, a, r) {
    if (r.gap == null) return {};
    const B = ctx.K.button, t = r.F.thick, fit = ctx.fit, u = r.u, v = r.z;
    if (a.style === 'flex') {
      const w = B.flexW, L = B.flexL, g = B.flexGap, cut = [];
      // U-shaped slot: two sides and the far end; the near end stays as the hinge
      cut.push(boxL(u - w / 2 - g, -1, v - L / 2, u - w / 2, t + 1, v + L / 2 + g));
      cut.push(boxL(u + w / 2, -1, v - L / 2, u + w / 2 + g, t + 1, v + L / 2 + g));
      cut.push(boxL(u - w / 2 - g, -1, v + L / 2, u + w / 2 + g, t + 1, v + L / 2 + g));
      const nubLen = Math.max(0.3, r.gap - 0.3);
      return { cut, add: [discD(u, v + L / 2 - B.nub, B.nub / 2, t - 0.01, t + nubLen, 16)] };
    }
    // plunger: printed upright, top first: z = 0 at the button end
    const rh = B.hole / 2, len = t + B.proud + Math.max(0, r.gap - 0.2), fl = B.flange;
    const print = cyl(0, 0, 0, len, rh - 0.05, 24).union(cyl(0, 0, Math.max(0, r.gap - 0.2 - fl), Math.max(fl, r.gap - 0.2), rh + B.flangeW, 24));
    const place = ([x, y, z]) => r.F.toWorld([u + x, t + Math.max(0, r.gap - 0.2) - z, v + y]);
    return { cut: [discD(u, v, rh + fit, -1, t + 1)], parts: [{ name: 'Button plunger', key: 'plunger', print, place }] };
  },
};
