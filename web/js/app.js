// Enclosure Toolkit demo, step 1: board library, placing boards in 3D, snapping, rules,
// section view, X-ray, measure, parameters and a Fusion-style history timeline.
import * as M from './core/mat.js';
import { loadLibrary } from './core/library.js';
import { Doc, OPS, FIELDS, place, rotM, eulerZYX } from './core/doc.js';
import { evalExpr, tryExpr, fmt } from './core/expr.js';
import { boardMesh, keepoutMesh } from './core/geom.js';
import { Renderer } from './view/renderer.js';
import { Camera } from './view/camera.js';
import { ViewCube } from './view/viewcube.js';
import { Gizmo, beginDrag, updateDrag, axisRot } from './view/gizmo.js';
import { el, field } from './ui/forms.js';
import { createEnclosureUI } from './ui/enclosureUI.js';
import { pack } from './tools/pack.js';
import { createAddBoardUI } from './ui/addBoardUI.js';
import { createStyleUI, styleForFusion } from './ui/styleUI.js';
import { prepare } from './core/library.js';
import { fusion, store, setWindow } from './bridge.js';

const $ = id => document.getElementById(id);
const cv = $('cv'), view = $('view');
const ACC = [0.91, 0.145, 0.1], SEL = [0.17, 0.62, 0.96];
const ICONS = {
  plus: 'M12 5v14M5 12h14', move: 'M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3', rot: 'M20 12a8 8 0 11-3-6.2M20 4v5h-5',
  text: 'M5 6h14M12 6v13', trash: 'M5 7h14M10 11v6M14 11v6M7 7l1 13h8l1-13M9 7V4h6v3', link: 'M10 14a4 4 0 006 0l3-3a4 4 0 00-6-6l-1 1M14 10a4 4 0 00-6 0l-3 3a4 4 0 006 6l1-1',
  unlink: 'M9 15l6-6M4 4l16 16', edit: 'M4 20h4L19 9l-4-4L4 16zM13 7l4 4', eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 100 6 3 3 0 000-6', x: 'M6 6l12 12M18 6L6 18', flag: 'M5 21V4M5 4h11l-2 4 2 4H5',
  case: 'M3 9l9-4 9 4v8l-9 4-9-4zM3 9l9 4 9-4M12 13v8', board: 'M3 6h18v12H3zM7 9h4v4H7zM14 9h3M14 12h3', folder: 'M3 7h6l2 2h10v10H3z',
  body: 'M4 8l8-4 8 4v8l-8 4-8-4zM4 8l8 4 8-4M12 12v8', eyeOff: 'M3 3l18 18M10.6 6.1A9.8 9.8 0 0112 6c6 0 10 6 10 6a17 17 0 01-3.2 3.8M6.5 7.6C3.8 9.4 2 12 2 12s4 7 10 7c1.8 0 3.4-.5 4.8-1.2M10 10a3 3 0 004 4', chev: 'M8 10l4 4 4-4',
  tilt: 'M4 18h16M6 18L18 7', rot90: 'M20 12a8 8 0 11-3-6.2M20 4v5h-5', grid: 'M4 4h7v7H4zM13 4h7v4h-7zM13 10h7v10h-7zM4 13h7v7H4z', swap: 'M4 8h14l-3-3M20 16H6l3 3',
};
const icon = n => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.innerHTML = `<path d="${ICONS[n] || ''}"/>`; return s; };

let lib, doc, ren, enc, tune, adder, cube, gizmo, styler, cam = new Camera();
const ui = { sel: [], hover: null, tool: 'select', xray: false, keep: true, section: { on: false, axis: 'z', off: 0, flip: false },
  encPanel: false, measures: [], mFirst: null, mHover: null, drag: null, guides: [], step: -1, dirty: true,
  hidden: new Set(), display: 'edges', bg: 'fusion', gridOn: true, angleStep: 15, nav: null, gz: { hover: null, drag: null }, fold: new Set(), sceneShut: false, edit: null };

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
  styler = createStyleUI({ ren, el, field, tune, toast, fusion, redraw: () => ui.dirty = true, refreshPanel: () => renderProps(), fit: () => setTimeout(fitView, 60) });
  $('bAddBoard').onclick = () => { closePanes(); adder.open(); };
  gizmo = new Gizmo($('gz'));
  cube = new ViewCube($('cube'), cam, { onPick: dir => { const v = cam.lookFrom(dir); cam.animTo(cam.fitGoal(sceneBox(), v.az, v.el)); ui.dirty = true; },
    onOrbit: (dx, dy) => { cam.anim = null; cam.orbit(dx, dy); ui.dirty = true; } });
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
  view.addEventListener('scroll', () => { if (view.scrollLeft || view.scrollTop) { view.scrollLeft = 0; view.scrollTop = 0; } });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => ui.dirty = true);
  new MutationObserver(() => ui.dirty = true).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  loop();
  // Fusion's TOOLKIT tab can ask the page to open a panel (palette.sendInfoToHTML), or say so in the address
  const goto = where => { if (where === 'add') adder.open(); else if (where === 'enclosure' && !ui.encPanel) toggleEnc(); else if (where === 'style') toggleStyle(true); };
  if (fusion) {
    document.documentElement.classList.add('in-fusion');
    window.fusionJavaScriptHandler = { handle(action, data) {
      try {
        if (action === 'goto') goto(data);
        if (action === 'style') {   // TOOLKIT → Style a part: work out the decoration and hand it back to the add-in
          const req = JSON.parse(data); let res;
          try { res = styleForFusion(req, tune); } catch (e) { res = { error: e.message || String(e) }; }
          fetch('/api/styled', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-ET-Token': new URLSearchParams(location.search).get('t') || '' }, body: JSON.stringify({ id: req.id, result: res }) }).catch(e => console.error(e));
        }
      } catch (e) { console.error(e); }
      return 'OK'; } };
    fetch('/api/hello', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-ET-Token': new URLSearchParams(location.search).get('t') || '' }, body: '{}' }).catch(() => {});
  }
  if (location.hash) goto(location.hash.slice(1));
})();

