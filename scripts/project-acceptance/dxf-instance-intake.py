"""Read bounded planar DXF source candidates; not native DWG/BIM approval."""
import argparse
import hashlib
import json
import math
from pathlib import Path
import tempfile

import ezdxf

UNITS = {1: .0254, 2: .3048, 4: .001, 5: .01, 6: 1.0}
MAX_BYTES = 32 * 1024 * 1024
MAX_RECORDS = 100_000


def inspect(path):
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
    unit = doc.header.get('$INSUNITS', 0)
    if unit not in UNITS:
        raise ValueError('Missing or unsupported explicit DXF INSUNITS')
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
    return {'sourceSHA256': hashlib.sha256(raw).hexdigest(), 'sourceBytes': len(raw),
            'dxfVersion': doc.dxfversion, 'insunits': unit, 'metresPerUnit': factor,
            'scope': 'modelspace planar source candidates; no paper space, style, text layout or BIM inference',
            'records': records, 'omissions': omissions, 'allVisitedEntitiesSupported': bool(records) and not omissions,
            'engineeringApproved': False}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    args = parser.parse_args()
    result = inspect(args.source)
    print(json.dumps(result, ensure_ascii=True, allow_nan=False, indent=2))
    return 0 if result['allVisitedEntitiesSupported'] else 2


if __name__ == '__main__':
    raise SystemExit(main())
