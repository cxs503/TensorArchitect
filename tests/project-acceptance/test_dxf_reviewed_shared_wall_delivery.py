"""Public synthetic two-room shared wall/door actual DXF -> native BIM and receiving."""
import copy
import hashlib
import importlib.util
import json
import math
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

import ezdxf

ROOT = Path(__file__).resolve().parents[2]
CLI = ROOT/'scripts/project-acceptance/reviewed-floor-delivery.mjs'
spec = importlib.util.spec_from_file_location('review', CLI.with_name('dxf-room-wall-opening-review.py'))
review = importlib.util.module_from_spec(spec)
spec.loader.exec_module(review)


def sha(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()


class SharedWallDelivery(unittest.TestCase):
    def test_native_sheet_receiving_tags_and_unit(self):
        spec=importlib.util.spec_from_file_location('joint_gate',CLI.with_name('verify-native-source-delivery.py'))
        g=importlib.util.module_from_spec(spec);spec.loader.exec_module(g)
        with tempfile.TemporaryDirectory() as t:
            p=Path(t);idx=p/'BIM-drawings-index.json';dxf=p/'room.dxf'
            base={'projectId':'P','projectRevision':2,'units':'mm','sheets':[{'id':'S','dxf':dxf.name,'view':{'kind':'room-plan'},'objectIds':['R']}]}
            def make(unit=4,project='P',rev='2',objectId='R',tags=True,duplicate=False):
                d=ezdxf.new('R2013',units=unit);d.appids.new('TA_BIM');e=d.modelspace().add_line((0,0),(4000,0))
                if tags:e.set_xdata('TA_BIM',[(1000,'projectId='+project),(1000,'viewId=S'),(1000,'objectId='+objectId),(1000,'projectRevision='+rev)]+([(1000,'objectId=X')] if duplicate else []))
                d.saveas(dxf)
            def manifest():
                idx.write_text(json.dumps(base))
                return {'projectId':'P','projectRevision':2,'mapping':[{'objectId':'R'}],'files':[{'name':f.name,'sha256':g.digest(f)} for f in (idx,dxf)]}
            make();m=manifest()
            self.assertEqual(g.native_sheets(p,m)[0]['nativeEntityCount'],1)
            for opts,reason in (({'unit':6},'unit/audit'),({'project':'Q'},'project/view'),({'rev':'1'},'revision'),({'objectId':'X'},'Indexed object'),({'tags':False},'unlinked'),({'duplicate':True},'duplicate native')):
                with self.subTest(opts=opts):
                    make(**opts);m=manifest()
                    with self.assertRaisesRegex(ValueError,reason):g.native_sheets(p,m)
            make();m=manifest();d=ezdxf.readfile(dxf);d.modelspace().add_line((0,1),(3,1));d.saveas(dxf)
            with self.assertRaisesRegex(ValueError,'SHA256 mismatch'):g.native_sheets(p,m)

    def test_independent_dwg_dxf_geometry_and_tags(self):
        spec = importlib.util.spec_from_file_location('joint_gate', CLI.with_name('verify-native-source-delivery.py'))
        g = importlib.util.module_from_spec(spec); spec.loader.exec_module(g)
        with tempfile.TemporaryDirectory() as tmp:
            source, back = Path(tmp)/'source.dxf', Path(tmp)/'back.dxf'
            doc = ezdxf.new('R2013', units=4)
            doc.appids.new('TA_BIM')
            for entity in (doc.modelspace().add_line((0,0), (4000,0)),
                           doc.modelspace().add_text('门 D01', dxfattribs={'insert':(10,20),'height':2.5})):
                entity.set_xdata('TA_BIM', [(1000,'objectId=D01'),(1000,'viewId=S')])
            doc.saveas(source)
            ezdxf.readfile(source).saveas(back)
            self.assertEqual(g.compare_native_dxf(source, back), 2)
            for case, error in (('geometry','geometry differs'),('metadata','metadata differs'),
                                ('text','metadata differs'),('units','unit/audit'),('count','entity count differs')):
                with self.subTest(case=case):
                    edit=ezdxf.readfile(source); msp=edit.modelspace()
                    line=msp.query('LINE')[0]; txt=msp.query('TEXT')[0]
                    if case=='geometry': line.dxf.start=(0.001,0,0)
                    elif case=='metadata': line.set_xdata('TA_BIM',[(1000,'objectId=WRONG'),(1000,'viewId=S')])
                    elif case=='text': txt.dxf.text='窗 W01'
                    elif case=='units': edit.units=6
                    else:
                        copy_line=msp.add_line(line.dxf.start,line.dxf.end)
                        copy_line.set_xdata('TA_BIM',[(1000,'objectId=D01'),(1000,'viewId=S')])
                    edit.saveas(back)
                    with self.assertRaisesRegex(ValueError,error): g.compare_native_dxf(source,back)

    def test_recovered_room_comparison_ring_geometry(self):
        module_spec=importlib.util.spec_from_file_location('recovered_gate',CLI.with_name('review-projected-cad-room-batch.py'))
        gate=importlib.util.module_from_spec(module_spec);module_spec.loader.exec_module(gate)
        outer=[[0,0],[4,0],[4,4],[2,4],[2,6],[0,6]]
        hole=[[.5,.5],[.5,1.5],[1.5,1.5],[1.5,.5]]
        boundary={'vertices':outer+[outer[0]],'holes':[hole+[hole[0]]]}
        placed=lambda ring:[[x+3,y+3] for x,y in ring]
        model={'profile':placed(outer),'holes':[placed(hole)]}
        def compare(target):return gate.same_room_profile(boundary,target,[3,3])
        self.assertTrue(compare(model))
        explicit=copy.deepcopy(model)
        explicit.update(boundary=[],holeBoundaries=[],extraHoles=[])
        self.assertTrue(compare(explicit))
        for field,value in (('boundary',[{'wallId':'W','reverse':False}]),
                            ('holeBoundaries',[[{'wallId':'W','reverse':False}]]),
                            ('extraHoles',[hole])):
            for unsupported in (value,None,{},'',False,0):
                with self.subTest(field=field,value=unsupported):
                    stale=copy.deepcopy(model);stale[field]=unsupported
                    with self.assertRaisesRegex(ValueError,'Unsupported derived room geometry field: '+field):
                        compare(stale)
        rotated=copy.deepcopy(model)
        rotated['profile']=list(reversed(model['profile'][2:]+model['profile'][:2]))
        rotated['holes']=[model['holes'][0][1:]+model['holes'][0][:1]]
        self.assertTrue(compare(rotated))
        split=copy.deepcopy(model);split['profile'].insert(1,[5,3])
        self.assertTrue(compare(split))
        shifted=copy.deepcopy(model);shifted['profile']=[[x+.01,y] for x,y in shifted['profile']]
        self.assertFalse(compare(shifted))
        shifted=copy.deepcopy(model);shifted['holes'][0]=[[x+.01,y] for x,y in shifted['holes'][0]]
        self.assertFalse(compare(shifted))
        missing=copy.deepcopy(model);missing['holes']=[]
        self.assertFalse(compare(missing))
        duplicate=copy.deepcopy(model);duplicate['holes'].append(copy.deepcopy(duplicate['holes'][0]))
        self.assertFalse(compare(duplicate))
        near=copy.deepcopy(model);near['profile'][1][0]+=.0001
        self.assertFalse(compare(near))
        backtrack=copy.deepcopy(model);backtrack['profile'][:2]=[[3,3],[6,3],[4,3],[7,3]]
        with self.assertRaisesRegex(ValueError,'Backtracking'):compare(backtrack)
        crossed=copy.deepcopy(model);crossed['profile']=[model['profile'][i] for i in [0,2,1,3,4,5]]
        with self.assertRaisesRegex(ValueError,'Self-intersecting'):compare(crossed)

    def test_actual_shared_wall_door_and_roundtrip(self):
        checks = 0
        max_error = 0.
        negatives = 0
        def close(actual, expected):
            nonlocal checks,max_error
            checks+=1; max_error=max(max_error,abs(actual-expected))
            self.assertLessEqual(abs(actual-expected),1e-8)
        for unit,angle,fmt,reverse_rooms in ((6,0,'asc',False),(4,37,'bin',True)):
            with self.subTest(unit=unit,angle=angle), tempfile.TemporaryDirectory() as directory:
                root=Path(directory)
                def write(name,data):
                    p=root/name;p.write_text(json.dumps(data),encoding='utf-8');return p
                def node(code,*args):
                    r=subprocess.run(['node','--input-type=module','-e',code,*map(str,args)],cwd=ROOT,capture_output=True,text=True)
                    self.assertEqual(r.returncode,0,r.stderr);return r.stdout
                project=root/'project.json'
                node("""import fs from 'node:fs';import {createBimProject} from './dist/core/bim-model.js';import {normalizeBuildingProject} from './dist/core/building-project.js';
const p=createBimProject({id:'PUBLIC-SHARED-WALL',floorCount:1});p.spaces=[];p.walls=[];p.openings=[];p.program=[];p.bim.suppressedDerivedIds=p.levels.map(l=>'slab-'+l.id);p.bim.types=[{id:'DOOR',name:'Explicit synthetic door',category:'door',materialId:null,parameters:{width:1.2,height:2.1,frameWidth:.05,frameDepth:.08,panelThickness:.04,operation:'fixed'}}];fs.writeFileSync(process.argv[1],JSON.stringify(normalizeBuildingProject(p)));""",project)
                base=json.loads(project.read_text());level=base['levels'][0];factor=.001 if unit==4 else 1.
                doc=ezdxf.new('R2013',units=unit);b=doc.blocks.new('ROOMS')
                corners=[[(0,0),(4,0),(4,4),(0,4)],[(4.2,0),(8.2,0),(8.2,4),(4.2,4)]]
                def line(a,c):return b.add_line(tuple(v/factor for v in a),tuple(v/factor for v in c))
                polys=[b.add_lwpolyline([(x/factor,y/factor) for x,y in c],close=True) for c in corners]
                labels=[[b.add_text(t,dxfattribs={"insert":(x/factor,y/factor)}) for t,x,y in [(("16.00 m²" if i==0 else "16.0 m²"),2+4.2*i,2),(f"Office {i}",2+4.2*i,3),(str(101+i),3+4.2*i,3)]] for i in range(2)]
                faces=(line((4,0),(4,4)),line((4.2,4),(4.2,0)))
                pairs=[]
                for i,c in enumerate(corners):
                    room_pairs=[]
                    for j,(a,z) in enumerate(zip(c,c[1:]+c[:1])):
                        if (i,j)==(0,1):room_pairs.append(faces);continue
                        if (i,j)==(1,3):room_pairs.append(faces[::-1]);continue
                        dx,dy=z[0]-a[0],z[1]-a[1];length=math.hypot(dx,dy);n=(dy/length*.2,-dx/length*.2)
                        room_pairs.append((line(a,z),line((a[0]+n[0],a[1]+n[1]),(z[0]+n[0],z[1]+n[1]))))
                    pairs.append(room_pairs)
                jambs=[line((4,.8),(4.2,.8)),line((4.2,2),(4,2))]
                g=doc.blocks.new('GROUP');nested=g.add_blockref('ROOMS',(0,0,0),dxfattribs={'rotation':angle})
                top=doc.modelspace().add_blockref('GROUP',(10/factor,20/factor,3/factor))
                def handle(e):return [top.dxf.handle,nested.dxf.handle,e.dxf.handle]
                source=root/'source.dxf';doc.saveas(source,fmt=fmt);source_hash=sha(source)
                bind={'sourceSHA256':source_hash,'unitEvidenceSHA256':None}
                plane=write('plane.json',{**bind,'frameId':'synthetic','source':'synthetic','reviewState':'confirmed','reviewReference':'synthetic','originMetres':[10,20,3],'uAxis':[1,0,0],'vAxis':[0,1,0]});bind['projectionEvidenceSHA256']=sha(plane)
                floors=[];inputs=[];reports=[]
                for i in ((1,0) if reverse_rooms else (0,1)):
                    wp=[[handle(a),handle(z)] for a,z in pairs[i]];jp=list(map(handle,jambs if i==0 else jambs[::-1]));shared_j=1 if i==0 else 3
                    room=write(f'room-{i}.json',{**bind,'selectionSource':'explicit synthetic room','outer':[handle(polys[i])],'holes':[]})
                    wb={**bind,'boundarySelectionSHA256':sha(room)};wall=write(f'wall-{i}.json',{**wb,'selectionSource':'explicit synthetic wall pairs','pairs':wp})
                    op=write(f'op-{i}.json',{**wb,'wallSelectionSHA256':sha(wall),'selectionSource':'same physical synthetic door','openings':[{'wallLinePaths':wp[shared_j],'jambLinePaths':jp,'declaredKind':'door'}]})
                    report=review.inspect(source,room,sha(room),plane,sha(plane),wall,sha(wall),op,sha(op));reports.append(report)
                    rp=write(f'report-{i}.json',report);inputs.extend([source,rp]);prefix=f'R{i}'
                    floors.append({'sourceSHA256':source_hash,'reportSHA256':sha(rp),'levelId':level['id'],'elevation':level['elevation'],'translation':[7,5],'reference':'Explicit common frame/level','room':{'id':prefix,'name':prefix,'kind':'office','reference':'Explicit synthetic room use'},'walls':[{'id':'SHARED' if j==shared_j else f'{prefix}-W{j}','name':'Shared wall' if j==shared_j else f'{prefix}-W{j}','linePaths':p,'kind':'internal' if j==shared_j else 'external','height':3.1,'reference':'Explicit wall from '+prefix} for j,p in enumerate(wp)],'openings':[{'id':'SHARED-D','name':'Shared door','jambLinePaths':jp,'kind':'door','typeId':'DOOR','height':2.1,'sill':0,'reference':'Explicit door from '+prefix}]})
                admission={'projectSHA256':sha(project),'projectId':base['id'],'projectRevision':base['revision'],'reference':'Public synthetic shared wall admission','sharedWallMode':'opposite-source-pairs-v1','floors':floors}
                ap=write('admission.json',admission);out=root/'out'
                def run(output,admit=ap,paths=inputs,project_path=project):
                    return subprocess.run(['node',str(CLI),str(project_path),str(admit),sha(admit),str(output),*map(str,paths)],cwd=ROOT,capture_output=True,text=True)
                result=run(out);self.assertEqual(result.returncode,0,result.stderr)
                model=json.loads((out/'model.json').read_text());manifest=json.loads((out/'source-map.json').read_text());q=json.loads((out/'admitted-quantities.json').read_text());rows={r['id']:r for r in q['rows']};auth=model['bim']['authoring']
                self.assertEqual((len(auth['rooms']),len(auth['walls']),len(auth['openings'])),(2,7,1));self.assertEqual(len(rows),10);self.assertEqual(len(manifest['mapping']),10);self.assertEqual(model['revision'],base['revision']+1);self.assertFalse(manifest['engineeringApproved'])

                # Independent raw finite-face recovery on the SAME original native bytes.
                # Use the actual interior wall-face LINEs, not the explicit room polylines.
                entities=[];rooms=[]
                for i, room_pairs in enumerate(pairs):
                    refs=[]
                    for j,(inner,outer) in enumerate(room_pairs):
                        eid=f'R{i}-face-{j}';refs.append(eid)
                        entities.append({'id':eid,'kind':'wall','handlePath':handle(inner),'segmentIndices':[0]})
                    rooms.append({'id':f'R{i}','name':f'R{i}','labelId':f'R{i}-area',
                                  'labelPath':handle(labels[i][0]),'sourceEntityIds':refs})
                selection={'levelId':level['id'],'frameId':'synthetic','elevationM':level['elevation'],
                           **bind,'selectionSource':'explicit synthetic native interior faces','entities':entities,'rooms':rooms}
                batch=write('recovery-plan.json',{'schemaVersion':1,'floors':[{'source':source.name,
                            'projection':plane.name,'unitEvidence':None,'selection':selection}]})
                model_path,map_path=out/'model.json',out/'source-map.json'
                def crosscheck(m=model_path,sm=map_path,mhash=None):
                    return subprocess.run([sys.executable,str(CLI.with_name('review-projected-cad-room-batch.py')),
                        str(batch),sha(batch),'--verify-delivery',str(m),mhash or sha(m),str(sm),sha(sm)],
                        cwd=ROOT,capture_output=True,text=True,timeout=140)
                recovered=crosscheck()
                self.assertEqual(recovered.returncode,2,recovered.stderr)
                evidence=json.loads(recovered.stdout)['deliveredRoomCrosscheck']
                self.assertEqual(evidence['modelSHA256'],sha(model_path))
                self.assertEqual(evidence['sourceMapSHA256'],sha(map_path))
                self.assertFalse(evidence['engineeringApproved'])
                self.assertEqual({x['roomId'] for x in evidence['rooms']},{'R0','R1'})
                for row in evidence['rooms']:close(row['netAreaM2'],16)
                # Even a freshly hashed model/map pair with same area but shifted
                # boundary must fail; rehashing is not geometric verification.
                changed=copy.deepcopy(model)
                first=changed['bim']['authoring']['rooms'][0]
                first['profile']=[[x+.01,y] for x,y in first['profile']]
                wrong_model=write('wrong-shape-model.json',changed)
                changed_map=copy.deepcopy(manifest)
                changed_map['modelSHA256']=sha(wrong_model)
                wrong_map=write('wrong-shape-map.json',changed_map)
                refused=crosscheck(wrong_model,wrong_map)
                self.assertEqual(refused.returncode,1,refused.stderr)
                self.assertIn('boundary differs',refused.stderr)
                # Preserve the exact native source and cached room coordinates, but
                # inject a different actual closed wall ring into the rehashed model.
                # The production BIM engine must see a different effective shape.
                def stale_derived(field):
                    changed=copy.deepcopy(model)
                    a=changed['bim']['authoring'];room=a['rooms'][0]
                    center=[sum(p[k] for p in room['profile'])/len(room['profile']) for k in (0,1)]
                    half=2.5 if field=='boundary' else .5
                    points=[(center[0]-half,center[1]-half),(center[0]+half,center[1]-half),
                            (center[0]+half,center[1]+half),(center[0]-half,center[1]+half)]
                    if field=='holeBoundaries':points.reverse()
                    node_template=copy.deepcopy(a['nodes'][0]);wall_template=copy.deepcopy(a['walls'][0])
                    edge_ids=[]
                    for i,(x,y) in enumerate(points):
                        a['nodes'].append(dict(node_template,id=f'STALE-N{i}',name=f'STALE-N{i}',x=x,y=y))
                        wid=f'STALE-W{i}'
                        a['walls'].append(dict(wall_template,id=wid,name=wid,levelId=room['levelId'],
                                               startNodeId=f'STALE-N{i}',endNodeId=f'STALE-N{(i+1)%4}',
                                               typeId=None,thickness=.2,heightMode='fixed',height=3.1))
                        edge_ids.append({'wallId':wid,'reverse':False})
                    if field=='boundary':room[field]=edge_ids
                    elif field=='holeBoundaries':room[field]=[edge_ids]
                    else:room[field]=[[list(p) for p in points]]
                    self.assertEqual(room['profile'],model['bim']['authoring']['rooms'][0]['profile'])
                    self.assertEqual(room['holes'],model['bim']['authoring']['rooms'][0]['holes'])
                    return changed
                for field in ('boundary','holeBoundaries','extraHoles'):
                    with self.subTest(derived_field=field):
                        changed=stale_derived(field)
                        wrong_model=write('stale-derived-'+field+'.json',changed)
                        if field!='extraHoles':
                            effective=json.loads(node("""import fs from 'node:fs';
import {deriveRoomProfile,deriveRoomHoles} from './dist/core/bim-authoring.js';
const p=JSON.parse(fs.readFileSync(process.argv[1],'utf8')),r=p.bim.authoring.rooms[0];
console.log(JSON.stringify({profile:deriveRoomProfile(r,p),holes:deriveRoomHoles(r,p)}));""",wrong_model))
                            cached=changed['bim']['authoring']['rooms'][0]
                            if field=='boundary':
                                ring=effective['profile']
                                area=abs(sum(p[0]*q[1]-p[1]*q[0] for p,q in zip(ring,ring[1:]+ring[:1])))/2
                                close(area,4.8**2)
                                self.assertNotEqual(effective['profile'],cached['profile'])
                            else:
                                self.assertEqual(len(effective['holes']),1)
                                self.assertNotEqual(effective['holes'],cached['holes'])
                        changed_map=copy.deepcopy(manifest)
                        changed_map['modelSHA256']=sha(wrong_model)
                        wrong_map=write('stale-derived-'+field+'-map.json',changed_map)
                        refused=crosscheck(wrong_model,wrong_map)
                        self.assertEqual(refused.returncode,1,refused.stderr)
                        self.assertIn('Unsupported derived room geometry field: '+field,refused.stderr)
                refused=crosscheck(mhash='0'*64)
                self.assertEqual(refused.returncode,1,refused.stderr)
                self.assertIn('SHA256 mismatch',refused.stderr)
                # Independently compare the actual wall faces and jambs in the original
                # native DXF to the delivered editable wall nodes and opening stations.
                def planar_check(m=model_path, sm=map_path):
                    return subprocess.run([sys.executable,str(CLI.with_name('verify-native-wall-opening-delivery.py')),
                        str(batch),sha(batch),str(m),sha(m),str(sm),sha(sm)],
                        cwd=ROOT,capture_output=True,text=True,timeout=140)
                planar=planar_check()
                self.assertEqual(planar.returncode,2,planar.stderr)
                planar_evidence=json.loads(planar.stdout)
                self.assertFalse(planar_evidence['engineeringApproved'])
                self.assertEqual(len(planar_evidence['checkedObjects']),8)
                door=next(x for x in planar_evidence['checkedObjects'] if x['category']=='door')
                close(door['widthM'],1.2)
                close(door['offsetM'],2 if reverse_rooms else .8)
                for collection, field, delta in (('walls','thickness',.01),('openings','offset',.01)):
                    changed=copy.deepcopy(model)
                    changed['bim']['authoring'][collection][0][field]+=delta
                    wrong_model=write('wrong-planar-'+field+'.json',changed)
                    changed_map=copy.deepcopy(manifest);changed_map['modelSHA256']=sha(wrong_model)
                    wrong_map=write('wrong-planar-'+field+'-map.json',changed_map)
                    refused=planar_check(wrong_model,wrong_map)
                    self.assertEqual(refused.returncode,1,refused.stderr)
                    self.assertIn('geometry differs',refused.stderr)
                # One pinned native source / model / IFC / table / CAD receipt.
                joint_cli=CLI.with_name('verify-native-source-delivery.py')
                def joint_native(dwg=None):
                    extra=['--dwg-output',str(dwg)] if dwg is not None else []
                    return subprocess.run([sys.executable,str(joint_cli),str(batch),sha(batch),
                        str(out),sha(map_path),str(project),str(ap),sha(ap),*map(str,inputs),*extra],
                        cwd=ROOT,capture_output=True,text=True,timeout=500)
                native_out=root/'actual-native-dwg' if unit==6 else None
                joined=joint_native(native_out)
                self.assertEqual(joined.returncode,2,joined.stderr)
                joined_evidence=json.loads(joined.stdout)
                self.assertEqual(joined_evidence['modelSHA256'],sha(model_path))
                self.assertEqual(joined_evidence['sourceMapSHA256'],sha(map_path))
                self.assertTrue(joined_evidence['sourceReplay']['drawingReplayVerified'])
                self.assertEqual(joined_evidence['dwgReadbackVerified'],unit==6)
                if native_out is not None:
                    dwg=joined_evidence['nativeDWG']
                    self.assertEqual(len(dwg['sheets']),6)
                    self.assertEqual(len(dwg['independentDXFReadback']),6)
                    self.assertEqual(len(list(native_out.glob('*.dwg'))),6)
                    self.assertEqual(len(list(native_out.glob('*.readback.dxf'))),6)
                    for sheet_receipt in dwg['sheets']:
                        self.assertEqual((native_out/sheet_receipt['dwg']).read_bytes()[:6],b'AC1032')
                        self.assertEqual(sha(native_out/sheet_receipt['dwg']),sheet_receipt['dwgSHA256'])
                self.assertFalse(joined_evidence['engineeringApproved'])
                self.assertEqual(len(joined_evidence['nativeDXFSheets']),6)
                self.assertEqual({oid for s in joined_evidence['nativeDXFSheets'] for oid in s['mappedObjectIds']},set(rows))
                # A genuine native coordinate edit with recomputed manifest hashes
                # must still fail the original-source drawing replay.
                sheet=json.loads((out/'BIM-drawings-index.json').read_text())['sheets'][0]
                drawing=out/sheet['dxf']
                original_drawing,original_map=drawing.read_bytes(),map_path.read_bytes()
                try:
                    cad=ezdxf.readfile(drawing)
                    entity=next(e for e in cad.modelspace() if e.dxftype()=='LINE')
                    x,y,z=entity.dxf.start;entity.dxf.start=(x+10,y,z)
                    cad.saveas(drawing)
                    repinned=copy.deepcopy(manifest)
                    next(f for f in repinned['files'] if f['name']==drawing.name)['sha256']=sha(drawing)
                    map_path.write_text(json.dumps(repinned),encoding='utf-8')
                    refused=joint_native()
                    self.assertEqual(refused.returncode,1,refused.stderr)
                    self.assertIn('Replay drawing disagrees',refused.stderr)
                finally:
                    drawing.write_bytes(original_drawing);map_path.write_bytes(original_map)
                # Original CAD was not changed by either reader.
                self.assertEqual(sha(source),source_hash)
                mapping={m['objectId']:m for m in manifest['mapping']}
                for obj in ('SHARED','SHARED-D'):
                    witnesses=mapping[obj]['reviewBindings'];self.assertEqual({w['roomId'] for w in witnesses},{'R0','R1'});self.assertEqual(len({w['reportSHA256'] for w in witnesses}),2)
                self.assertEqual(auth['openings'][0]['wallId'],'SHARED');close(auth['openings'][0]['offset'],2 if reverse_rooms else .8)
                close(rows['R0']['area'],16);close(rows['R1']['area'],16);close(rows['SHARED']['length'],4);close(rows['SHARED']['netVolume'],4*.2*3.1-1.2*2.1*.2);close(rows['SHARED-D']['area'],1.2*2.1)
                close(sum(r['netVolume'] for r in rows.values() if r['category']=='wall'),7*4*.2*3.1-1.2*2.1*.2)
                self.assertEqual(q['totals']['unpricedCount'],8)
                a=math.radians(angle);nodes={n['id']:n for n in auth['nodes']};n=nodes['SHARED-N0'];y=4 if reverse_rooms else 0
                close(n['x'],7+4.1*math.cos(a)-y*math.sin(a));close(n['y'],5+4.1*math.sin(a)+y*math.cos(a))
                for f in manifest['files']:self.assertEqual(sha(out/f['name']),f['sha256'])
                index=json.loads((out/'BIM-drawings-index.json').read_text());self.assertEqual(len(index['sheets']),6)
                room_sheets=[s for s in index['sheets'] if s['view']['kind']=='room-plan']
                self.assertEqual(len(room_sheets),1)
                self.assertEqual(len(index['sheets'])-len(room_sheets),5)
                expected_rooms=[(f['levelId'],f['room']['id']) for f in admission['floors']]
                self.assertCountEqual([(s['view']['levelId'],row['objectId']) for s in room_sheets for row in s['roomRegister']['rows']],expected_rooms)
                for sheet in room_sheets:
                    self.assertEqual(sheet['roomRegister']['revision'],index['projectRevision'])
                    self.assertEqual(sheet['roomRegister']['levelId'],sheet['view']['levelId'])
                    self.assertCountEqual(sheet['objectIds'],[row['objectId'] for row in sheet['roomRegister']['rows']])
                all_ids=set();edited=False
                for sheet in index['sheets']:
                    d=ezdxf.readfile(out/sheet['dxf']);self.assertEqual(d.header['$INSUNITS'],4);self.assertFalse(d.audit().errors)
                    for e in d.modelspace():
                        if not e.has_xdata('TA_BIM'):continue
                        tags=dict(t.value.split('=',1) for t in e.get_xdata('TA_BIM') if t.code==1000);all_ids.add(tags['objectId'])
                        if not edited and tags['objectId']=='SHARED' and e.dxftype()=='LINE':
                            old=e.dxf.start.x;e.dxf.start=(old+10,e.dxf.start.y,e.dxf.start.z);p=root/'cad-edited.dxf';h=e.dxf.handle;d.saveas(p);close(ezdxf.readfile(p).entitydb[h].dxf.start.x,old+10);edited=True
                self.assertTrue(set(rows)<=all_ids);self.assertTrue(edited)
                edit=root/'edited.json';newdxf=root/'edited.dxf'
                info=json.loads(node("""import fs from 'node:fs';import {importBIMIFC,exportBIMIFC} from './dist/core/bim-exchange.js';import {applyAuthoringCommands} from './dist/core/bim-authoring-commands.js';import {bimQuantities} from './dist/core/bim-model.js';import {exportBimDrawingDXF} from './dist/core/bim-drawings.js';import {normalizeBuildingProject} from './dist/core/building-project.js';
const [m,i,e,d]=process.argv.slice(1);const p=normalizeBuildingProject(JSON.parse(fs.readFileSync(m,'utf8')));const imported=importBIMIFC(fs.readFileSync(i,'utf8'));if(imported.validation.status!=='passed'||JSON.stringify(imported.project)!==JSON.stringify(p))throw Error('IFC mismatch');const next=applyAuthoringCommands(p,[{op:'update',collection:'walls',id:'SHARED',changes:{height:3.2}}],{expectedRevision:p.revision});fs.writeFileSync(e,JSON.stringify(next));const reopened=normalizeBuildingProject(JSON.parse(fs.readFileSync(e,'utf8')));const r=importBIMIFC(exportBIMIFC(reopened));if(r.validation.status!=='passed'||JSON.stringify(r.project)!==JSON.stringify(reopened))throw Error('Edited IFC mismatch');fs.writeFileSync(d,exportBimDrawingDXF(reopened,{kind:'plan',levelId:'L01'}));console.log(JSON.stringify({volume:bimQuantities(reopened).rows.find(x=>x.id==='SHARED').netVolume,rooms:reopened.bim.authoring.rooms.length,openings:reopened.bim.authoring.openings.length}));""",out/'model.json',out/'model.ifc',edit,newdxf))
                close(info['volume'],4*.2*3.2-1.2*2.1*.2);self.assertEqual((info['rooms'],info['openings']),(2,1));self.assertFalse(ezdxf.readfile(newdxf).audit().errors);self.assertEqual(sha(source),source_hash);self.assertEqual(sha(out/'model.json'),manifest['modelSHA256'])
                # Exercise the same explicit host contract for windows, including
                # nonzero sill, IFC readback, and edit/save/reopen preservation.
                window_base=copy.deepcopy(base)
                window_type=window_base['bim']['types'][0]
                window_type.update(id='WINDOW',name='Explicit synthetic window',category='window')
                window_type['parameters']['height']=1.2
                window_project=write('window-project.json',window_base)
                window_admission=copy.deepcopy(admission)
                window_admission['projectSHA256']=sha(window_project)
                window_inputs=[]
                for wi in range(2):
                    wf=window_admission['floors'][wi]
                    wf['openings'][0].update(kind='window',typeId='WINDOW',height=1.2,sill=.9)
                    # Resolve sidecars by authored room identity; floor order may be reversed.
                    room_index=int(wf['room']['id'][1:])
                    op_data=json.loads((root/f'op-{room_index}.json').read_text())
                    op_data['openings'][0]['declaredKind']='window'
                    op=write(f'window-op-{wi}.json',op_data)
                    room=root/f'room-{room_index}.json';wall=root/f'wall-{room_index}.json'
                    report=review.inspect(source,room,sha(room),plane,sha(plane),wall,sha(wall),op,sha(op))
                    rp=write(f'window-report-{wi}.json',report)
                    wf['reportSHA256']=sha(rp)
                    window_inputs.extend([source,rp])
                window_admit=write('window-admission.json',window_admission)
                window_out=root/'window-out'
                accepted=run(window_out,window_admit,window_inputs,window_project)
                self.assertEqual(accepted.returncode,0,accepted.stderr)
                window_model=json.loads((window_out/'model.json').read_text())
                admitted_window=next(x for x in window_model['bim']['authoring']['openings'] if x['id']=='SHARED-D')
                self.assertEqual((admitted_window['kind'],admitted_window['sill'],admitted_window['height'],admitted_window['wallId']),('window',.9,1.2,'SHARED'))
                edited_window=root/'window-edited.json'
                roundtrip=node("""import fs from 'node:fs';import {normalizeBuildingProject} from './dist/core/building-project.js';import {importBIMIFC,exportBIMIFC} from './dist/core/bim-exchange.js';import {applyAuthoringCommands} from './dist/core/bim-authoring-commands.js';
const [m,i,e]=process.argv.slice(1);const p=normalizeBuildingProject(JSON.parse(fs.readFileSync(m,'utf8')));const first=importBIMIFC(fs.readFileSync(i,'utf8'));if(first.validation.status!=='passed'||JSON.stringify(first.project)!==JSON.stringify(p))throw Error('Window IFC initial readback mismatch');const next=applyAuthoringCommands(p,[{op:'update',collection:'walls',id:'SHARED',changes:{height:3.2}}],{expectedRevision:p.revision});fs.writeFileSync(e,JSON.stringify(next));const reopened=normalizeBuildingProject(JSON.parse(fs.readFileSync(e,'utf8')));const second=importBIMIFC(exportBIMIFC(reopened));const w=second.project.bim.authoring.openings.find(x=>x.id==='SHARED-D');if(second.validation.status!=='passed'||JSON.stringify(second.project)!==JSON.stringify(reopened)||w.kind!=='window'||w.sill!==.9||w.height!==1.2)throw Error('Window edit/save/reopen mismatch');console.log(JSON.stringify({revision:reopened.revision,kind:w.kind,sill:w.sill,height:w.height}));""",window_out/'model.json',window_out/'model.ifc',edited_window)
                self.assertIn('"kind":"window"',roundtrip)
                bad=copy.deepcopy(window_admission)
                for floor in bad['floors']:floor['openings'][0]['sill']=-.1
                bad_path=write('negative-window-sill.json',bad)
                bad_out=root/'negative-window-sill'
                rejected=run(bad_out,bad_path,window_inputs,window_project)
                self.assertNotEqual(rejected.returncode,0,'negative window sill')
                self.assertFalse(bad_out.exists(),'negative window sill')
                negatives+=1
                overheight_base=copy.deepcopy(window_base)
                overheight_base['bim']['types'][0]['parameters']['height']=2.3
                overheight_project=write('window-overheight-project.json',overheight_base)
                overheight=copy.deepcopy(window_admission)
                overheight['projectSHA256']=sha(overheight_project)
                for floor in overheight['floors']:floor['openings'][0].update(height=2.3,sill=.9)
                overheight_path=write('window-above-host.json',overheight)
                overheight_out=root/'window-above-host'
                rejected=run(overheight_out,overheight_path,window_inputs,overheight_project)
                self.assertNotEqual(rejected.returncode,0,'window above host')
                self.assertFalse(overheight_out.exists(),'window above host')
                negatives+=1

                for defect in ('no-mode','different-frame','different-wall-id','different-height','external-shared','different-door-id','different-sill','overlapping-room','stale-report','different-geometry','same-side'):
                    bad=copy.deepcopy(admission);paths=list(inputs);f=bad['floors'][1];w=next(w for w in f['walls'] if w['id']=='SHARED')
                    if defect=='no-mode':del bad['sharedWallMode']
                    elif defect=='different-frame':f['translation'][0]+=.1
                    elif defect=='different-wall-id':w['id']='SHARED-DUP'
                    elif defect=='different-height':w['height']+=.1
                    elif defect=='external-shared':w['kind']='external'
                    elif defect=='different-door-id':f['openings'][0]['id']='SHARED-D-DUP'
                    elif defect=='different-sill':f['openings'][0]['sill']=.1
                    elif defect=='overlapping-room':
                        r=copy.deepcopy(reports[1]);r['roomWallReview']['roomBoundary']['profile']=copy.deepcopy(reports[0]['roomWallReview']['roomBoundary']['profile']);rp=write('bad-report.json',r);f['reportSHA256']=sha(rp);paths[3]=rp
                    elif defect=='stale-report':f['reportSHA256']='0'*64
                    elif defect=='different-geometry':
                        r=copy.deepcopy(reports[1]);row=next(x for x in r['roomWallReview']['wallRecords'] if x['linePaths']==w['linePaths']);
                        for rec in row['sourceLines']:
                            for p in rec['projection']['pointsMetres']:p['uvMetres'][0]+=.02
                        rp=write('bad-report.json',r);f['reportSHA256']=sha(rp);paths[3]=rp
                    else:
                        r=copy.deepcopy(reports[1]);row=next(x for x in r['roomWallReview']['wallRecords'] if x['linePaths']==w['linePaths']);w['linePaths'].reverse();row['linePaths'].reverse();rp=write('bad-report.json',r);f['reportSHA256']=sha(rp);paths[3]=rp
                    bp=write('bad.json',bad);target=root/defect;rejected=run(target,bp,paths);self.assertNotEqual(rejected.returncode,0,defect);self.assertFalse(target.exists(),defect);negatives+=1
                # Reuse exactly the shared-wall fixture through the area evidence gate.
                # Rebind all review inputs after each actual DXF text edit.
                def area_inputs(previous=None, reverse=False):
                    current_hash=sha(source)
                    current_bind={'sourceSHA256':current_hash,'unitEvidenceSHA256':None}
                    p=write('area-plane.json',{**json.loads(plane.read_text()),**current_bind})
                    current_bind['projectionEvidenceSHA256']=sha(p)
                    selected=copy.deepcopy(admission);selected_floors=selected['floors']
                    if previous is not None:
                        prior=json.loads((previous/'model.json').read_text())
                        selected.update(projectSHA256=sha(previous/'model.json'),projectRevision=prior['revision'],revisionOfSourceMapSHA256=sha(previous/'source-map.json'))
                    if reverse:selected_floors.reverse()
                    room_specs=[];entries=[]
                    for f in selected_floors:
                        i=int(f['room']['id'][1:])
                        rb=write(f'area-room-{i}.json',{**json.loads((root/f'room-{i}.json').read_text()),**current_bind})
                        wb={**current_bind,'boundarySelectionSHA256':sha(rb)}
                        w=write(f'area-wall-{i}.json',{**json.loads((root/f'wall-{i}.json').read_text()),**wb})
                        o=write(f'area-op-{i}.json',{**json.loads((root/f'op-{i}.json').read_text()),**wb,'wallSelectionSHA256':sha(w)})
                        report=write(f'area-report-{i}.json',review.inspect(source,rb,sha(rb),p,sha(p),w,sha(w),o,sha(o)))
                        f.update(sourceSHA256=current_hash,reportSHA256=sha(report))
                        room_specs.append({'roomId':f'R{i}','boundary':{'file':rb.name,'sha256':sha(rb)},'areaPath':handle(labels[i][0]),'namePath':handle(labels[i][1]),'numberPath':handle(labels[i][2])})
                        entries.append({'source':source.name,'review':report.name,'manifest':'area-manifest.json'})
                    m=write('area-manifest.json',{'sourceSHA256':current_hash,'unitEvidenceSHA256':None,'levels':[{'levelId':level['id'],'frameId':'synthetic','projection':{'file':p.name,'sha256':sha(p)},'planRegion':[-5,-1,12,12],'excludedRegions':[],'rooms':room_specs}]})
                    for entry in entries:entry['manifestSHA256']=sha(m)
                    return write('area-admission.json',selected),write('area-evidence.json',entries)
                def area_run(name, previous=None, reverse=False):
                    a,e=area_inputs(previous,reverse)
                    target=root/name
                    return subprocess.run([sys.executable,str(CLI.with_name('dxf-room-area-handoff.py')),str(project if previous is None else previous/'model.json'),str(a),sha(a),str(e),sha(e),str(target),*(['--previous',str(previous),'--previous-sha',sha(previous/'source-map.json')] if previous is not None else [])],cwd=ROOT,capture_output=True,text=True)
                def verify_area(name, expected=16):
                    receipt=json.loads((root/name/'area-handoff.json').read_text())
                    self.assertEqual(receipt['sourceMapSHA256'],sha(root/name/'delivery/source-map.json'))
                    self.assertEqual({r['roomId']:r['sourceNumber'] for r in receipt['rooms']},{'R0':'101','R1':'102'})
                    for r in receipt['rooms']:close(r['verifiedAreaM2'],expected)
                    objects={v['objectId']:v for v in receipt['objectEvidence']}
                    self.assertEqual(len(objects),10)
                    for obj in ('SHARED','SHARED-D'):
                        self.assertEqual(set(objects[obj]['roomIds']),{'R0','R1'})
                        self.assertEqual(len(objects[obj]['reviewReportSHA256s']),2)
                    self.assertFalse(receipt['engineeringApproved'])
                good=area_run('area-good');self.assertEqual(good.returncode,0,good.stderr);verify_area('area-good')
                # Tamper with real output bytes and exercise the new readback gate independently.
                gate_spec=importlib.util.spec_from_file_location('area_gate',CLI.with_name('dxf-room-area-handoff.py'))
                gate=importlib.util.module_from_spec(gate_spec);gate_spec.loader.exec_module(gate)
                delivered=root/'area-good'/'delivery'
                room_rows=json.loads((root/'area-good'/'area-handoff.json').read_text())['rooms']
                admitted_floors=json.loads((root/'area-admission.json').read_text())['floors']
                for filename, mutate, message in (
                    ('source-map.json',lambda x: next(m for m in x['mapping'] if m['objectId']=='SHARED')['reviewBindings'].pop(),'binding count'),
                    ('admitted-quantities.json',lambda x: next(q for q in x['rows'] if q['id']=='R0').update(area=17),'quantity or source binding')):
                    path=delivered/filename;original=path.read_bytes();data=json.loads(original);mutate(data)
                    try:
                        path.write_text(json.dumps(data),encoding='utf-8')
                        with self.assertRaisesRegex(ValueError,message):gate.verify_output_evidence(delivered,copy.deepcopy(room_rows),admitted_floors)
                    finally:path.write_bytes(original)
                edited=ezdxf.readfile(source);edited.entitydb[labels[0][0].dxf.handle].dxf.text='17.00 m²';edited.saveas(source,fmt=fmt)
                self.assertEqual(ezdxf.readfile(source).entitydb[labels[0][0].dxf.handle].dxf.text,'17.00 m²')
                bad=area_run('area-bad');self.assertNotEqual(bad.returncode,0);self.assertIn('area:area-mismatch',bad.stderr);self.assertFalse((root/'area-bad').exists())
                edited=ezdxf.readfile(source);edited.entitydb[labels[0][0].dxf.handle].dxf.text='16.00 m²';edited.saveas(source,fmt=fmt)
                repaired=area_run('area-repaired');self.assertEqual(repaired.returncode,0,repaired.stderr);verify_area('area-repaired')
                # Extend both rooms and the common wall from 4 to 5 metres in
                # the actual CAD block; retain handles, jambs and local frame.
                previous=root/'area-repaired'/'delivery'
                edited=ezdxf.readfile(source)
                def extend(y):return y+1/factor if y>=3.99/factor else y
                for e in edited.blocks['ROOMS']:
                    if e.dxftype()=='LINE':
                        for attr in ('start','end'):
                            x,y,z=getattr(e.dxf,attr);setattr(e.dxf,attr,(x,extend(y),z))
                    elif e.dxftype()=='LWPOLYLINE':
                        e.set_points([(x,extend(y)) for x,y in e.get_points('xy')],format='xy')
                for label in labels:edited.entitydb[label[0].dxf.handle].dxf.text='20.00 m²'
                edited.saveas(source,fmt=fmt)
                self.assertFalse(ezdxf.readfile(source).audit().errors)
                revised=area_run('area-revised',previous)
                self.assertEqual(revised.returncode,0,revised.stderr);verify_area('area-revised',20)
                target=root/'area-revised'/'delivery'
                old=json.loads((previous/'model.json').read_text());new=json.loads((target/'model.json').read_text())
                self.assertEqual(new['revision'],old['revision']+1)
                self.assertEqual(new['id'],old['id'])
                q={r['id']:r for r in json.loads((target/'admitted-quantities.json').read_text())['rows']}
                close(q['SHARED']['length'],5);close(q['SHARED']['netVolume'],5*.2*3.1-1.2*2.1*.2);close(q['SHARED-D']['area'],1.2*2.1)
                self.assertEqual(new['bim']['authoring']['openings'][0]['wallId'],'SHARED')
                self.assertEqual({r['id'] for r in q.values()},set(rows))
                impact=json.loads((root/'area-revised'/'area-handoff.json').read_text())['deliveryReceipt']['revisionImpact']
                self.assertTrue(impact['professionalRecalculationRequired']);self.assertFalse(impact['professionalRecalculationExecuted'])
                close(next(o for o in impact['objects'] if o['id']=='SHARED')['quantities']['length']['delta'],1)
                for sheet in json.loads((target/'BIM-drawings-index.json').read_text())['sheets']:
                    cad=ezdxf.readfile(target/sheet['dxf']);self.assertFalse(cad.audit().errors)
                # Independently read the actual revised native sheets, not the old index.
                joint_spec=importlib.util.spec_from_file_location('joint_gate',joint_cli)
                joint_gate=importlib.util.module_from_spec(joint_spec);joint_spec.loader.exec_module(joint_gate)
                revised_manifest=json.loads((target/'source-map.json').read_text())
                revised_sheets=joint_gate.native_sheets(target,revised_manifest)
                self.assertEqual(len(revised_sheets),6)
                self.assertEqual({oid for s in revised_sheets for oid in s['mappedObjectIds']},set(rows))
                if unit==6:
                    revised_dwg=root/'actual-revised-native-dwg'
                    dwg_cli=CLI.with_name('verify-native-dwg-delivery.mjs')
                    command=['node',str(dwg_cli),str(target),sha(target/'source-map.json'),str(revised_dwg)]
                    # Replay the revised original source, not merely the revised drawing files.
                    revised_plan=copy.deepcopy(json.loads(batch.read_text()))
                    revised_floor=revised_plan['floors'][0]
                    revised_floor['projection']='area-plane.json'
                    revised_floor['selection'].update(sourceSHA256=sha(source),
                        projectionEvidenceSHA256=sha(root/'area-plane.json'))
                    revised_batch=write('revised-recovery-plan.json',revised_plan)
                    revised_admission=root/'area-admission.json'
                    revised_pairs=[root/item[key] for item in json.loads((root/'area-evidence.json').read_text())
                                   for key in ('source','review')]
                    revised_args=[sys.executable,str(joint_cli),str(revised_batch),sha(revised_batch),
                        str(target),sha(target/'source-map.json'),str(previous/'model.json'),
                        str(revised_admission),sha(revised_admission),*map(str,revised_pairs)]
                    missing=subprocess.run(revised_args+['--dwg-output',str(revised_dwg)],
                        cwd=ROOT,capture_output=True,text=True,timeout=30)
                    self.assertEqual(missing.returncode,1,missing.stderr)
                    self.assertIn('Revision predecessor binding mismatch',missing.stderr)
                    self.assertFalse(revised_dwg.exists())
                    bad_previous=subprocess.run(revised_args+['--previous',str(previous),'--previous-sha','0'*64,
                        '--dwg-output',str(revised_dwg)],cwd=ROOT,capture_output=True,text=True,timeout=30)
                    self.assertEqual(bad_previous.returncode,1,bad_previous.stderr)
                    self.assertFalse(revised_dwg.exists())
                    receipt=subprocess.run(revised_args+['--previous',str(previous),'--previous-sha',
                        sha(previous/'source-map.json'),'--dwg-output',str(revised_dwg)],
                        cwd=ROOT,capture_output=True,text=True,timeout=500)
                    self.assertEqual(receipt.returncode,2,receipt.stderr)
                    joint_revision=json.loads(receipt.stdout)
                    self.assertEqual(joint_revision['revisionOfSourceMapSHA256'],sha(previous/'source-map.json'))
                    self.assertTrue(joint_revision['sourceReplay']['drawingReplayVerified'])
                    self.assertFalse(joint_revision['engineeringApproved'])
                    self.assertEqual(len(joint_revision['planarCrosscheck']['checkedObjects']),8)
                    # Both native labels still say 20.00 m². Check the independent
                    # association evidence and keep the original conflicts visible.
                    room_check=joint_revision['planarCrosscheck']['roomCrosscheck']
                    proofs=room_check['repeatedAreaWitnesses']
                    self.assertFalse(room_check['quantityEligible'])
                    self.assertEqual({v['roomId']:v['handlePath'] for v in proofs},
                                     {f'R{i}':handle(labels[i][0]) for i in range(2)})
                    for v in proofs:
                        close(v['areaM2'],20)
                        self.assertEqual(v['rawConflicts'][0]['code'],'duplicate-area-label-text')
                    proof_spec=importlib.util.spec_from_file_location('room_proof',CLI.with_name('review-projected-cad-room-batch.py'))
                    proof_gate=importlib.util.module_from_spec(proof_spec)
                    proof_spec.loader.exec_module(proof_gate)
                    recovered=proof_gate.replay(revised_batch,sha(revised_batch))
                    self.assertEqual(recovered['summary']['isolated'],2)
                    for defect in ('reused-handle','wrong-room','second-conflict','overlap','bad-area','outside'):
                        broken=copy.deepcopy(recovered)
                        bindings=[b for b in broken['sourceBindings'] if 'labelId' in b]
                        if defect=='reused-handle': bindings[0]['handlePath']=bindings[1]['handlePath']
                        if defect=='wrong-room': bindings[0]['roomId']=bindings[1]['roomId']
                        if defect=='second-conflict': broken['labels'][0]['conflicts'].append({'code':'area-disagreement'})
                        if defect=='overlap':
                            for xy in broken['rooms'][1]['boundaryRecovery']['boundary']['vertices']: xy[0]-=.3
                        if defect=='bad-area': broken['rooms'][0]['boundaryAreaM2']+=.001
                        if defect=='outside':
                            bindings[0]['anchorM']=broken['labels'][0]['point']=broken['rooms'][0]['boundaryRecovery']['seedM']=[-1.,2.]
                        with self.assertRaisesRegex(ValueError,'Unresolved recovered room'):
                            proof_gate.repeated_area_witnesses(broken)
                    report=joint_revision['nativeDWG']
                    checked=report['independentDXFReadback']
                    self.assertEqual(len(checked),6)
                    self.assertEqual(report['projectRevision'],new['revision'])
                    # Revised CAD geometry changes at least one actual readback.
                    old_by_id={s['sheetId']:s for s in joined_evidence['nativeDWG']['sheets']}
                    self.assertTrue(any(s['sourceSHA256']!=old_by_id[s['sheetId']]['sourceSHA256'] for s in report['sheets']))
                    rejected=subprocess.run(command,cwd=ROOT,capture_output=True,text=True,timeout=30)
                    self.assertEqual(rejected.returncode,1,rejected.stderr)
                    self.assertIn('output already exists',rejected.stderr)
                    bad=root/'stale-native-dwg'
                    rejected=subprocess.run(['node',str(dwg_cli),str(target),'0'*64,str(bad)],
                        cwd=ROOT,capture_output=True,text=True,timeout=30)
                    self.assertEqual(rejected.returncode,1,rejected.stderr)
                    self.assertFalse(bad.exists())
                # Joint selected substrate remeasurement from the two actual CAD/BIM receipts.
                options=[]
                for tag,folder in [('old',previous),('new',target)]:
                    option=json.loads(node("""import fs from 'node:fs';import {hashJSON} from './dist/core/production-data.js';import {reviewAuthoredRoomFinishBoundary as review} from './dist/core/interiors/authored-room-finish-bridge.js';
const p=JSON.parse(fs.readFileSync(process.argv[1],'utf8')),source='Public synthetic finish selection',rate=value=>({value,source,region:'synthetic',date:'2026-12-17'}),face=(offsetM,value)=>({offsetM,elevationSource:source,measurementSource:source,finishSource:source,rate:rate(value),exclusions:[]}),rooms=[];
for(const spaceId of ['R0','R1']){const base={expectedProjectSHA256:await hashJSON(p),expectedRevision:p.revision,spaceId,selectionSource:source},b=await review(p,base);rooms.push({...base,currency:'CNY',floor:face(0,40),ceiling:face(2.5,50),requiredClearHeightM:2.4,clearHeightSource:source,skirtingHeightM:.1,selections:b.edges.flatMap(e=>e.segments.map(s=>({wallId:s.wallId,side:s.side,measurementSource:source,rates:{wall:rate(10),skirting:rate(20),reveal:rate(30)},revealDetails:s.wallId==='SHARED'?[{openingId:'SHARED-D',depthM:{start:.1,end:.1,head:.1,sill:0},source}]:[]})))});}console.log(JSON.stringify({openingId:'SHARED-D',rooms}));""",folder/'model.json'))
                    options.append(write(tag+'-joint.json',option))
                def joint(a=options[0],b=options[1],digest=None):
                    return subprocess.run(['node',str(CLI),'--verify-joint-finish-revision',str(previous),sha(previous/'source-map.json'),str(target),sha(target/'source-map.json'),str(a),digest or sha(a),str(b),sha(b)],cwd=ROOT,capture_output=True,text=True)
                result=joint();self.assertEqual(result.returncode,0,result.stderr)
                j=json.loads(result.stdout)['jointFinishRevision'];areas={q['role']:q for q in j['quantities']}
                for role,a,b in [('floor',32,40),('ceiling',32,40),('wall',72,81.6),('skirting',2.96,3.36),('reveal',1.08,1.08)]:
                    close(areas[role]['before'],a);close(areas[role]['after'],b);close(areas[role]['delta'],b-a)
                close(j['selectedScopePriceDelta'],824);self.assertTrue(j['current']['coverageComplete']);self.assertFalse(j['engineeringApproved']);self.assertIsNone(j['wholeProjectBudget'])
                ledger=j['ledger'];self.assertEqual(len(ledger['rows']),10);close(ledger['coordinatedDelta'],824)
                for rid in ('R0','R1'):
                    lr=[r for r in ledger['rows'] if r['spaceId']==rid]
                    self.assertEqual(len(lr),5);close(sum(r['coordinatedDelta'] for r in lr),412)
                    for role,amount in [('floor',160),('ceiling',200),('wall',48),('skirting',4),('reveal',0)]:
                        close(next(r['coordinatedDelta'] for r in lr if r['role']==role),amount)
                self.assertFalse(ledger['engineeringApproved']);self.assertIsNone(ledger['wholeProjectBudget'])
                gp=[write(tag+'-groups.json',[{'kind':'joint','options':json.loads(p.read_text())}]) for tag,p in zip(('old','new'),options)]
                def grouped(old=gp[0],new=gp[1]):
                    return subprocess.run(['node',str(CLI),'--verify-grouped-finish-revision',str(previous),sha(previous/'source-map.json'),str(target),sha(target/'source-map.json'),str(old),sha(old),str(new),sha(new)],cwd=ROOT,capture_output=True,text=True)
                received=grouped();self.assertEqual(received.returncode,0,received.stderr)
                group=json.loads(received.stdout)['groupedFinishRevision'];close(group['selectedScopePriceDelta'],824);self.assertEqual(group['selectedRoomCount'],2);self.assertEqual(len(group['levels']),1)
                dup=[write(tag+'-duplicate-groups.json',json.loads(p.read_text())*2) for tag,p in zip(('old','new'),gp)]
                self.assertIn('Duplicate finish object across groups',grouped(*dup).stderr)
                split=[write(tag+'-split-groups.json',[{'kind':'room','options':json.loads(p.read_text())['rooms'][0]}]) for tag,p in zip(('old','new'),options)]
                self.assertIn('Shared finish source requires all witnessed rooms in one group',grouped(*split).stderr)
                # The legacy independent batch entry must not bypass the
                # same source closure when the other room is not selected.
                for explicit_reveal in (True,False):
                    batch_paths=[]
                    for tag,p in zip(('old','new'),options):
                        room=json.loads(p.read_text())['rooms'][0]
                        if not explicit_reveal:
                            for selection in room['selections']:selection['revealDetails']=[]
                        batch_paths.append(write(f'{tag}-one-side-batch-{explicit_reveal}.json',[room]))
                    direct_paths=[write(f'{tag}-one-side-direct-{explicit_reveal}.json',json.loads(p.read_text())[0]) for tag,p in zip(('old','new'),batch_paths)]
                    direct=subprocess.run(['node',str(CLI),'--verify-finish-revision',str(previous),sha(previous/'source-map.json'),str(target),sha(target/'source-map.json'),str(direct_paths[0]),sha(direct_paths[0]),str(direct_paths[1]),sha(direct_paths[1])],cwd=ROOT,capture_output=True,text=True)
                    self.assertNotEqual(direct.returncode,0)
                    self.assertIn('Shared finish source requires all witnessed rooms in one group',direct.stderr)
                    negatives+=1
                    batch=subprocess.run(['node',str(CLI),'--verify-finish-batch-revision',str(previous),sha(previous/'source-map.json'),str(target),sha(target/'source-map.json'),str(batch_paths[0]),sha(batch_paths[0]),str(batch_paths[1]),sha(batch_paths[1])],cwd=ROOT,capture_output=True,text=True)
                    self.assertNotEqual(batch.returncode,0)
                    self.assertIn('Shared finish source requires all witnessed rooms in one group',batch.stderr)
                    negatives+=1


                self.assertIn('stale source project',joint(b=options[0]).stderr)
                self.assertIn('Finish options SHA256 mismatch',joint(digest='0'*64).stderr)
                a,b=[json.loads(p.read_text()) for p in options];b['rooms'][0]['floor']['rate']=None
                self.assertIn('scope or prices changed',joint(b=write('changed-joint.json',b)).stderr)
                a['rooms'][0]['floor']['rate']=None
                missing=joint(write('unpriced-old.json',a),write('unpriced-new.json',b));self.assertEqual(missing.returncode,0,missing.stderr);self.assertIsNone(json.loads(missing.stdout)['jointFinishRevision']['selectedScopePriceDelta'])
                ml=json.loads(missing.stdout)['jointFinishRevision']['ledger'];self.assertIsNone(ml['coordinatedDelta']);self.assertTrue(all(r['coordinatedDelta'] is None for r in ml['rows']));self.assertGreater(sum(r['afterUnpricedLineCount'] for r in ml['rows']),0)
                a,b=[json.loads(p.read_text()) for p in options]
                for o in (a,b):
                    for room in o['rooms']:
                        next(s for s in room['selections'] if s['wallId']=='SHARED')['revealDetails'][0]['depthM'].update(start=.12,end=.12,head=.12)
                overlap=joint(write('overlap-old.json',a),write('overlap-new.json',b));self.assertEqual(overlap.returncode,0,overlap.stderr);oj=json.loads(overlap.stdout)['jointFinishRevision'];self.assertFalse(oj['current']['coverageComplete']);self.assertIsNone(oj['selectedScopePriceDelta'])
                self.assertIsNone(oj['ledger']['coordinatedDelta']);self.assertTrue(all(r['coordinatedAfter'] is None for r in oj['ledger']['rows']))
                swapped=area_run('area-swapped',previous,True)
                self.assertNotEqual(swapped.returncode,0);self.assertFalse((root/'area-swapped').exists());negatives+=1


                # Same actual source DXF, four explicitly reviewed levels.
                # Independent source blocks keep two untouched levels isolated.
                if unit==6:
                    mixed_project=root/'mixed-project.json'
                    node("""import fs from 'node:fs';import {createBimProject} from './dist/core/bim-model.js';import {normalizeBuildingProject} from './dist/core/building-project.js';const p=createBimProject({id:'PUBLIC-MIXED-FLOORS',floorCount:4});p.spaces=[];p.walls=[];p.openings=[];p.program=[];p.bim.suppressedDerivedIds=p.levels.map(l=>'slab-'+l.id);p.bim.types=JSON.parse(fs.readFileSync(process.argv[2],'utf8')).bim.types;fs.writeFileSync(process.argv[1],JSON.stringify(normalizeBuildingProject(p)));""",mixed_project,project)
                    mixed_base=json.loads(mixed_project.read_text())
                    mixed_source=root/'mixed.dxf';md=ezdxf.readfile(source)
                    def independent_room_block(name,z):
                        rb=md.blocks.new(name)
                        rc=[(0,0),(4,0),(4,4),(0,4)];rp=rb.add_lwpolyline(rc,close=True)
                        rw=[]
                        for a,b in zip(rc,rc[1:]+rc[:1]):
                            dx,dy=b[0]-a[0],b[1]-a[1];length=math.hypot(dx,dy);n=(dy/length*.2,-dx/length*.2)
                            rw.append((rb.add_line(a,b),rb.add_line((a[0]+n[0],a[1]+n[1]),(b[0]+n[0],b[1]+n[1]))))
                        rj=[rb.add_line((1,0),(1,-.2)),rb.add_line((2.2,-.2),(2.2,0))]
                        rb.add_text('16.00 m²',dxfattribs={'insert':(2,2)})
                        rt=md.modelspace().add_blockref(name,(10,20,z))
                        def rh(e):return [rt.dxf.handle,e.dxf.handle]
                        return {'outer':[rh(rp)],'walls':[[rh(a),rh(b)] for a,b in rw],'jambs':list(map(rh,rj)),'z':z}
                    geom={2:independent_room_block('RETAINED_ROOM',6),3:independent_room_block('FIXED_ROOM_2',9),4:independent_room_block('FIXED_ROOM_4',12)}
                    level_index={2:2,3:1,4:3}
                    md.saveas(mixed_source)
                    def mixed_admit(prior=None, all_levels=False, retained_only=False):
                        h=sha(mixed_source);paths=[];selected=[] if retained_only else copy.deepcopy(admission['floors'])
                        for i in ([2,3,4] if prior is None else [2] if all_levels or retained_only else []):
                            lv=mixed_base['levels'][level_index[i]]
                            selected.append({'sourceSHA256':h,'reportSHA256':'','levelId':lv['id'],'elevation':lv['elevation'],'translation':[7,5],'reference':f'Synthetic independent level {i}','room':{'id':f'R{i}','name':f'R{i}','kind':'office','reference':'Synthetic independent room'},'walls':[{'id':f'R{i}-W{j}','name':f'R{i}-W{j}','linePaths':p,'kind':'external','height':3.1,'reference':'Synthetic independent wall'} for j,p in enumerate(geom[i]['walls'])],'openings':[{'id':f'R{i}-D','name':f'R{i} door','jambLinePaths':geom[i]['jambs'],'kind':'door','typeId':'DOOR','height':2.1,'sill':0,'reference':'Synthetic independent door'}]})
                        for f in selected:
                            i=int(f['room']['id'][1:]);bind={'sourceSHA256':h,'unitEvidenceSHA256':None}
                            pl=write(f'mixed-plane-{i}.json',{**bind,'frameId':f'mixed-{i if i>=2 else 0}','source':'synthetic','reviewState':'confirmed','reviewReference':'synthetic','originMetres':[10,20,geom[i]['z'] if i>=2 else 3],'uAxis':[1,0,0],'vAxis':[0,1,0]})
                            bind['projectionEvidenceSHA256']=sha(pl)
                            outer=geom[i]['outer'] if i>=2 else json.loads((root/f'room-{i}.json').read_text())['outer']
                            wp=[w['linePaths'] for w in f['walls']];jp=f['openings'][0]['jambLinePaths'];host=wp[0 if i>=2 else (1 if i==0 else 3)]
                            sel=write(f'mixed-room-{i}.json',{**bind,'selectionSource':'synthetic explicit room','outer':outer,'holes':[]})
                            wb={**bind,'boundarySelectionSHA256':sha(sel)}
                            wl=write(f'mixed-wall-{i}.json',{**wb,'selectionSource':'synthetic walls','pairs':wp})
                            op=write(f'mixed-op-{i}.json',{**wb,'wallSelectionSHA256':sha(wl),'selectionSource':'synthetic door','openings':[{'wallLinePaths':host,'jambLinePaths':jp,'declaredKind':'door'}]})
                            report=write(f'mixed-report-{i}.json',review.inspect(mixed_source,sel,sha(sel),pl,sha(pl),wl,sha(wl),op,sha(op)))
                            f.update(sourceSHA256=h,reportSHA256=sha(report));paths.extend([mixed_source,report])
                        p=mixed_project if prior is None else prior/'model.json';model=json.loads(p.read_text())
                        a={'projectSHA256':sha(p),'projectId':model['id'],'projectRevision':model['revision'],'reference':'Synthetic mixed floor admission','sharedWallMode':'opposite-source-pairs-v1','floors':selected}
                        if prior is not None:a['revisionOfSourceMapSHA256']=sha(prior/'source-map.json')
                        return write('mixed-admission.json',a),paths
                    replay_stages={}
                    def snapshot_replay(out,a,paths):
                        # Preserve actual input bytes before later CAD edits overwrite files.
                        snap=root/(out.name+'-replay-inputs')
                        snap.mkdir()
                        decision=snap/'admission.json'
                        decision.write_bytes(a.read_bytes())
                        saved=[]
                        for i in range(0,len(paths),2):
                            source=snap/f'source-{i//2}.dxf'
                            report=snap/f'report-{i//2}.json'
                            source.write_bytes(paths[i].read_bytes())
                            report.write_bytes(paths[i+1].read_bytes())
                            saved.append({'source':str(source),'report':str(report)})
                        replay_stages[out.name]={'dir':str(out),'sourceMapSHA256':sha(out/'source-map.json'),'admission':str(decision),'admissionSHA256':sha(decision),'inputs':saved}
                    def mixed_run(out,prior=None):
                        a,paths=mixed_admit(prior)
                        head=[str(mixed_project)] if prior is None else ['--revise',str(prior),sha(prior/'source-map.json')]
                        r=subprocess.run(['node',str(CLI),*head,str(a),sha(a),str(out),*map(str,paths)],cwd=ROOT,capture_output=True,text=True)
                        self.assertEqual(r.returncode,0,r.stderr)
                        snapshot_replay(out,a,paths)
                    mixed_old=root/'mixed-old';mixed_new=root/'mixed-new'
                    mixed_run(mixed_old)
                    initial_map=json.loads((mixed_old/'source-map.json').read_text())
                    self.assertEqual(len(initial_map['floorCoverage']),4)
                    self.assertEqual({x['objectId'] for x in initial_map['mapping'] if x['category']=='space'},{'R0','R1','R2','R3','R4'})
                    stable_levels={mixed_base['levels'][i]['id'] for i in (1,3)}
                    stable_sources=[x for x in initial_map['mapping'] if x['levelId'] in stable_levels]
                    self.assertEqual(len(stable_sources),12)
                    m=ezdxf.readfile(mixed_source)
                    def extend_mixed(y):return y+1 if y>=4.99 else y
                    for e in m.blocks['ROOMS']:
                        if e.dxftype()=='LINE':
                            for attr in ('start','end'):
                                x,y,z=getattr(e.dxf,attr);setattr(e.dxf,attr,(x,extend_mixed(y),z))
                        elif e.dxftype()=='LWPOLYLINE':
                            e.set_points([(x,extend_mixed(y)) for x,y in e.get_points('xy')],format='xy')
                    for label in labels:m.entitydb[label[0].dxf.handle].dxf.text='24.00 m²'
                    m.saveas(mixed_source);self.assertFalse(ezdxf.readfile(mixed_source).audit().errors)
                    mixed_run(mixed_new,mixed_old)
                    # Explicit full-depth return must use the actual source-bound
                    # normalized wall thickness, not its rounded nominal label.
                    retained_thicknesses=[]
                    old_mapping={m['objectId']:m for m in json.loads((mixed_old/'source-map.json').read_text())['mapping']}
                    self.assertEqual(old_mapping['R2-D']['hostId'],'R2-W0')
                    self.assertEqual(old_mapping['R2-W0']['category'],'wall')
                    self.assertEqual(old_mapping['R2-W0']['levelId'],old_mapping['R2']['levelId'])
                    for folder in (mixed_old,mixed_new):
                        model=json.loads((folder/'model.json').read_text())
                        auth=model['bim']['authoring']
                        door=next(o for o in auth['openings'] if o['id']=='R2-D')
                        self.assertEqual(door['wallId'],old_mapping['R2-D']['hostId'])
                        wall=next(w for w in auth['walls'] if w['id']==door['wallId'])
                        self.assertEqual(wall['levelId'],old_mapping['R2']['levelId'])
                        depth=json.loads(node("""import fs from 'node:fs';import {authoringWallDimensions} from './dist/core/bim-authoring.js';const p=JSON.parse(fs.readFileSync(process.argv[1],'utf8')),w=p.bim.authoring.walls.find(w=>w.id==='R2-W0');console.log(JSON.stringify(authoringWallDimensions(w,p).thickness));""",folder/'model.json'))
                        close(depth,.2)
                        retained_thicknesses.append(depth)
                    self.assertEqual(*retained_thicknesses)
                    group_paths=[]
                    for tag,folder in [('old',mixed_old),('new',mixed_new)]:
                        g=json.loads(node("""import fs from 'node:fs';import {hashJSON} from './dist/core/production-data.js';import {reviewAuthoredRoomFinishBoundary as review} from './dist/core/interiors/authored-room-finish-bridge.js';
const p=JSON.parse(fs.readFileSync(process.argv[1],'utf8')),source='Public synthetic mixed finish selection',rate=value=>({value,source,region:'synthetic',date:'2026-12-17'}),face=(offsetM,value)=>({offsetM,elevationSource:source,measurementSource:source,finishSource:source,rate:rate(value),exclusions:[]}),rooms=[],retainedDepth=JSON.parse(process.argv[2]);
for(const spaceId of ['R0','R1','R2']){const base={expectedProjectSHA256:await hashJSON(p),expectedRevision:p.revision,spaceId,selectionSource:source},b=await review(p,base);rooms.push({...base,currency:'CNY',floor:face(0,40),ceiling:face(2.5,50),requiredClearHeightM:2.4,clearHeightSource:source,skirtingHeightM:.1,selections:b.edges.flatMap(e=>e.segments.map(s=>({wallId:s.wallId,side:s.side,measurementSource:source,rates:{wall:rate(10),skirting:rate(20),reveal:rate(30)},revealDetails:s.wallId==='SHARED'?[{openingId:'SHARED-D',depthM:{start:.1,end:.1,head:.1,sill:0},source}]:s.wallId==='R2-W0'?[{openingId:'R2-D',depthM:{start:retainedDepth,end:retainedDepth,head:retainedDepth,sill:0},source}]:[]})))});}console.log(JSON.stringify([{kind:'joint',options:{openingId:'SHARED-D',rooms:rooms.slice(0,2)}},{kind:'room',options:rooms[2]}]));""",folder/'model.json',json.dumps(retained_thicknesses[0])))
                        group_paths.append(write(f'mixed-{tag}-groups.json',g))
                    r=subprocess.run(['node',str(CLI),'--verify-grouped-finish-revision',str(mixed_old),sha(mixed_old/'source-map.json'),str(mixed_new),sha(mixed_new/'source-map.json'),str(group_paths[0]),sha(group_paths[0]),str(group_paths[1]),sha(group_paths[1])],cwd=ROOT,capture_output=True,text=True)
                    self.assertEqual(r.returncode,0,r.stderr)
                    g=json.loads(r.stdout)['groupedFinishRevision']
                    self.assertEqual(g['selectedRoomCount'],3);self.assertEqual(len(g['levels']),2)
                    close(g['selectedScopePriceDelta'],824)
                    close(g['levels'][0]['selectedScopePriceDelta'],824);close(g['levels'][1]['selectedScopePriceDelta'],0)
                    floor=next(q for q in g['quantities'] if q['role']=='floor');close(floor['before'],56);close(floor['after'],64)
                    retained_reveal=next(q for q in g['groups'][1]['quantities'] if q['role']=='reveal')
                    expected_reveal=(2*2.1+1.2)*.2
                    close(retained_reveal['before'],expected_reveal);close(retained_reveal['after'],expected_reveal)
                    close(retained_reveal['delta'],0)
                    self.assertAlmostEqual(g['priceReview']['knownSubtotalDelta'],824)
                    self.assertEqual(g['priceReview']['after']['unpricedRows'],[])
                    missing_groups=[]
                    for tag,p in zip(('old','new'),group_paths):
                        opts=json.loads(p.read_text());opts[0]['options']['rooms'][0]['ceiling']['rate']=None
                        missing_groups.append(write(f'mixed-{tag}-groups-missing.json',opts))
                    rr=subprocess.run(['node',str(CLI),'--verify-grouped-finish-revision',str(mixed_old),sha(mixed_old/'source-map.json'),str(mixed_new),sha(mixed_new/'source-map.json'),str(missing_groups[0]),sha(missing_groups[0]),str(missing_groups[1]),sha(missing_groups[1])],cwd=ROOT,capture_output=True,text=True)
                    self.assertEqual(rr.returncode,0,rr.stderr)
                    missing=json.loads(rr.stdout)['groupedFinishRevision'];pr=missing['priceReview']
                    self.assertIsNone(missing['selectedScopeAfter']);self.assertIsNone(missing['selectedScopePriceDelta'])
                    self.assertEqual(pr['after']['coverageCompleteGroupCount'],2)
                    self.assertEqual(len(pr['after']['unpricedRows']),1)
                    row=pr['after']['unpricedRows'][0]
                    self.assertEqual((row['spaceId'],row['role'],row['groupKind']),('R0','ceiling','joint'))
                    self.assertEqual(row['groupRoomIds'],['R0','R1']);self.assertIsNone(row['amount'])
                    self.assertAlmostEqual(pr['after']['knownSubtotalCoverageCompleteGroups'],sum(x['current']['knownSubtotal'] for x in missing['groups']))
                    self.assertAlmostEqual(pr['levels'][1]['knownSubtotalDelta'],0)
                    # An actual 1 mm overshoot is not representational roundoff;
                    # even consistently rebound options must be rejected.
                    bad_paths=[]
                    for tag,p in zip(('old','new'),group_paths):
                        opts=json.loads(p.read_text())
                        detail=next(s for s in opts[1]['options']['selections'] if s['wallId']=='R2-W0')['revealDetails'][0]
                        detail['depthM']['start']+=.001
                        bad_paths.append(write(f'mixed-{tag}-overdeep.json',opts))
                    bad=subprocess.run(['node',str(CLI),'--verify-grouped-finish-revision',str(mixed_old),sha(mixed_old/'source-map.json'),str(mixed_new),sha(mixed_new/'source-map.json'),str(bad_paths[0]),sha(bad_paths[0]),str(bad_paths[1]),sha(bad_paths[1])],cwd=ROOT,capture_output=True,text=True)
                    self.assertNotEqual(bad.returncode,0);self.assertIn('reveal depth start invalid',bad.stderr)
                    negatives+=1
                    self.assertTrue(g['groups'][1]['retainedSourceScope']);self.assertFalse(g['engineeringApproved']);self.assertIsNone(g['wholeProjectBudget'])
                    # A genuinely independent retained room still recalculates.
                    independent=[write(f'mixed-{tag}-independent-batch.json',[json.loads(p.read_text())[1]['options']]) for tag,p in zip(('old','new'),group_paths)]
                    batch=subprocess.run(['node',str(CLI),'--verify-finish-batch-revision',str(mixed_old),sha(mixed_old/'source-map.json'),str(mixed_new),sha(mixed_new/'source-map.json'),str(independent[0]),sha(independent[0]),str(independent[1]),sha(independent[1])],cwd=ROOT,capture_output=True,text=True)
                    self.assertEqual(batch.returncode,0,batch.stderr)
                    batch_receipt=json.loads(batch.stdout)['finishBatchRevision']
                    close(batch_receipt['selectedScopePriceDelta'],0)
                    self.assertIsNone(batch_receipt['wholeProjectBudget'])

                    for folder in (mixed_old,mixed_new):
                        for sheet in json.loads((folder/'BIM-drawings-index.json').read_text())['sheets']:
                            self.assertFalse(ezdxf.readfile(folder/sheet['dxf']).audit().errors)
                    print('Four-level actual DXF, selected 3-room finish scope: 56 -> 64 m2, selected delta 824 CNY, retained level 0')
                    # Both levels in one controlled revision of the same original receipt.
                    # The shared room edit remains on level 1; independently extend level 2.
                    m=ezdxf.readfile(mixed_source)
                    for e in m.blocks['RETAINED_ROOM']:
                        if e.dxftype()=='LINE':
                            for attr in ('start','end'):
                                x,y,z=getattr(e.dxf,attr);setattr(e.dxf,attr,(x,y+1 if y>=3.99 else y,z))
                        elif e.dxftype()=='LWPOLYLINE':
                            e.set_points([(x,y+1 if y>=3.99 else y) for x,y in e.get_points('xy')],format='xy')
                        elif e.dxftype()=='TEXT':e.dxf.text='20.00 m²'
                    m.saveas(mixed_source)
                    self.assertFalse(ezdxf.readfile(mixed_source).audit().errors)
                    # Revise only the previously retained floor, using the immediate
                    # receipt from the first partial revision, not the original receipt.
                    a2,pairs2=mixed_admit(mixed_new,retained_only=True)
                    successive=root/'mixed-successive'
                    r=subprocess.run(['node',str(CLI),'--revise',str(mixed_new),sha(mixed_new/'source-map.json'),str(a2),sha(a2),str(successive),*map(str,pairs2)],cwd=ROOT,capture_output=True,text=True)
                    self.assertEqual(r.returncode,0,r.stderr)
                    snapshot_replay(successive,a2,pairs2)
                    impact=json.loads(r.stdout)['revisionImpact']
                    self.assertEqual(impact['levelIds'],[mixed_base['levels'][2]['id']])
                    close(next(o for o in impact['objects'] if o['id']=='R2')['quantities']['area']['delta'],4)
                    m1=json.loads((mixed_new/'source-map.json').read_text());m2=json.loads((successive/'source-map.json').read_text())
                    self.assertEqual(m2['retainedSourceMapping'],m1['mapping']+stable_sources)
                    self.assertEqual({x['objectId'] for x in m2['mapping']},{x['objectId'] for x in m1['retainedSourceMapping'] if x['levelId']==mixed_base['levels'][2]['id']})
                    def verify_revision_chain(*folders):
                        return subprocess.run(['node',str(CLI),'--verify-revision-chain-from-base',str(mixed_project),sha(mixed_project),*[s for folder in folders for s in (str(folder),sha(folder/'source-map.json'))]],cwd=ROOT,capture_output=True,text=True)
                    chain=verify_revision_chain(mixed_old,mixed_new,successive)
                    self.assertEqual(chain.returncode,0,chain.stderr)
                    c=json.loads(chain.stdout)
                    self.assertTrue(c['revisionChainVerified']);self.assertFalse(c['originalSourcesRevalidated']);self.assertFalse(c['engineeringApproved'])
                    plan_data={'schemaVersion':1,'stages':[replay_stages[f.name] for f in (mixed_old,mixed_new,successive)]}
                    plan=write('mixed-source-replay-plan.json',plan_data)
                    def run_source_chain(p,digest=None):
                        return subprocess.run(['node',str(CLI),'--verify-source-revision-chain-from-base',str(mixed_project),sha(mixed_project),str(p),digest or sha(p)],cwd=ROOT,capture_output=True,text=True)
                    verified=run_source_chain(plan)
                    self.assertEqual(verified.returncode,0,verified.stderr)
                    rec=json.loads(verified.stdout)
                    self.assertTrue(rec['sourceRevisionChainReplayVerified'])
                    self.assertEqual(rec['sourceReplayPlanSHA256'],sha(plan))
                    self.assertFalse(rec['originalCADInterpretationRevalidated']);self.assertFalse(rec['engineeringApproved'])
                    self.assertEqual([s['kind'] for s in rec['replayStages']],['admission','revision','revision'])
                    self.assertTrue(all(s['sourcePairs']>0 and s['drawingReplayFiles']>0 and s['roomEvidenceCount']>0 for s in rec['replayStages']))
                    wrong_hash=run_source_chain(plan,'0'*64)
                    self.assertNotEqual(wrong_hash.returncode,0);self.assertIn('Source replay plan SHA256 mismatch',wrong_hash.stderr)
                    swapped=copy.deepcopy(plan_data)
                    swapped['stages'][2]['admission']=swapped['stages'][1]['admission']
                    swapped['stages'][2]['admissionSHA256']=swapped['stages'][1]['admissionSHA256']
                    bad=run_source_chain(write('mixed-swapped-replay-plan.json',swapped))
                    self.assertNotEqual(bad.returncode,0);self.assertIn('Replay admission SHA256 mismatch',bad.stderr)
                    missing=copy.deepcopy(plan_data)
                    missing['stages'][0]['inputs'][0]['source']=str(root/'missing-original.dxf')
                    bad=run_source_chain(write('mixed-missing-replay-plan.json',missing))
                    self.assertNotEqual(bad.returncode,0);self.assertIn('ENOENT',bad.stderr)
                    print('Four-level original-source replay chain: three native stages, wrong plan hash, swapped admission and missing source rejected')
                    self.assertEqual(c['sourceBoundObjects'],len(initial_map['mapping']))
                    self.assertEqual([s['kind'] for s in c['stages']],['admission','revision','revision'])
                    latest={x['objectId']:x['sourceMapSHA256'] for x in c['latestSourceMapByObject']}
                    self.assertEqual(latest['R0'],sha(mixed_new/'source-map.json'));self.assertEqual(latest['R2'],sha(successive/'source-map.json'))
                    for x in stable_sources:self.assertEqual(latest[x['objectId']],sha(mixed_old/'source-map.json'))
                    skipped=verify_revision_chain(mixed_old,successive)
                    self.assertNotEqual(skipped.returncode,0);self.assertIn('Revision receipt base mismatch',skipped.stderr)
                    replay=subprocess.run(['node',str(CLI),'--verify-source-revision-replay',str(mixed_new),sha(mixed_new/'source-map.json'),str(successive),sha(successive/'source-map.json'),str(a2),sha(a2),*map(str,pairs2)],cwd=ROOT,capture_output=True,text=True)
                    self.assertEqual(replay.returncode,0,replay.stderr);self.assertTrue(json.loads(replay.stdout)['drawingReplayVerified'])
                    for sheet in json.loads((successive/'BIM-drawings-index.json').read_text())['sheets']:
                        self.assertFalse(ezdxf.readfile(successive/sheet['dxf']).audit().errors)
                    # A re-pinned manifest with edited retained evidence must fail
                    # against the independently pinned immediate predecessor.
                    sm=successive/'source-map.json';saved=sm.read_bytes()
                    tampered=copy.deepcopy(m2);tampered['retainedSourceMapping'][0]['reference']='tampered retained reference'
                    try:
                        sm.write_text(json.dumps(tampered),encoding='utf-8')
                        failure=subprocess.run(['node',str(CLI),'--verify-revision',str(mixed_new),sha(mixed_new/'source-map.json'),str(successive),sha(sm)],cwd=ROOT,capture_output=True,text=True)
                        self.assertNotEqual(failure.returncode,0);self.assertIn('Revision retained source mapping mismatch',failure.stderr)
                        chain_failure=verify_revision_chain(mixed_old,mixed_new,successive)
                        self.assertNotEqual(chain_failure.returncode,0);self.assertIn('Revision retained source mapping mismatch',chain_failure.stderr)
                    finally:sm.write_bytes(saved)
                    print('Successive actual CAD revision: formerly retained floor +4 m2, retained-source tamper rejected')
                    a,pairs=mixed_admit(mixed_old,all_levels=True)
                    both=root/'mixed-both-levels'
                    cmd=['node',str(CLI),'--revise',str(mixed_old),sha(mixed_old/'source-map.json'),str(a),sha(a),str(both),*map(str,pairs)]
                    r=subprocess.run(cmd,cwd=ROOT,capture_output=True,text=True)
                    self.assertEqual(r.returncode,0,r.stderr)
                    impact=json.loads(r.stdout)['revisionImpact']
                    self.assertIsNone(impact['levelId']);self.assertEqual(set(impact['levelIds']),{mixed_base['levels'][i]['id'] for i in (0,2)})
                    rooms={o['id']:o['quantities']['area'] for o in impact['objects'] if o['category']=='space'}
                    self.assertEqual(set(rooms),{'R0','R1','R2'})
                    for room in rooms.values():close(room['delta'],4)
                    replay=subprocess.run(['node',str(CLI),'--verify-source-revision-replay',str(mixed_old),sha(mixed_old/'source-map.json'),str(both),sha(both/'source-map.json'),str(a),sha(a),*map(str,pairs)],cwd=ROOT,capture_output=True,text=True)
                    self.assertEqual(replay.returncode,0,replay.stderr);self.assertTrue(json.loads(replay.stdout)['drawingReplayVerified'])
                    for sheet in json.loads((both/'BIM-drawings-index.json').read_text())['sheets']:
                        self.assertFalse(ezdxf.readfile(both/sheet['dxf']).audit().errors)
                    chain=verify_revision_chain(mixed_old,both)
                    self.assertEqual(chain.returncode,0,chain.stderr)
                    self.assertTrue(json.loads(chain.stdout)['revisionChainVerified'])
                    for folder in (mixed_new,successive,both):
                        manifest=json.loads((folder/'source-map.json').read_text())
                        self.assertEqual([x for x in manifest['retainedSourceMapping'] if x['levelId'] in stable_levels],stable_sources)
                        idx=json.loads((folder/'BIM-drawings-index.json').read_text())
                        self.assertEqual({s['view']['levelId'] for s in idx['sheets'] if s['view']['kind']=='room-plan'},{l['id'] for l in mixed_base['levels']})
                    # Rebind identical finish scope to the actual new model, not to the
                    # intermediate single-level revision. No new prices/decisions.
                    both_options=write('mixed-both-groups.json',json.loads(node("""import fs from 'node:fs';import {hashJSON} from './dist/core/production-data.js';const p=JSON.parse(fs.readFileSync(process.argv[1],'utf8')),g=JSON.parse(fs.readFileSync(process.argv[2],'utf8')),h=await hashJSON(p);for(const group of g)for(const opt of group.kind==='joint'?group.options.rooms:[group.options]){opt.expectedProjectSHA256=h;opt.expectedRevision=p.revision;}console.log(JSON.stringify(g));""",both/'model.json',group_paths[0])))
                    result=subprocess.run(['node',str(CLI),'--verify-grouped-finish-revision',str(mixed_old),sha(mixed_old/'source-map.json'),str(both),sha(both/'source-map.json'),str(group_paths[0]),sha(group_paths[0]),str(both_options),sha(both_options)],cwd=ROOT,capture_output=True,text=True)
                    self.assertEqual(result.returncode,0,result.stderr)
                    group=json.loads(result.stdout)['groupedFinishRevision']
                    self.assertEqual(group['selectedRoomCount'],3);self.assertEqual(len(group['levels']),2)
                    self.assertTrue(all(not g['retainedSourceScope'] for g in group['groups']))
                    floor=next(q for q in group['quantities'] if q['role']=='floor')
                    close(floor['before'],56);close(floor['after'],68)
                    self.assertTrue(all(l['selectedScopePriceDelta']>0 for l in group['levels']))
                    close(group['selectedScopePriceDelta'],sum(l['selectedScopePriceDelta'] for l in group['levels']))
                    self.assertIsNone(group['wholeProjectBudget']);self.assertFalse(group['engineeringApproved'])
                    # Omit just one of the shared rooms but still select both levels.
                    # Full identity coverage must reject, not silently retain part of a selected floor.
                    partial=json.loads(a.read_text());partial['floors'].pop(1)
                    bad=write('mixed-partial-multi-revision.json',partial)
                    r=subprocess.run(['node',str(CLI),'--revise',str(mixed_old),sha(mixed_old/'source-map.json'),str(bad),sha(bad),str(root/'mixed-partial-rejected'),*map(str,pairs[:2]+pairs[4:])],cwd=ROOT,capture_output=True,text=True)
                    self.assertNotEqual(r.returncode,0);self.assertIn('Revision requires identical reviewed floor identities',r.stderr)
                    print('Four-level actual CAD revision: nonadjacent levels 1 and 3, three rooms each +4 m2; levels 2 and 4 retained; chain tamper and skipped predecessor rejected')

        print(f'2 real shared-room DXF deliveries, 2 rooms/7 walls/1 door each, 12 actual CAD sheets, {checks} independent scalars, max error {max_error:.17g}, {negatives} rejected mutations')


    def test_actual_concave_holed_room_two_shared_doors_and_revision(self):
        """Actual source rings, two shared openings and one selected level of four."""
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory)
            def write(name,data):
                p=root/name
                p.write_text(json.dumps(data),encoding='utf-8')
                return p
            def node(*args):
                return subprocess.run(['node',*map(str,args)],cwd=ROOT,capture_output=True,text=True)
            def success(result):
                self.assertEqual(result.returncode,0,result.stderr)
                return json.loads(result.stdout)
            project=root/'base.json'
            result=node('--input-type=module','-e',"""import fs from 'node:fs';import {createBimProject} from './dist/core/bim-model.js';import {normalizeBuildingProject} from './dist/core/building-project.js';
const p=createBimProject({id:'PUBLIC-COMPLEX-SHARED',floorCount:4});p.spaces=[];p.walls=[];p.openings=[];p.program=[];Object.assign(p.buildings[0],{width:14.2,depth:12});p.bim.suppressedDerivedIds=p.levels.map(l=>'slab-'+l.id);p.bim.types=[{id:'DOOR',name:'Explicit synthetic door',category:'door',materialId:null,parameters:{width:1.2,height:2.1,frameWidth:.05,frameDepth:.08,panelThickness:.04,operation:'fixed'}}];fs.writeFileSync(process.argv[1],JSON.stringify(normalizeBuildingProject(p)));""",project)
            self.assertEqual(result.returncode,0,result.stderr)
            blank=json.loads(project.read_text())
            self.assertEqual(len(blank['levels']),4)
            self.assertEqual((blank['buildings'][0]['width'],blank['buildings'][0]['depth']),(14.2,12))
            self.assertTrue(all(not blank[k] for k in ('spaces','walls','openings','program')))
            doc=ezdxf.new('R2013',units=6)
            m=doc.modelspace()
            room_a=m.add_lwpolyline([(0,0),(4,0),(4,4),(2,4),(2,6),(0,6)],close=True)
            room_b=m.add_lwpolyline([(4.2,0),(8.2,0),(8.2,4),(4.2,4)],close=True)
            hole=m.add_lwpolyline([(.5,.5),(.5,1.5),(1.5,1.5),(1.5,.5)],close=True)
            faces=[m.add_line((4,0),(4,4)),m.add_line((4.2,4),(4.2,0))]
            jambs=[[m.add_line((4,lo),(4.2,lo)),m.add_line((4.2,hi),(4,hi))]
                   for lo,hi in ((.5,1.7),(2.2,3.4))]
            ah,bh,hh=[e.dxf.handle for e in (room_a,room_b,hole)]
            face_paths=[[e.dxf.handle] for e in faces]
            jamb_paths=[[[e.dxf.handle] for e in pair] for pair in jambs]
            area_labels=[m.add_text('19 m2',dxfattribs={'insert':(3,2)}),
                         m.add_text('16 m2',dxfattribs={'insert':(6,2)})]
            area_handles=[e.dxf.handle for e in area_labels]
            source=root/'initial.dxf';doc.saveas(source)
            def admission(source,tag,base_path,previous_map=None):
                current=json.loads(base_path.read_text())
                level=current['levels'][0]
                # Reopen original native bytes; no fabricated report or area fit.
                reopened=ezdxf.readfile(source)
                self.assertFalse(reopened.audit().errors)
                bind={'sourceSHA256':sha(source),'unitEvidenceSHA256':None}
                plane=write(tag+'-plane.json',{**bind,'frameId':'public-complex','source':'explicit synthetic frame','reviewState':'confirmed','reviewReference':'synthetic','originMetres':[0,0,0],'uAxis':[1,0,0],'vAxis':[0,1,0]})
                bind['projectionEvidenceSHA256']=sha(plane)
                floors=[];pairs=[]
                for i,h in enumerate((ah,bh)):
                    wp=face_paths if i==0 else face_paths[::-1]
                    jp=[p if i==0 else p[::-1] for p in jamb_paths]
                    sel=write(f'{tag}-room-{i}.json',{**bind,'selectionSource':'explicit synthetic closed ring','outer':[[h]],'holes':[[[hh]]] if i==0 else []})
                    wb={**bind,'boundarySelectionSHA256':sha(sel)}
                    wall=write(f'{tag}-wall-{i}.json',{**wb,'selectionSource':'selected shared wall only','pairs':[wp]})
                    op=write(f'{tag}-op-{i}.json',{**wb,'wallSelectionSHA256':sha(wall),'selectionSource':'two distinct selected full-thickness jamb pairs','openings':[{'wallLinePaths':wp,'jambLinePaths':p,'declaredKind':'door'} for p in jp]})
                    report=review.inspect(source,sel,sha(sel),plane,sha(plane),wall,sha(wall),op,sha(op))
                    self.assertEqual(len(report['openingRecords']),2)
                    self.assertTrue(all(o['status']=='full-local-outside-face-review' for o in report['openingRecords']))
                    rp=write(f'{tag}-report-{i}.json',report);pairs.extend([source,rp])
                    floors.append({'sourceSHA256':sha(source),'reportSHA256':sha(rp),'levelId':level['id'],'elevation':level['elevation'],'translation':[3,3],'reference':'explicit common level and frame','room':{'id':f'R{i}','name':f'R{i}','kind':'office','reference':'explicit selected room outline'},'walls':[{'id':'SHARED','name':'Shared wall','linePaths':wp,'kind':'internal','height':3.1,'reference':'explicit shared wall faces'}],'openings':[{'id':f'D{j}','name':f'D{j}','jambLinePaths':p,'kind':'door','typeId':'DOOR','height':2.1,'sill':0,'reference':'explicit type and full-thickness jamb pair'} for j,p in enumerate(jp)]})
                data={'projectSHA256':sha(base_path),'projectId':current['id'],'projectRevision':current['revision'],'reference':'partial selected source scope only','sharedWallMode':'opposite-source-pairs-v1','floors':floors}
                if previous_map is not None:
                    data['revisionOfSourceMapSHA256']=sha(previous_map)
                return write(tag+'-admission.json',data),pairs
            # Preserve the exact prior CI failure as a negative case: the
            # default 28 x 18 m envelope puts the positive-y section at 9 m,
            # beyond the only selected solid (local y=3..7 m).
            wide=json.loads(project.read_text())
            wide['buildings'][0].update(width=28,depth=18)
            wide_path=write('wide-empty-section-base.json',wide)
            wp,wpairs=admission(source,'wide',wide_path)
            wide_out=root/'wide-refused'
            missing_section=node(CLI,wide_path,wp,sha(wp),wide_out,*wpairs)
            self.assertNotEqual(missing_section.returncode,0)
            self.assertIn('Empty drawing view is not an unadmitted floor plan',missing_section.stderr)
            self.assertFalse(wide_out.exists())
            # The explicitly bounded synthetic 14.2 x 12 m envelope has
            # section positions x=7.1 and y=6, both through the actual wall.
            # No source geometry, translation, or production gate is changed.
            ap,pairs=admission(source,'old',project)
            out=root/'old'
            success(node(CLI,project,ap,sha(ap),out,*pairs))
            def check(folder,expected_area):
                manifest=json.loads((folder/'source-map.json').read_text())
                model=json.loads((folder/'model.json').read_text())
                q=json.loads((folder/'admitted-quantities.json').read_text())
                rows={r['id']:r for r in q['rows']}
                self.assertEqual(set(rows),{'R0','R1','SHARED','D0','D1'})
                auth=model['bim']['authoring']
                self.assertEqual((len(auth['rooms']),len(auth['walls']),len(auth['openings'])),(2,1,2))
                self.assertEqual(len(next(r for r in auth['rooms'] if r['id']=='R0')['holes']),1)
                self.assertAlmostEqual(rows['R0']['area'],expected_area,places=8)
                self.assertAlmostEqual(rows['R1']['area'],16,places=8)
                self.assertAlmostEqual(rows['SHARED']['netVolume'],4*.2*3.1-2*1.2*2.1*.2,places=8)
                for o in auth['openings']:
                    self.assertEqual(o['wallId'],'SHARED')
                    self.assertAlmostEqual(o['width'],1.2,places=8)
                for oid in ('SHARED','D0','D1'):
                    row=next(r for r in manifest['mapping'] if r['objectId']==oid)
                    self.assertEqual({w['roomId'] for w in row['reviewBindings']},{'R0','R1'})
                self.assertEqual(len(manifest['floorCoverage']),4)
                self.assertEqual(sum(r['admissionState']=='selected-source-objects' for r in manifest['floorCoverage']),1)
                self.assertFalse(any(r['completeFloorCoverageClaimed'] for r in manifest['floorCoverage']))
                self.assertFalse(manifest['engineeringApproved'])
                index=json.loads((folder/'BIM-drawings-index.json').read_text())
                omitted=index['omittedViews']
                self.assertEqual(len(omitted),3)
                self.assertTrue(all(v['kind']=='plan' and v['reason']=='empty-view' for v in omitted))
                self.assertEqual({v['levelId'] for v in omitted},
                                 {r['levelId'] for r in manifest['floorCoverage'] if r['admissionState']=='not-admitted-this-run'})
                self.assertEqual(omitted,manifest['drawingOmissions'])
                self.assertEqual({s['view']['axis'] for s in index['sheets'] if s['view']['kind']=='section'},{'x','y'})
                self.assertEqual({s['view']['axis'] for s in index['sheets'] if s['view']['kind']=='elevation'},{'x','y'})
                for sheet in index['sheets']:
                    cad=ezdxf.readfile(folder/sheet['dxf'])
                    self.assertFalse(cad.audit().errors)
                    self.assertEqual(cad.header['$INSUNITS'],4)
                self.assertTrue(success(node(CLI,'--verify',folder,sha(folder/'source-map.json')))['receiptVerified'])
            def recovered_check(folder, native, tag, expected_area):
                # Existing complex native room rings are finite source geometry;
                # no fitted geometry or pre-populated recovered-room boundary.
                current=json.loads((folder/'model.json').read_text())
                chosen=current['levels'][0]
                entities=[{'id':'A','kind':'wall','handlePath':[ah],'segmentIndices':list(range(6))},
                          {'id':'B','kind':'wall','handlePath':[bh],'segmentIndices':list(range(4))},
                          {'id':'H','kind':'column','handlePath':[hh],'segmentIndices':list(range(4))}]
                selection={'levelId':chosen['id'],'frameId':'public-complex','elevationM':chosen['elevation'],
                           'sourceSHA256':sha(native),'projectionEvidenceSHA256':sha(root/(tag+'-plane.json')),
                           'unitEvidenceSHA256':None,'selectionSource':'explicit synthetic finite source rings',
                           'entities':entities,'rooms':[{'id':f'R{i}','name':f'R{i}','labelId':f'R{i}area',
                           'labelPath':[area_handles[i]],'sourceEntityIds':refs}
                           for i,refs in enumerate((['A','H'],['B']))]}
                plan=write(tag+'-recovered.json',{'schemaVersion':1,'floors':[{'source':native.name,
                    'projection':tag+'-plane.json','unitEvidence':None,'selection':selection}]})
                model_path,source_map=folder/'model.json',folder/'source-map.json'
                p=subprocess.run([sys.executable,str(CLI.with_name('review-projected-cad-room-batch.py')),
                    str(plan),sha(plan),'--verify-delivery',str(model_path),sha(model_path),
                    str(source_map),sha(source_map)],cwd=ROOT,capture_output=True,text=True,timeout=140)
                self.assertEqual(p.returncode,2,p.stderr)
                rows={r['roomId']:r for r in json.loads(p.stdout)['deliveredRoomCrosscheck']['rooms']}
                self.assertAlmostEqual(rows['R0']['netAreaM2'],expected_area,places=8)
                self.assertEqual(rows['R0']['holeCount'],1)
                self.assertAlmostEqual(rows['R1']['netAreaM2'],16,places=8)
                self.assertEqual(rows['R1']['holeCount'],0)
            recovered_check(out,source,'old',19)
            check(out,19)
            self.assertTrue(success(node(CLI,'--verify-source-replay',out,sha(out/'source-map.json'),project,ap,sha(ap),*pairs))['drawingReplayVerified'])
            # Actual native DXF change and save/reopen. Same ring handle, no fitted area.
            edited=ezdxf.readfile(source)
            edited.entitydb[hh].set_points([(.5,.5),(.5,1.5),(2,1.5),(2,.5)])
            edited.entitydb[area_handles[0]].dxf.text='18.5 m2'
            revised_source=root/'revised.dxf';edited.saveas(revised_source)
            self.assertEqual(len(list(ezdxf.readfile(revised_source).entitydb[hh].get_points('xy'))),4)
            self.assertNotEqual(sha(source),sha(revised_source))
            rp,rpairs=admission(revised_source,'new',out/'model.json',out/'source-map.json')
            revised=root/'new'
            result=success(node(CLI,'--revise',out,sha(out/'source-map.json'),rp,sha(rp),revised,*rpairs))
            check(revised,18.5)
            recovered_check(revised,revised_source,'new',18.5)
            delta=next(o for o in result['revisionImpact']['objects'] if o['id']=='R0')['quantities']['area']
            self.assertAlmostEqual(delta['delta'],-.5,places=8)
            self.assertTrue(success(node(CLI,'--verify-source-revision-replay',out,sha(out/'source-map.json'),revised,sha(revised/'source-map.json'),rp,sha(rp),*rpairs))['drawingReplayVerified'])
            # Individually valid explicit rooms, but new upper arm invades the L-shaped room.
            # The original shared wall and both door jamb pairs are still unchanged.
            conflict=ezdxf.readfile(source)
            conflict.entitydb[bh].set_points([(4.2,0),(8.2,0),(8.2,5.5),(1.5,5.5),(1.5,4),(4.2,4)])
            bad_source=root/'overlap.dxf';conflict.saveas(bad_source)
            bad,bpairs=admission(bad_source,'overlap',project)
            refused=root/'refused'
            failure=node(CLI,project,bad,sha(bad),refused,*bpairs)
            self.assertNotEqual(failure.returncode,0)
            self.assertIn('Overlapping admitted rooms on same level',failure.stderr)
            self.assertFalse(refused.exists())
            print('Complex shared-room actual DXF: 19 -> 18.5 m2; two shared doors; three unadmitted levels; overlapping source rejected')


if __name__=='__main__':unittest.main()
