// 2D outlines for text and logos: tracing a bitmap into outlines, reading SVG paths,
// simplifying, sorting outlines into shapes with holes, cutting them into triangles,
// and extruding them into solids.
import { Solid, Poly } from './csg.js';

export const area = r => { let a = 0; for (let i = 0; i < r.length; i++) { const p = r[i], q = r[(i + 1) % r.length]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; };
const inside = (pt, r) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const a = r[i], b = r[j]; if ((a[1] > pt[1]) !== (b[1] > pt[1]) && pt[0] < (b[0] - a[0]) * (pt[1] - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; };

// Ramer–Douglas–Peucker on a closed ring
export function simplify(r, tol) {
  if (r.length < 5) return r;
  const keep = new Uint8Array(r.length); keep[0] = 1; keep[r.length - 1] = 1;
  const st = [[0, r.length - 1]];
  while (st.length) {
    const [a, b] = st.pop(); let mx = 0, idx = -1;
    const [x1, y1] = r[a], [x2, y2] = r[b], dx = x2 - x1, dy = y2 - y1, L = Math.hypot(dx, dy) || 1;
    for (let i = a + 1; i < b; i++) { const d = Math.abs((r[i][0] - x1) * dy - (r[i][1] - y1) * dx) / L; if (d > mx) { mx = d; idx = i; } }
    if (mx > tol && idx > 0) { keep[idx] = 1; st.push([a, idx], [idx, b]); }
  }
  const out = r.filter((_, i) => keep[i]);
  return out.length >= 3 ? out : r;
}

// Outlines of the "on" pixels of a bitmap (w × h, 1 = ink), as rings in pixel units (y up).
export function traceBitmap(px, w, h) {
  const on = (x, y) => x >= 0 && y >= 0 && x < w && y < h && px[y * w + x];
  // boundary edges between on/off pixels, walked so ink is on the left
  const edges = new Map(), key = (x, y) => x + ',' + y, add = (a, b) => { const k = key(...a); if (!edges.has(k)) edges.set(k, []); edges.get(k).push(b); };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!on(x, y)) continue;
    const Y = h - y;   // flip so y points up
    if (!on(x, y - 1)) add([x + 1, Y], [x, Y]);         // top edge, walking left
    if (!on(x, y + 1)) add([x, Y - 1], [x + 1, Y - 1]); // bottom edge, walking right
    if (!on(x - 1, y)) add([x, Y], [x, Y - 1]);         // left edge, walking down
    if (!on(x + 1, y)) add([x + 1, Y - 1], [x + 1, Y]); // right edge, walking up
  }
  const rings = [];
  for (const [k0] of edges) {
    while (edges.get(k0)?.length) {
      const ring = []; let cur = k0.split(',').map(Number);
      for (let guard = 0; guard < 1e6; guard++) {
        ring.push(cur);
        const list = edges.get(key(...cur)); if (!list || !list.length) break;
        const nx = list.pop(); if (!list.length) edges.delete(key(...cur));
        cur = nx; if (key(...cur) === k0) break;
      }
      if (ring.length >= 4) rings.push(ring);
    }
  }
  return rings;
}

// Group rings into shapes: [{ outer, holes }]. Rings nested an even number of times are outers (even-odd fill).
export function nest(rings) {
  const items = rings.filter(r => r.length >= 3 && Math.abs(area(r)) > 1e-6).map(r => ({ r, a: Math.abs(area(r)), depth: 0, parent: null }));
  items.sort((p, q) => q.a - p.a);
  for (let i = 0; i < items.length; i++) for (let j = i - 1; j >= 0; j--) if (inside(items[i].r[0], items[j].r)) { items[i].parent = items[j]; break; }
  for (const it of items) { let d = 0, p = it.parent; while (p) { d++; p = p.parent; } it.depth = d; }
  const shapes = [];
  for (const it of items) if (it.depth % 2 === 0) {
    const outer = area(it.r) < 0 ? [...it.r].reverse() : it.r;
    const holes = items.filter(h => h.parent === it && h.depth % 2 === 1).map(h => area(h.r) > 0 ? [...h.r].reverse() : h.r);
    shapes.push({ outer, holes });
  }
  return shapes;
}

