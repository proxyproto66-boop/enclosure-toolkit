"""Check & Export: save every visible solid body as its own STL file, in one go."""
import os
import re

import adsk.core
import adsk.fusion


def export_visible_bodies(folder):
    app = adsk.core.Application.get()
    design = adsk.fusion.Design.cast(app.activeProduct)
    if not design:
        raise RuntimeError('Open a design first.')
    em = design.exportManager
    done, used = [], set()
    for occ_body in _visible_bodies(design.rootComponent):
        name = re.sub(r'[\\/:*?"<>|]+', '_', occ_body.name or 'body')
        base, i = name, 2
        while name.lower() in used:
            name = f'{base} {i}'
            i += 1
        used.add(name.lower())
        path = os.path.join(folder, name + '.stl')
        opts = em.createSTLExportOptions(occ_body, path)
        opts.meshRefinement = adsk.fusion.MeshRefinementSettings.MeshRefinementHigh
        opts.isBinaryFormat = True
        em.execute(opts)
        done.append(path)
    return done


def _visible_bodies(root):
    out = []
    for b in root.bRepBodies:
        if b.isVisible and b.isSolid:
            out.append(b)
    for occ in root.allOccurrences:
        if not occ.isLightBulbOn:
            continue
        for b in occ.bRepBodies:   # bodies as they sit in the assembly
            if b.isVisible and b.isSolid:
                out.append(b)
    return out
