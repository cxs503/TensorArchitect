"""Inspect bounded 3D DXF candidates without granting intake or BIM approval.

Source world coordinates are preserved in metres. Optional orthogonal projection
is a separately evidenced interpretation, never a replacement for the source.
The strict planar intake remains unchanged.
"""
import argparse
import hashlib
import importlib.util
import json
import math
from pathlib import Path
import re
import tempfile

import ezdxf
from ezdxf.math import Vec3

_spec = importlib.util.spec_from_file_location('dxf_planar_intake', Path(__file__).with_name('dxf-instance-intake.py'))
_planar = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_planar)
UNITS, MAX_BYTES, MAX_RECORDS = _planar.UNITS, _planar.MAX_BYTES, _planar.MAX_RECORDS
MAX_POINTS = 250_000
MAX_DEPTH = 32
MAX_COORD = 1e6


class Rejected(ValueError):
    """Only explicitly classified entity-local failures may be quarantined."""


def read_projection(path, expected_sha, source_sha, unit_sha):
    if not isinstance(expected_sha, str) or not re.fullmatch(r'[0-9a-f]{64}', expected_sha):
        raise ValueError('Independent expected projection SHA256 required')
    with Path(path).open('rb') as stream:
        raw = stream.read(65537)
    if not raw or len(raw) > 65536 or hashlib.sha256(raw).hexdigest() != expected_sha:
        raise ValueError('Projection evidence SHA256 mismatch or size outside supported range')

    def unique(pairs):
        out = {}
        for key, value in pairs:
            if key in out:
                raise ValueError('Duplicate projection evidence JSON field')
            out[key] = value
        return out

    value = json.loads(raw.decode('utf-8', errors='strict'), object_pairs_hook=unique)
    fields = {'sourceSHA256', 'unitEvidenceSHA256', 'frameId', 'source', 'reviewState',
              'reviewReference', 'originMetres', 'uAxis', 'vAxis'}
    if not isinstance(value, dict) or set(value) != fields:
        raise ValueError('Invalid projection evidence fields')
    if value['sourceSHA256'] != source_sha or value['unitEvidenceSHA256'] != unit_sha:
        raise ValueError('Projection source or unit evidence SHA256 mismatch')
    if value['reviewState'] not in ('confirmed', 'provisional'):
        raise ValueError('Projection evidence not confirmed or provisional')
    for key in ('frameId', 'source', 'reviewReference'):
        s = value[key]
        if not isinstance(s, str) or not s.strip() or len(s) > 2000:
            raise ValueError('Missing projection reference: ' + key)
    for key, limit in (('originMetres', MAX_COORD), ('uAxis', 1), ('vAxis', 1)):
        v = value[key]
        if not isinstance(v, list) or len(v) != 3 or any(
                type(x) not in (float, int) or abs(x) > limit or not math.isfinite(x) for x in v):
            raise ValueError('Invalid projection vector: ' + key)
    u, v = Vec3(value['uAxis']), Vec3(value['vAxis'])
    if abs(u.magnitude - 1) > 1e-10 or abs(v.magnitude - 1) > 1e-10 or abs(u.dot(v)) > 1e-10:
        raise ValueError('Projection axes must be orthonormal')
    return value


