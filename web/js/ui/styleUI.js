// "Style a part": put a theme (panel lines, plates, rivets, knurling, traces...) on any part.
// In the demo you try themes on sample parts; in Fusion the TOOLKIT → Style a part command sends the
// faces you picked here, this page works out the decoration, and the add-in builds it as real bodies.
import * as M from '../core/mat.js';
import { box, cyl } from '../core/shapes.js';
import { unionAll, Solid } from '../core/csg.js';
import { decorateFaces } from '../tools/decor.js';
import { packRecipes } from '../core/recipe.js';
import { stl } from '../core/export.js';
import { saveFile } from '../bridge.js';
import { fmt } from '../core/expr.js';

const circ = (cx, cy, r, n = 24) => Array.from({ length: n }, (_, i) => [cx + r * Math.cos(i / n * 2 * Math.PI), cy + r * Math.sin(i / n * 2 * Math.PI)]);
const rect = (u0, v0, u1, v1) => [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
const holesAt = (pts, r) => pts.map(([x, y]) => circ(x, y, r));

// Sample parts: a solid plus the faces that get styled (same format the Fusion add-in sends).
export const SAMPLES = {
  plate: { label: 'Mounting plate', make() {
    const H = [[-34, -19], [34, -19], [34, 19], [-34, 19]];
    const solid = box(-40, -25, 0, 40, 25, 6).subtract(unionAll(H.map(([x, y]) => cyl(x, y, -1, 7, 2.2, 20))));
    return { solid, faces: [
      { id: 'top', type: 'plane', o: [0, 0, 6], u: [1, 0, 0], n: [0, 0, 1], outer: rect(-40, -25, 40, 25), holes: holesAt(H, 2.2) },
      { id: 'front', type: 'plane', o: [0, -25, 0], u: [1, 0, 0], n: [0, -1, 0], outer: rect(-40, 0, 40, 6), holes: [] }] };
  } },
  bracket: { label: 'L-bracket', make() {
    const hb = [[-18, 26], [18, 26]], hu = [[-18, 26], [18, 26]];
    let solid = box(-30, 0, 0, 30, 40, 5).union(box(-30, 0, 0, 30, 5, 40));
    solid = solid.subtract(unionAll([...hb.map(([x, y]) => cyl(x, y, -1, 6, 2.2, 20)), ...hu.map(([x, z]) => cyl(x, z, -6, 1, 2.2, 20).transform(([a, b, c]) => [a, -c, b]))]));
    return { solid, faces: [
      { id: 'base', type: 'plane', o: [0, 0, 5], u: [1, 0, 0], n: [0, 0, 1], outer: rect(-30, 5, 30, 40), holes: holesAt(hb, 2.2) },
      { id: 'upright', type: 'plane', o: [0, 5, 0], u: [-1, 0, 0], n: [0, 1, 0], outer: rect(-30, 5, 30, 40), holes: holesAt(hu.map(([x, z]) => [-x, z]), 2.2) },
      { id: 'back', type: 'plane', o: [0, 0, 0], u: [1, 0, 0], n: [0, -1, 0], outer: rect(-30, 0, 30, 40), holes: holesAt(hu, 2.2) }] };
  } },
  box: { label: 'Box', make() {
    const solid = box(-30, -20, 0, 30, 20, 30);
    return { solid, faces: [
      { id: 'top', type: 'plane', o: [0, 0, 30], u: [1, 0, 0], n: [0, 0, 1], outer: rect(-30, -20, 30, 20), holes: [] },
      { id: 'front', type: 'plane', o: [0, -20, 0], u: [1, 0, 0], n: [0, -1, 0], outer: rect(-30, 0, 30, 30), holes: [] },
      { id: 'right', type: 'plane', o: [30, 0, 0], u: [0, 1, 0], n: [1, 0, 0], outer: rect(-20, 0, 20, 30), holes: [] },
      { id: 'left', type: 'plane', o: [-30, 0, 0], u: [0, -1, 0], n: [-1, 0, 0], outer: rect(-20, 0, 20, 30), holes: [] },
      { id: 'back', type: 'plane', o: [0, 20, 0], u: [-1, 0, 0], n: [0, 1, 0], outer: rect(-30, 0, 30, 30), holes: [] }] };
  } },
  grip: { label: 'Round grip', make() {
    const solid = cyl(0, 0, 0, 70, 14, 64);
    return { solid, faces: [
      { id: 'round', type: 'cyl', o: [0, 0, 0], axis: [0, 0, 1], e1: [1, 0, 0], r: 14, a0: 0, a1: 2 * Math.PI, h0: 0, h1: 70, holes: [] },
      { id: 'end', type: 'plane', o: [0, 0, 70], u: [1, 0, 0], n: [0, 0, 1], outer: circ(0, 0, 14, 48), holes: [] }] };
  } },
  arm: { label: 'Drone arm', make() {
    const H = [[52, 0], [44, -4.5], [44, 4.5], [-52, 0]];
    const solid = box(-60, -8, 0, 60, 8, 6).subtract(unionAll(H.map(([x, y]) => cyl(x, y, -1, 7, 1.7, 16))));
    return { solid, faces: [
      { id: 'top', type: 'plane', o: [0, 0, 6], u: [1, 0, 0], n: [0, 0, 1], outer: rect(-60, -8, 60, 8), holes: holesAt(H, 1.7) },
      { id: 'side1', type: 'plane', o: [0, -8, 0], u: [1, 0, 0], n: [0, -1, 0], outer: rect(-60, 0, 60, 6), holes: [] },
      { id: 'side2', type: 'plane', o: [0, 8, 0], u: [-1, 0, 0], n: [0, 1, 0], outer: rect(-60, 0, 60, 6), holes: [] }] };
  } },
};

export const STYLE_DEFAULTS = { theme: 'scifi', intensity: 0.5, seed: 1, depth: 0.6, margin: 2, mode: 'both', scale: 1 };

// Work out the decoration for faces sent by the Fusion add-in; returns recipes it can build.
export function styleForFusion(req, tune) {
  const t0 = performance.now();
  const r = decorateFaces(req.faces || [], tune, { ...STYLE_DEFAULTS, ...(req.style || {}) });
  const pk = packRecipes([...r.add.map(s => s.rx), ...r.cut.map(s => s.rx)]);
  return { nodes: pk.nodes, add: pk.roots.slice(0, r.add.length), cut: pk.roots.slice(r.add.length), count: r.count, skipped: r.skipped, ms: Math.round(performance.now() - t0) };
}

export function createStyleUI(api) {
  const { ren, el, field, tune, toast } = api;
  const S = { on: false, sample: 'plate', ...STYLE_DEFAULTS, solid: null, mesh: null, ver: 0, busy: false, stats: null, timer: 0 };
  let base = null;

  function build() {
    clearTimeout(S.timer); S.busy = true; api.refreshPanel();
    S.timer = setTimeout(() => {
      const t0 = performance.now();
      try {
        base = SAMPLES[S.sample].make();
        const r = decorateFaces(base.faces, tune, S);
        // The view draws the part, the raised pieces and the cut pieces as they are (the cuts are shown
        // cut away by the renderer), so even thousands of details show at once. The exact solid is only
        // worked out for the STL download.
        for (const k of ['st:', 'sa:', 'sc:']) ren.drop(k + S.ver);
        S.ver++; S.r = r; S.solid = null;
        S.mesh = toMesh(base.solid); S.addMesh = r.add.length ? toMesh(merge(r.add), true) : null; S.cutMesh = r.cut.length ? toMesh(merge(r.cut), true) : null;
        S.stats = { count: r.count, skipped: r.skipped, ms: Math.round(performance.now() - t0) };
      } catch (e) { S.stats = { err: e.message }; console.error(e); }
      S.busy = false; api.refreshPanel(); api.redraw();
    }, 30);
  }
  function open() { S.on = true; build(); api.fit?.(); }
  function close() { S.on = false; api.refreshPanel(); api.redraw(); api.fit?.(); }
  function items() {
    if (!S.on || !S.mesh) return [];
    const out = [{ g: ren.upload('st:' + S.ver, S.mesh), M: M.ident(), alpha: 1, edges: true, edgeColor: [0.05, 0.06, 0.07, 0.45] }];
    if (S.addMesh) out.push({ g: ren.upload('sa:' + S.ver, S.addMesh), M: M.ident(), alpha: 1, edges: true, edgeColor: [0.05, 0.06, 0.07, 0.35] });
    if (S.cutMesh) out.push({ g: ren.upload('sc:' + S.ver, S.cutMesh), M: M.ident(), cutter: true, noShadow: true });
    return out;
  }
  function box3() {
    if (!S.on || !S.mesh) return null;
    const p = S.mesh.pos, min = [1e9, 1e9, 1e9], max = [-1e9, -1e9, -1e9];
    for (let i = 0; i < p.length; i += 3) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], p[i + k]); max[k] = Math.max(max[k], p[i + k]); }
    return { min, max };
  }
  const set = patch => { Object.assign(S, patch); build(); };

  function panel() {
    const themes = tune.themes?.themes || {}, wrap = el('div', { class: 'sec' });
    if (api.fusion) wrap.append(el('p', { class: 'note' }, 'To style your own parts, use TOOLKIT → Style a part in Fusion. Here you can try the themes on sample parts first.'));
    else wrap.append(el('p', { class: 'note' }, 'Try the themes on sample parts. In Fusion, TOOLKIT → Style a part does the same on any part you pick.'));
    wrap.append(field({ label: 'Sample part', type: 'select', options: Object.entries(SAMPLES).map(([k, v]) => [k, v.label]) }, S.sample, {}, v => set({ sample: v })));
    wrap.append(el('h3', {}, 'Theme'), el('div', { class: 'themeGrid' }, ...Object.entries(themes).map(([k, t]) =>
      el('button', { class: 'themeCard' + (S.theme === k ? ' on' : ''), onclick: () => set({ theme: k }) }, el('b', {}, t.label), el('span', {}, t.blurb || '')))));
    const slider = (label, key, min, max, step, show) => {
      const out = el('span', { class: 'val' }, show(S[key]));
      const r = el('input', { type: 'range', min, max, step, value: S[key], 'aria-label': label });
      r.oninput = () => { out.textContent = show(+r.value); }; r.onchange = () => set({ [key]: +r.value });
      return el('div', { class: 'f' }, el('label', {}, label), r, out);
    };
    wrap.append(el('h3', {}, 'Settings'),
      slider('Intensity', 'intensity', 0, 1, 0.05, v => Math.round(v * 100) + '%'),
      slider('Detail size', 'scale', 0.5, 2, 0.05, v => fmt(v, 2) + '×'),
      slider('Depth', 'depth', 0.2, 1.5, 0.05, v => fmt(v, 2) + ' mm'),
      slider('Edge margin', 'margin', 0.5, 6, 0.5, v => fmt(v, 1) + ' mm'),
      el('div', { class: 'seg', role: 'group', 'aria-label': 'Raised or cut' }, ...[['both', 'Raised + cut'], ['cut', 'Cut only'], ['raised', 'Raised only']].map(([k, t]) =>
        el('button', { class: S.mode === k ? 'on' : '', onclick: () => set({ mode: k }) }, t))),
      el('div', { class: 'btns two' }, el('button', { class: 'b', title: 'A different random layout', onclick: () => set({ seed: S.seed + 1 }) }, 'Shuffle'),
        el('button', { class: 'b', disabled: S.busy || !S.r, onclick: download }, api.fusion ? 'Save STL' : 'Download STL')));
    if (S.busy) wrap.append(el('p', { class: 'note' }, 'Building…'));
    else if (S.stats?.err) wrap.append(el('p', { class: 'err' }, S.stats.err));
    else if (S.stats) wrap.append(el('p', { class: 'note' }, `${S.stats.count} details${S.stats.skipped ? `, ${S.stats.skipped} left out near edges and holes` : ''} · ${S.stats.ms} ms`));
    wrap.append(el('button', { class: 'b pri', onclick: close }, 'Done'));
    return wrap;
  }
  async function download() {
    if (!S.r) return;
    const name = `${S.sample}-${S.theme}.stl`, n = S.r.add.length + S.r.cut.length;
    toast(n > 300 ? `Working out the exact shape: ${n} details is a lot for the browser, so this can take a minute.` : 'Working out the exact shape…');
    await new Promise(r => setTimeout(r, 60));
    if (!S.solid) { let s = base.solid; if (S.r.add.length) s = s.union(unionAll(S.r.add)); if (S.r.cut.length) s = s.subtract(unionAll(S.r.cut)); S.solid = s; }
    await saveFile(name, stl(S.solid.triangles(), name), toast);
  }
  return { open, close, items, box: box3, panel, get on() { return S.on; } };
}

