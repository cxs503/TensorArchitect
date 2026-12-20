"""Join existing source replay and planar verification with native DXF readback."""
import argparse
import hashlib
import importlib.util
import json
import math
from pathlib import Path
import subprocess
import sys

import ezdxf


def require(ok, message):
    if not ok:
        raise ValueError(message)


def digest(path):
    require(path.is_file() and not path.is_symlink(), 'Not a regular file: '+str(path))
    return hashlib.sha256(path.read_bytes()).hexdigest()


def native_sheets(directory, manifest):
    """Read actual emitted DXF, not just index rows; only current mapped scope."""
    directory = Path(directory)
    files = {f['name']: f['sha256'] for f in manifest['files']}
    require(len(files) == len(manifest['files']), 'Duplicate receipt filename')

    def pinned(name):
        require(Path(name).name == name and name in files, 'Invalid receipt filename')
        p = directory/name
        require(digest(p) == files[name], 'Receipt file SHA256 mismatch: '+name)
        return p

    index = json.loads(pinned('BIM-drawings-index.json').read_text(encoding='utf-8'))
    require(index['projectId'] == manifest['projectId'] and
            index['projectRevision'] == manifest['projectRevision'] and index['units'] == 'mm',
            'Drawing index revision/unit mismatch')
    sheets = index['sheets']
    require(sheets and len({s['id'] for s in sheets}) == len(sheets) and
            len({s['dxf'] for s in sheets}) == len(sheets), 'Missing or duplicate drawing sheet')
    mapped = {m['objectId'] for m in manifest['mapping']}
    require(mapped and len(mapped) == len(manifest['mapping']), 'Invalid mapped scope')
    observed, receipts = set(), []
    for sheet in sheets:
        path = pinned(sheet['dxf'])
        doc = ezdxf.readfile(path)
        require(doc.header['$INSUNITS'] == 4 and not doc.audit().errors,
                'Native DXF unit/audit failure: '+path.name)
        ids, entity_count = set(), 0
        for entity in doc.modelspace():
            require(entity.dxftype() in ('LINE', 'TEXT') and entity.has_xdata('TA_BIM'),
                    'Unsupported or unlinked native drawing entity')
            tags = {}
            for tag in entity.get_xdata('TA_BIM'):
                if tag.code == 1000:
                    key, sep, value = tag.value.partition('=')
                    require(sep and key not in tags, 'Invalid or duplicate native drawing tag')
                    tags[key] = value
            require(tags.get('projectId') == manifest['projectId'] and tags.get('viewId') == sheet['id'] and
                    bool(tags.get('objectId')), 'Native drawing project/view/object mismatch')
            if sheet['view']['kind'] == 'room-plan':
                require(tags.get('projectRevision') == str(manifest['projectRevision']),
                        'Native room-plan revision mismatch')
            if entity.dxftype() == 'LINE':
                require(all(math.isfinite(v) for p in (entity.dxf.start, entity.dxf.end) for v in p),
                        'Nonfinite native line')
            ids.add(tags['objectId'])
            entity_count += 1
        require(entity_count and set(sheet['objectIds']) <= ids, 'Indexed object absent from native DXF')
        require(digest(path) == files[path.name], 'Native DXF changed during readback')
        observed.update(ids)
        receipts.append({'sheetId':sheet['id'], 'file':path.name, 'sha256':files[path.name],
                         'nativeEntityCount':entity_count, 'mappedObjectIds':sorted(ids & mapped)})
    require(mapped <= observed, 'Mapped object absent from native drawing set')
    return receipts


