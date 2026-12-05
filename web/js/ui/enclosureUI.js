// Enclosure panel and preview: rebuilds the case when the design changes, draws it,
// shows warnings and the shopping list, exploded view, overhang check and export.
import * as M from '../core/mat.js';
import { fmt } from '../core/expr.js';
import { rgb } from '../core/geom.js';
import { stl, zip } from '../core/export.js';
import { fusion, saveFile, buildInFusion } from '../bridge.js';
import { packRecipes } from '../core/recipe.js';
import { FIELDS, DEFAULTS, plan, build, overhangs, boardSolid } from '../tools/enclosure.js';
import { TOOLS, SECTIONS } from '../tools/features/index.js';
import { wallFrame } from '../tools/features/util.js';

export function createEnclosureUI(api) {
  const { doc, lib, tune, ren, el, field } = api;
  const E = { tab: 'case', placing: null, openF: null, routes: true, key: null, plan: null, parts: [], ver: 0, timer: 0, building: false, err: null, explode: 0, show: true, lid: true, over: false, overCache: {}, hide: new Set() };

  function inputsKey() {
    const st = doc.state; if (!st.enclosure) return null;
    const boards = [...st.inst.values()].map(i => [i.uid, i.board.id, i.pos.map(v => +v.toFixed(3)), +i.rz.toFixed(2), +(i.rx || 0).toFixed(2), +(i.ry || 0).toFixed(2), i.flip]);
    return JSON.stringify([st.enclosure.args, doc.d.params, boards]);
  }
  function update() {
    const k = inputsKey();
    if (!k) { if (E.parts.length) { drop(); E.parts = []; E.plan = null; E.key = null; api.redraw(); } return; }
    if (k === E.key) return;
    E.key = k; E.building = true; api.refreshPanel();
    clearTimeout(E.timer);
    E.timer = setTimeout(() => {
      const t0 = performance.now();
      try {
        const P = plan(doc.state.inst.values(), doc.state.enclosure.args, doc.d.params, lib, tune);
        const out = build(P, tune);
        drop(); E.ver++;
        E.plan = P; E.err = null; E.overCache = {};
        E.parts = out.parts.map(p => ({ ...p, mesh: toMesh(p.solid, p.extra ? { light: '#5d6670' } : tune.plastic) }));
        E.ms = Math.round(performance.now() - t0);
      } catch (e) { console.error(e); E.err = 'Could not build the enclosure: ' + e.message; }
      E.building = false; api.redraw(); api.refreshPanel();
    }, 140);
  }
  function drop() { for (const p of E.parts) { ren.drop('e:' + E.ver + ':' + p.key); ren.drop('eo:' + E.ver + ':' + p.key); } }

  // -------- meshes
  function toMesh(solid, plastic) {
    const tris = solid.triangles(), n = tris.length, pos = new Float32Array(n * 9), nrm = new Float32Array(n * 9), col = new Float32Array(n * 9);
    const c = rgb(plastic.light);
    tris.forEach((tr, i) => { for (let v = 0; v < 3; v++) { pos.set(tr.t[v], i * 9 + v * 3); nrm.set(tr.n, i * 9 + v * 3); col.set(c, i * 9 + v * 3); } });
    const idx = new Uint32Array(n * 3); for (let i = 0; i < n * 3; i++) idx[i] = i;
    return { pos, nrm, col, idx, lines: featureEdges(tris) };
  }
  // Lines where two faces meet at a real angle (not the extra splits the boolean maths leaves on flat faces).
  function featureEdges(tris) {
    const key = v => v.map(x => Math.round(x * 200)).join(','), map = new Map(), out = [];
    for (const tr of tris) for (let e = 0; e < 3; e++) {
      const a = tr.t[e], b = tr.t[(e + 1) % 3], ka = key(a), kb = key(b), k = ka < kb ? ka + '|' + kb : kb + '|' + ka;
      const m = map.get(k); if (m) m.n.push(tr.n); else map.set(k, { a, b, n: [tr.n] });
    }
    for (const { a, b, n } of map.values()) if (n.length === 2 && M.dot(n[0], n[1]) < 0.94) out.push(...a, ...b);
    return new Float32Array(out);
  }
  function overMesh(p) {
    const k = p.key; if (E.overCache[k]) return E.overCache[k];
    if (p.print === 'asis') return (E.overCache[k] = { mesh: p.mesh, area: 0 });
    const o = overhangs(p.solid, p.print, tune), m = p.mesh, col = new Float32Array(m.col), red = rgb('#e8251a');
    o.flags.forEach((f, i) => { if (f) for (let v = 0; v < 3; v++) col.set(red, i * 9 + v * 3); });
    return (E.overCache[k] = { mesh: { ...m, col }, area: o.area });
  }

  // -------- placement in the view: exploded view and tilt
  const height = () => E.plan ? E.plan.outer.max[2] - E.plan.outer.min[2] : 0;
  function partM(p) {
    let m = M.ident();
    if (E.explode > 0 && E.plan) {
      const H = height(), e = E.explode;
      if (p.key.startsWith('lid')) m = M.trans(0, 0, e * (H * 1.0 + 12));
      if (p.piece !== undefined && E.plan.split) { const d = [0, 0, 0]; d[E.plan.split.k] = e * 14 * (p.piece - (p.of - 1) / 2); m = M.mul(M.trans(...d), m); }
    }
    return m;
  }
  function boardM(it) {
    let m = it.M;
    if (E.show && E.plan?.tiltM) m = M.mul(E.plan.tiltM, m);
    if (E.show && E.explode > 0 && E.plan) m = M.mul(M.trans(0, 0, E.explode * (height() * 0.5 + 6)), m);
    return m;
  }
  const moved = () => E.show && E.plan && (E.explode > 0 || E.plan.tiltM);
  function items(dark, xray) {
    if (!E.show || !E.parts.length) return [];
    const out = [];
    for (const p of E.parts) {
      if (!E.lid && p.key.startsWith('lid')) continue;
      if (E.hide.has(p.key)) continue;
      const src = E.over ? overMesh(p).mesh : p.mesh;
      const g = ren.upload((E.over ? 'eo:' : 'e:') + E.ver + ':' + p.key, src);
      out.push({ g, M: partM(p), alpha: xray ? 0.22 : 1, tint: dark ? [0.75, 0.78, 0.8] : [0, 0, 0], tintAmt: dark ? 0.12 : 0, edges: true, edgeColor: dark ? [0.1, 0.11, 0.12, 0.7] : [0.1, 0.12, 0.14, 0.55] });
    }
    return out;
  }
  // measuring can hit the case too
  function pickables() { return E.show ? E.parts.filter(p => (E.lid || !p.key.startsWith('lid')) && !E.hide.has(p.key)).map(p => ({ mesh: p.mesh, M: partM(p) })) : []; }

  // -------- panel
  function setArgs(patch) {
    const i = doc.state.enclosure?.step; if (i === undefined) return;
    doc.commit(d => {
      Object.assign(d.ops[i].args, patch);
      if (patch.printer && (d.ops[i].args.fit || 'clearance') === 'clearance') {
        const pr = tune.printers[patch.printer], prof = pr && tune.profiles[pr.profile];
        if (prof && d.params.clearance) d.params.clearance = { ...d.params.clearance, expr: String(prof.clearance) };
      }
    });
  }
  function panel() {
    const st = doc.state, wrap = el('div', { class: 'sec' });
    if (!st.enclosure) {
      wrap.append(el('p', { class: 'note' }, 'Builds a case around every board in the workspace: walls, standoffs, screw holes, port openings and a screen window, with a fit gap so things slide in.'),
        el('button', { class: 'b pri', onclick: () => doc.addOp('enclosure', { ...DEFAULTS }) }, 'Make an enclosure'));
      return wrap;
    }
    const P = E.plan, A = { ...DEFAULTS, ...st.enclosure.args };
    wrap.append(el('div', { class: 'tabs', role: 'tablist' }, ...[['case', 'Case'], ['style', 'Style'], ['addons', `Add-ons${A.features?.length ? ' (' + A.features.length + ')' : ''}`], ['wiring', `Wiring${A.wires?.length ? ' (' + A.wires.length + ')' : ''}`]].map(([k, t]) =>
      el('button', { role: 'tab', 'aria-selected': String(E.tab === k), class: E.tab === k ? 'on' : '', onclick: () => { E.tab = k; E.placing = null; api.refreshPanel(); } }, t))));
    if (E.building) wrap.append(el('p', { class: 'note' }, 'Building…'));
    if (E.tab === 'addons') { wrap.append(...addonsTab(P, A)); return wrap; }
    if (E.tab === 'style') { wrap.append(...styleTab(P, A)); return wrap; }
    if (E.tab === 'wiring') { wrap.append(...wiringTab(P, A)); return wrap; }
    if (E.err) wrap.append(el('p', { class: 'err' }, E.err));
    if (P && !P.empty) {
      const s = P.size, kv = el('dl', { class: 'kv' });
      const add = (k, v) => kv.append(el('dt', {}, k), el('dd', {}, v));
      add('Outside', `${fmt(s[0], 1)} × ${fmt(s[1], 1)} × ${fmt(s[2], 1)} mm`);
      add('Inside', `${fmt(P.inner.max[0] - P.inner.min[0], 1)} × ${fmt(P.inner.max[1] - P.inner.min[1], 1)} × ${fmt(P.inner.max[2] - P.inner.min[2], 1)} mm`);
      add('Parts to print', String(E.parts.length));
      add('Printer', P.split ? `Split to fit the ${P.printer.label}` : P.fits ? `Fits the ${P.printer.label}` : `Too big for the ${P.printer.label}`);
      if (E.ms !== undefined) add('Built in', E.ms + ' ms');
      wrap.append(kv);
    }
    if (P && !P.empty && P.clashes && !E.building) wrap.append(el('div', { class: 'sec' }, el('h3', {}, 'Fit check'),
      P.clashes.length ? el('div', {}, ...P.clashes.map(c => el('p', { class: 'warn' }, `${c.board} runs into the ${c.part} (about ${fmt(c.v, 0)} mm³). Move it, or the part of the case it hits.`)))
        : el('p', { class: 'ok' }, 'No board touches the case where it shouldn\'t.')));
    if (P?.warn.length) wrap.append(el('div', { class: 'warns' }, ...P.warn.map(w => el('p', { class: 'warn' }, w))));
    if (P?.info.length) wrap.append(el('div', {}, ...P.info.map(w => el('p', { class: 'note' }, w))));
    // view controls
    const tog = (label, v, fn) => field({ label, type: 'bool' }, v, {}, nv => { fn(nv); api.redraw(); api.refreshPanel(); });
    const ex = el('input', { type: 'range', min: 0, max: 1, step: 0.01, value: E.explode, 'aria-label': 'Exploded view' });
    ex.oninput = () => { E.explode = +ex.value; api.redraw(); };
    let overNote = null;
    if (E.over && E.parts.length) { const area = E.parts.reduce((a, p) => a + overMesh(p).area, 0); overNote = el('p', { class: 'note' }, area < 1 ? 'No overhangs: prints without supports, lid face-down.' : `Red faces need support or bridging: about ${fmt(area, 0)} mm² in total (lid printed face-down).`); }
    wrap.append(el('div', { class: 'sec' }, el('h3', {}, 'View'),
      tog('Show the case', E.show, v => E.show = v), tog('Show the lid', E.lid, v => E.lid = v), tog('Overhang check', E.over, v => E.over = v), overNote,
      el('div', { class: 'f' }, el('label', {}, 'Exploded'), ex, el('span', { class: 'val' }))));
    if (fusion) wrap.append(el('button', { class: 'b pri', disabled: !E.parts.length || E.sending, onclick: sendToFusion }, E.sending ? 'Building in Fusion…' : 'Build in Fusion'),
      ...(E.fusionNote || []).map(t => el('p', { class: 'note' }, t)));
    wrap.append(el('button', { class: 'b' + (fusion ? '' : ' pri'), disabled: !E.parts.length, onclick: exportZip }, fusion ? `Save STL files (${E.parts.length})` : `Download STL files (${E.parts.length})`));
    // settings, generated from FIELDS
    let group = null, box = null;
    for (const f of FIELDS) {
      if (f.group !== group) { group = f.group; box = el('div', { class: 'sec' }, el('h3', {}, group)); wrap.append(box); }
      const def = { ...f, options: typeof f.options === 'function' ? f.options(tune) : f.options };
      box.append(field(def, A[f.k], doc.d.params, v => setArgs({ [f.k]: v })));
      if (f.note) box.append(el('p', { class: 'note' }, f.note));
    }
    if (P?.bom && Object.keys(P.bom).length) wrap.append(el('div', { class: 'sec' }, el('h3', {}, 'Shopping list'),
      el('dl', { class: 'kv' }, ...Object.entries(P.bom).flatMap(([k, n]) => [el('dt', {}, n + ' ×'), el('dd', {}, k)]))));
    wrap.append(el('button', { class: 'b danger', onclick: () => doc.deleteOp(st.enclosure.step) }, 'Remove the enclosure'));
    return wrap;
  }

  // ---------------- style ----------------
  function styleTab(P, A) {
    const out = [], themes = tune.themes?.themes || {};
    const card = (key, label, blurb) => el('button', { class: 'themeCard' + (A.theme === key ? ' on' : ''), 'aria-pressed': String(A.theme === key), onclick: () => setArgs({ theme: key }) }, el('b', {}, label), el('span', {}, blurb));
    out.push(el('div', { class: 'sec' }, el('h3', {}, 'Theme'),
      el('div', { class: 'themeGrid' }, card('none', 'Plain', 'Just the case, no decoration.'), ...Object.entries(themes).map(([k, t]) => card(k, t.label, t.blurb))),
      el('p', { class: 'note' }, 'Themes keep clear of openings, windows, labels and radar or antenna zones, and only add shapes that print without supports. Add your own in settings/themes.json.')));
    if (A.theme !== 'none' || A.finish !== 'none') {
      const sl = el('input', { type: 'range', min: 0, max: 1, step: 0.05, value: A.intensity ?? 0.5, 'aria-label': 'Intensity' });
      sl.onchange = () => setArgs({ intensity: +sl.value });
      out.push(el('div', { class: 'sec' }, el('div', { class: 'f' }, el('label', {}, 'Intensity'), sl, el('span', { class: 'val' })),
        el('div', { class: 'btns' }, el('button', { class: 'b', onclick: () => setArgs({ seed: (+A.seed || 1) + 1 }) }, 'Shuffle'), el('span', { class: 'note' }, P?.decorCount ? `${P.decorCount} details` : ''))));
    }
    out.push(el('div', { class: 'sec' }, el('h3', {}, 'Surface finish'),
      field({ label: 'Finish', type: 'select', options: tune.themes ? [['none', 'None'], ['ribs', 'Ribs'], ['knurl', 'Knurling'], ['hex', 'Hex pattern'], ['voronoi', 'Voronoi'], ['faceted', 'Faceted']] : [['none', 'None']] }, A.finish, {}, v => setArgs({ finish: v })),
      A.finish !== 'none' && A.finish !== 'faceted' ? field({ label: 'On', type: 'select', options: [['walls', 'All walls'], ['sides', 'Left and right'], ['front', 'Front'], ['top', 'Top'], ['all', 'Everything']] }, A.finishFaces, {}, v => setArgs({ finishFaces: v })) : null,
      A.finish !== 'none' && A.finish !== 'faceted' ? field({ label: 'Scale', type: 'expr' }, A.finishScale ?? '1', doc.d.params, v => setArgs({ finishScale: v })) : null,
      el('p', { class: 'note' }, 'Grip textures and patterns are shallow (under 1 mm) so the walls stay strong.')));
    // weather presets
    const preset = (label, args, note) => el('button', { class: 'b', title: note, onclick: () => { setArgs(args); api.toast(label + ': ' + note); } }, label);
    out.push(el('div', { class: 'sec' }, el('h3', {}, 'Weather'),
      el('div', { class: 'btns' },
        preset('Indoor', { seal: 'none', extraPosts: false }, 'no seal'),
        preset('Splash-resistant', { seal: 'gasket', wall: '3', lidFix: 'screws', extraPosts: true }, '3 mm walls, a TPU gasket and more lid screws'),
        preset('Outdoor', { seal: 'gasket', wall: '3', lidFix: 'screws', extraPosts: true, window: false }, 'gasket, more screws, no open screen window. Use cable glands for exits and add a desiccant pocket.')),
      el('p', { class: 'note' }, 'These get you splash resistance, not a waterproof rating. Keep openings low or underneath and use glands for cables.')));
    return out;
  }

  // ---------------- add-ons ----------------
  const nextId = list => 1 + Math.max(0, ...list.map(x => x.fid || x.wid || 0));
  function setList(key, fn) {
    const i = doc.state.enclosure?.step; if (i === undefined) return;
    doc.commit(d => { const a = d.ops[i].args; a[key] = structuredClone(a[key] || []); fn(a[key]); });
  }
  function fieldsCtx(P) {
    const F = P?.features;
    return { cutOptions: () => (P?.cuts || []).map(c => [c.name, c.name]), openingOptions: () => (F?.openings || []).map(o => [o.name, o.name]), boardOptions: () => [...doc.state.inst.values()].map(i => [i.uid, i.name]) };
  }
  function addTool(type) {
    const t = TOOLS[type], P = E.plan;
    if (t.group === 'port') {
      const opts = t.fields(tune.cables, tune.controls, tune.icons)[0].options(fieldsCtx(P));
      if (!opts.length) { api.toast('There are no openings yet. Add a port opening or a cable exit first.'); return; }
      setList('features', L => { const fid = nextId(L); L.push({ ...t.defaults(tune.cables), fid, type, port: opts[0][0] }); E.openF = fid; });
      return;
    }
    if (E.explode > 0 || P?.tiltM) { api.toast('Set Exploded to 0 and Tilt to 0 to place add-ons, then put them back.'); return; }
    E.placing = type; E.show = true; api.redraw(); api.refreshPanel();
    api.hint(t.group === 'wall' ? `Click on a wall of the case to place the ${t.label.toLowerCase()}. Esc to cancel.` : `Click on the floor of the case to place the ${t.label.toLowerCase()}. Tip: hide the lid first. Esc to cancel.`);
  }
  // called by the view with a picked point on the case; returns true if it used the click
  function placeAt(p) {
    if (!E.placing || !E.plan) return false;
    const t = TOOLS[E.placing], P = E.plan, O = P.outer, I = P.inner, args = { ...t.defaults(tune.cables), type: E.placing };
    if (t.group === 'wall') {
      const d = { 'x-': Math.abs(p[0] - O.min[0]), 'x+': Math.abs(p[0] - O.max[0]), 'y-': Math.abs(p[1] - O.min[1]), 'y+': Math.abs(p[1] - O.max[1]) };
      if (t.faces === 'all') { d.top = Math.abs(p[2] - O.max[2]) - 0.05; d.bottom = Math.abs(p[2] - O.min[2]) - 0.05; }
      const wall = Object.keys(d).sort((a, b) => d[a] - d[b])[0], F = wallFrame(P, wall), l = F.fromWorld(p);
      const v = F.isWall ? Math.max(2, Math.min(P.splitZ - P.floorTop - 2, F.paramOf(l[2]))) : F.paramOf(l[2]);
      Object.assign(args, { wall, u: fmt(Math.max(F.uMin, Math.min(F.uMax, l[0])), 1), z: fmt(v, 1) });
    } else Object.assign(args, { x: fmt(Math.max(I.min[0] + 4, Math.min(I.max[0] - 4, p[0])), 1), y: fmt(Math.max(I.min[1] + 4, Math.min(I.max[1] - 4, p[1])), 1) });
    E.placing = null;
    setList('features', L => { args.fid = nextId(L); L.push(args); E.openF = args.fid; });
    return true;
  }
  function addonsTab(P, A) {
    const out = [], feats = A.features || [], planned = new Map((P?.features?.list || []).map(x => [x.f.fid, x]));
    for (const [label, types] of SECTIONS) out.push(el('div', { class: 'sec' }, el('h3', {}, label), el('div', { class: 'toolGrid' },
      ...types.map(k => TOOLS[k]).filter(Boolean).map(t => el('button', { class: 'b' + (E.placing === t.type ? ' on' : ''), title: t.help, onclick: () => E.placing === t.type ? (E.placing = null, api.refreshPanel()) : addTool(t.type) }, t.label)),
      label === 'Text and labels' ? el('button', { class: 'b', title: 'Put a matching icon next to every opening that has none yet', onclick: labelAll }, 'Label every opening') : null)));
    if (E.placing) out.push(el('p', { class: 'warn' }, `Placing: ${TOOLS[E.placing].label}. Click on the case, or Esc.`));
    if (!feats.length) out.push(el('p', { class: 'note' }, 'Nothing added yet. Pick a tool above. Wall and floor tools are placed by clicking on the case; you can fine-tune the numbers after.'));
    const ctx = fieldsCtx(P);
    for (const f of feats) {
      const t = TOOLS[f.type]; if (!t) continue;
      const pl = planned.get(f.fid), a = { ...t.defaults(tune.cables), ...f }, open = E.openF === f.fid;
      const head = el('button', { class: 'featHead' + (open ? ' on' : '') + (f.off ? ' off' : ''), 'aria-expanded': String(open), onclick: () => { E.openF = open ? null : f.fid; api.refreshPanel(); } },
        el('b', {}, f.name || t.label), el('span', {}, summary(t, a)), pl?.r?.warn?.length ? el('span', { class: 'dot' }, '!') : null);
      const box = el('div', { class: 'feat' }, head);
      if (open) {
        const body = el('div', { class: 'featBody' });
        body.append(field({ label: 'Name', type: 'text' }, f.name || '', {}, v => setList('features', L => { L.find(x => x.fid === f.fid).name = v; })));
        for (const fd of t.fields(tune.cables, tune.controls, tune.icons)) {
          if (fd.when && !fd.when(a)) continue;
          const def = { ...fd, options: typeof fd.options === 'function' ? fd.options(ctx) : fd.options };
          body.append(field(def, a[fd.k], doc.d.params, v => setList('features', L => { L.find(x => x.fid === f.fid)[fd.k] = v; })));
          if (fd.note) body.append(el('p', { class: 'note' }, fd.note));
        }
        if (f.type === 'text' && a.kind === 'logo') {
          const inp = el('input', { type: 'file', accept: '.svg,image/svg+xml', 'aria-label': 'SVG file' });
          inp.onchange = async () => { const file = inp.files[0]; if (!file) return; if (file.size > 400000) { api.toast('That SVG is over 400 KB; simplify it first.'); return; } const txt = await file.text(); setList('features', L => { L.find(x => x.fid === f.fid).svg = txt; }); };
          body.append(el('div', { class: 'f' }, el('label', {}, 'SVG file'), inp, el('span', { class: 'val' })), el('p', { class: 'note' }, a.svg ? `Loaded (${Math.round(a.svg.length / 1024)} KB). Filled shapes become the logo.` : 'Pick an SVG with filled shapes (outlines-only drawings need converting to fills).'));
        }
        for (const w of pl?.r?.warn || []) body.append(el('p', { class: 'warn' }, w));
        for (const w of pl?.r?.info || []) body.append(el('p', { class: 'note' }, w));
        body.append(el('div', { class: 'btns' },
          t.group !== 'port' ? el('button', { class: 'b', onclick: () => { setList('features', L => { L.splice(L.findIndex(x => x.fid === f.fid), 1); }); addTool(f.type); } }, 'Place again') : null,
          el('button', { class: 'b', onclick: () => setList('features', L => { const x = L.find(y => y.fid === f.fid); x.off = !x.off; }) }, f.off ? 'Switch on' : 'Switch off'),
          el('button', { class: 'b danger', onclick: () => setList('features', L => { L.splice(L.findIndex(x => x.fid === f.fid), 1); }) }, 'Delete')));
        box.append(body);
      }
      out.push(box);
    }
    return out;
  }
  function labelAll() {
    const ops = E.plan?.features?.openings || [], have = new Set((doc.state.enclosure.args.features || []).filter(f => f.type === 'label').map(f => f.port));
    const todo = ops.filter(o => !have.has(o.name));
    if (!todo.length) { api.toast('Every opening already has a label.'); return; }
    setList('features', L => { for (const o of todo) L.push({ ...TOOLS.label.defaults(), fid: nextId(L), type: 'label', port: o.name, side: o.F.isWall ? 'above' : 'right' }); });
    api.toast(`Added ${todo.length} label${todo.length > 1 ? 's' : ''}. Labels that don't fit show a warning: switch their side.`);
  }
  function summary(t, a) {
    const W = { 'y-': 'front', 'y+': 'back', 'x-': 'left', 'x+': 'right' };
    if (a.port && t.group === 'wall') return 'next to ' + a.port;
    if (a.style === 'gas') return 'chamber around ' + ([...doc.state.inst.values()].find(i => i.uid === a.board)?.name || 'a board');
    if (t.group === 'wall') return a.wall === 'top' || a.wall === 'bottom' ? `${a.wall} · ${a.u}, ${a.z}` : `${W[a.wall] || a.wall} wall · ${a.u} mm · ${a.z} mm up`;
    if (t.group === 'floor') return `floor · ${a.x}, ${a.y}`;
    return a.port || 'pick an opening';
  }

  // ---------------- wiring ----------------
  function wiringTab(P, A) {
    const out = [], wires = A.wires || [], eps = P?.endpoints || [], routes = P?.wiring?.routes || [];
    out.push(el('p', { class: 'note' }, 'Plan the wires between boards and openings. Each one gets a route along the floor around the boards, a length with some slack, and goes on the shopping list. Turn on clips to hold it down.'));
    const cabOpts = Object.entries(tune.cables.cables).map(([k, v]) => [k, v.label]), epOpts = eps.map(e => [e.key, e.label]);
    out.push(field({ label: 'Show routes', type: 'bool' }, E.routes, {}, v => { E.routes = v; api.redraw(); api.refreshPanel(); }));
    wires.forEach((w, n) => {
      const r = routes[n], box = el('div', { class: 'feat' });
      box.append(el('div', { class: 'featHead static' }, el('i', { class: 'sw8', style: `background:${COLORS[n % COLORS.length]}` }), el('b', {}, `Wire ${n + 1}`),
        el('span', {}, r?.ok ? `${fmt(r.len, 0)} mm route · buy ${r.buy} cm` : 'no route')));
      const set = (k, v) => setList('wires', L => { L.find(x => x.wid === w.wid)[k] = v; });
      const body = el('div', { class: 'featBody' },
        field({ label: 'From', type: 'select', options: epOpts.length ? epOpts : [['', '—']] }, w.from, {}, v => set('from', v)),
        field({ label: 'To', type: 'select', options: epOpts.length ? epOpts : [['', '—']] }, w.to, {}, v => set('to', v)),
        field({ label: 'Cable', type: 'select', options: cabOpts }, w.cable, {}, v => set('cable', v)),
        field({ label: 'Wires', type: 'text' }, String(w.pins ?? 1), {}, v => set('pins', Math.max(1, parseInt(v) || 1))),
        field({ label: 'Clips along it', type: 'bool' }, !!w.clips, {}, v => set('clips', v)),
        el('div', { class: 'btns' }, el('button', { class: 'b danger', onclick: () => setList('wires', L => { L.splice(L.findIndex(x => x.wid === w.wid), 1); }) }, 'Delete')));
      box.append(body); out.push(box);
    });
    out.push(el('button', { class: 'b pri', disabled: eps.length < 2, onclick: () => {
      const a = eps[0], b = eps.find(e => e.uid !== a.uid && e.kind !== 'board') || eps[1];
      setList('wires', L => L.push({ wid: nextId(L), from: a.key, to: b.key, cable: 'dupont', pins: a.pins || b.pins || 4, clips: false }));
    } }, 'Add a wire'));
    if (eps.length < 2) out.push(el('p', { class: 'note' }, 'Add at least two boards (or a board and a cable exit) to wire them.'));
    return out;
  }
  const COLORS = ['#e8251a', '#2f7de1', '#1f9d55', '#d48a00', '#8a4fd6', '#0e9aa7'];
  function lines() {
    if (!E.show || !E.routes || !E.plan?.wiring || E.tab === 'case' && !E.plan.wiring.routes.length) return [];
    const tm = E.plan.tiltM, ex = E.explode > 0 ? M.trans(0, 0, E.explode * (height() * 0.5 + 6)) : null, Mx = tm && ex ? M.mul(ex, tm) : tm || ex || M.ident();
    return E.plan.wiring.routes.map((r, n) => {
      if (!r.ok) return null;
      const d = []; for (let q = 1; q < r.pts.length; q++) d.push(...r.pts[q - 1], ...r.pts[q]);
      return { data: new Float32Array(d), color: [...rgb(COLORS[n % COLORS.length]), 1], M: Mx };
    }).filter(Boolean);
  }

  async function exportZip() {
    const files = [];
    for (const p of E.parts) {
      let tris = (p.print === 'asis' ? p.printSolid : p.solid).triangles();
      if (p.print === 'flip') tris = tris.map(t => ({ t: t.t.map(v => [v[0], -v[1], -v[2]]).reverse(), n: [t.n[0], -t.n[1], -t.n[2]] }));
      let z = 1e9; for (const t of tris) for (const v of t.t) z = Math.min(z, v[2]);
      tris = tris.map(t => ({ t: t.t.map(v => [v[0], v[1], v[2] - z]), n: t.n }));
      files.push({ name: p.name.toLowerCase().replace(/\s+/g, '-') + '.stl', data: stl(tris, p.name) });
    }
    const P = E.plan, lines = ['Enclosure Toolkit', '', 'Parts are already turned the right way up for printing (lids face-down).', '',
      'Outside size: ' + P.size.map(v => fmt(v, 1)).join(' x ') + ' mm', 'Printer: ' + P.printer.label, 'Fit gap: ' + fmt(P.fit) + ' mm', '',
      'Shopping list:', ...Object.entries(P.bom).map(([k, n]) => `  ${n} x ${k}`), '', 'Notes:', ...P.warn.map(w => '  ! ' + w), ...P.info.map(w => '  - ' + w)];
    files.push({ name: 'read-me.txt', data: lines.join('\r\n') });
    await saveFile('enclosure.zip', zip(files), api.toast);
  }

  // Send the case to Fusion: every part as a recipe the add-in replays into real B-Rep bodies,
  // plus simple blocks for the boards so you can see them in place.
  async function sendToFusion() {
    if (!E.parts.length) return;
    E.sending = true; api.refreshPanel();
    try {
      const boards = [...doc.state.inst.values()].map(it => ({ name: it.name, solid: boardSolid(it) }));
      const pk = packRecipes([...E.parts.map(p => p.solid.rx), ...boards.map(b => b.solid?.rx)]);
      const n = E.parts.length;
      const payload = {
        name: 'Enclosure', nodes: pk.nodes,
        parts: E.parts.map((p, i) => ({ name: p.name, root: pk.roots[i], extra: !!p.extra })),
        boards: boards.map((b, i) => ({ name: b.name, root: pk.roots[n + i] })),
        info: { size: E.plan.size, bom: E.plan.bom, warn: E.plan.warn },
      };
      const r = await buildInFusion(payload);
      api.toast(`Built ${r.bodies} bodies in Fusion (${(r.ms / 1000).toFixed(1)} s)${r.failed ? `; ${r.failed} pieces failed, see the notes` : ''}.`);
      E.fusionNote = r.notes || [];
    } catch (e) { api.toast('Fusion build failed: ' + e.message); E.fusionNote = [e.message]; }
    E.sending = false; api.refreshPanel();
  }

  const partList = () => E.parts.map(p => ({ key: p.key, name: p.name, hidden: E.hide.has(p.key) || (!E.lid && p.key.startsWith('lid')) }));
  const toggleHide = key => { if (!E.lid && key.startsWith('lid')) { E.lid = true; E.hide.delete(key); } else if (E.hide.has(key)) E.hide.delete(key); else E.hide.add(key); api.redraw(); api.refreshPanel(); };
  return { partList, toggleHide, update, items, boardM, moved, panel, pickables, placeAt, lines, cancelPlacing: () => { const was = !!E.placing; E.placing = null; if (was) api.refreshPanel(); return was; }, get placing() { return E.placing; }, get state() { return E; } };
}