// Ear clipping with holes joined in by bridges. Returns triangles [[a,b,c], ...] (counter-clockwise).
export function triangulate(outer, holes = []) {
  let ring = outer.map(p => [p[0], p[1]]);
  const hs = holes.map(h => h.map(p => [p[0], p[1]])).sort((a, b) => Math.max(...b.map(p => p[0])) - Math.max(...a.map(p => p[0])));
  for (const h of hs) {
    // rightmost hole point, bridged to the closest visible outer point to its right
    let hi = 0; for (let i = 1; i < h.length; i++) if (h[i][0] > h[hi][0]) hi = i;
    const m = h[hi]; let best = -1, bd = Infinity;
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i]; if (p[0] < m[0] - 1e-9) continue;
      const d = Math.hypot(p[0] - m[0], p[1] - m[1]); if (d >= bd) continue;
      let blocked = false;
      for (const R of [ring, ...hs]) for (let j = 0; j < R.length && !blocked; j++) { const a = R[j], b = R[(j + 1) % R.length]; if (a === p || b === p || a === m || b === m) continue; if (segX(m, p, a, b)) blocked = true; }
      if (!blocked) { bd = d; best = i; }
    }
    if (best < 0) { best = 0; bd = Infinity; for (let i = 0; i < ring.length; i++) { const d = Math.hypot(ring[i][0] - m[0], ring[i][1] - m[1]); if (d < bd) { bd = d; best = i; } } }
    const hr = [...h.slice(hi), ...h.slice(0, hi), [m[0], m[1]]];
    ring = [...ring.slice(0, best + 1), ...hr, [ring[best][0], ring[best][1]], ...ring.slice(best + 1)];
  }
  const tris = [], idx = ring.map((_, i) => i);
  const P = i => ring[idx[i]];
  let guard = 0;
  while (idx.length > 3 && guard++ < 100000) {
    let cut = false;
    for (let i = 0; i < idx.length; i++) {
      const a = P((i + idx.length - 1) % idx.length), b = P(i), c = P((i + 1) % idx.length);
      if (cross(a, b, c) <= 1e-12) continue;
      let ok = true;
      for (let j = 0; j < idx.length && ok; j++) { const q = P(j); if (q === a || q === b || q === c) continue; if ((q[0] === a[0] && q[1] === a[1]) || (q[0] === b[0] && q[1] === b[1]) || (q[0] === c[0] && q[1] === c[1])) continue; if (inTri(q, a, b, c)) ok = false; }
      if (!ok) continue;
      tris.push([a, b, c]); idx.splice(i, 1); cut = true; break;
    }
    if (!cut) { // degenerate leftovers: drop a vertex
      const i = idx.findIndex((_, k) => cross(P((k + idx.length - 1) % idx.length), P(k), P((k + 1) % idx.length)) <= 1e-12); idx.splice(i >= 0 ? i : 0, 1);
    }
  }
  if (idx.length === 3 && cross(P(0), P(1), P(2)) > 1e-12) tris.push([P(0), P(1), P(2)]);
  return tris;
}
const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
const inTri = (p, a, b, c) => cross(a, b, p) >= -1e-12 && cross(b, c, p) >= -1e-12 && cross(c, a, p) >= -1e-12;
function segX(p1, p2, p3, p4) { const d1 = cross(p3, p4, p1), d2 = cross(p3, p4, p2), d3 = cross(p1, p2, p3), d4 = cross(p1, p2, p4); return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0)); }