function loop() { if (cam.tick(performance.now())) ui.dirty = true; if (ui.dirty) { ui.dirty = false; render(); } requestAnimationFrame(loop); }
function fitView() { cam.animTo(cam.fitGoal(sceneBox())); ui.dirty = true; }
function homeView() { cam.animTo(cam.fitGoal(sceneBox(), 35, 28)); ui.dirty = true; }
function stdView(n) { cam.anim = null; const a = cam.az, e = cam.el; cam.view(n); const g = cam.fitGoal(sceneBox()); cam.az = a; cam.el = e; cam.animTo(g); ui.dirty = true; }
const S = () => doc.state;
const inst = uid => S().inst.get(uid);
function pruneSel() { ui.sel = ui.sel.filter(u => inst(u)); if (ui.hover && !inst(ui.hover)) ui.hover = null; }
function refreshAll() { renderProps(); renderTree(); renderTimeline(); $('bUndo').disabled = !doc.past.length; $('bRedo').disabled = !doc.future.length; ui.dirty = true; }
function sceneBox() {
  if (styler?.on) return styler.box();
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
  $('bStyle').onclick = () => toggleStyle();
  $('bPack').onclick = autoPack;
  $('bHelp').onclick = openHelp;
  $('bHome').onclick = homeView;
  $('bFull').onclick = toggleFull;
  $('nPanels').onclick = togglePanels;
  document.addEventListener('fullscreenchange', () => setFullIcon(!!document.fullscreenElement));
  bindPropsDrag();
  $('nFit').onclick = fitView;
  $('nOrbit').onclick = () => setNav(ui.nav === 'orbit' ? null : 'orbit');
  $('nPan').onclick = () => setNav(ui.nav === 'pan' ? null : 'pan');
  $('nDisplay').onclick = e => { e.stopPropagation(); toggleMenu('mDisplay', displayMenu); };
  $('nGrid').onclick = e => { e.stopPropagation(); toggleMenu('mGrid', gridMenu); };
  $('bLib').onclick = () => {
    const f = $('libP'), mob = innerWidth <= 900;
    const show = mob ? !$('lib').classList.contains('open') || f.classList.contains('folded') : f.classList.contains('folded');
    f.classList.toggle('folded', !show); if (mob) $('lib').classList.toggle('open', show);
    $('bLib').classList.toggle('on', show); if (show) setTimeout(() => $('libSearch').focus(), 0);
  };
  document.querySelectorAll('[data-fold]').forEach(b => b.onclick = () => { const f = $(b.dataset.fold); f.classList.toggle('folded'); if (b.dataset.fold === 'libP') $('bLib').classList.toggle('on', !f.classList.contains('folded')); });
  $('bLib').classList.add('on');
  addEventListener('pointerdown', e => { if (!e.target.closest('.menu,.ndrop')) hideMenus(); });
  const vb = $('valBox');
  vb.onkeydown = e => { e.stopPropagation(); if (e.key === 'Enter') applyEdit(vb.value); if (e.key === 'Escape') endEdit(); };
  vb.onblur = () => setTimeout(endEdit, 120);
  updateSnapText();
  try { const b = localStorage.getItem('et-bg'); if (b) ui.bg = b; } catch (e) { /* default */ }
  view.dataset.bg = ui.bg;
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
  view.classList.toggle('measure', t === 'measure'); endEdit();
  $('stTool').textContent = t === 'measure' ? 'Measure: click two points' : 'Move';
  if (t === 'measure') hint('Click a point, then a second point. Corners snap. Esc to stop.');
  renderProps(); ui.dirty = true;
}
function toggleStyle(on = !styler.on) {
  if (on === styler.on) return;
  ui.sel = []; endEdit();
  if (on) { if (ui.encPanel) toggleEnc(); styler.open(); $('props').classList.add('open'); } else styler.close();
  $('bStyle').classList.toggle('on', styler.on); refreshAll();
}
function toggleEnc() {
  if (styler.on) toggleStyle(false);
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
  const wire = ui.display === 'wire', edges = ui.display !== 'shaded';
  if (styler.on) items.push(...styler.items().map(c => wire ? { ...c, alpha: 0, edgeColor: [0.85, 0.88, 0.92, 0.8] } : { ...c, edges }));
  for (const it of S().inst.values()) {
    if (styler.on || ui.hidden.has(it.uid)) continue;
    const b = it.board, g = ren.upload('b:' + b.id, boardMesh(b, lib.ports));
    const s = selSet.has(it.uid), hv = ui.hover === it.uid || ui.boxHits?.has(it.uid);
    const BM = enc.boardM(it);
    items.push({ g, M: BM, alpha: wire ? 0 : ui.xray && !s ? 0.26 : 1, tint: SEL, tintAmt: s ? 0.3 : hv ? 0.15 : 0, edges: edges || s || hv,
      edgeColor: s ? [0.3, 0.7, 1, 1] : hv ? [0.55, 0.8, 1, 0.9] : wire ? [0.85, 0.88, 0.92, 0.85] : [0.05, 0.06, 0.07, 0.45] });
    if (ui.keep && b.keepouts.length) { const k = keepoutMesh(b); if (k) items.push({ g: ren.upload('k:' + b.id, k), M: BM, alpha: 0.13, noCap: true, noShadow: true, edges: true, edgeColor: [0.91, 0.3, 0.2, 0.45] }); }
  }
  if (!styler.on) for (const c of enc.items(dark, ui.xray)) items.push(wire ? { ...c, alpha: 0, edges: true, edgeColor: [0.85, 0.88, 0.92, 0.7] } : { ...c, edges, tintAmt: 0.08 });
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
  const sb = sceneBox(), shadow = wire || ui.xray ? null : { z: Math.min(0, sb ? sb.min[2] : 0) - 0.05 };
  ren.draw({ shadow, lines: enc.lines(), vp, eye: cam.eye, bg: null, clip, capColor: [0.91, 0.28, 0.22], items, overlay,
    grid: ui.gridOn ? (ui.bg === 'light' ? { data: gridData.data, color: [0.25, 0.27, 0.3, 0.1], major: gridData.major, majorColor: [0.25, 0.27, 0.3, 0.22], axes: gridData.axes }
      : { data: gridData.data, color: [1, 0.97, 0.92, 0.07], major: gridData.major, majorColor: [1, 0.97, 0.92, 0.16], axes: gridData.axes }) : null });
  // move handle and view cube
  const gp = gizmoPivot();
  if (gp) { const D = ui.gz.drag; gizmo.draw(cam, gp, { hover: ui.gz.hover, active: D?.id, label: D?.label, tilt: true }); } else gizmo.clear();
  cube.draw();
  // labels
  const L = $('labels'); L.replaceChildren();
  for (const l of labels) { const s = cam.project(l.p); if (s[2] < 1) L.append(el('div', { class: 'lbl' + (l.soft ? ' soft' : ''), style: `left:${s[0]}px;top:${s[1]}px` }, l.t)); }
  if (ui.hover && !ui.drag && !ui.gz.drag && !ui.gz.hover && ui.tool === 'select' && !ui.sel.includes(ui.hover)) {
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
  const targets = [...S().inst.values()].filter(it => !ui.hidden.has(it.uid) && !styler.on).map(it => {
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

// ---------------- mouse / touch (Fusion scheme) ----------------
// Middle-drag pans, Shift + middle-drag orbits, wheel zooms, double-middle fits. Left click selects,
// left-drag on empty space draws a selection window. Selected parts get the move handle.
function bindPointer() {
  const pts = new Map();
  let mode = null, last = null, downAt = null, moved = 0, pinch = null, press = null, lastMid = 0, touch = false;
  const xy = e => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  cv.addEventListener('contextmenu', e => e.preventDefault());
  cv.addEventListener('auxclick', e => e.preventDefault());
  cv.addEventListener('pointerdown', e => {
    hideMenus(); if (document.activeElement === $('valBox') && !$('valBox').hidden) $('valBox').blur();
    cv.setPointerCapture(e.pointerId);
    const p = xy(e); pts.set(e.pointerId, p); touch = e.pointerType === 'touch';
    if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), c: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] }; mode = 'pinch'; ui.drag = null; ui.gz.drag = null; hideBox(); return; }
    last = p; downAt = p; moved = 0; cam.anim = null;
    if (e.button === 1) {
      e.preventDefault();
      if (performance.now() - lastMid < 350) { lastMid = 0; mode = 'none'; fitView(); return; }
      mode = e.shiftKey ? 'orbit' : 'pan'; view.classList.add(mode === 'orbit' ? 'orbiting' : 'panning'); return;
    }
    if (e.button === 2) { mode = 'ctx'; return; }
    if (ui.nav) { mode = ui.nav; return; }
    if (ui.tool === 'measure') { mode = 'measure'; return; }
    if (enc.placing) { const hc = pick(...p, true); if (hc && enc.placeAt(hc.p)) { mode = 'none'; return; } }
    const gid = ui.tool === 'select' ? gizmo.hit(...p) : null;
    if (gid) { if (startGizmo(gid, p)) { mode = 'gizmo'; return; } mode = 'none'; return; }
    const h = pick(...p), add = e.shiftKey || e.ctrlKey || e.metaKey;
    if (h && ui.sel.includes(h.it.uid) && !add) {
      if (enc.moved()) { hint('Parts can\'t be moved while the case is exploded or tilted. Set Exploded to 0 to move them.'); mode = 'none'; return; }
      const it = h.it; ui.drag = { uid: it.uid, z: h.p[2], off: M.sub(it.pos, h.p), start: [...it.pos], cur: [...it.pos] }; mode = 'drag'; endEdit(); return;
    }
    press = { h, add }; mode = 'press';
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
    if (mode === 'orbit') { cam.orbit(dx, dy); ui.dirty = true; }
    else if (mode === 'pan') { cam.pan(dx, dy); ui.dirty = true; }
    else if (mode === 'drag' && moved > 3) dragTo(p, e.altKey);
    else if (mode === 'gizmo') dragGizmo(p, e.altKey);
    else if (mode === 'measure') hoverAt(p);
    else if (mode === 'press' && moved > 4) { if (touch && !press.h) { mode = 'orbit'; cam.orbit(dx, dy); } else { mode = 'box'; drawBox(downAt, p); } }
    else if (mode === 'box') drawBox(downAt, p);
  });
  const up = e => {
    pts.delete(e.pointerId);
    if (mode === 'pinch') { if (pts.size < 2) mode = null; return; }
    const p = xy(e);
    if (e.button === 1) lastMid = moved <= 3 && (mode === 'pan' || mode === 'orbit') ? performance.now() : 0;
    view.classList.remove('orbiting', 'panning'); if (ui.nav) setNav(ui.nav);
    if (mode === 'drag') {
      const d = ui.drag; ui.drag = null; ui.guides = [];
      if (moved > 3 && d && M.dist(d.cur, d.start) > 1e-6) doc.move(d.uid, d.cur);
      else ui.dirty = true;
    } else if (mode === 'gizmo') endGizmo(p);
    else if (mode === 'press') clickSelect(press);
    else if (mode === 'box') finishBox(downAt, p, press?.add);
    else if (mode === 'ctx' && moved <= 3) openCtx(p);
    else if (mode === 'measure' && moved <= 3) measureClick(p);
    mode = null; press = null;
  };
  cv.addEventListener('pointerup', up);
  cv.addEventListener('pointercancel', up);
  cv.addEventListener('pointerleave', () => { if (!mode) { ui.hover = null; ui.mHover = null; ui.gz.hover = null; view.classList.remove('gzhover'); $('stPos').textContent = ''; ui.dirty = true; } });
  cv.addEventListener('wheel', e => { e.preventDefault(); cam.anim = null; const p = xy(e); cam.zoom(Math.exp(e.deltaY * 0.0012), p[0], p[1]); ui.dirty = true; }, { passive: false });
}
function setNav(m) {
  ui.nav = m; $('nOrbit').classList.toggle('on', m === 'orbit'); $('nPan').classList.toggle('on', m === 'pan');
  view.classList.toggle('orbiting', m === 'orbit'); view.classList.toggle('panning', m === 'pan');
  if (m) hint((m === 'orbit' ? 'Orbit' : 'Pan') + ': drag with the left button. Esc to stop.');
}
function clickSelect(pr) {
  const uid = pr?.h?.it?.uid;
  if (uid) ui.sel = pr.add ? (ui.sel.includes(uid) ? ui.sel.filter(u => u !== uid) : [...ui.sel, uid]) : [uid];
  else if (!pr?.add) ui.sel = [];
  endEdit(); ui.sceneShut = false; renderProps(); renderTree(); renderTimeline(); ui.dirty = true;
}
function hoverAt(p) {
  if (ui.tool === 'measure') {
    ui.mHover = measurePoint(...p);
    $('stPos').textContent = ui.mHover ? `X ${fmt(ui.mHover.p[0])}  Y ${fmt(ui.mHover.p[1])}  Z ${fmt(ui.mHover.p[2])}${ui.mHover.snapped ? '  (corner)' : ''}` : '';
  } else {
    const gh = gizmo.hit(...p);
    if (gh !== ui.gz.hover) { ui.gz.hover = gh; view.classList.toggle('gzhover', !!gh); }
    const h = gh ? null : pick(...p); const nh = h ? h.it.uid : null;
    if (nh !== ui.hover) ui.hover = nh;
    const g = planeAt(p, 0);
    $('stPos').textContent = g ? `X ${fmt(g[0], 1)}  Y ${fmt(g[1], 1)}` : '';
  }
  ui.dirty = true;
}