def inspect(path, unit_evidence=None, evidence_sha256=None, projection=None, projection_sha256=None, *, include_swing_arcs=False):
    with Path(path).open('rb') as stream:
        raw = stream.read(MAX_BYTES + 1)
    if not raw or len(raw) > MAX_BYTES:
        raise ValueError('DXF size outside supported range')
    source_sha = hashlib.sha256(raw).hexdigest()
    with tempfile.TemporaryDirectory() as tmp:
        frozen = Path(tmp) / 'source.dxf'
        frozen.write_bytes(raw)
        doc = ezdxf.readfile(frozen, errors='strict')
    audit = doc.audit()
    if audit.errors or audit.fixes:
        raise ValueError('DXF audit reported errors or repairs; source not accepted')
    header = _planar.explicit_insunits(raw)
    if doc.header.get('$INSUNITS') != header:
        raise ValueError('Decoded DXF INSUNITS disagrees with source header')
    evidence = None
    if header == 0:
        if unit_evidence is None:
            raise ValueError('Explicit unitless DXF INSUNITS requires external evidence')
        evidence = _planar.read_unit_evidence(unit_evidence, evidence_sha256, source_sha)
        unit = evidence['insunits']
    else:
        if header not in UNITS:
            raise ValueError('Unsupported explicit DXF INSUNITS')
        if unit_evidence is not None or evidence_sha256 is not None:
            raise ValueError('External unit evidence cannot override explicit nonzero DXF INSUNITS')
        unit = header
    if (projection is None) != (projection_sha256 is None):
        raise ValueError('Projection path and independent SHA256 must be provided together')
    plane = read_projection(projection, projection_sha256, source_sha, evidence_sha256) if projection else None
    if plane:
        origin, u, v = (Vec3(plane[k]) for k in ('originMetres', 'uAxis', 'vAxis'))
        normal = u.cross(v).normalize()

    factor = UNITS[unit]
    records, omissions, paths = [], [], set()
    visited = points = 0

    def identity(e, parent):
        nonlocal visited
        visited += 1
        if visited > MAX_RECORDS:
            raise ValueError('Expanded entity budget exceeded')
        handle = e.dxf.handle
        if not handle or not isinstance(handle, str) or not re.fullmatch('[0-9A-Fa-f]+', handle):
            raise ValueError('Missing or invalid source handle')
        key = (*parent, handle.upper())
        if key in paths:
            raise ValueError('Duplicate expanded source handle path')
        paths.add(key)
        return key

    def finite(value, label):
        if isinstance(value, Vec3):
            valid = all(math.isfinite(n) for n in value)
        elif isinstance(value, (float, int)):
            valid = math.isfinite(value)
        else:
            return
        if not valid:
            raise Rejected('non-finite DXF field: ' + label)

    def check_fields(e):
        for name, value in e.dxfattribs().items():
            finite(value, name)

    def point(p, transforms):
        nonlocal points
        points += 1
        if points > MAX_POINTS:
            raise ValueError('Expanded coordinate budget exceeded')
        p = Vec3(p)
        if any(not math.isfinite(x) for x in p):
            raise Rejected('non-finite source coordinates')
        for transform in reversed(transforms):
            p = transform.transform(p)
            if any(not math.isfinite(x) for x in p):
                raise Rejected('non-finite transformed coordinates')
        xyz = [float(x) * factor for x in p]
        if any(not math.isfinite(x) or abs(x) > MAX_COORD for x in xyz):
            raise Rejected('world coordinates outside supported metric range')
        return xyz

    def projected(p):
        delta = Vec3(p) - origin
        q = [delta.dot(u), delta.dot(v), delta.dot(normal)]
        if any(not math.isfinite(x) or abs(x) > 4 * MAX_COORD for x in q):
            raise Rejected('projection outside supported metric range')
        return {'uvMetres': q[:2], 'signedDistanceMetres': q[2]}

    def emit(base, data):
        if plane:
            projection_data = {}
            for key in ('pointsMetres', 'anchorMetres', 'insertMetres'):
                if key in data:
                    projection_data[key] = ([projected(p) for p in data[key]] if key == 'pointsMetres'
                                            else projected(data[key]))
            data['projection'] = projection_data
        records.append({**base, **data})

    def walk(entities, transforms=(), parent=(), inherited='0', definitions=(), parent_hidden=False):
        if len(parent) > MAX_DEPTH:
            raise ValueError('Block nesting limit exceeded')
        for e in entities:
            key = identity(e, parent)
            d, kind = e.dxf, e.dxftype()
            layer = inherited if d.layer == '0' else d.layer
            base = {'handlePath': list(key), 'sourceLayer': d.layer, 'effectiveLayer': layer, 'type': kind}
            layer_entry = doc.layers.get(layer) if layer in doc.layers else None
            hidden = (parent_hidden or bool(d.get('invisible', 0)) or layer_entry is None
                      or layer_entry.is_off() or layer_entry.is_frozen())
            if hidden:
                base['hiddenOrUnresolvedDisplay'] = True
            # INSERT children are traversed only after validating the entire parent
            # placement; recursive/budget/identity errors must propagate globally.
            if kind == 'INSERT' and d.name.casefold() in definitions:
                raise ValueError('Recursive block reference')
            children = None
            try:
                check_fields(e)
                # Only straight lightweight polylines gain the explicit -Z OCS case.
                # Other entity types and tilted extrusion remain outside this reviewed subset.
                allowed_extrusion = ((0, 0, 1), (0, 0, -1)) if kind == 'LWPOLYLINE' else ((0, 0, 1),)
                if ((d.is_supported('extrusion') and tuple(d.extrusion) not in allowed_extrusion) or
                        (d.is_supported('thickness') and d.thickness != 0)):
                    raise Rejected('non-default extrusion or thickness')
                if kind == 'INSERT':
                    clip_reason = _planar.unsupported_insert_clip(e)
                    if clip_reason:
                        raise Rejected(clip_reason)
                    block = e.block()
                    if (block is None or block.block.dxf.flags & 28 or e.mcount != 1 or
                            block.block_record.dxf.units not in (0, unit)):
                        raise Rejected('external/missing/array/mixed-unit block')
                    scales = [d.xscale, d.yscale, d.zscale]
                    if any(not math.isfinite(x) or not 1e-9 <= abs(x) <= 1e9 for x in scales):
                        raise Rejected('invalid block scale')
                    check_fields(block.block)
                    point(block.block.dxf.base_point, ())
                    matrix = e.matrix44()
                    if any(not math.isfinite(x) for x in matrix):
                        raise Rejected('non-finite block transform')
                    emit(base, {'blockName': d.name, 'insertMetres': point(d.insert, transforms),
                                'scale': scales, 'rotationDegrees': d.rotation,
                                'blockInsunits': block.block_record.dxf.units})
                    children = (block, matrix)
                elif kind == 'LINE':
                    emit(base, {'pointsMetres': [point(d.start, transforms), point(d.end, transforms)]})
                elif kind == 'ARC' and include_swing_arcs:
                    # Original center and angular samples through existing
                    # instance transforms and projection; never straight edges.
                    radius = d.radius
                    sweep = (d.end_angle - d.start_angle) % 360
                    if not 0 < radius or not 0 < sweep <= 180:
                        raise Rejected('unsupported swing arc')
                    samples = [e.ocs().to_wcs(d.center), e.start_point,
                               next(e.vertices([d.start_angle + sweep / 2])), e.end_point]
                    emit(base, {'pointsMetres': [point(p, transforms) for p in samples],
                                'arcSweepDegrees': sweep})
                elif kind == 'LWPOLYLINE':
                    if len(e) < 2:
                        raise Rejected('polyline has fewer than two vertices')
                    if len(e) + points > MAX_POINTS:
                        raise ValueError('Expanded coordinate budget exceeded')
                    if d.const_width != 0:
                        raise Rejected('wide lightweight polyline')
                    vertices = []
                    for x, y, s, t, b in e.get_points('xyseb'):
                        if any(not math.isfinite(n) for n in (x, y, s, t, b)):
                            raise Rejected('non-finite lightweight polyline field')
                        if s or t or b:
                            raise Rejected('curved or wide lightweight polyline')
                        # Native vertices are OCS, not block/world coordinates. Convert before
                        # composing the containing INSERT transforms; preserve native segment order.
                        vertices.append(point(e.ocs().to_wcs(Vec3(x, y, d.elevation)), transforms))
                    emit(base, {'closed': bool(e.closed), 'pointsMetres': vertices})
                elif kind == 'POLYLINE':
                    if not e.is_3d_polyline or d.flags not in (8, 9):
                        raise Rejected('not a straight 3D polyline')
                    if len(e.vertices) < 2:
                        raise Rejected('polyline has fewer than two vertices')
                    if len(e.vertices) + points > MAX_POINTS:
                        raise ValueError('Expanded coordinate budget exceeded')
                    vertices, handles = [], []
                    for vertex in e.vertices:
                        vertex_path = identity(vertex, key)
                        handles.append(vertex_path[-1])
                        check_fields(vertex)
                        if (vertex.dxf.flags != 32 or vertex.dxf.bulge != 0 or
                                vertex.dxf.start_width != 0 or vertex.dxf.end_width != 0):
                            raise Rejected('unsupported 3D polyline vertex')
                        vertices.append(point(vertex.dxf.location, transforms))
                    emit(base, {'closed': bool(e.is_closed), 'vertexHandles': handles, 'pointsMetres': vertices})
                elif kind == 'TEXT':
                    if not ((d.halign in (0,1,2) and d.valign in (0,1,2,3)) or
                            (d.halign == 4 and d.valign == 0)):
                        raise Rejected('unsupported text alignment')
                    alignment, anchor, end = e.get_placement()
                    if end is not None or (alignment.name != 'LEFT' and not d.hasattr('align_point')):
                        raise Rejected('text placement requires an explicit single alignment point')
                    emit(base, {'text': d.text, 'alignment': alignment.name,
                                'anchorMetres': point(anchor, transforms)})
                elif kind == 'MTEXT':
                    # Only the exact plain, single-line source string and insertion anchor.
                    # Do not flatten formatting, fields, paragraphs or columns into evidence.
                    text = e.text
                    if (not isinstance(text, str) or not text.strip() or len(text) > 2000
                            or any(c in text for c in ('\\', '{', '}', '%', '\r', '\n', '\t'))
                            or any(ord(c) < 32 for c in text) or e.has_columns
                            or d.attachment_point not in range(1, 10)):
                        raise Rejected('unsupported MTEXT formatting, fields, columns or anchor')
                    emit(base, {'text': text, 'attachmentPoint': d.attachment_point,
                                'anchorMetres': point(d.insert, transforms)})
                elif kind in ('ATTRIB', 'ATTDEF'):
                    if e.has_embedded_mtext_entity or d.halign != 0 or d.valign != 0:
                        raise Rejected('multiline or non-baseline attribute')
                    data = {'tag': d.tag, 'anchorMetres': point(d.insert, transforms), 'flags': d.flags}
                    if kind == 'ATTRIB':
                        data.update(text=d.text, invisible=bool(d.flags & 1))
                    else:
                        data['defaultText'] = d.text
                    emit(base, data)
                else:
                    raise Rejected('unsupported entity')
            except Rejected as exc:
                omissions.append({**base, 'reason': str(exc), 'subtreeNotInspected': kind in ('INSERT', 'POLYLINE')})
                continue
            if children is not None:
                block, matrix = children
                # Attributes belong to the parent frame of INSERT, not its definition.
                walk(e.attribs, transforms, key, layer, definitions, hidden)
                walk(block, (*transforms, matrix), key, layer, (*definitions, d.name.casefold()), hidden)

    walk(doc.modelspace())
    return {'sourceSHA256': source_sha, 'sourceBytes': len(raw),
            'loadedDxfVersion': doc.loaded_dxfversion, 'dxfVersion': doc.dxfversion,
            'insunits': header, 'effectiveInsunits': unit, 'metresPerUnit': factor,
            'unitEvidence': evidence, 'unitEvidenceSHA256': evidence_sha256,
            'projectionEvidence': plane, 'projectionEvidenceSHA256': projection_sha256,
            'projectionCoordinateBasis': 'source-local metric world coordinates, not the planar unit-evidence frame',
            'scope': 'modelspace finite 3D straight geometry, single-point TEXT, plain MTEXT and baseline attribute anchors; no full semantic or intake acceptance',
            'records': records, 'omissions': omissions, 'visitedEntities': visited, 'examinedPoints': points,
            'geometryEntitiesSupported': bool(records) and not omissions,
            'candidateOnly': True, 'intakeReady': False, 'allVisitedEntitiesSupported': False,
            'engineeringApproved': False}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('--unit-evidence', type=Path)
    parser.add_argument('--evidence-sha256')
    parser.add_argument('--projection', type=Path)
    parser.add_argument('--projection-sha256')
    args = parser.parse_args()
    result = inspect(args.source, args.unit_evidence, args.evidence_sha256, args.projection, args.projection_sha256)
    print(json.dumps(result, ensure_ascii=True, allow_nan=False, indent=2))
    return 2  # Diagnostic output is never formal intake success.


if __name__ == '__main__':
    raise SystemExit(main())
