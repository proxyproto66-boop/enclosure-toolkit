"""Where things live.

ADDIN    the add-in folder (this code, the manifest, icons)
WEB      the toolkit page Fusion shows in its palette. "app" inside the add-in folder once
         "Reload toolkit" has downloaded it; before that, the "web" folder next to "fusion"
         in a downloaded copy of the GitHub repo.
DATA     your own stuff, kept out of the add-in folder so updates never touch it:
         boards you added, saved layouts, settings (Gemini key) and saved files.
"""
import os

ADDIN = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
APP = os.path.join(ADDIN, 'app')
REPO_WEB = os.path.normpath(os.path.join(ADDIN, '..', '..', 'web'))


def web_root():
    for d in (APP, REPO_WEB):
        if os.path.isfile(os.path.join(d, 'index.html')):
            return d
    return None


def data_dir():
    home = os.path.expanduser('~')
    docs = os.path.join(home, 'Documents')
    d = os.path.join(docs if os.path.isdir(docs) else home, 'Enclosure Toolkit')
    os.makedirs(d, exist_ok=True)
    return d


def files_dir():
    d = os.path.join(data_dir(), 'Files')
    os.makedirs(d, exist_ok=True)
    return d
