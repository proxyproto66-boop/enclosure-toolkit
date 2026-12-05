// The add-on tools. Each lives in its own file with the same shape:
//   { type, label, group: 'wall' | 'floor' | 'port', help, fields(C), defaults(C), plan(ctx, args), build(ctx, args, planResult) }
// plan() works in numbers only (shared with the Fusion add-in); build() returns solids in the tool's own frame
// ({add, cut, parts}); this file moves them into place and sorts them into base or lid.
import panel from './panel.js';
import grommet from './grommet.js';
import ribbon from './ribbon.js';
import magnetic from './magnetic.js';
import relief from './relief.js';
import clip from './clip.js';
import comb from './comb.js';
import sw from './switch.js';
import encoder from './encoder.js';
import button from './button.js';
import led from './led.js';
import speaker from './speaker.js';
import mic from './mic.js';
import fan from './fan.js';
import sensor from './sensor.js';
import label from './label.js';
import vent from './vent.js';
import hatch from './hatch.js';
import mount from './mount.js';
import desiccant from './desiccant.js';
import text from './text.js';
import { wallOfCut, wallFrame } from './util.js';
import { tryExpr } from '../../core/expr.js';

export const TOOLS = Object.fromEntries([panel, grommet, ribbon, sw, encoder, button, led, speaker, mic, fan, sensor, magnetic, relief, label, clip, comb, vent, hatch, mount, desiccant, text].map(t => [t.type, t]));
// tool groups shown in the panel, in order
export const SECTIONS = [
  ['Cables', ['panel', 'grommet', 'ribbon', 'magnetic', 'relief', 'clip', 'comb']],
  ['Controls', ['switch', 'encoder', 'button']],
  ['Sound, air and light', ['speaker', 'mic', 'fan', 'led', 'sensor']],
  ['Text and labels', ['text', 'label']],
  ['Build', ['vent', 'hatch', 'mount', 'desiccant']],
];
const ORDER = { wall: 0, port: 1, floor: 2 };
const rank = t => t.after ? 1.5 : ORDER[t.group];   // tools that use other tools' openings go after them

// feats: [{fid, type, name?, off?, ...args}]
export function planFeatures(P, feats, base) {
  const ctx = { ...base, K: base.T.controls, I: base.T.icons, P, fit: P.fit, openings: [], warn: [], info: [] };
  ctx.boardOptions = () => base.insts.map(i => [i.uid, i.name]);
  ctx.ev = (e, fb) => { const r = tryExpr(String(e ?? ''), base.params, fb); return r.err ? fb : r.v; };
  ctx.cutOptions = () => P.cuts.map(c => [c.name, c.name]);
  ctx.openingOptions = () => ctx.openings.map(o => [o.name, o.name]);
  // port openings made by the generator are openings too
  for (const c of P.cuts) {
    const wall = wallOfCut(c), F = wallFrame(P, wall), l = F.fromWorld(c.c);
    ctx.openings.push({ name: c.name, F, u: l[0], z: c.c[2], w: c.w, h: c.h, cable: /USB/i.test(c.name) ? 4 : 2, cut: c });
  }
  const done = [];
  const sorted = feats.map((f, i) => ({ f, i })).filter(x => !x.f.off && TOOLS[x.f.type]).sort((a, b) => (rank(TOOLS[a.f.type]) - rank(TOOLS[b.f.type])) || a.i - b.i);
  // magnetic tips change port openings, so they go before anything that uses openings
  sorted.sort((a, b) => (a.f.type === 'magnetic' ? -1 : 0) - (b.f.type === 'magnetic' ? -1 : 0));
  for (const { f } of sorted) {
    const t = TOOLS[f.type], r = t.plan(ctx, { ...t.defaults(base.C), ...f }) || {};
    const name = f.name || `${(r.title || t.label).replace(/\s*\(.*\)$/, '')} #${f.fid}`;
    if (r.open && r.F) ctx.openings.push({ name, F: r.F, u: r.u, z: r.z, w: r.open.w, h: r.open.h, cable: r.open.cable });
    if (r.F && r.endpoint) r.endWorld = r.F.toWorld(r.endpoint);
    for (const o of ctx.openings) if (o.cut) { o.w = o.cut.w; o.h = o.cut.h; }
    done.push({ f, t, r, name });
  }
  return { list: done, openings: ctx.openings, ctx };
}

export function buildFeatures(P, planned, ctx) {
  const out = { baseAdd: [], baseCut: [], lidAdd: [], lidCut: [], parts: [] };
  for (const { f, t, r } of planned.list) {
    if (!r || (t.group !== 'port' && !r.F)) continue;
    const b = t.build(ctx, { ...t.defaults(ctx.C, ctx.K), ...f }, r) || {};
    const F = b.frame || r.F, map = s => F ? s.transform(F.toWorld) : s;
    const toLid = F && !F.isWall && F.top, toBase = F && !F.isWall && !F.top && F.face === 'bottom';
    for (const s of b.add || []) { const w = map(s), bb = w.bounds(); (toLid || (!toBase && (bb.min[2] + bb.max[2]) / 2 > P.splitZ) ? out.lidAdd : out.baseAdd).push(w); }
    for (const s of b.lidOnly || []) out.lidCut.push(map(s));
    for (const s of b.baseOnly || []) out.baseCut.push(map(s));
    for (const s of b.cut || []) { const w = map(s); out.baseCut.push(w); out.lidCut.push(w); }
    for (const p of b.parts || []) out.parts.push({ name: p.name, key: p.key + f.fid, solid: p.print.transform(p.place), printSolid: p.print, print: 'asis', extra: true });
  }
  return out;
}
