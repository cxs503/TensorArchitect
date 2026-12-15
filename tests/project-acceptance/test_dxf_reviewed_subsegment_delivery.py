"""Actual source subsegments, explicitly empty openings and native editable delivery."""
import copy
import hashlib
import importlib.util
import json
import math
from pathlib import Path
import subprocess
import tempfile
import unittest

import ezdxf

ROOT = Path(__file__).resolve().parents[2]
CLI = ROOT/'scripts/project-acceptance/reviewed-floor-delivery.mjs'
spec = importlib.util.spec_from_file_location('review', CLI.with_name('dxf-room-wall-opening-review.py'))
review = importlib.util.module_from_spec(spec)
spec.loader.exec_module(review)


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


class SubsegmentDelivery(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)

    def write(self, name, data):
        p = self.root/name
        p.write_text(json.dumps(data), encoding='utf-8')
        return p

    def node(self, code, *args):
        r = subprocess.run(['node','--input-type=module','-e',code,*map(str,args)],cwd=ROOT,capture_output=True,text=True)
        self.assertEqual(r.returncode,0,r.stderr)
        return r.stdout

    def fixture(self, unit=6, angle=0, fmt='asc'):
        factor=.001 if unit==4 else 1.
        d=ezdxf.new('R2013',units=unit); b=d.blocks.new('ROOM')
        corners=[(0,0),(6,0),(6,4),(0,4)]
        def line(a,c): return b.add_line(tuple(x/factor for x in a),tuple(x/factor for x in c))
        long=b.add_lwpolyline([(-1/factor,0),(7/factor,0),(7/factor,1/factor)])
        boundary=[line(a,c) for a,c in zip(corners[1:],corners[2:]+corners[:1])]
        walls=[]
        for a,c in zip(corners,corners[1:]+corners[:1]):
            dx,dy=c[0]-a[0],c[1]-a[1]; length=math.hypot(dx,dy)
            n=(dy/length*.2,-dx/length*.2)
            walls.append((line(a,c),line((a[0]+n[0],a[1]+n[1]),(c[0]+n[0],c[1]+n[1]))))
        g=d.blocks.new('GROUP');nested=g.add_blockref('ROOM',(0,0,0),dxfattribs={'rotation':angle})
        top=d.modelspace().add_blockref('GROUP',(10/factor,20/factor,3/factor))
        def path(e):return [top.dxf.handle,nested.dxf.handle,e.dxf.handle]
        source=self.root/'source.dxf';d.saveas(source,fmt=fmt)
        theta=math.radians(angle)
        uv=lambda x:[x*math.cos(theta),x*math.sin(theta)]
        item={'handlePath':path(long),'segmentIndex':0,'interval':[.125,.875],'expectedEndpointsMetres':[uv(0),uv(6)]}
        bind={'sourceSHA256':sha(source),'unitEvidenceSHA256':None}
        plane=self.write('plane.json',{**bind,'frameId':'public','source':'public','reviewState':'confirmed','reviewReference':'synthetic','originMetres':[10,20,3],'uAxis':[1,0,0],'vAxis':[0,1,0]})
        bind['projectionEvidenceSHA256']=sha(plane)
        sel={**bind,'selectionSource':'explicit finite room segment','outer':[item,*map(path,boundary)],'holes':[]}
        return source,plane,sel,[[path(a),path(c)] for a,c in walls]

    def report(self, source, plane, sel, pairs, opening_override=None):
        selection=self.write('room.json',sel)
        bind={k:sel[k] for k in ('sourceSHA256','unitEvidenceSHA256','projectionEvidenceSHA256')}
        bind['boundarySelectionSHA256']=sha(selection)
        wall=self.write('wall.json',{**bind,'selectionSource':'explicit walls','pairs':pairs})
        bind['wallSelectionSHA256']=sha(wall)
        openings=self.write('openings.json',opening_override if opening_override is not None else {**bind,'selectionSource':'synthetic reviewed no openings','openings':[]})
        return review.inspect(source,selection,sha(selection),plane,sha(plane),wall,sha(wall),openings,sha(openings))

    def test_actual_no_opening_delivery_and_edit(self):
        maximum=0.; checks=0
        def close(a,b):
            nonlocal maximum,checks
            maximum=max(maximum,abs(a-b));checks+=1;self.assertLessEqual(abs(a-b),1e-8)
        for unit,angle,fmt in [(6,0,'asc'),(4,37,'bin')]:
            source,plane,selection,pairs=self.fixture(unit,angle,fmt)
            original=source.read_bytes();report=self.report(source,plane,selection,pairs)
            room=report['roomWallReview']['roomBoundary'];self.assertEqual(report['openingRecords'],[])
            edge=next(e for e in room['rings'][0]['edges'] if 'nativeSegmentInterval' in e)
            close(math.dist(*edge['candidateEndpoints']),6);close(room['netAreaM2'],24);close(room['perimeterM'],20)
            self.assertEqual(edge['nativeSegmentInterval'],[.125,.875])
            close(math.dist(*edge['nativeSegmentWorldMetres']),8)
            self.assertTrue(all(x<=1e-8 for x in edge['endpointDisplacementM']))
            unselected=next(x for x in room['selectionScope']['unselectedGeometry'] if x['handlePath']==edge['handlePath'])
            self.assertEqual(unselected['unselectedSegments'],[{'segmentIndex':0,'interval':[0.,.125]},{'segmentIndex':0,'interval':[.875,1.]},{'segmentIndex':1,'interval':[0.,1.]}])
            project=self.root/f'base-{unit}.json'
            self.node("""import fs from 'node:fs';import {createBimProject} from './dist/core/bim-model.js';import {normalizeBuildingProject} from './dist/core/building-project.js';const p=createBimProject({id:'PUBLIC-SUBSEGMENT',floorCount:1});p.spaces=[];p.walls=[];p.openings=[];p.program=[];p.bim.suppressedDerivedIds=p.levels.map(l=>'slab-'+l.id);fs.writeFileSync(process.argv[1],JSON.stringify(normalizeBuildingProject(p)));""",project)
            base=json.loads(project.read_text()); rp=self.write('report.json',report); level=base['levels'][0]
            admission={'projectSHA256':sha(project),'projectId':base['id'],'projectRevision':base['revision'],'reference':'synthetic only','floors':[{'sourceSHA256':sha(source),'reportSHA256':sha(rp),'levelId':level['id'],'elevation':level['elevation'],'translation':[6,5],'reference':'explicit placement','room':{'id':'R','name':'Room','kind':'office','reference':'synthetic'},'walls':[{'id':'W'+str(j),'name':'Wall '+str(j),'linePaths':p,'kind':'external','height':3.1,'reference':'synthetic'} for j,p in enumerate(pairs)],'openings':[]}]}
            ap=self.write('admission.json',admission); out=self.root/f'delivery-{unit}'
            r=subprocess.run(['node',str(CLI),str(project),str(ap),sha(ap),str(out),str(source),str(rp)],cwd=ROOT,capture_output=True,text=True)
            self.assertEqual(r.returncode,0,r.stderr)
            manifest=json.loads((out/'source-map.json').read_text());self.assertEqual(len(manifest['mapping']),5)
            self.assertTrue(any(x.get('unselectedSegments') for x in manifest['omissions'][0]['unselectedBoundaryGeometry']))
            for f in manifest['files']:self.assertEqual(sha(out/f['name']),f['sha256'])
            rows={x['id']:x for x in json.loads((out/'admitted-quantities.json').read_text())['rows']}
            close(rows['R']['area'],24)
            for j,length in enumerate([6,4,6,4]):close(rows['W'+str(j)]['netVolume'],length*.2*3.1)
            index=json.loads((out/'BIM-drawings-index.json').read_text());self.assertEqual(len(index['sheets']),6)
            self.assertCountEqual([s['view']['kind'] for s in index['sheets']],['plan','section','section','elevation','elevation','room-plan'])
            room_sheets=[s for s in index['sheets'] if s['view']['kind']=='room-plan']
            self.assertEqual(len(room_sheets),1)
            expected_rooms=[(f['levelId'],f['room']['id']) for f in admission['floors']]
            self.assertCountEqual([(s['view']['levelId'],row['objectId']) for s in room_sheets for row in s['roomRegister']['rows']],expected_rooms)
            for sheet in room_sheets:
                self.assertEqual(sheet['roomRegister']['revision'],index['projectRevision'])
                self.assertEqual(sheet['roomRegister']['levelId'],sheet['view']['levelId'])
                self.assertCountEqual(sheet['objectIds'],[row['objectId'] for row in sheet['roomRegister']['rows']])
            ids=set();edited=False
            for sheet in index['sheets']:
                d=ezdxf.readfile(out/sheet['dxf']);self.assertEqual(d.header['$INSUNITS'],4);self.assertFalse(d.audit().errors)
                for e in d.modelspace():
                    if e.has_xdata('TA_BIM'):
                        tags=dict(t.value.split('=',1) for t in e.get_xdata('TA_BIM') if t.code==1000);ids.add(tags['objectId'])
                        if not edited and e.dxftype()=='LINE' and tags['objectId']=='W0':
                            handle=e.dxf.handle; old=e.dxf.start.x;e.dxf.start=(old+10,e.dxf.start.y,e.dxf.start.z)
                            p=self.root/'edited.dxf';d.saveas(p);close(ezdxf.readfile(p).entitydb[handle].dxf.start.x,old+10);edited=True
            self.assertTrue(set(rows)<=ids);self.assertTrue(edited)
            edited_model=self.root/'edited.json'
            newv=json.loads(self.node("""import fs from 'node:fs';import {importBIMIFC,exportBIMIFC} from './dist/core/bim-exchange.js';import {applyAuthoringCommands} from './dist/core/bim-authoring-commands.js';import {bimQuantities} from './dist/core/bim-model.js';import {normalizeBuildingProject} from './dist/core/building-project.js';const [model,ifc,out]=process.argv.slice(1);const p=normalizeBuildingProject(JSON.parse(fs.readFileSync(model,'utf8')));const rec=importBIMIFC(fs.readFileSync(ifc,'utf8'));if(rec.validation.status!=='passed'||JSON.stringify(rec.project)!==JSON.stringify(p))throw Error('IFC readback mismatch');const e=applyAuthoringCommands(p,[{op:'update',collection:'walls',id:'W0',changes:{height:3.2}}],{expectedRevision:p.revision});fs.writeFileSync(out,JSON.stringify(e));const q=normalizeBuildingProject(JSON.parse(fs.readFileSync(out,'utf8')));const rx=importBIMIFC(exportBIMIFC(q));if(rx.validation.status!=='passed'||JSON.stringify(rx.project)!==JSON.stringify(q))throw Error('edited IFC mismatch');console.log(JSON.stringify(bimQuantities(q,{objectIds:['W0']}).rows[0].netVolume));""",out/'model.json',out/'model.ifc',edited_model))
            close(newv,6*.2*3.2); self.assertEqual(source.read_bytes(),original)
            for f in manifest['files']:self.assertEqual(sha(out/f['name']),f['sha256'])
        print(f'2 actual source DXFs, 12 received drawings; {checks} independent scalars; max absolute error {maximum:.17g}')

    def test_invalid_interval_endpoint_topology_and_stale_opening(self):
        source,plane,selection,pairs=self.fixture()
        for defect in ('range','zero','bool','index','endpoint','gap','overlap','whole','gap-link','stale'):
            s=copy.deepcopy(selection);item=s['outer'][0]
            if defect=='range':item['interval']=[-.1,.875]
            elif defect=='zero':item['interval']=[.125,.125]
            elif defect=='bool':item['interval']=[False,.875]
            elif defect=='index':item['segmentIndex']=8
            elif defect=='endpoint':item['expectedEndpointsMetres'][1]=[6.1,0]
            elif defect=='gap':item['interval']=[.25,.875];item['expectedEndpointsMetres'][0]=[1,0]
            elif defect=='overlap':s['outer'].append(copy.deepcopy(item))
            elif defect=='whole':s['outer'].append(item['handlePath'])
            elif defect=='gap-link':s['outer'][0]={'reviewedGapLink':[[0,0],[6,0]]}
            else:s['sourceSHA256']='0'*64
            with self.subTest(defect=defect),self.assertRaises(ValueError):self.report(source,plane,s,pairs)
        report=self.report(source,plane,selection,pairs)
        opening=json.loads((self.root/'openings.json').read_text());opening['wallSelectionSHA256']='0'*64
        with self.assertRaises(ValueError):self.report(source,plane,selection,pairs,opening)
        original=source.read_bytes();d=ezdxf.readfile(source);e=d.entitydb[selection['outer'][0]['handlePath'][-1]]
        e.set_points([(-2,0),(7,0),(7,1)]);new=self.root/'new.dxf';d.saveas(new)
        with self.assertRaises(ValueError):self.report(new,plane,selection,pairs)
        self.assertEqual(source.read_bytes(),original);self.assertFalse(report['intakeReady'])


if __name__=='__main__':unittest.main()
