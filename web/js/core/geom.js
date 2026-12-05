// Turns a library board into triangle meshes (in the board's own coordinates).
// Each mesh: positions, normals, colours, triangle indices, edge lines.
export class MeshBuilder {
  constructor() { this.p = []; this.n = []; this.c = []; this.i = []; this.l = []; }
  get count() { return this.p.length / 3; }
  quad(a, b, c, d, nrm, col) {
    const s = this.count;
    for (const v of [a, b, c, d]) { this.p.push(...v); this.n.push(...nrm); this.c.push(...col); }
    this.i.push(s, s + 1, s + 2, s, s + 2, s + 3);
  }
  box(x0, y0, z0, x1, y1, z1, color, edges = true) {
    const col = rgb(color);
    const P = (x, y, z) => [x ? x1 : x0, y ? y1 : y0, z ? z1 : z0];
    this.quad(P(0,0,0), P(0,1,0), P(1,1,0), P(1,0,0), [0, 0, -1], col);
    this.quad(P(0,0,1), P(1,0,1), P(1,1,1), P(0,1,1), [0, 0, 1], col);
    this.quad(P(0,0,0), P(1,0,0), P(1,0,1), P(0,0,1), [0, -1, 0], col);
    this.quad(P(0,1,0), P(0,1,1), P(1,1,1), P(1,1,0), [0, 1, 0], col);
    this.quad(P(0,0,0), P(0,0,1), P(0,1,1), P(0,1,0), [-1, 0, 0], col);
    this.quad(P(1,0,0), P(1,1,0), P(1,1,1), P(1,0,1), [1, 0, 0], col);
    if (edges) for (const [a, b] of [[0,1],[1,3],[3,2],[2,0],[4,5],[5,7],[7,6],[6,4],[0,4],[1,5],[2,6],[3,7]]) {
      const pa = P(a & 1, a >> 1 & 1, a >> 2 & 1), pb = P(b & 1, b >> 1 & 1, b >> 2 & 1);
      this.l.push(...pa, ...pb);
    }
  }
  cyl(cx, cy, z0, z1, r, color, seg = 24, edges = true) {
    const col = rgb(color), s = this.count, ring = [];
    for (let k = 0; k <= seg; k++) { const a = k / seg * Math.PI * 2; ring.push([Math.cos(a), Math.sin(a)]); }
    for (let k = 0; k <= seg; k++) {
      const [c, sn] = ring[k];
      this.p.push(cx + c * r, cy + sn * r, z0, cx + c * r, cy + sn * r, z1);
      this.n.push(c, sn, 0, c, sn, 0); this.c.push(...col, ...col);
    }
    for (let k = 0; k < seg; k++) { const a = s + k * 2; this.i.push(a, a + 2, a + 3, a, a + 3, a + 1); }
    for (const [z, nz] of [[z0, -1], [z1, 1]]) {
      const c0 = this.count; this.p.push(cx, cy, z); this.n.push(0, 0, nz); this.c.push(...col);
      for (let k = 0; k <= seg; k++) { this.p.push(cx + ring[k][0] * r, cy + ring[k][1] * r, z); this.n.push(0, 0, nz); this.c.push(...col); }
      for (let k = 0; k < seg; k++) nz > 0 ? this.i.push(c0, c0 + 1 + k, c0 + 2 + k) : this.i.push(c0, c0 + 2 + k, c0 + 1 + k);
      if (edges) for (let k = 0; k < seg; k++) this.l.push(cx + ring[k][0] * r, cy + ring[k][1] * r, z, cx + ring[k + 1][0] * r, cy + ring[k + 1][1] * r, z);
    }
  }
  done() {
    return { pos: new Float32Array(this.p), nrm: new Float32Array(this.n), col: new Float32Array(this.c),
      idx: this.count > 65535 ? new Uint32Array(this.i) : new Uint16Array(this.i), lines: new Float32Array(this.l) };
  }
}

export function rgb(hex) {
  const h = (hex || '#888888').replace('#', '');
  return [parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4, 6), 16) / 255];
}

