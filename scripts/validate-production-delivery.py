#!/usr/bin/env python3
"""Read-only independent acceptance of the exact public production fixture.

This is deliberately not a general engineering-compliance validator. It checks
actual files, limited physical sheet extents and independent synthetic oracles.
"""
import argparse
from collections import Counter
from datetime import datetime, timezone
import hashlib
import importlib.util
import json
from pathlib import Path
import platform
import re
import subprocess
import sys
import zipfile
import math
import xml.etree.ElementTree as ET

import ezdxf
from ezdxf import bbox
from ezdxf.lldxf.encoding import decode_dxf_unicode
import ifcopenshell

REPO = Path(__file__).resolve().parent.parent
FIXTURE = REPO / 'examples/design-production-workspace.json'
spec = importlib.util.spec_from_file_location('independent_engineering_files', REPO / 'scripts/validate-engineering-delivery.py')
files_check = importlib.util.module_from_spec(spec)
spec.loader.exec_module(files_check)
require, sha, read_json = files_check.require, files_check.sha, files_check.read_json


def source_hashes():
    seeds = [REPO / 'dist/core/design-production.js', REPO / 'scripts/export-production-delivery.mjs']
    seen = set()
    while seeds:
        file = seeds.pop().resolve()
        if file in seen:
            continue
        seen.add(file)
        for match in re.finditer(r'''(?:from\s*|import\s*\(\s*|import\s*)["']([^"']+)["']''', file.read_text()):
            if match.group(1).startswith('.'):
                dependency = (file.parent / match.group(1)).resolve()
                if dependency.is_file() and dependency.suffix in ('.js', '.mjs'):
                    seeds.append(dependency)
    seen.update([Path(__file__).resolve(), REPO / 'scripts/validate-engineering-delivery.py', FIXTURE,
                 REPO / 'dist/examples/design-production-workspace.json'])
    return [{'file': str(path.relative_to(REPO)), 'sha256': sha(path)} for path in sorted(seen)]


