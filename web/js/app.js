// Enclosure Toolkit demo, step 1: board library, placing boards in 3D, snapping, rules,
// section view, X-ray, measure, parameters and a Fusion-style history timeline.
import * as M from './core/mat.js';
import { loadLibrary } from './core/library.js';
import { Doc, OPS, FIELDS, place } from './core/doc.js';
import { evalExpr, tryExpr, fmt } from './core/expr.js';
import { boardMesh, keepoutMesh } from './core/geom.js';
import { Renderer } from './view/renderer.js';
import { Camera } from './view/camera.js';
import { el, field } from './ui/forms.js';
import { createEnclosureUI } from './ui/enclosureUI.js';
import { pack } from './tools/pack.js';
import { createAddBoardUI } from './ui/addBoardUI.js';
import { prepare } from './core/library.js';
import { fusion, store } from './bridge.js';

const $ = id => document.getElementById(id);
const cv = $('cv'), view = $('view');
const ACC = [0.91, 0.145, 0.1];
const ICONS = {
  plus: 'M12 5v14M5 12h14', move: 'M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3', rot: 'M20 12a8 8 0 11-3-6.2M20 4v5h-5',
  text: 'M5 6h14M12 6v13', trash: 'M5 7h14M10 11v6M14 11v6M7 7l1 13h8l1-13M9 7V4h6v3', link: 'M10 14a4 4 0 006 0l3-3a4 4 0 00-6-6l-1 1M14 10a4 4 0 00-6 0l-3 3a4 4 0 006 6l1-1',
  unlink: 'M9 15l6-6M4 4l16 16', edit: 'M4 20h4L19 9l-4-4L4 16zM13 7l4 4', eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 100 6 3 3 0 000-6', x: 'M6 6l12 12M18 6L6 18', flag: 'M5 21V4M5 4h11l-2 4 2 4H5',
  case: 'M3 9l9-4 9 4v8l-9 4-9-4zM3 9l9 4 9-4M12 13v8', grid: 'M4 4h7v7H4zM13 4h7v4h-7zM13 10h7v10h-7zM4 13h7v7H4z', swap: 'M4 8h14l-3-3M20 16H6l3 3',
};
const icon = n => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.innerHTML = `<path d="${ICONS[n] || ''}"/>`; return s; };

let lib, doc, ren, enc, tune, adder, cam = new Camera();
const ui = { sel: [], hover: null, tool: 'select', xray: false, keep: true, section: { on: false, axis: 'z', off: 0, flip: false },
  encPanel: false, measures: [], mFirst: null, mHover: null, drag: null, guides: [], step: -1, dirty: true };

// ---------------- start ----------------
(async function start() {
  try { ren = new Renderer(cv); }
  catch (e) { view.append(el('div', { class: 'empty' }, el('div', {}, el('b', {}, '3D view could not start'), e.message))); return; }
  lib = await loadLibrary(new URL('library/', location.href).href).catch(e => ({ boards: {}, order: [], ports: {}, problems: [e.message] }));
  tune = await fetch(new URL('settings/enclosure.json', location.href)).then(r => r.json());
  tune.cables = await fetch(new URL('settings/cables.json', location.href)).then(r => r.json()).catch(() => null);
  tune.controls = await fetch(new URL('settings/controls.json', location.href)).then(r => r.json()).catch(() => null);
  tune.icons = await fetch(new URL('settings/icons.json', location.href)).then(r => r.json()).catch(() => null);
  tune.themes = await fetch(new URL('settings/themes.json', location.href)).then(r => r.json()).catch(() => null);
  tune.rasterText = rasterText;
  await loadUserBoards();
  layouts = await store.get('enclosure-layouts', {});
  doc = new Doc(lib);
  enc = createEnclosureUI({ doc, lib, tune, ren, el, field, redraw: () => ui.dirty = true, refreshPanel: () => renderProps(), toast, hint });
  doc.on(() => { pruneSel(); refreshAll(); enc.update(); });
  adder = createAddBoardUI({ lib, tune, el, toast, onSaved: boardSaved });
  $('bAddBoard').disabled = false; $('bAddBoard').textContent = '+ Add a board or module'; $('bAddBoard').title = 'Describe a board and let the AI fill in its numbers';
  $('bAddBoard').onclick = () => { closePanes(); adder.open(); };
  buildLibrary();
  bindTools(); bindPointer(); bindKeys();
  // Open mid-use: the DeskCYD screen and a radar beside it.
  addBoard('es3c35p-3.5in-esp32s3-display', { x: '0', y: '0' });
  addBoard('hlk-ld2450', { x: '45', y: '0' });
  doc.past = []; doc.future = [];
  cam.fit(sceneBox());
  refreshAll();
  if (lib.problems.length) toast('Library problems: ' + lib.problems.join('; '));
  new ResizeObserver(() => { ui.dirty = true; }).observe(view);
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => ui.dirty = true);
  new MutationObserver(() => ui.dirty = true).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  loop();
  // Fusion's TOOLKIT tab can ask the page to open a panel (palette.sendInfoToHTML), or say so in the address
  const goto = where => { if (where === 'add') adder.open(); else if (where === 'enclosure' && !ui.encPanel) toggleEnc(); };
  if (fusion) {
    document.documentElement.classList.add('in-fusion');
    window.fusionJavaScriptHandler = { handle(action, data) { try { if (action === 'goto') goto(data); } catch (e) { console.error(e); } return 'OK'; } };
  }
  if (location.hash) goto(location.hash.slice(1));
})();

function loop() { if (ui.dirty) { ui.dirty = false; render(); } requestAnimationFrame(loop); }
const S = () => doc.state;
const inst = uid => S().inst.get(uid);
function pruneSel() { ui.sel = ui.sel.filter(u => inst(u)); if (ui.hover && !inst(ui.hover)) ui.hover = null; }
function refreshAll() { renderProps(); renderTimeline(); $('bUndo').disabled = !doc.past.length; $('bRedo').disabled = !doc.future.length; ui.dirty = true; }
function sceneBox() {
  let min = [1e9, 1e9, 1e9], max = [-1e9, -1e9, -1e9], n = 0;
  for (const it of S().inst.values()) { n++; for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], it.box.min[k]); max[k] = Math.max(max[k], it.box.max[k]); } }
  const E = enc?.state;
  if (E?.show && E.plan && !E.plan.empty) { const o = E.plan.outer; for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], o.min[k]); max[k] = Math.max(max[k], o.max[k] + (k === 2 ? E.explode * (o.max[2] - o.min[2] + 12) : 0)); } if (E.plan.tiltM) max[2] += (o.max[1] - o.min[1]) * Math.sin(E.plan.tilt * Math.PI / 180); }
  return n ? { min, max } : null;
}
const isDark = () => { const t = document.documentElement.dataset.theme; return t ? t === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches; };
const P = () => doc.d.params;
const num = (e, fb = 0) => tryExpr(e, P(), fb).v;
const grid = () => Math.max(0.01, num('grid', 1));

