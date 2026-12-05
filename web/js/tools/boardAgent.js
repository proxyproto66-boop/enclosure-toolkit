// The add-board agent's "brain": builds the request for an AI, reads its reply, checks the board,
// applies the user's measurements, and makes a fit-check plate. No UI and no AI service here,
// so the Fusion add-in can reuse it with Gemini (or anything else) as the provider.
import { prepare } from '../core/library.js';
import { box, cyl, rbox } from '../core/shapes.js';
import { unionAll } from '../core/csg.js';

export const KINDS = ['controller', 'display', 'sensor', 'module', 'power'];
const EDGES = ['x-', 'x+', 'y-', 'y+'];
const KEEP_KINDS = ['antenna', 'radar', 'camera', 'sensor', 'heat'];

const MODES = {
  page: 'YOU CANNOT BROWSE THE WEB here. Use what you reliably know about this exact board and what any attached images show (photos, datasheet drawings). Where you are not sure, mark it "estimate" and ask a question.',
  chat: 'SEARCH THE WEB FIRST: find the official datasheet, mechanical drawing or product page (and a 3D model or dimensioned drawing if there is one). Prefer the maker\'s own numbers over shop listings. List the pages you used in "sources".',
  gemini: 'Use Google Search to find the official datasheet, mechanical drawing or product page first. Prefer the maker\'s own numbers over shop listings. List the pages you used in "sources".',
};

// request: { text, kind?, hints? }  answers: [{ask, path, value}] from an earlier round
export function buildPrompt(template, { request, mode = 'page', schema, ports, answers = [], draft = null }) {
  const req = [request.text.trim(), request.kind ? `Kind: ${request.kind}` : '', request.hints ? `Extra details from the user: ${request.hints}` : ''].filter(Boolean).join('\n');
  const portList = Object.entries(ports).map(([k, p]) => `- ${k}: ${p.label} (${p.w} x ${p.h} mm${p.inside ? ', connects inside the case' : ''})`).join('\n');
  let ans = '';
  if (answers.length || draft) {
    ans = '\nTHIS IS A SECOND ROUND. The user measured the real board. Their numbers win over anything else: put them in with src "measured",'
      + ' and update anything that follows from them (e.g. the other holes of a symmetric pattern). Ask only what is still missing.\n';
    if (draft) ans += 'YOUR EARLIER ENTRY:\n' + JSON.stringify(strip(draft)) + '\n';
    if (answers.length) ans += 'THE USER\'S MEASUREMENTS:\n' + answers.map(a => `- ${a.path}: ${a.value} mm  (question: ${a.ask})`).join('\n') + '\n';
  }
  return template.replace('{{request}}', req).replace('{{mode}}', MODES[mode] || MODES.page).replace('{{schema}}', schema)
    .replace('{{ports}}', portList).replace('{{answers}}', ans);
}

// Pull one JSON object out of a reply that may have a code fence or a sentence around it.
export function parseReply(text) {
  if (typeof text !== 'string') return text;
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fence ? fence[1] : text;
  const a = body.indexOf('{'), b = body.lastIndexOf('}');
  if (a < 0 || b <= a) throw new Error('No JSON object found in the reply.');
  return JSON.parse(body.slice(a, b + 1));
}

const num = (v, d = 0) => { const n = typeof v === 'string' ? parseFloat(v) : v; return Number.isFinite(n) ? n : d; };
const slug = s => String(s || 'new-board').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'new-board';

