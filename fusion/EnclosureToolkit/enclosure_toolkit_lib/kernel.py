"""Turns the toolkit's geometry recipes into real Fusion B-Rep bodies.

The page sends each part as a small tree of pieces and booleans (all sizes in mm):
  cvx   a convex piece given by its face planes [nx, ny, nz, w] (n·p <= w inside) and its bounding box
  cvx3  a triangle extruded from z0 to z1 (used for text and logos)
  cyl   a true cylinder (centre, radius, z0..z1)
  rr    a rectangle with rounded (seg > 1) or chamfered (seg = 1) corners, extruded z0..z1
  x     a move/turn of another piece (3×4 matrix)
  u/s/i union / subtract / intersect of two pieces
Everything is built with Fusion's temporary B-Rep tools (fast, no timeline) and then added to the
design in one go. Round things come out as true cylinders and fillets, not facets.
"""
import math
import time

import adsk.core
import adsk.fusion

MM = 0.1   # Fusion works in cm
BIG = 2000.0   # mm, size of the boxes used as half-spaces


class Kernel:
    def __init__(self, nodes):
        self.nodes = nodes
        self.tbm = adsk.fusion.TemporaryBRepManager.get()
        self.memo = {}
        self.refs = [0] * len(nodes)
        self.failed = 0
        self.notes = []
        for n in nodes:
            for k in ('a', 'b'):
                if k in n and n[k] >= 0:
                    self.refs[n[k]] += 1

    # ---------- primitives
    def box(self, x0, y0, z0, x1, y1, z1):
        if x1 - x0 < 1e-6 or y1 - y0 < 1e-6 or z1 - z0 < 1e-6:
            return None
        P, V = adsk.core.Point3D.create, adsk.core.Vector3D.create
        obb = adsk.core.OrientedBoundingBox3D.create(P((x0 + x1) / 2 * MM, (y0 + y1) / 2 * MM, (z0 + z1) / 2 * MM),
                                                     V(1, 0, 0), V(0, 1, 0), (x1 - x0) * MM, (y1 - y0) * MM, (z1 - z0) * MM)
        return self.tbm.createBox(obb)

    def halfspace(self, n, w):
        """A big box filling the side of the plane n·p = w that n points to."""
        L = math.sqrt(n[0] ** 2 + n[1] ** 2 + n[2] ** 2) or 1.0
        n, w = (n[0] / L, n[1] / L, n[2] / L), w / L   # numbers arrive rounded, so make n exactly unit
        ax = (1, 0, 0) if abs(n[0]) < 0.9 else (0, 1, 0)
        u = _norm(_cross(n, ax))
        v = _norm(_cross(n, u))
        c = [n[i] * (w + BIG / 2) for i in range(3)]
        P, V = adsk.core.Point3D.create, adsk.core.Vector3D.create
        obb = adsk.core.OrientedBoundingBox3D.create(P(c[0] * MM, c[1] * MM, c[2] * MM), V(*u), V(*v), BIG * MM, BIG * MM, BIG * MM)
        return self.tbm.createBox(obb)

    def cut(self, body, tool):
        if body is None or tool is None:
            return body
        ok = self.tbm.booleanOperation(body, tool, adsk.fusion.BooleanTypes.DifferenceBooleanType)
        if not ok:
            self.failed += 1
        return body

    def convex(self, planes, mn, mx):
        body = self.box(mn[0], mn[1], mn[2], mx[0], mx[1], mx[2])
        if body is None:
            return None
        for nx, ny, nz, w in planes:
            if nx * nx + ny * ny + nz * nz < 0.25:   # a sliver with no direction
                continue
            # faces lying on the bounding box are already there
            if abs(abs(nx) + abs(ny) + abs(nz) - 1) < 1e-9:
                k = 0 if abs(nx) > 0.5 else 1 if abs(ny) > 0.5 else 2
                s = (nx, ny, nz)[k]
                if (s > 0 and abs(w - mx[k]) < 1e-4) or (s < 0 and abs(-w - mn[k]) < 1e-4):
                    continue
            body = self.cut(body, self.halfspace((nx, ny, nz), w))
        return body

    def triangle(self, pts, z0, z1):
        (ax, ay), (bx, by), (cx, cy) = pts
        if (bx - ax) * (cy - ay) - (by - ay) * (cx - ax) < 0:
            pts = [pts[0], pts[2], pts[1]]
        planes = []
        for i in range(3):
            p, q = pts[i], pts[(i + 1) % 3]
            ex, ey = q[0] - p[0], q[1] - p[1]
            L = math.hypot(ex, ey)
            if L < 1e-9:
                return None
            nx, ny = ey / L, -ex / L   # outward for a counter-clockwise triangle
            planes.append((nx, ny, 0.0, nx * p[0] + ny * p[1]))
        xs, ys = [p[0] for p in pts], [p[1] for p in pts]
        return self.convex(planes, (min(xs), min(ys), z0), (max(xs), max(ys), z1))

    def cylinder(self, cx, cy, r, z0, z1):
        P = adsk.core.Point3D.create
        return self.tbm.createCylinderOrCone(P(cx * MM, cy * MM, z0 * MM), r * MM, P(cx * MM, cy * MM, z1 * MM), r * MM)

    def rounded(self, x0, y0, x1, y1, r, seg, z0, z1):
        if r < 0.01:
            return self.box(x0, y0, z0, x1, y1, z1)
        if seg <= 1:   # chamfered corners: a box with its four corners sliced off
            body = self.box(x0, y0, z0, x1, y1, z1)
            s = math.sqrt(0.5)
            for (nx, ny), (px, py) in (((s, -s), (x1 - r, y0)), ((s, s), (x1 - r, y1)), ((-s, s), (x0 + r, y1)), ((-s, -s), (x0 + r, y0))):
                body = self.cut(body, self.halfspace((nx, ny, 0.0), nx * px + ny * py))
            return body
        body = self.box(x0 + r, y0, z0, x1 - r, y1, z1)
        for part in (self.box(x0, y0 + r, z0, x1, y1 - r, z1),
                     self.cylinder(x0 + r, y0 + r, r, z0, z1), self.cylinder(x1 - r, y0 + r, r, z0, z1),
                     self.cylinder(x1 - r, y1 - r, r, z0, z1), self.cylinder(x0 + r, y1 - r, r, z0, z1)):
            body = self.union(body, part)
        return body

    def union(self, a, b):
        if a is None:
            return b
        if b is None:
            return a
        if not self.tbm.booleanOperation(a, b, adsk.fusion.BooleanTypes.UnionBooleanType):
            self.failed += 1
        return a

    def intersect(self, a, b):
        if a is None or b is None:
            return None
        if not self.tbm.booleanOperation(a, b, adsk.fusion.BooleanTypes.IntersectionBooleanType):
            self.failed += 1
        return a

    def moved(self, body, m):
        if body is None:
            return None
        mat = adsk.core.Matrix3D.create()
        mat.setWithArray([m[0], m[1], m[2], m[3] * MM, m[4], m[5], m[6], m[7] * MM, m[8], m[9], m[10], m[11] * MM, 0, 0, 0, 1])
        if not self.tbm.transform(body, mat):
            self.failed += 1
        return body

    # ---------- evaluate a node (no recursion: trees can be deep)
    def build(self, root):
        if root is None or root < 0:
            return None
        out = {}
        stack = [(root, False)]
        while stack:
            i, ready = stack.pop()
            if i in out or i in self.memo:
                continue
            n = self.nodes[i]
            kids = [n[k] for k in ('a', 'b') if k in n and n[k] >= 0]
            if not ready and any(k not in out and k not in self.memo for k in kids):
                stack.append((i, True))
                for k in kids:
                    if k not in out and k not in self.memo:
                        stack.append((k, False))
                continue
            out[i] = self._make(i, n, out)
        return self._take(root, out)

    def _take(self, i, out):
        """The body for node i, copied if something else will use it too."""
        if i < 0:
            return None
        if i in self.memo:
            b = self.memo[i]
            return self.tbm.copy(b) if b is not None else None
        b = out.pop(i, None)
        if b is not None and self.refs[i] > 1:
            self.memo[i] = b
            return self.tbm.copy(b)
        return b

    def _make(self, i, n, out):
        t = n['t']
        try:
            if t == 'cvx':
                return self.convex(n['planes'], n['min'], n['max'])
            if t == 'cvx3':
                return self.triangle(n['pts'], n['z0'], n['z1'])
            if t == 'cyl':
                return self.cylinder(n['c'][0], n['c'][1], n['r'], n['z0'], n['z1'])
            if t == 'rr':
                return self.rounded(n['x0'], n['y0'], n['x1'], n['y1'], n['r'], n['seg'], n['z0'], n['z1'])
            if t == 'x':
                return self.moved(self._take(n['a'], out), n['m'])
            a = self._take(n['a'], out)
            b = self._take(n['b'], out) if n.get('b', -1) >= 0 else None
            if t == 'u':
                return self.union(a, b)
            if t == 's':
                return self.cut(a, b)
            if t == 'i':
                return self.intersect(a, b)
        except Exception as e:   # one bad piece should not lose the whole part
            self.failed += 1
            if len(self.notes) < 5:
                self.notes.append(f'Piece {i} ({t}) failed: {e}')
        return None


