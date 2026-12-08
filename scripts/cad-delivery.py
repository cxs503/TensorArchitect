"""Inspect actual DXF or convert with an explicitly installed ODA executable.

No network download or license acceptance is performed. A conversion is reported
only after real DWG output and independent DXF readback comparisons. The resulting
report never claims AutoCAD visual review or professional engineering approval.
"""
from __future__ import annotations
import argparse
from collections import Counter
from collections.abc import Mapping, Sequence
from datetime import datetime, timezone
import hashlib
import json
import math
from numbers import Real
import os
from pathlib import Path
import sys
import tempfile

VERSIONS = {'R2000': 'AC1015', 'R2004': 'AC1018', 'R2007': 'AC1021', 'R2010': 'AC1024', 'R2013': 'AC1027', 'R2018': 'AC1032'}
NUMERIC_SAMPLE_LIMIT = 100

def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def inspect_numeric_attributes(doc, sample_limit=NUMERIC_SAMPLE_LIMIT):
    """Read every live entity's DXF namespace, including block-owned attributes.

    A numeric defect describes this reader's result, not proof that an upstream
    DWG is damaged. The scan does not modify values, infer positions or repair NaN.
    Counts include all live entitydb records, including unused block definitions.
    """
    from ezdxf.math import Vec2, Vec3
    if type(sample_limit) is not int or not 0 <= sample_limit <= NUMERIC_SAMPLE_LIMIT:
        raise ValueError(f'Numeric diagnostic samples must be bounded by {NUMERIC_SAMPLE_LIMIT}')

    def numbers(value, field):
        if isinstance(value, Real):
            yield field, value
        elif isinstance(value, Mapping):
            for key, item in value.items():
                yield from numbers(item, f'{field}.{key}')
        elif isinstance(value, (Vec2, Vec3, Sequence)) and not isinstance(value, (str, bytes, bytearray)):
            for index, item in enumerate(value):
                yield from numbers(item, f'{field}[{index}]')

    result = {'scope': 'all-live-entitydb-dxf-attributes', 'status': 'finite',
              'scannedEntityCount': 0, 'numericAttributeCount': 0,
              'nonFiniteEntityCount': 0, 'nonFiniteAttributeCount': 0,
              'nonFiniteValueCount': 0, 'sampleLimit': sample_limit,
              'samples': [], 'samplesTruncated': False, 'scanErrorCount': 0,
              'scanErrors': [],
              'interpretation': 'Non-finite fields are observed in the decoded DXF representation; their upstream cause is not established.'}
    for entity in doc.entitydb.values():
        if not entity.is_alive:
            continue
        result['scannedEntityCount'] += 1
        entity_bad = False
        try:
            for attribute, value in entity.dxf.all_existing_dxf_attribs().items():
                numeric, bad = False, False
                for field, item in numbers(value, attribute):
                    numeric = True
                    try:
                        valid = math.isfinite(item)
                    except (OverflowError, ValueError, TypeError):
                        valid = False
                    if valid:
                        continue
                    bad = True
                    result['nonFiniteValueCount'] += 1
                    if len(result['samples']) < sample_limit:
                        result['samples'].append({'handle': entity.dxf.get('handle'),
                                                  'type': entity.dxftype(), 'field': field,
                                                  'value': str(item)})
                if numeric:
                    result['numericAttributeCount'] += 1
                if bad:
                    result['nonFiniteAttributeCount'] += 1
                    entity_bad = True
        except Exception as error:
            # Failed field extraction is an incomplete scan, never an acceptance.
            result['scanErrorCount'] += 1
            if len(result['scanErrors']) < sample_limit:
                result['scanErrors'].append({'handle': entity.dxf.get('handle'),
                                             'type': entity.dxftype(),
                                             'message': str(error)[:1000]})
        if entity_bad:
            result['nonFiniteEntityCount'] += 1
    result['samplesTruncated'] = result['nonFiniteValueCount'] > len(result['samples'])
    if result['scanErrorCount']:
        result['status'] = 'incomplete'
    elif result['nonFiniteValueCount']:
        result['status'] = 'non-finite-values'
    return result

def numeric_attributes_clean(inspection):
    numeric = inspection.get('numericAttributes', {})
    # Old records without an actual scan cannot establish finite attribute data.
    return (numeric.get('status') == 'finite' and
            numeric.get('nonFiniteValueCount') == 0 and
            numeric.get('scanErrorCount') == 0)

