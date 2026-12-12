"""Actual finite DXF axis witnesses to current editable native BIM and same-revision CAD."""
import copy
import hashlib
import importlib.util
import json
from pathlib import Path
import subprocess
import tempfile
import unittest

import ezdxf

ROOT = Path(__file__).resolve().parents[2]
CLI = ROOT/'scripts/project-acceptance/reviewed-grid-delivery.mjs'
spec = importlib.util.spec_from_file_location('grid_review', CLI.with_name('dxf-grid-interval-review.py'))
review = importlib.util.module_from_spec(spec)
spec.loader.exec_module(review)


def sha(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()


class ReviewedGridDelivery(unittest.TestCase):
    def test_real_source_to_native_axes(self):
        checks, max_error, negatives = 0, 0., 0
        def close(a,b):
            nonlocal checks,max_error
            checks+=1; max_error=max(max_error,abs(a-b));self.assertLessEqual(abs(a-b),1e-8)
        for unit, factor, fmt in [(6,1.,'asc'),(4,.001,'bin')]:
            with self.subTest(unit=unit), tempfile.TemporaryDirectory() as directory:
                root=Path(directory)
                def write(name,v):
                    p=root/name;p.write_text(json.dumps(v),encoding='utf-8');return p
                def node(code,*args):
                    r=subprocess.run(['node','--input-type=module','-e',code,*map(str,args)],cwd=ROOT,capture_output=True,text=True)
                    self.assertEqual(r.returncode,0,r.stderr);return r.stdout
                project=root/'project.json'
                node("""import fs from 'node:fs';import {createBimProject} from './dist/core/bim-model.js';fs.writeFileSync(process.argv[1],JSON.stringify(createBimProject({id:'PUBLIC-GRID',width:24,depth:20,floorCount:2})));""",project)
                base=json.loads(project.read_text());b=base['buildings'][0]
                doc=ezdxf.new('R2013',units=unit);m=doc.modelspace()
                def pt(x,y):return ((100+x)/factor,(200+y)/factor)
                pairs=[];grids=[];roles=[]
                for axis,positions in [('x',[4,8]),('y',[3,6])]:
                    def pos(v,t):return pt(v,t) if axis=='x' else pt(t,v)
                    handles=[];dimensions=[]
                    for i,v in enumerate(positions):
                        h=m.add_line(pos(v,0 if i==0 else 10),pos(v,10 if i==0 else 0)).dxf.handle;handles.append(h)
                        roles.append({'handle':h,'role':'finite-axis','reference':'Explicit synthetic axis'})
                        grids.append({'handle':h,'id':f'G-{axis}-{i}','name':f'{axis.upper()}{i+1}','axis':axis,'position':v,'reference':'Explicit independent synthetic coordinate'})
                    for t in (2,8):
                        dim=m.add_linear_dim(base=pos(positions[1]+1,t),p1=pos(positions[0],t),p2=pos(positions[1],t),angle=0 if axis=='x' else 90,text='999');dim.render();dimensions.append(dim.dimension.dxf.handle)
                    pairs.append({'axisHandles':handles,'dimensionHandles':dimensions})
                unused=m.add_line(pt(12,0),pt(12,10)).dxf.handle
                source=root/'source.dxf';doc.saveas(source,fmt=fmt);source_hash=sha(source)
                selection=write('selection.json',{'sourceSHA256':source_hash,'selectionSource':'Public synthetic selection','intervals':pairs})
                role_path=write('roles.json',{'sourceSHA256':source_hash,'selectionSHA256':sha(selection),'unitEvidenceSHA256':None,'reviewSource':'Public synthetic explicit roles','axes':roles})
                r=review.inspect(source,source_hash,selection,sha(selection),axis_review_path=role_path,axis_review_sha256=sha(role_path))
                self.assertTrue(r['allSelectedGeometryConsistent']);rp=write('report.json',r)
                d={'projectId':base['id'],'projectRevision':base['revision'],'projectSHA256':sha(project),'sourceSHA256':source_hash,'reportSHA256':sha(rp),'buildingId':b['id'],'translation':[-100,-200],'reference':'Explicit synthetic local coordinate placement','levels':[{'id':l['id'],'elevation':l['elevation'],'reference':'Explicit synthetic existing level elevation'} for l in base['levels']], 'grids':grids}
                dp=write('decision.json',d);out=root/'out'
                def run(path,decision=dp,report=rp,proj=project):
                    return subprocess.run(['node',str(CLI),str(proj),str(decision),sha(decision),str(source),str(report),str(path)],cwd=ROOT,capture_output=True,text=True)
                result=run(out);self.assertEqual(result.returncode,0,result.stderr)
                model=json.loads((out/'model.json').read_text());man=json.loads((out/'grid-level-source-map.json').read_text());index=json.loads((out/'BIM-drawings-index.json').read_text())
                self.assertEqual(model['revision'],base['revision']+1);self.assertEqual(model['levels'],base['levels']);self.assertEqual(model['spaces'],base['spaces']);self.assertFalse(man['engineeringApproved']);self.assertIn(unused,man['unselectedLineHandles']);self.assertEqual(len(man['mapping']),4)
                for g in model['bim']['authoring']['grids']:
                    expected=next(v for v in grids if v['id']==g['id']);close(g['position'],expected['position'])
                for f in man['files']:self.assertEqual(sha(out/f['name']),f['sha256'])
                for sheet in index['sheets']:
                    cad=ezdxf.readfile(out/sheet['dxf']);self.assertFalse(cad.audit().errors)
                    if sheet['view']['kind']!='plan':
                        level_lines={}
                        for e in cad.modelspace():
                            if e.dxftype()=='LINE' and e.has_xdata('TA_BIM'):
                                tags=dict(t.value.split('=',1) for t in e.get_xdata('TA_BIM') if t.code==1000)
                                if tags.get('role')=='level-marker':level_lines[tags['levelId']]=e
                        self.assertEqual(set(level_lines),{l['id'] for l in base['levels']})
                        for l in base['levels']:close(level_lines[l['id']].dxf.start.y/1000,l['elevation'])
                        continue
                    seen=set()
                    for e in cad.modelspace():
                        if e.dxftype()!='LINE' or not e.has_xdata('TA_BIM'):continue
                        tags=dict(t.value.split('=',1) for t in e.get_xdata('TA_BIM') if t.code==1000)
                        if tags.get('role')!='grid':continue
                        g=next(v for v in grids if v['id']==tags['objectId']);seen.add(g['id']);k=0 if g['axis']=='x' else 1;offset=b['x'] if k==0 else b['y']
                        close(e.dxf.start[k]/1000,g['position']+offset);close(e.dxf.end[k]/1000,g['position']+offset)
                    self.assertEqual(seen,{g['id'] for g in grids})
                    if sheet['view']['levelId']==base['levels'][0]['id']:
                        e=next(e for e in cad.modelspace() if e.dxftype()=='LINE' and e.has_xdata('TA_BIM') and 'objectId=G-x-0' in [t.value for t in e.get_xdata('TA_BIM')] and 'role=grid' in [t.value for t in e.get_xdata('TA_BIM')]);handle=e.dxf.handle;old=e.dxf.start.x
                        e.dxf.start=(old+10,e.dxf.start.y,e.dxf.start.z);cad_path=root/'cad-edited.dxf';cad.saveas(cad_path);close(ezdxf.readfile(cad_path).entitydb[handle].dxf.start.x,old+10)
                edited=root/'edited.json';edited_cad=root/'edited.dxf'
                info=json.loads(node("""import fs from 'node:fs';import {importBIMIFC,exportBIMIFC} from './dist/core/bim-exchange.js';import {normalizeBuildingProject} from './dist/core/building-project.js';import {applyAuthoringCommands} from './dist/core/bim-authoring-commands.js';import {exportBimDrawingDXF} from './dist/core/bim-drawings.js';const [m,i,e,d]=process.argv.slice(1);const p=normalizeBuildingProject(JSON.parse(fs.readFileSync(m,'utf8')));const r=importBIMIFC(fs.readFileSync(i,'utf8'));if(r.validation.status!=='passed'||JSON.stringify(r.project)!==JSON.stringify(p))throw Error('IFC native roundtrip mismatch');const q=applyAuthoringCommands(p,[{op:'update',collection:'grids',id:'G-x-0',changes:{position:4.1}}],{expectedRevision:p.revision});fs.writeFileSync(e,JSON.stringify(q));const reopened=normalizeBuildingProject(JSON.parse(fs.readFileSync(e,'utf8')));const n=importBIMIFC(exportBIMIFC(reopened));if(n.validation.status!=='passed'||JSON.stringify(n.project)!==JSON.stringify(reopened))throw Error('Edited IFC roundtrip mismatch');fs.writeFileSync(d,exportBimDrawingDXF(reopened,{kind:'plan',levelId:reopened.levels[0].id}));console.log(JSON.stringify({position:reopened.bim.authoring.grids.find(g=>g.id==='G-x-0').position}));""",out/'model.json',out/'model.ifc',edited,edited_cad))
                close(info['position'],4.1);cad=ezdxf.readfile(edited_cad);self.assertFalse(cad.audit().errors)
                match=[]
                for e in cad.modelspace():
                    if e.dxftype()=='LINE' and e.has_xdata('TA_BIM'):
                        tags=dict(t.value.split('=',1) for t in e.get_xdata('TA_BIM') if t.code==1000)
                        if tags.get('objectId')=='G-x-0' and tags.get('role')=='grid':match.append(e)
                self.assertEqual(len(match),1);close(match[0].dxf.start.x/1000,4.1+b['x']);self.assertEqual(sha(source),source_hash);self.assertEqual(sha(out/'model.json'),man['modelSHA256'])
                for defect in ('stale','coordinate','axis','missing-level','elevation','duplicate','rotation','stub','single-dimension','duplicate-dimension','report-source'):
                    bad=copy.deepcopy(d);br=copy.deepcopy(r);brp=rp
                    if defect=='stale':bad['projectRevision']-=1
                    elif defect=='coordinate':bad['grids'][0]['position']+=.01
                    elif defect=='axis':bad['grids'][0]['axis']='y'
                    elif defect=='missing-level':bad['levels'].pop()
                    elif defect=='elevation':bad['levels'][0]['elevation']+=.01
                    elif defect=='duplicate':bad['grids'][1]['id']=bad['grids'][0]['id']
                    elif defect=='rotation':br['records'][0]['axisEndpointsMetres'][0][1][0]+=.1
                    elif defect=='stub':br['records'][0]['axisRoles'][0]['role']='symbol-stub'
                    elif defect=='single-dimension':br['records'][0]['checks'].pop()
                    elif defect=='duplicate-dimension':br['records'][0]['dimensionHandles'][1]=br['records'][0]['dimensionHandles'][0]
                    elif defect=='report-source':br['sourceSHA256']='0'*64
                    if br!=r:brp=write('bad-report.json',br);bad['reportSHA256']=sha(brp)
                    bp=write('bad.json',bad);target=root/defect;rejected=run(target,bp,brp);self.assertNotEqual(rejected.returncode,0,defect);self.assertFalse(target.exists(),defect);negatives+=1
        print(f'2 actual DXFs, 4 grids x 2 existing levels per case, 12 CAD sheets, {checks} independent scalar checks, max {max_error:.17g}, {negatives} rejected mutations')


if __name__=='__main__':unittest.main()
