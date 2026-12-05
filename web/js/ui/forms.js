// Settings forms are generated from a short list of field definitions, so a tool only lists
// its settings ({ label, type, unit }) and never needs its own form code.
import { tryExpr, fmt } from '../core/expr.js';

export function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'html') e.innerHTML = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c !== null && c !== undefined && c !== false) e.append(c.nodeType ? c : document.createTextNode(String(c)));
  return e;
}

let uid = 0;
// def: { label, type: 'text'|'expr'|'bool'|'select', unit, options:[[value,label]], note }
export function field(def, value, params, commit) {
  const id = 'f' + (++uid);
  if (def.type === 'bool') {
    const sw = el('button', { class: 'sw', role: 'switch', 'aria-checked': String(!!value), 'aria-label': def.label, id });
    sw.onclick = () => commit(!value);
    return el('div', { class: 'tog' }, el('label', { for: id }, def.label), sw);
  }
  if (def.type === 'select') {
    const s = el('select', { id }, def.options.map(([v, l]) => el('option', { value: v, selected: String(v) === String(value) }, l)));
    s.onchange = () => commit(s.value);
    return el('div', { class: 'f' }, el('label', { for: id }, def.label), s, el('span', { class: 'val' }));
  }
  const inp = el('input', { id, type: 'text', value: value ?? '', spellcheck: 'false', autocomplete: 'off', inputmode: def.type === 'expr' ? 'decimal' : undefined });
  const out = el('span', { class: 'val' });
  const row = el('div', { class: 'f' }, el('label', { for: id }, def.label), inp, out);
  const check = () => {
    if (def.type !== 'expr') return true;
    const r = tryExpr(inp.value, params);
    row.classList.toggle('bad', !!r.err);
    out.textContent = r.err ? '!' : (/^\s*-?[\d.]+\s*$/.test(inp.value) ? (def.unit || '') : '= ' + fmt(r.v) + ' ' + (def.unit || ''));
    inp.title = r.err || '';
    return !r.err;
  };
  check();
  inp.oninput = check;
  const done = () => { if (String(inp.value) !== String(value ?? '') && check()) commit(inp.value.trim()); };
  inp.onchange = done;
  inp.onkeydown = e => { if (e.key === 'Enter') { inp.blur(); } if (e.key === 'Escape') { inp.value = value ?? ''; check(); inp.blur(); } };
  return row;
}
