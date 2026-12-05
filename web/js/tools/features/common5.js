// Small shared bits for the controls / sound / air / light tools.
import { holeD, rectD, throughD, boxL } from './util.js';
import { circle } from '../../core/shapes.js';

// The hole for a panel part: circle or rectangle (+ an optional key slot that stops it turning).
export function partHole(sp, u, v, fit, d0, d1) {
  const out = [];
  if (sp.shape === 'rect') out.push(rectD(u, v, sp.w + 2 * fit, sp.h + 2 * fit, (sp.r || 0) + fit, d0, d1));
  else out.push(holeD(u, v, sp.d / 2 + fit, d0, d1, 32));
  if (sp.key) out.push(boxL(u - sp.key.w / 2 - fit, d0, v + sp.key.at - sp.key.h / 2 - fit, u + sp.key.w / 2 + fit, d1, v + sp.key.at + sp.key.h / 2 + fit));   // slot for the anti-turn tab
  return out;
}
export const partSize = (sp, fit) => sp.shape === 'rect' ? [sp.w + 2 * fit, sp.h + 2 * fit] : [sp.d + 2 * fit, sp.d + 2 * fit];
export const discD = (u, v, r, d0, d1, seg = 32) => throughD(circle(u, v, r, seg), d0, d1);