// Clean whatever came back into a valid entry. Returns { board, fixes } (fixes = what was changed, for the user to see).
export function normalize(raw, ports) {
  const fixes = [], b = structuredClone(raw?.board || raw || {});
  b.schema = 1; b.id = slug(b.id || b.name); b.name = String(b.name || 'New board'); b.maker = String(b.maker || '');
  if (!KINDS.includes(b.kind)) { fixes.push(`Kind "${b.kind}" is not one of ${KINDS.join(', ')}; set to module.`); b.kind = 'module'; }
  b.sources = (Array.isArray(b.sources) ? b.sources : []).filter(s => s && /^https:\/\//.test(s.url || '')).map(s => ({ label: String(s.label || s.url), url: s.url }));
  b.verified = false; b.src_default ||= 'estimate'; b.notes = String(b.notes || ''); b.tags = Array.isArray(b.tags) ? b.tags.map(String) : [];
  const p = b.pcb || {};
  b.pcb = { w: num(p.w, 20), l: num(p.l, 30), t: num(p.t, 1.6), r: num(p.r, 0), color: /^#[0-9a-f]{6}$/i.test(p.color || '') ? p.color : '#1f5f3a' };
  const arr = k => (b[k] = Array.isArray(b[k]) ? b[k].filter(x => x && typeof x === 'object') : []);
  for (const h of arr('holes')) { h.x = num(h.x); h.y = num(h.y); h.d = num(h.d, 3); }
  for (const q of arr('parts')) { q.name = String(q.name || 'Part'); q.shape = q.shape === 'cyl' ? 'cyl' : 'box'; for (const k of ['x', 'y', 'w', 'l', 'h', 'd']) if (q[k] !== undefined) q[k] = num(q[k]); q.h = num(q.h, 1); q.side = q.side === 'bottom' ? 'bottom' : 'top'; if (!/^#[0-9a-f]{6}$/i.test(q.color || '')) q.color = '#3b4047'; if (q.shape === 'box') { q.w = num(q.w, 2); q.l = num(q.l, 2); } else q.d = num(q.d || q.w, 2); }
  b.ports = arr('ports').filter(q => {
    if (!ports[q.type]) { fixes.push(`Left out port "${q.name || q.type}": "${q.type}" is not a known port type.`); return false; }
    if (!EDGES.includes(q.edge)) { fixes.push(`Left out port "${q.name}": edge "${q.edge}" is not one of ${EDGES.join(', ')}.`); return false; }
    q.name = String(q.name || ports[q.type].label); q.at = num(q.at); q.side = q.side === 'bottom' ? 'bottom' : 'top'; return true;
  });
  for (const q of arr('headers')) { q.x = num(q.x); q.y = num(q.y); q.pins = Math.max(1, Math.round(num(q.pins, 1))); q.pitch = num(q.pitch, 2.54); q.axis = q.axis === 'x' ? 'x' : 'y'; q.side = q.side === 'bottom' ? 'bottom' : 'top'; q.h = num(q.h, 8.5); }
  b.keepouts = arr('keepouts').map(q => ({ ...q, name: String(q.name || 'Keep clear'), kind: KEEP_KINDS.includes(q.kind) ? q.kind : 'sensor', x: num(q.x), y: num(q.y), w: num(q.w, 5), l: num(q.l, 5), dir: ['top', 'bottom', 'both'].includes(q.dir) ? q.dir : 'top', reach: num(q.reach, 10) }));
  if (b.screen && b.screen.outline && b.screen.active) {
    const o = b.screen.outline, a = b.screen.active;
    b.screen = { outline: { x: num(o.x), y: num(o.y), w: num(o.w, 10), l: num(o.l, 10), h: num(o.h, 2) }, active: { x: num(a.x), y: num(a.y), w: num(a.w, 8), l: num(a.l, 8) } };
  } else b.screen = null;
  b.clearance = { top: num(b.clearance?.top), bottom: num(b.clearance?.bottom) };
  return { board: b, fixes };
}
// Things that are certainly wrong (errors) or worth a look (checks).
export function validate(b, ports) {
  const errors = [], checks = [], W = b.pcb.w, L = b.pcb.l, inside = (x, y, m = 0) => x >= -m && y >= -m && x <= W + m && y <= L + m;
  if (W < 3 || L < 3 || W > 400 || L > 400) errors.push(`Board size ${W} × ${L} mm looks wrong.`);
  if (b.pcb.t < 0.4 || b.pcb.t > 4) checks.push(`Board thickness ${b.pcb.t} mm is unusual (1.0–1.6 is typical).`);
  b.holes.forEach((h, i) => {
    if (!inside(h.x, h.y)) errors.push(`Hole ${i + 1} at (${h.x}, ${h.y}) is outside the board.`);
    if (h.d < 1 || h.d > 6) checks.push(`Hole ${i + 1} is Ø${h.d} mm; M2–M3 holes are usually 2.2–3.4 mm.`);
    if (Math.min(h.x, h.y, W - h.x, L - h.y) < h.d / 2) checks.push(`Hole ${i + 1} overlaps the board edge.`);
  });
  b.ports.forEach(p => { const len = p.edge[0] === 'y' ? W : L; if (p.at < 0 || p.at > len) errors.push(`${p.name}: "at" ${p.at} mm is past the end of its ${len} mm edge.`); });
  b.parts.forEach(q => { if (q.shape === 'box' && !inside(q.x, q.y, 2)) checks.push(`Part "${q.name}" starts outside the board.`); if (q.h > 40) checks.push(`Part "${q.name}" is ${q.h} mm tall.`); });
  if (b.screen) { const o = b.screen.outline, a = b.screen.active; if (a.x < o.x - 0.5 || a.y < o.y - 0.5 || a.x + a.w > o.x + o.w + 0.5 || a.y + a.l > o.y + o.l + 0.5) checks.push('The lit area of the screen sticks out of the screen outline.'); }
  if (!b.holes.length) checks.push('No mounting holes: the enclosure will hold it with corner brackets.');
  return { errors, checks };
}

// Write measured values into the board. path like "holes[0].x" or "pcb.t".
export function setPath(b, path, value) {
  const keys = String(path).replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean);
  let o = b;
  for (let i = 0; i < keys.length - 1; i++) { if (o[keys[i]] === undefined || o[keys[i]] === null) return false; o = o[keys[i]]; }
  const k = keys[keys.length - 1]; if (!(k in o) && !Array.isArray(o)) return false;
  o[k] = value;
  if (typeof o === 'object' && !Array.isArray(o) && keys.length > 1 && keys[0] !== 'pcb' && keys[0] !== 'screen' && keys[0] !== 'clearance') o.src = 'measured';
  return true;
}
export function getPath(b, path) {
  const keys = String(path).replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean);
  let o = b; for (const k of keys) { if (o == null) return undefined; o = o[k]; } return o;
}

// The library file: just the documented fields, nothing the demo added while loading it.
export function strip(b) {
  const keep = ['schema', 'id', 'name', 'maker', 'kind', 'tags', 'sources', 'verified', 'src_default', 'notes', 'pcb', 'holes', 'screen', 'parts', 'ports', 'headers', 'keepouts', 'clearance'];
  const o = {}; for (const k of keep) if (b[k] !== undefined) o[k] = structuredClone(b[k]); return o;
}
export const ready = (b, ports) => prepare(structuredClone(strip(b)), ports);

// Fit-check plate: a quick, thin print to test the numbers against the real board before printing a case.
// The board drops onto pegs in its holes (or onto a ledge if it has none); a low wall traces its outline
// with the fit gap, and notches mark where each port should be.
export function fitPlate(b, ports, fit, T) {
  const t = T.fitPlate, W = b.pcb.w, L = b.pcb.l, m = t.margin, g = fit;
  const lift = Math.max(t.minLift, b.clearance.bottom + 0.3);   // room for parts under the board
  const z0 = 0, z1 = t.plate, top = z1 + lift + b.pcb.t + t.above;
  const add = [rbox(-g - t.rim - m, -g - t.rim - m, z0, W + g + t.rim + m, L + g + t.rim + m, z1, b.pcb.r + g + t.rim + m)];
  // wall around the outline (open above the board so you can see and lift it out)
  add.push(rbox(-g - t.rim, -g - t.rim, z1 - 0.01, W + g + t.rim, L + g + t.rim, top, b.pcb.r + g + t.rim).subtract(rbox(-g, -g, z1 - 1, W + g, L + g, top + 1, b.pcb.r + g)));
  if (b.holes.length) for (const h of b.holes) {
    add.push(cyl(h.x, h.y, z1 - 0.01, z1 + lift, h.d / 2 + t.pad, 24));
    add.push(cyl(h.x, h.y, z1 + lift - 0.01, z1 + lift + b.pcb.t + t.pin, Math.max(0.5, h.d / 2 - t.pinShrink), 16));
  } else {
    add.push(rbox(-g, -g, z1 - 0.01, W + g, L + g, z1 + lift, b.pcb.r + g).subtract(rbox(t.ledge - g, t.ledge - g, z1 - 1, W + g - t.ledge, L + g - t.ledge, z1 + lift + 1, Math.max(0.2, b.pcb.r - t.ledge))));
  }
  let s = unionAll(add);
  const cuts = [];
  for (const p of b.ports) {
    const sp = ports[p.type]; if (!sp) continue;
    const w = sp.w + 2 * g, zb = z1 + lift + (p.side === 'bottom' ? -sp.h : b.pcb.t) - g, zt = z1 + lift + (p.side === 'bottom' ? 0 : b.pcb.t + sp.h) + g;
    const lo = Math.max(z1 + 0.6, zb), hi = top + 1;
    if (p.edge === 'y-') cuts.push(box(p.at - w / 2, -g - t.rim - 1, lo, p.at + w / 2, -g + 0.01, hi));
    if (p.edge === 'y+') cuts.push(box(p.at - w / 2, L + g - 0.01, lo, p.at + w / 2, L + g + t.rim + 1, hi));
    if (p.edge === 'x-') cuts.push(box(-g - t.rim - 1, p.at - w / 2, lo, -g + 0.01, p.at + w / 2, hi));
    if (p.edge === 'x+') cuts.push(box(W + g - 0.01, p.at - w / 2, lo, W + g + t.rim + 1, p.at + w / 2, hi));
    void zt;
  }
  if (cuts.length) s = s.subtract(unionAll(cuts));
  return s;
}