// ---------------- library panel ----------------
function buildLibrary() {
  const list = $('libList'), q = $('libSearch');
  const kinds = { display: 'Displays', controller: 'Controller boards', sensor: 'Sensors', module: 'Modules', power: 'Power' };
  const draw = () => {
    const s = q.value.trim().toLowerCase();
    list.replaceChildren();
    for (const [k, label] of Object.entries(kinds)) {
      const items = lib.order.map(id => lib.boards[id]).filter(b => b.kind === k && (!s || (b.name + ' ' + b.maker + ' ' + (b.tags || []).join(' ')).toLowerCase().includes(s)));
      if (!items.length) continue;
      list.append(el('div', { class: 'grp' }, el('h3', {}, label), items.map(b => el('div', { class: 'cardWrap' }, el('button', { class: 'card', title: 'Add to the workspace', onclick: () => { addBoard(b.id); closePanes(); } },
        el('b', {}, b.name), el('span', {}, `${b.maker ? b.maker + ' · ' : ''}${fmt(b.pcb.w, 1)} × ${fmt(b.pcb.l, 1)} × ${fmt(b.box.max[2] - b.box.min[2], 1)} mm`),
        b.verified ? el('span', { class: 'tag ok' }, 'Checked against a real board') : el('span', { class: 'tag est' }, b.estimates ? `${b.estimates} estimated ${b.estimates === 1 ? 'value' : 'values'}` : 'No estimates'),
        b.user ? el('span', { class: 'tag mine' }, 'Added by you') : null),
        b.user ? el('div', { class: 'cardActs' }, el('button', { class: 'lnk', onclick: () => { closePanes(); adder.open(b); } }, 'Edit'), el('button', { class: 'lnk', onclick: () => forgetBoard(b.id) }, 'Remove')) : null))));
    }
    if (!list.children.length) list.append(el('p', { class: 'note' }, 'Nothing matches "' + q.value + '".'));
    $('libCount').textContent = lib.order.length + ' items';
  };
  q.oninput = draw; draw();
}
// Draw text with the browser's fonts into a black-and-white bitmap for the text tool to trace.
function rasterText(text, font) {
  const fam = { sans: '700 120px "Inter Tight", Arial, Helvetica, sans-serif', serif: '700 120px Georgia, "Times New Roman", serif', mono: '700 120px ui-monospace, Menlo, Consolas, monospace', stencil: '700 120px "Arial Narrow", "Roboto Condensed", Impact, sans-serif' }[font] || '700 120px Arial, sans-serif';
  const c = document.createElement('canvas'), g = c.getContext('2d', { willReadFrequently: true });
  g.font = fam; const m = g.measureText(text), cap = g.measureText('H').actualBoundingBoxAscent || 86;
  const w = Math.ceil(m.width + 20), h = Math.ceil((m.actualBoundingBoxAscent || 100) + (m.actualBoundingBoxDescent || 30) + 20);
  c.width = Math.min(w, 4000); c.height = h; g.font = fam; g.fillStyle = '#000'; g.textBaseline = 'alphabetic';
  g.fillText(text, 10, 10 + (m.actualBoundingBoxAscent || 100));
  const d = g.getImageData(0, 0, c.width, h).data, px = new Uint8Array(c.width * h);
  for (let i = 0; i < px.length; i++) px[i] = d[i * 4 + 3] > 127 ? 1 : 0;
  return { px, w: c.width, h, capPx: cap };
}
// Boards the user added: kept in this browser (demo) or in the add-in's folder (Fusion).
let layouts = {};
async function loadUserBoards() {
  const mine = await store.get('enclosure-user-boards', {});
  for (const f of Object.values(mine)) { try { useBoard(f); } catch (e) { lib.problems.push((f?.id || '?') + ': ' + e.message); } }
}
function useBoard(f) {
  const b = prepare(structuredClone(f), lib.ports); b.user = true;
  lib.boards[b.id] = b; if (!lib.order.includes(b.id)) lib.order.push(b.id);
  ren.drop('b:' + b.id); ren.drop('k:' + b.id);
}
function boardSaved(file, place) {
  useBoard(file);
  doc.rebuild(); pruneSel(); refreshAll(); enc.update(); buildLibrary();
  if (place) { addBoard(file.id); cam.fit(sceneBox()); }
}
async function forgetBoard(id) {
  const mine = await store.get('enclosure-user-boards', {});
  delete mine[id]; try { await store.set('enclosure-user-boards', mine); } catch (e) { /* nothing kept anyway */ }
  toast('Removed from your library. Reload to bring back a built-in board with the same name.');
  delete lib.boards[id]; lib.order = lib.order.filter(x => x !== id);
  doc.rebuild(); pruneSel(); refreshAll(); enc.update(); buildLibrary();
}
function addBoard(id, at = {}) {
  const b = lib.boards[id]; if (!b) return;
  const same = [...S().inst.values()].filter(i => i.board.id === id).length;
  const box = sceneBox(), gap = num('gap', 3);
  const x = at.x ?? (box ? fmt(box.max[0] + gap + b.pcb.w / 2, 1) : '0');
  const uid = doc.newUid();
  doc.addOp('add', { uid, board: id, name: b.short + (same ? ' ' + (same + 1) : ''), x, y: at.y ?? '0', z: fmt(b.clearance.bottom, 2), rz: '0', flip: false });
  ui.sel = [uid];
  refreshAll();
}

// ---------------- toolbar ----------------
function bindTools() {
  $('bUndo').onclick = () => doc.undo();
  $('bRedo').onclick = () => doc.redo();
  $('bSelect').onclick = () => setTool('select');
  $('bMeasure').onclick = () => setTool(ui.tool === 'measure' ? 'select' : 'measure');
  $('bSection').onclick = () => toggleSection();
  $('bXray').onclick = () => { ui.xray = !ui.xray; $('bXray').classList.toggle('on', ui.xray); ui.dirty = true; };
  $('bKeep').onclick = () => { ui.keep = !ui.keep; $('bKeep').classList.toggle('on', ui.keep); ui.dirty = true; };
  $('bParams').onclick = openParams;
  $('bEnc').onclick = toggleEnc;
  $('bPack').onclick = autoPack;
  $('bHelp').onclick = openHelp;
  $('bFit').onclick = () => { cam.fit(sceneBox()); ui.dirty = true; };
  document.querySelectorAll('[data-view]').forEach(b => b.onclick = () => { cam.view(b.dataset.view); cam.fit(sceneBox()); ui.dirty = true; });
  $('tlStart').onclick = () => doc.setCursor(0);
  $('tlBack').onclick = () => doc.setCursor(doc.d.cursor - 1);
  $('tlFwd').onclick = () => doc.setCursor(doc.d.cursor + 1);
  $('tlEnd').onclick = () => doc.setCursor(doc.d.ops.length);
  $('bLibPane').onclick = () => { $('lib').classList.toggle('open'); $('props').classList.remove('open'); };
  $('lib').prepend(el('button', { class: 'b closeP', onclick: () => $('lib').classList.remove('open') }, 'Close'));
  $('bPropPane').onclick = () => { $('props').classList.toggle('open'); $('lib').classList.remove('open'); };
}
function closePanes() { $('lib').classList.remove('open'); }
function setTool(t) {
  ui.tool = t; ui.mFirst = null; ui.mHover = null;
  $('bSelect').classList.toggle('on', t === 'select'); $('bMeasure').classList.toggle('on', t === 'measure');
  view.classList.toggle('measure', t === 'measure');
  $('stTool').textContent = t === 'measure' ? 'Measure: click two points' : 'Move';
  if (t === 'measure') hint('Click a point, then a second point. Corners snap. Esc to stop.');
  renderProps(); ui.dirty = true;
}
function toggleEnc() {
  ui.encPanel = !ui.encPanel; $('bEnc').classList.toggle('on', ui.encPanel);
  if (ui.encPanel) { ui.sel = []; $('props').classList.add('open'); $('lib').classList.remove('open'); }
  refreshAll();
}
function autoPack() {
  const list = [...S().inst.values()];
  if (list.length < 2) { hint('Add at least two parts to pack.'); return; }
  const held = list.filter(it => it.locked.x || it.locked.y);
  const items = pack(list, num('gap', 3), lib.ports);
  doc.addOp('arrange', { items });
  hint(held.length ? `Packed. ${held.length} part${held.length > 1 ? 's are' : ' is'} still held by rules, so switch those off to let them move.` : 'Packed into the smallest footprint. Ctrl+Z to undo.');
  cam.fit(sceneBox()); ui.dirty = true;
}
function toggleSection() {
  const s = ui.section; s.on = !s.on;
  if (s.on) { const b = sceneBox(); const k = 'xyz'.indexOf(s.axis); s.off = b ? +fmt((b.min[k] + b.max[k]) / 2, 1) : 0; }
  $('bSection').classList.toggle('on', s.on); renderProps(); ui.dirty = true;
}

