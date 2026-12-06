"""Enclosure Toolkit for Fusion.

Adds a TOOLKIT tab to the Design workspace:
  Enclosure        open the toolkit, add a board, reload (update) the toolkit
  Mechanical       (coming: gears and GT2 pulleys, threads, snap-fits, print-in-place joints, smart fasteners)
  Shape            style a part (themes on any part); coming: silicone mold generator, lattices
  AI               add a board with Gemini; (coming: describe a part)
  Check & Export   fit check, save every visible body as STL

The toolkit itself is the same page as the browser demo, shown in a Fusion palette and served by a
tiny web server on this computer. "Build in Fusion" turns the case into real B-Rep bodies.
"""
import os
import queue
import sys
import threading
import traceback

import adsk.core
import adsk.fusion

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)

# drop cached copies so "stop, then run" picks up an updated add-in without restarting Fusion
for _m in [m for m in sys.modules if m == 'enclosure_toolkit_lib' or m.startswith('enclosure_toolkit_lib.')]:
    del sys.modules[_m]
from enclosure_toolkit_lib import server, updater, styler   # noqa: E402

_app = adsk.core.Application.get()
_ui = _app.userInterface
_handlers = []
_jobs = queue.Queue()
_event = None

WS_ID = 'FusionSolidEnvironment'
TAB_ID = 'EnclosureToolkitTab'
PALETTE_ID = 'EnclosureToolkitPalette'
EVENT_ID = 'EnclosureToolkitMainThread'
RES = os.path.join(HERE, 'resources')

PANELS = [('ET_Enclosure', 'Enclosure'), ('ET_Mechanical', 'Mechanical'), ('ET_Shape', 'Shape'), ('ET_AI', 'AI'), ('ET_Check', 'Check & Export')]
_made = {'cmds': [], 'panels': [], 'tab': None}


# ---------------------------------------------------------------- running things on Fusion's main thread
class _MainThread(adsk.core.CustomEventHandler):
    def notify(self, args):
        while True:
            try:
                job = _jobs.get_nowait()
            except queue.Empty:
                break
            try:
                job['result'] = job['fn']()
            except Exception as e:
                job['error'] = e
            job['done'].set()


def run_on_main(fn, timeout=600):
    """Called from the web server's threads: Fusion's API may only be used on its main thread."""
    job = {'fn': fn, 'done': threading.Event()}
    _jobs.put(job)
    _app.fireCustomEvent(EVENT_ID, '')
    if not job['done'].wait(timeout):
        raise RuntimeError('Fusion did not finish in time.')
    if 'error' in job:
        raise job['error']
    return job['result']


# ---------------------------------------------------------------- palette
def ensure_palette():
    """The toolkit page, loaded (hidden if it was not open) so tools like Style a part can use it."""
    pal = _ui.palettes.itemById(PALETTE_ID)
    if not pal:
        server.State.page_ready = False
        pal = _ui.palettes.add(PALETTE_ID, 'Enclosure Toolkit', server.url(), False, True, True, 1200, 800, True)
        pal.dockingState = adsk.core.PaletteDockingStates.PaletteDockStateFloating
    return pal


def show_palette(goto=''):
    pal = _ui.palettes.itemById(PALETTE_ID)
    if not pal:
        pal = _ui.palettes.add(PALETTE_ID, 'Enclosure Toolkit', server.url(goto), True, True, True, 1200, 800, True)
        pal.dockingState = adsk.core.PaletteDockingStates.PaletteDockStateFloating
    else:
        pal.isVisible = True
        if goto:
            pal.sendInfoToHTML('goto', goto)
    return pal


# Full screen for the palette: fill the work area of the screen Fusion is on (Windows), or a
# large window elsewhere. "restore" puts it back where it was.
_saved_win = {}


