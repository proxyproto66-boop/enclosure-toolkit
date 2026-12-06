"""TOOLKIT → Style a part: put a theme (panel lines, plates, rivets, knurling, traces...) on any part.

How it works:
  1. You pick faces (or whole bodies). Flat and round (cylinder) faces are used; others are skipped.
  2. Each face is described to the toolkit page (outline, holes, size, which way is out), in mm.
  3. The page's style engine (the same one the enclosure uses) works out the raised and cut details
     and sends them back as geometry recipes.
  4. The kernel builds them as real B-Rep bodies and makes a new styled body:
     original + raised details − cut details. The original is kept, hidden, unless you say otherwise.
"""
import json
import math
import os
import time
import traceback
import uuid

import adsk.core
import adsk.fusion

from . import paths, server
from .kernel import Kernel

CM = 10.0   # Fusion's cm to mm


# ---------------------------------------------------------------- small vector helpers (tuples, mm)
def _v(p):
    return (p.x * CM, p.y * CM, p.z * CM)


def _d(v):
    return (v.x, v.y, v.z)


def _sub(a, b):
    return (a[0] - b[0], a[1] - b[1], a[2] - b[2])


def _add(a, b):
    return (a[0] + b[0], a[1] + b[1], a[2] + b[2])


def _mul(a, s):
    return (a[0] * s, a[1] * s, a[2] * s)


def _dot(a, b):
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def _cross(a, b):
    return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])


def _norm(a):
    L = math.sqrt(_dot(a, a)) or 1.0
    return (a[0] / L, a[1] / L, a[2] / L)


# ---------------------------------------------------------------- describing faces
def _loop_points(loop, tol=0.004):
    """Points round a loop, in order, in mm."""
    pts = []
    for ce in loop.coEdges:
        ev = ce.edge.evaluator
        ok, t0, t1 = ev.getParameterExtents()
        if not ok:
            continue
        ok, strokes = ev.getStrokes(t0, t1, tol)
        if not ok or not strokes:
            continue
        seg = [_v(p) for p in strokes]
        if ce.isOpposedToEdge:
            seg.reverse()
        for p in seg:
            if not pts or _dot(_sub(p, pts[-1]), _sub(p, pts[-1])) > 1e-8:
                pts.append(p)
    if len(pts) > 2 and _dot(_sub(pts[0], pts[-1]), _sub(pts[0], pts[-1])) < 1e-8:
        pts.pop()
    return pts


def _outward(face, p, n):
    """Make sure n points out of the body at p (mm)."""
    body = face.body
    q = _add(p, _mul(n, 0.05))
    try:
        r = body.pointContainment(adsk.core.Point3D.create(q[0] / CM, q[1] / CM, q[2] / CM))
        if r == adsk.fusion.PointContainment.PointInsidePointContainment:
            return _mul(n, -1)
    except Exception:
        pass
    return n


def describe_plane(face, idx):
    pof = face.pointOnFace
    ok, nv = face.evaluator.getNormalAtPoint(pof)
    p0 = _v(pof)
    n = _outward(face, p0, _norm(_d(nv)))
    # u across the face; for upright faces u is level so v runs up, like the enclosure walls
    if abs(n[2]) < 0.9:
        u = _norm(_cross((0, 0, 1), n))
    else:
        u = _norm(_sub((1, 0, 0), _mul(n, n[0])))
    dvec = _mul(n, -1)
    v = _cross(u, dvec)
    to2 = lambda p: (round(_dot(_sub(p, p0), u), 4), round(_dot(_sub(p, p0), v), 4))
    outer, holes = None, []
    for lp in face.loops:
        pts = [to2(p) for p in _loop_points(lp)]
        if len(pts) < 3:
            continue
        if lp.isOuter:
            outer = pts
        else:
            holes.append(pts)
    if not outer:
        return None
    return {'id': str(idx), 'type': 'plane', 'o': p0, 'u': u, 'n': n, 'outer': outer, 'holes': holes}


