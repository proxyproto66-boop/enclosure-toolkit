// Orbit camera: spin around a target, pan, zoom toward the cursor, standard views, fit to the model.
import * as M from '../core/mat.js';

export class Camera {
  constructor() { this.target = [0, 0, 0]; this.dist = 220; this.az = -35; this.el = 32; this.fov = 35; this.w = 1; this.h = 1; this.ortho = false; }
  get eye() {
    const a = this.az * Math.PI / 180, e = this.el * Math.PI / 180;
    return [this.target[0] + this.dist * Math.cos(e) * Math.sin(a), this.target[1] - this.dist * Math.cos(e) * Math.cos(a), this.target[2] + this.dist * Math.sin(e)];
  }
  up() { return Math.abs(this.el) > 89.5 ? [Math.sin(this.az * Math.PI / 180), Math.cos(this.az * Math.PI / 180), 0] : [0, 0, 1]; }
  matrices() {
    const view = M.lookAt(this.eye, this.target, this.up());
    const asp = this.w / this.h, far = this.dist * 20 + 2000, near = Math.max(0.5, this.dist / 200);
    const proj = this.ortho ? M.ortho(this.orthoH() * asp, this.orthoH(), -far, far) : M.persp(this.fov, asp, near, far);
    this.viewM = view; this.proj = proj; this.vp = M.mul(proj, view); this.ivp = M.invert(this.vp);
    return this.vp;
  }
  orthoH() { return 2 * this.dist * Math.tan(this.fov * Math.PI / 360); }
  // A ray from the eye through screen point (px,py) in CSS pixels.
  ray(px, py) {
    const x = px / this.w * 2 - 1, y = 1 - py / this.h * 2;
    const a = M.xform(this.ivp, [x, y, -1]), b = M.xform(this.ivp, [x, y, 1]);
    return { o: a, d: M.norm(M.sub(b, a)) };
  }
  project(p) {
    const q = M.xform(this.vp, p);
    return [(q[0] + 1) / 2 * this.w, (1 - q[1]) / 2 * this.h, q[2]];
  }
  // How many mm one screen pixel covers at a point.
  mmPerPx(p) {
    const d = this.ortho ? this.dist : Math.max(1, M.dist(this.eye, p));
    return 2 * d * Math.tan(this.fov * Math.PI / 360) / this.h;
  }
  orbit(dx, dy) { this.az += dx * 0.35; this.el = Math.max(-89.9, Math.min(89.9, this.el + dy * 0.35)); }
  pan(dx, dy) {
    const k = this.mmPerPx(this.target), a = this.az * Math.PI / 180, e = this.el * Math.PI / 180;
    const right = [Math.cos(a), Math.sin(a), 0], up = [-Math.sin(e) * Math.sin(a), Math.sin(e) * Math.cos(a), Math.cos(e)];
    this.target = M.add(this.target, M.add(M.scale(right, -dx * k), M.scale(up, dy * k)));
  }
  zoom(f, px, py) {
    const before = px !== undefined ? this.planeHit(px, py) : null;
    this.dist = Math.max(8, Math.min(3000, this.dist * f));
    if (before) { this.matrices(); const after = this.planeHit(px, py); if (after) this.target = M.add(this.target, M.sub(before, after)); }
  }
  planeHit(px, py) {
    this.matrices(); const r = this.ray(px, py), n = M.sub(this.eye, this.target);
    const den = M.dot(r.d, n); if (Math.abs(den) < 1e-9) return null;
    const t = M.dot(M.sub(this.target, r.o), n) / den; return t > 0 ? M.add(r.o, M.scale(r.d, t)) : null;
  }
  view(name) {
    const v = { top: [0, 90], bottom: [0, -90], front: [0, 0], back: [180, 0], left: [-90, 0], right: [90, 0], iso: [-35, 32] }[name];
    if (v) { this.az = v[0]; this.el = v[1] === 90 ? 89.99 : v[1] === -90 ? -89.99 : v[1]; }
  }
  fit(box) {
    if (!box) { this.target = [0, 0, 0]; this.dist = 220; return; }
    this.target = box.min.map((v, i) => (v + box.max[i]) / 2);
    const r = Math.max(20, M.dist(box.min, box.max) / 2);
    this.dist = r / Math.sin(this.fov * Math.PI / 360) * 1.05;
  }
}