def compare_native_dxf(source, back):
    """Independent ezdxf parser; match actual geometry and object tags, not handles."""
    def records(path):
        doc = ezdxf.readfile(path)
        require(doc.header['$INSUNITS'] == 4 and not doc.audit().errors,
                'DWG independent readback unit/audit failure')
        groups = {}
        for e in doc.modelspace():
            kind = e.dxftype()
            require(kind in ('LINE', 'TEXT') and e.has_xdata('TA_BIM'),
                    'DWG independent readback unsupported/unlinked entity')
            tags = tuple(sorted((t.code, t.value) for t in e.get_xdata('TA_BIM')))
            if kind == 'LINE':
                key = (kind, e.dxf.layer, tags)
                coords = (*e.dxf.start, *e.dxf.end)
            else:
                key = (kind, e.dxf.layer, tags, e.dxf.text, e.dxf.style.upper(),
                       e.dxf.halign, e.dxf.valign)
                coords = (*e.dxf.insert, e.dxf.height, e.dxf.rotation)
                if e.dxf.halign or e.dxf.valign:
                    coords += tuple(e.dxf.align_point)
            require(all(math.isfinite(v) for v in coords), 'Nonfinite readback coordinate')
            groups.setdefault(key, []).append(coords)
        require(groups, 'Empty independent readback')
        return groups
    a, b = records(source), records(back)
    require(a.keys() == b.keys(), 'DWG independent readback object metadata differs')
    count = 0
    for key, expected in a.items():
        actual = b[key]
        require(len(expected) == len(actual), 'DWG independent readback entity count differs')
        for x, y in zip(sorted(expected), sorted(actual)):
            require(len(x) == len(y) and all(math.isclose(v, w, rel_tol=0, abs_tol=1e-7)
                    for v, w in zip(x, y)), 'DWG independent readback geometry differs')
            count += 1
    return count


def independent_dwg_readback(directory, output, manifest, report):
    directory, output = map(Path, (directory, output))
    require(report['projectId'] == manifest['projectId'] and
            report['projectRevision'] == manifest['projectRevision'] and
            report['modelSHA256'] == manifest['modelSHA256'] and
            report['dwgReadbackVerified'] is True and report['engineeringApproved'] is False,
            'DWG report model binding mismatch')
    index = json.loads((directory/'BIM-drawings-index.json').read_text(encoding='utf-8'))
    expected = {s['id']:s['dxf'] for s in index['sheets']}
    files = {f['name']:f['sha256'] for f in manifest['files']}
    require(len(report['sheets']) == len(expected) and
            {s['sheetId']:s['sourceDXF'] for s in report['sheets']} == expected,
            'DWG report sheet coverage mismatch')
    checked = []
    for row in report['sheets']:
        for key in ('sourceDXF', 'dwg', 'readbackDXF'):
            require(Path(row[key]).name == row[key], 'Invalid DWG report filename')
        source, dwg, back = directory/row['sourceDXF'], output/row['dwg'], output/row['readbackDXF']
        require(digest(source) == files[source.name] == row['sourceSHA256'] and
                digest(dwg) == row['dwgSHA256'] and digest(back) == row['readbackSHA256'],
                'DWG report file SHA256 mismatch')
        with dwg.open('rb') as stream:
            require(stream.read(6) == b'AC1032', 'Unexpected native DWG signature')
        count = compare_native_dxf(source, back)
        require(count == row['entityCount'], 'DWG report entity count mismatch')
        checked.append({'sheetId':row['sheetId'], 'entityCount':count, 'geometryAndTagsVerified':True})
    return checked


