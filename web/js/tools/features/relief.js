// Strain relief outside a cable opening, so a tug on the cable pulls on the case, not the board's socket.
import { holeD, rectD, boxL } from './util.js';
import { box, cyl, loft, circle } from '../../core/shapes.js';
import { fmt } from '../../core/expr.js';

const STYLES = [['clamp', 'Screw clamp'], ['zigzag', 'Zig-zag pins'], ['ziptie', 'Zip-tie lug'], ['boot', 'TPU boot']];
// n points around a rounded rectangle (by angle), so it can be lofted to a circle with the same count
function ring(w, h, N, cz = 0) {
  const p = []; for (let i = 0; i < N; i++) { const t = i / N * Math.PI * 2, c = Math.cos(t), s = Math.sin(t), k = Math.min(w / 2 / Math.max(Math.abs(c), 1e-6), h / 2 / Math.max(Math.abs(s), 1e-6)); p.push([c * k, s * k, cz]); } return p;
}

export default {
  type: 'relief', label: 'Strain relief', group: 'port', icon: 'relief',
  help: 'Holds the cable outside the case under an opening (clamp, zig-zag, zip-tie) or a TPU boot around it.',
  fields: () => [
    { k: 'port', label: 'For the opening', type: 'select', options: ctx => ctx.openingOptions() },
    { k: 'style', label: 'Style', type: 'select', options: () => STYLES },
    { k: 'dir', label: 'Cable goes', type: 'select', options: () => [['auto', 'Where there is room'], ['below', 'Down'], ['left', 'Left'], ['right', 'Right']] },
    { k: 'cable', label: 'Cable Ø', type: 'expr', unit: 'mm' }],
  defaults: () => ({ port: '', style: 'clamp', dir: 'auto', cable: '4' }),
  plan(ctx, a) {
    const o = ctx.openings.find(x => x.name === a.port);
    if (!o) return { warn: ['Strain relief: pick an opening.'] };
    const R = ctx.C.relief, dc = Math.max(1, ctx.ev(a.cable, o.cable || 4)), P = ctx.P, F = o.F, warn = [], info = [], bom = {};
    // room on each side of the opening, along the wall
    const room = { below: o.z - o.h / 2 - (P.outer.min[2] + 0.5), left: (o.u - o.w / 2) - F.uMin, right: F.uMax - (o.u + o.w / 2) };
    const need = R.length + 1.5;
    let dir = a.dir && a.dir !== 'auto' ? a.dir : room.below >= need ? 'below' : room.left >= room.right ? 'left' : 'right';
    if (a.style !== 'boot' && room[dir] < need) warn.push(`The strain relief for ${a.port} needs ${fmt(need, 0)} mm of wall ${dir === 'below' ? 'below' : 'to the ' + dir + ' of'} the opening and has ${fmt(Math.max(0, room[dir]), 0)}. Move the opening, try another direction, or use the TPU boot.`);
    // how wide the relief is across the cable; when it turns sideways that width must fit the wall's height
    const sc = ctx.T.screws[R.clampScrew], rr = dc / 2 * R.grip, across = { clamp: rr + 0.8 + sc.clear + 2.8, zigzag: 2.2 + dc * 0.3 + 0.7, ziptie: R.zipTie.w / 2 + 2, boot: 0 }[a.style] || 0;
    if (dir !== 'below' && across && (o.z - across < P.outer.min[2] + 0.3 || o.z + across > P.splitZ)) {
      const lo = P.outer.min[2] + 0.3 + across - P.floorTop, hi = P.splitZ - across - P.floorTop;
      warn.push(`Turned sideways, the strain relief for ${a.port} is ${fmt(2 * across, 0)} mm tall. ` + (lo <= hi ? `Move the opening to between ${fmt(lo, 1)} and ${fmt(hi, 1)} mm up.` : 'The base wall is too low for it: pick a slimmer style (zig-zag or zip-tie) or the TPU boot.'));
    }
    if (a.style === 'clamp') { bom[`${R.clampScrew} × 8 mm self-tapping screw (cable clamp)`] = 2; info.push('The clamp cap is a separate part in the zip.'); }
    if (a.style === 'ziptie') bom['Zip tie, 3.6 mm wide'] = 1;
    if (a.style === 'boot') info.push('Print the boot in TPU. Thread the cable through it before plugging in, then push its collar into the recess.');
    return { warn, info, bom, o, dc, dir, F };
  },
  build(ctx, a, r) {
    if (!r.o) return {};
    const R = ctx.C.relief, { o, dc, dir, F } = r, out = { add: [], cut: [], parts: [] };
    // Built as if the cable runs DOWN from the opening's centre (u = 0, z = 0), then turned to the chosen side.
    const half = dir === 'below' ? o.h / 2 : o.w / 2, zTop = -half - 1.5, zBot = zTop - R.length;
    const turn = { below: (du, dz) => [du, dz], right: (du, dz) => [-dz, du], left: (du, dz) => [dz, -du] }[dir];
    const toWall = ([du, d, dz]) => { const [uu, zz] = turn(du, dz); return [o.u + uu, d, o.z + zz]; };
    const put = (list, s) => list.push(s.transform(toWall));
    if (a.style === 'clamp') {
      const s = ctx.T.screws[R.clampScrew], rr = dc / 2 * R.grip, sx = rr + 0.8 + s.clear / 2, bw = 2 * (sx + s.clear / 2 + 1.6), dep = rr + 0.4;
      put(out.add, boxL(-bw / 2, -dep, zBot, bw / 2, 0.01, zTop));
      put(out.cut, cyl(0, -dep, zBot - 1, zTop + 1, rr, 24));   // groove the cable lies in
      for (const sgn of [-1, 1]) put(out.cut, holeD(sgn * sx, (zTop + zBot) / 2, s.pilot / 2, -dep - 1, Math.min(F.thick - 0.6, 6), 14));
      // cap: printed flat with its groove facing up, then screwed over the cable
      const capT = rr + 1.6, L = zTop - zBot;
      let cap = box(-bw / 2, 0, 0, bw / 2, L, capT).subtract(cylY(0, capT, -1, L + 1, rr));
      for (const sgn of [-1, 1]) cap = cap.subtract(cyl(sgn * sx, L / 2, -1, capT + 1, s.clear / 2, 14));
      const place = ([x, y, z]) => F.toWorld(toWall([-x, -dep - capT + z, zBot + y]));
      out.parts.push({ name: 'Cable clamp cap', key: 'clampcap', print: cap, place });
    } else if (a.style === 'zigzag') {
      const pr = 1.5, off = pr + dc * 0.3, L = zTop - zBot, len = dc + 1.4;
      for (let i = 0; i < 3; i++) {
        const z = zTop - L * (i + 0.5) / 3, uu = i % 2 ? -off : off;
        put(out.add, holeD(uu, z, pr, -len, 0.01, 16)); put(out.add, holeD(uu, z, pr + 0.7, -len - 0.8, -len + 0.01, 16));
      }
    } else if (a.style === 'ziptie') {
      const Z = R.zipTie, bw = Z.w + 4, dep = Z.t + 2.6, h = Z.w + 3;
      put(out.add, boxL(-bw / 2, -dep, zTop - h, bw / 2, 0.01, zTop));
      put(out.cut, boxL(-bw / 2 - 1, -(Z.t + 1.2), zTop - h / 2 - Z.w / 2 - 0.2, bw / 2 + 1, -1.2, zTop - h / 2 + Z.w / 2 + 0.2));
    } else if (a.style === 'boot') {
      const rec = R.recess, cw = o.w + 2 * 1.6, ch = o.h + 2 * 1.6, N = 32, L = R.bootLength, bw = R.bootWall;
      out.cut.push(rectD(o.u, o.z, cw + 2 * ctx.fit, ch + 2 * ctx.fit, 1, -1, rec));
      const collar = loft(ring(cw, ch, N, 0), ring(cw, ch, N, rec));
      const taper = loft(ring(o.w + 2 * bw, o.h + 2 * bw, N, rec - 0.01), circle(0, 0, dc / 2 + bw, N).map(([x, y]) => [x, y, rec + L]));
      const bore = loft(ring(o.w, o.h, N, -1), circle(0, 0, dc / 2 * 0.95, N).map(([x, y]) => [x, y, rec + L * 0.45])).union(cyl(0, 0, rec + L * 0.45 - 0.01, rec + L + 1, dc / 2 * 0.95, N));
      const print = collar.union(taper).subtract(bore);
      const place = ([x, y, z]) => F.toWorld([o.u + x, rec - z, o.z + y]);
      out.parts.push({ name: 'USB boot (TPU)', key: 'boot', print, place });
    }
    return out;
  },
};
// a cylinder along y (print frame), centred on x0 at height z0
function cylY(x0, z0, y0, y1, r) { return cyl(0, 0, y0, y1, r, 24).transform(([a, b, c]) => [x0 + a, c, z0 - b]); }
