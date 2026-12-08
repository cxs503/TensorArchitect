#!/usr/bin/env python3
"""Actual native IFC/CAD inspection of the synthetic straight-bar production path.

The reference numbers use the explicit rectangular host and elementary geometry.
The native exporter/JSON is not used as the geometric oracles for IFC or DXF.
"""
import hashlib
import json
import math
import os
from pathlib import Path
import platform
import subprocess
from datetime import datetime, timezone

import ezdxf
import ifcopenshell
import ifcopenshell.geom
import ifcopenshell.util.placement
import ifcopenshell.util.shape
import ifcopenshell.util.unit
import ifcopenshell.validate
import numpy as np

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / 'artifacts/reinforcement-independent'
REPORT = ROOT / 'docs/reinforcement-independent-validation.json'


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    js = r"""
import fs from 'node:fs';
import {listReinforcementDesignTools} from './dist/core/reinforcement-design.js';
import {createDesignProduction,createProductionTask,createProductionDelivery} from './dist/core/design-production.js';
const input=listReinforcementDesignTools()[0].inputExample;
const w=createDesignProduction({project:input.project});
w.tasks=[createProductionTask('structure.rc.detailing.straight',{taskId:'straight-bars',project:input.project,example:true})];
const delivery=await createProductionDelivery(w,{createdAt:'2026-12-08T00:00:00Z'});
for(const f of delivery.files){const target='artifacts/reinforcement-independent/'+f.name;fs.mkdirSync(target.slice(0,target.lastIndexOf('/')),{recursive:true});fs.writeFileSync(target,f.content);}
fs.writeFileSync('artifacts/reinforcement-independent/production-delivery.zip',delivery.bytes);
"""
    subprocess.run(['node', '--input-type=module', '-e', js], cwd=ROOT, check=True)
    model_file = OUT / 'tasks/straight-bars/generated-model.ifc'
    f = ifcopenshell.open(str(model_file))
    checks = []

    def require(name, condition, detail=None):
        checks.append({'id': name, 'passed': bool(condition), 'detail': detail})
        if not condition:
            raise AssertionError(name + ': ' + str(detail))

    def near(name, actual, expected, tolerance=1e-8):
        require(name, math.isfinite(actual) and abs(actual - expected) <= tolerance,
                {'actual': actual, 'expected': expected, 'absoluteTolerance': tolerance})

    logger = ifcopenshell.validate.json_logger()
    ifcopenshell.validate.validate(f, logger, express_rules=True)
    require('ifc4-full-schema-and-express', not logger.statements, logger.statements)
    near('ifc-length-unit-m', ifcopenshell.util.unit.calculate_unit_scale(f), 1)
    bars = sorted(f.by_type('IfcReinforcingBar'), key=lambda b: b.Tag)
    require('four-actual-reinforcing-products', len(bars) == 4)
    settings = ifcopenshell.geom.settings()
    settings.set('use-world-coords', True)
    settings.set('mesher-linear-deflection', 1e-7)
    settings.set('mesher-angular-deflection', .01)
    expected_length = 22.725 - 1.275 - .04 - .04
    expected_volume = math.pi * .01**2 * expected_length
    # Independent local bar spacing: (350 - 2*(25+8) - 4*20)/3 = 68 mm.
    for i, bar in enumerate(bars):
        near(f'bar-{i}-diameter', bar.NominalDiameter, .02)
        near(f'bar-{i}-area', bar.CrossSectionArea, math.pi * .01**2, 1e-12)
        near(f'bar-{i}-length', bar.BarLength, expected_length)
        solids = [item for rep in bar.Representation.Representations for item in rep.Items]
        require(f'bar-{i}-actual-solid-type', len(solids) == 1 and solids[0].is_a('IfcExtrudedAreaSolid'))
        solid = solids[0]
        require(f'bar-{i}-analytic-circle', solid.SweptArea.is_a('IfcCircleProfileDef'))
        near(f'bar-{i}-solid-radius', solid.SweptArea.Radius, .01)
        near(f'bar-{i}-solid-depth', solid.Depth, expected_length)
        place = ifcopenshell.util.placement.get_local_placement(bar.ObjectPlacement)
        near(f'bar-{i}-world-x', place[0, 3], 13.315)
        near(f'bar-{i}-world-y', place[1, 3], 14 + (.043 + i*.088) - .175)
        near(f'bar-{i}-world-z', place[2, 3], 3.125 + .043 - .225)
        require(f'bar-{i}-world-axis', np.allclose(place[:3, 2], [1, 0, 0], atol=1e-10))
        hosts = [rel.RelatingProduct for rel in bar.HasAssignments if rel.is_a('IfcRelAssignsToProduct')]
        require(f'bar-{i}-host-reference', len(hosts) == 1 and hosts[0].Tag == 'BIM-L01-beam-1')
        mesh = ifcopenshell.geom.create_shape(settings, bar).geometry
        near(f'bar-{i}-OCC-tessellated-volume', ifcopenshell.util.shape.get_volume(mesh), expected_volume, expected_volume*2e-5)
    index = json.loads((OUT/'drawing-index.json').read_text())
    section = next(s for s in index if '截面定位' in s['title'])
    require('section-scale-1-to-5', section['scaleLabel'] == '1:5')
    doc = ezdxf.readfile(OUT/section['dxf'])
    require('dxf-audit', not doc.audit().has_errors)
    require('dxf-mm-units', doc.header['$INSUNITS'] == 4)
    circles = sorted(doc.modelspace().query('CIRCLE'), key=lambda c: c.dxf.center.x)
    require('four-dxf-circles', len(circles) == 4)
    for i, c in enumerate(circles):
        near(f'dxf-circle-{i}-real-diameter-mm', c.dxf.radius*2*5, 20)
    near('dxf-circle-center-spacing-mm', (circles[1].dxf.center.x-circles[0].dxf.center.x)*5, 88)
    labels = [t.dxf.text for t in doc.modelspace().query('TEXT')]
    require('dimension-values-derived-from-host', '350' in labels and '450' in labels)
    result = {'status': 'passed', 'execution': 'actually-executed', 'checkedAt': datetime.now(timezone.utc).isoformat(),
              'sourceRevision': os.environ.get('SOURCE_REVISION', subprocess.check_output(['git','rev-parse','HEAD'],cwd=ROOT,text=True).strip()),
              'scope': 'Explicit synthetic straight reinforcing bars only; no anchorage, stirrup or complete member design acceptance',
              'versions': {'python': platform.python_version(), 'ifcopenshell': ifcopenshell.version, 'ezdxf': ezdxf.__version__},
              'sourceHashes': {name:hashlib.sha256((ROOT/name).read_bytes()).hexdigest() for name in ['dist/core/reinforcement-design.js','dist/core/structural-design.js','dist/core/bim-model.js','dist/core/production-tools.js','dist/core/building-io.js','dist/core/bim-schema.js','dist/core/production-drawings.js','dist/core/design-production.js','scripts/validate-reinforcement-independent.py']},
              'checks': checks, 'checkCount': len(checks), 'engineeringApproved': False, 'readyForConstruction': False}
    REPORT.write_text(json.dumps(result, ensure_ascii=False, indent=2)+'\n')
    print(json.dumps({'status': result['status'], 'checks': len(checks), 'report': str(REPORT)}))


if __name__ == '__main__':
    try:
        main()
    except Exception as exc:
        REPORT.write_text(json.dumps({'status':'failed','execution':'actually-executed','error':str(exc),'readyForConstruction':False},indent=2)+'\n')
        raise
