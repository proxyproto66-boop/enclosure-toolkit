// Safe little expression evaluator for number fields: "12", "w/2 + gap", "(clearance*2)+1.6".
// Only numbers, + - * / ( ) and parameter names. No eval.
export function evalExpr(src, params, seen = new Set()) {
  if (typeof src === 'number') return src;
  const s = String(src ?? '').trim();
  if (s === '') return 0;
  const toks = s.match(/\d*\.\d+|\d+|[A-Za-z_][A-Za-z0-9_]*|[-+*/()]/g);
  if (!toks || toks.join('') !== s.replace(/\s+/g, '')) throw new Error('Use numbers, + - * / ( ) and parameter names');
  let i = 0;
  const peek = () => toks[i], next = () => toks[i++];
  function prim() {
    const t = next();
    if (t === undefined) throw new Error('Unfinished expression');
    if (t === '(') { const v = sum(); if (next() !== ')') throw new Error('Missing )'); return v; }
    if (t === '-') return -prim();
    if (t === '+') return prim();
    if (/^[\d.]/.test(t)) return parseFloat(t);
    const p = params[t];
    if (!p) throw new Error(`No parameter called "${t}"`);
    if (seen.has(t)) throw new Error(`"${t}" refers to itself`);
    seen.add(t);
    const v = evalExpr(p.expr, params, seen);
    seen.delete(t);
    return v;
  }
  function prod() { let v = prim(); while (peek() === '*' || peek() === '/') { const op = next(), r = prim(); v = op === '*' ? v * r : v / r; } return v; }
  function sum() { let v = prod(); while (peek() === '+' || peek() === '-') { const op = next(), r = prod(); v = op === '+' ? v + r : v - r; } return v; }
  const v = sum();
  if (i !== toks.length) throw new Error('Unexpected "' + toks[i] + '"');
  if (!isFinite(v)) throw new Error('Not a number');
  return v;
}
export function tryExpr(src, params, fallback = 0) {
  try { return { v: evalExpr(src, params), err: null }; } catch (e) { return { v: fallback, err: e.message }; }
}
export const fmt = (v, d = 2) => (Math.round(v * 10 ** d) / 10 ** d).toString();
