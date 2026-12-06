// Decoration engine for surface finishes and themes. A theme (settings/themes.json) is just a list of
// these operations with settings, so new themes need no code. Every operation keeps clear of openings,
// windows, labels and antenna / radar zones, and stays within what prints cleanly (shallow grooves,
// no overhangs past 45°).
//
// It runs in two modes:
//  - decorate(P, T, style): the enclosure's walls and lid (faces named y-, y+, x-, x+, top).
//  - decorateFaces(faces, T, style): any flat or round faces of any part (from Fusion or the demo).
//    A flat face brings its outline and holes; decoration stays inside the outline, a margin away
//    from its edges and holes. A round (cylinder) face is unrolled: u runs round it, v along its axis.
import { faceFrame, wallOfCut, throughD, boxL } from './features/util.js';
import { rbox, circle, roundRect } from '../core/shapes.js';
import { Solid } from '../core/csg.js';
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
const quad = (a, b, w) => { const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1, nx = -dy / L * w / 2, ny = dx / L * w / 2; return [[a[0] - nx, a[1] - ny], [b[0] - nx, b[1] - ny], [b[0] + nx, b[1] + ny], [a[0] + nx, a[1] + ny]]; };
const ngon = (u, v, r, n, rot = 0) => { const p = []; for (let i = 0; i < n; i++) { const t = rot + i / n * Math.PI * 2; p.push([u + Math.cos(t) * r, v + Math.sin(t) * r]); } return p; };

