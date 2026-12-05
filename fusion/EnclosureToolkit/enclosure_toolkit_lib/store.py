"""Small JSON store in the data folder: your boards, layouts and settings."""
import json
import os
import re
import threading

from . import paths

_lock = threading.Lock()
ALLOWED_KEYS = {'enclosure-user-boards', 'enclosure-layouts'}


def _file(name):
    return os.path.join(paths.data_dir(), name)


def _read(path, fallback):
    try:
        with open(path, 'r', encoding='utf-8') as f:
            return json.load(f)
    except (OSError, ValueError):
        return fallback


def _write(path, value):
    tmp = path + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump(value, f, indent=1)
    os.replace(tmp, path)


def get(key):
    if key not in ALLOWED_KEYS:
        raise ValueError('unknown key')
    with _lock:
        return _read(_file(key + '.json'), None)


def put(key, value):
    if key not in ALLOWED_KEYS:
        raise ValueError('unknown key')
    with _lock:
        _write(_file(key + '.json'), value)
        # also keep each of your boards as its own library file, ready to share or put on GitHub
        if key == 'enclosure-user-boards' and isinstance(value, dict):
            d = os.path.join(paths.data_dir(), 'My boards')
            os.makedirs(d, exist_ok=True)
            for bid, board in value.items():
                name = re.sub(r'[^a-z0-9-]+', '-', str(bid).lower()).strip('-') or 'board'
                _write(os.path.join(d, name + '.json'), board)


def settings():
    return _read(_file('settings.json'), {})


def save_settings(patch):
    with _lock:
        s = _read(_file('settings.json'), {})
        s.update({k: v for k, v in patch.items() if v is not None})
        _write(_file('settings.json'), s)
        return s


def save_file(filename, data):
    name = re.sub(r'[\\/:*?"<>|]+', '_', os.path.basename(filename)) or 'file'
    path = os.path.join(paths.files_dir(), name)
    with open(path, 'wb') as f:
        f.write(data)
    return path