// ---------------- move handle ----------------
function selParts() { return ui.sel.map(inst).filter(it => it && !ui.hidden.has(it.uid)); }
function selBox(list) {
  const min = [1e9, 1e9, 1e9], max = [-1e9, -1e9, -1e9];
  for (const it of list) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], it.box.min[k]); max[k] = Math.max(max[k], it.box.max[k]); }
  return { min, max };
}
function gizmoPivot() {
  if (ui.tool !== 'select' || enc.moved() || enc.placing || styler?.on) return null;
  const D = ui.gz.drag; if (D) return D.res?.move && D.applied ? M.add(D.c, D.applied) : D.c;
  const list = selParts(); if (!list.length) return null;
  const b = selBox(list); return b.min.map((v, k) => (v + b.max[k]) / 2);
}
function startGizmo(id, p) {
  const list = selParts(); if (!list.length) return false;
  const c = gizmoPivot();
  ui.gz.drag = { id, c, D: beginDrag(id, cam, c, ...p), start: list.map(it => ({ uid: it.uid, pos: [...it.pos], rot: { rx: it.rx || 0, ry: it.ry || 0, rz: it.rz || 0 } })), res: null, out: null };
  endEdit();
  const held = list.filter(it => it.locked.x || it.locked.y || it.locked.z);
  if (held.length && id[0] !== 'r') hint(`${held.map(h => h.name).join(', ')} ${held.length > 1 ? 'are' : 'is'} held by a rule in some directions; the rule wins when you let go.`);
  return true;
}
const step = () => grid();
// Work out new positions and rotations for the parts from where they started.
function poseFrom(start, c, res, free) {
  const out = []; let applied = null, shown = '';
  if (res.move) {
    let v = [...res.move];
    if (res.k !== undefined) { let d = res.d; if (!free) d = Math.round(d / step()) * step(); v = [0, 0, 0]; v[res.k] = d; shown = `${fmt(d, 2)} mm`; }
    else { if (!free) v = v.map(x => Math.round(x / step()) * step()); shown = `${fmt(M.len(v), 2)} mm`; }
    applied = v;
    for (const s of start) out.push({ uid: s.uid, pos: M.add(s.pos, v), rot: { ...s.rot } });
  } else {
    let deg = res.deg; if (!free) deg = Math.round(deg / ui.angleStep) * ui.angleStep;
    shown = `${fmt(deg, 1)}°`;
    const Rd = axisRot(res.axis, deg);
    for (const s of start) {
      const R = M.mul(Rd, rotM(s.rot)), e = eulerZYX(R);
      out.push({ uid: s.uid, pos: M.add(c, M.xdir(Rd, M.sub(s.pos, c))), rot: { rx: e.rx, ry: e.ry, rz: e.rz } });
    }
    applied = deg;
  }
  return { out, applied, shown };
}
function previewPose(out) {
  for (const q of out) { const it = inst(q.uid); if (!it) continue; it.pos = q.pos; it.rx = q.rot.rx; it.ry = q.rot.ry; it.rz = q.rot.rz; place(it); }
}
function dragGizmo(p, free) {
  const G = ui.gz.drag; if (!G) return;
  G.res = updateDrag(G.D, cam, ...p);
  const r = poseFrom(G.start, G.c, G.res, free);
  G.out = r.out; G.applied = r.applied; G.label = { t: r.shown, x: p[0], y: p[1] };
  previewPose(r.out);
  $('stPos').textContent = (G.res.move ? 'Move ' : 'Rotate ') + r.shown + (free ? '  (free)' : '');
  ui.dirty = true;
}
function endGizmo(p) {
  const G = ui.gz.drag; ui.gz.drag = null;
  if (!G?.out || !G.res) { ui.dirty = true; return; }
  const same = G.out.every((q, i) => { const s = G.start[i]; return M.dist(q.pos, s.pos) < 1e-6 && ['rx', 'ry', 'rz'].every(k => Math.abs(q.rot[k] - s.rot[k]) < 1e-6); });
  if (same) { doc.rebuild(); ui.dirty = true; return; }
  doc.pose(G.out);
  // a box to type an exact distance or angle, for single-direction moves and turns
  if (G.res.k !== undefined || G.res.axis !== undefined) {
    const val = G.res.k !== undefined ? G.applied[G.res.k] : G.applied;
    beginEdit({ start: G.start, c: G.c, k: G.res.k, axis: G.res.axis, unit: G.res.k !== undefined ? 'mm' : '°' }, val, p);
  }
}
function beginEdit(E, val, p) {
  ui.edit = E; const vb = $('valBox');
  vb.value = fmt(val, 2) + (E.unit === '°' ? '°' : ' mm'); vb.hidden = false;
  const W = view.clientWidth, H = view.clientHeight;
  vb.style.left = Math.min(W - 110, p[0] + 18) + 'px'; vb.style.top = Math.min(H - 60, p[1] + 10) + 'px';
  vb.title = (E.unit === '°' ? 'Angle' : 'Distance') + ': type an exact value and press Enter';
  setTimeout(() => { vb.focus({ preventScroll: true }); vb.select(); }, 0);
}
function applyEdit(txt) {
  const E = ui.edit; if (!E) return;
  const r = tryExpr(String(txt).replace(/mm|°|deg/gi, '').trim(), P());
  if (r.err) { toast(r.err); return; }
  const res = E.unit === '°' ? { axis: E.axis, deg: r.v } : (() => { const v = [0, 0, 0]; v[E.k] = r.v; return { move: v, k: E.k, d: r.v }; })();
  const { out } = poseFrom(E.start, E.c, res, true);
  doc.pose(out); endEdit();
}
function endEdit() { ui.edit = null; const vb = $('valBox'); if (!vb.hidden) { vb.hidden = true; } }

