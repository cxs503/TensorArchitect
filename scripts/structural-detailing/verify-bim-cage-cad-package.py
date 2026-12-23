#!/usr/bin/env python3
"""Independent receipt for two revisions of a selected BIM cage reference.

Run against disposable review/capture directories, with trusted manifest hashes
from the issuing task. This is a DXF probe, not model adoption or CAD signoff.
"""
import argparse
import csv
import hashlib
import importlib.util
import json
import re
from pathlib import Path
from tempfile import TemporaryDirectory

_spec = importlib.util.spec_from_file_location(
    'cage_probe', Path(__file__).with_name('verify-cage-dxf-roundtrip.py'))
probe = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(probe)


def need(ok, message):
    if not ok:
        raise ValueError(message)


def close(a, b):
    return len(a) == len(b) and all(abs(x-y) < 1e-5 for x, y in zip(a, b))


def has_line(lines, a, b):
    return any((close(tuple(e.dxf.start)[:2], a) and close(tuple(e.dxf.end)[:2], b))
               or (close(tuple(e.dxf.start)[:2], b) and close(tuple(e.dxf.end)[:2], a))
               for e in lines)


def verify(root, trusted):
    root = root.resolve(strict=True)
    receipt = json.loads((root/'capture-receipt.json').read_text())
    manifest, row = receipt['manifest'], receipt['coverage']
    actual = hashlib.sha256(json.dumps(manifest, sort_keys=True, separators=(',', ':')).encode()).hexdigest()
    need(actual == trusted == receipt['manifestSHA256'], 'Stale or mixed manifest')
    need(manifest['quantityRelease'] is False, 'Not a reference manifest')
    fs = {}
    total = 0
    for f in manifest['files']:
        name = f['name']
        need(re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_.-]*(/[A-Za-z0-9][A-Za-z0-9_.-]*)*', name)
             and name not in fs, 'Unsafe or duplicate path')
        path = root/name
        need(path.resolve(strict=True) == path and path.is_file(), 'Aliased or missing file')
        total += path.stat().st_size
        need(total <= 64*1024*1024 and path.stat().st_size == f['bytes']
             and probe.digest(path) == f['sha256'], 'File integrity or size')
        fs[name] = f
    need(row['status'] == 'nominal-cage-reference', 'No selected cage')
    binding = row['bindingSHA256']
    def lookup(suffix):
        matches = [n for n in row['files'] if n.endswith('/'+suffix) and n in fs]
        need(len(matches) == 1, 'Incomplete or ambiguous member files')
        return matches[0]
    sec, elev, geom = map(lookup, ('section.dxf', 'elevation.dxf', 'geometry.json'))
    g = json.loads((root/geom).read_text())
    b = json.loads((root/lookup('binding.json')).read_text())
    coverage = json.loads((root/'coverage.json').read_text())
    need(coverage['coverage'].count(row) == 1 and coverage['quantityRelease'] is False
         and b['bindingSHA256'] == binding and b['binding']['memberId'] == row['memberId']
         and b['binding']['objectId'] == row['objectId']
         and g['engineeringApproved'] is False and g['readyForConstruction'] is False
         and g['units'] == 'mm', 'Invalid review binding')
    lg, rings = g['longitudinal'], g['transverse']['rings']
    bars = lg['solids']
    with (root/lookup('schedule.csv')).open(encoding='utf-8-sig') as f:
        records = list(csv.DictReader(f))
    need(len(records) == len(bars)+len(rings) and all(x['bindingSHA256'] == binding for x in records)
         and abs(sum(float(x['nominalMassKg']) for x in records)-row['nominalCageMassKg']) < 1e-8,
         'Schedule count, binding or nominal mass differs')
    def project(p):
        return [sum((x-y)*a for x, y, a in zip(p, lg['originMm'], lg['axes'][k])) for k in ('x','y','z')]
    sd, _ = probe.read(root/sec, binding)
    ed, _ = probe.read(root/elev, binding)
    circles, lines, elines = (list(sd.modelspace().query('CIRCLE')), list(sd.modelspace().query('LINE')),
                              list(ed.modelspace().query('LINE')))
    need(len(circles) == len(bars), 'Bar count mismatch')
    for bar in bars:
        a, z = project(bar['startMm']), project(bar['endMm'])
        need(any(close(tuple(c.dxf.center)[:2], a[:2]) and abs(c.dxf.radius-bar['diameterMm']/2)<1e-5
                 for c in circles) and has_line(elines, [a[2],a[1]], [z[2],z[1]]), 'Bar projection mismatch')
    for ring in rings:
        pts = [project(p) for p in ring['centerlineMm']]
        s = ring['stationMm']
        need(all(abs(p[2]-s)<1e-5 for p in pts) and has_line(elines,[s,min(p[1] for p in pts)],
             [s,max(p[1] for p in pts)]) and all(has_line(lines,p[:2],pts[(i+1)%len(pts)][:2])
             for i,p in enumerate(pts)), 'Ring projection mismatch')
    with TemporaryDirectory(prefix='bim-cage-cad-') as tmp:
        results = {kind:probe.probe(root/name,fs[name]['sha256'],binding,kind,Path(tmp))
                   for kind,name in [('section',sec),('elevation',elev)]}
        try:
            probe.probe(root/sec,'0'*64,binding,'section',Path(tmp))
        except ValueError as exc:
            need('Stale' in str(exc), 'Unexpected digest error')
        else:
            raise ValueError('Wrong digest accepted')
    return {'manifestSHA256':actual,'bindingSHA256':binding,'fileCount':len(fs),
            'nominalCageMassKg':row['nominalCageMassKg'],'geometryFileSHA256':fs[geom]['sha256'],
            'bars':len(bars),'rings':len(rings),'verifiedCentrelineProjection':True,
            'actualWrongDigestRejected':True,'cad':results}, root/sec


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('root',type=Path)
    p.add_argument('--before-sha256',required=True)
    p.add_argument('--after-sha256',required=True)
    a = p.parse_args()
    before, _ = verify(a.root/'before',a.before_sha256)
    after, path = verify(a.root/'after',a.after_sha256)
    need(before['bindingSHA256'] != after['bindingSHA256'], 'Unchanged binding after revision')
    try:
        probe.read(path,before['bindingSHA256'])
    except ValueError as exc:
        need('binding' in str(exc), 'Unexpected mixed revision error')
    else:
        raise ValueError('Mixed revision accepted')
    print(json.dumps({'before':before,'after':after,'mixedRevisionBindingRejected':True,
                      'ezdxf':probe.ezdxf.__version__,'engineeringApproved':False,
                      'readyForConstruction':False,'guiCadAccepted':False,
                      'modelRevisionUpdated':False},indent=2))


if __name__ == '__main__':
    main()
