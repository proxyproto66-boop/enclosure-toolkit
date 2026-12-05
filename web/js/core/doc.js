// The design document: a parameter table plus a history timeline of steps.
// The model you see is always rebuilt by replaying the steps up to the timeline marker,
// so editing an early step updates everything after it (like Fusion's timeline).
import { tryExpr, fmt } from './expr.js';
import * as M from './mat.js';

export const DEFAULT_PARAMS = {
  grid:      { expr: '1',   unit: 'mm', note: 'Snap grid and arrow-key nudge' },
  gap:       { expr: '3',   unit: 'mm', note: 'Default spacing for Stack and Gap rules' },
  clearance: { expr: '0.2', unit: 'mm', note: 'Fit gap around boards (enclosure generator, next step)' },
  wall:      { expr: '2',   unit: 'mm', note: 'Wall thickness (enclosure generator, next step)' },
};

const AX = { x: 0, y: 1, z: 2 };
const AXN = { x: 'X', y: 'Y', z: 'Z' };
const MODE = { min: 'low edges', center: 'centres', max: 'high edges' };

// One entry per kind of step. The edit form for a step is generated from `fields`.
export const OPS = {
  add:    { icon: 'plus',  fields: ['name', 'x', 'y', 'z', 'rz', 'flip'], text: (a) => `Add ${a.name}` },
  move:   { icon: 'move',  fields: ['x', 'y', 'z'],  text: (a, n) => `Move ${n}` },
  rotate: { icon: 'rot',   fields: ['rx', 'ry', 'rz', 'flip'], text: (a, n) => a.rz === undefined && a.rx === undefined && a.ry === undefined ? `${a.flip ? 'Flip' : 'Unflip'} ${n}` : `Rotate ${n}` },
  pose:   { icon: 'move',  fields: ['x', 'y', 'z', 'rx', 'ry', 'rz'], text: (a, n) => `Move ${n}` },
  rename: { icon: 'text',  fields: ['name'],         text: (a, n) => `Rename to ${a.name}` },
  remove: { icon: 'trash', fields: [],               text: (a, n) => `Delete ${n}` },
  rule:   { icon: 'link',  fields: ['value'],        text: (a, n, nb, ev) => ruleText(a, n, nb, ev) },
  unrule: { icon: 'unlink', fields: [],              text: () => 'Remove rule' },
  swap:   { icon: 'swap',  fields: [],               text: (a, n, nb, ev, lib) => `Swap ${n} for ${lib?.boards[a.board]?.short || a.board}` },
  arrange:{ icon: 'grid',  fields: [],               text: a => `Auto-pack ${a.items.length} parts` },
  enclosure: { icon: 'case', fields: [],             text: () => 'Enclosure' },
};
export const FIELDS = {
  name:  { label: 'Name', type: 'text' },
  x:     { label: 'X', type: 'expr', unit: 'mm' },
  y:     { label: 'Y', type: 'expr', unit: 'mm' },
  z:     { label: 'Z', type: 'expr', unit: 'mm' },
  rx:    { label: 'Tilt X', type: 'expr', unit: '°' },
  ry:    { label: 'Tilt Y', type: 'expr', unit: '°' },
  rz:    { label: 'Turn Z', type: 'expr', unit: '°' },
  flip:  { label: 'Upside down', type: 'bool' },
  value: { label: 'Distance', type: 'expr', unit: 'mm' },
};
export function ruleText(a, n, nb, ev = v => v) {
  if (a.kind === 'origin') return `Centre ${n} on ${AXN[a.axis]} = 0`;
  if (a.kind === 'stack') return `Stack ${n} ${ev(a.value || 'gap')} mm above ${nb}`;
  if (a.kind === 'gap') return `${n} ${ev(a.value || 'gap')} mm ${a.axis === 'x' ? 'right of' : a.axis === 'y' ? 'behind' : 'above'} ${nb}`;
  return `Align ${MODE[a.mode]} ${AXN[a.axis]}: ${n} to ${nb}`;
}

export function newDoc() {
  return { v: 1, params: structuredClone(DEFAULT_PARAMS), ops: [], cursor: 0, uid: 1, rid: 1 };
}