// ---------------- window selection ----------------
function drawBox(a, b) {
  const bx = $('boxSel'), cross = b[0] < a[0];
  bx.hidden = false; bx.classList.toggle('cross', cross);
  Object.assign(bx.style, { left: Math.min(a[0], b[0]) + 'px', top: Math.min(a[1], b[1]) + 'px', width: Math.abs(b[0] - a[0]) + 'px', height: Math.abs(b[1] - a[1]) + 'px' });
  ui.boxHits = new Set(boxHits(a, b)); ui.dirty = true;
}
function hideBox() { $('boxSel').hidden = true; ui.boxHits = null; }
// Left-to-right picks parts fully inside the window; right-to-left picks anything it touches.
function boxHits(a, b) {
  if (styler.on) return [];
  const cross = b[0] < a[0], x0 = Math.min(a[0], b[0]), x1 = Math.max(a[0], b[0]), y0 = Math.min(a[1], b[1]), y1 = Math.max(a[1], b[1]);
  const out = [];
  for (const it of S().inst.values()) {
    if (ui.hidden.has(it.uid)) continue;
    const BM = enc.boardM(it), bb = it.board.box, q = [];
    for (let c = 0; c < 8; c++) q.push(cam.project(M.xform(BM, [c & 1 ? bb.max[0] : bb.min[0], c & 2 ? bb.max[1] : bb.min[1], c & 4 ? bb.max[2] : bb.min[2]])));
    const inR = v => v[0] >= x0 && v[0] <= x1 && v[1] >= y0 && v[1] <= y1;
    const inside = q.every(inR), touch = inside || rectHitsHull([x0, y0, x1, y1], hull(q));
    if (cross ? touch : inside) out.push(it.uid);
  }
  return out;
}
function hull(P) {
  const p = P.map(v => [v[0], v[1]]).sort((a, b) => a[0] - b[0] || a[1] - b[1]), cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], hi = [];
  for (const v of p) { while (lo.length > 1 && cr(lo[lo.length - 2], lo[lo.length - 1], v) <= 0) lo.pop(); lo.push(v); }
  for (const v of p.reverse()) { while (hi.length > 1 && cr(hi[hi.length - 2], hi[hi.length - 1], v) <= 0) hi.pop(); hi.push(v); }
  return lo.slice(0, -1).concat(hi.slice(0, -1));
}
// Separating-axis test between a screen rectangle and a convex polygon.
function rectHitsHull([x0, y0, x1, y1], H) {
  if (H.length < 3) return false;
  const R = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  const sep = (A, B) => { for (let i = 0; i < A.length; i++) { const a = A[i], b = A[(i + 1) % A.length], n = [a[1] - b[1], b[0] - a[0]];
    const pa = A.map(v => v[0] * n[0] + v[1] * n[1]), pb = B.map(v => v[0] * n[0] + v[1] * n[1]);
    if (Math.max(...pa) < Math.min(...pb) || Math.max(...pb) < Math.min(...pa)) return true; } return false; };
  return !sep(R, H) && !sep(H, R);
}
function finishBox(a, b, add) {
  const hits = boxHits(a, b); hideBox();
  ui.sel = add ? [...new Set([...ui.sel, ...hits])] : hits;
  endEdit(); ui.sceneShut = false; renderProps(); renderTree(); renderTimeline(); ui.dirty = true;
}