def inspect_document(doc):
    from ezdxf import bbox
    # Audit can repair/delete in-memory records: record numeric defects first.
    numeric = inspect_numeric_attributes(doc)
    audit = doc.audit()
    model = doc.modelspace()
    bounds, bounds_status, bounds_diagnostics = None, 'unavailable', []
    try:
        box = bbox.extents(model, fast=False)
        if box.has_data:
            candidate = {'min': list(box.extmin), 'max': list(box.extmax)}
            if any(not math.isfinite(n) for point in candidate.values() for n in point):
                bounds_diagnostics.append('Decoded CAD geometry produced non-finite bounds.')
            else:
                bounds, bounds_status = candidate, 'available'
        else:
            bounds_status = 'empty'
    except Exception as error:
        bounds_diagnostics.append('Bounds could not be calculated: ' + str(error)[:1000])
    texts = []
    for entity in model:
        if entity.dxftype() in ('TEXT', 'MTEXT'):
            texts.append(entity.dxf.text if entity.dxftype() == 'TEXT' else entity.text)
    xrefs = [{'name': block.name, 'path': block.block.dxf.get('xref_path', '')}
             for block in doc.blocks if block.block.dxf.get('flags', 0) & 4]
    return {'version': doc.dxfversion, 'insunits': doc.header.get('$INSUNITS', 0),
            'entityCounts': dict(sorted(Counter(e.dxftype() for e in model).items())),
            'layers': sorted(layer.dxf.name for layer in doc.layers),
            'layouts': sorted(layout.name for layout in doc.layouts),
            'styles': [{'name': style.dxf.name, 'font': style.dxf.get('font', ''), 'bigfont': style.dxf.get('bigfont', '')} for style in doc.styles],
            'texts': sorted(texts), 'bounds': bounds, 'externalReferences': xrefs,
            'boundsStatus': bounds_status, 'boundsDiagnostics': bounds_diagnostics,
            'numericAttributes': numeric,
            'auditErrors': [{'code': int(item.code), 'message': str(item.message)} for item in audit.errors],
            'auditFixes': [{'code': int(item.code), 'message': str(item.message)} for item in audit.fixes]}

def compare(source, result):
    checks = []
    for key in ['insunits', 'entityCounts', 'layers', 'layouts', 'styles', 'texts', 'externalReferences']:
        checks.append({'name': key, 'passed': source[key] == result[key]})
    a, b = source['bounds'], result['bounds']
    bounds_ok = a is None and b is None
    if a is not None and b is not None:
        bounds_ok = (all(len(box[key]) == 3 and all(math.isfinite(n) for n in box[key])
                         for box in [a, b] for key in ['min', 'max']) and
                     all(math.isclose(x, y, rel_tol=1e-9, abs_tol=1e-7)
                         for k in ['min', 'max'] for x, y in zip(a[k], b[k])))
    if source.get('boundsStatus') == 'unavailable' or result.get('boundsStatus') == 'unavailable':
        bounds_ok = False
    checks.append({'name': 'geometryBounds', 'passed': bounds_ok})
    checks.append({'name': 'sourceNumericAttributes', 'passed': numeric_attributes_clean(source)})
    checks.append({'name': 'readbackNumericAttributes', 'passed': numeric_attributes_clean(result)})
    checks.append({'name': 'readbackAudit', 'passed': not result['auditErrors'] and not result['auditFixes']})
    return checks

