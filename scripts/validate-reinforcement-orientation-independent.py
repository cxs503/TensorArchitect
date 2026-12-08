#!/usr/bin/env python3
"""Independent IFC coordinate/type checks for five straight-bar host directions.

The project implementation is loaded from --project-root (default: this repo).
Python computes section centres and straight lengths from explicit input
dimensions, then reads actual IFC host/bar placements with IfcOpenShell.
No production matrix, embedded project JSON, or generated bar coordinate is
used as the expected host-local section position.

Requires the repository's declared geometry validation environment:
NumPy and IfcOpenShell. This script does not edit any project source files.
"""
import argparse
from datetime import datetime, timezone
import hashlib
import json
import math
from pathlib import Path
import platform
import subprocess
import sys

import ifcopenshell
import ifcopenshell.util.placement as placement
import ifcopenshell.validate as validate
import numpy as np

SCRIPT_ROOT = Path(__file__).resolve().parents[1]
SOURCE_FILES = [
    'dist/core/reinforcement-design.js',
    'dist/core/structural-design.js',
    'dist/core/building-io.js',
    'dist/core/bim-schema.js',
    'dist/core/bim-geometry.js',
    'dist/core/bim-model.js',
    'dist/core/bim-exchange.js',
]
OCCURRENCE_ATTRIBUTES = [
    'GlobalId', 'OwnerHistory', 'Name', 'Description', 'ObjectType',
    'ObjectPlacement', 'Representation', 'Tag', 'SteelGrade',
    'NominalDiameter', 'CrossSectionArea', 'BarLength', 'PredefinedType',
    'BarSurface',
]

FIXTURE_JS = r"""
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
const [projectRoot,outDir]=process.argv.slice(1);
const moduleAt=file=>pathToFileURL(path.join(projectRoot,file)).href;
const {listReinforcementDesignTools,detailStraightReinforcement}=await import(moduleAt('dist/core/reinforcement-design.js'));
const {exportBIMIFC}=await import(moduleAt('dist/core/bim-exchange.js'));
fs.mkdirSync(outDir,{recursive:true});
const cases=[];
for(const [name,start,end,face] of [
 ['vertical-up',[2,3,0],[2,3,4],'bottom'],
 ['vertical-down',[2,3,4],[2,3,0],'top'],
 ['oblique-3d',[1,2,.5],[3,5,4.5],'bottom'],
 ['above-reference-axis-threshold',[2,3,0],[2.5,3,4],'top'],
 ['below-reference-axis-threshold',[2,3,0],[2.7,3,4],'bottom']
]){
 const input=listReinforcementDesignTools()[0].inputExample;
 const host=input.project.bim.elements.find(e=>e.id===input.hostId);
 host.geometry.start=start;host.geometry.end=end;
 host.geometry.width=.35;host.geometry.height=.45;
 input.calculation.tensionFace=face;
 Object.assign(input.calculation.section,{widthMm:350,heightMm:450,coverMm:25,stirrupDiameterMm:8,minClearSpacingMm:25,minClearToDiameterFactor:1});
 input.calculation.bars.provided={diameterMm:20,count:4};
 input.layout.startOffsetM=.04;input.layout.endOffsetM=.04;
 const level=input.project.levels.find(l=>l.id===host.levelId);
 const building=input.project.buildings.find(b=>b.id===level.buildingId);
 const result=await detailStraightReinforcement(input);
 if(result.status!=='calculated'||result.results.bars.length!==4||!result.results.generatedProject)throw new Error(name+': actual generation failed '+JSON.stringify(result.issues));
 // The ordinary tool leaves typeId null. Exercise the real IFC type path too,
 // keeping the other three bars untyped so the assertion cannot pass merely
 // because one standalone IfcReinforcingBarType exists in the file.
 const typedBarId=result.results.bars[0].id;
 const generated=result.results.generatedProject;
 if(!generated.bim.types.some(t=>t.id==='TYPE-REBAR'&&t.category==='rebar'))throw new Error('Synthetic rebar type missing');
 generated.bim.elements.find(e=>e.id===typedBarId).typeId='TYPE-REBAR';
 fs.writeFileSync(path.join(outDir,name+'.ifc'),exportBIMIFC(generated,{createdAt:'2026-12-08T00:00:00Z'}));
 cases.push({name,hostId:input.hostId,typedBarId,typeId:'TYPE-REBAR',input:{
  start,end,origin:[building.x,building.y,level.elevation],widthMm:350,heightMm:450,
  coverMm:25,stirrupDiameterMm:8,barDiameterMm:20,barCount:4,tensionFace:face,
  startOffsetM:.04,endOffsetM:.04
 },reportedBars:result.results.bars});
}
fs.writeFileSync(path.join(outDir,'cases.json'),JSON.stringify(cases,null,2)+'\n');
"""


