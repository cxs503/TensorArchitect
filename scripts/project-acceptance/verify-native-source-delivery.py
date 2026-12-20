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


def verify(plan, plan_sha, directory, map_sha, base, admission, admission_sha, pairs):
    plan, directory, admission = map(Path, (plan, directory, admission))
    require(len(pairs) >= 2 and len(pairs) % 2 == 0, 'Original SOURCE REPORT pairs required')
    map_path = directory/'source-map.json'
    model_path = directory/'model.json'
    require(digest(map_path) == map_sha, 'Source-map SHA256 mismatch')
    manifest = json.loads(map_path.read_text(encoding='utf-8'))
    model_sha = manifest['modelSHA256']
    # Existing semantic IFC/table verification and deterministic drawing replay.
    cli = Path(__file__).with_name('reviewed-floor-delivery.mjs')
    result = subprocess.run(['node', str(cli), '--verify-source-replay', *map(str,
                            (directory, map_sha, base, admission, admission_sha, *pairs))],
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
    require(digest(map_path) == map_sha and digest(model_path) == model_sha and
            digest(plan) == plan_sha and digest(admission) == admission_sha,
            'Pinned inputs changed during joint verification')
    for entry in manifest['files']:
        require(Path(entry['name']).name == entry['name'] and digest(directory/entry['name']) == entry['sha256'],
                'Receipt changed during joint verification')
    return {'projectId':manifest['projectId'], 'projectRevision':manifest['projectRevision'],
            'sourceMapSHA256':map_sha, 'modelSHA256':model_sha, 'selectionPlanSHA256':plan_sha,
            'sourceReplay':replay, 'planarCrosscheck':planar, 'nativeDXFSheets':checked,
            'dwgReadbackVerified':False, 'engineeringApproved':False, 'readyForConstruction':False,
            'scope':'Current selected native planar objects, existing semantic IFC/tables and replayed DXF sheets; no DWG or independent external IFC/application acceptance.'}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ('plan','plan_sha','directory','map_sha','base','admission','admission_sha'):
        parser.add_argument(name)
    parser.add_argument('pairs', nargs='+')
    args = parser.parse_args()
    try:
        print(json.dumps(verify(**vars(args)), allow_nan=False))
    except (ValueError, KeyError, TypeError, OSError, ezdxf.DXFError, subprocess.SubprocessError) as exc:
        print(getattr(exc, 'stderr', None) or str(exc), file=sys.stderr)
        return 1
    return 2  # Candidate-only receiving evidence.


if __name__ == '__main__':
    sys.exit(main())