def numeric_oracles(report, workspace):
    tasks = {t['toolId']: t for t in report['tasks']}
    require(len(tasks) == 26 and len(report['tasks']) == 26, 'Expected the exact 26-tool public fixture')
    checks = []
    def near(name, actual, expected, unit, formula):
        require(isinstance(actual, (float, int)) and math.isfinite(actual), name + ': missing finite value')
        tolerance = 1e-8 * max(1, abs(expected))
        require(abs(actual - expected) <= tolerance, name + ': independent oracle mismatch')
        checks.append({'id': name, 'actual': actual, 'expected': expected, 'unit': unit,
                       'absoluteTolerance': tolerance, 'formula': formula, 'passed': True})
    result = lambda tool: tasks[tool]['result']['results']
    site = result('site.grading')['totals']
    near('site.cut', site['cutM3'], 25 / 6, 'm³', 'Negative subtriangle: area 12.5 × depth 1 / 3')
    near('site.fill', site['fillM3'], 125 / 6, 'm³', 'Net 50/3 plus cut 25/6')
    near('site.net', site['netFillM3'], 50 / 3, 'm³', '50 × (1 - 1 + 1) / 3')
    architecture = result('architecture.schedules')
    near('architecture.room-area', architecture['totals']['spaceAreaM2'],
         sum(s['width'] * s['depth'] for s in workspace['project']['spaces']), 'm²',
         'Independent sum of the fixture rectangular space widths × depths')
    near('egress.distance', result('architecture.egress')['routes'][0]['lengthM'], 6 + 4, 'm', 'Two supplied edges 6 + 4')
    interior = result('interiors.finishes')
    near('interiors.wall', interior['rooms'][0]['wallNetM2'], (5 + 4) * 2 * 3 - 1 * 2, 'm²', 'Perimeter × height minus opening')
    near('interiors.material', interior['materials'][0]['orderVolumeM3'], (20 + 52 + 20) * .01 * 1.05, 'm³', 'Surface area × explicit layer thickness × explicit waste')
    near('interiors.material-carbon', interior['materials'][0]['embodiedKgCO2e'], .966 * 1000 * .2, 'kgCO2e', 'Order volume × explicit density × factor')
    rc = result('structure.rc.rectangular-flexure')['provided']
    steel = 4 * math.pi * 20 ** 2 / 4
    neutral = 360 * steel / (14.3 * 300)
    near('rc.provided-area', rc['steelAreaMm2'], steel, 'mm²', '4 × pi × 20² / 4')
    near('rc.provided-capacity', rc['capacityKNm'], 360 * steel * (457 - neutral / 2) / 1e6, 'kN·m', 'Force equilibrium then M = fy As (d-x/2)')
    hvac = result('hvac.room-load-series')['systems'][0]
    near('hvac.coincident-peak', hvac['peakCoolingW'], 3560 + 2660, 'W', 'First interval sum of independently listed component heat balances')
    near('hvac.noncoincident', hvac['noncoincidentCoolingW'], 3560 + 2720, 'W', 'Sum of separate room maxima, deliberately distinct from coincident maximum')
    near('hvac.energy', hvac['coolingKWh'], (6220 + 4540) / 1000, 'kWh', 'Two one-hour intervals')
    electrical = result('electrical.distribution-tree')
    near('electrical.source-current', electrical['source']['currentA'], 12000 / (math.sqrt(3) * 400), 'A', 'Balanced unity-power-factor current P / (sqrt(3) V)')
    near('electrical.remote-drop', electrical['circuits'][2]['cumulativeVoltageDropV'], 1.5 + .6, 'V', 'Shared trunk and branch drop are additive')
    network = result('intelligent.network-capacity')
    near('intelligent.storage', network['storage']['requiredStorageTB'], 8e6 * 86400 * 7 / 8 / 1e12 * 1.1, 'TB', 'Bitrate × retention / 8, decimal TB, explicit 10% overhead')
    near('intelligent.ups', network['ups']['runtimeHours'], 160 / 130, 'h', 'Explicit usable battery energy / battery draw')
    plumbing = result('plumbing.pressure-tree')
    near('plumbing.root-flow', plumbing['sourceFlowM3S'], .0002 + .0003, 'm³/s', 'Two prescribed simultaneous terminal demands')
    near('plumbing.velocity', plumbing['nodes'][0]['velocityMS'], .0005 / (math.pi * .05 ** 2 / 4), 'm/s', 'Continuity Q / circular area')
    fire = result('fire.cause-effect')
    require(fire['scenarios'][0]['outputs'][0]['state'] == 'running', 'Both active signals must trigger the configured fan')
    near('fire.command-delay', fire['scenarios'][0]['outputs'][0]['delaySeconds'], 0, 's', 'Explicit zero-delay action')
    frame = result('structure.frame3d.combinations')
    tip = next(n for n in frame['loadCases'][0]['nodes'] if n['id'] == 'B')
    near('frame.tip-z', tip['displacement'][2], 3000 * 4 ** 3 / (3 * 200e9 * 2e-5) - 500 * 4 ** 2 / (2 * 200e9 * 2e-5), 'm', 'Euler-Bernoulli cantilever tip force and end moment superposition')
    energy = result('energy.operational.calculate')['results']['totals']
    near('energy.electric-demand', energy['electricDemandKWh'], 8 / 4 + 1.5 + 2 * (12 / 3 + 1.5), 'kWh', 'Explicit three-hour thermal service and COP plus auxiliary demands')
    near('energy.grid-import', energy['gridImportKWh'], 3.5, 'kWh', 'First-hour demand; second interval contemporaneously covered by PV')
    near('energy.carbon', energy['operationalKgCO2e'], 3.5 * .5, 'kgCO2e', 'Grid import × synthetic factor, with no export credit')
    near('energy.compare', result('energy.operational.compare')['metrics']['electricDemandKWh']['reduction'], 20.5 - 14.5, 'kWh', 'Independent baseline-minus-design demand')
    near('legacy.sensible', result('hvac.sensible-room-balance')['results']['netSensibleW'], 10 * 2 * 10 + 100 + 200 + .1 * 1.2 * 1000 * 10, 'W', 'UA deltaT + explicit gains + outdoor air sensible heat')
    near('legacy.ventilation', result('hvac.ventilation-demand')['results']['outdoorAirM3S'], (20 * 5 + 100 * .5) / 1000, 'm³/s', 'Explicit summed person and area rates')
    near('legacy.electrical-current', result('electrical.load-and-drop')['results']['currentA'], 4600 * .5 / .8 / 230, 'A', 'Demand real power / power factor / circuit voltage')
    near('legacy.rainwater', result('plumbing.rational-rainwater')['results']['dischargeM3S'], 100 * .8 * 1000 / 3600 / 1000, 'm³/s', 'CIA with mm/h to L/s and m³/s conversion')
    near('legacy.pump', result('plumbing.pump-input-power')['results']['electricalInputPowerW'], 1000 * 9.81 * .01 * 20 / .8 / .9, 'W', 'rho g Q H / pump efficiency / motor efficiency')
    return checks