// ---------- rebuild the model from the steps ----------
export function replay(doc, lib) {
  const P = doc.params, inst = new Map(), rules = new Map(), errs = {};
  let encl = null;
  const val = (e, i, k) => { const r = tryExpr(e, P); if (r.err) (errs[i] ||= []).push(k + ': ' + r.err); return r.v; };
  doc.ops.slice(0, doc.cursor).forEach((op, i) => {
    if (op.off) return;
    const a = op.args, it = inst.get(a.uid);
    if (op.type === 'enclosure') { encl = { args: a, step: i }; return; }
    if (op.type === 'arrange') { for (const q of a.items) { const t = inst.get(q.uid); if (t) { t.ex.x = String(q.x); t.ex.y = String(q.y); t.ex.z = String(q.z); t.ex.rz = String(q.rz); } } return; }
    if (op.type !== 'add' && op.type !== 'unrule' && !it && op.type !== 'rule') { (errs[i] ||= []).push('The part this step uses was deleted earlier'); return; }
    switch (op.type) {
      case 'add': {
        const board = lib.boards[a.board];
        if (!board) { (errs[i] ||= []).push('Board "' + a.board + '" is not in the library'); return; }
        inst.set(a.uid, { uid: a.uid, board, name: a.name, ex: { x: a.x, y: a.y, z: a.z, rx: a.rx ?? '0', ry: a.ry ?? '0', rz: a.rz }, flip: !!a.flip, made: i });
        break;
      }
      case 'move': for (const k of ['x', 'y', 'z']) if (a[k] !== undefined) it.ex[k] = a[k]; break;
      case 'rotate': for (const k of ['rx', 'ry', 'rz']) if (a[k] !== undefined) it.ex[k] = a[k]; if (a.flip !== undefined) it.flip = !!a.flip; break;
      case 'pose': for (const k of ['x', 'y', 'z', 'rx', 'ry', 'rz']) if (a[k] !== undefined) it.ex[k] = a[k]; break;
      case 'rename': it.name = a.name; break;
      case 'swap': { const nb = lib.boards[a.board]; if (!nb) { (errs[i] ||= []).push('Board "' + a.board + '" is not in the library'); return; } it.board = nb; break; }
      case 'remove': inst.delete(a.uid); for (const [k, r] of rules) if (r.a === a.uid || r.b === a.uid) rules.delete(k); break;
      case 'rule':
        if (!inst.get(a.a) || (a.b && !inst.get(a.b))) { (errs[i] ||= []).push('A part in this rule was deleted'); return; }
        rules.set(a.rid, { ...a, step: i }); break;
      case 'unrule': rules.delete(a.rid); break;
    }
  });
  // numbers from expressions
  for (const it of inst.values()) {
    const i = it.made;
    it.pos = [val(it.ex.x, i, 'X'), val(it.ex.y, i, 'Y'), val(it.ex.z, i, 'Z')];
    it.rx = val(it.ex.rx, i, 'Tilt X'); it.ry = val(it.ex.ry, i, 'Tilt Y'); it.rz = val(it.ex.rz, i, 'Turn Z');
    it.locked = { x: false, y: false, z: false };
    place(it);
  }
  // rules, in order, twice so chains settle
  const rl = [...rules.values()];
  for (let pass = 0; pass < 2; pass++) for (const r of rl) {
    const A = inst.get(r.a), B = r.b ? inst.get(r.b) : null;
    if (!A) continue;
    const ax = AX[r.axis || 'z'], v = r.value !== undefined && r.value !== '' ? val(r.value, r.step, 'Distance') : val('gap', r.step, 'gap');
    let d = 0;
    if (r.kind === 'origin') d = -(A.box.min[ax] + A.box.max[ax]) / 2;
    else if (!B) continue;
    else if (r.kind === 'stack') d = B.box.max[2] + v - A.box.min[2];
    else if (r.kind === 'gap') d = B.box.max[ax] + v - A.box.min[ax];
    else {
      const pick = (bx) => r.mode === 'min' ? bx.min[ax] : r.mode === 'max' ? bx.max[ax] : (bx.min[ax] + bx.max[ax]) / 2;
      d = pick(B.box) - pick(A.box);
    }
    const k = r.kind === 'stack' ? 2 : ax;
    A.pos[k] += d; A.locked['xyz'[k]] = true; place(A);
  }
  return { inst, rules: rl, errs, enclosure: encl };
}

// Rotation of a part: turn about Z, then tilt about Y, then about X (Euler Z-Y-X, degrees).
export const rotM = it => M.chain(M.rotZ(it.rz || 0), M.rotY(it.ry || 0), M.rotX(it.rx || 0));
// Back from a rotation matrix (column-major, no scale) to Z-Y-X angles in degrees.
export function eulerZYX(m) {
  const d = 180 / Math.PI, s = Math.max(-1, Math.min(1, -m[2]));
  const ry = Math.asin(s) * d;
  if (Math.abs(s) > 0.99999) return { rx: 0, ry, rz: Math.atan2(-m[4], m[5]) * d };
  return { rx: Math.atan2(m[6], m[10]) * d, ry, rz: Math.atan2(m[1], m[0]) * d };
}

// World matrix + world bounding box for a placed board.
export function place(it) {
  const b = it.board, t = b.pcb.t;
  const F = it.flip ? M.mul(M.trans(0, 0, t), M.rotY(180)) : M.ident();
  it.M = M.chain(M.trans(...it.pos), rotM(it), F, M.trans(-b.pcb.w / 2, -b.pcb.l / 2, 0));
  it.Minv = M.invert(it.M);
  const lo = b.box.min, hi = b.box.max, min = [1e9, 1e9, 1e9], max = [-1e9, -1e9, -1e9];
  for (let c = 0; c < 8; c++) {
    const p = M.xform(it.M, [c & 1 ? hi[0] : lo[0], c & 2 ? hi[1] : lo[1], c & 4 ? hi[2] : lo[2]]);
    for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], p[k]); max[k] = Math.max(max[k], p[k]); }
  }
  it.box = { min, max };
}

