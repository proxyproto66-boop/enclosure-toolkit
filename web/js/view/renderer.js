// Small WebGL renderer: lit solids with per-vertex colour, edge lines, grid, a section plane,
// X-ray transparency. No libraries, so it works offline and inside Fusion's panels later.
import * as M from '../core/mat.js';

const VS = `
attribute vec3 aPos; attribute vec3 aNrm; attribute vec3 aCol;
uniform mat4 uM; uniform mat4 uVP;
varying vec3 vN; varying vec3 vW; varying vec3 vC;
void main(){ vec4 w = uM * vec4(aPos,1.0); vW = w.xyz; vN = mat3(uM) * aNrm; vC = aCol; gl_Position = uVP * w; }`;
const FS = `
precision highp float;
varying vec3 vN; varying vec3 vW; varying vec3 vC;
uniform float uAlpha; uniform vec4 uClip; uniform float uClipOn; uniform vec3 uEye;
uniform vec3 uCap; uniform float uCapOn; uniform vec3 uTint; uniform float uTintAmt; uniform float uFlat; uniform vec3 uFlatCol;
void main(){
  if (uClipOn > 0.5 && dot(vec4(vW,1.0), uClip) > 0.0) discard;
  vec3 n = normalize(vN); vec3 v = normalize(uEye - vW);
  if (dot(n, v) < 0.0) { if (uClipOn > 0.5) { if (uCapOn < 0.5) discard; gl_FragColor = vec4(uCap, 1.0); return; } n = -n; }
  vec3 base = mix(vC, uTint, uTintAmt);
  if (uFlat > 0.5) base = uFlatCol;
  // Studio lighting, roughly like Fusion's default environment: a cool sky above and a warm floor
  // below (hemisphere light), a soft key light from the upper front, a headlight so nothing goes
  // black, a gentle highlight and a faint reflection of the sky at grazing angles.
  vec3 sky = vec3(0.76, 0.75, 0.73), ground = vec3(0.34, 0.31, 0.28);
  vec3 hemi = mix(ground, sky, n.z * 0.5 + 0.5);
  vec3 L = normalize(vec3(-0.35, -0.55, 0.76));
  float key = max(dot(n, L), 0.0);
  float head = max(dot(n, v), 0.0);
  vec3 h = normalize(L + v);
  float spec = pow(max(dot(n, h), 0.0), 40.0) * 0.28 + pow(max(dot(n, normalize(v + vec3(0.0, 0.0, 0.6))), 0.0), 90.0) * 0.10;
  float fres = pow(1.0 - head, 4.0);
  vec3 env = mix(ground, sky, reflect(-v, n).z * 0.5 + 0.5);
  vec3 col = base * (hemi * 0.58 + key * 0.42 * vec3(1.0, 0.96, 0.9) + head * 0.2) + spec * vec3(1.0) + env * fres * 0.14;
  gl_FragColor = vec4(col, uAlpha);
}`;
const LVS = `attribute vec3 aPos; uniform mat4 uM; uniform mat4 uVP; varying vec3 vW;
void main(){ vec4 w = uM * vec4(aPos,1.0); vW = w.xyz; gl_Position = uVP * w; }`;
const LFS = `precision highp float; varying vec3 vW; uniform vec4 uColor; uniform vec4 uClip; uniform float uClipOn;
void main(){ if (uClipOn > 0.5 && dot(vec4(vW,1.0), uClip) > 0.0) discard; gl_FragColor = uColor; }`;

// Soft ground shadow: a rounded rectangle under each part that fades out at its edges.
const SVS = `attribute vec3 aPos; uniform mat4 uVP; varying vec2 vQ; uniform vec4 uRect; uniform float uZ;
void main(){ vQ = aPos.xy; vec2 c = (uRect.xy + uRect.zw) * 0.5, hw = (uRect.zw - uRect.xy) * 0.5; gl_Position = uVP * vec4(c + aPos.xy * hw, uZ, 1.0); }`;
const SFS = `precision highp float; varying vec2 vQ; uniform vec2 uSize; uniform float uSoft; uniform float uDark;
void main(){ vec2 p = abs(vQ) * uSize; vec2 inner = uSize - vec2(uSoft); vec2 d = max(p - inner, 0.0);
  float a = 1.0 - smoothstep(0.0, uSoft, length(d)); gl_FragColor = vec4(0.0, 0.0, 0.0, a * a * uDark); }`;