// ---------------- operations ----------------
// Each returns elements: { face, kind: 'cut' | 'add', rect: [u0, v0, u1, v1], make: (depth, foot) => solid in face frame }.
// For cuts, make(d) cuts from just outside the surface down to depth d. For raised parts, make(d, foot)
// builds from the surface outwards and reaches `foot` into the part so it fuses (round faces need more).
// `line: true` marks long straight strips (grooves, seams) that round faces bend in segments.
const OPS = {
  grooves(o, c) {   // lines along u at set heights
    const out = [], w = o.w ?? 0.8;
    for (const f of c.faces(o.faces || 'walls', true)) {
      const D = c.dom[f]; for (const h of o.heights || [0.5]) {
        const v = D[1] + (D[3] - D[1]) * h; if (c.P && Math.abs(v - c.P.splitZ) < w + 0.6) continue;
        for (const [a, b] of c.span(f, true, v, w, D[0], D[2]))
          out.push({ face: f, kind: 'cut', line: true, rect: [a, v - w / 2, b, v + w / 2], noKeep: true, make: d => boxL(a, -1, v - w / 2, b, d, v + w / 2) });
      }
    }
    return out;
  },
  ribs(o, c) {   // grooves along v, evenly spaced along u
    const out = [], w = o.w ?? 1.4, pitch = (o.pitch ?? 4) / c.k;
    for (const f of c.faces(o.faces || 'sides', true)) {
      const D = c.dom[f], n = Math.floor((D[2] - D[0]) / pitch);
      for (let i = 0; i <= n; i++) {
        const u = D[0] + (D[2] - D[0] - n * pitch) / 2 + i * pitch;
        for (const [a, b] of c.span(f, false, u, w, D[1], D[3]))
          out.push({ face: f, kind: 'cut', line: true, rect: [u - w / 2, a, u + w / 2, b], noKeep: true, make: d => boxL(u - w / 2, -1, a, u + w / 2, d, b) });
      }
    }
    return out;
  },
  fins(o, c) {   // raised bars along u (cooling fins, rail ribs)
    const out = [], w = o.w ?? 1.2, pitch = (o.pitch ?? 3.5) / Math.sqrt(c.k), h = o.proud ?? 0.9, band = o.band ?? 0.45;
    for (const f of c.faces(o.faces || 'walls', true)) {
      const D = c.dom[f], H = (D[3] - D[1]) * band, v0 = D[1] + (D[3] - D[1] - H) / 2 + (o.offset ?? 0) * (D[3] - D[1]);
      for (let v = v0 + w / 2; v <= v0 + H - w / 2; v += pitch)
        for (const [a, b] of c.span(f, true, v, w, D[0] + (o.inset ?? 2), D[2] - (o.inset ?? 2)))
          out.push({ face: f, kind: 'add', line: true, rect: [a, v - w / 2, b, v + w / 2], noKeep: true, make: (d, foot = 0.01) => boxL(a, -h, v - w / 2, b, foot, v + w / 2) });
    }
    return out;
  },
  frame(o, c) {   // a groove all round the face, inset from its edge (one or more, nested)
    const out = [], w = o.w ?? 0.8;
    for (const f of c.faces(o.faces || 'all')) {
      const D = c.dom[f];
      for (let k = 0; k < (o.count ?? 1); k++) {
        const ins = (o.inset ?? 3) + k * (o.step ?? 2.5), r = [D[0] + ins, D[1] + ins, D[2] - ins, D[3] - ins];
        if (r[2] - r[0] < 6 || r[3] - r[1] < 6) break;
        for (const [horiz, at, lo, hi] of [[true, r[1], r[0], r[2]], [true, r[3], r[0], r[2]], [false, r[0], r[1], r[3]], [false, r[2], r[1], r[3]]])
          for (const [a, b] of c.span(f, horiz, at, w, lo - w / 2, hi + w / 2)) {
            const rr = horiz ? [a, at - w / 2, b, at + w / 2] : [at - w / 2, a, at + w / 2, b];
            out.push({ face: f, kind: 'cut', line: true, rect: rr, noKeep: true, make: d => boxL(rr[0], -1, rr[1], rr[2], d, rr[3]) });
          }
      }
    }
    return out;
  },
  knurl(o, c) {   // diamond pockets
    const out = [], s = (o.size ?? 2.4) / Math.sqrt(c.k), g = o.gap ?? 0.7;
    for (const f of c.faces(o.faces || 'sides')) {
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
    for (const f of c.faces(o.faces || 'walls')) {
      const D = c.dom[f], r = af / Math.sqrt(3);
      for (let v = D[1] + r, row = 0; v <= D[3] - r; v += py, row++) for (let u = D[0] + af / 2 + (row % 2) * px / 2; u <= D[2] - af / 2; u += px) {
        const pts = ngon(u, v, r, 6, Math.PI / 6);
        out.push({ face: f, kind: o.raised ? 'add' : 'cut', rect: [u - r, v - r, u + r, v + r], make: o.raised ? (d, foot = 0.01) => throughD(pts, -(o.proud ?? 0.6), foot) : d => throughD(pts, -1, d) });
      }
    }
    return out;
  },
  voronoi(o, c) {
    const out = [], cell = (o.cell ?? 8) / Math.sqrt(c.k), line = o.line ?? 1.0;
    for (const f of c.faces(o.faces || 'walls')) {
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
    for (const f of c.faces(o.faces || 'top')) {
      for (const r of c.split(f, n, 3)) for (const s of [[r[0], r[1], r[2], r[1]], [r[2], r[1], r[2], r[3]], [r[0], r[3], r[2], r[3]], [r[0], r[1], r[0], r[3]]]) {
        const key = f + s.map(v => v.toFixed(2)).join(','); if (c.seen.has(key)) continue; c.seen.add(key);
        const [a, b, cc, d] = s, horiz = Math.abs(d - b) < 1e-6;
        for (const [p, q] of c.span(f, horiz, horiz ? b : a, w, horiz ? Math.min(a, cc) : Math.min(b, d), horiz ? Math.max(a, cc) : Math.max(b, d))) {
          const rr = horiz ? [p, b - w / 2, q, b + w / 2] : [a - w / 2, p, a + w / 2, q];
          out.push({ face: f, kind: 'cut', line: true, rect: rr, make: dd => boxL(rr[0], -1, rr[1], rr[2], dd, rr[3]), noKeep: true });
        }
      }
    }
    return out;
  },
  plates(o, c) {   // raised armour plates: the face split into panels, some of them built up
    const out = [], n = Math.max(1, Math.round((o.count ?? 5) * c.k)), gap = o.gap ?? 1.2, h = o.proud ?? 0.8;
    for (const f of c.faces(o.faces || 'all')) {
      for (const r of c.split(f, n, o.inset ?? 2)) {
        if (c.rnd() > (o.share ?? 0.6)) continue;
        const rr = [r[0] + gap / 2, r[1] + gap / 2, r[2] - gap / 2, r[3] - gap / 2];
        if (rr[2] - rr[0] < 4 || rr[3] - rr[1] < 4) continue;
        const ch = Math.min(o.chamfer ?? 1.2, (rr[2] - rr[0]) / 4, (rr[3] - rr[1]) / 4);
        const pts = [[rr[0] + ch, rr[1]], [rr[2] - ch, rr[1]], [rr[2], rr[1] + ch], [rr[2], rr[3] - ch], [rr[2] - ch, rr[3]], [rr[0] + ch, rr[3]], [rr[0], rr[3] - ch], [rr[0], rr[1] + ch]];
        out.push({ face: f, kind: 'add', rect: rr, make: (d, foot = 0.01) => throughD(pts, -h, foot) });
      }
    }
    return out;
  },
  bolts(o, c) {   // raised hex bolt heads with a slot
    const out = [], s = o.size ?? 4, inset = o.inset ?? 6;
    for (const f of c.faces(o.faces || 'top')) {
      const D = c.dom[f], wide = c.flat(f) || f === 'top';
      const pts = wide ? [[D[0] + inset, D[1] + inset], [D[2] - inset, D[1] + inset], [D[2] - inset, D[3] - inset], [D[0] + inset, D[3] - inset]]
        : (D[3] - D[1] > s + 3 ? [[D[0] + inset, (D[1] + D[3]) / 2], [D[2] - inset, (D[1] + D[3]) / 2]] : []);
      for (const [u, v] of pts) {
        const r = s / Math.sqrt(3), hp = ngon(u, v, r, 6), h = o.proud ?? 0.8, rect = [u - r, v - r, u + r, v + r];
        out.push({ face: f, kind: 'add', rect, make: (d, foot = 0.01) => throughD(hp, -h, foot) });
        out.push({ face: f, kind: 'cut', rect, make: () => boxL(u - s * 0.35, -h - 1, v - 0.35, u + s * 0.35, -h + 0.45, v + 0.35) });
      }
    }
    return out;
  },
  rivets(o, c) {   // rows of small round heads just inside the face's edge
    const out = [], r = (o.size ?? 1.8) / 2, pitch = (o.pitch ?? 6) / Math.sqrt(c.k), inset = o.inset ?? 3, h = o.proud ?? 0.5;
    for (const f of c.faces(o.faces || 'all')) {
      const D = c.dom[f], r0 = [D[0] + inset, D[1] + inset, D[2] - inset, D[3] - inset];
      if (r0[2] - r0[0] < 4 || r0[3] - r0[1] < 4) continue;
      const pts = [];
      const edge = (a, b, n) => { for (let i = 0; i <= n; i++) pts.push([a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n]); };
      const nu = Math.max(1, Math.round((r0[2] - r0[0]) / pitch)), nv = Math.max(1, Math.round((r0[3] - r0[1]) / pitch));
      if (o.rows !== 'sides') { edge([r0[0], r0[1]], [r0[2], r0[1]], nu); edge([r0[0], r0[3]], [r0[2], r0[3]], nu); }
      if (o.rows !== 'ends') { edge([r0[0], r0[1]], [r0[0], r0[3]], nv); edge([r0[2], r0[1]], [r0[2], r0[3]], nv); }
      const seen = new Set();
      for (const [u, v] of pts) {
        const k = u.toFixed(1) + ',' + v.toFixed(1); if (seen.has(k)) continue; seen.add(k);
        const p = circle(u, v, r, 10);
        out.push({ face: f, kind: 'add', rect: [u - r, v - r, u + r, v + r], make: (d, foot = 0.01) => throughD(p, -h, foot) });
      }
    }
    return out;
  },
  slots(o, c) {   // vent slots: rows of rounded slots, cut in
    const out = [], sw = o.w ?? 1.6, len = (o.length ?? 10), pitch = (o.pitch ?? 3.6) / Math.sqrt(c.k), groups = o.groups ?? 1;
    for (const f of c.faces(o.faces || 'all')) {
      const D = c.dom[f], W = D[2] - D[0], H = D[3] - D[1];
      for (let g = 0; g < groups; g++) {
        const cu = D[0] + W * (groups === 1 ? 0.5 : 0.25 + 0.5 * g / (groups - 1)), L = Math.min(len, W / groups - 4);
        if (L < sw * 2) continue;
        const rows = Math.max(1, Math.floor(H * (o.band ?? 0.5) / pitch));
        for (let i = 0; i < rows; i++) {
          const v = D[1] + (H - (rows - 1) * pitch) / 2 + i * pitch, sl = o.slant ?? 0;
          const pts = sl ? [[cu - L / 2, v - sw / 2], [cu + L / 2 - sl, v - sw / 2], [cu + L / 2, v + sw / 2], [cu - L / 2 + sl, v + sw / 2]] : roundRect(cu - L / 2, v - sw / 2, cu + L / 2, v + sw / 2, sw / 2 - 0.01, 3);
          out.push({ face: f, kind: 'cut', rect: bbox(pts), make: d => throughD(pts, -1, d) });
        }
      }
    }
    return out;
  },
  dots(o, c) {   // a grid of round dimples
    const out = [], r = (o.size ?? 1.4) / 2, pitch = (o.pitch ?? 3.2) / Math.sqrt(c.k);
    for (const f of c.faces(o.faces || 'all')) {
      const D = c.dom[f];
      for (let v = D[1] + pitch / 2, row = 0; v <= D[3] - r; v += pitch * 0.866, row++) for (let u = D[0] + pitch / 2 + (row % 2) * pitch / 2; u <= D[2] - r; u += pitch) {
        const p = circle(u, v, r, 10);
        out.push({ face: f, kind: 'cut', rect: [u - r, v - r, u + r, v + r], make: d => throughD(p, -1, d) });
      }
    }
    return out;
  },
  weave(o, c) {   // carbon-fibre look: little bars alternating direction in a checkerboard
    const out = [], s = (o.size ?? 3) / Math.sqrt(c.k), g = o.gap ?? 0.5;
    for (const f of c.faces(o.faces || 'all')) {
      const D = c.dom[f];
      for (let v = D[1], j = 0; v + s <= D[3]; v += s, j++) for (let u = D[0], i = 0; u + s <= D[2]; u += s, i++) {
        const along = (i + j) % 2 === 0, bars = 2, bw = (s - g * (bars + 1)) / bars;
        for (let b = 0; b < bars; b++) {
          const o0 = g + b * (bw + g), rr = along ? [u + g, v + o0, u + s - g, v + o0 + bw] : [u + o0, v + g, u + o0 + bw, v + s - g];
          out.push({ face: f, kind: 'cut', rect: rr, make: d => boxL(rr[0], -1, rr[1], rr[2], d, rr[3]) });
        }
      }
    }
    return out;
  },
  traces(o, c) {   // circuit-board tracks: random runs at 0°/45°/90° ending in round pads
    const out = [], w = o.w ?? 0.8, pad = (o.pad ?? 2.2) / 2, n = Math.round((o.count ?? 8) * c.k), stepL = o.step ?? 5;
    for (const f of c.faces(o.faces || 'all')) {
      const D = c.dom[f], used = [];
      for (let t = 0, tries = 0; t < n && tries < n * 12; tries++) {
        let p = [D[0] + 3 + c.rnd() * (D[2] - D[0] - 6), D[1] + 3 + c.rnd() * (D[3] - D[1] - 6)];
        if (!c.inside(f, [p[0] - pad, p[1] - pad, p[0] + pad, p[1] + pad])) continue;
        let dir = Math.floor(c.rnd() * 8); const pts = [p];
        for (let s = 0, segs = 2 + Math.floor(c.rnd() * 4); s < segs; s++) {
          if (s) dir = (dir + (c.rnd() < 0.5 ? 1 : 7)) % 8;
          const a = dir * Math.PI / 4, L = stepL * (0.6 + c.rnd() * 1.4), q = [p[0] + Math.cos(a) * L, p[1] + Math.sin(a) * L];
          const rr = [Math.min(p[0], q[0]) - w, Math.min(p[1], q[1]) - w, Math.max(p[0], q[0]) + w, Math.max(p[1], q[1]) + w];
          if (!c.inside(f, rr) || hit(rr, used.filter(u => u.t !== t))) break;
          pts.push(q); p = q;
        }
        if (pts.length < 2) continue;
        for (let i = 1; i < pts.length; i++) { const qd = quad(pts[i - 1], pts[i], w), rr = bbox(qd); used.push(Object.assign(rr, { t })); out.push({ face: f, kind: 'cut', rect: rr, noKeep: true, make: d => throughD(qd, -1, d) }); }
        for (let i = 1; i < pts.length - 1; i++) { const cp = circle(pts[i][0], pts[i][1], w / 2, 8); out.push({ face: f, kind: 'cut', rect: bbox(cp), noKeep: true, make: d => throughD(cp, -1, d) }); }
        for (const e of [pts[0], pts[pts.length - 1]]) { const cp = circle(e[0], e[1], pad, 12), ring = circle(e[0], e[1], pad * 0.45, 8);
          out.push({ face: f, kind: 'cut', rect: bbox(cp), noKeep: true, make: d => throughD(cp, -1, d * 0.5) });
          out.push({ face: f, kind: 'cut', rect: bbox(ring), noKeep: true, make: d => throughD(ring, -1, d) }); }
        t++;
      }
    }
    return out;
  },
  contours(o, c) {   // topographic lines: level lines of a smooth random field
    const out = [], w = o.w ?? 0.6, cell = o.cell ?? 2.2, levels = Math.max(2, Math.round((o.levels ?? 7) * c.k)), cap = o.max ?? 500;
    for (const f of c.faces(o.faces || 'all')) {
      const D = c.dom[f], nx = Math.max(2, Math.floor((D[2] - D[0]) / cell)), ny = Math.max(2, Math.floor((D[3] - D[1]) / cell));
      const bumps = Array.from({ length: 5 }, () => [D[0] + c.rnd() * (D[2] - D[0]), D[1] + c.rnd() * (D[3] - D[1]), (c.rnd() * 0.8 + 0.4) * Math.max(D[2] - D[0], D[3] - D[1]) * 0.35, c.rnd() < 0.3 ? -1 : 1]);
      const fld = (u, v) => bumps.reduce((s, [x, y, r, sg]) => s + sg * Math.exp(-((u - x) ** 2 + (v - y) ** 2) / (r * r)), 0);
      const G = []; for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) G.push(fld(D[0] + i * (D[2] - D[0]) / nx, D[1] + j * (D[3] - D[1]) / ny));
      const lo = Math.min(...G), hi = Math.max(...G), at = (i, j) => [D[0] + i * (D[2] - D[0]) / nx, D[1] + j * (D[3] - D[1]) / ny];
      let count = 0;
      for (let L = 1; L <= levels && count < cap; L++) {
        const iso = lo + (hi - lo) * L / (levels + 1);
        for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
          const v = [G[j * (nx + 1) + i], G[j * (nx + 1) + i + 1], G[(j + 1) * (nx + 1) + i + 1], G[(j + 1) * (nx + 1) + i]], P4 = [at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)];
          const cr = [];
          for (let e = 0; e < 4; e++) { const a = v[e] - iso, b = v[(e + 1) % 4] - iso; if ((a < 0) !== (b < 0)) { const t = a / (a - b), p = P4[e], q = P4[(e + 1) % 4]; cr.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]); } }
          for (let k = 0; k + 1 < cr.length; k += 2) {
            const qd = quad(cr[k], cr[k + 1], w), rr = bbox(qd); if (rr[2] - rr[0] + rr[3] - rr[1] < w * 1.2) continue;
            out.push({ face: f, kind: 'cut', rect: rr, make: d => throughD(qd, -1, d) }); count++;
          }
        }
      }
    }
    return out;
  },
  sunburst(o, c) {   // grooves fanning out from a point near one edge
    const out = [], w = o.w ?? 0.9, n = Math.max(5, Math.round((o.count ?? 11) * c.k)), spread = (o.spread ?? 120) * Math.PI / 180;
    for (const f of c.faces(o.faces || 'all')) {
      const D = c.dom[f], cu = (D[0] + D[2]) / 2, cv = D[1] + (D[3] - D[1]) * (o.at ?? 0.08), r0 = o.r0 ?? 6;
      for (let i = 0; i < n; i++) {
        const t = Math.PI / 2 - spread / 2 + spread * i / (n - 1), dir = [Math.cos(t), Math.sin(t)];
        let a = r0, b = r0;
        while (b < 400 && c.inside(f, [cu + dir[0] * (b + 1) - w, cv + dir[1] * (b + 1) - w, cu + dir[0] * (b + 1) + w, cv + dir[1] * (b + 1) + w])) b += 1;
        if (b - a < 3) continue;
        const qd = quad([cu + dir[0] * a, cv + dir[1] * a], [cu + dir[0] * b, cv + dir[1] * b], w), rr = bbox(qd);
        out.push({ face: f, kind: 'cut', rect: rr, noKeep: true, make: d => throughD(qd, -1, d) });
      }
    }
    return out;
  },
  chevrons(o, c) {   // repeated V shapes along u
    const out = [], w = o.w ?? 1.2, pitch = (o.pitch ?? 5) / Math.sqrt(c.k), band = o.band ?? 0.35;
    for (const f of c.faces(o.faces || 'all')) {
      const D = c.dom[f], H = (D[3] - D[1]) * band, vm = D[1] + (D[3] - D[1]) * (o.at ?? 0.5), L = Math.min(o.length ?? 0.5, 1) * (D[2] - D[0]), u0 = D[0] + (D[2] - D[0] - L) / 2;
      for (let u = u0; u + H / 2 <= u0 + L; u += pitch) for (const s of [-1, 1]) {
        const qd = quad([u, vm], [u + H / 2, vm + s * H / 2], w), rr = bbox(qd);
        out.push({ face: f, kind: 'cut', rect: rr, make: d => throughD(qd, -1, d) });
      }
    }
    return out;
  },
  stripes(o, c) {   // hazard stripes in a band
    const out = [], pitch = o.pitch ?? 4, w = o.w ?? 1.6, slope = o.slope ?? 1;
    for (const f of c.faces(o.faces || 'front')) {
      const D = c.dom[f], h = (D[3] - D[1]) * (o.band ?? 0.4), band = [D[0] + (o.inset ?? 4), D[1], D[0] + (o.inset ?? 4) + (D[2] - D[0]) * (o.length ?? 0.35), D[1] + h];
      if (f === 'top') { band[1] = D[3] - (D[3] - D[1]) * 0.12; band[3] = D[3]; }
      if (!c.P) { band[1] = D[1] + (o.inset ?? 4) * 0.5; band[3] = band[1] + Math.min(h, 14); }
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
    for (const f of c.faces(o.faces || 'walls')) {
      const D = c.dom[f], placed = [];
      for (let i = 0, tries = 0; i < n && tries < n * 20; tries++) {
        const w = sz * (0.8 + c.rnd() * 1.6), h = sz * (0.5 + c.rnd() * 0.8), u = D[0] + w / 2 + c.rnd() * (D[2] - D[0] - w), v = D[1] + h / 2 + c.rnd() * (D[3] - D[1] - h);
        const r = [u - w / 2, v - h / 2, u + w / 2, v + h / 2]; if (hit([r[0] - 1.5, r[1] - 1.5, r[2] + 1.5, r[3] + 1.5], placed)) continue;
        if (!c.P && !c.inside(f, r)) continue;
        placed.push(r); i++;
        const raised = c.rnd() < 0.5;
        out.push(raised ? { face: f, kind: 'add', rect: r, make: (d, foot = 0.01) => boxL(r[0], -(o.proud ?? 0.6), r[1], r[2], foot, r[3]) } : { face: f, kind: 'cut', rect: r, make: d => boxL(r[0], -1, r[1], r[2], d, r[3]) });
      }
    }
    return out;
  },
  reveal(o, c) {   // a groove right at the lid joint (enclosures only)
    if (!c.P) return [];
    const out = [], w = o.w ?? 0.8, v = c.P.splitZ;
    for (const f of WALLS4) { const D = c.dom[f]; out.push({ face: f, kind: 'cut', rect: [D[0], v - w / 2, D[2], v + w / 2], make: d => boxL(D[0] - 5, -1, v - w / 2, D[2] + 5, d, v + w / 2), noKeep: true }); }
    return out;
  },
  bumpers(o, c) {   // raised corner guards (enclosures only: world frame, split at the lid joint)
    if (!c.P) return [];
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
export const OP_NAMES = Object.keys(OPS);

// Split a face's area into n rectangles (largest first), the same way panel lines and plates do.
function splitRects(D, n, inset, rnd) {
  const rects = [[D[0] + inset, D[1] + inset, D[2] - inset, D[3] - inset]];
  if (rects[0][2] <= rects[0][0] || rects[0][3] <= rects[0][1]) return [];
  for (let i = 0; i < n; i++) {
    rects.sort((a, b) => (b[2] - b[0]) * (b[3] - b[1]) - (a[2] - a[0]) * (a[3] - a[1]));
    const r = rects.shift(), wide = r[2] - r[0] > r[3] - r[1], t = 0.35 + rnd() * 0.3;
    if (wide) { const x = r[0] + (r[2] - r[0]) * t; rects.push([r[0], r[1], x, r[3]], [x, r[1], r[2], r[3]]); }
    else { const y = r[1] + (r[3] - r[1]) * t; rects.push([r[0], r[1], r[2], y], [r[0], y, r[2], r[3]]); }
  }
  return rects;
}

// shape changes a theme or finish can ask for
const SHAPES = { shape: o => ({ corner: o.corner, radius: o.radius, topChamfer: o.topChamfer }) };

// ---------------- enclosure mode ----------------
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
  const seen = new Set();
  ops.forEach((o, i) => {
    if (SHAPES[o.op]) { shape = { ...shape, ...SHAPES[o.op](o) }; return; }
    const fn = OPS[o.op]; if (!fn) return;
    const sc = +o.scale > 0 ? +o.scale : 1, rnd = rng((style.seed || 1) * 7919 + i * 101);
    const c = { P, T, Z, dom, k: k / sc, rnd, seen,
      faces: (sel, wallsOnly) => facesOf(sel).filter(f => !wallsOnly || f !== 'top'), flat: f => f === 'top',
      span: (f, horiz, at, w, lo, hi) => free(lo, hi, Z[f].filter(z => horiz ? (at + w / 2 > z[1] && at - w / 2 < z[3]) : (at + w / 2 > z[0] && at - w / 2 < z[2])).map(z => horiz ? [z[0], z[2]] : [z[1], z[3]])),
      inside: (f, r) => !hit(r, Z[f]) && r[0] >= dom[f][0] && r[2] <= dom[f][2] && r[1] >= dom[f][1] && r[3] <= dom[f][3],
      split: (f, n, inset) => splitRects(dom[f], n, inset, rnd) };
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

// ---------------- any-part mode ----------------
// A face, in millimetres:
//  flat: { id, type: 'plane', o: [x,y,z], u: [..], n: [..] (outward), outer: [[u,v]...], holes: [[[u,v]...]...] }
//  round: { id, type: 'cyl', o: [..] (on the axis), axis: [..], e1: [..] (angle 0), r, a0, a1 (radians), h0, h1, holes: [[[u,v]...]] }
//         where u = r·angle and v = height along the axis.
// style: { theme, intensity 0..1, seed, depth (mm, cut depth), maxDepth, margin (mm), mode: 'both'|'cut'|'raised', scale }
// Returns { add: [Solid], cut: [Solid], count, skipped } in world coordinates.
export function decorateFaces(faces, T, style = {}) {
  const th = T.themes?.themes?.[style.theme];
  const ops = th ? (th.part || th.ops) : [];
  const I = Math.max(0, Math.min(1, style.intensity ?? 0.5)), k = 0.5 + I, margin = style.margin ?? 2;
  const F = {}, dom = {}, poly = {}, holes = {};
  for (const fc of faces) {
    const id = String(fc.id);
    if (fc.type === 'plane') {
      const n = M.norm(fc.n), U = M.norm(fc.u), Dd = M.scale(n, -1), V = M.cross(U, Dd);
      F[id] = { type: 'plane', toWorld: ([u, d, v]) => M.add(fc.o, M.add(M.scale(U, u), M.add(M.scale(Dd, d), M.scale(V, v)))) };
      poly[id] = fc.outer; holes[id] = fc.holes || [];
      const b = bbox(fc.outer); dom[id] = [b[0] + margin, b[1] + margin, b[2] - margin, b[3] - margin];
    } else if (fc.type === 'cyl') {
      const ax = M.norm(fc.axis), e1 = M.norm(fc.e1), e2 = M.cross(ax, e1);
      F[id] = { type: 'cyl', r: fc.r, ax, e1, e2, o: fc.o };
      const u0 = fc.r * fc.a0, u1 = fc.r * fc.a1, full = fc.a1 - fc.a0 > Math.PI * 2 - 1e-3;
      poly[id] = [[u0, fc.h0], [u1, fc.h0], [u1, fc.h1], [u0, fc.h1]]; holes[id] = fc.holes || [];
      dom[id] = [u0 + (full ? 0 : margin), fc.h0 + margin, u1 - (full ? 0 : margin), fc.h1 - margin];
      F[id].full = full;
    }
  }
  const ids = Object.keys(F).filter(id => dom[id][2] - dom[id][0] > 3 && dom[id][3] - dom[id][1] > 3);
  // inside tests: rectangle (grown by the margin) inside the outline and clear of every hole
  const ptIn = (p, pg) => { let c = false; for (let i = 0, j = pg.length - 1; i < pg.length; j = i++) if ((pg[i][1] > p[1]) !== (pg[j][1] > p[1]) && p[0] < (pg[j][0] - pg[i][0]) * (p[1] - pg[i][1]) / (pg[j][1] - pg[i][1]) + pg[i][0]) c = !c; return c; };
  const segHitsRect = (a, b, r) => {   // does segment ab cross rectangle r?
    if (Math.max(a[0], b[0]) < r[0] || Math.min(a[0], b[0]) > r[2] || Math.max(a[1], b[1]) < r[1] || Math.min(a[1], b[1]) > r[3]) return false;
    const cs = [[r[0], r[1]], [r[2], r[1]], [r[2], r[3]], [r[0], r[3]]].map(q => Math.sign((b[0] - a[0]) * (q[1] - a[1]) - (b[1] - a[1]) * (q[0] - a[0])));
    return !(cs.every(s => s > 0) || cs.every(s => s < 0));
  };
  const crosses = (pg, r) => { for (let i = 0, j = pg.length - 1; i < pg.length; j = i++) if (segHitsRect(pg[j], pg[i], r)) return true; return false; };
  const inside = (id, r) => {
    const g = [r[0] - margin, r[1] - margin, r[2] + margin, r[3] + margin], cyl = F[id].type === 'cyl';
    if (r[1] < dom[id][1] - 1e-6 || r[3] > dom[id][3] + 1e-6) return false;
    if (!cyl || !F[id].full) { if (r[0] < dom[id][0] - 1e-6 || r[2] > dom[id][2] + 1e-6) return false; }
    if (!cyl) { const corners = [[g[0], g[1]], [g[2], g[1]], [g[2], g[3]], [g[0], g[3]]]; if (!corners.every(p => ptIn(p, poly[id])) || crosses(poly[id], g)) return false; }
    for (const h of holes[id]) if (crosses(h, g) || ptIn([(g[0] + g[2]) / 2, (g[1] + g[3]) / 2], h) || ptIn(h[0], [[g[0], g[1]], [g[2], g[1]], [g[2], g[3]], [g[0], g[3]]])) return false;
    return true;
  };
  // free stretches of a strip (centre `at`, width w) between lo and hi, staying inside the outline and off holes
  const span = (id, horiz, at, w, lo, hi) => {
    const half = w / 2 + margin, stripLines = [at - half, at, at + half], cyl = F[id].type === 'cyl';
    let iv = [[lo, hi]];
    const cutBy = (pg, keepInside) => {
      const res = [];
      for (const line of stripLines) {
        const xs = [];
        for (let i = 0, j = pg.length - 1; i < pg.length; j = i++) {
          const a = pg[j], b = pg[i], ka = horiz ? a[1] : a[0], kb = horiz ? b[1] : b[0];
          if ((ka > line) !== (kb > line)) { const t = (line - ka) / (kb - ka); xs.push((horiz ? a[0] + (b[0] - a[0]) * t : a[1] + (b[1] - a[1]) * t)); }
        }
        xs.sort((p, q) => p - q);
        const ins = []; for (let i = 0; i + 1 < xs.length; i += 2) ins.push([xs[i], xs[i + 1]]);
        res.push(ins);
      }
      if (keepInside) {   // intersection of the three lines' inside intervals, pulled in by the margin
        let cur = res[0];
        for (const r of res.slice(1)) { const nx = []; for (const [a, b] of cur) for (const [c2, d] of r) { const s = Math.max(a, c2), e = Math.min(b, d); if (e > s) nx.push([s, e]); } cur = nx; }
        return cur.map(([a, b]) => [a + margin, b - margin]).filter(([a, b]) => b > a);
      }
      // holes: union of what the lines see inside the hole, plus the hole's own extent across the strip
      const blocks = res.flat(); const hb = bbox(pg), across = horiz ? [hb[1], hb[3]] : [hb[0], hb[2]];
      if (across[0] < at + half && across[1] > at - half) blocks.push(horiz ? [hb[0], hb[2]] : [hb[1], hb[3]]);
      return blocks.map(([a, b]) => [a - margin, b + margin]);
    };
    if (!cyl) { const ins = cutBy(poly[id], true); const nx = []; for (const [a, b] of iv) for (const [c2, d] of ins) { const s = Math.max(a, c2), e = Math.min(b, d); if (e > s) nx.push([s, e]); } iv = nx; }
    else { const d = dom[id]; iv = iv.map(([a, b]) => horiz ? [Math.max(a, F[id].full ? a : d[0]), Math.min(b, F[id].full ? b : d[2])] : [Math.max(a, d[1]), Math.min(b, d[3])]).filter(([a, b]) => b > a); }
    const blocks = holes[id].flatMap(h => cutBy(h, false));
    return iv.flatMap(([a, b]) => free(a, b, blocks));
  };
  const els = [], seen = new Set();
  ops.forEach((o, i) => {
    const fn = OPS[o.op]; if (!fn || SHAPES[o.op]) return;
    const sc = (+o.scale > 0 ? +o.scale : 1) * (+style.scale > 0 ? +style.scale : 1), rnd = rng((style.seed || 1) * 7919 + i * 101);
    const c = { P: null, T, dom, k: k / sc, rnd, seen, faces: () => ids, flat: id => F[id].type === 'plane', span, inside, split: (id, n, inset) => splitRects(dom[id], n, inset, rnd) };
    for (const e of fn(o, c)) els.push({ ...e, depth: o.depth });
  });
  // place into the world
  const out = { add: [], cut: [], count: 0, skipped: 0 };
  const depthOf = e => Math.max(0.2, Math.min(style.maxDepth ?? 1.5, (style.depth ?? 0.6) * ((e.depth ?? 0.6) / 0.6) * (0.6 + 0.8 * I)));
  for (const e of els) {
    if (e.world) continue;
    if (style.mode === 'cut' && e.kind === 'add') continue;
    if (style.mode === 'raised' && e.kind === 'cut') continue;
    if (!e.noKeep && !inside(e.face, e.rect)) { out.skipped++; continue; }
    const f = F[e.face], d = depthOf(e);
    if (f.type === 'plane') { (e.kind === 'add' ? out.add : out.cut).push(e.make(d).transform(f.toWorld)); out.count++; continue; }
    // round face: place each piece flat on the surface at its middle angle; long strips go in short segments
    const pieces = e.line && e.rect[2] - e.rect[0] > Math.max(1.5, f.r * 0.25) && e.rect[3] - e.rect[1] < e.rect[2] - e.rect[0]
      ? segmentU(e, f.r) : [{ e, uc: (e.rect[0] + e.rect[2]) / 2, half: (e.rect[2] - e.rect[0]) / 2 }];
    for (const p of pieces) {
      if (p.half > f.r * 0.6) { out.skipped++; continue; }
      const sag = f.r - Math.sqrt(Math.max(0, f.r * f.r - p.half * p.half));
      const th = p.uc / f.r, rad = M.add(M.scale(f.e1, Math.cos(th)), M.scale(f.e2, Math.sin(th))), tan = M.add(M.scale(f.e1, -Math.sin(th)), M.scale(f.e2, Math.cos(th)));
      // local (u, d, v): u across (tangent), d inwards, v along the axis; this frame keeps det = +1
      const toW = ([u, dd, v]) => M.add(f.o, M.add(M.scale(f.ax, v), M.add(M.scale(rad, f.r - dd), M.scale(tan, u - p.uc))));
      const s = e.kind === 'add' ? p.e.make(d, sag + 0.05) : p.e.make(d + sag);
      (e.kind === 'add' ? out.add : out.cut).push(s.transform(toW)); out.count++;
    }
  }
  return out;
}
// Split a long strip on a round face into short pieces, each made as its own straight strip.
function segmentU(e, r) {
  const [u0, v0, u1, v1] = e.rect, L = Math.max(1.2, r * 0.18), n = Math.ceil((u1 - u0) / L), out = [];
  const add = e.kind === 'add';
  for (let i = 0; i < n; i++) {
    const a = u0 + (u1 - u0) * i / n - (i ? 0.02 : 0), b = u0 + (u1 - u0) * (i + 1) / n + (i < n - 1 ? 0.02 : 0);
    const make = add ? (d, foot = 0.01) => cropU(e.make(d, foot), a, b) : d => cropU(e.make(d), a, b);
    out.push({ e: { ...e, make, rect: [a, v0, b, v1] }, uc: (a + b) / 2, half: (b - a) / 2 });
  }
  return out;
}
// Keep the part of a face-frame solid between u = a and u = b.
function cropU(s, a, b) { return s.intersect(boxL(a, -50, -1e5, b, 50, 1e5)); }
export { Solid };
