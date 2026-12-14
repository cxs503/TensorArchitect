"""WP-011 fixed public rev3 candidate calculation appendix; never approval.
Usage: python rebar_candidate_reanalysis_book.py IFC REANALYSIS_JSON DRAWING_DIR OUT_DIR
Requires existing WP-011 exchange/dimension readers, numpy, ezdxf and Node.
"""
import csv
import json
import math
import subprocess
import sys
from pathlib import Path

import numpy as np
from rebar_candidate_calculation_audit import source_data, audit
from rebar_candidate_exchange import need, sha
from rebar_candidate_layer_dimensions import layer_data, verify_sheet


def digest(value):
    code = "const c=v=>v===null||typeof v!=='object'?JSON.stringify(v):Array.isArray(v)?'['+v.map(c).join(',')+']':'{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+c(v[k])).join(',')+'}';console.log(require('crypto').createHash('sha256').update(c(JSON.parse(require('fs').readFileSync(0,'utf8')))).digest('hex'));"
    return subprocess.check_output(['node', '-e', code], input=json.dumps(value, allow_nan=False).encode()).decode().strip()


def balance(case, r, model_sha, rev):
    q = case['recoveryInput']['feedbackInput']; m = q['model']; f = r['feedback']
    need(r['sourceRevision'] == f['sourceRevision'] == rev and r['sourceModelSHA256'] == f['sourceModelSHA256'] == model_sha, 'stale case')
    need(q['expectedSourceRevision'] == rev and q['expectedSourceModelSHA256'] == model_sha and digest(m) == q['expectedModelSHA256'] == r['modelSHA256'], 'case model identity')
    need(digest(r) == case['expectedRecoverySHA256'] and digest(f) == case['recoveryInput']['expectedFeedbackSHA256'], 'case result identity')
    need(f['status'] == 'partial-linear-full-contact' and not any(r[k] for k in ('engineeringApproved','regulatoryComplianceChecked','readyForConstruction')), 'unsupported or approved case')
    frame = m['frame']; load, = frame['loadCases']; need(load['id'] == case['caseId'] == r['loadCase']['id'], 'case id')
    need(not load['memberLoads'] and not load.get('gravity') and not frame['combinations'], 'unsupported load type')
    need(not any(any(n['force']) for n in m['wall']['nodes']) and m['plate']['foundationModulusNPerM3'] == 0, 'unsupported additional load or support')
    need(not any(any(n['localReaction']) for n in f['wallNodes']+f['plateNodes']), 'unsupported local reactions')
    pos = {n['id']:np.array(n['position']) for n in frame['nodes']}; nodes = {n['id']:n for n in f['frameNodes']}
    origin = np.mean(list(pos.values()),axis=0); forces=[]; moments=[]; work=0.; down=0.
    def add(p, force, moment):
        forces.append(np.array(force)); moments.append(np.cross(p-origin,force)+moment)
    for v in load['nodalLoads']:
        i=v['nodeId']; add(pos[i],v['forces'],v['moments']); work+=np.dot(v['forces']+v['moments'],nodes[i]['displacement']); down-=v['forces'][2]
    pp={n['id']:np.array([n['xM'],n['yM'],m['elevationM']]) for n in m['plate']['nodes']}; pu={n['id']:n['localDisplacement'][0] for n in f['plateNodes']}
    for e in m['plate']['elements']:
        ids=e['nodeIds']; xy=np.array([pp[i] for i in ids]); edges=np.roll(xy,-1,axis=0)-xy
        need(len(ids)==4 and np.linalg.norm(edges[0]+edges[2])<1e-10 and np.linalg.norm(edges[1]+edges[3])<1e-10 and abs(np.dot(edges[0],edges[1]))<1e-10, 'nonrectangular plate')
        p=e['pressurePa']*np.linalg.norm(np.cross(edges[0],edges[1])); add(xy.mean(axis=0),[0,0,-p],[0,0,0]); work+=p*np.mean([pu[i] for i in ids]); down+=p
    for i,n in nodes.items(): add(pos[i],n['reaction'][:3],n['reaction'][3:])
    pressure_error=0.; soil=0.; feet=[]
    for t in f['footings']:
        L,B=t['lengthM'],t['widthM']; p=np.array(t['cornerPressurePa']).reshape(2,2); need(np.min(p)>=0,'tensile contact')
        # Integrate affine pressure over rectangular contact analytically.
        resultant=np.array([p.mean()*L*B,(p[:,1]-p[:,0]).mean()*L*B*B/12,-(p[1,:]-p[0,:]).mean()*L*B*L/12]); pressure_error=max(pressure_error,float(np.max(np.abs(resultant-t['centerReaction'])))); soil-=.5*np.dot(resultant,t['centerDisplacement']); feet.append(dict(case=case['caseId'],footing=t['id'],vertical_N=float(resultant[0]),Mx_Nm=float(resultant[1]),My_Nm=float(resultant[2]),min_Pa=float(p.min()),max_Pa=float(p.max())))
    energy=sum(x['strainEnergyJ'] for x in r['frameMembers']+r['wallElements'])+sum(x['bendingEnergyJ']+x['shearEnergyJ'] for x in r['plateElements'])
    force=float(np.linalg.norm(np.sum(forces,axis=0))); moment=float(np.linalg.norm(np.sum(moments,axis=0))); energy_error=float(abs(2*(energy+soil)-work)); need(force<1e-6 and moment<1e-6 and pressure_error<1e-6 and energy_error<1e-8,'independent equilibrium/energy mismatch')
    return dict(case=case['caseId'],frame_members=len(r['frameMembers']),plate_elements=len(r['plateElements']),wall_elements=len(r['wallElements']),footings=len(feet),downward_N=float(down),reaction_N=float(sum(n['reaction'][2] for n in nodes.values())),force_error_N=force,moment_error_Nm=moment,pressure_resultant_error=pressure_error,external_work_J=float(work),strain_energy_J=float(energy),soil_energy_J=float(soil),energy_error_J=energy_error,max_plate_displacement_mm=float(max(abs(x) for x in pu.values())*1000)), feet


