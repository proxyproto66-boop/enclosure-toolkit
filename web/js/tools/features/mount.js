// Mounting: a 1/4"-20 tripod socket (nut trapped in a boss) or keyhole slots to hang the case on screws.
import { onWall } from './place.js';
import { boxL, throughD, FACES } from './util.js';
import { discD } from './common5.js';
import { circle } from '../../core/shapes.js';
import { fmt } from '../../core/expr.js';

export default {
  type: 'mount', label: 'Tripod / wall mount', group: 'wall', faces: 'all', icon: 'mount',
  help: 'A camera-tripod socket (1/4"-20 nut trapped inside), or two keyhole slots for hanging on screws.',
  fields: () => [{ k: 'style', label: 'Style', type: 'select', options: () => [['tripod', 'Tripod socket (1/4"-20)'], ['keyhole', 'Keyhole slots']] },
    { k: 'spacing', label: 'Keyhole spacing', type: 'expr', unit: 'mm', when: a => a.style === 'keyhole' },
    { k: 'wall', label: 'Face', type: 'select', options: () => FACES }, { k: 'u', label: 'Across', type: 'expr', unit: 'mm' }, { k: 'z', label: 'Up', type: 'expr', unit: 'mm' }],
  defaults: () => ({ style: 'tripod', spacing: '50', wall: 'bottom', u: '0', z: '0' }),
  plan(ctx, a) {
    const tri = a.style === 'tripod', sp = Math.max(10, ctx.ev(a.spacing, 50));
    const r = onWall(ctx, a, tri ? 18 : sp + 12, tri ? 18 : 22, tri ? 'Tripod socket' : 'Keyhole slots');
    if (!r.F) return r;
    const bom = tri ? { '1/4"-20 hex nut': 1 } : {}, info = [];
    if (tri) info.push('Drop the 1/4"-20 nut into the boss before fitting the boards. It takes any camera tripod or phone clamp.');
    else info.push(`Two keyholes ${fmt(sp, 0)} mm apart, for screws with heads up to 8 mm across. Leave the screws about 3 mm proud of the wall.`);
    return { ...r, tri, sp, bom, info };
  },
  build(ctx, a, r) {
    const t = r.F.thick, u = r.u, v = r.z, fit = ctx.fit, cut = [], add = [];
    if (r.tri) {
      const af = 11.1 + 2 * fit, nt = 5.6 + 0.3, bossH = nt + 1.5;
      add.push(discD(u, v, 8.5, t - 0.01, t + bossH, 32));
      cut.push(discD(u, v, 6.7 / 2, -1, t + bossH + 1, 24));                      // the bolt passes through
      cut.push(throughD(hexPts(u, v, af), t + 1, t + bossH + 1));   // nut pocket, open toward the inside so the nut drops in
      return { cut, add };
    }
    for (const sg of [-1, 1]) {
      const x = u + sg * r.sp / 2, head = 8.5, shank = 4.2, travel = 9;
      cut.push(discD(x, v, head / 2, -1, t + 1, 24));                              // head goes in here
      cut.push(boxL(x - shank / 2, -1, v, x + shank / 2, t + 1, v + travel));        // then slides down onto the shank
      add.push(boxL(x - 7, t - 0.01, v - 6, x + 7, t + 4, v + travel + 4));         // boss behind
      cut.push(throughD(circle(x, v, head / 2, 24), t - 0.02, t + 2.6), boxL(x - head / 2, t - 0.02, v, x + head / 2, t + 2.6, v + travel), throughD(circle(x, v + travel, head / 2, 24), t - 0.02, t + 2.6));
    }
    return { cut, add };
  },
};
function hexPts(u, v, af) { const r = af / Math.sqrt(3), p = []; for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2; p.push([u + Math.cos(a) * r, v + Math.sin(a) * r]); } return p; }
