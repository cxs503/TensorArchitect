"""Review an explicit planar swing symbol against a recomputed finite wall gap."""
import argparse
import importlib.util
import json
import math
from pathlib import Path
import tempfile

import ezdxf


def load(name):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).with_name(name + '.py'))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


gaps = load('dxf-split-host-gap-review')
intake = load('dxf-instance-intake')
TOL = gaps.TOL


def visible(doc, entity, inherited='0'):
    d = entity.dxf
    layer = doc.layers.get(inherited if d.layer == '0' else d.layer)
    if d.get('invisible', 0) or layer.is_off() or layer.is_frozen() or (d.is_supported('thickness') and d.thickness != 0):
        raise ValueError('Hidden or thick symbol entity')


def distance_to_edge(point, edge):
    a, b = edge
    v = gaps.sub(b, a)
    t = max(0., min(1., gaps.dot(gaps.sub(point, a), v)/gaps.dot(v, v)))
    return math.dist(point, [x+t*y for x, y in zip(a, v)])


def review(doc, insert, arc, leaf, gap, closed_end, factor, unit):
    visible(doc, insert)
    d = insert.dxf
    block = insert.block()
    if (block is None or block.block.dxf.flags & 28 or insert.mcount != 1 or
            block.block_record.dxf.units not in (0, unit) or intake.unsupported_insert_clip(insert) or
            tuple(d.extrusion) != (0, 0, 1)):
        raise ValueError('Unsupported INSERT, clipping or block units')
    scales = [d.xscale, d.yscale, d.zscale]
    if (not all(math.isfinite(x) and abs(x) >= 1e-9 for x in scales) or
            not math.isfinite(d.rotation) or abs(abs(scales[0])-abs(scales[1])) > 1e-12*abs(scales[0])):
        raise ValueError('Unsupported nonuniform, degenerate or nonfinite scale')
    if abs(d.insert.z) > 1e-10 or abs(block.block.dxf.base_point.z) > 1e-10:
        raise ValueError('Nonplanar INSERT or block base')
    visible(doc, arc, d.layer)
    visible(doc, leaf, d.layer)
    if tuple(arc.dxf.extrusion) not in ((0, 0, 1), (0, 0, -1)):
        raise ValueError('Nonplanar ARC OCS')
    radius = arc.dxf.radius
    angles = [arc.dxf.start_angle, arc.dxf.end_angle]
    if not math.isfinite(radius) or radius <= 0 or not all(math.isfinite(x) for x in angles):
        raise ValueError('Invalid ARC radius or angles')
    sweep = (angles[1]-angles[0]) % 360
    if not 0 < sweep <= 180:
        raise ValueError('Unsupported swing sweep')
    transform = insert.matrix44()
    def point(p):
        if not all(math.isfinite(x) for x in p) or abs(p[2]*factor) > 1e-10:
            raise ValueError('Nonplanar or nonfinite definition coordinate')
        q = [float(x)*factor for x in transform.transform(p)]
        if not all(math.isfinite(x) and abs(x) <= 1e6 for x in q) or abs(q[2]) > 1e-10:
            raise ValueError('Nonplanar or unbounded transformed coordinate')
        return q
    hinge = point(arc.ocs().to_wcs(arc.dxf.center))
    ends = [point(arc.start_point), point(arc.end_point)]
    closed, opened = ends[closed_end], ends[1-closed_end]
    midpoint = point(next(arc.vertices([angles[0]+sweep/2])))
    if math.dist(closed, opened) <= TOL:
        raise ValueError('Degenerate swing endpoints')
    line = [point(leaf.dxf.start), point(leaf.dxf.end)]
    leaf_error = min(max(math.dist(line[0], hinge), math.dist(line[1], opened)),
                     max(math.dist(line[1], hinge), math.dist(line[0], opened)))
    p, q = gap['actualCenterlineEndpointsMetres']
    axis = gaps.sub(q, p)
    axis = [x/math.dist(p, q) for x in axis]
    width = gap['planWidthMetres']
    errors = []
    for i in (0, 1):
        u = axis if i == 0 else [-x for x in axis]
        expected = [x+width*y for x, y in zip(hinge, u)]
        errors.append(max(distance_to_edge(hinge, gap['endEdgeEndpointsMetres'][i]),
                          distance_to_edge(closed, gap['endEdgeEndpointsMetres'][1-i]),
                          math.dist(closed, expected), leaf_error,
                          abs(math.dist(hinge, opened)-width), abs(radius*abs(scales[0])*factor-width)))
    if sum(e <= TOL for e in errors) != 1:
        raise ValueError('Symbol does not uniquely match finite gap and swing leaf')
    return {'blockName': d.name, 'insertHandle': d.handle, 'arcHandlePath': [d.handle, arc.dxf.handle],
            'leafHandlePath': [d.handle, leaf.dxf.handle], 'blockBasePointSource': list(block.block.dxf.base_point),
            'insertPointSource': list(d.insert), 'scale': scales, 'rotationDegrees': d.rotation,
            'arcExtrusion': list(arc.dxf.extrusion), 'arcAnglesDegrees': angles, 'arcCenterOCSSource': list(arc.dxf.center),
            'radiusSource': radius, 'sweepDegrees': sweep, 'arcMidpointMetres': midpoint, 'hingeMetres': hinge, 'closedEndpointMetres': closed, 'openEndpointMetres': opened,
            'hingeHostIndex': errors.index(min(errors)), 'maximumFitResidualMetres': min(errors),
            'unselectedBlockHandles': [e.dxf.handle for e in block if e not in (arc, leaf)],
            'uninterpretedAttributeHandles': [e.dxf.handle for e in insert.attribs],
            'kindVerified': False, 'reviewRequired': True}


