"""Prepare a pending floor footprint from one source-bound, explicitly selected DXF ring set."""
import argparse
import importlib.util
import json
import math
from pathlib import Path
import re

_spec = importlib.util.spec_from_file_location('boundary', Path(__file__).with_name('dxf-boundary-candidates.py'))
boundary = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(boundary)

AREA_FACTORS = {'m2': 1.0, 'cm2': 0.0001, 'mm2': 0.000001, 'ft2': 0.09290304}
UNIT_ALIASES = {'平方米': 'm2', '㎡': 'm2', '平方厘米': 'cm2', '平方毫米': 'mm2', '平方英尺': 'ft2'}
AREA_TEXT = re.compile(
    r'(?:(?:面积|area|a)\s*[:：=]\s*)?'
    r'(?P<value>[0-9]+(?:\.[0-9]+)?|\.[0-9]+)\s*'
    r'(?P<unit>(?:mm|cm|m|ft)(?:²|2)|平方米|平方厘米|平方毫米|平方英尺|㎡)?',
    re.IGNORECASE)
REVIEW_FIELDS = {
    'sourceSHA256', 'selectionSHA256', 'candidateId', 'sourceId', 'levelId', 'levelElevationM',
    'levelSource', 'labelPath', 'areaPath', 'areaUnit', 'areaUnitSource'
}


def bounded_text(value, limit):
    return (isinstance(value, str) and value.strip() and len(value.encode('utf-16-le')) <= 2 * limit
            and not any(ord(char) < 32 or ord(char) == 127 for char in value))


def read_review(path, digest, report):
    review = boundary.read_sidecar(path, digest, 'Review')
    if not isinstance(review, dict) or set(review) != REVIEW_FIELDS:
        raise ValueError('Invalid footprint review fields')
    for key in ('sourceSHA256', 'selectionSHA256'):
        if review[key] != report[key]:
            raise ValueError('Review binding mismatch: ' + key)
    for key in ('candidateId', 'sourceId', 'levelId'):
        if (not isinstance(review[key], str) or review[key] in ('constructor', 'prototype')
                or not re.fullmatch('[A-Za-z0-9][A-Za-z0-9_.:-]{0,99}', review[key])):
            raise ValueError('Explicit project identifier required: ' + key)
    elevation = review['levelElevationM']
    if type(elevation) not in (float, int) or abs(elevation) > 1e6 or not math.isfinite(elevation):
        raise ValueError('Explicit source-frame level elevation in metres required')
    if not bounded_text(review['levelSource'], 2000):
        raise ValueError('Explicit level/elevation mapping source required')
    for key in ('labelPath', 'areaPath'):
        value = review[key]
        if value is not None and (not isinstance(value, list) or not 1 <= len(value) <= 33
                or any(not isinstance(h, str) or not re.fullmatch('[0-9A-F]{1,32}', h) for h in value)):
            raise ValueError('Invalid annotation instance path: ' + key)
    if review['labelPath'] is not None and review['labelPath'] == review['areaPath']:
        raise ValueError('Room label and area annotation require distinct source instances')
    unit = review['areaUnit']
    if unit is not None and (not isinstance(unit, str) or unit not in AREA_FACTORS):
        raise ValueError('Unsupported declared area unit')
    if unit is None and review['areaUnitSource'] is not None:
        raise ValueError('Area unit evidence requires a matching area unit')
    if unit is not None and not bounded_text(review['areaUnitSource'], 2000):
        raise ValueError('Area unit evidence required when supplying an external unit')
    return review


def area_from_text(text, declared_unit):
    if not bounded_text(text, 200):
        raise ValueError('Area annotation must contain a single stated area')
    match = AREA_TEXT.fullmatch(text.strip())
    if not match:
        raise ValueError('Ambiguous or unsupported area annotation text')
    unit_text = match['unit']
    unit = None if unit_text is None else UNIT_ALIASES.get(unit_text, unit_text.lower().replace('²','2'))
    if unit and declared_unit and unit != declared_unit:
        raise ValueError('Printed and externally declared area units disagree')
    unit = unit or declared_unit
    if unit is None:
        raise ValueError('An explicit printed or evidenced area unit is required')
    area = float(match['value']) * AREA_FACTORS[unit]
    if not math.isfinite(area) or not 0 < area <= 1e8:
        raise ValueError('Area outside the sourceFootprint input range')
    return area


def anchor_inside(uv, rings):
    point = uv['uvMetres']
    if abs(uv['signedDistanceMetres']) > boundary.TOL:
        return False
    if any(boundary.point_segment(point,a,b) <= boundary.TOL for ring in rings for a,b in boundary.sides(ring)):
        return False
    return boundary.inside(point, rings[0]) and not any(boundary.inside(point, h) for h in rings[1:])


