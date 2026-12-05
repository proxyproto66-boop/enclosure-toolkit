// Text and logos: engraved into or raised from any face. Text is drawn with the browser's fonts and traced;
// logos come from an SVG file (filled shapes). In Fusion these become real sketch text and imported SVGs.
import { faceFields, onWall } from './place.js';
import { traceBitmap, simplify, nest, extrudeShape, svgRings, area } from '../../core/polygon.js';
import { fmt } from '../../core/expr.js';

const cache = new Map();
// shapes in mm, centred on 0,0, `height` mm tall
function textShapes(ctx, text, font, height) {
  const key = 't|' + text + '|' + font + '|' + height;
  if (cache.has(key)) return cache.get(key);
  const R = ctx.T.rasterText; if (!R) throw new Error('Text needs the browser (or Fusion) to draw letters.');
  const { px, w, h, capPx } = R(text, font);
  const k = height / capPx, rings = traceBitmap(px, w, h).map(r => simplify(r, 0.6).map(([x, y]) => [x * k, y * k]));
  return store(key, center(nest(rings)));
}
function logoShapes(svg, width) {
  const key = 'l|' + svg.length + '|' + svg.slice(0, 200) + '|' + width;
  if (cache.has(key)) return cache.get(key);
  let rings = svgRings(svg);
  const xs = rings.flat().map(p => p[0]), ys = rings.flat().map(p => p[1]), k = width / Math.max(1e-6, Math.max(...xs) - Math.min(...xs));
  rings = rings.map(r => simplify(r.map(([x, y]) => [x * k, y * k]), 0.05));
  void ys;
  return store(key, center(nest(rings)));
}
function center(shapes) {
  const pts = shapes.flatMap(s => s.outer); if (!pts.length) return { shapes: [], w: 0, h: 0 };
  const x0 = Math.min(...pts.map(p => p[0])), x1 = Math.max(...pts.map(p => p[0])), y0 = Math.min(...pts.map(p => p[1])), y1 = Math.max(...pts.map(p => p[1]));
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, mv = r => r.map(([x, y]) => [x - cx, y - cy]);
  return { shapes: shapes.map(s => ({ outer: mv(s.outer), holes: s.holes.map(mv) })).filter(s => Math.abs(area(s.outer)) > 0.02), w: x1 - x0, h: y1 - y0 };
}
function store(k, v) { if (cache.size > 30) cache.delete(cache.keys().next().value); cache.set(k, v); return v; }

export default {
  type: 'text', label: 'Text or logo', group: 'wall', faces: 'all', icon: 'text',
  help: 'Your name, a project title or a logo (SVG), engraved or raised on any face.',
  fields: () => [
    { k: 'kind', label: 'What', type: 'select', options: () => [['text', 'Text'], ['logo', 'Logo (SVG)']] },
    { k: 'text', label: 'Text', type: 'text', when: a => a.kind !== 'logo' },
    { k: 'font', label: 'Font', type: 'select', options: () => [['sans', 'Sans, bold'], ['serif', 'Serif, bold'], ['mono', 'Mono, bold'], ['stencil', 'Condensed']], when: a => a.kind !== 'logo' },
    { k: 'size', label: 'Size', type: 'expr', unit: 'mm', note: 'Text: letter height. Logo: width.' },
    { k: 'raised', label: 'Raised instead of engraved', type: 'bool' },
    { k: 'rot', label: 'Turn', type: 'select', options: () => [[0, '0°'], [90, '90°'], [180, '180°'], [270, '270°']] },
    ...faceFields],
  defaults: () => ({ kind: 'text', text: 'HELLO', font: 'sans', size: '6', raised: false, rot: 0, svg: '', wall: 'top', u: '0', z: '0' }),
  plan(ctx, a) {
    const size = Math.max(2, ctx.ev(a.size, 6)), warn = [];
    let S;
    try { S = a.kind === 'logo' ? (a.svg ? logoShapes(a.svg, size) : null) : (String(a.text || '').trim() ? textShapes(ctx, String(a.text).trim(), a.font, size) : null); }
    catch (e) { return { warn: [`${a.kind === 'logo' ? 'Logo' : 'Text'}: ${e.message}`] }; }
    if (!S || !S.shapes.length) return { warn: [a.kind === 'logo' ? 'Logo: load an SVG file.' : 'Text: type something.'] };
    const turned = (+a.rot / 90) % 2 === 1, W = turned ? S.h : S.w, H = turned ? S.w : S.h;
    const r = onWall(ctx, a, W, H, a.kind === 'logo' ? 'Logo' : `"${a.text}"`);
    if (a.kind !== 'logo' && size < 4) warn.push(`Text under 4 mm tall gets hard to read on FDM prints (now ${fmt(size, 1)} mm).`);
    return { ...r, warn: [...(r.warn || []), ...warn], S, W, H, title: a.kind === 'logo' ? 'Logo' : 'Text' };
  },
  build(ctx, a, r) {
    if (!r.S) return {};
    const dep = 0.5, rot = (+a.rot || 0) * Math.PI / 180, c = Math.cos(rot), s = Math.sin(rot);
    const tr = ([x, y]) => [r.u + x * c - y * s, r.z + x * s + y * c];
    const out = [];
    for (const sh of r.S.shapes) {
      const shape = { outer: sh.outer.map(tr), holes: sh.holes.map(h => h.map(tr)) };
      const [d0, d1] = a.raised ? [-0.6, 0.01] : [-1, dep];
      out.push(extrudeShape(shape, -d1, -d0).transform(([x, y, z]) => [x, -z, y]));
    }
    return a.raised ? { add: out } : { cut: out };
  },
};
