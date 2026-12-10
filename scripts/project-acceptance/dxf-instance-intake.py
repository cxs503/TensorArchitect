"""Read bounded planar DXF source candidates; not native DWG/BIM approval."""
import argparse
import hashlib
import json
import math
from pathlib import Path
import tempfile

import ezdxf
from ezdxf.entities import Dictionary, SpatialFilter

UNITS = {1: .0254, 2: .3048, 4: .001, 5: .01, 6: 1.0}
MAX_BYTES = 32 * 1024 * 1024
MAX_RECORDS = 100_000


def unsupported_insert_clip(insert):
    """Return the reason to withhold this INSERT's entire subtree, if any."""
    if not insert.has_extension_dict:
        return None

    def entries(dictionary, name):
        return [dictionary.get(key) for key in dictionary.keys() if key.upper() == name]

    filters = entries(insert.get_extension_dict(), 'ACAD_FILTER')
    if not filters:
        return None
    if len(filters) != 1 or not isinstance(filters[0], Dictionary):
        return 'unresolved INSERT clipping filter dictionary'
    spatial = entries(filters[0], 'SPATIAL')
    if len(spatial) != 1 or not isinstance(spatial[0], SpatialFilter):
        return 'unresolved INSERT spatial clipping filter'
    enabled = spatial[0].dxf.get('is_clipping_enabled', 1)
    if enabled == 0:
        return None
    if enabled == 1:
        return 'enabled INSERT spatial clipping is not evaluated'
    return 'unknown INSERT spatial clipping state'


def explicit_insunits(raw):
    """Read actual header tags, not a library-synthesized default or duplicate."""
    from ezdxf.lldxf.tagger import ascii_tags_loader, binary_tags_loader
    from io import StringIO
    tags = iter(binary_tags_loader(raw, errors='strict') if raw.startswith(b'AutoCAD Binary DXF\r\n\x1a\x00')
                else ascii_tags_loader(StringIO(raw.decode('latin-1'), newline=None)))
    units = []
    for tag in tags:
        if tag == (0, 'SECTION') and next(tags, None) == (2, 'HEADER'):
            for item in tags:
                if item == (0, 'ENDSEC'):
                    break
                if item == (9, '$INSUNITS'):
                    value = next(tags, None)
                    if value is None or value.code != 70:
                        raise ValueError('Invalid explicit DXF INSUNITS tag')
                    units.append(int(value.value))
            break
    if len(units) != 1:
        raise ValueError('Missing or duplicate explicit DXF INSUNITS')
    return units[0]


def read_unit_evidence(path, expected_sha, source_sha):
    """Expected digest must come from a separately retained review record."""
    import re
    def digest(value):
        return isinstance(value, str) and re.fullmatch(r'[0-9a-f]{64}', value) is not None
    def unique(pairs):
        out = {}
        for key, value in pairs:
            if key in out:
                raise ValueError('Duplicate evidence JSON field')
            out[key] = value
        return out
    def exact(value, fields):
        if not isinstance(value, dict) or set(value) != set(fields):
            raise ValueError('Invalid evidence fields')
    def text(value):
        if not isinstance(value, str) or not value.strip() or len(value) > 2000:
            raise ValueError('Missing or invalid evidence reference')
    def number(value, bound):
        if type(value) not in (int, float) or abs(value) > bound or not math.isfinite(value):
            raise ValueError('Invalid coordinate evidence number')
    if not digest(expected_sha):
        raise ValueError('Independent expected evidence SHA256 required')
    with Path(path).open('rb') as stream:
        raw = stream.read(65537)
    if not raw or len(raw) > 65536 or hashlib.sha256(raw).hexdigest() != expected_sha:
        raise ValueError('Evidence SHA256 mismatch or size outside supported range')
    evidence = json.loads(raw.decode('utf-8', errors='strict'), object_pairs_hook=unique)
    exact(evidence, ('sourceSHA256', 'insunits', 'unitSource', 'reviewState', 'reviewReference', 'coordinateFrame'))
    if evidence['sourceSHA256'] != source_sha:
        raise ValueError('Evidence source SHA256 mismatch')
    if type(evidence['insunits']) is not int or evidence['insunits'] not in UNITS:
        raise ValueError('Unsupported evidence INSUNITS')
    text(evidence['unitSource'])
    text(evidence['reviewReference'])
    if evidence['reviewState'] not in ('confirmed', 'provisional', 'conflict'):
        raise ValueError('Invalid evidence review state')
    if evidence['reviewState'] == 'conflict':
        raise ValueError('Unit/coordinate evidence conflict')
    frame = evidence['coordinateFrame']
    exact(frame, ('frameId', 'source', 'offsetMetres', 'rotationDegrees'))
    text(frame['frameId'])
    text(frame['source'])
    offset = frame['offsetMetres']
    if not isinstance(offset, list) or len(offset) != 2:
        raise ValueError('Coordinate evidence requires a planar XY offset')
    for value in offset:
        number(value, 1e6)
    number(frame['rotationDegrees'], 360)
    return evidence


