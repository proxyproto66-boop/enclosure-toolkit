// The link to the Fusion add-in. Inside Fusion the page is served by the add-in on this computer
// (http://127.0.0.1:...), and everything that needs Fusion or the disk goes through its small API.
// In the browser demo none of this is used, and the page falls back to the browser's storage.
export const fusion = /[?&]fusion=1\b/.test(location.search);
const token = new URLSearchParams(location.search).get('t') || '';

async function api(path, body, method) {
  const headers = { 'X-ET-Token': token };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const r = await fetch('/api/' + path, { method: method || (body === undefined ? 'GET' : 'POST'), headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text();
  let j; try { j = JSON.parse(t); } catch (e) { throw new Error(t.slice(0, 300) || ('HTTP ' + r.status)); }
  if (!r.ok || j.error) throw new Error(j.error || ('HTTP ' + r.status));
  return j;
}

// Small key/value store: the add-in keeps it in a file, the demo in the browser.
export const store = {
  async get(key, fallback) {
    if (fusion) { try { const j = await api('store?key=' + encodeURIComponent(key)); return j.value ?? fallback; } catch (e) { return fallback; } }
    try { const v = localStorage.getItem(key); return v == null ? fallback : JSON.parse(v); } catch (e) { return fallback; }
  },
  async set(key, value) {
    if (fusion) return api('store', { key, value });
    localStorage.setItem(key, JSON.stringify(value));
  },
};

// Save a file: the add-in writes it to Documents/Enclosure Toolkit; the demo uses the artifact's downloads.
export async function saveFile(filename, data, toast) {
  if (fusion) {
    let b64 = '';
    const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
    for (let i = 0; i < bytes.length; i += 0x8000) b64 += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    try { const j = await api('file', { filename, data: btoa(b64) }); toast('Saved to ' + j.path); } catch (e) { toast('Could not save: ' + e.message); }
    return;
  }
  let d = null; try { d = window.claude?.use ? await window.claude.use('downloads') : null; } catch (e) { d = null; }
  if (!d) { toast('Downloads are not available in this view. Open the demo on claude.ai to save files.'); return; }
  try { await d.save({ filename, data }); toast('Saved ' + filename); } catch (e) { if (e?.code !== 'declined') toast('Could not save: ' + (e?.message || e?.code || e)); }
}

// Gemini through the add-in (it holds the key and does the web search).
export async function askGemini(prompt, images = []) {
  const imgs = [];
  for (const f of images) {
    const buf = new Uint8Array(await f.arrayBuffer()); let s = '';
    for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    imgs.push({ mime: f.type || 'image/png', data: btoa(s) });
  }
  return api('ai', { prompt, images: imgs });
}
export const aiSettings = () => api('settings');
export const saveAiSettings = s => api('settings', s);
export const buildInFusion = payload => api('build', payload);
export const reloadToolkit = () => api('reload', {});
export const setWindow = mode => api('window', { mode });
export const version = () => api('version');
