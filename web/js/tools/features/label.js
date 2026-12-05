// Port labels: small line icons engraved (or raised) next to an opening or anywhere on a face.
import { faceFields, onWall } from './place.js';
import { strokeD, throughD } from './util.js';
import { circle } from '../../core/shapes.js';
import { fmt } from '../../core/expr.js';

// The icon's strokes as solids, centred on (u, v), size s mm, between depths d0..d1.
export function iconSolids(icon, u, v, s, line, d0, d1) {
  const k = s / 10, out = [], P = ([x, y]) => [u + (x - 5) * k, v + (y - 5) * k];
  for (const st of icon.strokes) {
    if (Array.isArray(st)) out.push(...strokeD(st.map(P), line, d0, d1));
    else if (st.circle) {
      const [x, y, r] = st.circle, c = P([x, y]), R = r * k;
      if (R <= line * 0.8) out.push(throughD(circle(c[0], c[1], Math.max(R, line / 2), 12), d0, d1));
      else { const pts = circle(c[0], c[1], R, 20); pts.push(pts[0]); out.push(...strokeD(pts, line, d0, d1)); }
    }
  }
  return out;
}
// A sensible icon for an opening, from its name.
export function guessIcon(name) {
  const n = name.toLowerCase();
  if (/usb/.test(n)) return 'usb'; if (/dc|barrel|power|xt30/.test(n)) return 'dc'; if (/sma|antenna|u\.fl/.test(n)) return 'wifi';
  if (/speaker|audio/.test(n)) return 'audio'; if (/mic/.test(n)) return 'mic'; if (/sd/.test(n)) return 'sd'; if (/fan|vent/.test(n)) return 'fan';
  if (/led|light/.test(n)) return 'light'; if (/reset|button/.test(n)) return 'reset'; if (/sensor|gas/.test(n)) return 'sensor'; return 'warning';
}

export default {
  type: 'label', label: 'Port label icon', group: 'wall', after: true, faces: 'all', icon: 'label',
  help: 'An engraved line icon (USB, power, antenna...) beside an opening, or anywhere on the case.',
  fields: (C, K, I) => [
    { k: 'port', label: 'Next to', type: 'select', options: ctx => [['', 'Nothing: place it myself'], ...ctx.openingOptions()] },
    { k: 'icon', label: 'Icon', type: 'select', options: () => [['auto', 'Match the opening'], ...Object.entries(I.icons).map(([k, v]) => [k, v.label])] },
    { k: 'side', label: 'Side', type: 'select', options: () => [['above', 'Above'], ['below', 'Below'], ['left', 'Left'], ['right', 'Right']], when: a => !!a.port },
    { k: 'size', label: 'Size', type: 'expr', unit: 'mm' },
    { k: 'raised', label: 'Raised instead of engraved', type: 'bool' },
    ...faceFields.map(f => ({ ...f, when: a => !a.port }))],
  defaults: () => ({ port: '', icon: 'auto', side: 'above', size: '5', raised: false, wall: 'top', u: '0', z: '0' }),
  plan(ctx, a) {
    const L = ctx.K.icon, s = Math.max(3, ctx.ev(a.size, L.size)), icons = ctx.I.icons;
    let r;
    if (a.port) {
      const o = ctx.openings.find(x => x.name === a.port);
      if (!o) return { warn: ['Label: pick an opening.'] };
      const off = { above: [0, o.h / 2 + L.gap + s / 2], below: [0, -(o.h / 2 + L.gap + s / 2)], left: [-(o.w / 2 + L.gap + s / 2), 0], right: [o.w / 2 + L.gap + s / 2, 0] }[a.side] || [0, 0];
      r = { F: o.F, u: o.u + off[0], z: o.z + off[1], warn: [] };
      if (o.F.isWall && (r.z + s / 2 > ctx.P.outer.max[2] - 0.5 || r.z - s / 2 < ctx.P.outer.min[2] + 0.5)) r.warn.push(`The ${a.side} label for ${a.port} doesn't fit on the wall; try left or right.`);
      if (o.F.isWall && r.z - s / 2 < ctx.P.splitZ && r.z + s / 2 > ctx.P.splitZ) r.warn.push(`The label for ${a.port} crosses the lid joint; try another side.`);
    } else r = onWall(ctx, a, s, s, 'Label');
    if (!r.F) return r;
    const key = a.icon === 'auto' ? guessIcon(a.port || '') : a.icon, icon = icons[key] || icons.warning;
    if (s < 4) (r.info = r.info || []).push(`At ${fmt(s, 1)} mm the icon's lines are hard to print; 5 mm or more reads best.`);
    return { ...r, s, icon, key };
  },
  build(ctx, a, r) {
    const L = ctx.K.icon, strokes = a.raised ? iconSolids(r.icon, r.u, r.z, r.s, L.line, -L.depth, 0.01) : iconSolids(r.icon, r.u, r.z, r.s, L.line, -1, L.depth);
    return a.raised ? { add: strokes } : { cut: strokes };
  },
};