// ---------------- drawing ----------------
let gridData = null;
function render() {
  const [w, h] = ren.resize(); cam.w = w; cam.h = h;
  const vp = cam.matrices(), dark = isDark();
  gridData ||= Renderer.gridLines(300, 10, 50);
  const items = [], selSet = new Set(ui.sel);
  for (const it of S().inst.values()) {
    const b = it.board, g = ren.upload('b:' + b.id, boardMesh(b, lib.ports));
    const s = selSet.has(it.uid), hv = ui.hover === it.uid;
    const BM = enc.boardM(it);
    items.push({ g, M: BM, alpha: ui.xray && !s ? 0.26 : 1, tint: ACC, tintAmt: s ? 0.1 : hv ? 0.06 : 0, edges: true,
      edgeColor: s ? [...ACC, 1] : dark ? [0.75, 0.8, 0.84, 0.35] : [0, 0, 0, 0.45] });
    if (ui.keep && b.keepouts.length) { const k = keepoutMesh(b); if (k) items.push({ g: ren.upload('k:' + b.id, k), M: BM, alpha: 0.13, noCap: true, edges: true, edgeColor: [0.91, 0.3, 0.2, 0.45] }); }
  }
  items.push(...enc.items(dark, ui.xray));
  const sec = ui.section, k = 'xyz'.indexOf(sec.axis), n = [0, 0, 0];
  n[k] = sec.flip ? -1 : 1;
  const clip = { on: sec.on, plane: [...n, sec.flip ? sec.off : -sec.off] };
  const overlay = [];
  // snap guides
  if (ui.guides.length) overlay.push({ data: new Float32Array(ui.guides), color: [...ACC, 0.9] });
  // measurements
  const labels = [];
  const mm = [];
  for (const m of ui.measures) { mm.push(...m.a, ...m.b); labels.push({ p: M.scale(M.add(m.a, m.b), 0.5), t: fmt(M.dist(m.a, m.b)) + ' mm' }); }
  if (ui.mFirst && ui.mHover) { mm.push(...ui.mFirst, ...ui.mHover.p); labels.push({ p: M.scale(M.add(ui.mFirst, ui.mHover.p), 0.5), t: fmt(M.dist(ui.mFirst, ui.mHover.p)) + ' mm', soft: true }); }
  const marks = [];
  for (const p of [ui.mFirst, ui.mHover?.p, ...ui.measures.flatMap(m => [m.a, m.b])].filter(Boolean)) {
    const r = cam.mmPerPx(p) * 6;
    marks.push(p[0] - r, p[1], p[2], p[0] + r, p[1], p[2], p[0], p[1] - r, p[2], p[0], p[1] + r, p[2], p[0], p[1], p[2] - r, p[0], p[1], p[2] + r);
  }
  if (mm.length) overlay.push({ data: new Float32Array(mm), color: [...ACC, 1] });
  if (marks.length) overlay.push({ data: new Float32Array(marks), color: dark ? [1, 1, 1, 1] : [0, 0, 0, 1] });
  ren.draw({ lines: enc.lines(), vp, eye: cam.eye, bg: dark ? [0.071, 0.078, 0.086] : [0.933, 0.945, 0.953], clip, capColor: [0.91, 0.28, 0.22], items, overlay,
    grid: { data: gridData.data, color: dark ? [1, 1, 1, 0.045] : [0, 0, 0, 0.055], major: gridData.major, majorColor: dark ? [1, 1, 1, 0.12] : [0, 0, 0, 0.13], axes: gridData.axes } });
  // labels
  const L = $('labels'); L.replaceChildren();
  for (const l of labels) { const s = cam.project(l.p); if (s[2] < 1) L.append(el('div', { class: 'lbl' + (l.soft ? ' soft' : ''), style: `left:${s[0]}px;top:${s[1]}px` }, l.t)); }
  if (ui.hover && !ui.drag && ui.tool === 'select') {
    const it = inst(ui.hover);
    if (it) { const c = cam.project([(it.box.min[0] + it.box.max[0]) / 2, (it.box.min[1] + it.box.max[1]) / 2, it.box.max[2]]); L.append(el('div', { class: 'lbl soft', style: `left:${c[0]}px;top:${c[1]}px` }, it.name)); }
  }
  const old = view.querySelector('.empty');
  if (!S().inst.size && !old) view.append(el('div', { class: 'empty' }, el('div', {}, el('b', {}, 'Nothing here yet'), 'Pick a board or module from the library to place it.')));
  else if (S().inst.size && old) old.remove();
}

