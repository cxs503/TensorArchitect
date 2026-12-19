#!/usr/bin/env python3
"""Independent ezdxf edit/save/reopen probe for nominal cage reference DXF.

Run only on an explicitly selected synthetic/review copy. Expected digests
must come from the current issuing manifest, not the files under examination.
This is not a geometry adoption, BIM update, GUI CAD or approval workflow.
"""
import argparse
import hashlib
import json
from pathlib import Path
from tempfile import TemporaryDirectory

import ezdxf


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def vector(value):
    return tuple(round(float(x), 7) for x in value)


def signature(entity):
    d = entity.dxf
    kind = entity.dxftype()
    base = (kind, d.layer)
    if kind == 'LINE':
        return base + tuple(sorted((vector(d.start), vector(d.end))))
    if kind == 'CIRCLE':
        return base + (vector(d.center), round(d.radius, 7))
    if kind == 'TEXT':
        return base + (vector(d.insert), round(d.height, 7), d.text, d.style)
    raise ValueError('Unsupported reference entity: ' + kind)


def read(path, binding):
    doc = ezdxf.readfile(path)
    if doc.units != 4:
        raise ValueError('Expected millimetre DXF')
    audit = doc.audit()
    if audit.errors or audit.fixes:
        raise ValueError('DXF audit errors or repairs required')
    msp = doc.modelspace()
    sig = sorted(signature(e) for e in msp)
    notes = [e.dxf.text for e in msp if e.dxftype() == 'TEXT']
    if (notes.count('BINDING SHA256 ' + binding) != 1 or
            notes.count('REFERENCE ONLY - NOT FOR CONSTRUCTION') != 1):
        raise ValueError('Missing current binding/reference-only note')
    return doc, sig


def probe(source, expected, binding, kind, directory):
    if digest(source) != expected:
        raise ValueError('Stale or mismatched original file digest')
    doc, before = read(source, binding)
    unchanged = directory / (kind + '-unchanged.dxf')
    doc.saveas(unchanged)
    _, saved = read(unchanged, binding)
    if saved != before:
        raise ValueError('Unchanged save changed supported entities')
    msp = doc.modelspace()
    if kind == 'section':
        target = next(iter(msp.query('CIRCLE[layer=="TA_GEOMETRY"]')), None)
    else:
        lines = list(msp.query('LINE[layer=="TA_GEOMETRY"]'))
        xs = [p.x for e in lines for p in (e.dxf.start, e.dxf.end)]
        target = next((e for e in lines if e.dxf.start.x == e.dxf.end.x
                       and min(xs) < e.dxf.start.x < max(xs)), None)
    if target is None:
        raise ValueError('No supported editable cage entity')
    old = signature(target)
    target.translate(1.0, 0.0, 0.0)
    new = signature(target)
    if old == new:
        raise ValueError('Edit did not move entity')
    edited = directory / (kind + '-edited.dxf')
    doc.saveas(edited)
    _, after = read(edited, binding)
    want = before.copy()
    want.remove(old)
    want.append(new)
    if after != sorted(want) or after == before or digest(edited) == expected:
        raise ValueError('Edited save/reopen or stale digest check failed')
    if digest(source) != expected:
        raise ValueError('Original changed during probe')
    return {'entities': len(before), 'originalSHA256': expected,
            'unchangedSHA256': digest(unchanged), 'editedSHA256': digest(edited),
            'unchangedEntitiesPreserved': True, 'editedEntityBefore': old,
            'editedEntityAfter': new, 'staleOriginalDigestRejected': True,
            'originalUnchanged': True}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for arg in ('section', 'elevation'):
        parser.add_argument('--' + arg, type=Path, required=True)
        parser.add_argument('--' + arg + '-sha256', required=True)
    parser.add_argument('--binding-sha256', required=True)
    a = parser.parse_args()
    for value in (a.section_sha256, a.elevation_sha256, a.binding_sha256):
        if len(value) != 64 or any(c not in '0123456789abcdef' for c in value):
            parser.error('Expected lowercase SHA256')
    with TemporaryDirectory(prefix='cage-dxf-probe-') as temp:
        result = {kind: probe(getattr(a, kind), getattr(a, kind + '_sha256'),
                              a.binding_sha256, kind, Path(temp))
                  for kind in ('section', 'elevation')}
    print(json.dumps({'ezdxf': ezdxf.__version__, 'results': result,
                      'engineeringApproved': False, 'readyForConstruction': False,
                      'guiCadAccepted': False, 'modelRevisionUpdated': False}, indent=2))


if __name__ == '__main__':
    main()