def table(path, rows):
    with path.open('w',newline='') as f:
        w=csv.DictWriter(f,fieldnames=list(rows[0])); w.writeheader(); w.writerows(rows)
    with path.open(newline='') as f: need(list(csv.DictReader(f))==[{k:str(v) for k,v in r.items()} for r in rows],'table readback')


def run(ifc, analysis, drawings, out):
    ifc,analysis,drawings,out=map(Path,(ifc,analysis,drawings,out)); j=json.loads(analysis.read_text()); project,rows,psets=source_data(ifc); review=audit(project,rows,psets)
    rev=project['revision']; model_sha=digest(project); need(rev==j['candidateRevision']==3 and model_sha==j['candidateModelSHA256'],'candidate model identity'); need(j['status']=='sampled-demand-replayed' and not any(j[k] for k in ('engineeringApproved','geometryReviewed','wholeBuildingVerified','physicalBIMWriteback','steelStiffnessMassAndLoadsVerified')),'candidate status')
    bars={e['id']:e for e in project['bim']['elements'] if e['category']=='rebar'}; need(len(j['candidateBars'])==len(bars)==98 and bars=={e['id']:e for e in j['candidateBars']} and digest(j['candidateBars'])==j['candidateBarsSHA256'],'candidate bars')
    cases=j['modelInputs']['cases']; recoveries=j['recoveries']; need(len(cases)==len(recoveries)==2 and len({c['caseId'] for c in cases})==2,'case coverage')
    summaries=[]; feet=[]
    for c,r in zip(cases,recoveries):
        s,t=balance(c,r,model_sha,rev); summaries.append(s); feet.extend(t)
    groups,_=layer_data(ifc); drawing_checks={}; file_hashes={}
    for g in groups:
        p=drawings/(g['host']+'-'+g['layer']+'.dxf'); drawing_checks[p.name]=verify_sheet(p,g); file_hashes[p.name]=sha(p)
    layer_map={(v['objectId'],v['layer']):v for v in j['layers']}; need(len(layer_map)==len(j['layers'])==len(groups)==8,'layer coverage')
    quantities=[]
    for q in review['quantity_groups']:
        l=layer_map[q['host'],q['layer']]; need(l['count']==q['count'] and l['passed'] is True,'layer count or status'); quantities.append(dict(**q,effective_pitch_mm=l['effectivePitchMm'],required_mm2_per_m=l['requiredAreaMm2PerM'],provided_mm2_per_m=l['providedAreaMm2PerM']))
    out.mkdir(parents=True,exist_ok=False); table(out/'case_balance.csv',summaries); table(out/'foundation_contact.csv',feet); table(out/'layer_quantity_demand.csv',quantities)
    receipt=dict(scope='fixed public synthetic calculation appendix; historical reference drawings, not approved construction',candidate_revision=rev,candidate_model_sha256=model_sha,historical_bar_analysis_revision=review['analysis_source_revision'],candidate_ifc_sha256=sha(ifc),candidate_reanalysis_sha256=sha(analysis),candidate_schedule_sha256=j['scheduleSHA256'],drawing_files_sha256=file_hashes,drawing_checks=drawing_checks,case_balance=summaries,output_files_sha256={p.name:sha(p) for p in out.glob('*.csv')},whole_building_verified=False,engineering_approved=False,formal_calculation_book_allowed=False,limitations=['One level and one wall membrane only; no multi-storey frame-wall-plate analysis.','Drawings explicitly retain historical analysis rev1; no production adoption or new drawing approval.','Independent checks of retained results, not new solver execution. No steel mass/stiffness, combinations, seismic, anchorage or actual geotechnical parameters.'])
    (out/'receipt.json').write_text(json.dumps(receipt,indent=2)+'\n'); return receipt


if __name__=='__main__': print(json.dumps(run(*sys.argv[1:]),indent=2))
