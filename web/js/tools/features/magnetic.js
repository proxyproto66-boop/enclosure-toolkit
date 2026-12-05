// Magnetic USB adapter: shrinks a port opening to fit the magnetic tip, so the tip sits flush with the case.
import { fmt } from '../../core/expr.js';

export default {
  type: 'magnetic', label: 'Magnetic USB tip', group: 'port', icon: 'magnet', modifiesCut: true,
  help: 'For a magnetic USB-C adapter: the tip stays in the board and the opening is sized to the tip, flush with the outside.',
  fields: () => [{ k: 'port', label: 'Port opening', type: 'select', options: ctx => ctx.cutOptions() }],
  defaults: () => ({ port: '' }),
  plan(ctx, a) {
    const c = ctx.P.cuts.find(x => x.name === a.port), m = ctx.C.magnetic;
    if (!c) return { warn: ['Magnetic USB tip: pick a port opening.'] };
    const fit = ctx.fit;
    // distance from the board's port mouth to the outside of the case
    const face = c.sg > 0 ? ctx.P.outer.max[c.k] : ctx.P.outer.min[c.k], need = Math.abs(face - c.mouth);
    c.w = m.w + 2 * fit; c.h = m.h + 2 * fit; c.r = m.r + fit; c.plug = false; c.magnetic = true;
    const warn = [], info = [];
    const off = need - m.reach;
    if (Math.abs(off) > 1) warn.push(`The magnetic tip sticks out ${fmt(m.reach, 1)} mm, but the outside wall is ${fmt(need, 1)} mm from the port: it will sit ${fmt(Math.abs(off), 1)} mm ${off > 0 ? 'inside the hole' : 'proud of the case'}. Move the board ${fmt(Math.abs(off), 1)} mm ${off > 0 ? 'toward' : 'away from'} that wall.`);
    else info.push(`The magnetic tip on ${a.port} sits within ${fmt(Math.abs(off), 1)} mm of flush.`);
    if (m.src === 'estimate') info.push('Magnetic tip size is a typical value: measure yours (settings/cables.json).');
    return { warn, info, bom: { 'Magnetic USB-C adapter': 1 } };
  },
  build: () => ({}),
};
