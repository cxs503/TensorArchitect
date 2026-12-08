"""Convert the platform's modelspace DXF to a real DWG, with strict readback.

Requires explicitly installed LibreDWG 0.15 command-line programs and ezdxf.
Does not download, install, distribute, or accept licenses for any CAD runtime.
Only LINE, CIRCLE, TEXT and LWPOLYLINE modelspace drawings are supported. No
AutoCAD visual acceptance or engineering approval is claimed by this tool.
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
import subprocess
import tempfile

VERSIONS = {'R2018': 'AC1032'}
PINNED_VERSION = '0.15'
SUPPORTED_ENTITIES = {'LINE', 'CIRCLE', 'TEXT', 'LWPOLYLINE'}


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def canonical_hash(value):
    data = json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(',', ':'))
    return hashlib.sha256(data.encode('utf-8')).hexdigest()


def number(value):
    result = float(value)
    if not math.isfinite(result):
        raise ValueError('Non-finite coordinate or CAD property')
    # Comparison resolution is 0.0000001 mm for these millimetre drawings.
    return round(result, 7)


def vector(value):
    return [number(v) for v in value]


def entity_record(entity):
    from ezdxf.lldxf.encoding import decode_dxf_unicode
    kind, d = entity.dxftype(), entity.dxf
    if kind not in SUPPORTED_ENTITIES:
        raise ValueError(f'Unsupported entity {kind}; full semantic validation is unavailable')
    result = {
        'type': kind, 'layer': d.get('layer', '0'),
        'linetype': d.get('linetype', 'BYLAYER').upper(),
        'color': d.get('color', 256), 'trueColor': d.get('true_color'),
        'lineweight': d.get('lineweight', -1), 'linetypeScale': number(d.get('ltscale', 1)),
        'invisible': d.get('invisible', 0), 'transparency': d.get('transparency'),
        'extrusion': vector(d.get('extrusion', (0, 0, 1))),
        'thickness': number(d.get('thickness', 0)),
    }
    if kind == 'LINE':
        result.update(start=vector(d.start), end=vector(d.end))
    elif kind == 'CIRCLE':
        result.update(center=vector(d.center), radius=number(d.radius))
    elif kind == 'TEXT':
        halign, valign = d.get('halign', 0), d.get('valign', 0)
        result.update(insert=vector(d.insert), text=decode_dxf_unicode(d.text),
                      height=number(d.height), rotation=number(d.get('rotation', 0)),
                      width=number(d.get('width', 1)), oblique=number(d.get('oblique', 0)),
                      style=d.get('style', 'Standard').upper(), halign=halign, valign=valign,
                      generationFlag=d.get('text_generation_flag', 0))
        if halign or valign:
            result['alignPoint'] = vector(d.get('align_point', (0, 0, 0)))
    elif kind == 'LWPOLYLINE':
        result.update(points=[[number(v) for v in point] for point in entity.get_points('xyseb')],
                      closed=bool(entity.closed), flags=d.get('flags', 0),
                      constantWidth=number(d.get('const_width', 0)),
                      elevation=number(d.get('elevation', 0)))
    return result


def inspect_document(document):
    """Audit first and compare effective properties, ignoring regenerated handles."""
    audit = document.audit()
    records = sorted((entity_record(e) for e in document.modelspace()),
                     key=lambda record: json.dumps(record, sort_keys=True, ensure_ascii=False))
    paper_entities = sum(len(layout) for layout in document.layouts if layout.name != 'Model')
    xrefs = [{'name': b.name, 'path': b.block.dxf.get('xref_path', '')}
             for b in document.blocks if b.block.dxf.get('flags', 0) & 4]
    custom_blocks = sorted(b.name for b in document.blocks
                           if not b.name.lower().startswith(('*model_space', '*paper_space')))
    layers = sorted(({
        'name': l.dxf.name, 'color': l.dxf.get('color', 7),
        'linetype': l.dxf.get('linetype', 'CONTINUOUS').upper(),
        'flags': l.dxf.get('flags', 0), 'lineweight': l.dxf.get('lineweight', -3),
        'plot': l.dxf.get('plot', 1), 'trueColor': l.dxf.get('true_color'),
    } for l in document.layers), key=lambda row: row['name'])
    styles = sorted(({
        'name': s.dxf.name.upper(), 'font': s.dxf.get('font', 'txt'),
        'bigfont': s.dxf.get('bigfont', ''), 'height': number(s.dxf.get('height', 0)),
        'width': number(s.dxf.get('width', 1)), 'oblique': number(s.dxf.get('oblique', 0)),
        'flags': s.dxf.get('flags', 0), 'generationFlag': s.dxf.get('generation_flags', 0),
    } for s in document.styles), key=lambda row: row['name'])
    linetypes = sorted(({
        'name': l.dxf.name.upper(), 'description': l.dxf.get('description', ''),
        'flags': l.dxf.get('flags', 0),
        'pattern': [[tag.code, number(tag.value) if isinstance(tag.value, (int, float)) else tag.value]
                    for tag in l.pattern_tags.tags],
    } for l in document.linetypes), key=lambda row: row['name'])
    texts = sorted(record['text'] for record in records if record['type'] == 'TEXT')
    return {
        'version': document.dxfversion, 'insunits': document.header.get('$INSUNITS'),
        'measurement': document.header.get('$MEASUREMENT', 1),
        'globalLinetypeScale': number(document.header.get('$LTSCALE', 1)),
        'entityCounts': dict(sorted(Counter(e.dxftype() for e in document.modelspace()).items())),
        'layers': layers, 'styles': styles, 'linetypes': linetypes,
        'layouts': sorted(layout.name for layout in document.layouts),
        'paperSpaceEntityCount': paper_entities, 'customBlocks': custom_blocks,
        'externalReferences': xrefs, 'texts': texts, 'records': records,
        'unicodeTextCount': sum(any('\u4e00' <= c <= '\u9fff' for c in text) for text in texts),
        'closedPolylineCount': sum(r['type'] == 'LWPOLYLINE' and r['closed'] for r in records),
        'auditErrors': [{'code': int(item.code), 'message': str(item.message)} for item in audit.errors],
        'auditFixes': [{'code': int(item.code), 'message': str(item.message)} for item in audit.fixes],
    }


def compare(source, result):
    keys = [
        'insunits', 'measurement', 'globalLinetypeScale', 'entityCounts',
        'layers', 'styles', 'linetypes', 'layouts', 'paperSpaceEntityCount',
        'customBlocks', 'externalReferences', 'texts', 'records',
    ]
    checks = [{'name': key, 'passed': source[key] == result[key]} for key in keys]
    checks.append({'name': 'auditClean', 'passed': not result['auditErrors'] and not result['auditFixes']})
    return checks


def compact_inspection(value):
    return {key: item for key, item in value.items() if key not in ('records', 'texts')} | {
        'entitySemanticSha256': canonical_hash(value['records']),
        'textSemanticSha256': canonical_hash(value['texts']),
        'textCount': len(value['texts']), 'coordinateComparisonDecimals': 7,
    }


def view_metadata(document):
    layout = document.modelspace().dxf_layout.dxf
    active = document.viewports.get_config('*Active')
    return {
        'headerExtmin': vector(document.header.get('$EXTMIN', (1e20, 1e20, 1e20))),
        'headerExtmax': vector(document.header.get('$EXTMAX', (-1e20, -1e20, -1e20))),
        'layoutExtmin': vector(layout.get('extmin', (1e20, 1e20, 1e20))),
        'layoutExtmax': vector(layout.get('extmax', (-1e20, -1e20, -1e20))),
        'activeViewports': [{
            'center': vector(v.dxf.get('center', (0, 0)))[:2],
            'height': number(v.dxf.get('height', 1000)),
            'aspectRatio': number(v.dxf.get('aspect_ratio', 1.34)),
            'direction': vector(v.dxf.get('direction', (0, 0, 1))),
            'target': vector(v.dxf.get('target', (0, 0, 0))),
            'twistAngle': number(v.dxf.get('view_twist', 0)),
        } for v in active],
    }


def prepare_view(document):
    from ezdxf import bbox, zoom
    model = document.modelspace()
    bounds = bbox.extents(model, fast=False)
    if not bounds.has_data:
        raise ValueError('Cannot calculate drawing extents')
    minimum, maximum = vector(bounds.extmin), vector(bounds.extmax)
    model.reset_extents(bounds.extmin, bounds.extmax)
    document.header['$EXTMIN'], document.header['$EXTMAX'] = bounds.extmin, bounds.extmax
    zoom.extents(model, factor=1.10)
    # Set an explicit 16:10 saved viewport so the initial field of view covers
    # this particularly wide modelspace sheet set in both directions.
    viewport = document.viewports.get_config('*Active')[0]
    viewport.dxf.aspect_ratio = 1.6
    viewport.dxf.center = (bounds.center.x, bounds.center.y)
    viewport.dxf.height = max(bounds.size.x / 1.6, bounds.size.y, 1) * 1.10
    return {
        'reason': 'Calculate finite drawing extents and a saved initial view; source entities and annotation properties are unchanged.',
        'method': 'ezdxf.bbox.extents / Layout.reset_extents / ezdxf.zoom.extents',
        'calculatedBounds': {'min': minimum, 'max': maximum},
        'view': view_metadata(document),
    }


def check_view(document):
    from ezdxf import bbox
    bounds = bbox.extents(document.modelspace(), fast=False)
    view = view_metadata(document)
    checks = []
    tolerance = 1e-5
    for name in ('header', 'layout'):
        minimum, maximum = view[name + 'Extmin'], view[name + 'Extmax']
        ok = bounds.has_data and all(
            math.isfinite(lo) and math.isfinite(hi) and abs(lo) < 1e19 and abs(hi) < 1e19
            and lo <= hi and lo <= actual_lo + tolerance and hi >= actual_hi - tolerance
            for lo, hi, actual_lo, actual_hi in zip(minimum, maximum, bounds.extmin, bounds.extmax)
        )
        checks.append({'name': name + 'ExtentsCoverGeometry', 'passed': bool(ok)})
    active = view['activeViewports']
    ok = False
    if bounds.has_data and len(active) == 1:
        v = active[0]
        height, aspect = v['height'], v['aspectRatio']
        cx, cy = v['center']
        ok = height > 0 and aspect > 0 and height < 1e19 and aspect < 1e6 and (
            v['direction'] == [0.0, 0.0, 1.0] and v['target'] == [0.0, 0.0, 0.0]
            and v['twistAngle'] == 0 and
            cx - height * aspect / 2 <= bounds.extmin.x + tolerance and
            cx + height * aspect / 2 >= bounds.extmax.x - tolerance and
            cy - height / 2 <= bounds.extmin.y + tolerance and
            cy + height / 2 >= bounds.extmax.y - tolerance
        )
    checks.append({'name': 'savedActiveViewportCoversGeometry', 'passed': bool(ok)})
    return view, checks


def execute(command, timeout=60):
    completed = subprocess.run([str(arg) for arg in command], capture_output=True, timeout=timeout)
    return {
        'exitCode': completed.returncode,
        'stdout': completed.stdout.decode('utf-8', errors='replace'),
        'stderr': completed.stderr.decode('utf-8', errors='replace'),
    }


def checked_runtime(directory):
    directory = Path(directory).expanduser().resolve()
    result = {}
    for name in ('dxf2dwg', 'dwg2dxf'):
        path = directory / name
        if not path.is_file() or not os.access(path, os.X_OK):
            raise ValueError(f'Explicit local executable is missing: {path}')
        version = execute([path, '--version'], timeout=10)
        if version['exitCode'] or version['stdout'].strip() != f'{name} {PINNED_VERSION}':
            raise ValueError(f'{name} must report the pinned release {PINNED_VERSION}')
        result[name] = {'path': str(path), 'version': PINNED_VERSION, 'sha256': digest(path)}
    return result


def convert(args):
    import ezdxf
    from ezdxf.lldxf.encoding import decode_dxf_unicode
    source = Path(args.input).expanduser().resolve()
    output = Path(args.output).expanduser().resolve()
    if source.suffix.lower() != '.dxf' or not source.is_file() or not 0 < source.stat().st_size <= 64*1024*1024:
        raise ValueError('Input must be an existing DXF no larger than 64 MiB')
    if output.suffix.lower() != '.dwg' or output.exists() or not output.parent.is_dir():
        raise ValueError('Output must be a new .dwg file in an existing directory')
    runtime = checked_runtime(args.bin_dir)
    document = ezdxf.readfile(source)
    original = inspect_document(document)
    if original['insunits'] != 4:
        raise ValueError('This pipeline requires explicitly declared millimetres ($INSUNITS=4)')
    if original['auditErrors'] or original['auditFixes'] or not original['entityCounts']:
        raise ValueError('Source DXF is empty or requires CAD audit correction')
    if original['paperSpaceEntityCount'] or original['externalReferences'] or original['customBlocks']:
        raise ValueError('Only self-contained modelspace drawings without custom blocks are supported')
    base = {
        'format': 'tensorarchitect-native-dwg-execution', 'schemaVersion': 1,
        'executedAt': datetime.now(timezone.utc).isoformat(),
        'ezdxfVersion': ezdxf.__version__, 'runtime': runtime,
        'source': {'name': source.name, 'bytes': source.stat().st_size, 'sha256': digest(source)},
        'inputInspection': compact_inspection(original),
        'targetVersion': args.version, 'engineeringApproved': False,
        'cadApplicationVisualReview': 'not-run', 'conversionExecuted': False,
    }
    with tempfile.TemporaryDirectory(prefix='tensorarchitect-libredwg-') as temporary:
        working = Path(temporary)
        normalized = working / 'normalized.dxf'
        candidate, readback = working / 'candidate.dwg', working / 'readback.dxf'
        # Complete tables using ezdxf and change only text encoding/version.
        # Verify semantic equivalence before invoking the external writer.
        for entity in document.modelspace().query('TEXT'):
            entity.dxf.text = decode_dxf_unicode(entity.dxf.text)
        document.dxfversion = 'AC1021'
        base['conversionPreparation'] = prepare_view(document)
        document.saveas(normalized)
        normalized_document = ezdxf.readfile(normalized)
        normalized_inspection = inspect_document(normalized_document)
        base['normalizationChecks'] = compare(original, normalized_inspection)
        _, base['preparedViewChecks'] = check_view(normalized_document)
        if not all(check['passed'] for check in base['normalizationChecks']):
            return base | {'status': 'normalization-failed',
                           'normalizationInspection': compact_inspection(normalized_inspection)}
        if not all(check['passed'] for check in base['preparedViewChecks']):
            return base | {'status': 'view-preparation-failed'}
        base['encode'] = execute([runtime['dxf2dwg']['path'], '--as', args.version.lower(),
                                  '-o', candidate, normalized])
        base['conversionExecuted'] = True
        signature = candidate.read_bytes()[:6].decode('ascii', errors='replace') if candidate.exists() else ''
        base['actualSignature'] = signature
        if base['encode']['exitCode'] or signature != VERSIONS[args.version]:
            return base | {'status': 'encode-failed'}
        base['decode'] = execute([runtime['dwg2dxf']['path'], '--as', 'r2007', '-o', readback, candidate])
        if base['decode']['exitCode'] or not readback.exists():
            return base | {'status': 'decode-failed'}
        readback_document = ezdxf.readfile(readback)
        decoded = inspect_document(readback_document)
        base['checks'] = compare(original, decoded)
        base['outputInspection'] = compact_inspection(decoded)
        base['outputView'], view_checks = check_view(readback_document)
        base['checks'].extend(view_checks)
        if not all(check['passed'] for check in base['checks']):
            return base | {'status': 'readback-failed'}
        content = candidate.read_bytes()
        with output.open('xb') as stream:
            stream.write(content)
    return base | {
        'status': 'converted-and-readback-checked',
        'output': {'name': output.name, 'bytes': len(content), 'sha256': hashlib.sha256(content).hexdigest()},
        'limitations': [
            'LibreDWG is used for both native encoding and decoding; ezdxf independently parses the readback DXF.',
            'No receiving CAD application was available for independent DWG visual review.',
            'Unicode text and font references are retained; visible Chinese glyphs depend on fonts installed in the receiving CAD application.',
            'Existing drawing dimensions remain editable LINE/TEXT graphics; they are not associative CAD DIMENSION entities.',
            'Output retains the source modelspace drawing frames; no paper-space printing layouts are added.',
            'No engineering approval or construction release is implied.',
        ],
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--input', required=True)
    parser.add_argument('--output', required=True)
    parser.add_argument('--bin-dir', required=True, help='Directory of explicitly installed LibreDWG 0.15 executables')
    parser.add_argument('--version', choices=VERSIONS, default='R2018')
    parser.add_argument('--report', help='New JSON report path; existing files are never overwritten')
    args = parser.parse_args()
    report = Path(args.report).expanduser().resolve() if args.report else None
    if report and (report.exists() or not report.parent.is_dir() or report.suffix.lower() != '.json'):
        parser.error('--report must be a new .json file in an existing directory')
    try:
        result = convert(args)
    except Exception as error:
        result = {'format': 'tensorarchitect-native-dwg-execution', 'schemaVersion': 1,
                  'status': 'failed', 'message': str(error), 'engineeringApproved': False,
                  'cadApplicationVisualReview': 'not-run'}
    text = json.dumps(result, ensure_ascii=False, indent=2) + '\n'
    if report:
        with report.open('x', encoding='utf-8') as stream:
            stream.write(text)
    print(text, end='')
    return 0 if result['status'] == 'converted-and-readback-checked' else 2


if __name__ == '__main__':
    raise SystemExit(main())