// Smooth the shading across gently curved surfaces (cylinders, fillets) but keep sharp edges sharp.
function smoothNormals(mesh, deg = 38) {
  const pos = mesh.pos, nrm = mesh.nrm, n = pos.length / 3, out = new Float32Array(nrm.length), cosT = Math.cos(deg * Math.PI / 180);
  const groups = new Map();
  for (let i = 0; i < n; i++) {
    const k = Math.round(pos[i * 3] * 1000) + ',' + Math.round(pos[i * 3 + 1] * 1000) + ',' + Math.round(pos[i * 3 + 2] * 1000);
    let g = groups.get(k); if (!g) groups.set(k, g = []); g.push(i);
  }
  for (const g of groups.values()) for (const i of g) {
    let x = 0, y = 0, z = 0;
    for (const j of g) { const d = nrm[i * 3] * nrm[j * 3] + nrm[i * 3 + 1] * nrm[j * 3 + 1] + nrm[i * 3 + 2] * nrm[j * 3 + 2]; if (d >= cosT) { x += nrm[j * 3]; y += nrm[j * 3 + 1]; z += nrm[j * 3 + 2]; } }
    const l = Math.hypot(x, y, z) || 1; out[i * 3] = x / l; out[i * 3 + 1] = y / l; out[i * 3 + 2] = z / l;
  }
  return out;
}
function meshBox(pos) {
  const min = [1e9, 1e9, 1e9], max = [-1e9, -1e9, -1e9];
  for (let i = 0; i < pos.length; i += 3) for (let k = 0; k < 3; k++) { const v = pos[i + k]; if (v < min[k]) min[k] = v; if (v > max[k]) max[k] = v; }
  return { min, max };
}

