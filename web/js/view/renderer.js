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
  float key = max(dot(n, normalize(vec3(0.35, -0.45, 0.82))), 0.0);
  float fill = max(dot(n, normalize(vec3(-0.6, 0.55, 0.35))), 0.0);
  float rim = pow(1.0 - max(dot(n, v), 0.0), 3.0);
  vec3 col = base * (0.42 + 0.55 * key + 0.18 * fill) + rim * 0.08;
  gl_FragColor = vec4(col, uAlpha);
}`;
const LVS = `attribute vec3 aPos; uniform mat4 uM; uniform mat4 uVP; varying vec3 vW;
void main(){ vec4 w = uM * vec4(aPos,1.0); vW = w.xyz; gl_Position = uVP * w; }`;
const LFS = `precision highp float; varying vec3 vW; uniform vec4 uColor; uniform vec4 uClip; uniform float uClipOn;
void main(){ if (uClipOn > 0.5 && dot(vec4(vW,1.0), uClip) > 0.0) discard; gl_FragColor = uColor; }`;

export class Renderer {
  constructor(canvas) {
    this.cv = canvas;
    const opt = { antialias: true, preserveDrawingBuffer: true, alpha: false };
    const gl = this.gl = canvas.getContext('webgl2', opt) || canvas.getContext('webgl', opt);
    if (!gl) throw new Error('WebGL is not available in this browser');
    this.u32 = gl instanceof WebGL2RenderingContext || !!gl.getExtension('OES_element_index_uint');
    this.solid = this.prog(VS, FS, ['aPos', 'aNrm', 'aCol']);
    this.line = this.prog(LVS, LFS, ['aPos']);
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
    const g = { pos: mk(gl.ARRAY_BUFFER, mesh.pos), nrm: mk(gl.ARRAY_BUFFER, mesh.nrm), col: mk(gl.ARRAY_BUFFER, mesh.col),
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
    gl.clearColor(...f.bg, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const opaque = f.items.filter(i => (i.alpha ?? 1) >= 1), clear = f.items.filter(i => (i.alpha ?? 1) < 1);
    gl.disable(gl.BLEND); gl.depthMask(true);
    for (const it of opaque) this.drawSolid(it, f);
    gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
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