// ---------------- menus ----------------
function hideMenus() { for (const id of ['mDisplay', 'mGrid', 'ctx']) $(id).hidden = true; }
function toggleMenu(id, build) { const m = $(id), was = !m.hidden; hideMenus(); if (was) return; m.replaceChildren(...build()); m.hidden = false; }
function mItem(t, fn, { check, kb, bad, off } = {}) {
  return el('button', { role: 'menuitem', class: bad ? 'bad' : '', disabled: off, onclick: () => { hideMenus(); fn(); } },
    el('span', { class: 'ck' }, check === undefined ? '' : check ? '✓' : ''), el('span', {}, t), kb ? el('span', { class: 'kb' }, kb) : null);
}
function displayMenu() {
  const set = v => { ui.display = v; ui.dirty = true; };
  return [el('div', { class: 'mh' }, 'VISUAL STYLE'),
    mItem('Shaded', () => set('shaded'), { check: ui.display === 'shaded' }),
    mItem('Shaded with visible edges', () => set('edges'), { check: ui.display === 'edges' }),
    mItem('Wireframe', () => set('wire'), { check: ui.display === 'wire' }),
    el('div', { class: 'mh' }, 'BACKGROUND'),
    ...[['fusion', 'Fusion blue-grey'], ['light', 'Light'], ['warm', 'Warm dark'], ['dark', 'Dark']].map(([k, t]) => mItem(t, () => setBg(k), { check: ui.bg === k })),
    el('hr'),
    mItem('X-ray', () => $('bXray').click(), { check: ui.xray, kb: 'X' }),
    mItem('Keep-out zones', () => $('bKeep').click(), { check: ui.keep, kb: 'K' }),
    mItem('Show all hidden parts', showAll, { off: !ui.hidden.size && !(enc.partList().some(p => p.hidden)) })];
}
function gridMenu() {
  const g = el('input', { type: 'text', value: P().grid?.expr ?? '1', 'aria-label': 'Move step in mm', inputmode: 'decimal' });
  g.onchange = () => { const r = tryExpr(g.value, P()); if (r.err || r.v <= 0) { toast(r.err || 'Use a step above 0'); return; } doc.setParam('grid', { expr: g.value.trim() }); updateSnapText(); };
  const a = el('input', { type: 'text', value: String(ui.angleStep), 'aria-label': 'Angle step in degrees', inputmode: 'decimal' });
  a.onchange = () => { const v = parseFloat(a.value); if (!(v > 0)) { toast('Use an angle above 0'); return; } ui.angleStep = v; updateSnapText(); };
  for (const i of [g, a]) i.onkeydown = e => { e.stopPropagation(); if (e.key === 'Enter') i.blur(); };
  return [mItem('Show grid', () => { ui.gridOn = !ui.gridOn; ui.dirty = true; }, { check: ui.gridOn }),
    el('hr'), el('div', { class: 'mh' }, 'SNAPS'),
    el('label', { class: 'mi' }, el('span', {}, 'Move step (mm)'), g),
    el('label', { class: 'mi' }, el('span', {}, 'Angle step (°)'), a),
    el('div', { class: 'mh', style: 'text-transform:none;letter-spacing:0' }, 'Hold Alt while dragging to move freely.')];
}
// Full screen: in Fusion the add-in grows the palette to fill the screen; in a browser, real full screen.
let full = false;
function setFullIcon(on) { full = on; $('bFull').title = on ? 'Exit full screen' : 'Full screen'; $('bFull').classList.toggle('on', on);
  $('bFull').firstElementChild.innerHTML = on ? '<path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/>' : '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>'; }