// Extrude a shape (outer + holes, counter-clockwise outer) between z0 and z1 into a solid.
export function extrudeShape({ outer, holes }, z0, z1, tag) {
  const polys = [], tris = triangulate(outer, holes);
  for (const [a, b, c] of tris) {
    polys.push(new Poly([[a[0], a[1], z1], [b[0], b[1], z1], [c[0], c[1], z1]], tag));
    polys.push(new Poly([[c[0], c[1], z0], [b[0], b[1], z0], [a[0], a[1], z0]], tag));
  }
  for (const r of [outer, ...holes]) for (let i = 0; i < r.length; i++) {
    const p = r[i], q = r[(i + 1) % r.length]; if (Math.hypot(q[0] - p[0], q[1] - p[1]) < 1e-9) continue;
    polys.push(new Poly([[p[0], p[1], z0], [q[0], q[1], z0], [q[0], q[1], z1], [p[0], p[1], z1]], tag));
  }
  const sol = new Solid(polys.filter(p => p.plane));
  // recipe: the triangles as thin convex prisms (Fusion unions them back into one shape)
  let list = tris.map(([p, q, r]) => ({ t: 'cvx3', pts: [p, q, r], z0, z1 }));
  while (list.length > 1) { const n = []; for (let i = 0; i < list.length; i += 2) n.push(i + 1 < list.length ? { t: 'u', a: list[i], b: list[i + 1] } : list[i]); list = n; }
  sol.rx = list[0] || null;
  return sol;
}

