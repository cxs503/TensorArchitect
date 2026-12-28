#!/usr/bin/env python3
"""Re-run the existing synthetic BIM fixtures; independently check reduced eigenpairs.

The fixture prefix is reused from the registered test, not a separate solver.
The explicit delimiter makes fixture refactoring fail closed. No real project data.
"""
import json
from pathlib import Path
import subprocess

import numpy as np
from scipy.linalg import eigh

ROOT = Path(__file__).resolve().parents[2]
fixture = (ROOT / 'tests/structural/rc-bim-proportional-screen.test.mjs').read_text()
marker = 'function independent('
assert fixture.count(marker) == 1
prefix = fixture.split(marker, 1)[0].replace('../../dist/', './dist/')
js = prefix + '''
import {reviewBimBuildingModal} from './dist/core/structural/bim-building-modal.js';
import {assembleMultiSurfaceModalSystem} from './dist/core/structural/multi-surface-modal.js';
for(const cfg of [{bays:1,width:2,depth:3,height:3,pressure:1000,nodal:500,footings:true},{bays:2,width:3,depth:4,height:3.2,pressure:1000,nodal:500,footings:false}]){
 const f=fixture(cfg);
 const eq={...structuredClone(f.project.bim.elements.find(v=>v.category==='column')),id:'EQ-1',name:'Synthetic equipment',category:'equipment',typeId:'TYPE-EQUIPMENT',geometry:{kind:'box',x:0,y:cfg.depth,z:cfg.height,width:.2,depth:.3,height:.4,rotation:0},levelId:f.project.levels[1].id,properties:[{set:'TensorArchitectMassMount',name:'SupportObjectId',type:'text',value:'SLAB-2'},{set:'TensorArchitectMassMount',name:'FrameNodeId',type:'text',value:'N0-1-2'}]};
 f.project.bim.elements.push(eq);
 const {input:combinationInput,reaction}=await make(f),c=await runPreparedBimBuildingCombinations(combinationInput),model=c.report.combinations.results[0].request.model;
 const base={combinationInput,expectedCombinationReportSHA256:c.reportSHA256,modalReview:{caseId:'C',expectedCombinationResultSHA256:c.report.combinationResultSHA256,source:src,modeCount:6,surfaceMass:[...model.plates,...model.walls].map(v=>({id:v.id,densityKgPerM3:2500,source:src}))}};
 const results=[];
 for(const massKg of [0,1000,1200]){
  const input=structuredClone(base);
  if(massKg)input.modalReview.additionalNodalMass={sourceModelSHA256:c.report.projectSHA256,sourceRevision:c.report.sourceRevision,entries:[{objectId:eq.id,nodeId:'N0-1-2',massKg,source:src}]};
  const snapshot=structuredClone(input),a=await reviewBimBuildingModal(input),m=a.report.modal;
  assert.deepEqual(input,snapshot);
  const sys=await assembleMultiSurfaceModalSystem(m.request);
  results.push({massKg,K:sys.K.map(r=>Array.from(r)),M:sys.M.map(r=>Array.from(r)),free:sys.s.free,frequencies:m.result.modes.map(v=>v.frequencyHz),represented:m.result.mass.representedKg,receipt:a.report.additionalMassAttachmentReview,staticSHA:m.staticResultSHA256,reportSHA:a.reportSHA256,execution:m.result.execution});
 }
 console.log(JSON.stringify({cfg,reaction,expectedReaction:1.5*f.vertical,memberCount:f.members.length,results}));
}
'''
raw = subprocess.check_output(['node', '--input-type=module', '-e', js], cwd=ROOT, text=True)
summary = []
for line in raw.splitlines():
    d = json.loads(line)
    rows = d['results']
    k0, m0 = np.array(rows[0]['K']), np.array(rows[0]['M'])
    report = dict(config=d['cfg'], members=d['memberCount'], reactionN=d['reaction'], expectedReactionN=d['expectedReaction'], revisions=[])
    assert abs(d['reaction'] - d['expectedReaction']) < 1e-7
    assert len({a['reportSHA'] for a in rows}) == 3
    for a in rows:
        k, m = np.array(a['K']), np.array(a['M'])
        hz = np.sqrt(eigh(k, m, subset_by_index=[0, 5], eigvals_only=True, driver='gvx')) / (2*np.pi)
        err = float(max(abs(hz/np.array(a['frequencies'])-1)))
        delta = m-m0
        diagonal = np.diag(delta)
        mass = a['massKg']
        assert err < 1e-7 and np.array_equal(k, k0) and a['staticSHA'] == rows[0]['staticSHA']
        assert np.allclose(np.array(a['represented'])-rows[0]['represented'], mass, rtol=0, atol=1e-7)
        assert np.count_nonzero(delta) == (3 if mass else 0)
        assert np.allclose(diagonal[diagonal != 0], mass, rtol=0, atol=1e-7)
        assert not np.any(delta-np.diag(diagonal))
        if mass:
            assert a['receipt']['spectrumCandidateEligible'] and not a['receipt']['physicalAttachmentVerified']
        report['revisions'].append(dict(massKg=mass, firstModeHz=float(hz[0]), maxSixModeRelativeError=err, changedMassEntries=int(np.count_nonzero(delta)), massClosureRelativeError=a['execution']['massClosureRelativeError'], staticSHA=a['staticSHA'], reportSHA=a['reportSHA']))
    summary.append(report)
assert len(summary) == 2
print(json.dumps(dict(scope='Independent reduced eigensolve, not independent element assembly or engineering approval', cases=summary), indent=2))
