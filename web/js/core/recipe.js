// Turns solids' recipes into a compact JSON list the Fusion add-in replays.
// Shared pieces (the same cutter used on base and lid) are sent once and referred to by number.
export function packRecipes(roots) {
  const ids = new Map(), nodes = [];
  const visit = rx => {
    if (!rx) return -1;
    if (ids.has(rx)) return ids.get(rx);
    let n;
    switch (rx.t) {
      case 'u': case 's': case 'i': {
        const a = visit(rx.a), b = visit(rx.b);
        if (rx.t === 'u') { if (a < 0) return b; if (b < 0) return a; }
        if (rx.t === 's' && (a < 0 || b < 0)) return a;
        if (rx.t === 'i' && (a < 0 || b < 0)) return -1;
        n = { t: rx.t, a, b }; break;
      }
      case 'x': { const a = visit(rx.a); if (a < 0) return -1; n = { t: 'x', m: rx.m.map(r6), a }; break; }
      case 'cvx': n = { t: 'cvx', planes: rx.planes.map(p => p.map(r6)), min: rx.min.map(r4), max: rx.max.map(r4) }; break;
      case 'cvx3': n = { t: 'cvx3', pts: rx.pts.map(p => [r4(p[0]), r4(p[1])]), z0: r4(rx.z0), z1: r4(rx.z1) }; break;
      case 'cyl': n = { t: 'cyl', c: rx.c.map(r4), r: r4(rx.r), z0: r4(rx.z0), z1: r4(rx.z1) }; break;
      case 'rr': n = { t: 'rr', x0: r4(rx.x0), y0: r4(rx.y0), x1: r4(rx.x1), y1: r4(rx.y1), r: r4(rx.r), seg: rx.seg, z0: r4(rx.z0), z1: r4(rx.z1) }; break;
      default: return -1;
    }
    const id = nodes.length; nodes.push(n); ids.set(rx, id); return id;
  };
  const out = roots.map(r => visit(r));
  return { nodes, roots: out };
}
const r4 = v => Math.round(v * 1e4) / 1e4, r6 = v => Math.round(v * 1e6) / 1e6;
