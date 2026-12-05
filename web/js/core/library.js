// Loads the board library: index.json lists board files; ports.json holds shared port shapes.
// Nothing here knows about any particular board, so adding a board is just adding a JSON file.
export async function loadLibrary(base = 'library/') {
  const get = async p => { const r = await fetch(base + p); if (!r.ok) throw new Error(p + ': ' + r.status); return r.json(); };
  const [index, ports] = await Promise.all([get('index.json'), get('ports.json')]);
  const boards = {}, problems = [];
  await Promise.all(index.boards.map(async id => {
    try { boards[id] = prepare(await get('boards/' + id + '.json'), ports.ports); }
    catch (e) { problems.push(id + ': ' + e.message); }
  }));
  return { boards, ports: ports.ports, order: index.boards.filter(id => boards[id]), problems };
}

// Fill in defaults and work out the board's local bounding box.
export function prepare(b, ports) {
  b.holes ||= []; b.parts ||= []; b.ports ||= []; b.headers ||= []; b.keepouts ||= [];
  const t = b.pcb.t;
  let top = 0, bottom = 0;
  for (const p of b.parts) (p.side === 'bottom' ? (bottom = Math.max(bottom, p.h)) : (top = Math.max(top, p.h)));
  for (const h of b.headers) (h.side === 'bottom' ? (bottom = Math.max(bottom, h.h)) : (top = Math.max(top, h.h)));
  for (const p of b.ports) { const s = ports[p.type]; if (s) (p.side === 'bottom' ? (bottom = Math.max(bottom, s.h)) : (top = Math.max(top, s.h))); }
  if (b.screen) top = Math.max(top, b.screen.outline.h);
  b.clearance = { top: Math.max(top, b.clearance?.top || 0), bottom: Math.max(bottom, b.clearance?.bottom || 0) };
  b.box = { min: [0, 0, -b.clearance.bottom], max: [b.pcb.w, b.pcb.l, t + b.clearance.top] };
  b.estimates = countEstimates(b);
  b.short = b.short || b.name.replace(/\s*\(.*?\)\s*/g, ' ').replace(/\s+24 GHz.*$/, '').trim();
  return b;
}
function countEstimates(b) {
  const def = b.src_default || 'estimate';
  let n = 0;
  for (const k of ['holes', 'parts', 'ports', 'headers', 'keepouts']) for (const x of b[k]) if ((x.src || def) === 'estimate') n++;
  return n;
}