def digest(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def git_value(root, *args):
    process = subprocess.run(['git', '-C', str(root), *args], capture_output=True, text=True)
    return process.stdout.strip() if process.returncode == 0 else None


def execute(project_root, artifact_dir):
    process = subprocess.run(
        ['node', '--input-type=module', '-e', FIXTURE_JS, str(project_root), str(artifact_dir)],
        cwd=project_root, capture_output=True, text=True,
    )
    if process.returncode:
        raise RuntimeError('JavaScript fixture generation failed: ' + process.stderr[-6000:])
    cases = json.loads((artifact_dir / 'cases.json').read_text())
    checks = 0

    def require(label, condition, detail=None):
        nonlocal checks
        checks += 1
        if not condition:
            raise AssertionError(label + ': ' + json.dumps(detail, ensure_ascii=False, default=str))

    def near(label, actual, expected, tolerance):
        require(label, math.isfinite(actual) and abs(actual - expected) <= tolerance,
                {'actual': actual, 'expected': expected, 'absoluteTolerance': tolerance})

    require('five-directed-host-fixtures', len(cases) == 5, len(cases))
    summaries = []
    for case in cases:
        name, source = case['name'], case['input']
        f = ifcopenshell.open(str(artifact_dir / (name + '.ifc')))
        logger = validate.json_logger()
        validate.validate(f, logger, express_rules=True)
        require(name + ': IFC4 full schema and EXPRESS', not logger.statements, logger.statements)
        host = next(b for b in f.by_type('IfcBeam') if b.Tag == case['hostId'])
        host_world = placement.get_local_placement(host.ObjectPlacement)
        inverse_host = np.linalg.inv(host_world)
        start, end = np.array(source['start']), np.array(source['end'])
        host_length = float(np.linalg.norm(end - start))
        expected_axis = (end - start) / host_length
        require(name + ': host world origin from source input',
                np.max(np.abs(host_world[:3, 3] - np.array(source['origin']) - start)) < 1e-8)
        require(name + ': host axis from source input',
                np.max(np.abs(host_world[:3, 2] - expected_axis)) < 1e-8)
        bars = sorted(f.by_type('IfcReinforcingBar'), key=lambda b: b.Tag)
        require(name + ': four actual IFC occurrences', len(bars) == source['barCount'], len(bars))
        types = f.by_type('IfcReinforcingBarType')
        require(name + ': exactly one actual reinforcing bar type', len(types) == 1, len(types))
        require(name + ': actual type native tag', types[0].Tag == case['typeId'], types[0].Tag)
        diameter = source['barDiameterMm'] / 1000
        first_x = (source['coverMm'] + source['stirrupDiameterMm'] + source['barDiameterMm'] / 2) / 1000
        width, height = source['widthMm'] / 1000, source['heightMm'] / 1000
        center_spacing = (width - 2 * first_x) / (source['barCount'] - 1)
        expected_y = first_x if source['tensionFace'] == 'bottom' else height - first_x
        bar_length = host_length - source['startOffsetM'] - source['endOffsetM']
        local_errors, world_errors = [], []
        typed_count = 0
        for i, bar in enumerate(bars):
            label = name + ':' + bar.Tag
            require(label + ': 14 IFC4 occurrence attributes in semantic order',
                    [bar.attribute_name(j) for j in range(len(bar))] == OCCURRENCE_ATTRIBUTES)
            require(label + ': unknown SteelGrade remains unset', bar.SteelGrade is None, bar.SteelGrade)
            near(label + ': independent nominal diameter', bar.NominalDiameter, diameter, 1e-12)
            near(label + ': independent analytic section area', bar.CrossSectionArea, math.pi * diameter**2 / 4, 1e-12)
            near(label + ': independent straight bar length', bar.BarLength, bar_length, 1e-8)
            host_relations = [r for r in bar.HasAssignments if r.is_a('IfcRelAssignsToProduct')]
            require(label + ': actual host relation points to this beam',
                    len(host_relations) == 1 and host_relations[0].RelatingProduct == host)
            type_relations = list(bar.IsTypedBy)
            if bar.Tag == case['typedBarId']:
                require(label + ': actual type relation',
                        len(type_relations) == 1 and type_relations[0].RelatingType == types[0])
                typed_count += 1
            else:
                require(label + ': other bars remain untyped', len(type_relations) == 0)
            world = placement.get_local_placement(bar.ObjectPlacement)
            bar_start = world[:3, 3]
            bar_end = bar_start + world[:3, 2] * bar.BarLength
            actual_start = (inverse_host @ np.r_[bar_start, 1])[:3]
            actual_end = (inverse_host @ np.r_[bar_end, 1])[:3]
            expected_start = np.array([first_x + i * center_spacing - width / 2,
                                       expected_y - height / 2, source['startOffsetM']])
            expected_end = expected_start.copy()
            expected_end[2] = host_length - source['endOffsetM']
            local_error = float(max(np.max(np.abs(actual_start - expected_start)),
                                    np.max(np.abs(actual_end - expected_end))))
            require(label + ': input-derived positions in actual IFC host frame', local_error < 1e-6, local_error)
            # Report/IFC agreement is an additional consistency check, separate
            # from the input-derived host-local oracle above.
            reported = next(b for b in case['reportedBars'] if b['id'] == bar.Tag)
            world_error = float(max(np.max(np.abs(bar_start - reported['start'])),
                                    np.max(np.abs(bar_end - reported['end']))))
            require(label + ': reported world endpoints match actual IFC', world_error < 1e-6, world_error)
            local_errors.append(local_error)
            world_errors.append(world_error)
        require(name + ': exactly one occurrence uses the real type', typed_count == 1)
        summaries.append({
            'case': name, 'hostId': case['hostId'], 'barCount': len(bars),
            'typedBarCount': typed_count, 'occurrenceAttributeCount': 14,
            'allSteelGradesUnset': True, 'ifc4SchemaAndExpressPassed': True,
            'maximumHostLocalEndpointErrorM': max(local_errors),
            'maximumReportedWorldEndpointErrorM': max(world_errors),
            'ifcSHA256': digest(artifact_dir / (name + '.ifc')),
        })
    return {'checkCount': checks, 'caseCount': len(summaries),
            'barCount': sum(s['barCount'] for s in summaries),
            'typedBarCount': sum(s['typedBarCount'] for s in summaries),
            'maximumHostLocalEndpointErrorM': max(s['maximumHostLocalEndpointErrorM'] for s in summaries),
            'maximumReportedWorldEndpointErrorM': max(s['maximumReportedWorldEndpointErrorM'] for s in summaries),
            'cases': summaries}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--project-root', type=Path, default=SCRIPT_ROOT,
                        help='Repository implementation to exercise; source files are read only.')
    parser.add_argument('--artifact-dir', type=Path,
                        default=SCRIPT_ROOT / 'artifacts/reinforcement-orientation-independent')
    parser.add_argument('--output', type=Path,
                        default=SCRIPT_ROOT / 'docs/reinforcement-orientation-independent-validation.json')
    args = parser.parse_args()
    project_root, artifact_dir, output = args.project_root.resolve(), args.artifact_dir.resolve(), args.output.resolve()
    artifact_dir.mkdir(parents=True, exist_ok=True)
    output.parent.mkdir(parents=True, exist_ok=True)
    dirty_status = git_value(project_root, 'status', '--porcelain', '--', *SOURCE_FILES)
    report = {
        'format': 'tensorarchitect-reinforcement-orientation-independent-validation',
        'execution': 'actually-executed',
        'checkedAt': datetime.now(timezone.utc).isoformat(),
        'sourceRevision': git_value(project_root, 'rev-parse', 'HEAD'),
        'sourceFilesHadUncommittedChanges': bool(dirty_status) if dirty_status is not None else None,
        'sourceHashes': {name: digest(project_root / name) if (project_root / name).is_file() else None for name in SOURCE_FILES},
        'validatorSHA256': digest(__file__),
        'versions': {'python': platform.python_version(), 'numpy': np.__version__, 'ifcopenshell': ifcopenshell.version},
        'scope': 'Five synthetic host orientations, twenty explicit straight bars and five real type assignments; no full reinforcement, anchorage or construction acceptance.',
        'oracle': 'Section centres and end distances independently derived from explicit input; actual IFC host placement inverted with IfcOpenShell; no embedded project JSON used as geometry evidence.',
        'engineeringApproved': False, 'regulatoryComplianceChecked': False, 'readyForConstruction': False,
    }
    try:
        missing = [name for name, value in report['sourceHashes'].items() if value is None]
        if missing:
            raise FileNotFoundError('Missing implementation files in --project-root: ' + ', '.join(missing))
        report.update(execute(project_root, artifact_dir))
        report['status'] = 'passed'
    except Exception as error:
        report.update(status='failed', error=str(error))
        output.write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
        print(json.dumps({'status': 'failed', 'error': str(error), 'report': str(output)}, ensure_ascii=False), file=sys.stderr)
        return 1
    output.write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
    print(json.dumps({key: report[key] for key in ['status', 'checkCount', 'caseCount', 'barCount', 'typedBarCount',
                                                 'maximumHostLocalEndpointErrorM', 'maximumReportedWorldEndpointErrorM']}, indent=2))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
