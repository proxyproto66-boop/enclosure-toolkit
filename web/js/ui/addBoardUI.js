// "Add a board or module" window: describe it, let an AI fill in the library entry, answer its
// questions with calipers, check it in 3D, print a fit-check plate, then save it to the library.
import * as M from '../core/mat.js';
import { fmt } from '../core/expr.js';
import { boardMesh, keepoutMesh } from '../core/geom.js';
import { Renderer } from '../view/renderer.js';
import { Camera } from '../view/camera.js';
import { stl, zip } from '../core/export.js';
import { fusion, store, saveFile, askGemini, aiSettings, saveAiSettings } from '../bridge.js';
import { KINDS, buildPrompt, parseReply, normalize, validate, setPath, getPath, strip, ready, fitPlate } from '../tools/boardAgent.js';

const KIND_LABEL = { controller: 'Controller board', display: 'Display', sensor: 'Sensor', module: 'Module', power: 'Power' };

export function createAddBoardUI(api) {
  const { lib, tune, el, toast, onSaved } = api;
  let template = null, schema = null, root = null, ren = null, cam = null, raf = 0, ctl = null;
  const S = { step: 'describe', request: { text: '', kind: '', hints: '' }, images: [], draft: null, questions: [], answers: {}, fixes: [], summary: '', mode: 'page', busy: false, err: '', round: 1, meshKey: '', chatPrompt: '' };

  async function load() {
    if (template) return;
    const get = async u => { const r = await fetch(new URL(u, location.href)); if (!r.ok) throw new Error(u + ': ' + r.status); return r.text(); };
    [template, schema] = await Promise.all([get('settings/add-board-prompt.md'), get('library/README.md')]);
  }
  async function sampler() { try { return window.claude?.use ? await window.claude.use('sample') : null; } catch (e) { return null; } }

  // ---------------- window ----------------
  function open(board = null) {
    if (!root) {
      root = el('div', { class: 'modal wiz', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Add a board or module' });
      root.addEventListener('click', e => { if (e.target === root) close(); });
      addEventListener('keydown', e => { if (!root.hidden && e.key === 'Escape') close(); });
      document.body.append(root);
    }
    if (board) { S.draft = strip(board); S.questions = []; S.fixes = []; S.summary = 'Editing a board from your library.'; S.step = 'check'; }
    else if (S.step === 'done') reset();
    root.hidden = false; draw();
    load().catch(e => { S.err = 'Could not load the agent instructions: ' + e.message; draw(); });
  }
  function close() { ctl?.abort(); root.hidden = true; stopPreview(); }
  function reset() { Object.assign(S, { step: 'describe', request: { text: '', kind: '', hints: '' }, images: [], draft: null, questions: [], answers: {}, fixes: [], summary: '', busy: false, err: '', round: 1, chatPrompt: '' }); }

  function draw() {
    stopPreview();
    const body = S.step === 'describe' ? describe() : S.step === 'chat' ? chat() : check();
    root.replaceChildren(el('div', { class: 'dlg wide' },
      el('div', { class: 'wizHead' }, el('h2', {}, S.step === 'check' ? 'Check the new board' : 'Add a board or module'),
        el('ol', { class: 'steps' }, ...[['describe', 'Describe'], ['check', 'Measure & check'], ['save', 'Save']].map(([k, t], i) =>
          el('li', { class: (S.step === k || (k === 'describe' && S.step === 'chat')) ? 'on' : '' }, `${i + 1}. ${t}`))),
        el('button', { class: 'b', onclick: close, 'aria-label': 'Close' }, 'Close')),
      S.err ? el('p', { class: 'err' }, S.err) : null, body));
    if (S.step === 'check') startPreview();
  }

  // ---------------- step 1: describe ----------------
  function describe() {
    const name = el('textarea', { rows: 2, placeholder: 'e.g. Waveshare ESP32-S3 Touch LCD 2", or a product link', 'aria-label': 'Board name or link' });
    name.value = S.request.text; name.oninput = () => S.request.text = name.value;
    const kind = el('select', { 'aria-label': 'Kind' }, el('option', { value: '' }, 'Let the AI decide'), ...KINDS.map(k => el('option', { value: k, selected: S.request.kind === k }, KIND_LABEL[k])));
    kind.onchange = () => S.request.kind = kind.value;
    const hints = el('input', { type: 'text', placeholder: 'Optional: anything you already know (size, revision, which side the USB is on)', 'aria-label': 'Extra details' });
    hints.value = S.request.hints; hints.oninput = () => S.request.hints = hints.value;
    const pick = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', multiple: true, hidden: true });
    const thumbs = el('div', { class: 'thumbs' });
    const showThumbs = () => thumbs.replaceChildren(...S.images.map((f, i) => el('span', { class: 'thumb' }, f.name.slice(0, 28), el('button', { class: 'x', 'aria-label': 'Remove ' + f.name, onclick: () => { S.images.splice(i, 1); showThumbs(); } }, '×'))));
    pick.onchange = () => { S.images.push(...[...pick.files].slice(0, 4 - S.images.length)); showThumbs(); };
    showThumbs();
    const drop = el('div', { class: 'drop', tabindex: 0, onclick: () => pick.click(), onkeydown: e => (e.key === 'Enter' || e.key === ' ') && pick.click() },
      el('b', {}, 'Photos or a datasheet drawing (optional)'), el('span', {}, 'A dimensioned drawing helps most. Photos work best straight-on, next to a ruler.'));
    drop.ondragover = e => { e.preventDefault(); drop.classList.add('over'); };
    drop.ondragleave = () => drop.classList.remove('over');
    drop.ondrop = e => { e.preventDefault(); drop.classList.remove('over'); S.images.push(...[...e.dataTransfer.files].filter(f => /^image\//.test(f.type)).slice(0, 4 - S.images.length)); showThumbs(); };
    const who = fusion ? 'Gemini' : 'Claude';
    const go = el('button', { class: 'b pri', onclick: () => lookUp() }, S.busy ? 'Looking it up…' : `Look it up with ${who}${fusion ? ' (searches the web)' : ''}`);
    const status = el('p', { class: 'note', id: 'agentStatus' }, S.busy ? `${who} is working out the board. This can take up to a minute.` : '');
    return el('div', { class: 'wizBody' },
      el('div', { class: 'f2' }, el('label', {}, 'What is it?'), name),
      el('div', { class: 'f2' }, el('label', {}, 'Kind'), kind),
      el('div', { class: 'f2' }, el('label', {}, 'Details'), hints),
      drop, pick, thumbs,
      el('div', { class: 'wizBtns' }, go,
        el('button', { class: 'b', onclick: () => { if (!need()) return; S.mode = 'chat'; S.step = 'chat'; S.chatPrompt = prompt('chat'); draw(); } }, 'Ask Claude in a chat (searches the web)'),
        el('button', { class: 'b', onclick: () => { S.draft = blank(); S.questions = []; S.fixes = []; S.summary = 'Blank board: set the size here, then add holes, ports and parts under "Edit the board file directly" (the format is in the library README).'; S.step = 'check'; draw(); } }, 'Start blank')),
      status, S.needKey ? keyBox() : null,
      fusion ? el('p', { class: 'note' }, 'Gemini searches for the datasheet and fills in what it finds, then asks you for the rest. If it gets things wrong, "Ask Claude in a chat" gives you a request to paste into a Claude chat instead.') : null,
      fusion ? null : el('p', { class: 'note' }, 'Claude here can\'t browse the web, so it fills in what it knows and asks you for the rest. "Ask Claude in a chat" gives you a request to paste into a normal chat, where Claude can search for the datasheet. In the Fusion add-in, Gemini with Google Search does this step.'));
  }
  const need = () => { if (!S.request.text.trim()) { S.err = 'Type the board\'s name or a link first.'; draw(); return false; } S.err = ''; return true; };
  const prompt = (mode, answers = [], draft = null) => buildPrompt(template, { request: S.request, mode, schema, ports: lib.ports, answers, draft });
  function blank() {
    const n = S.request.text.trim() || 'New board';
    return { schema: 1, id: n, name: n, maker: '', kind: S.request.kind || 'module', sources: [], src_default: 'measured', notes: '', pcb: { w: 25, l: 40, t: 1.6, r: 0, color: '#1f5f3a' }, holes: [], screen: null, parts: [], ports: [], headers: [], keepouts: [], clearance: { top: 0, bottom: 0 } };
  }

  async function lookUp(round2 = false) {
    if (!round2 && !need()) return;
    if (!template) { try { await load(); } catch (e) { S.err = e.message; draw(); return; } }
    if (fusion) return lookUpGemini(round2);
    const sample = await sampler();
    if (!sample) { S.err = 'Claude isn\'t available in this view. Use "Ask Claude in a chat" instead, or open the demo on claude.ai.'; draw(); return; }
    const answers = round2 ? answerList() : [];
    const p = prompt('page', answers, round2 ? S.draft : null);
    const opts = { modelTier: 'complex', cache: false };
    let images = [];
    if (S.images.length && !round2) {
      const lim = await sample.limits().catch(() => null);
      if (lim?.images) { images = S.images.slice(0, lim.images.maxCount); opts.images = images; }
      else toast('Images can\'t be sent from this view, so Claude will work from the name only.');
    }
    ctl = new AbortController(); opts.signal = ctl.signal;
    S.busy = true; S.err = ''; draw();
    try {
      const reply = await sample.json(p, opts);
      accept(reply, round2);
    } catch (e) {
      S.busy = false;
      const msg = { not_granted: 'Claude wasn\'t allowed for this page. Use "Ask Claude in a chat" instead.', rate_limited: 'Claude is busy or you\'ve hit a usage limit. Try again in a bit, or use "Ask Claude in a chat".',
        invalid_json: 'Claude\'s answer wasn\'t in the right format. Try again.', refused: 'Claude declined this one. Try rewording it.', cancelled: '' }[e?.code];
      S.err = msg ?? ('Something went wrong (' + (e?.code || e?.message || e) + '). Try again, or use "Ask Claude in a chat".');
      if (round2) S.step = 'check';
      draw();
    }
  }
  // Inside Fusion: Gemini, with Google Search, through the add-in (which keeps the API key).
  async function lookUpGemini(round2) {
    const st = await aiSettings().catch(() => ({}));
    if (!st.hasKey) { S.needKey = true; draw(); return; }
    S.busy = true; S.err = ''; draw();
    try {
      const r = await askGemini(prompt('gemini', round2 ? answerList() : [], round2 ? S.draft : null), round2 ? [] : S.images.slice(0, 4));
      const reply = parseReply(r.text);
      // add the pages Gemini actually searched, if the board doesn't already list them
      const b = reply.board || reply; b.sources = Array.isArray(b.sources) ? b.sources : [];
      for (const src of r.sources || []) if (src.uri?.startsWith('https://') && b.sources.length < 6 && !b.sources.some(x => x.url === src.uri)) b.sources.push({ label: src.title || src.uri, url: src.uri });
      if (r.searched === false) toast('Gemini answered without a web search (the free tier may not allow it right now). Treat the numbers as estimates.');
      accept(reply, round2);
    } catch (e) {
      S.busy = false; S.err = 'Gemini: ' + e.message + ' You can still use "Ask Claude in a chat".'; if (round2) S.step = 'check'; draw();
    }
  }
  function keyBox() {
    const k = el('input', { type: 'text', placeholder: 'Paste your Gemini API key', 'aria-label': 'Gemini API key', autocomplete: 'off', spellcheck: 'false' });
    const m = el('input', { type: 'text', value: 'gemini-3.5-flash', 'aria-label': 'Gemini model' });
    return el('div', { class: 'sec keyBox' }, el('h3', {}, 'Set up Gemini (free)'),
      el('p', { class: 'note' }, 'Gemini looks boards up with Google Search. It needs a free API key from Google AI Studio (aistudio.google.com → Get API key). The key stays on this computer, in the add-in\'s settings file.'),
      el('div', { class: 'f2' }, el('label', {}, 'API key'), k), el('div', { class: 'f2' }, el('label', {}, 'Model'), m),
      el('div', { class: 'wizBtns' }, el('button', { class: 'b pri', onclick: async () => {
        if (!k.value.trim()) return; try { await saveAiSettings({ key: k.value.trim(), model: m.value.trim() || 'gemini-3.5-flash' }); S.needKey = false; toast('Saved. Looking it up…'); lookUp(); } catch (e) { S.err = e.message; draw(); }
      } }, 'Save and look it up'), el('button', { class: 'b', onclick: () => { S.needKey = false; draw(); } }, 'Not now')));
  }
  function accept(reply, round2) {
    const { board, fixes } = normalize(reply, lib.ports);
    if (round2 && S.draft) board.id = S.draft.id;
    S.draft = board; S.fixes = fixes; S.summary = String(reply?.summary || '');
    S.questions = (Array.isArray(reply?.questions) ? reply.questions : []).filter(q => q && q.path && q.ask && typeof getPath(board, String(q.path)) === 'number').slice(0, 10).map((q, i) => ({ id: 'q' + i, path: String(q.path), ask: String(q.ask), why: String(q.why || ''), guess: q.guess }));
    S.answers = {}; S.busy = false; S.step = 'check'; S.round = round2 ? S.round + 1 : 1; S.err = '';
    draw();
  }
  const answerList = () => S.questions.filter(q => S.answers[q.id] !== undefined && S.answers[q.id] !== '').map(q => ({ path: q.path, ask: q.ask, value: S.answers[q.id] }));

  // ---------------- copy/paste with a Claude chat ----------------
  function chat() {
    const ta = el('textarea', { rows: 8, readonly: true, class: 'mono', 'aria-label': 'Request to copy' }); ta.value = S.chatPrompt;
    const paste = el('textarea', { rows: 6, class: 'mono', placeholder: 'Paste Claude\'s whole reply here', 'aria-label': 'Claude\'s reply' });
    const copy = async () => {
      try { await navigator.clipboard.writeText(ta.value); toast('Copied. Paste it into a new Claude chat with web search on.'); }
      catch (e) { ta.select(); try { document.execCommand('copy'); toast('Copied.'); } catch (e2) { toast('Select the text and copy it by hand.'); } }
    };
    return el('div', { class: 'wizBody' },
      el('p', {}, '1. Copy this request and paste it into a new Claude chat (web search on). If you have a datasheet PDF or photos, attach them there too.'),
      ta, el('div', { class: 'wizBtns' }, el('button', { class: 'b pri', onclick: copy }, 'Copy the request')),
      el('p', {}, '2. Paste Claude\'s reply here.'), paste,
      el('div', { class: 'wizBtns' },
        el('button', { class: 'b pri', onclick: () => { try { accept(parseReply(paste.value), S.round > 1); } catch (e) { S.err = 'Couldn\'t read that reply: ' + e.message + ' Make sure you pasted all of it.'; draw(); } } }, 'Read the reply'),
        el('button', { class: 'b', onclick: () => { S.step = S.draft ? 'check' : 'describe'; S.err = ''; draw(); } }, 'Back')));
  }

  // ---------------- step 2: check, measure, save ----------------
  function check() {
    const b = S.draft, v = validate(b, lib.ports);
    const left = el('div', { class: 'wizL' },
      el('div', { class: 'pv' }, el('canvas', { id: 'pvCanvas', 'aria-label': '3D preview of the new board' }), el('span', { class: 'pvHint' }, 'Drag to turn')),
      el('dl', { class: 'kv' }, ...kv(b)),
      S.summary ? el('p', { class: 'note' }, S.summary) : null,
      ...v.errors.map(t => el('p', { class: 'err' }, t)),
      ...v.checks.map(t => el('p', { class: 'warn' }, t)),
      ...S.fixes.map(t => el('p', { class: 'note' }, 'Fixed: ' + t)),
      b.sources.length ? el('div', { class: 'srcs' }, el('h3', {}, 'Sources'), ...b.sources.map(s => el('a', { href: s.url, target: '_blank', rel: 'noopener' }, s.label))) : el('p', { class: 'note' }, 'No sources listed: treat every number as a guess until you\'ve measured.'));

    const right = el('div', { class: 'wizR' });
    // basics
    const basics = el('div', { class: 'sec' }, el('h3', {}, 'Basics'));
    const inp = (label, path, isNum = true) => {
      const i = el('input', { type: 'text', value: getPath(b, path) ?? '', inputmode: isNum ? 'decimal' : undefined, 'aria-label': label });
      i.onchange = () => { const val = isNum ? parseFloat(i.value) : i.value.trim(); if (isNum && !Number.isFinite(val)) { i.value = getPath(b, path); return; } setPath(b, path, val); if (path === 'name' && !S.idEdited) b.id = slugify(val); refresh(); };
      return el('div', { class: 'f' }, el('label', {}, label), i, el('span', { class: 'val' }, isNum ? 'mm' : ''));
    };
    const kindSel = el('select', { 'aria-label': 'Kind' }, ...KINDS.map(k => el('option', { value: k, selected: b.kind === k }, KIND_LABEL[k])));
    kindSel.onchange = () => { b.kind = kindSel.value; };
    basics.append(inp('Name', 'name', false), inp('Maker', 'maker', false), el('div', { class: 'f' }, el('label', {}, 'Kind'), kindSel, el('span', { class: 'val' })),
      inp('Width', 'pcb.w'), inp('Length', 'pcb.l'), inp('Thickness', 'pcb.t'));
    right.append(basics);
    // questions
    if (S.questions.length) {
      const qs = el('div', { class: 'sec' }, el('h3', {}, `Measure these (${S.questions.length})`), el('p', { class: 'note' }, 'Calipers on the real board. Leave any you can\'t measure empty.'));
      for (const q of S.questions) {
        const cur = getPath(b, q.path);
        const i = el('input', { type: 'text', inputmode: 'decimal', placeholder: cur !== undefined ? 'now ' + fmt(+cur || 0) : (q.guess ?? ''), value: S.answers[q.id] ?? '', 'aria-label': q.ask });
        i.oninput = () => { S.answers[q.id] = i.value.trim(); };
        qs.append(el('div', { class: 'q' }, el('p', {}, q.ask), q.why ? el('p', { class: 'note' }, q.why) : null, el('div', { class: 'qi' }, i, el('span', {}, 'mm'))));
      }
      qs.append(el('div', { class: 'wizBtns' },
        el('button', { class: 'b pri', onclick: applyAnswers }, 'Use my numbers'),
        el('button', { class: 'b', disabled: S.busy, onclick: () => { applyAnswers(); round2(); } }, S.busy ? 'Updating…' : 'Use them and let Claude update the rest')));
      right.append(qs);
    }
    // raw JSON for anything else
    const raw = el('textarea', { rows: 10, class: 'mono', 'aria-label': 'Board file' }); raw.value = JSON.stringify(strip(b), null, 2);
    right.append(el('details', { class: 'sec' }, el('summary', {}, 'Edit the board file directly'), raw,
      el('div', { class: 'wizBtns' }, el('button', { class: 'b', onclick: () => {
        try { const r = normalize(JSON.parse(raw.value), lib.ports); S.draft = r.board; S.fixes = r.fixes; draw(); } catch (e) { S.err = 'That isn\'t valid JSON: ' + e.message; draw(); }
      } }, 'Apply'))));
    // save
    const existing = lib.boards[b.id] && !lib.boards[b.id].user;
    right.append(el('div', { class: 'sec' }, el('h3', {}, 'Save'),
      el('p', { class: 'note' }, 'Print the fit-check plate first: a thin tray with the outline, holes and port notches. If the board drops in and the ports line up, the numbers are right.'),
      existing ? el('p', { class: 'warn' }, `"${b.id}" is already a built-in board. Saving makes your own copy that replaces it in this browser.`) : null,
      el('div', { class: 'wizBtns' },
        el('button', { class: 'b', disabled: v.errors.length > 0, onclick: () => downloadPlate(b) }, 'Download fit-check plate'),
        el('button', { class: 'b', onclick: () => downloadJSON(b) }, 'Download board file'),
        el('button', { class: 'b pri', disabled: v.errors.length > 0, onclick: () => save(b, false) }, 'Save to my library'),
        el('button', { class: 'b pri', disabled: v.errors.length > 0, onclick: () => save(b, true) }, 'Save and place it')),
      el('p', { class: 'note' }, 'Saved boards live in this browser for now. Once the GitHub library repo is set up, the board file goes there so the Fusion add-in gets it too.')));
    return el('div', { class: 'wizBody split' }, left, right);
  }
  function kv(b) {
    const out = [], add = (k, v) => out.push(el('dt', {}, k), el('dd', {}, v));
    const est = ['holes', 'parts', 'ports', 'headers', 'keepouts'].reduce((n, k) => n + b[k].filter(x => (x.src || b.src_default) === 'estimate').length, 0);
    add('Board', `${fmt(b.pcb.w)} × ${fmt(b.pcb.l)} × ${fmt(b.pcb.t)} mm`);
    add('Holes', b.holes.length ? b.holes.map(h => `Ø${fmt(h.d, 1)}`).join(', ') : 'none');
    add('Ports', b.ports.length ? b.ports.map(p => p.name).join(', ') : 'none');
    if (b.screen) add('Screen', `${fmt(b.screen.active.w, 1)} × ${fmt(b.screen.active.l, 1)} mm lit`);
    if (b.keepouts.length) add('Keep clear', b.keepouts.map(k => k.name).join(', '));
    add('Estimated', est ? `${est} value${est > 1 ? 's' : ''}` : 'none');
    return out;
  }
  const slugify = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
  function applyAnswers() {
    let n = 0, bad = [];
    for (const q of S.questions) {
      const a = S.answers[q.id]; if (a === undefined || a === '') continue;
      const v = parseFloat(String(a).replace(',', '.'));
      if (!Number.isFinite(v)) { bad.push(q.ask); continue; }
      if (setPath(S.draft, q.path, v)) n++; else bad.push(q.ask);
    }
    if (n) S.draft.src_default = S.draft.src_default || 'estimate';
    toast(n ? `Put in ${n} measurement${n > 1 ? 's' : ''}.` : 'No numbers to put in.');
    if (bad.length) S.err = 'Couldn\'t use: ' + bad.join(' / ');
    refresh();
  }
  function round2() {
    if (!answerList().length) { toast('Type at least one measurement first.'); return; }
    if (S.mode === 'chat') { S.chatPrompt = prompt('chat', answerList(), S.draft); S.round++; S.step = 'chat'; draw(); return; }
    lookUp(true);
  }
  function refresh() { const keep = root.querySelector('.wizR')?.scrollTop; draw(); const r = root.querySelector('.wizR'); if (r && keep) r.scrollTop = keep; }

  // ---------------- preview ----------------
  function startPreview() {
    const cv = root.querySelector('#pvCanvas'); if (!cv) return;
    try { ren = new Renderer(cv); } catch (e) { cv.replaceWith(el('p', { class: 'note' }, '3D preview unavailable: ' + e.message)); return; }
    cam = new Camera();
    let pb; try { pb = ready(S.draft, lib.ports); } catch (e) { return; }
    cam.fit(pb.box); cam.dist *= 0.9;
    const key = 'pv' + Math.random();
    const g = ren.upload(key, boardMesh(pb, lib.ports)), k = keepoutMesh(pb), kg = k ? ren.upload(key + 'k', k) : null;
    let drag = null;
    cv.onpointerdown = e => { drag = [e.clientX, e.clientY]; cv.setPointerCapture(e.pointerId); };
    cv.onpointermove = e => { if (!drag) return; cam.orbit(e.clientX - drag[0], e.clientY - drag[1]); drag = [e.clientX, e.clientY]; };
    cv.onpointerup = () => drag = null;
    cv.onwheel = e => { e.preventDefault(); cam.dist *= e.deltaY > 0 ? 1.1 : 0.9; };
    const dark = () => { const t = document.documentElement.dataset.theme; return t ? t === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches; };
    const frame = () => {
      if (!ren) return;
      const [w, h] = ren.resize(); cam.w = w; cam.h = h; const vp = cam.matrices(), dk = dark();
      const items = [{ g, M: M.ident(), edges: true, edgeColor: dk ? [0.75, 0.8, 0.84, 0.35] : [0, 0, 0, 0.45] }];
      if (kg) items.push({ g: kg, M: M.ident(), alpha: 0.15, noCap: true, edges: true, edgeColor: [0.91, 0.3, 0.2, 0.45] });
      ren.draw({ vp, eye: cam.eye, bg: dk ? [0.1, 0.11, 0.12] : [0.97, 0.975, 0.98], items, overlay: [] });
      raf = requestAnimationFrame(frame);
    };
    frame();
  }
  function stopPreview() { cancelAnimationFrame(raf); if (ren) { ren.gl.getExtension('WEBGL_lose_context')?.loseContext(); ren = null; } }

  // ---------------- output ----------------
  async function save(b, place) {
    const file = strip(b);
    const mine = await store.get('enclosure-user-boards', {});
    mine[file.id] = file;
    try { await store.set('enclosure-user-boards', mine); }
    catch (e) { toast('Couldn\'t keep it after you close the page, so download the board file too.'); }
    onSaved(file, place);
    S.step = 'done'; close();
    toast(`Saved "${file.name}" to your library.`);
  }
  const dl = (filename, data) => saveFile(filename, data, toast);
  function downloadJSON(b) { return dl(strip(b).id + '.json', JSON.stringify(strip(b), null, 2) + '\n'); }
  function downloadPlate(b) {
    const pb = ready(b, lib.ports), fit = 0.2;
    const solid = fitPlate(pb, lib.ports, fit, tune);
    const read = [`Fit-check plate for ${pb.name}`, '', 'Print flat, no supports, 0.2 mm layers. Takes a few minutes.', '',
      'Drop the board in:', '- It should slide into the wall with a little play all round (0.2 mm gap).',
      pb.holes.length ? '- The pegs should pass through the mounting holes. If they don\'t, the hole positions are off.' : '- It rests on a ledge; there are no mounting holes.',
      '- Each port should line up with a notch in the wall.', '', 'If something is off, measure it, fix the number, and print again. Then save the board.'];
    return dl(pb.id + '-fit-check.zip', zip([{ name: pb.id + '-fit-check.stl', data: stl(solid.triangles(), 'fit check') }, { name: pb.id + '.json', data: JSON.stringify(strip(b), null, 2) + '\n' }, { name: 'read-me.txt', data: read.join('\r\n') }]));
  }

  return { open, get state() { return S; } };
}
