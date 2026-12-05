// Panel-mount connector: the hole (and screw holes) for a connector that bolts to the wall.
import { holeD, rectD, dflatD } from './util.js';
import { wallFields, onWall, behindClear } from './place.js';
import { fmt } from '../../core/expr.js';

export default {
  type: 'panel', label: 'Panel connector', group: 'wall', icon: 'plug',
  help: 'Holes for connectors that screw to the wall: DC jack, aviation plugs, SMA antenna, USB panel extensions.',
  fields: C => [
    { k: 'part', label: 'Connector', type: 'select', options: () => Object.entries(C.panelParts).map(([k, v]) => [k, v.label]) },
    { k: 'd', label: 'Hole Ø (custom)', type: 'expr', unit: 'mm', when: a => C.panelParts[a.part]?.shape === 'circle' && C.panelParts[a.part]?.custom },
    { k: 'w', label: 'Width (custom)', type: 'expr', unit: 'mm', when: a => C.panelParts[a.part]?.shape === 'rect' && C.panelParts[a.part]?.custom },
    { k: 'h', label: 'Height (custom)', type: 'expr', unit: 'mm', when: a => C.panelParts[a.part]?.shape === 'rect' && C.panelParts[a.part]?.custom },
    ...wallFields],
  defaults: () => ({ part: 'dc-022', d: '10', w: '12', h: '6', wall: 'y-', u: '0', z: '6' }),
  plan(ctx, a) {
    const p = ctx.C.panelParts[a.part] || ctx.C.panelParts.round, fit = ctx.fit;
    const sh = { ...p, d: p.custom ? ctx.ev(a.d, p.d) : p.d, w: p.custom ? ctx.ev(a.w, p.w) : p.w, h: p.custom ? ctx.ev(a.h, p.h) : p.h };
    const W = sh.shape === 'rect' ? sh.w + 2 * fit : sh.d + 2 * fit, H = sh.shape === 'rect' ? sh.h + 2 * fit : sh.d + 2 * fit;
    const span = sh.screws ? sh.screws.spacing + sh.screws.d + 2 : sh.nutAF ? sh.nutAF : W;
    const r = onWall(ctx, a, span, H, p.label);
    if (!r.F) return r;
    const hit = behindClear(ctx, r.F, r.u, r.z, span, Math.max(H, sh.nutAF || 0), sh.behind || 10);
    if (hit.length) r.warn.push(`${p.label}: its back sticks ${sh.behind} mm into the case and hits ${hit.join(', ')}.`);
    if (p.src === 'estimate') r.info = [`${p.label}: sizes vary by seller${p.note ? ' (' + p.note + ')' : ''}. Check yours before printing.`];
    if (sh.nutAF && ctx.P.wall > 3) r.warn.push(`${p.label}: a ${fmt(ctx.P.wall, 1)} mm wall may be too thick for its nut to catch the thread.`);
    return { ...r, title: p.label, sh, W, H, open: { w: W, h: H }, bom: { [p.label]: 1 }, endpoint: [r.u, r.F.thick + 3, r.z] };
  },
  build(ctx, a, r) {
    const { sh, W, H, u, z, F } = r, d0 = -1, d1 = F.thick + 1, cut = [];
    if (sh.shape === 'rect') cut.push(rectD(u, z, W, H, (sh.r || 0) + ctx.fit, d0, d1));
    else if (sh.shape === 'dflat') cut.push(dflatD(u, z, sh.d / 2 + ctx.fit, sh.flat + ctx.fit, d0, d1));
    else cut.push(holeD(u, z, W / 2, d0, d1));
    if (sh.screws) for (const s of [-1, 1]) cut.push(holeD(u + s * sh.screws.spacing / 2, z, sh.screws.d / 2, d0, d1, 16));
    return { cut };
  },
};