// ---------------- SVG ----------------
// Reads <path>, <polygon>, <polyline>, <rect>, <circle>, <ellipse> (with transforms) into rings, y up.
export function svgRings(text) {
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
  if (doc.querySelector('parsererror')) throw new Error('That file is not valid SVG.');
  const rings = [];
  const walk = (node, m) => {
    for (const el of node.children) {
      const t = (el.getAttribute('transform') || '').trim(), M = t ? mul(m, parseTransform(t)) : m, tag = el.tagName.toLowerCase();
      if (tag === 'defs' || tag === 'clippath' || tag === 'mask' || tag === 'style') continue;
      if (el.getAttribute('fill') === 'none' && tag !== 'g') continue;
      let rs = [];
      if (tag === 'path') rs = pathRings(el.getAttribute('d') || '');
      else if (tag === 'polygon' || tag === 'polyline') { const n = (el.getAttribute('points') || '').trim().split(/[\s,]+/).map(Number); const r = []; for (let i = 0; i + 1 < n.length; i += 2) r.push([n[i], n[i + 1]]); rs = [r]; }
      else if (tag === 'rect') { const x = +el.getAttribute('x') || 0, y = +el.getAttribute('y') || 0, w = +el.getAttribute('width'), h = +el.getAttribute('height'); rs = [[[x, y], [x + w, y], [x + w, y + h], [x, y + h]]]; }
      else if (tag === 'circle' || tag === 'ellipse') { const cx = +el.getAttribute('cx') || 0, cy = +el.getAttribute('cy') || 0, rx = +(el.getAttribute('r') || el.getAttribute('rx')), ry = +(el.getAttribute('r') || el.getAttribute('ry')); const r = []; for (let i = 0; i < 48; i++) { const a = i / 48 * Math.PI * 2; r.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]); } rs = [r]; }
      for (const r of rs) if (r.length >= 3) rings.push(r.map(p => apply(M, p)));
      if (el.children.length) walk(el, M);
    }
  };
  walk(doc.documentElement, [1, 0, 0, 1, 0, 0]);
  if (!rings.length) throw new Error('No filled shapes found in the SVG (outlines-only drawings need converting to filled paths).');
  return rings.map(r => r.map(([x, y]) => [x, -y]));   // SVG y points down
}
const mul = (a, b) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
const apply = (m, [x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
function parseTransform(t) {
  let m = [1, 0, 0, 1, 0, 0];
  for (const [, fn, args] of t.matchAll(/(\w+)\s*\(([^)]*)\)/g)) {
    const a = args.trim().split(/[\s,]+/).map(Number);
    if (fn === 'matrix') m = mul(m, a);
    else if (fn === 'translate') m = mul(m, [1, 0, 0, 1, a[0] || 0, a[1] || 0]);
    else if (fn === 'scale') m = mul(m, [a[0], 0, 0, a[1] ?? a[0], 0, 0]);
    else if (fn === 'rotate') { const r = a[0] * Math.PI / 180, c = Math.cos(r), s = Math.sin(r); const R = [c, s, -s, c, 0, 0]; m = a.length > 2 ? mul(mul(mul(m, [1, 0, 0, 1, a[1], a[2]]), R), [1, 0, 0, 1, -a[1], -a[2]]) : mul(m, R); }
  }
  return m;
}
// Path data → rings, curves flattened into short lines.
export function pathRings(d) {
  const toks = d.match(/[a-zA-Z]|-?(?:\d*\.\d+|\d+\.?)(?:e[-+]?\d+)?/g) || [];
  const rings = []; let ring = null, x = 0, y = 0, sx = 0, sy = 0, cmd = '', lc = null, i = 0;
  const num = () => +toks[i++], more = () => i < toks.length && !/[a-zA-Z]/.test(toks[i]);
  const line = (nx, ny) => { ring.push([nx, ny]); x = nx; y = ny; };
  const cubic = (x1, y1, x2, y2, ex, ey) => { const n = 12; for (let k = 1; k <= n; k++) { const t = k / n, u = 1 - t; line(u * u * u * x + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * ex, u * u * u * y + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * ey); } };
  while (i < toks.length) {
    if (/[a-zA-Z]/.test(toks[i])) cmd = toks[i++];
    const rel = cmd === cmd.toLowerCase(), C = cmd.toUpperCase(), ox = rel ? x : 0, oy = rel ? y : 0;
    if (C === 'M') { if (ring && ring.length > 2) rings.push(ring); const nx = num() + ox, ny = num() + oy; ring = [[nx, ny]]; x = sx = nx; y = sy = ny; cmd = rel ? 'l' : 'L'; lc = null; continue; }
    if (!ring) ring = [[x, y]];
    if (C === 'Z') { if (ring.length > 2) rings.push(ring); ring = null; x = sx; y = sy; lc = null; continue; }
    if (C === 'L') { line(num() + ox, num() + oy); lc = null; }
    else if (C === 'H') { line(num() + ox, y); lc = null; }
    else if (C === 'V') { line(x, num() + oy); lc = null; }
    else if (C === 'C') { const a = [num() + ox, num() + oy, num() + ox, num() + oy, num() + ox, num() + oy]; cubic(...a); lc = [a[2], a[3]]; }
    else if (C === 'S') { const r1 = lc ? [2 * x - lc[0], 2 * y - lc[1]] : [x, y], a = [num() + ox, num() + oy, num() + ox, num() + oy]; cubic(r1[0], r1[1], ...a); lc = [a[0], a[1]]; }
    else if (C === 'Q' || C === 'T') {
      const q = C === 'Q' ? [num() + ox, num() + oy] : (lc ? [2 * x - lc[0], 2 * y - lc[1]] : [x, y]), e = [num() + ox, num() + oy];
      cubic(x + 2 / 3 * (q[0] - x), y + 2 / 3 * (q[1] - y), e[0] + 2 / 3 * (q[0] - e[0]), e[1] + 2 / 3 * (q[1] - e[1]), e[0], e[1]); lc = q;
    } else if (C === 'A') { num(); num(); num(); num(); num(); line(num() + ox, num() + oy); lc = null; }   // arcs: straight line (rare in logos)
    else { i++; }
    if (!more() && i < toks.length && !/[a-zA-Z]/.test(toks[i])) i++;
  }
  if (ring && ring.length > 2) rings.push(ring);
  return rings;
}