// The board itself: PCB, holes, parts, screen, ports, pin headers.
export function boardMesh(b, ports) {
  const m = new MeshBuilder(), t = b.pcb.t, w = b.pcb.w, l = b.pcb.l;
  m.box(0, 0, 0, w, l, t, b.pcb.color || '#1f5f3a');
  for (const h of b.holes) {
    m.cyl(h.x, h.y, -0.03, t + 0.03, h.d / 2 + 0.7, '#c9a74a', 20, false);
    m.cyl(h.x, h.y, -0.06, t + 0.06, h.d / 2, '#08090a', 20, true);
  }
  for (const p of b.parts) {
    const z0 = p.side === 'bottom' ? -p.h : t, z1 = p.side === 'bottom' ? 0 : t + p.h;
    if (p.shape === 'cyl') m.cyl(p.x, p.y, z0, z1, (p.d || p.w) / 2, p.color || '#666');
    else m.box(p.x, p.y, z0, p.x + p.w, p.y + p.l, z1, p.color || '#666');
  }
  if (b.screen) {
    const o = b.screen.outline, a = b.screen.active;
    m.box(o.x, o.y, t, o.x + o.w, o.y + o.l, t + o.h, '#0b0c0e');
    if (a) m.box(a.x, a.y, t + o.h, a.x + a.w, a.y + a.l, t + o.h + 0.05, '#18243a', true);
  }
  for (const p of b.ports) {
    const s = ports[p.type]; if (!s) continue;
    const z0 = p.side === 'bottom' ? -s.h : t, z1 = p.side === 'bottom' ? 0 : t + s.h;
    const col = p.type.startsWith('jst') ? '#efeee8' : '#c7cad0', o = s.overhang || 0, hw = s.w / 2;
    if (p.edge === 'y-') m.box(p.at - hw, -o, z0, p.at + hw, s.depth - o, z1, col);
    else if (p.edge === 'y+') m.box(p.at - hw, l - s.depth + o, z0, p.at + hw, l + o, z1, col);
    else if (p.edge === 'x-') m.box(-o, p.at - hw, z0, s.depth - o, p.at + hw, z1, col);
    else m.box(w - s.depth + o, p.at - hw, z0, w + o, p.at + hw, z1, col);
  }
  for (const h of b.headers) {
    const len = h.pins * h.pitch, bot = h.side === 'bottom';
    const [x0, y0] = h.axis === 'y' ? [h.x - 1.27, h.y - h.pitch / 2] : [h.x - h.pitch / 2, h.y - 1.27];
    const [x1, y1] = h.axis === 'y' ? [h.x + 1.27, y0 + len] : [x0 + len, h.y + 1.27];
    m.box(x0, y0, bot ? -2.5 : t, x1, y1, bot ? 0 : t + 2.5, '#151515');
    for (let k = 0; k < h.pins; k++) {
      const px = h.axis === 'y' ? h.x : h.x + k * h.pitch, py = h.axis === 'y' ? h.y + k * h.pitch : h.y;
      m.box(px - 0.32, py - 0.32, bot ? -h.h : t + 1, px + 0.32, py + 0.32, bot ? -2.5 : t + h.h, '#d6b14a', false);
    }
  }
  return m.done();
}

export const KEEP_COLORS = { antenna: '#e8a33d', radar: '#e8251a', camera: '#3d8ce8', sensor: '#2fae73', heat: '#e8603d' };
export function keepoutMesh(b) {
  const m = new MeshBuilder(), t = b.pcb.t;
  for (const k of b.keepouts) {
    const r = k.reach || 10, col = KEEP_COLORS[k.kind] || '#e8251a';
    if (k.dir === 'top' || k.dir === 'both') m.box(k.x, k.y, t + 0.1, k.x + k.w, k.y + k.l, t + r, col);
    if (k.dir === 'bottom' || k.dir === 'both') m.box(k.x, k.y, -r, k.x + k.w, k.y + k.l, -0.1, col);
  }
  return m.count ? m.done() : null;
}
