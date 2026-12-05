// Decoration engine for surface finishes and themes. A theme (settings/themes.json) is just a list of
// these operations with settings, so new themes need no code. Every operation keeps clear of openings,
// windows, labels and antenna / radar zones, and stays within what prints cleanly (shallow grooves,
// no overhangs past 45°).
import { faceFrame, wallOfCut, throughD, boxL } from './features/util.js';
import { box, rbox, hex, circle } from '../core/shapes.js';
import * as M from '../core/mat.js';

const WALLS4 = ['y-', 'y+', 'x-', 'x+'];
export const FINISHES = [['none', 'None'], ['ribs', 'Ribs'], ['knurl', 'Knurling'], ['hex', 'Hex pattern'], ['voronoi', 'Voronoi'], ['faceted', 'Faceted']];

function rng(seed) { let a = (seed >>> 0) || 1; return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const facesOf = sel => sel === 'top' ? ['top'] : sel === 'all' ? [...WALLS4, 'top'] : sel === 'front' ? ['y-'] : sel === 'sides' ? ['x-', 'x+'] : WALLS4;

// Rectangles (in each face's u, v) that decoration must stay out of.
function keepZones(P, T) {
  const Z = Object.fromEntries([...WALLS4, 'top', 'bottom'].map(f => [f, []])), m = 2.5;
  const add = (f, u, v, w, h) => Z[f]?.push([u - w / 2 - m, v - h / 2 - m, u + w / 2 + m, v + h / 2 + m]);
  for (const c of P.cuts) { const F = faceFrame(P, wallOfCut(c)), l = F.fromWorld(c.c); add(F.face, l[0], c.c[2], c.w, c.h); }
  for (const w of P.windows) Z.top.push([w.x0 - m, w.y0 - m, w.x1 + m, w.y1 + m]);
  for (const p of P.posts) add('top', p.x, p.y, p.head + 2, p.head + 2);
  for (const { r, f } of P.features?.list || []) {
    if (!r?.F) continue;
    if (r.gasBox) { const a = r.F.fromWorld([r.x0, r.y0, 0])[0], b = r.F.fromWorld([r.x1, r.y1, 0])[0]; Z[r.F.face].push([Math.min(a, b) - m, -1e9, Math.max(a, b) + m, 1e9]); continue; }
    if (r.u === undefined) continue;
    const s = Math.max(r.open?.w || 0, r.W || 0, r.kd || 0, r.s || 0, r.f?.size || 0, (r.sp?.d || r.sp?.w || 0) + 4, 10), t = Math.max(r.open?.h || 0, r.H || 0, r.kd || 0, r.s || 0, r.f?.size || 0, (r.sp?.d || r.sp?.l || 0) + 4, 10);
    add(r.F.face, r.u, r.z, s, t); void f;
  }
  // radar and antenna zones that look through the lid
  for (const it of P.insts || []) for (const k of it.board.keepouts) if (k.dir !== 'bottom') {
    const a = M.xform(it.M, [k.x, k.y, 0]), b = M.xform(it.M, [k.x + k.w, k.y + k.l, 0]);
    Z.top.push([Math.min(a[0], b[0]) - m, Math.min(a[1], b[1]) - m, Math.max(a[0], b[0]) + m, Math.max(a[1], b[1]) + m]);
  }
  return Z;
}
const hit = (r, Z) => Z.some(z => r[0] < z[2] && r[2] > z[0] && r[1] < z[3] && r[3] > z[1]);
// free stretches of [lo, hi] not covered by blocks [[a, b], ...]
function free(lo, hi, blocks) {
  const out = []; let s = lo;
  for (const [a, b] of blocks.filter(b => b[1] > lo && b[0] < hi).sort((p, q) => p[0] - q[0])) { if (a > s) out.push([s, a]); s = Math.max(s, b); }
  if (s < hi) out.push([s, hi]); return out.filter(([a, b]) => b - a > 1);
}
// Sutherland–Hodgman: clip a convex polygon by a rectangle
function clipRect(poly, [x0, y0, x1, y1]) {
  let p = poly;
  for (const [k, v, keepGreater] of [[0, x0, true], [0, x1, false], [1, y0, true], [1, y1, false]]) {
    const out = [];
    for (let i = 0; i < p.length; i++) {
      const a = p[i], b = p[(i + 1) % p.length], ia = keepGreater ? a[k] >= v : a[k] <= v, ib = keepGreater ? b[k] >= v : b[k] <= v;
      if (ia) out.push(a);
      if (ia !== ib) { const t = (v - a[k]) / (b[k] - a[k]); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
    }
    p = out; if (p.length < 3) return [];
  }
  return p;
}
function clipHalf(poly, n, c) {   // keep points with n·p <= c
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length], da = n[0] * a[0] + n[1] * a[1] - c, db = n[0] * b[0] + n[1] * b[1] - c;
    if (da <= 0) out.push(a);
    if ((da <= 0) !== (db <= 0)) { const t = da / (da - db); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
  }
  return out;
}
const bbox = pts => [Math.min(...pts.map(p => p[0])), Math.min(...pts.map(p => p[1])), Math.max(...pts.map(p => p[0])), Math.max(...pts.map(p => p[1]))];

// ---------------- operations ----------------
// each returns elements: { face, kind: 'cut' | 'add', rect: [u0, v0, u1, v1], make: () => solid in face frame }
const OPS = {
  grooves(o, c) {   // horizontal lines around the walls
    const out = [], w = o.w ?? 0.8;
    for (const f of facesOf(o.faces || 'walls').filter(f => f !== 'top')) {
      const D = c.dom[f]; for (const h of o.heights || [0.5]) {
        const v = D[1] + (D[3] - D[1]) * h; if (Math.abs(v - c.P.splitZ) < w + 0.6) continue;
        for (const [a, b] of free(D[0], D[2], c.Z[f].filter(z => v + w / 2 > z[1] && v - w / 2 < z[3]).map(z => [z[0], z[2]])))
          out.push({ face: f, kind: 'cut', rect: [a, v - w / 2, b, v + w / 2], make: d => boxL(a, -1, v - w / 2, b, d, v + w / 2) });
      }
    }
    return out;
  },
  ribs(o, c) {   // vertical grooves
    const out = [], w = o.w ?? 1.4, pitch = (o.pitch ?? 4) / c.k;
    for (const f of facesOf(o.faces || 'sides').filter(f => f !== 'top')) {
      const D = c.dom[f], n = Math.floor((D[2] - D[0]) / pitch);
      for (let i = 0; i <= n; i++) {
        const u = D[0] + (D[2] - D[0] - n * pitch) / 2 + i * pitch;
        for (const [a, b] of free(D[1], D[3], c.Z[f].filter(z => u + w / 2 > z[0] && u - w / 2 < z[2]).map(z => [z[1], z[3]])))
          out.push({ face: f, kind: 'cut', rect: [u - w / 2, a, u + w / 2, b], make: d => boxL(u - w / 2, -1, a, u + w / 2, d, b) });
      }
    }
    return out;
  },
  knurl(o, c) {   // diamond pockets
    const out = [], s = (o.size ?? 2.4) / Math.sqrt(c.k), g = o.gap ?? 0.7;
    for (const f of facesOf(o.faces || 'sides')) {
      const D = c.dom[f], p = s + g;
      for (let v = D[1] + p / 2, row = 0; v <= D[3] - p / 2; v += p / 2, row++) for (let u = D[0] + p / 2 + (row % 2) * p / 2; u <= D[2] - p / 2; u += p) {
        const h = s / 2, pts = [[u, v - h], [u + h, v], [u, v + h], [u - h, v]];
        out.push({ face: f, kind: 'cut', rect: [u - h, v - h, u + h, v + h], make: d => throughD(pts, -1, d) });
      }
    }
    return out;
  },
  hex(o, c) {
    const out = [], af = (o.size ?? 4) / Math.sqrt(c.k), g = o.gap ?? 1.0, px = af + g, py = px * 0.866;
    for (const f of facesOf(o.faces || 'walls')) {
      const D = c.dom[f], r = af / Math.sqrt(3);
      for (let v = D[1] + r, row = 0; v <= D[3] - r; v += py, row++) for (let u = D[0] + af / 2 + (row % 2) * px / 2; u <= D[2] - af / 2; u += px) {
        const pts = []; for (let i = 0; i < 6; i++) { const t = (i / 6 + 1 / 12) * Math.PI * 2; pts.push([u + Math.cos(t) * r, v + Math.sin(t) * r]); }
        out.push({ face: f, kind: 'cut', rect: [u - r, v - r, u + r, v + r], make: d => throughD(pts, -1, d) });
      }
    }
    return out;
  },
  voronoi(o, c) {
    const out = [], cell = (o.cell ?? 8) / Math.sqrt(c.k), line = o.line ?? 1.0;
    for (const f of facesOf(o.faces || 'walls')) {
      const D = c.dom[f], seeds = [];
      for (let v = D[1]; v < D[3] + cell; v += cell) for (let u = D[0]; u < D[2] + cell; u += cell) seeds.push([u + (c.rnd() - 0.5) * cell * 0.8, v + (c.rnd() - 0.5) * cell * 0.8]);
      for (const s of seeds) {
        let poly = [[D[0], D[1]], [D[2], D[1]], [D[2], D[3]], [D[0], D[3]]];
        for (const t of seeds) {
          if (t === s || Math.hypot(t[0] - s[0], t[1] - s[1]) > cell * 3) continue;
          const n = [t[0] - s[0], t[1] - s[1]], L = Math.hypot(...n), un = [n[0] / L, n[1] / L], mid = [(s[0] + t[0]) / 2, (s[1] + t[1]) / 2];
          poly = clipHalf(poly, un, un[0] * mid[0] + un[1] * mid[1] - line / 2); if (poly.length < 3) break;
        }
        if (poly.length < 3) continue;
        const r = bbox(poly); if (r[2] - r[0] < line * 1.5 || r[3] - r[1] < line * 1.5) continue;
        out.push({ face: f, kind: 'cut', rect: r, make: d => throughD(poly, -1, d) });
      }
    }
    return out;
  },
  panels(o, c) {   // panel lines: a face split into rectangles, with their seams engraved
    const out = [], w = o.line ?? 0.8, n = Math.max(1, Math.round((o.count ?? 4) * c.k));
    for (const f of facesOf(o.faces || 'top')) {
      const D = c.dom[f], rects = [[D[0] + 3, D[1] + 3, D[2] - 3, D[3] - 3]];
      for (let i = 0; i < n; i++) {
        rects.sort((a, b) => (b[2] - b[0]) * (b[3] - b[1]) - (a[2] - a[0]) * (a[3] - a[1]));
        const r = rects.shift(), wide = r[2] - r[0] > r[3] - r[1], t = 0.35 + c.rnd() * 0.3;
        if (wide) { const x = r[0] + (r[2] - r[0]) * t; rects.push([r[0], r[1], x, r[3]], [x, r[1], r[2], r[3]]); }
        else { const y = r[1] + (r[3] - r[1]) * t; rects.push([r[0], r[1], r[2], y], [r[0], y, r[2], r[3]]); }
      }
      const segs = new Set();
      for (const r of rects) for (const s of [[r[0], r[1], r[2], r[1]], [r[2], r[1], r[2], r[3]], [r[0], r[3], r[2], r[3]], [r[0], r[1], r[0], r[3]]]) segs.add(s.map(v => v.toFixed(2)).join(','));
      for (const k of segs) {
        const [a, b, cc, d] = k.split(',').map(Number), horiz = Math.abs(d - b) < 1e-6;
        const blocks = c.Z[f].filter(z => horiz ? (b + w / 2 > z[1] && b - w / 2 < z[3]) : (a + w / 2 > z[0] && a - w / 2 < z[2])).map(z => horiz ? [z[0], z[2]] : [z[1], z[3]]);
        for (const [p, q] of free(horiz ? Math.min(a, cc) : Math.min(b, d), horiz ? Math.max(a, cc) : Math.max(b, d), blocks)) {
          const rr = horiz ? [p, b - w / 2, q, b + w / 2] : [a - w / 2, p, a + w / 2, q];
          out.push({ face: f, kind: 'cut', rect: rr, make: dd => boxL(rr[0], -1, rr[1], rr[2], dd, rr[3]), noKeep: true });
        }
      }
    }
    return out;
  },
  bolts(o, c) {   // raised hex bolt heads with a slot
    const out = [], s = o.size ?? 4, inset = o.inset ?? 6;
    for (const f of facesOf(o.faces || 'top')) {
      const D = c.dom[f], pts = f === 'top' ? [[D[0] + inset, D[1] + inset], [D[2] - inset, D[1] + inset], [D[2] - inset, D[3] - inset], [D[0] + inset, D[3] - inset]]
        : (D[3] - D[1] > s + 3 ? [[D[0] + inset, (D[1] + D[3]) / 2], [D[2] - inset, (D[1] + D[3]) / 2]] : []);
      for (const [u, v] of pts) {
        const r = s / Math.sqrt(3), hp = []; for (let i = 0; i < 6; i++) { const t = i / 6 * Math.PI * 2; hp.push([u + Math.cos(t) * r, v + Math.sin(t) * r]); }
        const h = o.proud ?? 0.8;
        out.push({ face: f, kind: 'add', rect: [u - r, v - r, u + r, v + r], make: () => throughD(hp, -h, 0.01) });
        out.push({ face: f, kind: 'cut', rect: [u - r, v - r, u + r, v + r], make: () => boxL(u - s * 0.35, -h - 1, v - 0.35, u + s * 0.35, -h + 0.45, v + 0.35), noKeep: true });
      }
    }
    return out;
  },
  stripes(o, c) {   // hazard stripes in a band
    const out = [], pitch = o.pitch ?? 4, w = o.w ?? 1.6, slope = o.slope ?? 1;
    for (const f of facesOf(o.faces || 'front')) {
      const D = c.dom[f], h = (D[3] - D[1]) * (o.band ?? 0.4), band = [D[0] + (o.inset ?? 4), D[1], D[0] + (o.inset ?? 4) + (D[2] - D[0]) * (o.length ?? 0.35), D[1] + h];
      if (f === 'top') { band[1] = D[3] - (D[3] - D[1]) * 0.12; band[3] = D[3]; }
      const H = band[3] - band[1];
      for (let u = band[0] - H * slope; u < band[2]; u += pitch) {
        const poly = clipRect([[u, band[1]], [u + w, band[1]], [u + w + H * slope, band[3]], [u + H * slope, band[3]]], band);
        if (poly.length >= 3) out.push({ face: f, kind: 'cut', rect: bbox(poly), make: d => throughD(poly, -1, d) });
      }
    }
    return out;
  },
  greebles(o, c) {   // small raised blocks and pockets scattered about
    const out = [], n = Math.round((o.count ?? 6) * c.k), sz = o.size ?? 3;
    for (const f of facesOf(o.faces || 'walls')) {
      const D = c.dom[f], placed = [];
      for (let i = 0, tries = 0; i < n && tries < n * 20; tries++) {
        const w = sz * (0.8 + c.rnd() * 1.6), h = sz * (0.5 + c.rnd() * 0.8), u = D[0] + w / 2 + c.rnd() * (D[2] - D[0] - w), v = D[1] + h / 2 + c.rnd() * (D[3] - D[1] - h);
        const r = [u - w / 2, v - h / 2, u + w / 2, v + h / 2]; if (hit([r[0] - 1.5, r[1] - 1.5, r[2] + 1.5, r[3] + 1.5], placed)) continue;
        placed.push(r); i++;
        const raised = c.rnd() < 0.5;
        out.push(raised ? { face: f, kind: 'add', rect: r, make: () => boxL(r[0], -(o.proud ?? 0.6), r[1], r[2], 0.01, r[3]) } : { face: f, kind: 'cut', rect: r, make: d => boxL(r[0], -1, r[1], r[2], d, r[3]) });
      }
    }
    return out;
  },
  reveal(o, c) {   // a groove right at the lid joint
    const out = [], w = o.w ?? 0.8, v = c.P.splitZ;
    for (const f of WALLS4) { const D = c.dom[f]; out.push({ face: f, kind: 'cut', rect: [D[0], v - w / 2, D[2], v + w / 2], make: d => boxL(D[0] - 5, -1, v - w / 2, D[2] + 5, d, v + w / 2), noKeep: true }); }
    return out;
  },
  bumpers(o, c) {   // raised corner guards (world frame, split at the lid joint)
    const P = c.P, O = P.outer, s = (o.size ?? 10), pr = o.proud ?? 1.5, out = [], R = P.radius + pr;
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const x = sx < 0 ? O.min[0] : O.max[0], y = sy < 0 ? O.min[1] : O.max[1];
      const x0 = sx < 0 ? x - pr : x - s, x1 = sx < 0 ? x + s : x + pr, y0 = sy < 0 ? y - pr : y - s, y1 = sy < 0 ? y + s : y + pr;
      for (const [z0, z1, lid] of [[O.min[2] + 0.6, P.splitZ - 0.3, false], [P.splitZ + 0.3, O.max[2] - 0.6, true]]) if (z1 - z0 > 2)
        out.push({ world: true, kind: 'add', lid, make: () => rbox(x0, y0, z0, x1, y1, z1, Math.min(R, s / 2 - 0.1)) });
    }
    return out;
  },
};