// ---------------- picking ----------------
function pick(px, py, withCase = false) {
  const r = cam.ray(px, py);
  let best = null;
  const sec = ui.section, k = 'xyz'.indexOf(sec.axis), moved = enc.moved();
  const targets = [...S().inst.values()].map(it => {
    const BM = moved ? enc.boardM(it) : it.M;
    return { it, M: BM, Minv: moved ? M.invert(BM) : it.Minv, box: moved ? null : it.box, mesh: () => ren.upload('b:' + it.board.id, boardMesh(it.board, lib.ports)).mesh };
  });
  if (withCase) for (const c of enc.pickables()) targets.push({ it: null, M: c.M, Minv: M.invert(c.M), box: null, mesh: () => c.mesh });
  for (const T of targets) {
    const it = T.it;
    if (T.box && !rayBox(r, T.box)) continue;
    const m = T.mesh();
    const o = M.xform(T.Minv, r.o), d = M.xdir(T.Minv, r.d);
    const P3 = i => [m.pos[i * 3], m.pos[i * 3 + 1], m.pos[i * 3 + 2]];
    for (let t = 0; t < m.idx.length; t += 3) {
      const a = P3(m.idx[t]), b = P3(m.idx[t + 1]), c = P3(m.idx[t + 2]);
      const hit = tri(o, d, a, b, c);
      if (hit === null || (best && hit >= best.t)) continue;
      const wp = M.xform(T.M, M.add(o, M.scale(d, hit)));
      if (sec.on && ((sec.flip ? -1 : 1) * (wp[k] - sec.off)) > 0) continue;
      best = { t: hit, it, p: wp, tri: [a, b, c].map(v => M.xform(T.M, v)) };
    }
  }
  return best;
}
function tri(o, d, a, b, c) {
  const e1 = M.sub(b, a), e2 = M.sub(c, a), p = M.cross(d, e2), det = M.dot(e1, p);
  if (Math.abs(det) < 1e-9) return null;
  const inv = 1 / det, s = M.sub(o, a), u = M.dot(s, p) * inv; if (u < 0 || u > 1) return null;
  const q = M.cross(s, e1), v = M.dot(d, q) * inv; if (v < 0 || u + v > 1) return null;
  const t = M.dot(e2, q) * inv; return t > 1e-4 ? t : null;
}
function rayBox(r, b) {
  let t0 = -1e9, t1 = 1e9;
  for (let k = 0; k < 3; k++) {
    if (Math.abs(r.d[k]) < 1e-12) { if (r.o[k] < b.min[k] - 1 || r.o[k] > b.max[k] + 1) return false; continue; }
    let a = (b.min[k] - 1 - r.o[k]) / r.d[k], c = (b.max[k] + 1 - r.o[k]) / r.d[k];
    if (a > c) [a, c] = [c, a]; t0 = Math.max(t0, a); t1 = Math.min(t1, c);
  }
  return t1 >= Math.max(t0, 0);
}
// For measuring: snap to a corner of the hit triangle when the cursor is close to it.
function measurePoint(px, py) {
  const h = pick(px, py, true); if (!h) return null;
  let best = h.p, bd = 12;
  for (const v of h.tri) { const s = cam.project(v), d = Math.hypot(s[0] - px, s[1] - py); if (d < bd) { bd = d; best = v; } }
  return { p: best, snapped: best !== h.p };
}

// ---------------- mouse / touch ----------------
function bindPointer() {
  const pts = new Map();
  let mode = null, last = null, downAt = null, moved = 0, pinch = null;
  const xy = e => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  cv.addEventListener('contextmenu', e => e.preventDefault());
  cv.addEventListener('pointerdown', e => {
    cv.setPointerCapture(e.pointerId);
    const p = xy(e); pts.set(e.pointerId, p);
    if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), c: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] }; mode = 'pinch'; ui.drag = null; return; }
    last = p; downAt = p; moved = 0;
    if (e.button === 1 || e.button === 2) { mode = 'pan'; return; }
    if (ui.tool === 'measure') { mode = 'measure'; return; }
    if (enc.placing) { const hc = pick(...p, true); if (hc && enc.placeAt(hc.p)) { mode = 'none'; return; } }
    const h = pick(...p);
    if (h) {
      const uid = h.it.uid;
      if (e.shiftKey || e.ctrlKey || e.metaKey) { ui.sel = ui.sel.includes(uid) ? ui.sel.filter(u => u !== uid) : [...ui.sel, uid]; mode = 'none'; }
      else {
        if (!ui.sel.includes(uid)) ui.sel = [uid];
        if (enc.moved()) { hint('Parts can\'t be dragged while the view is exploded or tilted. Set Exploded to 0 to move them.'); mode = 'none'; renderProps(); ui.dirty = true; return; }
        const it = h.it, z = h.p[2];
        ui.drag = { uid, z, off: M.sub(it.pos, h.p), start: [...it.pos], cur: [...it.pos] };
        mode = 'drag';
      }
      renderProps(); renderTimeline(); ui.dirty = true;
    } else mode = 'orbit';
  });
  cv.addEventListener('pointermove', e => {
    const p = xy(e);
    if (pts.has(e.pointerId)) pts.set(e.pointerId, p);
    if (mode === 'pinch' && pts.size === 2) {
      const [a, b] = [...pts.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]), c = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      cam.zoom(pinch.d / d, c[0], c[1]); cam.pan(c[0] - pinch.c[0], c[1] - pinch.c[1]); pinch = { d, c }; ui.dirty = true; return;
    }
    if (!mode) { hoverAt(p); return; }
    const dx = p[0] - last[0], dy = p[1] - last[1]; last = p; moved += Math.abs(dx) + Math.abs(dy);
    if (mode === 'orbit' && moved > 3) { cam.orbit(dx, dy); ui.dirty = true; }
    else if (mode === 'pan') { cam.pan(dx, dy); ui.dirty = true; }
    else if (mode === 'drag' && moved > 3) dragTo(p, e.altKey);
    else if (mode === 'measure') hoverAt(p);
  });
  const up = e => {
    pts.delete(e.pointerId);
    if (mode === 'pinch') { if (pts.size < 2) mode = null; return; }
    const p = xy(e);
    if (mode === 'drag') {
      const d = ui.drag; ui.drag = null; ui.guides = [];
      if (moved > 3 && d && M.dist(d.cur, d.start) > 1e-6) doc.move(d.uid, d.cur);
      else ui.dirty = true;
    } else if (mode === 'orbit' && moved <= 3) { ui.sel = []; renderProps(); renderTimeline(); ui.dirty = true; }
    else if (mode === 'measure' && moved <= 3) measureClick(p);
    mode = null;
  };
  cv.addEventListener('pointerup', up);
  cv.addEventListener('pointercancel', up);
  cv.addEventListener('pointerleave', () => { if (!mode) { ui.hover = null; ui.mHover = null; $('stPos').textContent = ''; ui.dirty = true; } });
  cv.addEventListener('wheel', e => { e.preventDefault(); const p = xy(e); cam.zoom(Math.exp(e.deltaY * 0.0012), p[0], p[1]); ui.dirty = true; }, { passive: false });
}
function hoverAt(p) {
  if (ui.tool === 'measure') {
    ui.mHover = measurePoint(...p);
    $('stPos').textContent = ui.mHover ? `X ${fmt(ui.mHover.p[0])}  Y ${fmt(ui.mHover.p[1])}  Z ${fmt(ui.mHover.p[2])}${ui.mHover.snapped ? '  (corner)' : ''}` : '';
  } else {
    const h = pick(...p); const nh = h ? h.it.uid : null;
    if (nh !== ui.hover) ui.hover = nh;
    const g = planeAt(p, 0);
    $('stPos').textContent = g ? `X ${fmt(g[0], 1)}  Y ${fmt(g[1], 1)}` : '';
  }
  ui.dirty = true;
}
function planeAt(p, z) {
  const r = cam.ray(...p); if (Math.abs(r.d[2]) < 1e-9) return null;
  const t = (z - r.o[2]) / r.d[2]; return t > 0 ? M.add(r.o, M.scale(r.d, t)) : null;
}
// Drag on a flat plane at the grab height; snap to grid, then to other parts' edges and centres.
function dragTo(p, noSnap) {
  const d = ui.drag, it = inst(d.uid); if (!it) return;
  const hit = planeAt(p, d.z); if (!hit) return;
  let pos = [hit[0] + d.off[0], hit[1] + d.off[1], d.start[2]];
  ui.guides = [];
  if (!noSnap) {
    const g = grid(); pos[0] = Math.round(pos[0] / g) * g; pos[1] = Math.round(pos[1] / g) * g;
    const thr = cam.mmPerPx(hit) * 9;
    const sh = [pos[0] - it.pos[0], pos[1] - it.pos[1]];
    const mine = k => [it.box.min[k] + sh[k], (it.box.min[k] + it.box.max[k]) / 2 + sh[k], it.box.max[k] + sh[k]];
    for (const k of [0, 1]) {
      let best = null;
      for (const o of S().inst.values()) {
        if (o.uid === it.uid) continue;
        const theirs = [o.box.min[k], (o.box.min[k] + o.box.max[k]) / 2, o.box.max[k]];
        for (const a of mine(k)) for (const b of theirs) { const dd = b - a; if (Math.abs(dd) < thr && (!best || Math.abs(dd) < Math.abs(best.dd))) best = { dd, v: b, o }; }
      }
      if (best) {
        pos[k] += best.dd;
        const lo = Math.min(it.box.min[1 - k] + sh[1 - k], best.o.box.min[1 - k]) - 6, hi = Math.max(it.box.max[1 - k] + sh[1 - k], best.o.box.max[1 - k]) + 6;
        ui.guides.push(...(k === 0 ? [best.v, lo, 0.05, best.v, hi, 0.05] : [lo, best.v, 0.05, hi, best.v, 0.05]));
      }
    }
  }
  if (it.locked.x) pos[0] = d.start[0];
  if (it.locked.y) pos[1] = d.start[1];
  if ((it.locked.x || it.locked.y) && !d.warned) { d.warned = true; hint(`${it.locked.x && it.locked.y ? 'X and Y are' : it.locked.x ? 'X is' : 'Y is'} held by a rule`); }
  d.cur = pos; it.pos = pos; place(it);
  $('stPos').textContent = `X ${fmt(pos[0])}  Y ${fmt(pos[1])}`;
  ui.dirty = true;
}
function measureClick(p) {
  const m = measurePoint(...p); if (!m) return;
  if (!ui.mFirst) ui.mFirst = m.p;
  else { ui.measures.push({ a: ui.mFirst, b: m.p }); ui.mFirst = null; renderProps(); }
  ui.dirty = true;
}