def describe_cylinder(face, idx):
    g = face.geometry
    o, ax, r = _v(g.origin), _norm(_d(g.axis)), g.radius * CM
    pof = _v(face.pointOnFace)
    rad = _sub(pof, _add(o, _mul(ax, _dot(_sub(pof, o), ax))))
    ok, nv = face.evaluator.getNormalAtPoint(face.pointOnFace)
    n = _outward(face, pof, _norm(_d(nv)))
    if _dot(n, rad) <= 0:
        return None   # the inside of a hole: not styled
    loops = []
    for lp in face.loops:
        pts = _loop_points(lp)
        if len(pts) >= 2:
            loops.append(pts)
    allp = [p for lp in loops for p in lp]
    if not allp:
        return None
    e1 = _norm(rad)
    e2 = _cross(ax, e1)
    ang = lambda p: math.atan2(_dot(_sub(p, o), e2), _dot(_sub(p, o), e1))
    hs = [_dot(_sub(p, o), ax) for p in allp]
    angs = sorted(ang(p) for p in allp)
    gaps = [(angs[(i + 1) % len(angs)] - angs[i]) % (2 * math.pi) for i in range(len(angs))]
    gi = max(range(len(gaps)), key=lambda i: gaps[i])
    full = gaps[gi] < 0.35
    if full:
        a0, span = -math.pi, 2 * math.pi
    else:
        a0, span = angs[(gi + 1) % len(angs)], 2 * math.pi - gaps[gi]
    unwrap = lambda a: (a - a0) % (2 * math.pi) + a0
    h0, h1 = min(hs), max(hs)
    holes = []
    for lp in loops:
        la = [unwrap(ang(p)) for p in lp]
        lh = [_dot(_sub(p, o), ax) for p in lp]
        spread = max(la) - min(la)
        if full and spread > 2 * math.pi - 0.4:
            continue   # an end circle
        if not full and (min(la) <= a0 + 1e-3 or max(la) >= a0 + span - 1e-3 or min(lh) <= h0 + 1e-3 or max(lh) >= h1 - 1e-3):
            continue   # the outer boundary
        holes.append([(round(a * r, 4), round(h, 4)) for a, h in zip(la, lh)])
    return {'id': str(idx), 'type': 'cyl', 'o': o, 'axis': ax, 'e1': e1, 'r': r, 'a0': a0, 'a1': a0 + span, 'h0': h0, 'h1': h1, 'holes': holes}


def describe(face, idx):
    st = face.geometry.surfaceType
    try:
        if st == adsk.core.SurfaceTypes.PlaneSurfaceType:
            return describe_plane(face, idx)
        if st == adsk.core.SurfaceTypes.CylinderSurfaceType:
            return describe_cylinder(face, idx)
    except Exception:
        return None
    return None


def faces_by_body(entities):
    """Selected faces and bodies → [(body, [(face, picked_by_hand)])]."""
    out = {}
    for e in entities:
        if isinstance(e, adsk.fusion.BRepBody):
            out.setdefault(e.entityToken, (e, []))[1].extend((f, False) for f in e.faces)
        elif isinstance(e, adsk.fusion.BRepFace):
            out.setdefault(e.body.entityToken, (e.body, []))[1].append((e, True))
    return list(out.values())


# ---------------------------------------------------------------- asking the toolkit page
def ask_page(faces, style, ensure_palette, timeout=45):
    """Send the faces to the toolkit page and wait for its answer (keeps Fusion responsive meanwhile)."""
    pal = ensure_palette()
    t0 = time.time()
    while not server.State.page_ready and time.time() - t0 < 25:
        adsk.doEvents()
        time.sleep(0.02)
    if not server.State.page_ready:
        pal.isVisible = True
        raise RuntimeError('The toolkit page did not start. Open TOOLKIT → Enclosure Toolkit once, then try again.')
    rid = uuid.uuid4().hex
    pal.sendInfoToHTML('style', json.dumps({'id': rid, 'faces': faces, 'style': style}))
    t0 = time.time()
    while time.time() - t0 < timeout:
        adsk.doEvents()
        r = server.State.styled.pop(rid, None)
        if r is not None:
            if r.get('error'):
                raise RuntimeError('Style engine: ' + r['error'])
            return r
        time.sleep(0.01)
    raise RuntimeError('The toolkit page did not answer in time.')


# ---------------------------------------------------------------- building the styled body
def _union_all(tbm, bodies):
    bodies = [b for b in bodies if b is not None]
    while len(bodies) > 1:
        nxt = []
        for i in range(0, len(bodies), 2):
            if i + 1 < len(bodies):
                tbm.booleanOperation(bodies[i], bodies[i + 1], adsk.fusion.BooleanTypes.UnionBooleanType)
            nxt.append(bodies[i])
        bodies = nxt
    return bodies[0] if bodies else None