def inspect(path, unit_evidence=None, evidence_sha256=None):
    with Path(path).open('rb') as stream:
        raw = stream.read(MAX_BYTES + 1)
    if not raw or len(raw) > MAX_BYTES:
        raise ValueError('DXF size outside supported range')
    # Parse the exact hashed bytes, never a subsequently modified input file.
    with tempfile.TemporaryDirectory() as tmp:
        frozen = Path(tmp) / 'source.dxf'
        frozen.write_bytes(raw)
        doc = ezdxf.readfile(frozen, errors='strict')
    audit = doc.audit()
    if audit.errors or audit.fixes:
        raise ValueError('DXF audit reported errors or repairs; source not accepted')
    source_sha = hashlib.sha256(raw).hexdigest()
    header_unit = explicit_insunits(raw)
    if doc.header.get('$INSUNITS') != header_unit:
        raise ValueError('Decoded DXF INSUNITS disagrees with source header')
    evidence = None
    if header_unit == 0:
        if unit_evidence is None:
            raise ValueError('Explicit unitless DXF INSUNITS requires external evidence')
        evidence = read_unit_evidence(unit_evidence, evidence_sha256, source_sha)
        unit = evidence['insunits']
    else:
        if header_unit not in UNITS:
            raise ValueError('Unsupported explicit DXF INSUNITS')
        if unit_evidence is not None or evidence_sha256 is not None:
            raise ValueError('External unit evidence cannot override explicit nonzero DXF INSUNITS')
        unit = header_unit
    factor = UNITS[unit]
    records, omissions = [], []
    visited = 0

    def point(p, transforms):
        if not all(math.isfinite(v) for v in p) or p[2] != 0:
            raise ValueError('Only finite planar XY coordinates are supported')
        for transform in reversed(transforms):
            p = transform.transform(p)
        xyz = [float(v) * factor for v in p]
        if any(not math.isfinite(v) or abs(v) > 1e6 for v in xyz) or abs(xyz[2]) > 1e-10:
            raise ValueError('World coordinates outside supported planar range')
        return xyz

    def walk(entities, transforms=(), path=(), inherited='0', definitions=()):
        nonlocal visited
        if len(path) > 32:
            raise ValueError('Block nesting limit exceeded')
        for e in entities:
            visited += 1
            if visited > MAX_RECORDS:
                raise ValueError('Expanded entity budget exceeded')
            d = e.dxf
            if not d.handle:
                raise ValueError('Missing source handle')
            kind = e.dxftype()
            layer = inherited if d.layer == '0' else d.layer
            key = [*path, d.handle]
            base = {'handlePath': key, 'sourceLayer': d.layer, 'effectiveLayer': layer, 'type': kind}
            if (d.is_supported('extrusion') and tuple(d.extrusion) != (0, 0, 1)) or (d.is_supported('thickness') and d.thickness != 0):
                omissions.append({**base, 'reason': 'non-default extrusion or thickness'})
                continue
            if kind == 'INSERT':
                clip_reason = unsupported_insert_clip(e)
                if clip_reason:
                    omissions.append({**base, 'reason': clip_reason, 'subtreeNotInspected': True})
                    continue
                block = e.block()
                if (block is None or block.block.dxf.flags & 28 or e.mcount != 1
                        or block.block_record.dxf.units not in (0, unit)):
                    omissions.append({**base, 'reason': 'external/missing/array/mixed-unit block'})
                    continue
                name = d.name.casefold()
                if name in definitions:
                    raise ValueError('Recursive block reference')
                if (not all(math.isfinite(v) and abs(v) >= 1e-9 for v in (d.xscale, d.yscale, d.zscale))
                        or not math.isfinite(d.rotation)):
                    raise ValueError('Invalid block scale or rotation')
                origin = point(d.insert, transforms)
                point(block.block.dxf.base_point, ())
                records.append({**base, 'blockName': d.name, 'insertMetres': origin,
                                'scale': [d.xscale, d.yscale, d.zscale], 'rotationDegrees': d.rotation,
                                'blockInsunits': block.block_record.dxf.units})
                # ATTRIB geometry is in the INSERT's parent frame, not its definition frame.
                walk(e.attribs, transforms, tuple(key), layer, definitions)
                walk(block, (*transforms, e.matrix44()), tuple(key), layer, (*definitions, name))
            elif kind == 'LINE':
                records.append({**base, 'pointsMetres': [point(d.start, transforms), point(d.end, transforms)]})
            elif kind == 'LWPOLYLINE':
                vertices = list(e.get_points('xyseb'))
                if d.elevation != 0 or d.const_width != 0 or any(s or t or b for _, _, s, t, b in vertices):
                    omissions.append({**base, 'reason': 'curved, elevated or wide polyline'})
                    continue
                records.append({**base, 'closed': bool(e.closed), 'pointsMetres': [point((x, y, 0), transforms) for x, y, *_ in vertices]})
            elif kind == 'ATTRIB':
                if e.has_embedded_mtext_entity or d.halign != 0 or d.valign != 0:
                    omissions.append({**base, 'reason': 'multiline or non-baseline attribute'})
                    continue
                records.append({**base, 'tag': d.tag, 'text': d.text, 'invisible': bool(d.flags & 1), 'anchorMetres': point(d.insert, transforms)})
            elif kind == 'ATTDEF':
                if e.has_embedded_mtext_entity or d.halign != 0 or d.valign != 0:
                    omissions.append({**base, 'reason': 'multiline or non-baseline attribute definition'})
                    continue
                records.append({**base, 'tag': d.tag, 'defaultText': d.text, 'flags': d.flags,
                                'anchorMetres': point(d.insert, transforms)})
            else:
                omissions.append({**base, 'reason': 'unsupported entity'})

    walk(doc.modelspace())
    # Preserve original source-local metric positions. Only the explicitly
    # supplied frame gets additional mapped positions, never georeferencing.
    if evidence is not None:
        frame = evidence['coordinateFrame']
        theta = math.radians(frame['rotationDegrees'])
        c, s = math.cos(theta), math.sin(theta)
        tx, ty = frame['offsetMetres']
        def mapped(p):
            x, y, _ = p
            q = [c*x - s*y + tx, s*x + c*y + ty, 0.0]
            if any(not math.isfinite(v) or abs(v) > 1e6 for v in q):
                raise ValueError('Mapped coordinates outside supported planar range')
            return q
        for record in records:
            if 'pointsMetres' in record:
                record['framePointsMetres'] = [mapped(p) for p in record['pointsMetres']]
            for key in ('anchorMetres', 'insertMetres'):
                if key in record:
                    record['frame' + key[0].upper() + key[1:]] = mapped(record[key])
    supported = bool(records) and not omissions
    state = evidence['reviewState'] if evidence is not None else 'explicit-header'
    ready = supported and state != 'provisional'
    return {'sourceSHA256': source_sha, 'sourceBytes': len(raw),
            'loadedDxfVersion': doc.loaded_dxfversion, 'dxfVersion': doc.dxfversion, 'insunits': header_unit, 'effectiveInsunits': unit, 'metresPerUnit': factor,
            'unitEvidence': evidence, 'unitEvidenceSHA256': evidence_sha256,
            'unitEvidenceState': state, 'intakeReady': ready,
            'unitEvidenceTrust': 'caller-supplied review reference, not authenticated' if evidence is not None else None,
            'scope': 'modelspace planar source candidates; no paper space, style, text layout or BIM inference',
            'records': records, 'omissions': omissions, 'geometryEntitiesSupported': supported,
            # Keep the original pass flag conservative for legacy consumers.
            'allVisitedEntitiesSupported': ready,
            'engineeringApproved': False}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('--unit-evidence', type=Path)
    parser.add_argument('--evidence-sha256')
    args = parser.parse_args()
    result = inspect(args.source, args.unit_evidence, args.evidence_sha256)
    print(json.dumps(result, ensure_ascii=True, allow_nan=False, indent=2))
    return 0 if result['intakeReady'] else 2


if __name__ == '__main__':
    raise SystemExit(main())