def verify(plan, plan_sha, directory, map_sha, base, admission, admission_sha, pairs, dwg_output=None,
           previous=None, previous_sha=None):
    plan, directory, admission = map(Path, (plan, directory, admission))
    require(len(pairs) >= 2 and len(pairs) % 2 == 0, 'Original SOURCE REPORT pairs required')
    map_path = directory/'source-map.json'
    model_path = directory/'model.json'
    require(digest(map_path) == map_sha, 'Source-map SHA256 mismatch')
    manifest = json.loads(map_path.read_text(encoding='utf-8'))
    model_sha = manifest['modelSHA256']
    require((previous is None) == (previous_sha is None), 'Previous receipt and SHA256 required together')
    expected_previous = manifest.get('revisionOfSourceMapSHA256')
    require(expected_previous == previous_sha, 'Revision predecessor binding mismatch')
    require(digest(Path(base)) == manifest['baseProjectSHA256'], 'Base model SHA256 mismatch')
    require(digest(admission) == admission_sha == manifest['admissionSHA256'], 'Admission SHA256 mismatch')
    require(digest(plan) == plan_sha, 'Selection plan SHA256 mismatch')
    pinned_inputs = [(Path(base), manifest['baseProjectSHA256']), (admission, admission_sha), (plan, plan_sha)]
    pinned_inputs += [(Path(p), digest(Path(p))) for p in pairs]
    if previous is not None:
        previous = Path(previous)
        require(Path(base).resolve() == (previous/'model.json').resolve(), 'Revision base must be previous receipt model')
        require(digest(previous/'source-map.json') == previous_sha, 'Previous receipt SHA256 mismatch')
        old = json.loads((previous/'source-map.json').read_text(encoding='utf-8'))
        require(old['modelSHA256'] == manifest['baseProjectSHA256'] and
                old['projectId'] == manifest['projectId'] and
                old['projectRevision'] + 1 == manifest['projectRevision'], 'Revision predecessor model mismatch')
        pinned_inputs.append((previous/'source-map.json', previous_sha))
        for entry in old['files']:
            require(Path(entry['name']).name == entry['name'], 'Invalid previous receipt filename')
            pinned_inputs.append((previous/entry['name'], entry['sha256']))
    def check_inputs():
        for p, expected in pinned_inputs:
            require(digest(p) == expected, 'Pinned replay input changed or mismatched: '+str(p))
        require(digest(map_path) == map_sha and digest(model_path) == model_sha,
                'Pinned current receipt changed')
        for entry in manifest['files']:
            require(Path(entry['name']).name == entry['name'] and digest(directory/entry['name']) == entry['sha256'],
                    'Current receipt changed or mismatched')
    check_inputs()
    # Existing semantic IFC/table verification and deterministic drawing replay.
    cli = Path(__file__).with_name('reviewed-floor-delivery.mjs')
    args = (['--verify-source-replay', directory, map_sha, base, admission, admission_sha, *pairs]
            if previous is None else
            ['--verify-source-revision-replay', previous, previous_sha, directory, map_sha, admission, admission_sha, *pairs])
    result = subprocess.run(['node', str(cli), *map(str, args)],
                            capture_output=True, text=True, timeout=180, check=True)
    replay = json.loads(result.stdout)
    require(replay['sourceReplayVerified'] is True and replay['drawingReplayVerified'] is True and
            replay['receiptVerified'] is True and replay['sourceMapSHA256'] == map_sha and
            replay['projectId'] == manifest['projectId'] and replay['revision'] == manifest['projectRevision'] and
            replay['engineeringApproved'] is False, 'Delivery replay binding mismatch')
    # Independent original native geometry, using the same pinned receipt model.
    spec = importlib.util.spec_from_file_location('planar_gate', Path(__file__).with_name('verify-native-wall-opening-delivery.py'))
    gate = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(gate)
    planar = gate.verify(plan, plan_sha, model_path, model_sha, map_path, map_sha)
    checked = native_sheets(directory, manifest)
    check_inputs()
    dwg = None
    if dwg_output is not None:
        result = subprocess.run(['node', str(Path(__file__).with_name('verify-native-dwg-delivery.mjs')),
                                 str(directory), map_sha, str(dwg_output)],
                                capture_output=True, text=True, timeout=300, check=True)
        dwg = json.loads(result.stdout)
        require(dwg['sourceMapSHA256'] == map_sha, 'DWG report source-map binding mismatch')
        dwg['independentDXFReadback'] = independent_dwg_readback(directory, dwg_output, manifest, dwg)
        check_inputs()
    return {'projectId':manifest['projectId'], 'projectRevision':manifest['projectRevision'],
            'sourceMapSHA256':map_sha, 'modelSHA256':model_sha, 'selectionPlanSHA256':plan_sha,
            'revisionOfSourceMapSHA256':previous_sha,
            'sourceReplay':replay, 'planarCrosscheck':planar, 'nativeDXFSheets':checked,
            'dwgReadbackVerified':dwg is not None, 'nativeDWG':dwg,
            'engineeringApproved':False, 'readyForConstruction':False,
            'scope':'Current selected planar objects, semantic IFC/tables, replayed DXF and optional native DWG readback; no independent external IFC/CAD application acceptance.'}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ('plan','plan_sha','directory','map_sha','base','admission','admission_sha'):
        parser.add_argument(name)
    parser.add_argument('pairs', nargs='+')
    parser.add_argument('--dwg-output', help='New directory outside receipt; requires restored pinned native runtime')
    parser.add_argument('--previous', help='Previous receipt directory for a revised delivery')
    parser.add_argument('--previous-sha', help='Pinned predecessor source-map SHA256')
    args = parser.parse_args()
    try:
        print(json.dumps(verify(**vars(args)), allow_nan=False))
    except (ValueError, KeyError, TypeError, OSError, ezdxf.DXFError, subprocess.SubprocessError) as exc:
        print(getattr(exc, 'stderr', None) or str(exc), file=sys.stderr)
        return 1
    return 2  # Candidate-only receiving evidence.


if __name__ == '__main__':
    sys.exit(main())