def apply(body, result, name_suffix=' (styled)', keep=True):
    """Make the styled copy of `body` from the page's answer. Returns (new body, notes)."""
    app = adsk.core.Application.get()
    design = adsk.fusion.Design.cast(app.activeProduct)
    k = Kernel(result['nodes'])
    tbm = k.tbm
    adds = [k.build(r) for r in result.get('add', [])]
    cuts = [k.build(r) for r in result.get('cut', [])]
    new = tbm.copy(body)
    plus = _union_all(tbm, adds)
    minus = _union_all(tbm, cuts)
    failed = k.failed
    if plus is not None and not tbm.booleanOperation(new, plus, adsk.fusion.BooleanTypes.UnionBooleanType):
        failed += 1
    if minus is not None and not tbm.booleanOperation(new, minus, adsk.fusion.BooleanTypes.DifferenceBooleanType):
        failed += 1
    # into the body's own component (undo the occurrence's placement if it sits in one)
    native = body.nativeObject or body
    comp = native.parentComponent
    if body.assemblyContext:
        m = body.assemblyContext.transform2.copy() if hasattr(body.assemblyContext, 'transform2') else body.assemblyContext.transform.copy()
        m.invert()
        tbm.transform(new, m)
    base = None
    if design.designType == adsk.fusion.DesignTypes.ParametricDesignType:
        base = comp.features.baseFeatures.add()
        base.startEdit()
    try:
        made = comp.bRepBodies.add(new, base) if base else comp.bRepBodies.add(new)
    finally:
        if base:
            base.finishEdit()
            base.name = 'Style: ' + (native.name or 'body')
    if made:
        made.name = (native.name or 'Body') + name_suffix
        try:
            made.material = native.material
            made.appearance = native.appearance
        except Exception:
            pass
    if keep:
        native.isLightBulbOn = False
    else:
        try:
            comp.features.removeFeatures.add(native)
        except Exception:
            native.isLightBulbOn = False
    notes = list(k.notes)
    if failed:
        notes.append(f'{failed} boolean steps failed; some details may be missing.')
    return made, notes


# ---------------------------------------------------------------- the command
THEME_FILE = lambda: os.path.join(paths.web_root(), 'settings', 'themes.json')
MODES = [('both', 'Raised and cut'), ('cut', 'Cut only'), ('raised', 'Raised only')]


def load_themes():
    try:
        with open(THEME_FILE(), encoding='utf-8') as f:
            th = json.load(f).get('themes', {})
        return [(k, v.get('label', k), v.get('blurb', '')) for k, v in th.items()]
    except Exception:
        return [('scifi', 'Sci-fi', '')]


_last = {'skipBottom': True, 'theme': 'scifi', 'intensity': 0.5, 'scale': 1.0, 'seed': 1, 'depth': 0.6, 'margin': 2.0, 'mode': 'both', 'keep': True, 'preview': True}


