"""Bind explicit multi-floor CAD area annotations to source-bound room candidates.

This is a diagnostic receiving step, not semantic inference or BIM approval.
Only selected TEXT/ATTRIB anchors and plain MTEXT area anchors are supported.
"""
import argparse
from decimal import Decimal
import hashlib
import importlib.util
import json
import math
from pathlib import Path
import re

from shapely.geometry import LineString, Polygon, box, mapping

_spec = importlib.util.spec_from_file_location('room_labels', Path(__file__).with_name('dxf-room-label-review.py'))
_labels = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_labels)
_boundary = _labels._boundary
TOL = _boundary.TOL
AREA = re.compile(r'([0-9]{1,9}(?:\.[0-9]{1,6})?)\s*(?:m²|m2|㎡)', re.ASCII)


def literal_area(text):
    match = AREA.fullmatch(text.strip()) if isinstance(text, str) else None
    if not match:
        raise ValueError('Unsupported literal square-metre annotation')
    value = Decimal(match[1])
    if value <= 0:
        raise ValueError('Nonpositive area annotation')
    return value, Decimal(5).scaleb(value.as_tuple().exponent - 1)


def fields(value, keys):
    if not isinstance(value, dict) or set(value) != set(keys.split()):
        raise ValueError('Invalid room-area manifest fields')


def identifier(value):
    if not isinstance(value, str) or not re.fullmatch(r'[A-Za-z0-9_.-]{1,80}', value):
        raise ValueError('Invalid explicit identifier')
    return value


def rectangle(value):
    if not isinstance(value, list) or len(value) != 4 or any(type(x) not in (int, float) or not math.isfinite(x) for x in value) or not (value[0] < value[2] and value[1] < value[3]):
        raise ValueError('Invalid plan-region rectangle in projected metres')
    return box(*value)


def file_ref(root, ref):
    fields(ref, 'file sha256')
    if not isinstance(ref['file'], str) or not re.fullmatch(r'[A-Za-z0-9_.-]+\.json', ref['file']):
        raise ValueError('Sidecar must be a local JSON filename')
    path = (root / ref['file']).resolve()
    if path.parent != root:
        raise ValueError('Sidecar outside manifest directory')
    return path, ref['sha256']


def adjacency(a, b, first, second, overlap):
    """Exact projected contact, with source-edge witnesses; never infer a wall or door."""
    if overlap > 0:
        return None
    contact = a.boundary.intersection(b.boundary)
    if contact.is_empty:
        return None
    outer = a.exterior.intersection(b.exterior)
    shared = outer.length
    hole = max(0., contact.length - shared)
    def witnesses(row):
        result = []
        for index, ring in enumerate(row['boundary']['rings']):
            for edge in ring['edges']:
                line = LineString(edge['candidateEndpoints'])
                part = line.intersection(contact)
                if not part.is_empty:
                    result.append({'ringIndex': index, 'handlePath': edge['handlePath'],
                                   'segmentIndex': edge['segmentIndex'],
                                   'nativeSegmentInterval': edge.get('nativeSegmentInterval', [0, 1]),
                                   'contactLengthM': part.length})
        return result
    return {'kind': 'outer-edge-contact' if shared > TOL else 'hole-edge-contact' if hole > TOL else 'point-or-subtolerance-contact',
            'outerContactLengthM': shared, 'holeContactLengthM': hole,
            'contactGeometryUVMetres': mapping(contact),
            'roomIds': [first['roomId'], second['roomId']], 'levelId': first['levelId'],
            'frameId': first['frameId'], 'projectionEvidenceSHA256': first['projectionEvidenceSHA256'],
            'boundarySelectionSHA256s': [first['boundarySelectionSHA256'], second['boundarySelectionSHA256']],
            'sourceEdges': [witnesses(first), witnesses(second)], 'physicalConnectivityConfirmed': False}


def clipped_source_edges(region, row):
    result = []
    for ri, ring in enumerate(row['boundary']['rings']):
        for edge in ring['edges']:
            part = LineString(edge['candidateEndpoints']).intersection(region)
            if not part.is_empty:
                result.append({'ringIndex': ri, 'handlePath': edge['handlePath'],
                               'segmentIndex': edge['segmentIndex'],
                               'nativeSegmentInterval': edge.get('nativeSegmentInterval', [0, 1]),
                               'witnessGeometryUVMetres': mapping(part),
                               'witnessLengthM': part.length})
    return result