// ---------------- keyboard ----------------
function bindKeys() {
  addEventListener('keydown', e => {
    if (!$('modal').hidden) { if (e.key === 'Escape') closeModal(); return; }
    const t = e.target; if (t.matches?.('input,select,textarea')) return;
    const k = e.key.toLowerCase(), ctrl = e.ctrlKey || e.metaKey;
    if (ctrl && k === 'z' && !e.shiftKey) { e.preventDefault(); doc.undo(); return; }
    if (ctrl && (k === 'y' || (k === 'z' && e.shiftKey))) { e.preventDefault(); doc.redo(); return; }
    if (ctrl && k === 'a') { e.preventDefault(); ui.sel = [...S().inst.keys()]; refreshAll(); return; }
    if (ctrl) return;
    const one = ui.sel.length ? inst(ui.sel[ui.sel.length - 1]) : null;
    switch (e.key) {
      case 'Delete': case 'Backspace': deleteSel(); break;
      case 'Escape': if (enc.cancelPlacing()) break; if (ui.mFirst) ui.mFirst = null; else if (ui.tool !== 'select') setTool('select'); else { ui.sel = []; refreshAll(); } ui.dirty = true; break;
      case 'ArrowLeft': case 'ArrowRight': case 'ArrowUp': case 'ArrowDown': case 'PageUp': case 'PageDown': {
        if (!ui.sel.length) return; e.preventDefault();
        const s = grid() * (e.shiftKey ? 10 : 1), dv = { ArrowLeft: [-s, 0, 0], ArrowRight: [s, 0, 0], ArrowUp: [0, s, 0], ArrowDown: [0, -s, 0], PageUp: [0, 0, s], PageDown: [0, 0, -s] }[e.key];
        nudge(dv); break;
      }
      case 'Home': cam.fit(sceneBox()); ui.dirty = true; break;
      case '1': cam.view('iso'); cam.fit(sceneBox()); ui.dirty = true; break;
      case '2': cam.view('top'); cam.fit(sceneBox()); ui.dirty = true; break;
      case '3': cam.view('front'); cam.fit(sceneBox()); ui.dirty = true; break;
      case '4': cam.view('right'); cam.fit(sceneBox()); ui.dirty = true; break;
      case '?': openHelp(); break;
      default:
        if (k === 'r' && one) rotate(one, e.shiftKey ? -90 : 90);
        else if (k === 'f' && one) flip(one, !one.flip);
        else if (k === 'd' && one) duplicate(one);
        else if (k === 'v') setTool('select');
        else if (k === 'm') setTool(ui.tool === 'measure' ? 'select' : 'measure');
        else if (k === 'c') toggleSection();
        else if (k === 'x') $('bXray').click();
        else if (k === 'k') $('bKeep').click();
        else if (k === 'p') openParams();
        else if (k === 'e') toggleEnc();
        else if (k === 'a') autoPack();
    }
  });
}
// Add a step, or update the step right before the marker if it was the same kind on the same part.
function setStep(type, uid, args) {
  const d = doc.d, prev = d.ops[d.cursor - 1];
  if (prev && prev.type === type && prev.args.uid === uid && !prev.off) doc.editOp(d.cursor - 1, args);
  else doc.addOp(type, { uid, ...args });
}
// Turn upside down in place: the lowest point stays at the same height.
function flip(it, v) {
  const low = it.box.min[2];
  doc.commit(d => {
    d.ops.splice(d.cursor, 0, { type: 'rotate', args: { uid: it.uid, flip: v } }); d.cursor++;
    const probe = { ...it, flip: v, pos: [...it.pos] }; place(probe);
    const z = fmt(it.pos[2] + low - probe.box.min[2], 2);
    d.ops.splice(d.cursor, 0, { type: 'move', args: { uid: it.uid, x: fmt(it.pos[0], 2), y: fmt(it.pos[1], 2), z } }); d.cursor++;
  });
}
function rotate(it, deg) { setStep('rotate', it.uid, { rz: fmt(((it.rz + deg) % 360 + 360) % 360, 2) }); }
function nudge(dv) {
  for (const uid of ui.sel) {
    const it = inst(uid); if (!it) continue;
    const pos = it.pos.map((v, k) => v + dv[k]);
    if ((dv[0] && it.locked.x) || (dv[1] && it.locked.y) || (dv[2] && it.locked.z)) { hint('That direction is held by a rule'); continue; }
    doc.move(uid, pos);
  }
}
function duplicate(it) {
  const uid = doc.newUid(), gap = num('gap', 3);
  doc.addOp('add', { uid, board: it.board.id, name: it.name + ' copy', x: fmt(it.pos[0] + (it.box.max[0] - it.box.min[0]) + gap), y: fmt(it.pos[1]), z: fmt(it.pos[2]), rz: fmt(it.rz), flip: it.flip });
  ui.sel = [uid]; refreshAll();
}
function deleteSel() {
  if (!ui.sel.length) return;
  const ids = [...ui.sel];
  doc.commit(d => { for (const uid of ids) { d.ops.splice(d.cursor, 0, { type: 'remove', args: { uid } }); d.cursor++; } });
  ui.sel = []; refreshAll();
}

