// Solid booleans (union / subtract / intersect) using BSP trees.
// Based on the approach of Evan Wallace's csg.js (MIT licence), rewritten for this toolkit.
// Polygons are convex lists of [x,y,z] points, counter-clockwise when seen from outside.
const EPS = 1e-5;
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

class Plane {
  constructor(n, w) { this.n = n; this.w = w; }
  static from(a, b, c) {
    const n = cross(sub(b, a), sub(c, a)), l = Math.hypot(...n);
    if (l < 1e-12) return null;
    const u = [n[0] / l, n[1] / l, n[2] / l];
    return new Plane(u, dot(u, a));
  }
  flip() { this.n = [-this.n[0], -this.n[1], -this.n[2]]; this.w = -this.w; }
  split(p, cf, cb, f, b) {
    let type = 0; const types = [];
    for (const v of p.v) { const t = dot(this.n, v) - this.w, k = t < -EPS ? 2 : t > EPS ? 1 : 0; type |= k; types.push(k); }
    if (type === 0) (dot(this.n, p.plane.n) > 0 ? cf : cb).push(p);
    else if (type === 1) f.push(p);
    else if (type === 2) b.push(p);
    else {
      const fv = [], bv = [];
      for (let i = 0; i < p.v.length; i++) {
        const j = (i + 1) % p.v.length, ti = types[i], tj = types[j], vi = p.v[i], vj = p.v[j];
        if (ti !== 2) fv.push(vi);
        if (ti !== 1) bv.push(vi);
        if ((ti | tj) === 3) { const t = (this.w - dot(this.n, vi)) / dot(this.n, sub(vj, vi)); const v = lerp(vi, vj, t); fv.push(v); bv.push(v); }
      }
      // each piece gets its own copy of the plane: flipping one piece must not flip its sibling
      if (fv.length >= 3) f.push(new Poly(fv, p.tag, new Plane([...p.plane.n], p.plane.w)));
      if (bv.length >= 3) b.push(new Poly(bv, p.tag, new Plane([...p.plane.n], p.plane.w)));
    }
  }
}
export class Poly {
  constructor(v, tag, plane) { this.v = v; this.tag = tag; this.plane = plane || Plane.from(v[0], v[1], v[2]) || polyPlane(v); }
  clone() { return new Poly(this.v.map(x => [...x]), this.tag, new Plane([...this.plane.n], this.plane.w)); }
  flip() { this.v.reverse(); this.plane.flip(); }
}
function polyPlane(v) { // Newell's method for nearly-degenerate first triangles
  const n = [0, 0, 0];
  for (let i = 0; i < v.length; i++) { const a = v[i], b = v[(i + 1) % v.length]; n[0] += (a[1] - b[1]) * (a[2] + b[2]); n[1] += (a[2] - b[2]) * (a[0] + b[0]); n[2] += (a[0] - b[0]) * (a[1] + b[1]); }
  const l = Math.hypot(...n) || 1, u = [n[0] / l, n[1] / l, n[2] / l];
  return new Plane(u, dot(u, v[0]));
}
class Node {
  constructor(polys) { this.plane = null; this.front = null; this.back = null; this.polys = []; if (polys) this.build(polys); }
  invert() {
    for (const p of this.polys) p.flip();
    this.plane && this.plane.flip();
    this.front && this.front.invert(); this.back && this.back.invert();
    [this.front, this.back] = [this.back, this.front];
  }
  clip(polys) {
    if (!this.plane) return polys.slice();
    let f = [], b = [];
    for (const p of polys) this.plane.split(p, f, b, f, b);
    if (this.front) f = this.front.clip(f);
    b = this.back ? this.back.clip(b) : [];
    return f.concat(b);
  }
  clipTo(bsp) { this.polys = bsp.clip(this.polys); this.front && this.front.clipTo(bsp); this.back && this.back.clipTo(bsp); }
  all() { let out = this.polys.slice(); if (this.front) out = out.concat(this.front.all()); if (this.back) out = out.concat(this.back.all()); return out; }
  build(polys) {
    // iterative to avoid deep recursion on big inputs
    const stack = [[this, polys]];
    while (stack.length) {
      const [node, ps] = stack.pop();
      if (!ps.length) continue;
      if (!node.plane) node.plane = new Plane([...ps[0].plane.n], ps[0].plane.w);
      const f = [], b = [];
      for (const p of ps) node.plane.split(p, node.polys, node.polys, f, b);
      if (f.length) { node.front ||= new Node(); stack.push([node.front, f]); }
      if (b.length) { node.back ||= new Node(); stack.push([node.back, b]); }
    }
  }
}
// Every solid also carries a "recipe" (rx): how it was made, as primitives and booleans.
// The browser draws the polygons; the Fusion add-in replays the recipe to make real, clean B-Rep
// bodies (true cylinders and fillets instead of facets).
const withRx = (s, rx) => { s.rx = rx; return s; };
export let DEBUG_CONVEX = false;
export const setDebugConvex = v => { DEBUG_CONVEX = v; };
export class Solid {
  constructor(polys = [], rx = null) { this.polys = polys; this.rx = rx; }
  clone() { return new Solid(this.polys.map(p => p.clone()), this.rx); }
  union(o) {
    if (!this.polys.length) return o.clone(); if (!o.polys.length) return this.clone();
    const rx = { t: 'u', a: this.rx, b: o.rx };
    if (!overlap(this.bounds(), o.bounds())) return new Solid(this.clone().polys.concat(o.clone().polys), rx);
    const a = new Node(this.clone().polys), b = new Node(o.clone().polys);
    a.clipTo(b); b.clipTo(a); b.invert(); b.clipTo(a); b.invert(); a.build(b.all());
    return new Solid(a.all(), rx);
  }
  subtract(o) {
    if (!this.polys.length || !o.polys.length || !overlap(this.bounds(), o.bounds())) return this.clone();
    const a = new Node(this.clone().polys), b = new Node(o.clone().polys);
    a.invert(); a.clipTo(b); b.clipTo(a); b.invert(); b.clipTo(a); b.invert(); a.build(b.all()); a.invert();
    return new Solid(a.all(), { t: 's', a: this.rx, b: o.rx });
  }
  intersect(o) {
    if (!this.polys.length || !o.polys.length || !overlap(this.bounds(), o.bounds())) return new Solid();
    const a = new Node(this.clone().polys), b = new Node(o.clone().polys);
    a.invert(); b.clipTo(a); b.invert(); a.clipTo(b); b.clipTo(a); a.build(b.all()); a.invert();
    return new Solid(a.all(), { t: 'i', a: this.rx, b: o.rx });
  }
  bounds() {
    const min = [1e9, 1e9, 1e9], max = [-1e9, -1e9, -1e9];
    for (const p of this.polys) for (const v of p.v) for (let k = 0; k < 3; k++) { if (v[k] < min[k]) min[k] = v[k]; if (v[k] > max[k]) max[k] = v[k]; }
    return { min, max };
  }
  transform(f) { // f maps a point (always an affine map here: moves, turns, face frames)
    const o = f([0, 0, 0]), ax = f([1, 0, 0]), ay = f([0, 1, 0]), az = f([0, 0, 1]);
    const m = [ax[0] - o[0], ay[0] - o[0], az[0] - o[0], o[0], ax[1] - o[1], ay[1] - o[1], az[1] - o[1], o[1], ax[2] - o[2], ay[2] - o[2], az[2] - o[2], o[2]];
    return new Solid(this.polys.map(p => new Poly(p.v.map(f), p.tag)), this.rx && { t: 'x', m, a: this.rx });
  }
  // recipe for a convex piece, from its own faces
  asConvex() {
    const seen = new Set(), planes = [];
    for (const p of this.polys) { if (Math.hypot(...p.plane.n) < 0.5) continue; const k = p.plane.n.map(v => v.toFixed(5)).join(',') + ',' + p.plane.w.toFixed(4); if (!seen.has(k)) { seen.add(k); planes.push([...p.plane.n, p.plane.w]); } }   // (degenerate slivers have no direction)
    const b = this.bounds();
    if (DEBUG_CONVEX) for (const p of this.polys) for (const v of p.v) for (const q of planes) if (q[0] * v[0] + q[1] * v[1] + q[2] * v[2] - q[3] > 1e-4) { console.warn('recipe: piece is not convex', b); break; }
    return withRx(this, { t: 'cvx', planes, min: b.min, max: b.max });
  }
  // Triangles: [[a,b,c], ...] plus the polygon's tag
  triangles() {
    const out = [];
    for (const p of this.polys) for (let i = 1; i < p.v.length - 1; i++) out.push({ t: [p.v[0], p.v[i], p.v[i + 1]], n: p.plane.n, tag: p.tag });
    return out;
  }
}
function overlap(a, b) { for (let k = 0; k < 3; k++) if (a.max[k] < b.min[k] - 1e-6 || b.max[k] < a.min[k] - 1e-6) return false; return true; }
export const unionAll = list => {
  // pairwise reduce keeps trees small
  let l = list.filter(s => s && s.polys.length);
  if (!l.length) return new Solid();
  while (l.length > 1) { const n = []; for (let i = 0; i < l.length; i += 2) n.push(i + 1 < l.length ? l[i].union(l[i + 1]) : l[i]); l = n; }
  return l[0];
};
export const subtractAll = (base, cutters) => { const c = unionAll(cutters); return c.polys.length ? base.subtract(c) : base; };