def overlap_witness(region, first, second, conflict_id):
    """Localize positive-area conflicts without assigning physical connectivity.

    Clip each source-bound ring edge to the actual intersection (including holes).
    Native segment intervals identify the original selected edge, not a new cut.
    """
    return {'conflictId': conflict_id, 'levelId': first['levelId'], 'frameId': first['frameId'],
            'roomIds': [first['roomId'], second['roomId']],
            'projectionEvidenceSHA256': first['projectionEvidenceSHA256'],
            'boundarySelectionSHA256s': [first['boundarySelectionSHA256'], second['boundarySelectionSHA256']],
            'areaM2': region.area, 'boundsUVMetres': list(region.bounds),
            'overlapGeometryUVMetres': mapping(region),
            'sourceEdges': [clipped_source_edges(region, first), clipped_source_edges(region, second)],
            'physicalConnectivityConfirmed': False}


def region_witness(region, limit, row, kind, excluded_index=None):
    """Report the actual region, including zero-area contact, not a repair proposal."""
    return {'kind': kind, 'excludedRegionIndex': excluded_index,
            'boundarySelectionSHA256': row['boundarySelectionSHA256'],
            'projectionEvidenceSHA256': row['projectionEvidenceSHA256'],
            'limitBoundsUVMetres': list(limit.bounds), 'areaM2': region.area,
            'geometryUVMetres': mapping(region), 'sourceEdges': clipped_source_edges(region, row)}