// ---------------- details panel ----------------
function renderProps() {
  const box = $('props'); box.replaceChildren(el('button', { class: 'b closeP', onclick: () => box.classList.remove('open') }, 'Close'));
  if (ui.tool === 'measure') box.append(measurePanel());
  if (ui.section.on) box.append(sectionPanel());
  if (ui.encPanel) { box.append(enc.panel()); return; }
  const sel = ui.sel.map(inst).filter(Boolean);
  if (sel.length === 1) box.append(...partPanel(sel[0]));
  else if (sel.length > 1) box.append(rulesPanel(sel));
  else box.append(scenePanel());
}
function sec(title, ...kids) { return el('div', { class: 'sec' }, title ? el('h2', {}, title) : null, ...kids); }
function scenePanel() {
  const b = sceneBox(), n = S().inst.size;
  return sec('Workspace',
    n ? el('dl', { class: 'kv' }, el('dt', {}, 'Parts'), el('dd', {}, String(n)), el('dt', {}, 'Overall size'), el('dd', {}, `${fmt(b.max[0] - b.min[0], 1)} × ${fmt(b.max[1] - b.min[1], 1)} × ${fmt(b.max[2] - b.min[2], 1)} mm`)) : null,
    el('p', { class: 'note' }, 'Click a part to select it, drag to move it. Shift-click a second part to line them up with rules.'),
    el('p', { class: 'note' }, 'Drag empty space to spin the view, right-drag to pan, scroll to zoom.'),
    n > 1 ? el('button', { class: 'b', onclick: autoPack }, 'Auto-pack the parts') : null,
    el('button', { class: 'b pri', onclick: toggleEnc }, S().enclosure ? 'Enclosure settings' : 'Make an enclosure'),
    layoutsSec());
}
// Saved layouts: keep a copy of the whole design in this browser to start other projects from.
function layoutsSec() {
  const saved = layouts;
  const write = v => { store.set('enclosure-layouts', v).catch(() => toast('Could not save layouts here.')); return true; };
  const name = el('input', { type: 'text', placeholder: 'Layout name', 'aria-label': 'Layout name' });
  const box = el('div', { class: 'sec' }, el('h3', {}, 'Saved layouts'),
    el('div', { class: 'btns' }, name, el('button', { class: 'b', onclick: () => {
      const n = name.value.trim() || 'Layout ' + (Object.keys(saved).length + 1);
      saved[n] = { d: doc.d, at: Date.now() }; if (write(saved)) { toast('Saved "' + n + '"'); renderProps(); } } }, 'Save')));
  for (const [n, v] of Object.entries(saved)) box.append(el('div', { class: 'rule' }, el('span', {}, n),
    el('button', { class: 'b', title: 'Start from this layout (Ctrl+Z to go back)', onclick: () => doc.commit(d => { const c = structuredClone(v.d); for (const k of Object.keys(d)) delete d[k]; Object.assign(d, c); }) }, 'Open'),
    el('button', { class: 'b danger', onclick: () => { delete saved[n]; write(saved); renderProps(); } }, 'Delete')));
  if (!Object.keys(saved).length) box.append(el('p', { class: 'note' }, 'Save this layout to reuse it later; you can then swap boards in it.'));
  return box;
}
function partPanel(it) {
  const b = it.board, out = [];
  const pos = el('div', { class: 'sec' }, el('h2', {}, it.name), el('p', { class: 'note' }, b.name));
  pos.append(field({ label: 'Name', type: 'text' }, it.name, P(), v => v && setStep('rename', it.uid, { name: v })));
  for (const [k, i] of [['x', 0], ['y', 1], ['z', 2]]) {
    pos.append(field({ ...FIELDS[k] }, it.locked[k] ? fmt(it.pos[i]) : it.ex[k], P(), v => {
      const cur = { x: it.ex.x, y: it.ex.y, z: it.ex.z }; cur[k] = v; setStep('move', it.uid, cur);
    }));
    if (it.locked[k]) pos.append(el('div', { class: 'lock' }, `${k.toUpperCase()} is held by a rule (see below).`));
  }
  pos.append(field({ label: 'Turn', type: 'select', options: [[0, '0°'], [90, '90°'], [180, '180°'], [270, '270°']].concat([0, 90, 180, 270].includes(Math.round(it.rz)) ? [] : [[it.rz, fmt(it.rz) + '°']]) }, Math.round(it.rz * 100) / 100, P(), v => setStep('rotate', it.uid, { rz: String(v) })));
  pos.append(field({ label: 'Upside down', type: 'bool' }, it.flip, P(), v => flip(it, v)));
  pos.append(el('div', { class: 'btns' },
    el('button', { class: 'b', title: 'Rotate 90° (R)', onclick: () => rotate(it, 90) }, 'Turn 90°'),
    el('button', { class: 'b', title: 'Put the lowest point on the grid', onclick: () => { const z = it.pos[2] - it.box.min[2]; doc.move(it.uid, [it.pos[0], it.pos[1], z]); } }, 'Sit on grid'),
    el('button', { class: 'b', title: 'Duplicate (D)', onclick: () => duplicate(it) }, 'Duplicate'),
    el('button', { class: 'b', onclick: () => doc.addOp('rule', { rid: doc.newRid(), kind: 'origin', axis: 'x', a: it.uid }) }, 'Centre on X 0'),
    el('button', { class: 'b', onclick: () => doc.addOp('rule', { rid: doc.newRid(), kind: 'origin', axis: 'y', a: it.uid }) }, 'Centre on Y 0'),
    el('button', { class: 'b danger', title: 'Delete', onclick: deleteSel }, 'Delete')));
  const same = lib.order.map(id => lib.boards[id]).filter(o => o.kind === b.kind && o.id !== b.id);
  if (same.length) pos.append(field({ label: 'Swap for', type: 'select', options: [['', 'Pick another board…']].concat(same.map(o => [o.id, o.short || o.name])) }, '', P(),
    v => v && doc.addOp('swap', { uid: it.uid, board: v })), el('p', { class: 'note' }, 'Keeps its place and rules; the enclosure rebuilds around the new board.'));
  out.push(pos);
  const rl = S().rules.filter(r => r.a === it.uid || r.b === it.uid);
  if (rl.length) out.push(rulesList(rl));
  // what the library knows about it
  const kv = el('dl', { class: 'kv' });
  const add = (k, v) => kv.append(el('dt', {}, k), el('dd', {}, v));
  add('Board', `${fmt(b.pcb.w, 2)} × ${fmt(b.pcb.l, 2)} × ${fmt(b.pcb.t, 2)} mm`);
  add('Above board', fmt(b.clearance.top, 1) + ' mm');
  add('Below board', fmt(b.clearance.bottom, 1) + ' mm');
  add('Mounting holes', b.holes.length ? `${b.holes.length} × Ø${fmt(b.holes[0].d, 1)} mm` : 'none');
  if (b.ports.length) add('Ports', b.ports.map(p => p.name).join(', '));
  if (b.screen) add('Screen', `${fmt(b.screen.active.w, 1)} × ${fmt(b.screen.active.l, 1)} mm lit area`);
  if (b.keepouts.length) add('Keep clear', b.keepouts.map(k => k.name).join(', '));
  out.push(sec('From the library', kv,
    b.verified ? el('span', { class: 'tag ok' }, 'Checked against a real board') : el('span', { class: 'tag est' }, `${b.estimates} estimated ${b.estimates === 1 ? 'value' : 'values'}: check with calipers`),
    b.notes ? el('p', { class: 'note' }, b.notes) : null,
    ...(b.sources || []).map(s => el('a', { href: s.url, target: '_blank', rel: 'noopener' }, s.label))));
  return out;
}
function rulesList(rl) {
  return sec('Rules', ...rl.map(r => el('div', { class: 'rule' }, icon('link'),
    el('span', {}, doc.opText({ type: 'rule', args: r })),
    el('button', { class: 'x', title: 'Remove rule', 'aria-label': 'Remove rule', onclick: () => doc.addOp('unrule', { rid: r.rid }) }, icon('x')))));
}
function rulesPanel(sel) {
  const [A, B] = [sel[0], sel[1]];
  const rule = (kind, axis, mode, extra = {}) => doc.addOp('rule', { rid: doc.newRid(), kind, axis, mode, a: A.uid, b: B.uid, ...extra });
  const btn = (t, fn, tip) => el('button', { class: 'b', title: tip || '', onclick: fn }, t);
  const wrap = el('div', {});
  wrap.append(sec(`${sel.length} selected`,
    el('p', { class: 'note' }, `Rules move ${A.name} (picked first) to ${B.name}, and keep it there when things change.`),
    el('h3', {}, 'Line up centres'),
    el('div', { class: 'btns' }, btn('X centres', () => rule('align', 'x', 'center')), btn('Y centres', () => rule('align', 'y', 'center')), btn('Z centres', () => rule('align', 'z', 'center'))),
    el('h3', {}, 'Line up edges'),
    el('div', { class: 'btns' },
      btn('Left', () => rule('align', 'x', 'min')), btn('Right', () => rule('align', 'x', 'max')), btn('Front', () => rule('align', 'y', 'min')),
      btn('Back', () => rule('align', 'y', 'max')), btn('Bottom', () => rule('align', 'z', 'min')), btn('Top', () => rule('align', 'z', 'max'))),
    el('h3', {}, 'Spacing'),
    el('div', { class: 'btns' },
      btn('Stack on top', () => rule('stack', 'z', null, { value: 'gap' }), 'Sit A on top of B, "gap" mm above'),
      btn('Gap along X', () => rule('gap', 'x', null, { value: 'gap' }), 'Put A "gap" mm to the right of B'),
      btn('Gap along Y', () => rule('gap', 'y', null, { value: 'gap' }), 'Put A "gap" mm behind B')),
    el('p', { class: 'note' }, 'Spacing uses the "gap" parameter. Change it in Parameters, or edit the rule in the timeline.'),
    el('button', { class: 'b danger', onclick: deleteSel }, `Delete ${sel.length} parts`)));
  const rl = S().rules.filter(r => sel.some(s => s.uid === r.a || s.uid === r.b));
  if (rl.length) wrap.append(rulesList(rl));
  return wrap;
}
function measurePanel() {
  const list = ui.measures.map((m, i) => {
    const d = M.sub(m.b, m.a);
    return el('div', { class: 'meas' }, el('b', {}, fmt(M.len(d)) + ' mm'), el('div', {}, `ΔX ${fmt(Math.abs(d[0]))} · ΔY ${fmt(Math.abs(d[1]))} · ΔZ ${fmt(Math.abs(d[2]))}`),
      el('button', { class: 'b', style: 'margin-top:4px', onclick: () => { ui.measures.splice(i, 1); renderProps(); ui.dirty = true; } }, 'Remove'));
  });
  return sec('Measure', el('p', { class: 'note' }, 'Click two points on any part. The cursor snaps to nearby corners.'), ...list,
    ui.measures.length ? el('button', { class: 'b', onclick: () => { ui.measures = []; renderProps(); ui.dirty = true; } }, 'Clear all') : null,
    el('button', { class: 'b pri', onclick: () => setTool('select') }, 'Done measuring'));
}
function sectionPanel() {
  const s = ui.section, b = sceneBox(), k = 'xyz'.indexOf(s.axis);
  const lo = b ? Math.floor(b.min[k] - 2) : -50, hi = b ? Math.ceil(b.max[k] + 2) : 50;
  const out = el('span', { class: 'val' }, fmt(s.off, 1) + ' mm');
  const range = el('input', { type: 'range', min: lo, max: hi, step: 0.1, value: s.off, 'aria-label': 'Cut position' });
  range.oninput = () => { s.off = +range.value; out.textContent = fmt(s.off, 1) + ' mm'; ui.dirty = true; };
  const seg = el('div', { class: 'seg', role: 'group', 'aria-label': 'Cut direction' }, ...['x', 'y', 'z'].map(a => el('button', { class: a === s.axis ? 'on' : '', onclick: () => {
    s.axis = a; const kk = 'xyz'.indexOf(a); s.off = b ? +fmt((b.min[kk] + b.max[kk]) / 2, 1) : 0; renderProps(); ui.dirty = true; } }, 'Cut ' + a.toUpperCase())));
  return sec('Section view', seg, el('div', { class: 'f' }, el('label', {}, 'Position'), range, out),
    field({ label: 'Keep the other side', type: 'bool' }, s.flip, P(), v => { s.flip = v; renderProps(); ui.dirty = true; }),
    el('p', { class: 'note' }, 'Cut faces show in red. Picking and measuring only see the part that is left.'),
    el('button', { class: 'b', onclick: toggleSection }, 'Turn off section'));
}