def _cross(a, b):
    return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])


def _norm(a):
    L = math.sqrt(a[0] ** 2 + a[1] ** 2 + a[2] ** 2) or 1.0
    return (a[0] / L, a[1] / L, a[2] / L)


def build_into_design(payload):
    """Make a new component with every part (and the boards, for reference). Runs on Fusion's main thread."""
    t0 = time.time()
    app = adsk.core.Application.get()
    design = adsk.fusion.Design.cast(app.activeProduct)
    if not design:
        raise RuntimeError('Open a design in the Design workspace first.')
    k = Kernel(payload['nodes'])
    bodies = [(p['name'], k.build(p['root']), p.get('extra')) for p in payload.get('parts', [])]
    boards = [(b['name'], k.build(b['root'])) for b in payload.get('boards', [])]

    root = design.rootComponent
    occ = root.occurrences.addNewComponent(adsk.core.Matrix3D.create())
    comp = occ.component
    comp.name = payload.get('name') or 'Enclosure'
    parametric = design.designType == adsk.fusion.DesignTypes.ParametricDesignType
    made = 0

    def add_all(target, items):
        nonlocal made
        base = None
        if parametric:
            base = target.features.baseFeatures.add()
            base.startEdit()
        try:
            for name, body, *_ in items:
                if body is None:
                    continue
                b = target.bRepBodies.add(body, base) if base else target.bRepBodies.add(body)
                if b:
                    b.name = name
                    made += 1
        finally:
            if base:
                base.finishEdit()

    add_all(comp, bodies)
    if boards and any(b for _, b in boards):
        bocc = comp.occurrences.addNewComponent(adsk.core.Matrix3D.create())
        bocc.component.name = 'Boards (reference)'
        add_all(bocc.component, boards)
        try:
            bocc.component.opacity = 0.55
        except Exception:
            pass
    notes = list(k.notes)
    missing = [n for n, b, *_ in bodies if b is None]
    if missing:
        notes.append('Could not build: ' + ', '.join(missing))
    if k.failed:
        notes.append(f'{k.failed} boolean steps failed; check the bodies for missing details.')
    return {'bodies': made, 'failed': k.failed, 'notes': notes, 'ms': int((time.time() - t0) * 1000), 'component': comp.name}