def inspect(source, manifest, manifest_sha256, unit_evidence=None, evidence_sha256=None):
    manifest = Path(manifest)
    root = manifest.resolve().parent
    data = _boundary.read_sidecar(manifest, manifest_sha256, 'Room area manifest')
    fields(data, 'sourceSHA256 unitEvidenceSHA256 levels')
    if not isinstance(data['levels'], list) or not 1 <= len(data['levels']) <= 16:
        raise ValueError('Explicit 1-16 levels required')
    rows, shapes, level_ids, frames = [], {}, set(), set()
    used_labels, used_edges, identities = {}, {}, {}
    source_binding = (data['sourceSHA256'], data['unitEvidenceSHA256'])
    with Path(source).open('rb') as stream:
        raw = stream.read(_boundary._spatial.MAX_BYTES + 1)
    if not raw or len(raw) > _boundary._spatial.MAX_BYTES or hashlib.sha256(raw).hexdigest() != source_binding[0]:
        raise ValueError('Room manifest source SHA256 mismatch or size exceeded')
    for level in data['levels']:
        fields(level, 'levelId frameId projection planRegion excludedRegions rooms')
        lid, fid = identifier(level['levelId']), identifier(level['frameId'])
        if lid in level_ids or fid in frames:
            raise ValueError('Repeated level or projection frame')
        level_ids.add(lid); frames.add(fid)
        projection, psha = file_ref(root, level['projection'])
        plan = rectangle(level['planRegion'])
        if not isinstance(level['excludedRegions'], list) or len(level['excludedRegions']) > 32:
            raise ValueError('Invalid excluded inset regions')
        exclusions = [rectangle(r) for r in level['excludedRegions']]
        if not isinstance(level['rooms'], list) or not 1 <= len(level['rooms']) <= 32 or len(rows) + len(level['rooms']) > 128:
            raise ValueError('Room selection budget exceeded')
        room_ids = set()
        for room in level['rooms']:
            fields(room, 'roomId boundary areaPath namePath numberPath')
            rid = identifier(room['roomId'])
            if rid in room_ids:
                raise ValueError('Repeated candidate room identifier')
            room_ids.add(rid)
            boundary, bsha = file_ref(root, room['boundary'])
            row = {'levelId': lid, 'frameId': fid, 'roomId': rid, 'boundarySelectionSHA256': bsha,
                   'projectionEvidenceSHA256': psha, 'issues': [], 'labels': {}, 'regionConflicts': None}
            rows.append(row)
            idx = len(rows) - 1
            selected = {}
            for role in ('area', 'name', 'number'):
                path = room[role + 'Path']
                if not isinstance(path, list) or not 1 <= len(path) <= 33 or any(not isinstance(h, str) or not re.fullmatch('[0-9A-F]{1,32}', h) for h in path):
                    raise ValueError('Invalid canonical label instance path')
                selected[role] = path
                used_labels.setdefault(tuple(path), []).append(idx)
            # Preserve failed room selections without suppressing independent rooms.
            try:
                b, spatial = _boundary.inspect_with_spatial(source, boundary, bsha, projection, psha, unit_evidence, evidence_sha256)
            except ValueError as exc:
                # A binding error is a revision/identity failure, not a room-level geometry defect.
                if 'binding' in str(exc).lower() or 'sha256' in str(exc).lower():
                    raise
                row['issues'].append('boundary-rejected'); row['boundaryError'] = str(exc)
                # Re-read source evidence independently of the rejected ring. No area
                # or anchor membership can be assigned without an actual boundary.
                spatial = _boundary._spatial.inspect(source, unit_evidence, evidence_sha256, projection, psha)
                if (spatial['sourceSHA256'], spatial['unitEvidenceSHA256']) != source_binding or spatial['projectionEvidence']['frameId'] != fid or spatial['projectionEvidenceSHA256'] != psha:
                    raise ValueError('Room manifest source or frame binding mismatch')
                records = {tuple(e['handlePath']): e for e in spatial['records']}
                omissions = {tuple(e['handlePath']): e for e in spatial['omissions']}
                for role, path in selected.items():
                    key = tuple(path)
                    record = records.get(key)
                    issues = ['boundary-unavailable']
                    if record is None or record['type'] not in (('TEXT', 'ATTRIB', 'MTEXT') if role == 'area' else ('TEXT', 'ATTRIB')):
                        issues.append('missing-or-unsupported-label')
                    elif record.get('hiddenOrUnresolvedDisplay') or record.get('invisible'):
                        issues.append('hidden-or-unresolved-display')
                    row['labels'][role] = {'handlePath': path, 'sourceRecord': record if record is not None else omissions.get(key), 'issues': issues}
                    row['issues'].extend(role + ':' + issue for issue in issues)
                continue
            if (b['sourceSHA256'], b['unitEvidenceSHA256']) != source_binding or b['projectionEvidence']['frameId'] != fid:
                raise ValueError('Room manifest source or frame binding mismatch')
            row['boundary'] = b
            if b['projectionEvidence']['reviewState'] != 'confirmed':
                row['issues'].append('projection-not-confirmed')
            polygon = Polygon(b['profile'], b['holes'])
            if not polygon.is_valid or not math.isclose(polygon.area, b['netAreaM2'], rel_tol=1e-10, abs_tol=1e-10):
                row['issues'].append('independent-geometry-mismatch')
            else:
                shapes[idx] = polygon
                row['regionConflicts'] = []
            if not plan.covers(polygon):
                row['issues'].append('outside-selected-plan-region')
                if idx in shapes:
                    row['regionConflicts'].append(region_witness(polygon.difference(plan), plan, row, 'outside-selected-plan-region'))
            for exclusion_index, exclusion in enumerate(exclusions):
                if polygon.intersects(exclusion):
                    if 'excluded-local-inset-contact' not in row['issues']:
                        row['issues'].append('excluded-local-inset-contact')
                    if idx in shapes:
                        row['regionConflicts'].append(region_witness(polygon.intersection(exclusion), exclusion, row, 'excluded-local-inset-contact', exclusion_index))
            records = {tuple(e['handlePath']): e for e in spatial['records']}
            omissions = {tuple(e['handlePath']): e for e in spatial['omissions']}
            for ring in b['rings']:
                for edge in ring['edges']:
                    path = tuple(edge['handlePath'])
                    used_edges.setdefault((path, edge['segmentIndex']), set()).add(idx)
                    if records[path].get('hiddenOrUnresolvedDisplay') and 'hidden-or-unresolved-boundary' not in row['issues']:
                        row['issues'].append('hidden-or-unresolved-boundary')
            for role, path in selected.items():
                key = tuple(path)
                record = records.get(key)
                label = {'handlePath': path, 'sourceRecord': record if record is not None else omissions.get(key), 'issues': []}
                row['labels'][role] = label
                if record is None or record['type'] not in (('TEXT', 'ATTRIB', 'MTEXT') if role == 'area' else ('TEXT', 'ATTRIB')):
                    label['issues'].append('missing-or-unsupported-label')
                else:
                    status, distance = _labels.classify_anchor(record['projection']['anchorMetres'], b['profile'], b['holes'])
                    label.update(anchorStatus=status, planarBoundaryDistanceM=distance)
                    if status != 'strict-interior': label['issues'].append(status)
                    if record.get('hiddenOrUnresolvedDisplay') or record.get('invisible'):
                        label['issues'].append('hidden-or-unresolved-display')
                    text = record.get('text')
                    if not isinstance(text, str) or not text.strip(): label['issues'].append('empty-label')
                    elif role == 'area':
                        try:
                            value, half_step = literal_area(text)
                        except ValueError:
                            label['issues'].append('unsupported-area-annotation')
                        else:
                            actual = Decimal(str(b['netAreaM2']))
                            diff = actual - value
                            label.update(annotatedAreaM2=str(value), roundingHalfStepM2=str(half_step),
                                         geometryAreaM2=b['netAreaM2'], signedDifferenceM2=float(diff))
                            if abs(diff) > half_step + Decimal('0.000000001'):
                                label['issues'].append('area-mismatch')
                    if role != 'area' and not label['issues']:
                        identities.setdefault((lid, role, text.strip().casefold()), []).append(idx)
                row['issues'].extend(role + ':' + issue for issue in label['issues'])
    for indexes in used_edges.values():
        if len({rows[i]['levelId'] for i in indexes}) > 1:
            for i in indexes:
                if 'reused-cross-level-boundary' not in rows[i]['issues']:
                    rows[i]['issues'].append('reused-cross-level-boundary')
    for indexes in used_labels.values():
        if len(indexes) > 1:
            for i in set(indexes): rows[i]['issues'].append('reused-label-instance')
    for (_, role, _), indexes in identities.items():
        if len(indexes) > 1:
            for i in indexes: rows[i]['issues'].append('duplicate-same-level-' + role)
    room_contacts, overlap_conflicts = [], []
    for i, a in shapes.items():
        for j, b in shapes.items():
            if i >= j or rows[i]['levelId'] != rows[j]['levelId']: continue
            region = a.intersection(b)
            overlap = region.area
            candidate_contact = adjacency(a, b, rows[i], rows[j], overlap)
            if candidate_contact is not None:
                room_contacts.append(candidate_contact)
            if overlap > TOL * TOL:
                conflict = overlap_witness(region, rows[i], rows[j], f'overlap-{i+1}-{j+1}')
                overlap_conflicts.append(conflict)
                for k, other in ((i,j),(j,i)):
                    rows[k]['issues'].append('overlapping-room-candidate')
                    rows[k].setdefault('overlaps', []).append({'roomId': rows[other]['roomId'], 'areaM2': overlap,
                                                               'conflictId': conflict['conflictId']})
    for row in rows:
        row['selectedEvidenceConsistent'] = not row['issues']
        row.update(candidateOnly=True, intakeReady=False, engineeringApproved=False)
    return {'sourceSHA256': source_binding[0], 'unitEvidenceSHA256': source_binding[1],
            'manifestSHA256': manifest_sha256, 'rooms': rows, 'roomContacts': room_contacts,
            'roomOverlapConflicts': overlap_conflicts,
            'consistentRoomCount': sum(r['selectedEvidenceConsistent'] for r in rows),
            'candidateOnly': True, 'reviewStatus': 'pending', 'intakeReady': False, 'engineeringApproved': False,
            'scope': 'explicit selected main-plan regions, single-point TEXT/ATTRIB, plain MTEXT area anchors and literal m2; no inferred floor, text glyph extent, room use, or BIM approval'}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('--manifest', required=True, type=Path)
    parser.add_argument('--manifest-sha256', required=True)
    parser.add_argument('--unit-evidence', type=Path)
    parser.add_argument('--evidence-sha256')
    args = parser.parse_args()
    print(json.dumps(inspect(args.source, args.manifest, args.manifest_sha256, args.unit_evidence, args.evidence_sha256), allow_nan=False, ensure_ascii=True, indent=2))
    return 2


if __name__ == '__main__':
    raise SystemExit(main())