def _work_area():
    """Returns (left, top, width, height) in the palette's units, or None."""
    try:
        import ctypes
        from ctypes import wintypes
        u = ctypes.windll.user32

        class MI(ctypes.Structure):
            _fields_ = [('cbSize', wintypes.DWORD), ('rcMonitor', wintypes.RECT), ('rcWork', wintypes.RECT), ('dwFlags', wintypes.DWORD)]
        hwnd = u.GetForegroundWindow()
        mon = u.MonitorFromWindow(hwnd, 2)   # nearest monitor
        mi = MI(); mi.cbSize = ctypes.sizeof(MI)
        if not u.GetMonitorInfoW(mon, ctypes.byref(mi)):
            return None
        try:
            scale = (u.GetDpiForWindow(hwnd) or 96) / 96.0
        except Exception:
            scale = 1.0
        r = mi.rcWork
        return (int(r.left / scale), int(r.top / scale), int((r.right - r.left) / scale), int((r.bottom - r.top) / scale))
    except Exception:
        return None


def _window(mode):
    pal = _ui.palettes.itemById(PALETTE_ID)
    if not pal:
        return {'ok': False}
    if mode == 'max':
        if not _saved_win:
            try:
                _saved_win.update(left=pal.left, top=pal.top, width=pal.width, height=pal.height)
            except Exception:
                _saved_win.update(left=100, top=100, width=1200, height=800)
        pal.dockingState = adsk.core.PaletteDockingStates.PaletteDockStateFloating
        area = _work_area()
        if not area:
            vp = _app.activeViewport
            area = (40, 40, max(1200, vp.width), max(800, vp.height))
        left, top, width, height = area
        pal.setSize(width, height)
        pal.setPosition(left, top)
        return {'ok': True, 'max': True}
    s = _saved_win or {'left': 100, 'top': 100, 'width': 1200, 'height': 800}
    pal.setSize(s['width'], s['height'])
    pal.setPosition(s['left'], s['top'])
    _saved_win.clear()
    return {'ok': True, 'max': False}


# ---------------------------------------------------------------- commands
def _open_toolkit():
    show_palette()


def _add_board():
    show_palette('add')


def _fit_check():
    show_palette('enclosure')


def _reload():
    def work():
        try:
            r = updater.update()
            msg = f"Toolkit updated to version {r.get('version')}."
            if r.get('codeChanged'):
                msg += '\n\nThe add-in itself changed too. Stop and run it again (Utilities > Add-ins) to use the new version.'
            def done():
                pal = _ui.palettes.itemById(PALETTE_ID)
                if pal:
                    server.State.page_ready = False
                    pal.htmlFileURL = server.url()
                _ui.messageBox(msg, 'Enclosure Toolkit')
            run_on_main(done, 60)
        except Exception as e:
            err = str(e)
            run_on_main(lambda: _ui.messageBox('Could not update the toolkit:\n' + err, 'Enclosure Toolkit'), 60)
    threading.Thread(target=work, daemon=True).start()
    _ui.messageBox('Downloading the latest toolkit from GitHub. You can keep working; a message will pop up when it is done.', 'Enclosure Toolkit')


def _export_stl():
    from enclosure_toolkit_lib import exporter
    fd = _ui.createFolderDialog()
    fd.title = 'Save every visible body as STL into…'
    if fd.showDialog() != adsk.core.DialogResults.DialogOK:
        return
    files = exporter.export_visible_bodies(fd.folder)
    _ui.messageBox(f'Saved {len(files)} STL file{"s" if len(files) != 1 else ""} to\n{fd.folder}', 'Enclosure Toolkit')


COMMANDS = [
    # id, panel, name, tooltip, icon, action, enabled, promoted
    ('ET_Open', 'ET_Enclosure', 'Enclosure Toolkit', 'Open the toolkit: board library, enclosure generator, add-ons, wiring and styles.', 'open', _open_toolkit, True, True),
    ('ET_AddBoard', 'ET_Enclosure', 'Add a board', 'Add a board or module to your library. Gemini looks it up and asks you for the rest.', 'add', _add_board, True, True),
    ('ET_Reload', 'ET_Enclosure', 'Reload toolkit', 'Download the latest toolkit and board library from GitHub. Your own boards and layouts are kept.', 'reload', _reload, True, False),
    ('ET_Mech', 'ET_Mechanical', 'Mechanical tools (coming)', 'Coming next: gears and GT2 pulleys, printable threads, snap-fit designer, print-in-place joints, smart fasteners.', 'gear', None, False, True),
    ('ET_Style', 'ET_Shape', 'Style a part', 'Put a theme on any part: panel lines, armour plates, rivets, knurling, circuit traces, hex, Voronoi and more. Pick faces or bodies, choose a theme, see it live.', 'shape', 'style', True, True),
    ('ET_AIBoard', 'ET_AI', 'Add a board with AI', 'Gemini searches for the datasheet and fills in the board for you.', 'ai', _add_board, True, True),
    ('ET_AIPart', 'ET_AI', 'Describe a part (coming)', 'Coming next: describe a part in words and get a model.', 'ai', None, False, False),
    ('ET_Fit', 'ET_Check', 'Fit check', 'Open the enclosure panel: it checks no board runs into the case.', 'check', _fit_check, True, True),
    ('ET_ExportSTL', 'ET_Check', 'Export bodies as STL', 'Save every visible solid body as its own STL file, in one go.', 'export', _export_stl, True, True),
]