def inspect(source, source_sha, wall_selection, wall_sha, gap_selection, gap_sha, symbol_selection, symbol_sha,
            unit_evidence=None, evidence_sha256=None):
    report = gaps.inspect(source, source_sha, wall_selection, wall_sha, gap_selection, gap_sha, unit_evidence, evidence_sha256)
    s = json.loads(gaps.walls.checked_bytes(symbol_selection, symbol_sha, 65536), object_pairs_hook=gaps.walls.unique)
    if (not isinstance(s, dict) or set(s) != {'sourceSHA256', 'gapSelectionSHA256', 'selectionSource', 'symbols'} or
            s['sourceSHA256'] != source_sha or s['gapSelectionSHA256'] != gap_sha or
            not isinstance(s['selectionSource'], str) or not s['selectionSource'].strip() or len(s['selectionSource']) > 2000 or
            not isinstance(s['symbols'], list) or not 1 <= len(s['symbols']) <= 128):
        raise ValueError('Invalid or stale symbol selection')
    raw = gaps.walls.checked_bytes(source, source_sha, intake.MAX_BYTES)
    with tempfile.TemporaryDirectory() as tmp:
        frozen = Path(tmp)/'source.dxf'
        frozen.write_bytes(raw)
        doc = ezdxf.readfile(frozen, errors='strict')
    audit = doc.audit()
    if audit.errors or audit.fixes or doc.header.get('$INSUNITS') != report['insunits']:
        raise ValueError('DXF audit or unit mismatch')
    inserts = {e.dxf.handle: e for e in doc.modelspace() if e.dxftype() == 'INSERT'}
    used_gaps, used_inserts, rows = set(), set(), []
    for entry in s['symbols']:
        if not isinstance(entry, dict) or set(entry) != {'gapIndex', 'insertHandle', 'arcHandle', 'leafHandle', 'closedEnd'}:
            raise ValueError('Invalid symbol entry')
        i, h, a, l, c = (entry[k] for k in ('gapIndex', 'insertHandle', 'arcHandle', 'leafHandle', 'closedEnd'))
        if (type(i) is not int or not 0 <= i < len(report['records']) or i in used_gaps or
                type(c) is not int or c not in (0, 1) or any(not isinstance(x, str) for x in (h, a, l)) or
                h not in inserts or h in used_inserts):
            raise ValueError('Invalid, reused or unknown gap/instance selection')
        insert = inserts[h]
        block = insert.block()
        if block is None or len(block) > intake.MAX_RECORDS:
            raise ValueError('Missing or oversized symbol block')
        entities = {e.dxf.handle: e for e in block}
        if a not in entities or l not in entities or entities[a].dxftype() != 'ARC' or entities[l].dxftype() != 'LINE':
            raise ValueError('Selected ARC/LINE must be direct members of selected instance definition')
        gap = report['records'][i]
        if gap['declaredKind'] == 'window':
            raise ValueError('Conflicting declared window and swing symbol')
        rows.append({'gapIndex': i, 'gapEndEdgeLineHandles': gap['endEdgeLineHandles'], 'declaredKind': gap['declaredKind'],
                     **review(doc, insert, entities[a], entities[l], gap, c, report['metresPerUnit'], report['effectiveInsunits'])})
        used_gaps.add(i)
        used_inserts.add(h)
    return {**report, 'symbolSelectionSHA256': symbol_sha, 'symbolSelectionSource': s['selectionSource'],
            'symbolRecords': rows, 'unselectedInsertHandles': sorted(set(inserts)-used_inserts),
            'scope': 'explicit single-level planar circular swing symbols; no clearance, actual door, height, fire rating, opening cut, quantity or approval'}


if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('source', type=Path)
    p.add_argument('--source-sha256', required=True)
    for name in ('wall', 'gap', 'symbol'):
        p.add_argument('--'+name+'-selection', type=Path, required=True)
        p.add_argument('--'+name+'-selection-sha256', required=True)
    p.add_argument('--unit-evidence', type=Path)
    p.add_argument('--evidence-sha256')
    a = p.parse_args()
    print(json.dumps(inspect(a.source, a.source_sha256, a.wall_selection, a.wall_selection_sha256,
                             a.gap_selection, a.gap_selection_sha256, a.symbol_selection, a.symbol_selection_sha256,
                             a.unit_evidence, a.evidence_sha256), allow_nan=False, indent=2))
    raise SystemExit(2)