def make_handlers(ensure_palette, handlers):
    ui = adsk.core.Application.get().userInterface

    def read(inputs):
        th = load_themes()
        sel = inputs.itemById('sel')
        ents = [sel.selection(i).entity for i in range(sel.selectionCount)]
        ti = inputs.itemById('theme').selectedItem
        theme = next((k for k, lbl, _ in th if ti and lbl == ti.name), _last['theme'])
        mi = inputs.itemById('mode').selectedItem
        mode = next((k for k, lbl in MODES if mi and lbl == mi.name), 'both')
        st = {'theme': theme, 'intensity': inputs.itemById('intensity').valueOne, 'scale': inputs.itemById('scale').valueOne,
              'seed': inputs.itemById('seed').value, 'depth': inputs.itemById('depth').value * CM, 'margin': inputs.itemById('margin').value * CM,
              'mode': mode, 'keep': inputs.itemById('keep').value, 'preview': inputs.itemById('preview').value,
              'skipBottom': inputs.itemById('skipBottom').value}
        _last.update(st)
        return ents, st

    def run(inputs, info):
        ents, st = read(inputs)
        groups = faces_by_body(ents)
        if not groups:
            return False
        style = {k: st[k] for k in ('theme', 'intensity', 'scale', 'seed', 'depth', 'margin', 'mode')}
        style['maxDepth'] = 3.0
        total, skipped_faces, notes = 0, 0, []
        for body, faces in groups:
            descs = []
            for i, (f, picked) in enumerate(faces):
                d = describe(f, i)
                if d and not picked and st['skipBottom'] and d['type'] == 'plane' and d['n'][2] < -0.9:
                    continue   # the face it prints on
                if d:
                    descs.append(d)
                elif picked:
                    skipped_faces += 1
            if not descs:
                continue
            res = ask_page(descs, style, ensure_palette)
            total += res.get('count', 0)
            _, n = apply(body, res, keep=st['keep'])
            notes += n
        msg = f'{total} details added.'
        if skipped_faces:
            msg += f' {skipped_faces} face(s) skipped (only flat faces and the outside of round faces are styled).'
        if notes:
            msg += ' ' + ' '.join(notes[:3])
        if info:
            info.text = msg
        return True

    class Created(adsk.core.CommandCreatedEventHandler):
        def notify(self, args):
            try:
                cmd = args.command
                cmd.okButtonText = 'Style'
                inp = cmd.commandInputs
                sel = inp.addSelectionInput('sel', 'Faces or bodies', 'Pick the faces to style, or whole bodies')
                sel.addSelectionFilter('Faces')
                sel.addSelectionFilter('SolidBodies')
                sel.setSelectionLimits(1, 0)
                dd = inp.addDropDownCommandInput('theme', 'Theme', adsk.core.DropDownStyles.TextListDropDownStyle)
                for k, label, _ in load_themes():
                    dd.listItems.add(label, k == _last['theme'])
                s = inp.addFloatSliderCommandInput('intensity', 'Intensity', '', 0.0, 1.0, False)
                s.valueOne = _last['intensity']
                s = inp.addFloatSliderCommandInput('scale', 'Detail size', '', 0.5, 2.0, False)
                s.valueOne = _last['scale']
                inp.addIntegerSpinnerCommandInput('seed', 'Variation', 1, 9999, 1, int(_last['seed']))
                inp.addValueInput('depth', 'Depth', 'mm', adsk.core.ValueInput.createByReal(_last['depth'] / CM))
                inp.addValueInput('margin', 'Edge margin', 'mm', adsk.core.ValueInput.createByReal(_last['margin'] / CM))
                md = inp.addDropDownCommandInput('mode', 'Details', adsk.core.DropDownStyles.TextListDropDownStyle)
                for k, label in MODES:
                    md.listItems.add(label, k == _last['mode'])
                inp.addBoolValueInput('skipBottom', 'Leave the bottom face plain', True, '', _last.get('skipBottom', True))
                inp.addBoolValueInput('keep', 'Keep the original (hidden)', True, '', _last['keep'])
                inp.addBoolValueInput('preview', 'Preview', True, '', _last['preview'])
                info = inp.addTextBoxCommandInput('info', '', _blurb(_last['theme']), 3, True)
                info.isFullWidth = True
                for ev, H in ((cmd.executePreview, Preview), (cmd.execute, Execute), (cmd.inputChanged, Changed), (cmd.validateInputs, Validate)):
                    h = H()
                    ev.add(h)
                    handlers.append(h)
            except Exception:
                ui.messageBox('Style a part failed to open:\n' + traceback.format_exc())

    class Preview(adsk.core.CommandEventHandler):
        def notify(self, args):
            inputs = args.command.commandInputs
            if not inputs.itemById('preview').value:
                return
            try:
                if run(inputs, inputs.itemById('info')):
                    args.isValidResult = True
            except Exception as e:
                inputs.itemById('info').text = 'Could not style: ' + str(e)

    class Execute(adsk.core.CommandEventHandler):
        def notify(self, args):
            try:
                run(args.command.commandInputs, None)
            except Exception as e:
                ui.messageBox('Style a part: ' + str(e) + '\n\n' + traceback.format_exc()[-600:])

    class Changed(adsk.core.InputChangedEventHandler):
        def notify(self, args):
            if args.input.id == 'theme':
                th = load_themes()
                ti = args.input.selectedItem
                k = next((k for k, lbl, _ in th if ti and lbl == ti.name), None)
                if k:
                    args.inputs.itemById('info').text = _blurb(k)

    class Validate(adsk.core.ValidateInputsEventHandler):
        def notify(self, args):
            args.areInputsValid = args.inputs.itemById('sel').selectionCount > 0

    return Created()


def _blurb(key):
    for k, label, blurb in load_themes():
        if k == key:
            return f'{label}: {blurb}'
    return ''