def inspect_sheet_pair(root, sheet):
    dxf_path = files_check.relative_path(root, sheet['dxf'])
    svg_path = files_check.relative_path(root, sheet['svg'])
    doc = ezdxf.readfile(dxf_path)
    xml = ET.parse(svg_path).getroot()
    require(xml.attrib.get('width') == '420mm' and xml.attrib.get('height') == '297mm', 'SVG must declare physical A3 paper')
    ns = '{http://www.w3.org/2000/svg}'
    svg_lines = xml.findall('.//' + ns + 'line')
    dxf_lines = list(doc.modelspace().query('LINE'))
    require(len(svg_lines) == len(dxf_lines), 'DXF/SVG line counts differ')
    for s, d in zip(svg_lines, dxf_lines):
        for actual, expected in [(d.dxf.start.x, float(s.attrib['x1'])), (d.dxf.start.y, 297 - float(s.attrib['y1'])),
                                 (d.dxf.end.x, float(s.attrib['x2'])), (d.dxf.end.y, 297 - float(s.attrib['y2']))]:
            require(abs(actual - expected) < 1e-7, 'DXF/SVG paper coordinates differ')
    svg_circles = xml.findall('.//' + ns + 'circle')
    dxf_circles = list(doc.modelspace().query('CIRCLE'))
    require(len(svg_circles) == len(dxf_circles), 'DXF/SVG circle counts differ')
    for s, d in zip(svg_circles, dxf_circles):
        require(abs(d.dxf.center.x-float(s.attrib['cx']))<1e-7 and abs(d.dxf.center.y-(297-float(s.attrib['cy'])))<1e-7 and abs(d.dxf.radius-float(s.attrib['r']))<1e-7, 'DXF/SVG circle geometry differs')
    texts = list(doc.modelspace().query('TEXT'))
    require([decode_dxf_unicode(t.dxf.text) for t in texts] == [t.text or '' for t in xml.findall('.//' + ns + 'text')], 'DXF/SVG text content differs')
    # DXF Unicode escapes are not glyphs. Decode in memory only before font-based extents.
    for entity in texts:
        entity.dxf.text = decode_dxf_unicode(entity.dxf.text)
    ext = bbox.extents(doc.modelspace(), fast=True)
    require(ext.has_data and ext.extmin.x >= -1e-6 and ext.extmin.y >= -1e-6 and ext.extmax.x <= 420 + 1e-6 and ext.extmax.y <= 297 + 1e-6, 'Sheet extends beyond A3 under available font metrics')
    return {'id': sheet['id'], 'lineCount': len(dxf_lines), 'textCount': len(texts), 'paperMm': [420, 297],
            'extentsMm': [ext.extmin.x, ext.extmin.y, ext.extmax.x, ext.extmax.y], 'svgDxfContentAndLineCoordinatesMatch': True}