async function toggleFull() {
  if (fusion) {
    try { const r = await setWindow(full ? 'restore' : 'max'); setFullIcon(!!r.max); }
    catch (e) { toast('Full screen needs the updated add-in: stop it and run it again (Utilities → Add-ins). You can also drag the window\'s edges to resize it.'); }
    return;
  }
  try { if (document.fullscreenElement) await document.exitFullscreen(); else await document.documentElement.requestFullscreen(); }
  catch (e) { toast('This view can\'t go full screen. Open the demo in its own tab to use it.'); }
}
// Hide or show the floating panels to see the whole model.
function togglePanels() { ui.panelsOff = !ui.panelsOff; view.classList.toggle('noPanels', ui.panelsOff); $('nPanels').classList.toggle('on', ui.panelsOff); $('nPanels').title = ui.panelsOff ? 'Show the panels (Tab)' : 'Hide the panels (Tab)'; }
// The right-hand dialog can be dragged by its title bar and folded to just the title; double-click the title bar to put it back.
function bindPropsDrag() {
  const box = $('props');
  try { const p = JSON.parse(localStorage.getItem('et-props') || 'null'); if (p) ui.propsPos = p; } catch (e) { /* default spot */ }
  placeProps();
  new ResizeObserver(placeProps).observe(view);
  box.addEventListener('pointerdown', e => {
    const head = e.target.closest('.dlgHead'); if (!head || e.target.closest('button')) return;
    e.preventDefault();
    const r = box.getBoundingClientRect(), vr = view.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top;
    const move = ev => { ui.propsPos = { x: ev.clientX - vr.left - dx, y: ev.clientY - vr.top - dy }; placeProps(); };
    const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); try { localStorage.setItem('et-props', JSON.stringify(ui.propsPos)); } catch (er) { /* not kept */ } };
    addEventListener('pointermove', move); addEventListener('pointerup', up);
  });
  box.addEventListener('dblclick', e => { if (!e.target.closest('.dlgHead') || e.target.closest('button')) return; ui.propsPos = null; try { localStorage.removeItem('et-props'); } catch (er) { /* fine */ } placeProps(); });
}
function placeProps() {
  const box = $('props'), p = ui.propsPos;
  if (!p || innerWidth <= 900) { box.style.cssText = ''; return; }
  const W = view.clientWidth, H = view.clientHeight, w = box.offsetWidth || 318;
  const x = Math.max(0, Math.min(W - w, p.x)), y = Math.max(0, Math.min(H - 60, p.y));
  Object.assign(box.style, { left: x + 'px', top: y + 'px', right: 'auto', bottom: 'auto', maxHeight: (H - y - 30) + 'px', height: 'auto' });
}
function setBg(k) { ui.bg = k; view.dataset.bg = k; try { localStorage.setItem('et-bg', k); } catch (e) { /* not kept */ } ui.dirty = true; }
function updateSnapText() { $('stSnap').textContent = `Snap ${fmt(grid(), 2)} mm · ${fmt(ui.angleStep, 1)}° · hold Alt to move freely`; }
function openCtx(p) {
  const h = pick(...p), m = $('ctx'), items = [];
  if (h) {
    const it = h.it;
    if (!ui.sel.includes(it.uid)) { ui.sel = [it.uid]; refreshAll(); }
    const one = ui.sel.length === 1;
    items.push(el('div', { class: 'mh' }, one ? it.name.toUpperCase() : ui.sel.length + ' PARTS'));
    if (one) items.push(mItem('Turn 90°', () => rotate(it, 90), { kb: 'R' }), mItem('Upside down', () => flip(it, !it.flip), { kb: 'F' }));
    if (selParts().some(q => Math.abs(q.rx || 0) > 1e-6 || Math.abs(q.ry || 0) > 1e-6)) items.push(mItem('Lay flat', layFlat));
    if (one) items.push(mItem('Duplicate', () => duplicate(it), { kb: 'D' }));
    items.push(el('hr'), mItem('Hide', toggleHideSel, { kb: 'V' }), mItem('Isolate', isolateSel));
    if (ui.hidden.size) items.push(mItem('Show all', showAll));
    items.push(mItem('Look at', lookAtSel), el('hr'), mItem('Delete', deleteSel, { kb: 'Del', bad: true }));
  } else {
    items.push(mItem('Fit', fitView, { kb: 'F6' }), mItem('Home view', homeView));
    if (ui.hidden.size || enc.partList().some(q => q.hidden)) items.push(mItem('Show all', showAll));
    items.push(el('hr'), mItem('Measure', () => setTool('measure'), { kb: 'I' }), mItem('Section analysis', toggleSection, { kb: 'C' }),
      mItem(ui.encPanel ? 'Close enclosure' : 'Enclosure', toggleEnc, { kb: 'E' }));
    if (S().inst.size > 1) items.push(mItem('Auto-pack', autoPack, { kb: 'A' }));
  }
  m.replaceChildren(...items); m.hidden = false;
  const W = view.clientWidth, H = view.clientHeight, w = m.offsetWidth, hh = m.offsetHeight;
  m.style.left = Math.min(p[0], W - w - 4) + 'px'; m.style.top = Math.min(p[1], H - hh - 4) + 'px';
}
function toggleHideSel() {
  const list = ui.sel.filter(u => inst(u)); if (!list.length) return;
  const allHidden = list.every(u => ui.hidden.has(u));
  for (const u of list) allHidden ? ui.hidden.delete(u) : ui.hidden.add(u);
  if (!allHidden) ui.sel = [];
  refreshAll();
}
function isolateSel() { for (const it of S().inst.values()) if (!ui.sel.includes(it.uid)) ui.hidden.add(it.uid); else ui.hidden.delete(it.uid); if (enc.state.show) { enc.state.show = false; } refreshAll(); hint('Isolated. Right-click empty space → Show all to bring everything back.'); }
function showAll() { ui.hidden.clear(); enc.state.hide.clear(); enc.state.show = true; enc.state.lid = true; refreshAll(); }
function lookAtSel() {
  const list = selParts(); if (!list.length) return;
  const b = selBox(list), up = M.xdir(list[0].M, [0, 0, 1]), v = cam.lookFrom(up);
  cam.animTo(cam.fitGoal(b, v.az, v.el)); ui.dirty = true;
}
function layFlat() {
  const list = selParts(); if (!list.length) return;
  doc.pose(list.map(it => {
    const probe = { ...it, rx: 0, ry: 0, pos: [...it.pos] }; place(probe);
    return { uid: it.uid, pos: [it.pos[0], it.pos[1], it.pos[2] + it.box.min[2] - probe.box.min[2]], rot: { rx: 0, ry: 0, rz: it.rz || 0 } };
  }));
}

