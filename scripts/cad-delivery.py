"""Inspect actual DXF or convert with an explicitly installed ODA executable.

No network download or license acceptance is performed. A conversion is reported
only after real DWG output and independent DXF readback comparisons. The resulting
report never claims AutoCAD visual review or professional engineering approval.
"""
from __future__ import annotations
import argparse
from collections import Counter
from datetime import datetime, timezone
import hashlib
import json
import math
import os
from pathlib import Path
import sys
import tempfile

VERSIONS = {'R2000': 'AC1015', 'R2004': 'AC1018', 'R2007': 'AC1021', 'R2010': 'AC1024', 'R2013': 'AC1027', 'R2018': 'AC1032'}

def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def inspect_document(doc):
    from ezdxf import bbox
    audit = doc.audit()
    model = doc.modelspace()
    box = bbox.extents(model, fast=False)
    bounds = {'min': list(box.extmin), 'max': list(box.extmax)} if box.has_data else None
    if bounds and any(not math.isfinite(n) for p in bounds.values() for n in p):
        raise ValueError('CAD geometry contains non-finite bounds')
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
            'auditErrors': [{'code': int(item.code), 'message': str(item.message)} for item in audit.errors],
            'auditFixes': [{'code': int(item.code), 'message': str(item.message)} for item in audit.fixes]}

def compare(source, result):
    checks = []
    for key in ['insunits', 'entityCounts', 'layers', 'layouts', 'styles', 'texts', 'externalReferences']:
        checks.append({'name': key, 'passed': source[key] == result[key]})
    a, b = source['bounds'], result['bounds']
    bounds_ok = a is None and b is None
    if a is not None and b is not None:
        bounds_ok = all(math.isclose(x, y, rel_tol=1e-9, abs_tol=1e-7) for k in ['min', 'max'] for x, y in zip(a[k], b[k]))
    checks.append({'name': 'geometryBounds', 'passed': bounds_ok})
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
    if args.command == 'inspect':
        return {**base, 'status': 'requires-correction' if inspected['auditErrors'] or inspected['auditFixes'] or not inspected['entityCounts'] else 'dxf-inspected', 'conversionExecuted': False}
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