class _Created(adsk.core.CommandCreatedEventHandler):
    def __init__(self, action):
        super().__init__()
        self.action = action

    def notify(self, args):
        try:
            h = _Execute(self.action)
            args.command.execute.add(h)
            _handlers.append(h)
        except Exception:
            _ui.messageBox('Failed:\n' + traceback.format_exc())


class _Execute(adsk.core.CommandEventHandler):
    def __init__(self, action):
        super().__init__()
        self.action = action

    def notify(self, args):
        try:
            if self.action:
                self.action()
        except Exception as e:
            _ui.messageBox('Enclosure Toolkit: ' + str(e) + '\n\n' + traceback.format_exc()[-800:])


def _build_ui():
    ws = _ui.workspaces.itemById(WS_ID)
    tab = ws.toolbarTabs.itemById(TAB_ID) or ws.toolbarTabs.add(TAB_ID, 'TOOLKIT')
    _made['tab'] = tab
    panels = {}
    for pid, name in PANELS:
        p = tab.toolbarPanels.itemById(pid) or tab.toolbarPanels.add(pid, name)
        panels[pid] = p
        _made['panels'].append(p)
    for cid, pid, name, tip, icon, action, enabled, promoted in COMMANDS:
        cd = _ui.commandDefinitions.itemById(cid)
        if cd:
            cd.deleteMe()
        res = os.path.join(RES, icon)
        cd = _ui.commandDefinitions.addButtonDefinition(cid, name, tip, res if os.path.isdir(res) else '')
        h = styler.make_handlers(ensure_palette, _handlers) if action == 'style' else _Created(action)
        cd.commandCreated.add(h)
        _handlers.append(h)
        ctrl = panels[pid].controls.itemById(cid) or panels[pid].controls.addCommand(cd)
        ctrl.isPromoted = promoted
        ctrl.isPromotedByDefault = promoted
        cd.controlDefinition.isEnabled = enabled
        _made['cmds'].append(cid)


def run(context):
    global _event
    try:
        _event = _app.registerCustomEvent(EVENT_ID)
        h = _MainThread()
        _event.add(h)
        _handlers.append(h)
        server.State.run_on_main = run_on_main
        server.State.window = _window
        server.start()
        _build_ui()
    except Exception:
        _ui.messageBox('Enclosure Toolkit failed to start:\n' + traceback.format_exc())


def stop(context):
    try:
        pal = _ui.palettes.itemById(PALETTE_ID)
        if pal:
            pal.deleteMe()
        for pid, _ in PANELS:
            tab = _ui.workspaces.itemById(WS_ID).toolbarTabs.itemById(TAB_ID)
            p = tab.toolbarPanels.itemById(pid) if tab else None
            if p:
                for c in list(p.controls):
                    c.deleteMe()
                p.deleteMe()
        for cid in _made['cmds']:
            cd = _ui.commandDefinitions.itemById(cid)
            if cd:
                cd.deleteMe()
        tab = _ui.workspaces.itemById(WS_ID).toolbarTabs.itemById(TAB_ID)
        if tab:
            tab.deleteMe()
        if _event:
            _app.unregisterCustomEvent(EVENT_ID)
        server.stop()
    except Exception:
        _ui.messageBox('Enclosure Toolkit failed to stop cleanly:\n' + traceback.format_exc())
