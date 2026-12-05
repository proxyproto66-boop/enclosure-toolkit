// Microphone port: a small hole, and a tube behind it that meets the board's mic (with a foam gasket) so the case doesn't echo.
import { faceFields, onWall, surfaceBehind } from './place.js';
import { discD } from './common5.js';
import { fmt } from '../../core/expr.js';

export default {
  type: 'mic', label: 'Microphone port', group: 'wall', faces: 'all', icon: 'mic',
  help: 'A small sound hole with a sealed tube down to the board microphone.',
  fields: () => [...faceFields],
  defaults: () => ({ wall: 'top', u: '0', z: '0' }),
  plan(ctx, a) {
    const m = ctx.K.mic, r = onWall(ctx, a, m.tube + 2, m.tube + 2, 'Microphone port');
    if (!r.F) return r;
    const s = surfaceBehind(ctx, r.F, r.u, r.z), info = [];
    if (!s) r.warn.push('Microphone port: no board behind it. Put it over the microphone.');
    else info.push(`The tube stops ${m.gasket} mm short of the ${s.what}: fill that with a ring of foam tape to seal it.`);
    return { ...r, gap: s ? s.gap : 0, info, bom: s ? { 'Foam tape (for the mic gasket)': 1 } : {} };
  },
  build(ctx, a, r) {
    const m = ctx.K.mic, t = r.F.thick, len = Math.max(0, r.gap - m.gasket);
    const out = { cut: [discD(r.u, r.z, m.hole / 2, -1, t + len + 1, 12)] };
    if (len > 0.3) out.add = [discD(r.u, r.z, m.tube / 2, t - 0.01, t + len, 20)];
    return out;
  },
};