// One solid holding many separate pieces (no boolean needed, just their faces together).
function merge(list) { const polys = []; for (const x of list) polys.push(...x.polys); return new Solid(polys); }
function toMesh(solid) {
  const tris = solid.triangles(), n = tris.length, pos = new Float32Array(n * 9), nrm = new Float32Array(n * 9), col = new Float32Array(n * 9);
  const c = [0.78, 0.79, 0.8];
  tris.forEach((tr, i) => { for (let v = 0; v < 3; v++) { pos.set(tr.t[v], i * 9 + v * 3); nrm.set(tr.n, i * 9 + v * 3); col.set(c, i * 9 + v * 3); } });
  const idx = new Uint32Array(n * 3); for (let i = 0; i < n * 3; i++) idx[i] = i;
  const key = v => v.map(x => Math.round(x * 200)).join(','), map = new Map(), out = [];
  for (const tr of tris) for (let e = 0; e < 3; e++) {
    const a = tr.t[e], b = tr.t[(e + 1) % 3], ka = key(a), kb = key(b), k = ka < kb ? ka + '|' + kb : kb + '|' + ka;
    const m = map.get(k); if (m) m.n.push(tr.n); else map.set(k, { a, b, n: [tr.n] });
  }
  for (const { a, b, n: nn } of map.values()) if (nn.length === 2 && M.dot(nn[0], nn[1]) < 0.94) out.push(...a, ...b);
  return { pos, nrm, col, idx, lines: new Float32Array(out) };
}