def prepare(source, selection, selection_sha256, projection, projection_sha256, review_path,
            review_sha256, unit_evidence=None, evidence_sha256=None):
    report, spatial = boundary.inspect_with_spatial(source, selection, selection_sha256, projection,
                                                    projection_sha256, unit_evidence, evidence_sha256)
    review = read_review(review_path, review_sha256, report)
    records = {tuple(e['handlePath']): e for e in spatial['records']}
    rings = [report['profile'], *report['holes']]
    plane = report['projectionEvidence']
    issues = []

    def observe(code, message):
        issues.append({'code': code, 'message': message})

    # All three vectors are in the source-local metric world frame. The planar
    # unit-evidence translation/rotation is a separately documented mapping.
    if max(abs(plane[axis][2]) for axis in ('uAxis', 'vAxis')) > 1e-10:
        observe('non-horizontal-plane', 'Projection is not horizontal in the source world frame.')
    if (abs(plane['originMetres'][2] - review['levelElevationM']) > boundary.TOL
            or any(abs(p[2] - review['levelElevationM']) > boundary.TOL for ring in report['rings']
                   for edge in ring['edges'] for p in edge['sourceWorldMetres'])):
        observe('level-elevation-mismatch', 'Declared level elevation differs from the source projection elevation.')
    if plane['reviewState'] != 'confirmed' or (report['unitEvidence'] and report['unitEvidence']['reviewState'] != 'confirmed'):
        observe('provisional-frame', 'Source projection or source units are provisional.')

    paths = list(dict.fromkeys(tuple(edge['handlePath']) for ring in report['rings'] for edge in ring['edges']))
    if any(records[path].get('hiddenOrUnresolvedDisplay') for path in paths):
        observe('boundary-display-unresolved', 'A selected source edge or its parent is hidden or its layer is unresolved.')
    if any(len(ring) > 100 for ring in rings):
        observe('ring-limit', 'A ring exceeds the 100-vertex sourceFootprint limit.')
    if any(math.dist(a,b) < 1e-7 for ring in rings for a,b in boundary.sides(ring)):
        observe('edge-limit', 'A boundary edge is shorter than the sourceFootprint minimum.')
    if any(abs(boundary.signed_area(ring)) < 1e-8 for ring in rings) or report['netAreaM2'] <= 1e-9:
        observe('area-limit', 'An area is below the sourceFootprint minimum.')
    for path in paths + [tuple(review[key]) for key in ('labelPath','areaPath') if review[key] is not None]:
        if len('/'.join(path)) > 160:
            observe('handle-limit', 'Source instance path exceeds the sourceFootprint handle limit.')
            break

    annotations = {}
    for role, key in [('roomLabel','labelPath'), ('areaLabel','areaPath')]:
        path = review[key]
        record = records.get(tuple(path)) if path else None
        annotations[role] = record if record and record['type'] in ('TEXT','ATTRIB') else None
        if annotations[role] is None:
            observe(role + '-missing', 'Explicit TEXT or ATTRIB instance is absent or unsupported.')
            continue
        if record.get('hiddenOrUnresolvedDisplay') or record.get('invisible'):
            observe(role + '-hidden', 'Source annotation or its parent is hidden or its layer is unresolved.')
        if (abs(record['anchorMetres'][2] - review['levelElevationM']) > boundary.TOL
                or not anchor_inside(record['projection']['anchorMetres'], rings)):
            observe(role + '-outside', 'Annotation anchor is off plane, on the boundary, in a hole or outside the footprint.')

    name = annotations['roomLabel']['text'] if annotations['roomLabel'] else None
    if name is not None and (not bounded_text(name, 200) or '%<' in name or '\\U+' in name or '%%' in name):
        observe('label-content', 'Room label has unsupported unresolved formatting or exceeds the task input limit.')

    area = None
    if annotations['areaLabel']:
        try:
            area = area_from_text(annotations['areaLabel']['text'], review['areaUnit'])
        except ValueError as exc:
            observe('area-annotation-invalid', str(exc))
        if area is not None and abs(report['netAreaM2'] - area) > max(0.05, 0.005 * area):
            observe('area-mismatch', 'Measured net area and source annotation differ beyond the schedule screening threshold.')

    task_input = None
    if not issues:
        footprint = {
            'id': review['candidateId'], 'name': name.strip(), 'levelId': review['levelId'],
            'sourceId': review['sourceId'], 'sourceSHA256': report['sourceSHA256'],
            'profile': report['profile'], 'holes': report['holes'],
            'boundaryHandles': ['/'.join(path) for path in paths],
            'labelHandles': ['/'.join(review['labelPath'])], 'annotationHandle': '/'.join(review['areaPath']),
            'annotationAreaM2': area, 'reviewStatus': 'pending'
        }
        task_input = {'basis': {'source': review['levelSource']}, 'units': 'm', 'project': None,
                      'roomData': [], 'openingData': [], 'sourceFootprint': footprint}
    return {
        'format': 'tensorarchitect-dxf-footprint-review', 'schemaVersion': 1,
        'sourceId': review['sourceId'], 'sourceSHA256': report['sourceSHA256'],
        'selectionSHA256': selection_sha256, 'projectionEvidenceSHA256': projection_sha256,
        'unitEvidenceSHA256': evidence_sha256, 'reviewEvidenceSHA256': review_sha256,
        'boundary': report, 'reviewEvidence': review, 'annotations': annotations, 'issues': issues,
        'taskInput': task_input, 'reviewStatus': 'pending', 'engineeringApproved': False
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    for name in ('selection', 'projection', 'review'):
        parser.add_argument('--' + name, type=Path, required=True)
        parser.add_argument('--' + name + '-sha256', required=True)
    parser.add_argument('--unit-evidence', type=Path)
    parser.add_argument('--evidence-sha256')
    args = parser.parse_args()
    packet = prepare(args.source, args.selection, args.selection_sha256, args.projection,
                     args.projection_sha256, args.review, args.review_sha256,
                     args.unit_evidence, args.evidence_sha256)
    print(json.dumps(packet, ensure_ascii=False, allow_nan=False, indent=2))
    return 2  # A successful packet remains pending professional review.


if __name__ == '__main__':
    raise SystemExit(main())