// ---------------- browser tree ----------------
function renderTree() {
  const T = $('tree'); if (!T || !doc) return;
  const eye = (hidden, fn, label) => el('button', { class: 'eye', title: hidden ? 'Show' : 'Hide', 'aria-label': (hidden ? 'Show ' : 'Hide ') + label, onclick: e => { e.stopPropagation(); fn(); } }, icon(hidden ? 'eyeOff' : 'eye'));
  const node = (key, label, ic, { kids, hidden, onEye, onClick, sel, count } = {}) => {
    const shut = ui.fold.has(key);
    const row = el('div', { class: 'tn' + (shut ? ' shut' : '') + (hidden ? ' hid' : '') + (sel ? ' sel' : ''), onclick: onClick || (kids ? () => { shut ? ui.fold.delete(key) : ui.fold.add(key); renderTree(); } : null) },
      kids ? el('button', { class: 'tw', 'aria-label': shut ? 'Expand' : 'Collapse', onclick: e => { e.stopPropagation(); shut ? ui.fold.delete(key) : ui.fold.add(key); renderTree(); } }, icon('chev')) : el('span', { class: 'tw' }),
      el('span', { class: 'ic' }, icon(ic)), el('span', { class: 'nm', title: label }, label), count !== undefined ? el('span', { class: 'ct' }, String(count)) : null,
      onEye ? eye(hidden, onEye, label) : null);
    return el('li', {}, row, kids && !shut ? el('ul', {}, ...kids) : null);
  };
  const parts = [...S().inst.values()];
  const boardKids = parts.map(it => node('b:' + it.uid, it.name, 'board', { hidden: ui.hidden.has(it.uid), sel: ui.sel.includes(it.uid),
    onEye: () => { ui.hidden.has(it.uid) ? ui.hidden.delete(it.uid) : ui.hidden.add(it.uid); ui.sel = ui.sel.filter(u => !ui.hidden.has(u)); refreshAll(); },
    onClick: e => { const u = it.uid; ui.sel = e.shiftKey || e.ctrlKey || e.metaKey ? (ui.sel.includes(u) ? ui.sel.filter(x => x !== u) : [...ui.sel, u]) : [u]; ui.sceneShut = false; endEdit(); refreshAll(); } }));
  const allHid = parts.length && parts.every(it => ui.hidden.has(it.uid));
  const top = [node('boards', 'Boards', 'folder', { kids: boardKids, count: parts.length, hidden: allHid,
    onEye: parts.length ? () => { if (allHid) ui.hidden.clear(); else parts.forEach(it => ui.hidden.add(it.uid)); ui.sel = []; refreshAll(); } : null })];
  if (S().enclosure) {
    const E = enc.state, pl = enc.partList();
    top.push(node('case', 'Enclosure', 'case', { hidden: !E.show, count: pl.length, onEye: () => { E.show = !E.show; refreshAll(); },
      kids: pl.map(p => node('c:' + p.key, p.name, 'body', { hidden: !E.show || p.hidden, onEye: () => { if (!E.show) E.show = true; enc.toggleHide(p.key); renderTree(); },
        onClick: () => { if (!ui.encPanel) toggleEnc(); } })) }));
  }
  T.replaceChildren(el('ul', { class: 'tree' }, node('root', 'Workspace', 'folder', { kids: top })));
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
    if (ctrl && k === 'a') { e.preventDefault(); ui.sel = [...S().inst.keys()].filter(u => !ui.hidden.has(u)); refreshAll(); return; }
    if (ctrl) return;
    const one = ui.sel.length ? inst(ui.sel[ui.sel.length - 1]) : null;
    switch (e.key) {
      case 'Delete': case 'Backspace': deleteSel(); break;
      case 'Escape': hideMenus(); if (ui.edit) { endEdit(); break; } if (ui.nav) { setNav(null); break; } if (enc.cancelPlacing()) break; if (ui.mFirst) ui.mFirst = null; else if (ui.tool !== 'select') setTool('select'); else { ui.sel = []; refreshAll(); } ui.dirty = true; break;
      case 'ArrowLeft': case 'ArrowRight': case 'ArrowUp': case 'ArrowDown': case 'PageUp': case 'PageDown': {
        if (!ui.sel.length) return; e.preventDefault();
        const s = grid() * (e.shiftKey ? 10 : 1), dv = { ArrowLeft: [-s, 0, 0], ArrowRight: [s, 0, 0], ArrowUp: [0, s, 0], ArrowDown: [0, -s, 0], PageUp: [0, 0, s], PageDown: [0, 0, -s] }[e.key];
        nudge(dv); break;
      }
      case 'F6': e.preventDefault(); fitView(); break;
      case 'Tab': e.preventDefault(); togglePanels(); break;
      case 'Home': homeView(); break;
      case '1': homeView(); break;
      case '2': stdView('top'); break;
      case '3': stdView('front'); break;
      case '4': stdView('right'); break;
      case '?': openHelp(); break;
      default:
        if (k === 'r' && one) rotate(one, e.shiftKey ? -90 : 90);
        else if (k === 'f' && one) flip(one, !one.flip);
        else if (k === 'd' && one) duplicate(one);
        else if (k === 'v') toggleHideSel();
        else if (k === 'm') setTool('select');
        else if (k === 'i') setTool(ui.tool === 'measure' ? 'select' : 'measure');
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
  doc.addOp('add', { uid, board: it.board.id, name: it.name + ' copy', x: fmt(it.pos[0] + (it.box.max[0] - it.box.min[0]) + gap), y: fmt(it.pos[1]), z: fmt(it.pos[2]), rx: fmt(it.rx || 0), ry: fmt(it.ry || 0), rz: fmt(it.rz), flip: it.flip });
  ui.sel = [uid]; refreshAll();
}
function deleteSel() {
  if (!ui.sel.length) return;
  const ids = [...ui.sel];
  doc.commit(d => { for (const uid of ids) { d.ops.splice(d.cursor, 0, { type: 'remove', args: { uid } }); d.cursor++; } });
  ui.sel = []; refreshAll();
}

// ---------------- details panel ----------------
// The right-hand panel is a Fusion-style command dialog: title bar, scrolling body, close button.
function renderProps() {
  const box = $('props'); box.replaceChildren(el('button', { class: 'b closeP', onclick: () => box.classList.remove('open') }, 'Close'));
  if (typeof renderTree === 'function' && doc) renderTree();
  const body = [];
  let title = 'WORKSPACE', ic = 'case', close = () => { ui.sceneShut = true; renderProps(); };
  const sel = ui.sel.map(inst).filter(Boolean);
  if (styler?.on) { title = 'STYLE A PART'; ic = 'grid'; close = () => toggleStyle(false); body.push(styler.panel()); }
  else if (ui.encPanel) { title = 'ENCLOSURE'; ic = 'case'; close = toggleEnc; body.push(enc.panel()); }
  else if (sel.length === 1) { title = 'PART · ' + sel[0].name.toUpperCase(); ic = 'move'; close = () => { ui.sel = []; endEdit(); refreshAll(); }; body.push(...partPanel(sel[0])); }
  else if (sel.length > 1) { title = sel.length + ' PARTS SELECTED'; ic = 'link'; close = () => { ui.sel = []; endEdit(); refreshAll(); }; body.push(rulesPanel(sel)); }
  else if (!ui.sceneShut) body.push(scenePanel());
  if (ui.section.on) { body.unshift(sectionPanel()); if (!body[1]) { title = 'SECTION ANALYSIS'; ic = 'grid'; close = toggleSection; } }
  if (ui.tool === 'measure') { body.unshift(measurePanel()); title = 'MEASURE'; ic = 'edit'; close = () => setTool('select'); }
  if (!body.length) return;
  box.append(el('div', { class: 'dlgP' },
    el('div', { class: 'dlgHead', title: 'Drag to move · double-click to put back' }, icon(ic), el('span', {}, title),
      el('button', { class: 'x fold', title: ui.propsMin ? 'Expand' : 'Fold up', 'aria-label': ui.propsMin ? 'Expand' : 'Fold up', onclick: () => { ui.propsMin = !ui.propsMin; renderProps(); } }, icon('chev')),
      el('button', { class: 'x', title: 'Close', 'aria-label': 'Close', onclick: close }, icon('x'))),
    ui.propsMin ? null : el('div', { class: 'dlgScroll' }, ...body)));
  box.classList.toggle('min', !!ui.propsMin);
}
function sec(title, ...kids) { return el('div', { class: 'sec' }, title ? el('h2', {}, title) : null, ...kids); }
function scenePanel() {
  const b = sceneBox(), n = S().inst.size;
  return sec(null,
    n ? el('dl', { class: 'kv' }, el('dt', {}, 'Parts'), el('dd', {}, String(n)), el('dt', {}, 'Overall size'), el('dd', {}, `${fmt(b.max[0] - b.min[0], 1)} × ${fmt(b.max[1] - b.min[1], 1)} × ${fmt(b.max[2] - b.min[2], 1)} mm`)) : null,
    el('p', { class: 'note' }, 'Click a part to select it. Drag the arrows to slide it, the arcs to rotate it, the squares to move it on a plane. Shift-click a second part to line them up with rules.'),
    el('p', { class: 'note' }, 'Middle-drag to pan, Shift + middle-drag to orbit, scroll to zoom. Click the cube to look from a side, edge or corner.'),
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
  const pos = el('div', { class: 'sec' }, el('p', { class: 'note' }, b.name));
  pos.append(field({ label: 'Name', type: 'text' }, it.name, P(), v => v && setStep('rename', it.uid, { name: v })));
  for (const [k, i] of [['x', 0], ['y', 1], ['z', 2]]) {
    pos.append(field({ ...FIELDS[k] }, it.locked[k] ? fmt(it.pos[i]) : it.ex[k], P(), v => {
      const cur = { x: it.ex.x, y: it.ex.y, z: it.ex.z }; cur[k] = v; setStep('move', it.uid, cur);
    }));
    if (it.locked[k]) pos.append(el('div', { class: 'lock' }, `${k.toUpperCase()} is held by a rule (see below).`));
  }
  for (const k of ['rx', 'ry', 'rz']) pos.append(field({ ...FIELDS[k] }, it.ex[k] ?? '0', P(), v => setStep('rotate', it.uid, { rx: it.ex.rx ?? '0', ry: it.ex.ry ?? '0', rz: it.ex.rz ?? '0', [k]: v })));
  pos.append(field({ label: 'Upside down', type: 'bool' }, it.flip, P(), v => flip(it, v)));
  pos.append(el('p', { class: 'note' }, 'Drag the handle in the view to move or rotate. After a drag, type an exact value in the box beside it.'));
  pos.append(el('div', { class: 'btns' },
    el('button', { class: 'b', title: 'Rotate 90° about Z (R)', onclick: () => rotate(it, 90) }, 'Turn 90°'),
    el('button', { class: 'b', title: 'Clear the tilt and sit it flat', disabled: !(Math.abs(it.rx || 0) > 1e-6 || Math.abs(it.ry || 0) > 1e-6), onclick: layFlat }, 'Lay flat'),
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
      el('span', { class: 'tlName' }, `${i + 1}. ${doc.opText(op)}`),
      el('button', { class: 'st', title: 'Edit this step', onclick: () => editStep(i) }, icon('edit'), el('span', {}, 'Edit')),
      el('button', { class: 'st', title: op.off ? 'Switch this step back on' : 'Skip this step without deleting it', onclick: () => doc.toggleOp(i) }, icon('eye'), el('span', {}, op.off ? 'Switch on' : 'Switch off')),
      el('button', { class: 'st', title: 'Roll the marker to just after this step', onclick: () => doc.setCursor(i + 1) }, icon('flag'), el('span', {}, 'Roll here')),
      el('button', { class: 'st bad', title: 'Delete this step', onclick: () => { ui.step = -1; doc.deleteOp(i); } }, icon('trash'), el('span', {}, 'Delete'))); };
  d.ops.forEach((op, i) => {
    if (i === d.cursor) box.append(el('span', { class: 'marker', title: 'Timeline marker: steps after it are not applied' }));
    const T = OPS[op.type] || {}, bad = errs[i];
    const chip = el('button', { class: 'st' + (i >= d.cursor ? ' later' : '') + (op.off ? ' off' : '') + (bad ? ' bad' : '') + (ui.step === i ? ' sel' : ''),
      title: `${i + 1}. ${doc.opText(op)}\n` + (bad ? bad.join('\n') + '\n' : '') + 'Click for options, double-click to edit', 'aria-label': `Step ${i + 1}: ${doc.opText(op)}`, ondblclick: () => editStep(i),
      onclick: () => {
        box.querySelector('.acts')?.remove(); box.querySelectorAll('.st.sel').forEach(c => c.classList.remove('sel'));
        if (ui.step === i) { ui.step = -1; return; }
        ui.step = i; chip.classList.add('sel'); chip.after(actions(i));
        const u = op.args.uid || op.args.a; if (u && inst(u)) { ui.sel = [u]; renderProps(); ui.dirty = true; }
      } }, icon(T.icon || 'flag'), el('span', { class: 'n' }, String(i + 1)));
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
  const keys = [['Middle-drag', 'Pan'], ['Shift + middle-drag', 'Orbit'], ['Scroll', 'Zoom'], ['Double-click middle / F6', 'Fit'], ['ViewCube', 'Click a face, edge or corner; drag to orbit'],
    ['Click / Shift-click', 'Select / add to selection'], ['Drag on empty space', 'Window select (left to right: fully inside; right to left: touching)'],
    ['Handle arrows / arcs / squares', 'Slide / rotate / move on a plane (hold Alt for no snapping)'], ['Drag a selected part', 'Slide it flat, snapping to other parts\' edges'],
    ['Right-click', 'Menu'], ['Arrows, PageUp/Down', 'Nudge by the grid (Shift = ×10)'], ['R / Shift+R', 'Turn 90°'], ['F', 'Upside down'],
    ['D', 'Duplicate'], ['V', 'Hide / show'], ['Delete', 'Delete'], ['M', 'Move'], ['I', 'Measure'], ['C', 'Section analysis'], ['X', 'X-ray'], ['K', 'Keep-out zones'], ['P', 'Parameters'], ['E', 'Enclosure'], ['A', 'Auto-pack'],
    ['Home / 2 3 4', 'Home view / top, front, right'], ['Ctrl+Z / Ctrl+Y', 'Undo / redo']];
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
window.__toolkit = { enc: () => enc, gizmo: () => gizmo,  get doc() { return doc; }, get ui() { return ui; }, cam, setTool, toggleSection, addBoard };