// ---------- editing, with undo/redo ----------
export class Doc {
  constructor(lib) { this.lib = lib; this.d = newDoc(); this.past = []; this.future = []; this.subs = []; this.rebuild(); }
  on(fn) { this.subs.push(fn); }
  emit() { this.subs.forEach(f => f(this)); }
  rebuild() { this.state = replay(this.d, this.lib); }
  commit(fn) {
    this.past.push(structuredClone(this.d));
    if (this.past.length > 300) this.past.shift();
    this.future = [];
    fn(this.d);
    this.rebuild(); this.emit();
  }
  undo() { if (!this.past.length) return; this.future.push(structuredClone(this.d)); this.d = this.past.pop(); this.rebuild(); this.emit(); }
  redo() { if (!this.future.length) return; this.past.push(structuredClone(this.d)); this.d = this.future.pop(); this.rebuild(); this.emit(); }
  // New steps go in at the timeline marker; steps after it stay and replay on top.
  addOp(type, args) {
    this.commit(d => { d.ops.splice(d.cursor, 0, { type, args }); d.cursor++; });
  }
  setCursor(n) { this.d.cursor = Math.max(0, Math.min(this.d.ops.length, n)); this.rebuild(); this.emit(); }
  newUid() { return 'p' + (this.d.uid++); }
  newRid() { return 'r' + (this.d.rid++); }
  nameOf(uid) { const it = this.state.inst.get(uid); if (it) return it.name; for (const o of this.d.ops) if (o.type === 'add' && o.args.uid === uid) return o.args.name; return '?'; }
  opText(op) { const T = OPS[op.type]; const ev = e => { const r = tryExpr(e, this.d.params); return r.err ? e : fmt(r.v); };
    return T ? T.text(op.args, this.nameOf(op.args.uid || op.args.a), op.args.b ? this.nameOf(op.args.b) : 'origin', ev, this.lib) : op.type; }
  // Moving a part: merge with the step right before the marker if it moved the same part.
  move(uid, pos) {
    const r = v => fmt(v, 2);
    const prev = this.d.ops[this.d.cursor - 1];
    if (prev && prev.type === 'move' && prev.args.uid === uid && !prev.off) {
      this.commit(d => { const a = d.ops[d.cursor - 1].args; a.x = r(pos[0]); a.y = r(pos[1]); a.z = r(pos[2]); });
    } else this.addOp('move', { uid, x: r(pos[0]), y: r(pos[1]), z: r(pos[2]) });
  }
  // Place parts exactly (position and rotation). Repeated moves of the same parts merge into the steps just before the marker.
  pose(list) {
    const r = v => fmt(v, 2), d0 = this.d, n = list.length;
    const prev = d0.ops.slice(Math.max(0, d0.cursor - n), d0.cursor);
    const same = prev.length === n && prev.every(o => o.type === 'pose' && !o.off && list.some(q => q.uid === o.args.uid));
    this.commit(d => {
      for (const q of list) {
        const args = { uid: q.uid, x: r(q.pos[0]), y: r(q.pos[1]), z: r(q.pos[2]), rx: r(q.rot.rx), ry: r(q.rot.ry), rz: r(q.rot.rz) };
        if (same) Object.assign(d.ops.slice(d.cursor - n, d.cursor).find(o => o.args.uid === q.uid).args, args);
        else { d.ops.splice(d.cursor, 0, { type: 'pose', args }); d.cursor++; }
      }
    });
  }
  setParam(name, patch) { this.commit(d => { d.params[name] = { ...(d.params[name] || { expr: '0', unit: 'mm', note: '' }), ...patch }; }); }
  delParam(name) { this.commit(d => { delete d.params[name]; }); }
  renameParam(from, to) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(to) || this.d.params[to]) return false;
    this.commit(d => {
      const p = {}; for (const [k, v] of Object.entries(d.params)) p[k === from ? to : k] = v; d.params = p;
      const re = new RegExp('\\b' + from + '\\b', 'g');
      const fix = o => { for (const k in o) if (typeof o[k] === 'string') o[k] = o[k].replace(re, to); };
      Object.values(d.params).forEach(fix); d.ops.forEach(o => fix(o.args));
    });
    return true;
  }
  editOp(i, args) { this.commit(d => { Object.assign(d.ops[i].args, args); }); }
  toggleOp(i) { this.commit(d => { d.ops[i].off = !d.ops[i].off; }); }
  deleteOp(i) { this.commit(d => { d.ops.splice(i, 1); if (d.cursor > i) d.cursor--; }); }
}
