"""Actual two-floor source review, native BIM/IFC and DXF receiving, synthetic only."""
import csv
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


def sha(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()


class ReviewedFloorDelivery(unittest.TestCase):
    def test_two_floors_actual_receiving_and_edit(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            def write(name, data):
                p=root/name;p.write_text(json.dumps(data), encoding='utf-8');return p
            def node(code,*args):
                result=subprocess.run(['node','--input-type=module','-e',code,*map(str,args)],cwd=ROOT,capture_output=True,text=True)
                self.assertEqual(result.returncode,0,result.stderr);return result.stdout
            project=root/'base.json'
            node("""import fs from 'node:fs';import {createBimProject} from './dist/core/bim-model.js';import {normalizeBuildingProject} from './dist/core/building-project.js';
const p=createBimProject({id:'PUBLIC-TWO-FLOORS',floorCount:2});p.spaces=[];p.walls=[];p.openings=[];p.program=[];p.bim.suppressedDerivedIds=p.levels.map(l=>'slab-'+l.id);p.bim.types=[{id:'SYN-DOOR',name:'Synthetic explicitly specified door',category:'door',materialId:null,parameters:{width:1.2,height:2.1,frameWidth:.05,frameDepth:.08,panelThickness:.04,operation:'fixed'}}];fs.writeFileSync(process.argv[1],JSON.stringify(normalizeBuildingProject(p)));""",project)
            base=json.loads(project.read_text());floors=[];pairs=[]
            for i,(unit,angle,fmt) in enumerate(((6,0,'asc'),(4,37,'bin'))):
                factor=.001 if unit==4 else 1
                doc=ezdxf.new('R2013',units=unit);b=doc.blocks.new('ROOM')
                corners=[(0,0),(6,0),(6,4),(0,4)]
                outer=b.add_lwpolyline([(x/factor,y/factor) for x,y in corners],close=True)
                def line(a,c):return b.add_line(tuple(x/factor for x in a),tuple(x/factor for x in c))
                walls=[]
                for a,c in zip(corners,corners[1:]+corners[:1]):
                    dx,dy=c[0]-a[0],c[1]-a[1];length=math.hypot(dx,dy);n=(dy/length*.2,-dx/length*.2)
                    walls.append((line(a,c),line((a[0]+n[0],a[1]+n[1]),(c[0]+n[0],c[1]+n[1]))))
                jambs=[line((1,0),(1,-.2)),line((2.2,-.2),(2.2,0))]
                group=doc.blocks.new('GROUP');nested=group.add_blockref('ROOM',(0,0,0),dxfattribs={'rotation':angle})
                top=doc.modelspace().add_blockref('GROUP',(10/factor,20/factor,3/factor))
                def handle(e):return [top.dxf.handle,nested.dxf.handle,e.dxf.handle]
                wp=[[handle(a),handle(c)] for a,c in walls];jp=list(map(handle,jambs))
                source=root/f'{i}.dxf';doc.saveas(source,fmt=fmt);bind={'sourceSHA256':sha(source),'unitEvidenceSHA256':None}
                plane=write(f'{i}-plane.json',{**bind,'frameId':'synthetic','source':'synthetic','reviewState':'confirmed','reviewReference':'synthetic','originMetres':[10,20,3],'uAxis':[1,0,0],'vAxis':[0,1,0]})
                bind['projectionEvidenceSHA256']=sha(plane)
                sel=write(f'{i}-room.json',{**bind,'selectionSource':'explicit room','outer':[handle(outer)],'holes':[]});bind['boundarySelectionSHA256']=sha(sel)
                wall=write(f'{i}-wall.json',{**bind,'selectionSource':'explicit walls','pairs':wp});bind['wallSelectionSHA256']=sha(wall)
                op=write(f'{i}-op.json',{**bind,'selectionSource':'explicit door','openings':[{'wallLinePaths':wp[0],'jambLinePaths':jp,'declaredKind':'door'}]})
                r=review.inspect(source,sel,sha(sel),plane,sha(plane),wall,sha(wall),op,sha(op));rp=write(f'{i}-report.json',r);pairs.extend([source,rp])
                level=base['levels'][i];prefix=f'F{i}'
                floors.append({'sourceSHA256':sha(source),'reportSHA256':sha(rp),'levelId':level['id'],'elevation':level['elevation'],'translation':[6,5],'reference':'Synthetic surveyed sheet-to-building translation and level','room':{'id':prefix+'-R','name':prefix+' room','kind':'office','reference':'Synthetic confirmed use and profile'},'walls':[{'id':prefix+'-W'+str(j),'name':prefix+' wall '+str(j),'linePaths':p,'kind':'external','height':3.1,'reference':'Synthetic explicit wall kind and height'} for j,p in enumerate(wp)],'openings':[{'id':prefix+'-D','name':prefix+' door','jambLinePaths':jp,'kind':'door','typeId':'SYN-DOOR','height':2.1,'sill':0,'reference':'Synthetic explicit door type and sill'}]})
            admission={'projectSHA256':sha(project),'projectId':base['id'],'projectRevision':base['revision'],'reference':'Synthetic admission only','floors':floors}
            ap=write('admission.json',admission);out=root/'delivery'
            def run(output,admit=ap,digest=None):return subprocess.run(['node',str(CLI),str(project),str(admit),digest or sha(admit),str(output),*map(str,pairs)],cwd=ROOT,capture_output=True,text=True)
            result=run(out);self.assertEqual(result.returncode,0,result.stderr)
            manifest=json.loads((out/'source-map.json').read_text());model=json.loads((out/'model.json').read_text());self.assertEqual(len(manifest['mapping']),12);self.assertEqual(model['revision'],base['revision']+1);self.assertFalse(manifest['engineeringApproved']);self.assertTrue(all(isinstance(o['sourceOmissions'],list) and o['unselectedBoundaryGeometry'] for o in manifest['omissions']))
            self.assertNotIn('drawingOmissions',manifest)
            for f in manifest['files']:self.assertEqual(sha(out/f['name']),f['sha256'])
            # Independent receipt check on real output bytes, with externally pinned map.
            map_hash=sha(out/'source-map.json')
            def verify(digest=map_hash):
                return subprocess.run(['node',str(CLI),'--verify',str(out),digest],cwd=ROOT,capture_output=True,text=True)
            self.assertEqual(json.loads(result.stdout)['sourceMapSHA256'],map_hash)
            good=verify();self.assertEqual(good.returncode,0,good.stderr)
            self.assertTrue(json.loads(good.stdout)['receiptVerified'])
            self.assertNotEqual(verify('0'*64).returncode,0)
            payload=out/'model.ifc';original=payload.read_bytes()
            payload.write_bytes(original+b'\n');self.assertIn('Receipt file SHA256 mismatch',verify().stderr);payload.write_bytes(original)
            extra=out/'unexpected.txt';extra.write_text('synthetic');self.assertIn('Receipt file set mismatch',verify().stderr);extra.unlink()
            payload.unlink();self.assertIn('Receipt file set mismatch',verify().stderr);payload.write_bytes(original)
            original_map=(out/'source-map.json').read_bytes()
            bad=json.loads(original_map);bad['mapping'][0]['levelId']='WRONG';(out/'source-map.json').write_text(json.dumps(bad))
            self.assertIn('Receipt source-object mapping mismatch',verify(sha(out/'source-map.json')).stderr)
            (out/'source-map.json').write_bytes(original_map);self.assertEqual(verify().returncode,0)
            # Source replay is stronger than the historical hash-only sidecar receipt.
            evidence_path=out/'cad-boundary-source-evidence.json'
            evidence_bytes=evidence_path.read_bytes();evidence=json.loads(evidence_bytes)
            self.assertFalse(evidence['engineeringApproved']);self.assertFalse(evidence['quantityEligible'])
            self.assertEqual(evidence['modelSHA256'],sha(out/'model.json'))
            self.assertEqual(evidence['admissionSHA256'],sha(ap))
            self.assertEqual(len(evidence['rooms']),2)
            # Independent analytic reference for the actual nested block rotation,
            # metre/mm normalization and building translation (not report geometry).
            corners=[(0,0),(6,0),(6,4),(0,4)]
            for i,angle in enumerate((0,37)):
                room=evidence['rooms'][i];f=floors[i]
                self.assertEqual(room['roomId'],f['room']['id'])
                self.assertEqual(room['levelId'],f['levelId'])
                self.assertAlmostEqual(room['evidence']['boundaryAreaM2'],24)
                self.assertEqual(len(room['sourceBindings']),4)
                a=math.radians(angle);c,s=math.cos(a),math.sin(a)
                for j,witness in enumerate(room['sourceBindings']):
                    self.assertEqual(witness['handlePath'],f['walls'][j]['linePaths'][0])
                    self.assertEqual(witness['entityId'],f['walls'][j]['id'])
                    expected_points=[(6+x*c-y*s,5+x*s+y*c) for x,y in (corners[j],corners[(j+1)%4])]
                    for actual,expected_point in zip(witness['segmentM'],expected_points):
                        self.assertAlmostEqual(actual[0],expected_point[0],places=7)
                        self.assertAlmostEqual(actual[1],expected_point[1],places=7)
            def replay(map_sha=map_hash,source_pairs=pairs,admit_sha=None):
                return subprocess.run(['node',str(CLI),'--verify-source-replay',str(out),map_sha,str(project),str(ap),admit_sha or sha(ap),*map(str,source_pairs)],cwd=ROOT,capture_output=True,text=True)
            result_replay=replay();self.assertEqual(result_replay.returncode,0,result_replay.stderr)
            replay_info=json.loads(result_replay.stdout)
            self.assertTrue(replay_info['sourceReplayVerified']);self.assertFalse(replay_info['originalCADInterpretationRevalidated'])
            self.assertEqual(replay_info['sourcePairs'],2);self.assertEqual(replay_info['roomEvidenceCount'],2)
            self.assertEqual(replay_info['sourceEvidenceSHA256'],sha(evidence_path))
            self.assertNotEqual(replay(source_pairs=pairs[2:]+pairs[:2]).returncode,0)
            self.assertIn('Replay admission SHA256 mismatch',replay(admit_sha='0'*64).stderr)
            # Rehash an altered sidecar: legacy receipt accepts its bytes, but
            # deterministic source replay must reject the semantic modification.
            changed=json.loads(evidence_bytes);changed['rooms'][0]['evidence']['boundaryAreaM2']=25
            evidence_path.write_text(json.dumps(changed))
            repinned=json.loads(original_map)
            next(f for f in repinned['files'] if f['name']==evidence_path.name)['sha256']=sha(evidence_path)
            (out/'source-map.json').write_text(json.dumps(repinned))
            repin_sha=sha(out/'source-map.json')
            self.assertEqual(verify(repin_sha).returncode,0)
            self.assertIn('Replay room boundary evidence disagrees with original inputs',replay(repin_sha).stderr)
            evidence_path.write_bytes(evidence_bytes);(out/'source-map.json').write_bytes(original_map)
            self.assertEqual(replay().returncode,0)
            # Native drawing changes with a re-pinned receipt must not masquerade
            # as the original model's delivered drawings. Preserve the actual edit.
            self.assertTrue(replay_info['drawingReplayVerified'])
            sheet_index=json.loads((out/'BIM-drawings-index.json').read_text())
            self.assertEqual(replay_info['drawingReplayFiles'],2*len(sheet_index['sheets'])+2)
            sheet=next(s for s in sheet_index['sheets'] if s['view']['kind']=='plan')
            drawing=out/sheet['dxf'];drawing_bytes=drawing.read_bytes()
            d=ezdxf.readfile(drawing)
            line=next(e for e in d.modelspace().query('LINE') if e.has_xdata('TA_BIM'))
            handle=line.dxf.handle;x,y,z=line.dxf.start
            line.dxf.start=(x+10,y,z);d.saveas(drawing)
            self.assertAlmostEqual(ezdxf.readfile(drawing).entitydb[handle].dxf.start.x,x+10)
            self.assertFalse(ezdxf.readfile(drawing).audit().errors)
            repinned=json.loads(original_map)
            next(f for f in repinned['files'] if f['name']==drawing.name)['sha256']=sha(drawing)
            (out/'source-map.json').write_text(json.dumps(repinned))
            self.assertEqual(verify(sha(out/'source-map.json')).returncode,0)
            self.assertIn('Replay drawing disagrees with original inputs: '+drawing.name,replay(sha(out/'source-map.json')).stderr)
            drawing.write_bytes(drawing_bytes);(out/'source-map.json').write_bytes(original_map)
            # Remove a native drawing while re-pinning the manifest. Legacy
            # receiving checks the declared files, not the regenerated set.
            drawing.unlink()
            repinned=json.loads(original_map)
            repinned['files']=[f for f in repinned['files'] if f['name']!=drawing.name]
            (out/'source-map.json').write_text(json.dumps(repinned))
            self.assertEqual(verify(sha(out/'source-map.json')).returncode,0)
            self.assertIn('Replay delivery file set disagrees with original inputs',replay(sha(out/'source-map.json')).stderr)
            drawing.write_bytes(drawing_bytes);(out/'source-map.json').write_bytes(original_map)
            self.assertEqual(replay().returncode,0)
            # A producer can repin inconsistent quantities or source semantics;
            # hash agreement and the correct ID set alone cannot detect this.
            quantity_path=out/'admitted-quantities.json';quantity_bytes=quantity_path.read_bytes()
            for field, object_id, value in [('area','F0-R',25),('cost','F0-W0',0)]:
                changed=json.loads(quantity_bytes)
                next(row for row in changed['rows'] if row['id']==object_id)[field]=value
                if field=='area':
                    changed['totals']['area']+=1;changed['totals']['spaceArea']+=1
                    next(row for row in changed['byCategory'] if row['category']=='space')['area']+=1
                else:changed['totals']['unpricedCount']-=1
                quantity_path.write_text(json.dumps(changed))
                repinned=json.loads(original_map)
                next(f for f in repinned['files'] if f['name']==quantity_path.name)['sha256']=sha(quantity_path)
                (out/'source-map.json').write_text(json.dumps(repinned))
                self.assertIn('Receipt admitted quantities disagree with model',verify(sha(out/'source-map.json')).stderr)
            quantity_path.write_bytes(quantity_bytes)
            for object_id, field, value in [('F0-R','category','wall'),('F0-D','hostId','F0-W1')]:
                repinned=json.loads(original_map)
                next(row for row in repinned['mapping'] if row['objectId']==object_id)[field]=value
                (out/'source-map.json').write_text(json.dumps(repinned))
                self.assertIn('Receipt source-object mapping mismatch',verify(sha(out/'source-map.json')).stderr)
            (out/'source-map.json').write_bytes(original_map)
            self.assertEqual(verify().returncode,0)
            # Repinned full-model exchange files must still match the native model.
            for filename, message in [('objects.csv','Receipt full-model CSV disagrees with model'),('quantities.csv','Receipt full-model CSV disagrees with model'),('model.ifc','Receipt IFC disagrees with model')]:
                file=out/filename;original_bytes=file.read_bytes()
                if filename=='model.ifc':
                    # A valid native IFC from another revision, not merely malformed text.
                    node("""import fs from 'node:fs';import {exportBIMIFC} from './dist/core/bim-exchange.js';const p=JSON.parse(fs.readFileSync(process.argv[1],'utf8'));p.revision++;fs.writeFileSync(process.argv[2],exportBIMIFC(p));""",out/'model.json',file)
                else:
                    self.assertIn(b'F0-R',original_bytes);file.write_bytes(original_bytes.replace(b'F0-R',b'F9-R',1))
                repinned=json.loads(original_map)
                next(f for f in repinned['files'] if f['name']==filename)['sha256']=sha(file)
                (out/'source-map.json').write_text(json.dumps(repinned))
                self.assertIn(message,verify(sha(out/'source-map.json')).stderr)
                file.write_bytes(original_bytes);(out/'source-map.json').write_bytes(original_map)
            self.assertEqual(verify().returncode,0)
            self.assertNotEqual(run(out).returncode,0);self.assertEqual(sha(out/'source-map.json'),map_hash)
            print('Independent receipt: actual map/file digest, missing/extra/tampered payload and wrong-level mapping refused; restored receipt verified')
            q=json.loads((out/'admitted-quantities.json').read_text());rows={x['id']:x for x in q['rows']}
            maximum=0.;checks=0
            def close(a,b):
                nonlocal maximum,checks
                maximum=max(maximum,abs(a-b));checks+=1;self.assertLessEqual(abs(a-b),1e-8)
            for i,angle in enumerate((0,37)):
                prefix=f'F{i}';close(rows[prefix+'-R']['area'],24)
                for j,length in enumerate((6,4,6,4)):
                    row=rows[prefix+'-W'+str(j)];close(row['length'],length);close(row['netVolume'],length*.2*3.1-(1.2*2.1*.2 if j==0 else 0));self.assertIsNone(row['cost'])
                close(rows[prefix+'-D']['area'],1.2*2.1)
                a=math.radians(angle);nodes={n['id']:n for n in model['bim']['authoring']['nodes']};n=nodes[prefix+'-W0-N0'];close(n['x'],6+.1*math.sin(a));close(n['y'],5-.1*math.cos(a))
            self.assertEqual(q['totals']['unpricedCount'],10)
            index=json.loads((out/'BIM-drawings-index.json').read_text());self.assertEqual(len(index['sheets']),8)
            room_sheets=[s for s in index['sheets'] if s['view']['kind']=='room-plan']
            self.assertEqual(len(index['sheets'])-len(room_sheets),6)
            self.assertEqual(len(room_sheets),2)
            expected_rooms=[(f['levelId'],f['room']['id']) for f in admission['floors']]
            self.assertCountEqual([(s['view']['levelId'],row['objectId']) for s in room_sheets for row in s['roomRegister']['rows']],expected_rooms)
            for sheet in room_sheets:
                self.assertEqual(sheet['roomRegister']['revision'],index['projectRevision'])
                self.assertEqual(sheet['roomRegister']['levelId'],sheet['view']['levelId'])
                self.assertCountEqual(sheet['objectIds'],[row['objectId'] for row in sheet['roomRegister']['rows']])
            all_ids=set();edited_count=0
            for sheet in index['sheets']:
                d=ezdxf.readfile(out/sheet['dxf']);self.assertEqual(d.header['$INSUNITS'],4);self.assertFalse(d.audit().errors)
                ids=set();lines=[];cut_points=[]
                level_id=sheet['view']['levelId'];i=0 if level_id=='L01' else 1
                for e in d.modelspace():
                    if e.has_xdata('TA_BIM'):
                        tags=dict(t.value.split('=',1) for t in e.get_xdata('TA_BIM') if t.code==1000);ids.add(tags['objectId'])
                        if e.dxftype()=='LINE' and tags['objectId']=='F0-W0':lines.append(e)
                        if e.dxftype()=='LINE' and tags['objectId']==f'F{i}-W0' and tags['role']=='cut':
                            cut_points.extend((tuple(e.dxf.start)[:2],tuple(e.dxf.end)[:2]))
                all_ids.update(ids)
                if sheet['view']['kind']=='plan':
                    angle=math.radians((0,37)[i]);c,s=math.cos(angle),math.sin(angle)
                    for x in (0,1,2.2,6):
                        for y in (0,-.2):
                            expected=(18+x*c-y*s,17+x*s+y*c)
                            close(min(math.dist(expected,(p[0]/1000,p[1]/1000)) for p in cut_points),0)
                if lines and not edited_count:
                    e=lines[0];old=e.dxf.start.x;handle_id=e.dxf.handle;e.dxf.start=(old+10,e.dxf.start.y,e.dxf.start.z);edited=root/'edited.dxf';d.saveas(edited);close(ezdxf.readfile(edited).entitydb[handle_id].dxf.start.x,old+10);edited_count+=1
            self.assertTrue(set(rows)<=all_ids);self.assertEqual(edited_count,1)
            with (out/'quantities.csv').open(encoding='utf-8-sig') as stream:self.assertTrue(set(rows)<=set(r[0] for r in csv.reader(stream)))
            # Native IFC is actually re-imported; native editing regenerates quantities and drawings.
            edited=root/'native-edited.json';newdxf=root/'native-edited.dxf'
            info=json.loads(node("""import fs from 'node:fs';import {importBIMIFC,exportBIMIFC} from './dist/core/bim-exchange.js';import {applyAuthoringCommands} from './dist/core/bim-authoring-commands.js';import {bimQuantities} from './dist/core/bim-model.js';import {exportBimDrawingDXF} from './dist/core/bim-drawings.js';import {normalizeBuildingProject} from './dist/core/building-project.js';
const [model,ifc,out,dxf]=process.argv.slice(1);const p=normalizeBuildingProject(JSON.parse(fs.readFileSync(model,'utf8')));const native=importBIMIFC(fs.readFileSync(ifc,'utf8'));if(native.validation.status!=='passed'||JSON.stringify(native.project)!==JSON.stringify(p))throw Error('IFC roundtrip mismatch');const e=applyAuthoringCommands(p,[{op:'update',collection:'walls',id:'F0-W0',changes:{height:3.2}}],{expectedRevision:p.revision});fs.writeFileSync(out,JSON.stringify(e));const reopened=normalizeBuildingProject(JSON.parse(fs.readFileSync(out,'utf8')));const receiver=importBIMIFC(exportBIMIFC(reopened));if(receiver.validation.status!=='passed'||JSON.stringify(receiver.project)!==JSON.stringify(reopened))throw Error('edited IFC roundtrip mismatch');fs.writeFileSync(dxf,exportBimDrawingDXF(reopened,{kind:'plan',levelId:'L01'}));console.log(JSON.stringify({volume:bimQuantities(reopened).rows.find(r=>r.id==='F0-W0').netVolume,revision:reopened.revision}));""",out/'model.json',out/'model.ifc',edited,newdxf))
            close(info['volume'],6*.2*3.2-1.2*2.1*.2);self.assertEqual(info['revision'],model['revision']+1);self.assertFalse(ezdxf.readfile(newdxf).audit().errors)
            self.assertNotEqual(sha(edited),manifest['modelSHA256']);self.assertEqual(sha(out/'model.json'),manifest['modelSHA256'])
            # Rejected runs must not emit a delivery directory.
            for defect in ('stale-project','stale-report','bad-level','missing-height','wrong-kind','duplicate-id','stale-admission','stale-source'):
                bad=json.loads(json.dumps(admission));digest=None;original=pairs[0].read_bytes()
                if defect=='stale-project':bad['projectSHA256']='0'*64
                elif defect=='stale-report':bad['floors'][0]['reportSHA256']='0'*64
                elif defect=='bad-level':bad['floors'][1]['elevation']=0
                elif defect=='missing-height':del bad['floors'][0]['walls'][0]['height']
                elif defect=='wrong-kind':bad['floors'][0]['openings'][0]['kind']='window'
                elif defect=='duplicate-id':bad['floors'][1]['room']['id']='F0-R'
                elif defect=='stale-admission':digest='0'*64
                else:pairs[0].write_bytes(original+b'\n')
                target=root/defect;bp=write('bad.json',bad)
                self.assertNotEqual(run(target,bp,digest).returncode,0,defect);self.assertFalse(target.exists(),defect);pairs[0].write_bytes(original)
            # Controlled revision: edit actual CAD, retain identities and other floor.
            revised_doc=ezdxf.readfile(pairs[0]);block=revised_doc.blocks.get('ROOM')
            for entity in block:
                if entity.dxftype()=='LWPOLYLINE':
                    entity.set_points([(x+1 if x>=6 else x,y) for x,y in entity.get_points('xy')],format='xy')
                elif entity.dxftype()=='LINE':
                    for attr in ('start','end'):
                        x,y,z=getattr(entity.dxf,attr)
                        if x>=6:setattr(entity.dxf,attr,(x+1,y,z))
            revision_source=root/'revision.dxf';revised_doc.saveas(revision_source,fmt='bin')
            self.assertFalse(ezdxf.readfile(revision_source).audit().errors)
            binding={'sourceSHA256':sha(revision_source),'unitEvidenceSHA256':None}
            def rebind(name,filename):
                return write('revision-'+name+'.json',{**json.loads((root/filename).read_text()),**binding})
            rp0=rebind('plane','0-plane.json');binding['projectionEvidenceSHA256']=sha(rp0)
            rs=rebind('room','0-room.json');binding['boundarySelectionSHA256']=sha(rs)
            rw=rebind('wall','0-wall.json');binding['wallSelectionSHA256']=sha(rw)
            ro=rebind('op','0-op.json')
            rr=write('revision-report.json',review.inspect(revision_source,rs,sha(rs),rp0,sha(rp0),rw,sha(rw),ro,sha(ro)))
            rev=json.loads(json.dumps(admission));rev.update(projectSHA256=sha(out/'model.json'),projectRevision=model['revision'],revisionOfSourceMapSHA256=map_hash)
            rev['floors']=rev['floors'][:1];rev['floors'][0].update(sourceSHA256=sha(revision_source),reportSHA256=sha(rr))
            def revise(target,decision=rev,digest=map_hash):
                p=write('revision-admission.json',decision)
                return subprocess.run(['node',str(CLI),'--revise',str(out),digest,str(p),sha(p),str(target),str(revision_source),str(rr)],cwd=ROOT,capture_output=True,text=True)
            updated=root/'revision-delivery';result=revise(updated)
            self.assertEqual(result.returncode,0,result.stderr)
            newmap=json.loads((updated/'source-map.json').read_text())
            self.assertEqual(newmap['revisionOfSourceMapSHA256'],map_hash)
            self.assertEqual({v['objectId'] for v in newmap['mapping']},{v['objectId'] for v in manifest['mapping'] if v['levelId']==base['levels'][0]['id']})
            quantities=json.loads((updated/'admitted-quantities.json').read_text())
            self.assertAlmostEqual(next(v for v in quantities['rows'] if v['id']=='F0-R')['area'],28)
            self.assertEqual(sha(out/'source-map.json'),map_hash)
            newmodel=json.loads((updated/'model.json').read_text())
            self.assertEqual(newmodel['revision'],model['revision']+1)
            for collection in ('rooms','walls','openings','nodes'):
                self.assertEqual([v for v in model['bim']['authoring'][collection] if v['id'].startswith('F1-')],[v for v in newmodel['bim']['authoring'][collection] if v['id'].startswith('F1-')])
            for target in updated.glob('*.dxf'):self.assertFalse(ezdxf.readfile(target).audit().errors)
            wrong=json.loads(json.dumps(rev));wrong['floors'][0]['room']['id']='NEW-ROOM'
            self.assertNotEqual(revise(root/'wrong-id',wrong).returncode,0);self.assertFalse((root/'wrong-id').exists())
            self.assertNotEqual(revise(root/'wrong-digest',digest='0'*64).returncode,0)
            verify_revision=subprocess.run(['node',str(CLI),'--verify-revision',str(out),map_hash,str(updated),sha(updated/'source-map.json')],cwd=ROOT,capture_output=True,text=True)
            self.assertEqual(verify_revision.returncode,0,verify_revision.stderr)
            impact=json.loads(verify_revision.stdout)['revisionImpact']
            self.assertEqual(json.loads(result.stdout)['revisionImpact'],impact)
            self.assertEqual(impact['baseModelSHA256'],sha(out/'model.json'))
            self.assertEqual(impact['modelSHA256'],sha(updated/'model.json'))
            self.assertEqual(set(impact['reviewedObjectIds']),{v['objectId'] for v in newmap['mapping']})
            room=next(v for v in impact['objects'] if v['id']=='F0-R')
            self.assertTrue(room['changed'])
            self.assertAlmostEqual(room['quantities']['area']['before'],24)
            self.assertAlmostEqual(room['quantities']['area']['after'],28)
            self.assertAlmostEqual(room['quantities']['area']['delta'],4)
            self.assertIsNone(room['quantities']['cost']['delta'])
            self.assertEqual(len(impact['retainedObjectIds']),6)
            self.assertTrue(all(v.startswith('F1-') for v in impact['retainedObjectIds']))
            self.assertTrue(impact['affectedDrawingFiles'])
            self.assertTrue(all((updated/v).exists() for v in impact['affectedDrawingFiles']))
            self.assertTrue(impact['professionalRecalculationRequired'])
            self.assertFalse(impact['professionalRecalculationExecuted'])
            self.assertFalse(impact['engineeringApproved'])
            # Verify the revised source with its original admission and previous
            # receipt. Do not re-admit the retained floor or silently reuse old CAD.
            rp=write('revision-replay-admission.json',rev)
            def replay_revision(source=revision_source,report=rr):
                return subprocess.run(['node',str(CLI),'--verify-source-revision-replay',str(out),map_hash,str(updated),sha(updated/'source-map.json'),str(rp),sha(rp),str(source),str(report)],cwd=ROOT,capture_output=True,text=True)
            verified_replay=replay_revision();self.assertEqual(verified_replay.returncode,0,verified_replay.stderr)
            info=json.loads(verified_replay.stdout);self.assertTrue(info['sourceReplayVerified'])
            self.assertEqual(info['sourcePairs'],1);self.assertEqual(info['roomEvidenceCount'],1)
            revised_evidence=json.loads((updated/'cad-boundary-source-evidence.json').read_text())
            self.assertEqual(revised_evidence['rooms'][0]['roomId'],'F0-R')
            self.assertAlmostEqual(revised_evidence['rooms'][0]['evidence']['boundaryAreaM2'],28)
            self.assertEqual(revised_evidence['modelSHA256'],sha(updated/'model.json'))
            self.assertNotEqual(replay_revision(source=pairs[0],report=pairs[1]).returncode,0)
            self.assertTrue(info['drawingReplayVerified'])
            # The old native drawing is valid DXF, but is not the revised
            # geometry. Re-pinning its hash cannot promote it to the new revision.
            new_index=json.loads((updated/'BIM-drawings-index.json').read_text())
            changed_name=next(s['dxf'] for s in new_index['sheets']
                if s['view']['kind']=='plan' and (out/s['dxf']).is_file()
                and sha(out/s['dxf'])!=sha(updated/s['dxf']))
            target=updated/changed_name;fresh=target.read_bytes()
            current_map=(updated/'source-map.json').read_bytes()
            target.write_bytes((out/changed_name).read_bytes())
            self.assertFalse(ezdxf.readfile(target).audit().errors)
            repinned=json.loads(current_map)
            next(f for f in repinned['files'] if f['name']==changed_name)['sha256']=sha(target)
            (updated/'source-map.json').write_text(json.dumps(repinned))
            self.assertIn('Replay drawing disagrees with original inputs: '+changed_name,replay_revision().stderr)
            target.write_bytes(fresh);(updated/'source-map.json').write_bytes(current_map)
            self.assertEqual(replay_revision().returncode,0)
            print('Drawing source replay: original and revised native drawing sets, re-pinned edited DXF, missing DXF and stale prior-revision DXF rejected')
            print('Source replay: original 2-floor and controlled 1-floor revision, analytic face coordinates, repinned altered evidence and stale CAD rejected')
            print('Controlled CAD revision: room 24 -> 28 m2, stable 6 target IDs, 6 other-floor objects retained, IFC/CSV/DXF receipt verified')
            # Same explicitly selected finish scope, independently pinned to each actual CAD receipt.
            finish_options=[]
            for tag,folder in [('old',out),('new',updated)]:
                option=json.loads(node("""import fs from 'node:fs';import {hashJSON} from './dist/core/production-data.js';import {reviewAuthoredRoomFinishBoundary} from './dist/core/interiors/authored-room-finish-bridge.js';
const p=JSON.parse(fs.readFileSync(process.argv[1],'utf8')),source='Public synthetic finish review',base={expectedProjectSHA256:await hashJSON(p),expectedRevision:p.revision,spaceId:'F0-R',selectionSource:source};const r=await reviewAuthoredRoomFinishBoundary(p,base),rate=value=>({value,source,region:'synthetic',date:'2026-12-16'}),plane=(offsetM,value)=>({offsetM,elevationSource:source,measurementSource:source,finishSource:source,rate:rate(value),exclusions:[]});console.log(JSON.stringify({...base,currency:'CNY',floor:plane(0,40),ceiling:plane(2.5,50),requiredClearHeightM:2.4,clearHeightSource:source,skirtingHeightM:.1,selections:r.edges.flatMap(e=>e.segments.map(s=>({wallId:s.wallId,side:s.side,measurementSource:source,rates:{wall:rate(10),skirting:rate(20),reveal:rate(30)},revealDetails:s.wallId==='F0-W0'?[{openingId:'F0-D',depthM:{start:.08,end:.08,head:.08,sill:0},source}]:[]})))}));""",folder/'model.json'))
                finish_options.append(write(tag+'-finish.json',option))
            def finish_check(old=finish_options[0],new=finish_options[1],old_sha=None):
                return subprocess.run(['node',str(CLI),'--verify-finish-revision',str(out),map_hash,str(updated),sha(updated/'source-map.json'),str(old),old_sha or sha(old),str(new),sha(new)],cwd=ROOT,capture_output=True,text=True)
            finished=finish_check();self.assertEqual(finished.returncode,0,finished.stderr)
            fr=json.loads(finished.stdout)['finishRevision'];areas={q['role']:q for q in fr['quantities']}
            for role in ['floor','ceiling']:
                self.assertAlmostEqual(areas[role]['before'],24);self.assertAlmostEqual(areas[role]['after'],28)
            self.assertAlmostEqual(areas['wall']['delta'],4.8);self.assertAlmostEqual(areas['skirting']['delta'],.2);self.assertAlmostEqual(areas['reveal']['delta'],0)
            self.assertAlmostEqual(fr['selectedScopePriceDelta'],412)
            self.assertEqual(len(fr['scopeObjectIds']),6);self.assertIsNone(fr['wholeProjectBudget']);self.assertFalse(fr['engineeringApproved'])
            self.assertIn('stale source project',finish_check(new=finish_options[0]).stderr)
            self.assertIn('Finish options SHA256 mismatch',finish_check(old_sha='0'*64).stderr)
            altered=json.loads(finish_options[1].read_text());altered['ceiling']['rate']=None
            changed=write('changed-finish.json',altered);self.assertIn('scope or prices changed',finish_check(new=changed).stderr)
            old_unknown=json.loads(finish_options[0].read_text());old_unknown['ceiling']['rate']=None
            unknown=finish_check(old=write('old-unknown-finish.json',old_unknown),new=changed);self.assertEqual(unknown.returncode,0,unknown.stderr)
            self.assertIsNone(json.loads(unknown.stdout)['finishRevision']['selectedScopePriceDelta'])
            print('Selected finish revision: floor/ceiling 24 -> 28 m2, wall +4.8, skirting +0.2 m2, synthetic price delta 412 CNY; unknown price and stale selection isolated')
            # Independently derive the second floor's selected room options from both models.
            batch_options=[]
            for tag,folder,first in [('old',out,finish_options[0]),('new',updated,finish_options[1])]:
                second=json.loads(node("""import fs from 'node:fs';import {reviewAuthoredRoomFinishBoundary} from './dist/core/interiors/authored-room-finish-bridge.js';
const p=JSON.parse(fs.readFileSync(process.argv[1],'utf8')),o=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));o.spaceId='F1-R';const r=await reviewAuthoredRoomFinishBoundary(p,{expectedProjectSHA256:o.expectedProjectSHA256,expectedRevision:o.expectedRevision,spaceId:o.spaceId,selectionSource:o.selectionSource});o.selections=r.edges.flatMap(e=>e.segments.map(s=>{const original=o.selections.find(x=>x.wallId==='F0-'+s.wallId.slice(3));return {...original,wallId:s.wallId,side:s.side,revealDetails:(original.revealDetails??[]).map(d=>({...d,openingId:'F1-D'}))};}));console.log(JSON.stringify(o));""",folder/'model.json',first))
                batch_options.append(write(tag+'-finish-batch.json',[json.loads(first.read_text()),second]))
            def batch_check(old=batch_options[0],new=batch_options[1]):
                return subprocess.run(['node',str(CLI),'--verify-finish-batch-revision',str(out),map_hash,str(updated),sha(updated/'source-map.json'),str(old),sha(old),str(new),sha(new)],cwd=ROOT,capture_output=True,text=True)
            batch=batch_check();self.assertEqual(batch.returncode,0,batch.stderr)
            result_batch=json.loads(batch.stdout)['finishBatchRevision'];q={x['role']:x for x in result_batch['quantities']}
            self.assertAlmostEqual(q['floor']['before'],48);self.assertAlmostEqual(q['floor']['after'],52)
            self.assertAlmostEqual(q['ceiling']['delta'],4);self.assertAlmostEqual(result_batch['selectedScopePriceDelta'],412)
            self.assertEqual(len(result_batch['rooms']),2);self.assertFalse(result_batch['rooms'][0]['retainedSourceScope']);self.assertTrue(result_batch['rooms'][1]['retainedSourceScope'])
            self.assertAlmostEqual(result_batch['rooms'][1]['selectedScopePriceDelta'],0);self.assertIsNone(result_batch['wholeProjectBudget'])
            bad=json.loads(batch_options[1].read_text());bad.append(bad[0]);self.assertIn('Duplicate or invalid finish room',batch_check(new=write('duplicate-batch.json',bad)).stderr)
            stale=json.loads(batch_options[1].read_text());stale[1]=json.loads(batch_options[0].read_text())[1];self.assertIn('stale source project',batch_check(new=write('stale-batch.json',stale)).stderr)
            unknown_old=json.loads(batch_options[0].read_text());unknown_new=json.loads(batch_options[1].read_text());unknown_old[1]['ceiling']['rate']=None;unknown_new[1]['ceiling']['rate']=None
            missing=batch_check(old=write('unknown-old-batch.json',unknown_old),new=write('unknown-new-batch.json',unknown_new));self.assertEqual(missing.returncode,0,missing.stderr);self.assertIsNone(json.loads(missing.stdout)['finishBatchRevision']['selectedScopePriceDelta'])
            mixed=json.loads(batch_options[1].read_text());mixed[1]['currency']='USD';self.assertIn('Mixed finish batch currencies',batch_check(new=write('mixed-batch.json',mixed)).stderr)
            wrong_old=json.loads(batch_options[0].read_text());wrong_new=json.loads(batch_options[1].read_text())
            for options in [wrong_old,wrong_new]:options[1]['selections'][0]['wallId']='F0-W0'
            self.assertIn('Finish wall is outside revised source scope',batch_check(old=write('wrong-old-batch.json',wrong_old),new=write('wrong-new-batch.json',wrong_new)).stderr)
            grouped_paths=[write(tag+'-groups.json',[{'kind':'room','options':o} for o in json.loads(p.read_text())]) for tag,p in zip(('old','new'),batch_options)]
            def grouped(old=grouped_paths[0],new=grouped_paths[1]):
                return subprocess.run(['node',str(CLI),'--verify-grouped-finish-revision',str(out),map_hash,str(updated),sha(updated/'source-map.json'),str(old),sha(old),str(new),sha(new)],cwd=ROOT,capture_output=True,text=True)
            received=grouped();self.assertEqual(received.returncode,0,received.stderr)
            g=json.loads(received.stdout)['groupedFinishRevision']
            self.assertEqual(g['selectedRoomCount'],2);self.assertEqual(len(g['levels']),2);self.assertAlmostEqual(g['selectedScopePriceDelta'],412)
            self.assertAlmostEqual(g['levels'][1]['selectedScopePriceDelta'],0);self.assertIsNone(g['wholeProjectBudget'])
            self.assertAlmostEqual(next(q['delta'] for q in g['quantities'] if q['role']=='floor'),4)
            price=g['priceReview']
            self.assertAlmostEqual(price['knownSubtotalDelta'],412)
            self.assertAlmostEqual(price['levels'][1]['knownSubtotalDelta'],0)
            self.assertEqual(price['after']['unpricedRows'],[])
            # Compare native object rows to actual replayed line evidence and
            # the independent source fixture's explicitly assigned native IDs.
            def check_native_object_rows(result, missing=False):
                diagnostic=result['priceReview']['objectComparison']
                self.assertEqual(diagnostic['unboundRows'],[])
                rows=diagnostic['rows']
                def identity(line):
                    horizontal=line['role'] in ('floor','ceiling')
                    return (line['levelId'],line['spaceId'],line['role'],
                            line['spaceId'] if horizontal else line['wallId'],
                            None if horizontal else line['side'],line['unit'])
                expected={}
                for group in result['groups']:
                    for side in ('previous','current'):
                        for line in group[side]['lines']:
                            key=identity(line)
                            self.assertNotIn(side,expected.setdefault(key,{}))
                            expected[key][side]=line
                actual={(r['levelId'],r['spaceId'],r['role'],r['objectId'],r['side'],r['unit']):r for r in rows}
                self.assertEqual(len(rows),len(actual))
                self.assertEqual(set(actual),set(expected))
                self.assertEqual(len(rows),28)
                for i in range(2):
                    room=f'F{i}-R'
                    self.assertEqual({(r['role'],r['objectId']) for r in rows if r['spaceId']==room},
                        {(role,room) for role in ('floor','ceiling')} |
                        {(role,f'F{i}-W{j}') for j in range(4) for role in ('wall','skirting','reveal')})
                for key,r in actual.items():
                    for source_side,review_side in (('previous','before'),('current','after')):
                        line=expected[key][source_side]
                        state=r[review_side]
                        self.assertEqual(state['lines'],[line])
                        self.assertTrue(line['measurementSource'])
                        self.assertEqual(state['status'],'missing-price' if line['amount'] is None else 'priced')
                        self.assertAlmostEqual(state['areaM2'],line['areaM2'])
                        self.assertEqual(state['amount'],line['amount'])
                    a,b=expected[key]['previous']['amount'],expected[key]['current']['amount']
                    if a is None or b is None:
                        self.assertIsNone(r['fullyPricedDelta'])
                    else:
                        self.assertAlmostEqual(r['fullyPricedDelta'],b-a)
                        if r['spaceId']=='F1-R':
                            self.assertAlmostEqual(r['fullyPricedDelta'],0)
                self.assertAlmostEqual(diagnostic['fullyPricedObjectsDelta'],412)
                self.assertEqual(diagnostic['fullyPricedObjectCount'],27 if missing else 28)
                self.assertEqual(diagnostic['excludedObjectCount'],1 if missing else 0)
                retained=next(l for l in result['priceReview']['levels'] if l['levelId']==next(r['levelId'] for r in rows if r['spaceId']=='F1-R'))
                self.assertAlmostEqual(retained['objectComparison']['fullyPricedObjectsDelta'],0)
                if missing:
                    ceiling=next(r for r in rows if r['objectId']=='F1-R' and r['role']=='ceiling')
                    self.assertAlmostEqual(ceiling['before']['areaM2'],24)
                    self.assertAlmostEqual(ceiling['after']['areaM2'],24)
                    self.assertIsNone(ceiling['fullyPricedDelta'])
            check_native_object_rows(g)
            missing_group_paths=[]
            for tag,p in zip(('old','new'),grouped_paths):
                opts=json.loads(p.read_text());opts[1]['options']['ceiling']['rate']=None
                missing_group_paths.append(write(tag+'-groups-missing.json',opts))
            missing_group=grouped(*missing_group_paths);self.assertEqual(missing_group.returncode,0,missing_group.stderr)
            mg=json.loads(missing_group.stdout)['groupedFinishRevision'];pr=mg['priceReview']
            self.assertIsNone(mg['selectedScopeAfter']);self.assertIsNone(mg['selectedScopePriceDelta'])
            self.assertAlmostEqual(pr['knownSubtotalDelta'],412)
            self.assertAlmostEqual(pr['after']['knownSubtotalCoverageCompleteGroups'],sum(x['current']['knownSubtotal'] for x in mg['groups']))
            for stage in ('before','after'):
                self.assertEqual(len(pr[stage]['unpricedRows']),1);row=pr[stage]['unpricedRows'][0]
                self.assertEqual((row['spaceId'],row['role'],row['unit']),('F1-R','ceiling','m2'))
                self.assertAlmostEqual(row['areaM2'],24);self.assertIsNone(row['amount']);self.assertIsNone(row['rate'])
                self.assertEqual(pr[stage]['blockedGroups'][0]['roomIds'],['F1-R'])
            self.assertAlmostEqual(pr['comparison']['fullyPricedRowsDelta'],412)
            missing_ceiling=next(x for x in pr['comparison']['rows'] if x['spaceId']=='F1-R' and x['role']=='ceiling')
            self.assertEqual(missing_ceiling['before']['status'],'missing-price')
            self.assertEqual(missing_ceiling['after']['status'],'missing-price')
            self.assertAlmostEqual(missing_ceiling['before']['unpricedAreaM2'],24)
            self.assertAlmostEqual(missing_ceiling['after']['unpricedAreaM2'],24)
            self.assertIsNone(missing_ceiling['fullyPricedDelta'])
            self.assertAlmostEqual(pr['levels'][1]['comparison']['fullyPricedRowsDelta'],0)
            check_native_object_rows(mg,missing=True)
            self.assertIn('scope or prices changed',grouped(old=missing_group_paths[0]).stderr)
            print('Two-floor finish revision: floor 48 -> 52 m2, retained floor delta 0, selected synthetic price delta 412 CNY; duplicate/stale/missing price isolated')
            # Recompute the actual source report with a competing host/door; the
            # previously admissible selected door must no longer reach BIM.
            original_source=pairs[0];original_report=pairs[1]
            original_bytes=original_source.read_bytes()
            doc=ezdxf.readfile(original_source);block=doc.blocks.get('ROOM')
            wall_data=json.loads((root/'0-wall.json').read_text())
            opening_data=json.loads((root/'0-op.json').read_text())
            prefix=wall_data['pairs'][0][0][:-1]
            def path(a,b):return prefix+[block.add_line(a,b).dxf.handle]
            host=[path((0,0),(6,0)),path((0,-.3),(6,-.3))]
            jambs=[path((1.5,0),(1.5,-.3)),path((2.7,0),(2.7,-.3))]
            wall_data['pairs'].append(host)
            opening_data['openings'].append({'wallLinePaths':host,'jambLinePaths':jambs,'declaredKind':'door'})
            def rebound(name,src):
                bind={'sourceSHA256':sha(src),'unitEvidenceSHA256':None}
                plane=write(name+'-plane.json',{**json.loads((root/'0-plane.json').read_text()),**bind})
                bind['projectionEvidenceSHA256']=sha(plane)
                sel=write(name+'-room.json',{**json.loads((root/'0-room.json').read_text()),**bind})
                bind['boundarySelectionSHA256']=sha(sel)
                wall=write(name+'-wall.json',{**wall_data,**bind});bind['wallSelectionSHA256']=sha(wall)
                op=write(name+'-op.json',{**opening_data,**bind})
                r=review.inspect(src,sel,sha(sel),plane,sha(plane),wall,sha(wall),op,sha(op))
                rp=write(name+'-report.json',r)
                decision=json.loads(json.dumps(admission))
                decision['floors'][0].update(sourceSHA256=sha(src),reportSHA256=sha(rp))
                return r,rp,decision
            conflicting=root/'conflicting.dxf';doc.saveas(conflicting,fmt='bin')
            r,rp,decision=rebound('conflicting',conflicting)
            self.assertEqual(len(r['roomEdgeOpeningConflicts']),1)
            self.assertAlmostEqual(r['roomEdgeOpeningConflicts'][0]['overlapLengthMetres'],.7)
            self.assertEqual(r['openingRecords'][0]['status'],'cross-host-room-edge-conflict-review')
            pairs[:2]=[conflicting,rp];bad=write('conflicting-admission.json',decision)
            target=root/'conflict-delivery';result=run(target,bad)
            self.assertNotEqual(result.returncode,0);self.assertIn('Opening must be explicitly typed on an admitted full-match host',result.stderr)
            self.assertFalse(target.exists())
            # The other floor is an independent explicit admission, not a
            # successful partial result from the failed two-floor run.
            isolated=json.loads(json.dumps(decision));isolated['floors']=isolated['floors'][1:]
            pairs[:]=pairs[2:];isolated_path=write('isolated-admission.json',isolated)
            isolated_out=root/'isolated-delivery';result=run(isolated_out,isolated_path)
            self.assertEqual(result.returncode,0,result.stderr)
            isolated_map=json.loads((isolated_out/'source-map.json').read_text())
            self.assertEqual(len(isolated_map['mapping']),6)
            self.assertTrue(all(x['objectId'].startswith('F1-') for x in isolated_map['mapping']))
            isolated_index=json.loads((isolated_out/'BIM-drawings-index.json').read_text())
            self.assertEqual(isolated_map['drawingOmissions'],isolated_index['omittedViews'])
            self.assertEqual([(x['kind'],x['levelId'],x['reason']) for x in isolated_map['drawingOmissions']],[('plan',base['levels'][0]['id'],'empty-view')])
            self.assertFalse(isolated_map['engineeringApproved'])
            self.assertFalse(any(s['view']['kind']=='plan' and s['view']['levelId']==base['levels'][0]['id'] for s in isolated_index['sheets']))
            # Correct only the competing jambs; the duplicate wall remains an
            # explicit unadmitted candidate. Rebind every source-dependent input.
            revised=ezdxf.readfile(conflicting)
            for x,handles in zip((3.,4.),jambs):
                j=revised.entitydb[handles[-1]];j.dxf.start=(x,0,0);j.dxf.end=(x,-.3,0)
            fixed=root/'repaired.dxf';revised.saveas(fixed,fmt='bin')
            r,rp,decision=rebound('repaired',fixed)
            self.assertEqual(r['roomEdgeOpeningConflicts'],[])
            self.assertTrue(any(x['multiplyCoveredMetres']>0 for x in r['roomWallReview']['edgeCoverage']))
            pairs[:0]=[fixed,rp]
            stale_out=root/'stale-conflict-delivery';self.assertNotEqual(run(stale_out,bad).returncode,0);self.assertFalse(stale_out.exists())
            repaired_path=write('repaired-admission.json',decision);repaired_out=root/'repaired-delivery'
            result=run(repaired_out,repaired_path);self.assertEqual(result.returncode,0,result.stderr)
            repaired_map=json.loads((repaired_out/'source-map.json').read_text())
            self.assertEqual(len(repaired_map['mapping']),12);self.assertFalse(repaired_map['engineeringApproved'])
            self.assertNotIn('drawingOmissions',repaired_map)
            self.assertEqual(repaired_map['omissions'][0]['walls'][0]['linePaths'],host)
            self.assertEqual(repaired_map['omissions'][0]['openings'][0]['jambLinePaths'],jambs)
            repaired_q=json.loads((repaired_out/'admitted-quantities.json').read_text())
            repaired_rows={x['id']:x for x in repaired_q['rows']}
            self.assertAlmostEqual(repaired_rows['F0-D']['area'],1.2*2.1)
            self.assertAlmostEqual(repaired_rows['F0-W0']['netVolume'],6*.2*3.1-1.2*2.1*.2)
            self.assertEqual(original_source.read_bytes(),original_bytes)
            self.assertEqual(sha(original_report),admission['floors'][0]['reportSHA256'])
            print('Cross-host source conflict: 0.7 m; no BIM delivery; other floor 6 objects; repaired explicit admission 12 objects, duplicate host omitted, stale binding refused')
            # Continue the actual isolated output, not a fresh empty project.
            # The prior level stays editable but is not newly source-admitted.
            previous=isolated_out/'model.json';prev=json.loads(previous.read_text())
            next_admission=json.loads(json.dumps(decision));next_admission['floors']=next_admission['floors'][:1]
            next_admission.update(projectSHA256=sha(previous),projectRevision=prev['revision'])
            staged_path=write('staged-admission.json',next_admission);staged_out=root/'staged-delivery'
            def staged_run(target,admit):
                return subprocess.run(['node',str(CLI),str(previous),str(admit),sha(admit),str(target),str(fixed),str(rp)],cwd=ROOT,capture_output=True,text=True)
            result=staged_run(staged_out,staged_path);self.assertEqual(result.returncode,0,result.stderr)
            staged=json.loads((staged_out/'source-map.json').read_text());staged_model=json.loads((staged_out/'model.json').read_text())
            self.assertEqual(staged_model['revision'],prev['revision']+1)
            self.assertEqual(staged['baseProjectSHA256'],sha(previous));self.assertEqual(staged['modelSHA256'],sha(staged_out/'model.json'))
            old_ids={x['objectId'] for x in isolated_map['mapping']};new_ids={x['objectId'] for x in staged['mapping']}
            self.assertEqual(len(old_ids),6);self.assertEqual(len(new_ids),6);self.assertFalse(old_ids&new_ids)
            coverage={x['levelId']:x for x in staged['floorCoverage']}
            self.assertEqual(set(coverage),{l['id'] for l in base['levels']})
            self.assertEqual(coverage[base['levels'][0]['id']]['admissionState'],'selected-source-objects')
            self.assertEqual(set(coverage[base['levels'][0]['id']]['admittedObjectIds']),new_ids)
            self.assertEqual(coverage[base['levels'][1]['id']]['admissionState'],'not-admitted-this-run')
            self.assertEqual(coverage[base['levels'][1]['id']]['admittedObjectIds'],[])
            self.assertEqual(set(coverage[base['levels'][1]['id']]['otherModelObjectIds']),old_ids)
            self.assertTrue(all(not x['completeFloorCoverageClaimed'] for x in coverage.values()))
            self.assertFalse(staged['engineeringApproved']);self.assertNotIn('drawingOmissions',staged)
            staged_q=json.loads((staged_out/'admitted-quantities.json').read_text());self.assertEqual({x['id'] for x in staged_q['rows']},new_ids)
            full_ids=json.loads(node("""import fs from 'node:fs';import {importBIMIFC} from './dist/core/bim-exchange.js';import {listBimObjects} from './dist/core/bim-model.js';const r=importBIMIFC(fs.readFileSync(process.argv[1],'utf8'));if(r.validation.status!=='passed')throw Error('IFC receiving failed');console.log(JSON.stringify(listBimObjects(r.project).map(o=>o.id)));""",staged_out/'model.ifc'))
            self.assertEqual(set(full_ids),old_ids|new_ids)
            # A later package must not advertise the earlier six objects as newly admitted.
            stage_hash=sha(staged_out/'source-map.json')
            def stage_verify(digest=stage_hash):
                return subprocess.run(['node',str(CLI),'--verify',str(staged_out),digest],cwd=ROOT,capture_output=True,text=True)
            v=stage_verify();self.assertEqual(v.returncode,0,v.stderr);self.assertEqual(json.loads(v.stdout)['objects'],6)
            original_stage=(staged_out/'source-map.json').read_bytes()
            bad_stage=json.loads(original_stage);bad_stage['floorCoverage'][1]['admittedObjectIds']=sorted(old_ids)
            (staged_out/'source-map.json').write_text(json.dumps(bad_stage))
            self.assertIn('Receipt floor object coverage mismatch',stage_verify(sha(staged_out/'source-map.json')).stderr)
            (staged_out/'source-map.json').write_bytes(original_stage);self.assertEqual(stage_verify().returncode,0)
            print('Staged receipt: six newly bound vs six retained; falsely claiming prior objects as newly admitted refused')
            # Verify the original two actual receipt directories in sequence.
            def chain(*pairs):
                return subprocess.run(['node',str(CLI),'--verify-chain',*[str(v) for pair in pairs for v in pair]],cwd=ROOT,capture_output=True,text=True)
            first=(isolated_out,sha(isolated_out/'source-map.json'));second=(staged_out,stage_hash)
            checked=chain(first,second);self.assertEqual(checked.returncode,0,checked.stderr)
            history=json.loads(checked.stdout)
            self.assertEqual(history['historicallyBoundObjects'],12);self.assertEqual(history['currentAdmissionObjects'],6)
            self.assertEqual(set(history['historicalObjectIds']),old_ids);self.assertEqual(history['unboundFinalObjectIds'],[])
            self.assertFalse(history['engineeringApproved']);self.assertFalse(history['originalSourcesRevalidated'])
            # Explicit external initial-base binding; the same receipts are not
            # sufficient evidence for the provenance of objects predating them.
            def anchored(base_file,base_digest,*pairs):
                return subprocess.run(['node',str(CLI),'--verify-chain-from-base',str(base_file),base_digest,*[str(v) for pair in pairs for v in pair]],cwd=ROOT,capture_output=True,text=True)
            self.assertFalse(history['initialBaseVerified'])
            a=anchored(project,sha(project),first,second);self.assertEqual(a.returncode,0,a.stderr)
            verified=json.loads(a.stdout);self.assertTrue(verified['initialBaseVerified'])
            self.assertEqual(verified['initialBaseSHA256'],sha(project));self.assertEqual(verified['initialBaseObjectIds'],[])
            self.assertEqual(verified['historicallyBoundObjects'],12)
            a=anchored(previous,sha(previous),second);self.assertEqual(a.returncode,0,a.stderr)
            verified=json.loads(a.stdout);self.assertEqual(set(verified['initialBaseObjectIds']),old_ids)
            self.assertEqual(verified['historicallyBoundObjects'],6);self.assertEqual(set(verified['unboundFinalObjectIds']),old_ids)
            self.assertFalse(verified['engineeringApproved']);self.assertFalse(verified['originalSourcesRevalidated'])
            self.assertIn('Initial base SHA256 mismatch',anchored(project,'0'*64,first,second).stderr)
            self.assertIn('Chain project or revision mismatch',anchored(previous,sha(previous),first,second).stderr)
            wrong_base=json.loads(project.read_text());wrong_base['name']+=' changed';wrong_base=write('wrong-initial-base.json',wrong_base)
            self.assertIn('Chain base model SHA256 mismatch',anchored(wrong_base,sha(wrong_base),first,second).stderr)
            self.assertNotEqual(chain(second,first).returncode,0)
            self.assertNotEqual(chain(second).returncode,0)
            self.assertNotEqual(chain(first,(staged_out,'0'*64)).returncode,0)
            # A self-consistent repinned receipt is not necessarily a continuous chain.
            modified=json.loads(original_stage);modified['baseProjectSHA256']='0'*64
            (staged_out/'source-map.json').write_text(json.dumps(modified))
            self.assertIn('Chain base model SHA256 mismatch',chain(first,(staged_out,sha(staged_out/'source-map.json'))).stderr)
            # Alter retained editable geometry, then repin the model and map hashes.
            model_path=staged_out/'model.json';model_bytes=model_path.read_bytes()
            exchange_names=['objects.csv','quantities.csv','model.ifc']
            original_exchange={name:(staged_out/name).read_bytes() for name in exchange_names}
            def refresh_exchange(manifest):
                node("""import fs from 'node:fs';import path from 'node:path';import {exportBimScheduleCSV,exportBimQuantitiesCSV} from './dist/core/bim-model.js';import {exportBIMIFC} from './dist/core/bim-exchange.js';const d=process.argv[1],p=JSON.parse(fs.readFileSync(path.join(d,'model.json'),'utf8'));for(const [name,value] of [['objects.csv',exportBimScheduleCSV(p)],['quantities.csv',exportBimQuantitiesCSV(p)],['model.ifc',exportBIMIFC(p)]])fs.writeFileSync(path.join(d,name),value);""",staged_out)
                for name in exchange_names:
                    next(f for f in manifest['files'] if f['name']==name)['sha256']=sha(staged_out/name)

            changed=json.loads(model_bytes);node_row=next(n for n in changed['bim']['authoring']['nodes'] if n['id']=='F1-W0-N0');node_row['x']+=.01
            model_path.write_text(json.dumps(changed));modified=json.loads(original_stage);modified['modelSHA256']=sha(model_path)
            next(f for f in modified['files'] if f['name']=='model.json')['sha256']=sha(model_path)
            refresh_exchange(modified)
            (staged_out/'source-map.json').write_text(json.dumps(modified))
            self.assertIn('Chain retained object changed',chain(first,(staged_out,sha(staged_out/'source-map.json'))).stderr)
            # A changed storey label can leave object geometry and quantities unchanged.
            changed=json.loads(model_bytes);changed['levels'][1]['name']+=' changed'
            model_path.write_text(json.dumps(changed));modified=json.loads(original_stage);modified['modelSHA256']=sha(model_path)
            next(f for f in modified['files'] if f['name']=='model.json')['sha256']=sha(model_path)
            refresh_exchange(modified)
            (staged_out/'source-map.json').write_text(json.dumps(modified))
            self.assertIn('Chain building/level basis changed',chain(first,(staged_out,sha(staged_out/'source-map.json'))).stderr)
            model_path.write_bytes(model_bytes);(staged_out/'source-map.json').write_bytes(original_stage)
            for name,bytes_ in original_exchange.items():(staged_out/name).write_bytes(bytes_)
            self.assertEqual(chain(first,second).returncode,0)
            self.assertEqual(anchored(project,sha(project),first,second).returncode,0)
            print('Anchored receipt chain: empty and six-object bases, wrong digest/revision/base and changed level refused; restored chain passed')
            print('Receipt chain: 12 historically source-bound IDs, 6 current, reversed/missing/wrong hash/wrong base/changed retained geometry refused')
            for sheet in json.loads((staged_out/'BIM-drawings-index.json').read_text())['sheets']:
                self.assertFalse(ezdxf.readfile(staged_out/sheet['dxf']).audit().errors)
            self.assertEqual(sha(previous),isolated_map['modelSHA256'])
            stale=json.loads(json.dumps(next_admission));stale.update(projectSHA256=sha(project),projectRevision=base['revision'])
            stale_stage=root/'stale-staged-delivery';self.assertNotEqual(staged_run(stale_stage,write('stale-stage.json',stale)).returncode,0);self.assertFalse(stale_stage.exists())
            print('Staged source admission: 6 new source-bound, 6 prior model objects not re-admitted; full IFC 12; stale base rejected')
            print(f'2 reviewed floors, {len(rows)} admitted objects, {len(index["sheets"])} actual DXFs, {checks} independent scalars, max error {maximum:.17g}; {len(manifest["files"])} hashed files; 8 negative cases')


if __name__=='__main__':unittest.main()