// ---------------- timeline ----------------
function renderTimeline() {
  const box = $('tlSteps'); box.replaceChildren();
  const d = doc.d, errs = S().errs;
  if (!d.ops.length) { box.append(el('span', { class: 'tlEmpty' }, 'Every change you make shows up here as a step you can edit, switch off or roll back to.')); return; }
  const actions = i => { const op = d.ops[i]; return el('span', { class: 'acts', style: 'display:contents' },
      el('button', { class: 'st', title: 'Edit this step', onclick: () => editStep(i) }, icon('edit'), el('span', {}, 'Edit')),
      el('button', { class: 'st', title: op.off ? 'Switch this step back on' : 'Skip this step without deleting it', onclick: () => doc.toggleOp(i) }, icon('eye'), el('span', {}, op.off ? 'Switch on' : 'Switch off')),
      el('button', { class: 'st', title: 'Roll the marker to just after this step', onclick: () => doc.setCursor(i + 1) }, icon('flag'), el('span', {}, 'Roll here')),
      el('button', { class: 'st bad', title: 'Delete this step', onclick: () => { ui.step = -1; doc.deleteOp(i); } }, icon('trash'), el('span', {}, 'Delete'))); };
  d.ops.forEach((op, i) => {
    if (i === d.cursor) box.append(el('span', { class: 'marker', title: 'Timeline marker: steps after it are not applied' }));
    const T = OPS[op.type] || {}, bad = errs[i];
    const chip = el('button', { class: 'st' + (i >= d.cursor ? ' later' : '') + (op.off ? ' off' : '') + (bad ? ' bad' : '') + (ui.step === i ? ' sel' : ''),
      title: (bad ? bad.join('\n') + '\n' : '') + 'Click for options, double-click to edit', ondblclick: () => editStep(i),
      onclick: () => {
        box.querySelector('.acts')?.remove(); box.querySelectorAll('.st.sel').forEach(c => c.classList.remove('sel'));
        if (ui.step === i) { ui.step = -1; return; }
        ui.step = i; chip.classList.add('sel'); chip.after(actions(i));
        const u = op.args.uid || op.args.a; if (u && inst(u)) { ui.sel = [u]; renderProps(); ui.dirty = true; }
      } }, icon(T.icon || 'flag'), el('span', {}, `${i + 1}. ${doc.opText(op)}`));
    box.append(chip);
    if (ui.step === i) box.append(actions(i));
  });
  if (d.cursor === d.ops.length) box.append(el('span', { class: 'marker', title: 'Timeline marker' }));
  const m = box.querySelector('.marker'); if (m) m.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
function editStep(i) {
  const op = doc.d.ops[i], T = OPS[op.type];
  if (op.type === 'enclosure') { if (!ui.encPanel) toggleEnc(); return; }
  if (op.type === 'arrange' || op.type === 'swap') { hint('This step has nothing to edit. Switch it off or delete it instead.'); return; }
  let keys = T.fields;
  if (op.type === 'rule' && !['stack', 'gap'].includes(op.args.kind)) keys = [];
  const vals = { ...op.args }, body = el('div', { class: 'sec' });
  const draw = () => { body.replaceChildren(...keys.map(k => field(FIELDS[k], vals[k], P(), v => { vals[k] = v; draw(); })));
    if (!keys.length) body.append(el('p', { class: 'note' }, 'This step has nothing to set. You can switch it off, roll back to it, or delete it.'));
    body.append(el('p', { class: 'note' }, 'Number boxes take maths and parameter names, like gap*2 or 10+clearance.')); };
  draw();
  modal(`Step ${i + 1}: ${doc.opText(op)}`, body, [
    { t: 'Cancel', fn: closeModal },
    { t: 'Save', pri: true, fn: () => { const ch = {}; for (const k of keys) ch[k] = vals[k]; closeModal(); if (keys.length) doc.editOp(i, ch); } }]);
}

// ---------------- parameters ----------------
function openParams() {
  const body = el('div', {});
  const draw = () => {
    const rows = Object.entries(P()).map(([name, p]) => {
      const r = tryExpr(p.expr, P());
      const nm = el('input', { value: name, 'aria-label': 'Parameter name', spellcheck: 'false' });
      nm.onchange = () => { if (!doc.renameParam(name, nm.value.trim())) { toast('Names use letters, numbers and _ and must be new'); nm.value = name; } };
      const ex = el('input', { value: p.expr, 'aria-label': name + ' value', spellcheck: 'false', inputmode: 'decimal' });
      ex.onchange = () => { const t = tryExpr(ex.value, { ...P(), [name]: { expr: ex.value } }); if (t.err) { toast(t.err); ex.value = p.expr; } else doc.setParam(name, { expr: ex.value.trim() }); };
      const used = JSON.stringify(doc.d.ops).match(new RegExp('\\b' + name + '\\b')) || Object.values(P()).some(q => q !== p && new RegExp('\\b' + name + '\\b').test(q.expr));
      return el('tr', {}, el('td', {}, nm), el('td', {}, ex), el('td', { class: 'n' }, r.err ? '!' : fmt(r.v) + ' ' + (p.unit || '')),
        el('td', {}, el('button', { class: 'x', title: used ? 'In use, so it can’t be deleted' : 'Delete', 'aria-label': 'Delete ' + name, disabled: used || ['grid', 'gap'].includes(name), onclick: () => doc.delParam(name) }, icon('x'))));
    });
    const notes = Object.entries(P()).filter(([, p]) => p.note).map(([n, p]) => el('div', {}, el('b', {}, n), ' ', el('span', { class: 'muted' }, p.note)));
    body.replaceChildren(el('table', { class: 'pt' }, el('thead', {}, el('tr', {}, el('th', {}, 'Name'), el('th', {}, 'Value or formula'), el('th', {}, ''), el('th', {}, ''))), el('tbody', {}, rows)),
      el('button', { class: 'b', onclick: () => { let n = 1; while (P()['p' + n]) n++; doc.setParam('p' + n, { expr: '10', unit: 'mm', note: '' }); } }, '+ Add parameter'),
      el('div', { class: 'note', style: 'display:grid;gap:3px' }, ...notes),
      el('p', { class: 'note' }, 'Use these names in any number box, like gap*2. Changing a value updates every step that uses it.'));
  };
  draw();
  const off = () => { if (!$('modal').hidden) draw(); };
  doc.on(off);
  modal('Parameters', body, [{ t: 'Done', pri: true, fn: closeModal }]);
}
function openHelp() {
  const keys = [['Drag empty space', 'Spin the view'], ['Right-drag / two fingers', 'Pan'], ['Scroll / pinch', 'Zoom'], ['Click / Shift-click', 'Select / add to selection'],
    ['Drag a part', 'Move it (snaps to grid and edges; hold Alt to stop snapping)'], ['Arrows, PageUp/Down', 'Nudge by the grid (Shift = ×10)'], ['R / Shift+R', 'Turn 90°'], ['F', 'Upside down'],
    ['D', 'Duplicate'], ['Delete', 'Delete'], ['M', 'Measure'], ['C', 'Section view'], ['X', 'X-ray'], ['K', 'Keep-out zones'], ['P', 'Parameters'], ['E', 'Enclosure'], ['A', 'Auto-pack'], ['1 2 3 4 / Home', 'Iso, top, front, right / fit'], ['Ctrl+Z / Ctrl+Y', 'Undo / redo']];
  modal('Shortcuts', el('div', { class: 'keys' }, ...keys.flatMap(([k, v]) => [el('kbd', {}, k), el('span', {}, v)])), [{ t: 'Close', pri: true, fn: closeModal }]);
}

// ---------------- little helpers ----------------
function modal(title, body, btns) {
  $('dlgTitle').textContent = title; $('dlgBody').replaceChildren(body);
  $('dlgBtns').replaceChildren(...btns.map(b => el('button', { class: 'b' + (b.pri ? ' pri' : ''), onclick: b.fn }, b.t)));
  $('modal').hidden = false; setTimeout(() => $('dlgBody').querySelector('input,button')?.focus(), 0);
}
function closeModal() { $('modal').hidden = true; doc.subs = doc.subs.slice(0, 1); }
$('modal').addEventListener('click', e => { if (e.target.id === 'modal') closeModal(); });
let hintT = 0;
function hint(t) { const h = $('hint'); h.textContent = t; h.classList.add('show'); clearTimeout(hintT); hintT = setTimeout(() => h.classList.remove('show'), 2600); }
let toastT = 0;
function toast(t) { const h = $('toast'); h.textContent = t; h.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => h.classList.remove('show'), 3200); }
window.__toolkit = { enc: () => enc,  get doc() { return doc; }, get ui() { return ui; }, cam, setTool, toggleSection, addBoard };
