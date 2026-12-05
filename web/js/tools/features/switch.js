// Panel switch or push button: the mounting hole (and anti-turn key) for parts that bolt or snap into the case.
import { faceFields, onWall, behindClear } from './place.js';
import { partHole, partSize } from './common5.js';
import { fmt } from '../../core/expr.js';

export default {
  type: 'switch', label: 'Switch / push button', group: 'wall', faces: 'all', icon: 'switch',
  help: 'Holes for panel switches and buttons: mini toggles, rockers, 7/12/16 mm push buttons, slide switches.',
  fields: (C, K) => [{ k: 'part', label: 'Part', type: 'select', options: () => Object.entries(K.switches).map(([k, v]) => [k, v.label]) }, ...faceFields],
  defaults: () => ({ part: 'toggle-m6', wall: 'top', u: '0', z: '0' }),
  plan(ctx, a) {
    const sp = ctx.K.switches[a.part] || Object.values(ctx.K.switches)[0], [W, H] = partSize(sp, ctx.fit);
    const r = onWall(ctx, a, W, H + (sp.key ? 2 * sp.key.at : 0), sp.label);
    if (!r.F) return r;
    const hit = behindClear(ctx, r.F, r.u, r.z, W, H, sp.behind || 10);
    if (hit.length) r.warn.push(`${sp.label}: its body goes ${sp.behind} mm inside and hits ${hit.join(', ')}.`);
    if (sp.maxWall && r.F.thick > sp.maxWall) r.warn.push(`${sp.label}: its clips grip up to ${sp.maxWall} mm; this ${r.F.isWall ? 'wall' : 'face'} is ${fmt(r.F.thick, 1)} mm.`);
    return { ...r, sp, title: sp.label, info: sp.src === 'estimate' ? [`${sp.label}: hole sizes vary; check yours.${sp.note ? ' ' + sp.note : ''}`] : [], bom: { [sp.label]: 1 }, endpoint: [r.u, r.F.thick + 3, r.z], open: { w: W, h: H } };
  },
  build(ctx, a, r) { return { cut: partHole(r.sp, r.u, r.z, ctx.fit, -1, r.F.thick + 1) }; },
};