export class Renderer {
  constructor(canvas) {
    this.cv = canvas;
    const opt = { antialias: true, preserveDrawingBuffer: true, alpha: true, premultipliedAlpha: false, stencil: true };
    const gl = this.gl = canvas.getContext('webgl2', opt) || canvas.getContext('webgl', opt);
    if (!gl) throw new Error('WebGL is not available in this browser');
    this.u32 = gl instanceof WebGL2RenderingContext || !!gl.getExtension('OES_element_index_uint');
    this.solid = this.prog(VS, FS, ['aPos', 'aNrm', 'aCol']);
    this.line = this.prog(LVS, LFS, ['aPos']);
    this.shadow = this.prog(SVS, SFS, ['aPos']);
    this.quad = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.quad); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, 1, 1, 0, -1, 1, 0]), gl.STATIC_DRAW);
    this.cache = new Map();
    this.dyn = this.gl.createBuffer();
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1, 1);
    this.grid = null;
  }
  prog(vs, fs, attrs) {
    const gl = this.gl, p = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      gl.attachShader(p, s);
    }
    attrs.forEach((a, i) => gl.bindAttribLocation(p, i, a));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) { const name = gl.getActiveUniform(p, i).name; u[name] = gl.getUniformLocation(p, name); }
    return { p, u, n: attrs.length };
  }
  upload(key, mesh) {
    if (this.cache.has(key)) return this.cache.get(key);
    const gl = this.gl, mk = (target, data) => { const b = gl.createBuffer(); gl.bindBuffer(target, b); gl.bufferData(target, data, gl.STATIC_DRAW); return b; };
    let idx = mesh.idx;
    if (idx instanceof Uint32Array && !this.u32) idx = new Uint16Array(idx);
    const g = { pos: mk(gl.ARRAY_BUFFER, mesh.pos), nrm: mk(gl.ARRAY_BUFFER, mesh.smooth === false ? mesh.nrm : smoothNormals(mesh)), box: meshBox(mesh.pos), col: mk(gl.ARRAY_BUFFER, mesh.col),
      idx: mk(gl.ELEMENT_ARRAY_BUFFER, idx), count: idx.length, type: idx instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT,
      lines: mesh.lines.length ? mk(gl.ARRAY_BUFFER, mesh.lines) : null, lcount: mesh.lines.length / 3, mesh };
    this.cache.set(key, g);
    return g;
  }
  drop(key) {
    const g = this.cache.get(key); if (!g) return;
    const gl = this.gl; for (const b of [g.pos, g.nrm, g.col, g.idx, g.lines]) if (b) gl.deleteBuffer(b);
    this.cache.delete(key);
  }
  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2), w = this.cv.clientWidth, h = this.cv.clientHeight;
    if (this.cv.width !== Math.round(w * dpr) || this.cv.height !== Math.round(h * dpr)) { this.cv.width = Math.round(w * dpr); this.cv.height = Math.round(h * dpr); }
    return [w, h];
  }
  // frame: { vp, eye, bg, clip:{on,plane}, items:[{g, M, alpha, tint, tintAmt, edges, edgeColor}], lines:[{data, color}], grid }
  draw(f) {
    const gl = this.gl;
    gl.viewport(0, 0, this.cv.width, this.cv.height);
    gl.clearColor(...(f.bg || [0, 0, 0]), f.bg ? 1 : 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const cutters = f.items.filter(i => i.cutter), opaque = f.items.filter(i => !i.cutter && (i.alpha ?? 1) >= 1), clear = f.items.filter(i => !i.cutter && (i.alpha ?? 1) < 1);
    if (f.shadow) this.drawShadows(f);
    gl.disable(gl.BLEND); gl.depthMask(true);
    for (const it of opaque) this.drawSolid(it, f);
    if (cutters.length) this.drawCutters(cutters, f);
    gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    if (f.grid) this.drawLines(f.grid.data, f.grid.color, M.ident(), f, 1);
    if (f.grid?.major) this.drawLines(f.grid.major, f.grid.majorColor, M.ident(), f, 1);
    if (f.grid?.axes) for (const a of f.grid.axes) this.drawLines(a.data, a.color, M.ident(), f, 1);
    for (const it of opaque) if (it.edges && it.g.lines) this.drawLines(it.g.lines, it.edgeColor, it.M, f, it.g.lcount);
    for (const l of f.lines || []) this.drawLines(l.data, l.color, l.M || M.ident(), f, 0);
    gl.depthMask(false);
    for (const it of clear) this.drawSolid(it, f);
    for (const it of clear) if (it.edges && it.g.lines) this.drawLines(it.g.lines, it.edgeColor, it.M, f, it.g.lcount);
    gl.disable(gl.DEPTH_TEST);
    for (const l of f.overlay || []) this.drawLines(l.data, l.color, M.ident(), f, 0);
    gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.disable(gl.BLEND);
  }
  // Show solids cut away from what is already drawn, without doing the boolean: where a cutter's front is
  // in front of the surface and its back is behind it, the pocket's inside (the cutter's back faces) shows.
  drawCutters(cutters, f) {
    const gl = this.gl;
    gl.enable(gl.STENCIL_TEST); gl.clearStencil(0); gl.clear(gl.STENCIL_BUFFER_BIT); gl.enable(gl.CULL_FACE);
    gl.disable(gl.POLYGON_OFFSET_FILL);
    gl.colorMask(false, false, false, false); gl.depthMask(false); gl.cullFace(gl.BACK); gl.depthFunc(gl.LESS);
    gl.stencilFunc(gl.ALWAYS, 1, 0xff); gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
    for (const it of cutters) this.drawSolid(it, f);
    gl.colorMask(true, true, true, true); gl.depthMask(true); gl.cullFace(gl.FRONT); gl.depthFunc(gl.GREATER);
    gl.stencilFunc(gl.EQUAL, 1, 0xff); gl.stencilOp(gl.KEEP, gl.KEEP, gl.ZERO);
    for (const it of cutters) this.drawSolid(it, f);
    gl.depthFunc(gl.LESS); gl.disable(gl.CULL_FACE); gl.disable(gl.STENCIL_TEST); gl.enable(gl.POLYGON_OFFSET_FILL);
  }
  drawShadows(f) {
    const gl = this.gl, s = this.shadow, z = f.shadow.z;
    gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false);
    gl.useProgram(s.p); gl.uniformMatrix4fv(s.u.uVP, false, f.vp); gl.uniform1f(s.u.uZ, z);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.disableVertexAttribArray(1); gl.disableVertexAttribArray(2);
    for (const it of f.items) {
      if (it.noShadow || it.cutter || (it.alpha ?? 1) < 0.5 || !it.g.box) continue;
      const b = it.g.box, min = [1e9, 1e9, 1e9], max = [-1e9, -1e9, -1e9];
      for (let c = 0; c < 8; c++) { const p = M.xform(it.M, [c & 1 ? b.max[0] : b.min[0], c & 2 ? b.max[1] : b.min[1], c & 4 ? b.max[2] : b.min[2]]); for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], p[k]); max[k] = Math.max(max[k], p[k]); } }
      const lift = Math.max(0, min[2] - z), hgt = max[2] - min[2];
      const soft = 5 + hgt * 0.45 + lift * 0.7, grow = soft * 0.85;
      const r = [min[0] - grow, min[1] - grow, max[0] + grow, max[1] + grow];
      gl.uniform4fv(s.u.uRect, r); gl.uniform2fv(s.u.uSize, [(r[2] - r[0]) / 2, (r[3] - r[1]) / 2]);
      gl.uniform1f(s.u.uSoft, soft); gl.uniform1f(s.u.uDark, 0.62 / (1 + lift * 0.04));
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    }
    gl.depthMask(true);
  }
  drawSolid(it, f) {
    const gl = this.gl, s = this.solid, g = it.g;
    gl.useProgram(s.p);
    gl.uniformMatrix4fv(s.u.uM, false, it.M); gl.uniformMatrix4fv(s.u.uVP, false, f.vp);
    gl.uniform1f(s.u.uAlpha, it.alpha ?? 1); gl.uniform3fv(s.u.uEye, f.eye);
    gl.uniform4fv(s.u.uClip, f.clip?.plane || [0, 0, 0, 0]); gl.uniform1f(s.u.uClipOn, f.clip?.on && !it.noClip ? 1 : 0);
    gl.uniform3fv(s.u.uCap, f.capColor || [0.9, 0.3, 0.25]); gl.uniform1f(s.u.uCapOn, it.noCap ? 0 : 1);
    gl.uniform3fv(s.u.uTint, it.tint || [0, 0, 0]); gl.uniform1f(s.u.uTintAmt, it.tintAmt || 0);
    gl.uniform1f(s.u.uFlat, it.flat ? 1 : 0); gl.uniform3fv(s.u.uFlatCol, it.flat || [0, 0, 0]);
    for (const [i, buf, size] of [[0, g.pos, 3], [1, g.nrm, 3], [2, g.col, 3]]) {
      gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, size, gl.FLOAT, false, 0, 0);
    }
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, g.idx);
    gl.drawElements(gl.TRIANGLES, g.count, g.type, 0);
    gl.disableVertexAttribArray(1); gl.disableVertexAttribArray(2);
  }
  drawLines(data, color, Mm, f, count) {
    const gl = this.gl, s = this.line;
    gl.useProgram(s.p);
    if (data instanceof WebGLBuffer) gl.bindBuffer(gl.ARRAY_BUFFER, data);
    else { gl.bindBuffer(gl.ARRAY_BUFFER, this.dyn); gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW); count = data.length / 3; }
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.disableVertexAttribArray(1); gl.disableVertexAttribArray(2);
    gl.uniformMatrix4fv(s.u.uM, false, Mm); gl.uniformMatrix4fv(s.u.uVP, false, f.vp);
    gl.uniform4fv(s.u.uColor, color);
    gl.uniform4fv(s.u.uClip, f.clip?.plane || [0, 0, 0, 0]); gl.uniform1f(s.u.uClipOn, f.clip?.on ? 1 : 0);
    gl.drawArrays(gl.LINES, 0, count);
  }
  static gridLines(size = 200, step = 5, major = 50) {
    const minor = [], maj = [];
    for (let v = -size; v <= size + 1e-6; v += step) {
      const arr = Math.abs(v % major) < 1e-6 ? maj : minor;
      if (Math.abs(v) < 1e-6) continue;
      arr.push(v, -size, 0, v, size, 0, -size, v, 0, size, v, 0);
    }
    return { data: new Float32Array(minor), major: new Float32Array(maj),
      axes: [{ data: new Float32Array([-size, 0, 0, size, 0, 0]), color: [0.85, 0.2, 0.15, 0.9] },
             { data: new Float32Array([0, -size, 0, 0, size, 0]), color: [0.2, 0.62, 0.3, 0.9] }] };
  }
}
