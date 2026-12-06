"""A small web server on this computer only (127.0.0.1) that shows the toolkit page in Fusion's
palette and answers its requests: your saved boards and layouts, Gemini, saving files,
building in Fusion and updating the toolkit.

Requests that change anything need the session token from the palette's address, so other web
pages open in your browser can't use it.
"""
import base64
import json
import mimetypes
import os
import secrets
import threading
import traceback
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from . import gemini, paths, store, updater

TYPES = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
         '.json': 'application/json; charset=utf-8', '.md': 'text/markdown; charset=utf-8', '.svg': 'image/svg+xml',
         '.png': 'image/png', '.txt': 'text/plain; charset=utf-8'}


class State:
    token = secrets.token_urlsafe(18)
    port = 0
    run_on_main = None      # set by the add-in: run_on_main(fn, timeout) -> result
    server = None
    window = None           # set by the add-in: window("max"|"restore")
    styled = {}             # answers from the page for Style a part, by request id
    page_ready = False      # the page has loaded and can take requests


def _json(h, code, obj):
    data = json.dumps(obj).encode('utf-8')
    h.send_response(code)
    h.send_header('Content-Type', 'application/json; charset=utf-8')
    h.send_header('Cache-Control', 'no-store')
    h.send_header('Content-Length', str(len(data)))
    h.end_headers()
    h.wfile.write(data)


class Handler(BaseHTTPRequestHandler):
    server_version = 'EnclosureToolkit'

    def log_message(self, *a):   # keep Fusion's text console quiet
        pass

    def _host_ok(self):
        return self.headers.get('Host', '') in (f'127.0.0.1:{State.port}', f'localhost:{State.port}')

    def _token_ok(self):
        return secrets.compare_digest(self.headers.get('X-ET-Token', ''), State.token)

    def _body(self):
        n = int(self.headers.get('Content-Length') or 0)
        if n > 60 * 1024 * 1024:
            raise ValueError('request too large')
        return json.loads(self.rfile.read(n).decode('utf-8') or '{}') if n else {}

    def do_GET(self):
        if not self._host_ok():
            return _json(self, 403, {'error': 'wrong host'})
        u = urllib.parse.urlparse(self.path)
        if u.path.startswith('/api/'):
            if not self._token_ok():
                return _json(self, 403, {'error': 'missing token'})
            return self._api('GET', u.path[5:], urllib.parse.parse_qs(u.query), None)
        root = paths.web_root()
        if not root:
            return _json(self, 500, {'error': 'The toolkit page is missing. Use "Reload toolkit" on the TOOLKIT tab.'})
        rel = urllib.parse.unquote(u.path).lstrip('/') or 'index.html'
        full = os.path.normpath(os.path.join(root, rel))
        if not full.startswith(os.path.normpath(root) + os.sep) and full != os.path.normpath(root):
            return _json(self, 403, {'error': 'no'})
        if os.path.isdir(full):
            full = os.path.join(full, 'index.html')
        if not os.path.isfile(full):
            return _json(self, 404, {'error': 'not found: ' + rel})
        with open(full, 'rb') as f:
            data = f.read()
        ext = os.path.splitext(full)[1].lower()
        self.send_response(200)
        self.send_header('Content-Type', TYPES.get(ext) or mimetypes.guess_type(full)[0] or 'application/octet-stream')
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        if not self._host_ok() or not self._token_ok():
            return _json(self, 403, {'error': 'forbidden'})
        u = urllib.parse.urlparse(self.path)
        if not u.path.startswith('/api/'):
            return _json(self, 404, {'error': 'not found'})
        try:
            body = self._body()
        except Exception as e:
            return _json(self, 400, {'error': str(e)})
        return self._api('POST', u.path[5:], urllib.parse.parse_qs(u.query), body)

    def _api(self, method, route, q, body):
        try:
            if route == 'version':
                return _json(self, 200, {**updater.current_version(), 'web': paths.web_root(), 'data': paths.data_dir()})
            if route == 'store':
                if method == 'GET':
                    return _json(self, 200, {'value': store.get(q.get('key', [''])[0])})
                store.put(body['key'], body['value'])
                return _json(self, 200, {'ok': True})
            if route == 'settings':
                if method == 'POST':
                    patch = {}
                    if body.get('key'):
                        patch['gemini_key'] = body['key'].strip()
                    if body.get('model'):
                        patch['gemini_model'] = body['model'].strip()
                    store.save_settings(patch)
                s = store.settings()
                return _json(self, 200, {'hasKey': bool(s.get('gemini_key')), 'model': s.get('gemini_model') or gemini.DEFAULT_MODEL})
            if route == 'ai' and method == 'POST':
                s = store.settings()
                if not s.get('gemini_key'):
                    return _json(self, 400, {'error': 'No Gemini key yet.'})
                return _json(self, 200, gemini.ask(body.get('prompt', ''), body.get('images') or [], s['gemini_key'], s.get('gemini_model')))
            if route == 'file' and method == 'POST':
                path = store.save_file(body['filename'], base64.b64decode(body['data']))
                return _json(self, 200, {'path': path})
            if route == 'build' and method == 'POST':
                from . import kernel   # needs Fusion, so only imported here
                if not State.run_on_main:
                    return _json(self, 500, {'error': 'Fusion link not ready'})
                return _json(self, 200, State.run_on_main(lambda: kernel.build_into_design(body), 900))
            if route == 'hello' and method == 'POST':
                State.page_ready = True
                return _json(self, 200, {'ok': True})
            if route == 'styled' and method == 'POST':
                State.styled[str(body.get('id'))] = body.get('result') or {'error': 'empty answer'}
                return _json(self, 200, {'ok': True})
            if route == 'window' and method == 'POST':
                if not State.run_on_main or not getattr(State, 'window', None):
                    return _json(self, 500, {'error': 'Fusion link not ready'})
                mode = body.get('mode', 'max')
                return _json(self, 200, State.run_on_main(lambda: State.window(mode), 20))
            if route == 'reload' and method == 'POST':
                return _json(self, 200, updater.update())
            return _json(self, 404, {'error': 'unknown request ' + route})
        except Exception as e:
            return _json(self, 500, {'error': str(e) or e.__class__.__name__, 'trace': traceback.format_exc()[-1500:]})


def start(port=0):
    """Start on a free port (or the given one). Returns the base URL of the page."""
    if State.server:
        return url()
    srv = ThreadingHTTPServer(('127.0.0.1', port), Handler)
    srv.daemon_threads = True
    State.server = srv
    State.port = srv.server_address[1]
    threading.Thread(target=srv.serve_forever, name='EnclosureToolkitServer', daemon=True).start()
    return url()


def url(hash_=''):
    return f'http://127.0.0.1:{State.port}/index.html?fusion=1&t={State.token}' + (('#' + hash_) if hash_ else '')


def stop():
    if State.server:
        try:
            State.server.shutdown()
            State.server.server_close()
        except Exception:
            pass
        State.server = None
