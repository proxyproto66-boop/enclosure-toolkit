"""Gemini, with Google Search, for the add-board agent. Uses only the Python standard library.

The free tier of the Gemini API can refuse Google Search at times (HTTP 429/403); then this asks
again without search and says so, so the toolkit can tell you the numbers are estimates.
"""
import json
import urllib.error
import urllib.request

URL = 'https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent'
DEFAULT_MODEL = 'gemini-3.5-flash'


def _post(model, key, body, timeout=180):
    req = urllib.request.Request(URL.format(model=model), data=json.dumps(body).encode('utf-8'),
                                 headers={'Content-Type': 'application/json', 'x-goog-api-key': key}, method='POST')
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode('utf-8'))


def _error_text(e):
    try:
        j = json.loads(e.read().decode('utf-8'))
        return j.get('error', {}).get('message') or str(e)
    except Exception:
        return str(e)


def ask(prompt, images, key, model=None):
    model = (model or DEFAULT_MODEL).strip()
    parts = [{'text': prompt}]
    for im in images or []:
        parts.append({'inline_data': {'mime_type': im.get('mime', 'image/png'), 'data': im['data']}})
    body = {'contents': [{'role': 'user', 'parts': parts}], 'tools': [{'google_search': {}}],
            'generationConfig': {'temperature': 0.4}}
    searched = True
    try:
        j = _post(model, key, body)
    except urllib.error.HTTPError as e:
        msg = _error_text(e)
        if e.code in (400, 401):
            raise RuntimeError('Gemini refused the request: ' + msg)
        if e.code == 404:
            raise RuntimeError(f'Gemini model "{model}" was not found. Change the model in the add-board window (for example gemini-3.5-flash or gemini-3.1-flash-lite).')
        if e.code in (403, 429):
            # search may not be allowed on this key right now: try once more without it
            body.pop('tools', None)
            searched = False
            try:
                j = _post(model, key, body)
            except urllib.error.HTTPError as e2:
                raise RuntimeError('Gemini is busy or over its free limit: ' + _error_text(e2))
        else:
            raise RuntimeError(f'Gemini error {e.code}: {msg}')
    except urllib.error.URLError as e:
        raise RuntimeError('Could not reach Gemini (is this computer online?): ' + str(e.reason))
    cands = j.get('candidates') or []
    if not cands:
        fb = j.get('promptFeedback', {}).get('blockReason')
        raise RuntimeError('Gemini gave no answer' + (f' ({fb})' if fb else '.'))
    c = cands[0]
    text = ''.join(p.get('text', '') for p in (c.get('content') or {}).get('parts', []) if not p.get('thought'))
    meta = c.get('groundingMetadata') or {}
    sources = []
    for ch in meta.get('groundingChunks') or []:
        w = ch.get('web') or {}
        if w.get('uri'):
            sources.append({'uri': w['uri'], 'title': w.get('title') or w['uri']})
    return {'text': text, 'sources': sources, 'searched': searched and bool(meta.get('webSearchQueries') or sources), 'model': model}