def run(args):
    import ezdxf
    from ezdxf.addons import odafc
    if args.converter:
        executable = Path(args.converter).expanduser().resolve()
        if not executable.is_file() or (sys.platform != 'win32' and not os.access(executable, os.X_OK)):
            raise ValueError('The specified converter executable does not exist or is not executable')
        ezdxf.options.set('odafc-addon', 'win_exec_path' if sys.platform == 'win32' else 'unix_exec_path', str(executable))
    base = {'format': 'tensorarchitect-cad-execution', 'schemaVersion': 1,
            'executedAt': datetime.now(timezone.utc).isoformat(), 'ezdxfVersion': ezdxf.__version__,
            'engineeringApproved': False, 'cadApplicationVisualReview': 'not-run'}
    if args.command == 'status':
        return {**base, 'status': 'available' if odafc.is_installed() else 'executor-unconfigured', 'dxfReader': True,
                'dwgConverterInstalled': odafc.is_installed(), 'conversionExecuted': False}
    source = Path(args.input).resolve()
    if source.suffix.lower() != '.dxf' or not source.is_file() or source.stat().st_size > 64 * 1024 * 1024:
        raise ValueError('Input must be an existing DXF file no larger than 64 MiB')
    raw_sha = digest(source)
    document = ezdxf.readfile(source)
    inspected = inspect_document(document)
    base.update({'input': {'name': source.name, 'sha256': raw_sha, 'bytes': source.stat().st_size}, 'inputInspection': inspected})
    invalid_numeric = not numeric_attributes_clean(inspected)
    bounds_unavailable = inspected['boundsStatus'] == 'unavailable'
    if args.command == 'inspect':
        return {**base, 'status': 'requires-correction' if invalid_numeric or bounds_unavailable or inspected['auditErrors'] or inspected['auditFixes'] or not inspected['entityCounts'] else 'dxf-inspected', 'conversionExecuted': False}
    if invalid_numeric or bounds_unavailable:
        return {**base, 'status': 'requires-correction', 'conversionExecuted': False,
                'message': 'Decoded DXF numeric attributes or bounds need review; upstream DWG corruption is not established. No DWG conversion ran or final file was published.'}
    if inspected['auditErrors'] or inspected['auditFixes'] or not inspected['entityCounts']:
        raise ValueError('DXF needs correction or has no modelspace entities; no DWG was generated')
    if inspected['insunits'] not in (4, 6):
        raise ValueError('DXF must explicitly declare millimetres (4) or metres (6) before conversion')
    if not odafc.is_installed():
        return {**base, 'status': 'executor-unconfigured', 'conversionExecuted': False,
                'message': 'Install and configure an authorized ODA File Converter to execute the DWG conversion. No DWG file was produced.'}
    output = Path(args.output).resolve()
    if output.suffix.lower() != '.dwg' or output.exists() or not output.parent.is_dir():
        raise ValueError('Output must be a new .dwg file in an existing directory')
    # Work in a separate temporary folder: failed readback never leaves a final file.
    with tempfile.TemporaryDirectory(prefix='tensorarchitect-cad-') as directory:
        candidate = Path(directory) / output.name
        odafc.export_dwg(document, candidate, version=args.version, audit=False, replace=False)
        if not candidate.exists() or candidate.stat().st_size <= 6 or candidate.read_bytes()[:6].decode('ascii', errors='replace') != VERSIONS[args.version]:
            raise ValueError('Actual DWG output is missing or has the wrong version signature')
        readback = inspect_document(odafc.readfile(candidate, audit=False))
        checks = compare(inspected, readback)
        if not all(check['passed'] for check in checks):
            return {**base, 'status': 'readback-failed', 'conversionExecuted': True, 'checks': checks,
                    'outputInspection': readback, 'message': 'Roundtrip comparison failed; no final DWG was published.'}
        content = candidate.read_bytes()
        with output.open('xb') as stream:
            stream.write(content)
    return {**base, 'status': 'converted-and-readback-checked', 'conversionExecuted': True,
            'checks': checks, 'outputInspection': readback,
            'output': {'name': output.name, 'bytes': len(content), 'sha256': hashlib.sha256(content).hexdigest()},
            'limitations': ['Readback compares entities, text, units, layers, layouts, styles, references and bounds. This is not a complete geometric equivalence proof or visual CAD acceptance.']}

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('command', choices=['status', 'inspect', 'convert'])
    parser.add_argument('--input')
    parser.add_argument('--output')
    parser.add_argument('--version', choices=VERSIONS, default='R2018')
    parser.add_argument('--converter', help='Explicit local ODA executable path; never taken from uploaded project data')
    parser.add_argument('--report')
    args = parser.parse_args()
    if args.command != 'status' and not args.input:
        parser.error('--input is required')
    if args.command == 'convert' and not args.output:
        parser.error('--output is required')
    try:
        result = run(args)
    except Exception as error:
        result = {'format': 'tensorarchitect-cad-execution', 'schemaVersion': 1, 'status': 'failed',
                  'message': str(error), 'engineeringApproved': False}
    text = json.dumps(result, ensure_ascii=False, indent=2) + '\n'
    if args.report:
        Path(args.report).write_text(text, encoding='utf-8')
    print(text, end='')
    return 0 if result['status'] in ('available', 'dxf-inspected', 'converted-and-readback-checked') else 3 if result['status'] == 'executor-unconfigured' else 2

if __name__ == '__main__':
    raise SystemExit(main())