// shape changes a theme or finish can ask for
const SHAPES = { shape: o => ({ corner: o.corner, radius: o.radius, topChamfer: o.topChamfer }) };

// style: { theme, intensity (0..1), seed, finish, finishFaces, finishScale }
export function decorate(P, T, style = {}) {
  const themes = T.themes?.themes || {}, ops = [];
  const th = themes[style.theme]; if (th) ops.push(...th.ops);
  if (style.finish && style.finish !== 'none') {
    if (style.finish === 'faceted') ops.push({ op: 'shape', corner: 'chamfer', radius: Math.max(4, P.radius + 2), topChamfer: 1.6 });
    else ops.push({ op: style.finish, faces: style.finishFaces || 'walls', ...(T.themes?.finishes?.[style.finish] || {}), scale: style.finishScale });
  }
  const I = Math.max(0, Math.min(1, style.intensity ?? 0.5)), k = 0.5 + I;
  let shape = null;
  const els = [];
  const Z = keepZones(P, T), dom = {};
  for (const f of [...WALLS4, 'top']) { const F = faceFrame(P, f); dom[f] = F.isWall ? [F.uMin + 1, P.outer.min[2] + 1.5, F.uMax - 1, P.outer.max[2] - 1.5] : [F.uMin + 1, F.vMin + 1, F.uMax - 1, F.vMax - 1]; }
  ops.forEach((o, i) => {
    if (SHAPES[o.op]) { shape = { ...shape, ...SHAPES[o.op](o) }; return; }
    const fn = OPS[o.op]; if (!fn) return;
    const sc = +o.scale > 0 ? +o.scale : 1;
    const c = { P, T, Z, dom, k: k * (o.scaleWithIntensity === false ? 1 : 1) / sc, rnd: rng((style.seed || 1) * 7919 + i * 101) };
    for (const e of fn(o, c)) els.push({ ...e, depth: o.depth });
  });
  // keep clear of openings etc., and turn elements into world solids
  const out = { baseCut: [], lidCut: [], baseAdd: [], lidAdd: [], shape, count: 0 };
  const maxD = f => f === 'top' ? P.lidT - 0.8 : P.wall - 1.0;
  for (const e of els) {
    if (e.world) { (e.lid ? out.lidAdd : out.baseAdd).push(e.make()); out.count++; continue; }
    if (!e.noKeep && hit(e.rect, Z[e.face])) continue;
    const F = faceFrame(P, e.face), d = Math.max(0.2, Math.min(maxD(e.face), (e.depth ?? 0.6) * (0.6 + 0.8 * I)));
    const s = e.make(d).transform(F.toWorld);
    if (e.kind === 'cut') { out.baseCut.push(s); out.lidCut.push(s); }
    else {
      if (F.isWall && e.rect[1] < P.splitZ + 0.3 && e.rect[3] > P.splitZ - 0.3) continue;   // raised bits never straddle the joint
      ((!F.isWall || e.rect[1] > P.splitZ) ? out.lidAdd : out.baseAdd).push(s);
    }
    out.count++;
  }
  return out;
}
