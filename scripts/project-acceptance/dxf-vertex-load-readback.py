"""Read an explicit modelspace 3D polyline and distribute a declared load equally to its vertices."""
import argparse
import hashlib
import importlib.util
import json
import math
from pathlib import Path
import re
from tempfile import TemporaryDirectory

import ezdxf

spec = importlib.util.spec_from_file_location('wall_strip', Path(__file__).with_name('dxf-wall-strip-candidates.py'))
shared = importlib.util.module_from_spec(spec)
spec.loader.exec_module(shared)
units = shared._units


def read_json(path, limit):
    with Path(path).open('rb') as stream:
        raw = stream.read(limit + 1)
    if len(raw) > limit:
        raise ValueError('JSON exceeds the supported size')
    return json.loads(raw, object_pairs_hook=shared.unique), hashlib.sha256(raw).hexdigest()


def finite(value):
    if type(value) not in (int, float) or not math.isfinite(value):
        raise ValueError('Expected a finite number')
    return value


def inspect(drawing, basis, dossier_path, request_path):
    dossier, dossier_hash = read_json(dossier_path, 2 * 1024 * 1024)
    request, request_hash = read_json(request_path, 65536)
    fields = {'projectId', 'sourceRevision', 'drawingId', 'basisId', 'drawingSHA256', 'basisSHA256',
              'handle', 'layer', 'lineLoadKNPerM', 'loadedLengthM', 'directionWCS', 'sourceNote'}
    if not isinstance(request, dict) or set(request) != fields:
        raise ValueError('Invalid load selection fields')
    if (not isinstance(request['projectId'], str) or not request['projectId'].strip()
            or type(request['sourceRevision']) is not int or request['sourceRevision'] < 0
            or request['projectId'] != dossier.get('id') or request['sourceRevision'] != dossier.get('sourceRevision')):
        raise ValueError('The selection and dossier must identify the same project revision')
    if request['drawingId'] == request['basisId']:
        raise ValueError('Supply a separate load-basis document')
    originals = {}
    for key, file_path in [('drawing', drawing), ('basis', basis)]:
        id_value = request[key + 'Id']
        matches = [d for d in dossier['documents'] if d['id'] == id_value]
        if len(matches) != 1 or matches[0]['sha256'] != request[key + 'SHA256']:
            raise ValueError('Source document ID or SHA256 differs from the dossier')
        doc = matches[0]
        data = shared.checked_bytes(file_path, doc['sha256'], units.MAX_BYTES)
        if len(data) != doc['bytes']:
            raise ValueError('Source document byte length differs from the dossier')
        originals[key] = {k: doc[k] for k in ['id', 'originalName', 'bytes', 'sha256']}
        if key == 'drawing':
            raw = data
    handle, layer, note = (request[k] for k in ['handle', 'layer', 'sourceNote'])
    if not isinstance(handle, str) or not re.fullmatch('[0-9A-F]{1,32}', handle):
        raise ValueError('Select a DXF handle in uppercase hexadecimal')
    if any(not isinstance(s, str) or not s.strip() or len(s) > 2000 for s in [layer, note]):
        raise ValueError('Supply the source layer and a load-basis note')
    magnitude, length = (finite(request[k]) for k in ['lineLoadKNPerM', 'loadedLengthM'])
    direction = request['directionWCS']
    if magnitude < 0 or length <= 0 or not isinstance(direction, list) or len(direction) != 3:
        raise ValueError('Invalid load, tributary length or world direction')
    if abs(math.hypot(*(finite(v) for v in direction)) - 1) > 1e-10:
        raise ValueError('World direction must be a unit vector')
    total = finite(magnitude * length)
    unit = units.header_unit(raw)
    if unit not in units.UNITS:
        raise ValueError('Explicit supported drawing units required')
    scale = units.UNITS[unit]
    with TemporaryDirectory() as tmp:
        frozen = Path(tmp) / 'source.dxf'
        frozen.write_bytes(raw)
        doc = ezdxf.readfile(frozen)
    audit = doc.audit()
    if audit.errors or audit.fixes or doc.header.get('$INSUNITS') != unit:
        raise ValueError('DXF audit or unit mismatch')
    modelspace = doc.modelspace()
    if len(modelspace) > units.MAX_ENTITIES:
        raise ValueError('Modelspace entity limit exceeded')
    entity = doc.entitydb.get(handle)
    if (entity is None or entity.dxftype() != 'POLYLINE' or entity.dxf.owner != modelspace.block_record_handle
            or entity.dxf.layer != layer or entity.dxf.flags not in (8, 136)):
        raise ValueError('Select an open, unsmoothed, modelspace 3D POLYLINE on the declared layer')
    if not 2 <= len(entity.vertices) <= 4096:
        raise ValueError('Select a polyline with 2 to 4096 vertices')
    points = [tuple(finite(v * scale) for v in p) for p in entity.points_in_wcs()]
    if len(set(points)) != len(points):
        raise ValueError('Repeated world coordinates require a separate node mapping')
    path_length = finite(math.fsum(math.dist(a, b) for a, b in zip(points, points[1:])))
    nodal_force = [total * v / len(points) for v in direction]
    return {'projectId': request['projectId'], 'sourceRevision': request['sourceRevision'],
            'dossierSHA256': dossier_hash, 'requestSHA256': request_hash, 'originals': originals,
            'handle': handle, 'layer': layer, 'insunits': unit, 'metresPerUnit': scale,
            'geometricPathLengthM': path_length, 'declaredLoadedLengthM': length,
            'lineLoadKNPerM': magnitude, 'directionWCS': direction, 'sourceNote': note,
            'distribution': 'equal-per-distinct-listed-vertex', 'totalForceKN': [total * v for v in direction],
            'vertices': [{'vertexHandle': vertex.dxf.handle, 'pointM': p, 'forceKN': nodal_force}
                         for vertex, p in zip(entity.vertices, points)],
            'engineeringApproved': False, 'requiresProfessionalReview': True}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    for arg in ['drawing', 'basis', 'dossier', 'request']:
        parser.add_argument(arg, type=Path)
    args = parser.parse_args()
    print(json.dumps(inspect(args.drawing, args.basis, args.dossier, args.request), allow_nan=False, indent=2))
