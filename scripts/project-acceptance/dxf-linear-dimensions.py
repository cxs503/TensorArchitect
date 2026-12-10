"""Inspect explicit modelspace XY linear DIMENSION geometry, never displayed values."""
import argparse
import hashlib
import importlib.util
import json
import math
from io import StringIO
from pathlib import Path
import tempfile

import ezdxf
from ezdxf.lldxf.tagger import ascii_tags_loader, binary_tags_loader

UNITS = {1: .0254, 2: .3048, 4: .001, 5: .01, 6: 1.0}
MAX_BYTES = 32 * 1024 * 1024
MAX_ENTITIES = 100_000


def header_unit(raw):
    # Strictly read the actual header, independently of library defaults.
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
                        raise ValueError('Invalid explicit INSUNITS')
                    units.append(int(value.value))
            break
    if len(units) != 1 or units[0] not in UNITS:
        raise ValueError('Exactly one supported nonzero INSUNITS required')
    return units[0]


def inspect(path, expected_sha, unit_evidence=None, evidence_sha256=None):
    with Path(path).open('rb') as stream:
        raw = stream.read(MAX_BYTES + 1)
    digest = hashlib.sha256(raw).hexdigest()
    if not raw or len(raw) > MAX_BYTES or digest != expected_sha:
        raise ValueError('Source SHA256 mismatch or size outside scope')
    if (unit_evidence is None) != (evidence_sha256 is None):
        raise ValueError('Unit evidence path and independent SHA256 required together')
    evidence = None
    if unit_evidence is None:
        declared_unit = unit = header_unit(raw)
    else:
        spec = importlib.util.spec_from_file_location('dxf_planar_intake', Path(__file__).with_name('dxf-instance-intake.py'))
        planar = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(planar)
        declared_unit = planar.explicit_insunits(raw)
        if declared_unit != 0:
            raise ValueError('External unit evidence cannot override nonzero INSUNITS')
        evidence = planar.read_unit_evidence(unit_evidence, evidence_sha256, digest)
        unit = evidence['insunits']
    factor = UNITS[unit]
    with tempfile.TemporaryDirectory() as tmp:
        frozen = Path(tmp) / 'source.dxf'
        frozen.write_bytes(raw)
        doc = ezdxf.readfile(frozen, errors='strict')
    audit = doc.audit()
    if audit.errors or audit.fixes or doc.header.get('$INSUNITS') != declared_unit:
        raise ValueError('DXF audit or unit mismatch')
    records, omissions = [], []
    for count, e in enumerate(doc.modelspace(), 1):
        if count > MAX_ENTITIES:
            raise ValueError('Modelspace entity limit exceeded')
        d = e.dxf
        base = {'handle': d.handle, 'layer': d.layer, 'type': e.dxftype()}
        if e.dxftype() == 'INSERT':
            omissions.append({**base, 'reason': 'block contents not evaluated'})
            continue
        if e.dxftype() != 'DIMENSION':
            continue
        def point(key):
            if not d.hasattr(key):
                raise ValueError('missing definition point')
            p = [float(v)*factor for v in d.get(key)]
            if not all(math.isfinite(v) and abs(v) <= 1e6 for v in p) or abs(p[2]) > 1e-10:
                raise ValueError('nonplanar or unbounded definition point')
            return p
        try:
            if e.dimtype not in (0, 1) or d.dimtype & ~(1 | 32 | 128):
                raise ValueError('unsupported dimension type/flags')
            if tuple(d.extrusion) != (0, 0, 1) or d.get('horizontal_direction', 0) or d.get('oblique_angle', 0):
                raise ValueError('unsupported dimension orientation')
            layer = doc.layers.get(d.layer)
            if d.get('invisible', 0) or layer.is_off() or layer.is_frozen():
                raise ValueError('hidden dimension')
            p, q, origin = point('defpoint2'), point('defpoint3'), point('defpoint')
            dx, dy = q[0]-p[0], q[1]-p[1]
            if e.dimtype == 1:
                length = math.hypot(dx, dy)
                angle = math.degrees(math.atan2(dy, dx))
            else:
                angle = float(d.get('angle', 0))
                if not math.isfinite(angle) or abs(angle) > 360:
                    raise ValueError('unsupported angle')
                t = math.radians(angle)
                length = abs(dx*math.cos(t)+dy*math.sin(t))
            if length <= 1e-8:
                raise ValueError('zero or degenerate measurement')
            style = e.override()
            scale = float(style.get('dimlfac', 1))
            if not math.isfinite(scale):
                raise ValueError('nonfinite display scale')
            records.append({**base, 'kind': 'aligned' if e.dimtype == 1 else 'linear',
                            'definitionPointsMetres': [p, q], 'dimensionLinePointMetres': origin,
                            'angleDegrees': angle, 'geometricLengthMetres': length,
                            'rawText': d.get('text', ''), 'dimstyle': d.dimstyle,
                            'displayScale': scale, 'displayValueVerified': False,
                            'reviewRequired': True})
        except (ValueError, TypeError, KeyError, ezdxf.DXFError) as exc:
            omissions.append({**base, 'reason': str(exc)})
    return {'sourceSHA256': digest, 'sourceBytes': len(raw), 'insunits': declared_unit, 'effectiveInsunits': unit,
            'unitEvidence': evidence, 'unitEvidenceSHA256': evidence_sha256,
            'unitEvidenceState': evidence['reviewState'] if evidence is not None else 'explicit-header',
            'unitEvidenceTrust': 'caller-supplied review reference, not authenticated' if evidence is not None else None,
            'coordinateBasis': 'source-local metric XY; evidence frame not applied',
            'metresPerUnit': factor, 'records': records, 'omissions': omissions,
            'scope': 'modelspace XY definition geometry only; paper space, nested dimensions and rendering not evaluated',
            'candidateOnly': True, 'intakeReady': False, 'engineeringApproved': False}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('--source-sha256', required=True)
    parser.add_argument('--unit-evidence', type=Path)
    parser.add_argument('--evidence-sha256')
    args = parser.parse_args()
    print(json.dumps(inspect(args.source, args.source_sha256, args.unit_evidence, args.evidence_sha256), ensure_ascii=True, allow_nan=False, indent=2))
    raise SystemExit(2)
