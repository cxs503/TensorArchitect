"""Review explicitly selected DXF room labels against a source-bound planar boundary.

Only anchor positions are checked, not glyph outlines, text meanings or room usage.
All output remains a diagnostic candidate; it cannot authorize BIM intake.
"""
import argparse
import importlib.util
import json
from pathlib import Path
import re

_spec = importlib.util.spec_from_file_location('boundary', Path(__file__).with_name('dxf-boundary-candidates.py'))
_boundary = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_boundary)
TOL = _boundary.TOL
ROLES = {'room-name', 'room-number', 'room-use'}


def read_labels(path, digest):
    s = _boundary.read_sidecar(path, digest, 'Label selection')
    keys = {'sourceSHA256', 'unitEvidenceSHA256', 'projectionEvidenceSHA256',
            'boundarySelectionSHA256', 'selectionSource', 'labels'}
    if not isinstance(s, dict) or set(s) != keys:
        raise ValueError('Invalid label selection fields')

    def reference(v):
        return isinstance(v, str) and bool(v.strip()) and len(v) <= 2000

    if not reference(s['selectionSource']) or not isinstance(s['labels'], list) or not 1 <= len(s['labels']) <= 64:
        raise ValueError('Explicit label selection source and 1-64 labels required')
    seen = set()
    for row in s['labels']:
        if not isinstance(row, dict) or set(row) != {'handlePath', 'role', 'reference'}:
            raise ValueError('Invalid label fields')
        p = row['handlePath']
        if not isinstance(p, list) or not 1 <= len(p) <= 33 or any(
                not isinstance(h, str) or not re.fullmatch('[0-9A-F]{1,32}', h) for h in p):
            raise ValueError('Invalid label instance path')
        if tuple(p) in seen:
            raise ValueError('Duplicate selected label path')
        seen.add(tuple(p))
        if not isinstance(row['role'], str) or row['role'] not in ROLES or not reference(row['reference']):
            raise ValueError('Explicit supported label role and reference required')
    return s


def classify_anchor(anchor, outer, holes):
    p = anchor['uvMetres']
    rings = [outer, *holes]
    clearance = min(_boundary.point_segment(p, a, b) for ring in rings for a, b in _boundary.sides(ring))
    if abs(anchor['signedDistanceMetres']) > TOL:
        status = 'off-plane'
    elif clearance <= TOL:
        status = 'boundary-contact'
    elif not _boundary.inside(p, outer):
        status = 'outside'
    elif any(_boundary.inside(p, h) for h in holes):
        status = 'inside-hole'
    else:
        status = 'strict-interior'
    return status, clearance


def inspect(source, boundary_selection, boundary_sha256, projection, projection_sha256,
            labels, labels_sha256, unit_evidence=None, evidence_sha256=None):
    s = read_labels(labels, labels_sha256)
    b, spatial = _boundary.inspect_with_spatial(source, boundary_selection, boundary_sha256,
                                                projection, projection_sha256, unit_evidence, evidence_sha256)
    for k in ('sourceSHA256', 'unitEvidenceSHA256', 'projectionEvidenceSHA256'):
        if s[k] != b[k]:
            raise ValueError('Label selection binding mismatch: ' + k)
    if s['boundarySelectionSHA256'] != b['selectionSHA256']:
        raise ValueError('Label selection binding mismatch: boundarySelectionSHA256')
    records = {tuple(e['handlePath']): e for e in spatial['records']}
    omitted = {tuple(e['handlePath']): e for e in spatial['omissions']}
    boundary_paths = {tuple(e['handlePath']) for ring in b['rings'] for e in ring['edges']}
    hidden_boundaries = [list(p) for p in sorted(boundary_paths) if records[p].get('hiddenOrUnresolvedDisplay')]
    selected = {tuple(row['handlePath']) for row in s['labels']}
    role_counts = {role: sum(row['role'] == role for row in s['labels']) for role in sorted(ROLES)}
    rows = []
    for row in s['labels']:
        path = tuple(row['handlePath'])
        e = records.get(path)
        out = {**row, 'issues': []}
        if e is None or e['type'] not in ('TEXT', 'ATTRIB'):
            out['issues'].append('missing-or-unsupported-label')
            out['sourceRecord'] = e if e is not None else omitted.get(path)
        else:
            # Preserve exact original string/tag/anchor and visibility; do not normalize
            # CAD escapes, infer semantics, or resolve text style/font extents.
            out['sourceRecord'] = e
            anchor = e['projection']['anchorMetres']
            status, clearance = classify_anchor(anchor, b['profile'], b['holes'])
            out['anchorStatus'] = status
            out['planarBoundaryDistanceM'] = clearance
            if status != 'strict-interior':
                out['issues'].append(status)
            if e.get('hiddenOrUnresolvedDisplay') or e.get('invisible'):
                out['issues'].append('hidden-or-unresolved-display')
            if not isinstance(e.get('text'), str) or not e['text'].strip():
                out['issues'].append('empty-label')
        if role_counts[row['role']] > 1:
            out['issues'].append('multiple-selected-labels-for-role')
        if hidden_boundaries:
            out['issues'].append('hidden-or-unresolved-boundary')
        out['candidateAnchorAndRoleSelectionConsistent'] = not out['issues']
        rows.append(out)
    unselected = [e for p, e in records.items() if p not in selected and e['type'] in ('TEXT', 'ATTRIB', 'ATTDEF')]
    return {'sourceSHA256': b['sourceSHA256'], 'unitEvidenceSHA256': b['unitEvidenceSHA256'],
            'projectionEvidenceSHA256': b['projectionEvidenceSHA256'], 'boundarySelectionSHA256': b['selectionSHA256'],
            'labelSelectionSHA256': labels_sha256, 'selectionSource': s['selectionSource'],
            'boundary': b, 'hiddenBoundaryPaths': hidden_boundaries, 'labels': rows,
            'unselectedLabelRecords': unselected, 'sourceOmissions': spatial['omissions'],
            'roleSelectionCounts': role_counts, 'toleranceM': TOL,
            'selectedAnchorsAndRolesConsistent': all(r['candidateAnchorAndRoleSelectionConsistent'] for r in rows),
            'scope': 'explicit selected TEXT/ATTRIB single-point anchors only; no glyph extents, semantic inference or whole-plan coverage',
            'candidateOnly': True, 'reviewStatus': 'pending', 'intakeReady': False, 'engineeringApproved': False}


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('source', type=Path)
    for k in ('boundary-selection', 'projection', 'labels'):
        p.add_argument('--'+k, type=Path, required=True)
    for k in ('boundary-sha256', 'projection-sha256', 'labels-sha256'):
        p.add_argument('--'+k, required=True)
    p.add_argument('--unit-evidence', type=Path)
    p.add_argument('--evidence-sha256')
    a = p.parse_args()
    print(json.dumps(inspect(a.source, a.boundary_selection, a.boundary_sha256, a.projection,
                             a.projection_sha256, a.labels, a.labels_sha256, a.unit_evidence,
                             a.evidence_sha256), ensure_ascii=True, allow_nan=False, indent=2))
    return 2


if __name__ == '__main__':
    raise SystemExit(main())