def validate(directory):
    root = Path(directory).resolve()
    before = source_hashes()
    require(sha(FIXTURE) == sha(REPO / 'dist/examples/design-production-workspace.json'), 'Public/browser fixture copies differ')
    workspace = read_json(root / 'design-production.json')
    require(workspace == read_json(FIXTURE), 'Validator is restricted to the exact fixed public fixture')
    manifest, report, index = [read_json(root / name) for name in ['manifest.json', 'production-report.json', 'drawing-index.json']]
    files_check.no_approval(manifest); files_check.no_approval(report)
    names = [item['name'] for item in manifest['files']]
    require(len(names) == len(set(n.casefold() for n in names)), 'Duplicate manifest paths')
    for item in manifest['files']:
        path = files_check.relative_path(root, item['name'])
        require(path.stat().st_size == item['bytes'] and sha(path) == item['sha256'], 'Manifest bytes/hash mismatch: ' + item['name'])
    expected = set(names) | {'manifest.json'}
    require(set(str(p.relative_to(root)) for p in root.rglob('*') if p.is_file()) == expected | {'production-delivery.zip'}, 'Directory inventory differs from delivery manifest')
    with zipfile.ZipFile(root / 'production-delivery.zip') as z:
        require(z.testzip() is None, 'ZIP CRC failure')
        require(set(z.namelist()) == expected and len(z.namelist()) == len(expected), 'ZIP inventory mismatch')
        for name in expected:
            require(hashlib.sha256(z.read(name)).hexdigest() == sha(root / name), 'ZIP content differs: ' + name)
    dxfs = [files_check.inspect_dxf(root / n, n) for n in names if n.endswith('.dxf')]
    ifcs = [files_check.inspect_ifc(root / n, n) for n in names if n.endswith('.ifc')]
    require(ifcs and all(f['schema'] == 'IFC4' for f in ifcs), 'Expected physical IFC4 model')
    sheets = [inspect_sheet_pair(root, s) for s in index]
    require(len(index) == manifest['drawingCount'], 'Drawing index count mismatch')
    require(set(s['dxf'] for s in index) == {n for n in names if n.startswith('drawings/') and n.endswith('.dxf')}, 'Production DXF not indexed')
    require(set(s['svg'] for s in index) == {n for n in names if n.startswith('drawings/') and n.endswith('.svg')}, 'Production SVG not indexed')
    for task in report['tasks']:
        require(task['status'] == 'calculated' and task['result'] is not None, 'Public fixture task was not calculated')
    oracles = numeric_oracles(report, workspace)
    # Bind recorded source hashes to the actual bytes by deterministic regeneration.
    program = "import {readFile} from 'node:fs/promises';import {createProductionDelivery} from './dist/core/design-production.js';const d=await createProductionDelivery(JSON.parse(await readFile(process.argv[1],'utf8')),{createdAt:process.argv[2]});process.stdout.write(JSON.stringify({zipSHA256:d.zipSHA256,workspaceSHA256:d.report.workspaceSHA256}));"
    repeated = json.loads(subprocess.run(['node', '--input-type=module', '-e', program, str(FIXTURE), manifest['createdAt']], cwd=REPO, text=True, capture_output=True, timeout=60, check=True).stdout)
    require(repeated['zipSHA256'] == sha(root / 'production-delivery.zip'), 'Current source cannot reproduce the delivered ZIP bytes')
    require(repeated['workspaceSHA256'] == manifest['workspaceSHA256'] == report['workspaceSHA256'], 'Workspace hash differs')
    require(source_hashes() == before, 'Source files changed during validation')
    return {'format': 'tensorarchitect-production-independent-validation', 'schemaVersion': 1, 'status': 'passed',
            'checkedAt': datetime.now(timezone.utc).isoformat(), 'scope': 'Exact fixed public 26-tool synthetic workspace; software/files only',
            'runtime': {'python': platform.python_version(), 'ezdxf': ezdxf.__version__, 'ifcopenshell': ifcopenshell.version},
            'fixture': {'file': str(FIXTURE.relative_to(REPO)), 'sha256': sha(FIXTURE)},
            'summary': {'manifestFileCount': len(names), 'zipFileCount': len(expected), 'taskCount': len(report['tasks']),
                        'calculationBooks': sum(n.startswith('tasks/') and n.endswith('/calculation-book.html') for n in names),
                        'productionDrawingCount': len(sheets), 'allDXFCount': len(dxfs),
                        'allDXFEntityCount': sum(d['modelspaceEntityCount'] for d in dxfs), 'ifcCount': len(ifcs),
                        'independentNumericCheckCount': len(oracles), 'auditErrors': 0, 'auditFixes': 0, 'nonFiniteNumericValues': 0},
            'zip': {'bytes': (root / 'production-delivery.zip').stat().st_size, 'sha256': sha(root / 'production-delivery.zip'), 'crcAndManifestMatch': True},
            'sourceHashes': before, 'sourceHashScope': 'Transitive local JS imports, fixed fixture copies and two independent validator scripts',
            'sourceFilesUnchangedDuringValidation': True, 'currentSourcesReproduceExactZipBytes': True,
            'dxfFiles': dxfs, 'ifcFiles': ifcs, 'productionSheets': sheets, 'numericChecks': oracles,
            'engineeringApproved': False, 'regulatoryComplianceChecked': False, 'readyForConstruction': False,
            'limitations': ['Not a native AutoCAD/Revit/SketchUp or commercial solver acceptance; no native DWG conversion is run.',
                            'IFC representations/attributes are parsed; no full geometry equivalence or statutory project design is verified.',
                            'Sheet extents use available ezdxf fonts after decoding Unicode escapes; native CAD font substitution and printing remain separate checks.',
                            'Unknown project inputs and professional review issues remain unknown; synthetic tests do not fill those gaps.',
                            'Numerical oracles apply only to the exact repository fixture, not arbitrary projects or standards.']}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--directory', required=True)
    parser.add_argument('--report', required=True)
    args = parser.parse_args()
    destination = Path(args.report).resolve()
    require(not destination.is_relative_to(Path(args.directory).resolve()), 'Validation report must not change the delivered directory')
    try:
        result = validate(args.directory)
    except Exception as error:
        result = {'status': 'failed', 'error': str(error), 'readyForConstruction': False}
    destination.write_text(json.dumps(result, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(json.dumps({key: result[key] for key in ('status', 'summary', 'zip', 'error') if key in result}, ensure_ascii=False))
    return 0 if result['status'] == 'passed' else 1


if __name__ == '__main__':
    sys.exit(main())
