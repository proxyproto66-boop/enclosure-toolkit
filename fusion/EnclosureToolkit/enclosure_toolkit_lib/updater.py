"""Reload toolkit: fetch the latest toolkit from GitHub.

The page (web/, which includes the board library and settings files) is replaced right away.
The add-in's own Python files are updated too; those take effect the next time the add-in starts.
Your own boards, layouts and settings live in the data folder and are never touched.
"""
import hashlib
import io
import json
import os
import shutil
import urllib.request
import zipfile

from . import paths

REPO = 'proxyproto66-boop/enclosure-toolkit'
BRANCH = 'main'


def _download():
    url = f'https://codeload.github.com/{REPO}/zip/refs/heads/{BRANCH}'
    with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'EnclosureToolkit'}), timeout=120) as r:
        return r.read()


def _sha(path):
    try:
        with open(path, 'rb') as f:
            return hashlib.sha1(f.read()).hexdigest()
    except OSError:
        return None


def current_version():
    root = paths.web_root()
    try:
        with open(os.path.join(root, 'version.json'), 'r', encoding='utf-8') as f:
            return json.load(f)
    except (OSError, ValueError, TypeError):
        return {'version': 'unknown'}


def update():
    data = _download()
    z = zipfile.ZipFile(io.BytesIO(data))
    names = z.namelist()
    top = names[0].split('/')[0] + '/'
    web_prefix, code_prefix = top + 'web/', top + 'fusion/EnclosureToolkit/'
    if not any(n.startswith(web_prefix + 'index.html') for n in names):
        raise RuntimeError('The download does not look like the toolkit (no web/index.html).')

    # page: unpack into a fresh folder, then swap it in
    tmp = paths.APP + '.new'
    shutil.rmtree(tmp, ignore_errors=True)
    for n in names:
        if n.startswith(web_prefix) and not n.endswith('/'):
            out = os.path.join(tmp, *n[len(web_prefix):].split('/'))
            os.makedirs(os.path.dirname(out), exist_ok=True)
            with open(out, 'wb') as f:
                f.write(z.read(n))
    old = paths.APP + '.old'
    shutil.rmtree(old, ignore_errors=True)
    if os.path.isdir(paths.APP):
        os.replace(paths.APP, old)
    os.replace(tmp, paths.APP)
    shutil.rmtree(old, ignore_errors=True)

    # add-in code: write files that changed
    changed = []
    for n in names:
        if n.startswith(code_prefix) and not n.endswith('/'):
            rel = n[len(code_prefix):]
            if rel.startswith('app/'):
                continue
            dest = os.path.join(paths.ADDIN, *rel.split('/'))
            blob = z.read(n)
            if _sha(dest) != hashlib.sha1(blob).hexdigest():
                os.makedirs(os.path.dirname(dest), exist_ok=True)
                with open(dest, 'wb') as f:
                    f.write(blob)
                changed.append(rel)
    v = current_version()
    return {'version': v.get('version'), 'codeChanged': changed}
