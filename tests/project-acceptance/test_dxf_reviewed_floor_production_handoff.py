"""Public synthetic actual DXF -> reviewed shared wall -> current production workspace."""
import hashlib
import importlib.util
import json
import subprocess
import tempfile
import unittest
from pathlib import Path

import ezdxf

ROOT = Path(__file__).resolve().parents[2]
CLI = ROOT / 'scripts/project-acceptance/reviewed-floor-production-handoff.mjs'
spec = importlib.util.spec_from_file_location('review', CLI.with_name('dxf-room-wall-opening-review.py'))
review = importlib.util.module_from_spec(spec)
spec.loader.exec_module(review)

def sha(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()

class ReviewedFloorProductionHandoff(unittest.TestCase):
    def test_real_shared_wall_admission_and_task_invalidation(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            def write(name, data):
                p = root / name
                p.write_text(json.dumps(data), encoding='utf-8')
                return p
            def node(code, *args):
                r = subprocess.run(['node', '--input-type=module', '-e', code, *map(str,args)], cwd=ROOT, capture_output=True, text=True)
                self.assertEqual(r.returncode, 0, r.stderr)
                return r.stdout
            project = root / 'project.json'
            node("""import fs from 'node:fs';import {createBimProject} from './dist/core/bim-model.js';import {normalizeBuildingProject} from './dist/core/building-project.js';
const p=createBimProject({id:'PUBLIC-HANDOFF',floorCount:1});p.spaces=[];p.walls=[];p.openings=[];p.program=[];p.bim.suppressedDerivedIds=p.levels.map(l=>'slab-'+l.id);p.bim.types=[{id:'DOOR',name:'Synthetic door',category:'door',materialId:null,parameters:{width:1.2,height:2.1,frameWidth:.05,frameDepth:.08,panelThickness:.04,operation:'fixed'}}];fs.writeFileSync(process.argv[1],JSON.stringify(normalizeBuildingProject(p)));""",project)
            base = json.loads(project.read_text())
            level = base['levels'][0]
            doc = ezdxf.new('R2013', units=4)
            b = doc.blocks.new('ROOMS')
            corners = [[(0,0),(4,0),(4,4),(0,4)],[(4.2,0),(8.2,0),(8.2,4),(4.2,4)]]
            def line(a,z): return b.add_line(tuple(v*1000 for v in a),tuple(v*1000 for v in z))
            polys = [b.add_lwpolyline([(x*1000,y*1000) for x,y in c],close=True) for c in corners]
            faces = (line((4,0),(4,4)),line((4.2,4),(4.2,0)))
            pairs = []
            for i,c in enumerate(corners):
                pp = []
                for j,(a,z) in enumerate(zip(c,c[1:]+c[:1])):
                    if (i,j)==(0,1): pp.append(faces); continue
                    if (i,j)==(1,3): pp.append(faces[::-1]); continue
                    dx,dy=z[0]-a[0],z[1]-a[1]; length=(dx*dx+dy*dy)**.5; n=(dy/length*.2,-dx/length*.2)
                    pp.append((line(a,z),line((a[0]+n[0],a[1]+n[1]),(z[0]+n[0],z[1]+n[1]))))
                pairs.append(pp)
            jambs = [line((4,.8),(4.2,.8)),line((4.2,2),(4,2))]
            top=doc.modelspace().add_blockref('ROOMS',(10000,20000,0))
            def handle(e): return [top.dxf.handle,e.dxf.handle]
            source=root/'source.dxf';doc.saveas(source,fmt='bin');source_hash=sha(source)
            bind={'sourceSHA256':source_hash,'unitEvidenceSHA256':None}
            plane=write('plane.json',{**bind,'frameId':'synthetic','source':'synthetic','reviewState':'confirmed','reviewReference':'synthetic','originMetres':[10,20,0],'uAxis':[1,0,0],'vAxis':[0,1,0]});bind['projectionEvidenceSHA256']=sha(plane)
            floors=[];inputs=[];reports=[]
            for i in range(2):
                wp=[[handle(a),handle(z)] for a,z in pairs[i]];jp=list(map(handle,jambs if i==0 else jambs[::-1]));shared_j=1 if i==0 else 3
                room=write(f'room-{i}.json',{**bind,'selectionSource':'explicit synthetic room','outer':[handle(polys[i])],'holes':[]});wb={**bind,'boundarySelectionSHA256':sha(room)}
                wall=write(f'wall-{i}.json',{**wb,'selectionSource':'explicit synthetic wall pairs','pairs':wp});op=write(f'op-{i}.json',{**wb,'wallSelectionSHA256':sha(wall),'selectionSource':'same synthetic door','openings':[{'wallLinePaths':wp[shared_j],'jambLinePaths':jp,'declaredKind':'door'}]})
                report=review.inspect(source,room,sha(room),plane,sha(plane),wall,sha(wall),op,sha(op));rp=write(f'report-{i}.json',report);reports.append(rp);inputs.extend([source,rp]);prefix=f'R{i}'
                floors.append({'sourceSHA256':source_hash,'reportSHA256':sha(rp),'levelId':level['id'],'elevation':level['elevation'],'translation':[7,5],'reference':'Explicit common synthetic frame','room':{'id':prefix,'name':prefix,'kind':'office','reference':'Explicit synthetic use'},'walls':[{'id':'SHARED' if j==shared_j else f'{prefix}-W{j}','name':'Shared wall' if j==shared_j else f'{prefix}-W{j}','linePaths':p,'kind':'internal' if j==shared_j else 'external','height':3.1,'reference':'Explicit synthetic wall from '+prefix} for j,p in enumerate(wp)],'openings':[{'id':'SHARED-D','name':'Shared door','jambLinePaths':jp,'kind':'door','typeId':'DOOR','height':2.1,'sill':0,'reference':'Explicit synthetic door'}]})
            ap=write('admission.json',{'projectSHA256':sha(project),'projectId':base['id'],'projectRevision':base['revision'],'reference':'Public synthetic shared admission','sharedWallMode':'opposite-source-pairs-v1','floors':floors})
            bindings=write('bindings.json',{'intakeProjectId':'PUBLIC-DOSSIER','admissionSourceId':'admission','createdAt':'2026-12-12T00:00:00Z','floors':[{'dxfSourceId':'dxf','reportSourceId':f'report-{i}'} for i in range(2)]})
            sources=[{'id':i,'name':p.name,'format':'DXF' if i=='dxf' else 'JSON','version':'1','sha256':sha(p),'status':'received','note':'Public synthetic source','intakeRef':{'projectId':'PUBLIC-DOSSIER','intakeId':'INTAKE','documentId':i}} for i,p in [('dxf',source),('report-0',reports[0]),('report-1',reports[1]),('admission',ap)]]
            sp=write('sources.json',sources);workspace=root/'workspace.json'
            node("""import fs from 'node:fs';import assert from 'node:assert/strict';import {createDesignProduction,createProductionTask,runDesignProduction} from './dist/core/design-production.js';
const read=p=>JSON.parse(fs.readFileSync(p,'utf8')),w=createDesignProduction({project:read(process.argv[1])});w.sources=read(process.argv[2]);w.parameters=[{id:'missing-load',label:'Unprovided structural load',discipline:'structure',kind:'number',unit:'N',value:null,status:'missing',source:'',confirmedBy:'',note:''}];const a=createProductionTask('architecture.schedules',{taskId:'old-schedule',project:w.project,example:true}),b=createProductionTask('site.grading',{taskId:'dependent',example:true}),c=createProductionTask('site.grading',{taskId:'independent',example:true});b.dependsOn=[a.id];w.tasks=[a,b,c];const r=await runDesignProduction(w);assert.ok(r.tasks.every(t=>t.status==='calculated'));w.reviews=[{id:'prior-review',taskId:a.id,role:'checker',reviewer:'synthetic reviewer',date:'2026-12-12T00:00:00.000Z',decision:'accepted',resultSHA256:r.tasks[0].resultSHA256,note:'Historical synthetic review'}];fs.writeFileSync(process.argv[3],JSON.stringify(w));""",project,sp,workspace)
            old=json.loads(workspace.read_text());old_hash=sha(workspace)
            def cli(mode, w=workspace, p=project, a=ap, b=bindings, tail=()):
                return subprocess.run(['node',str(CLI),mode,*map(str,[w,p,a,b,*tail,*inputs])],cwd=ROOT,capture_output=True,text=True)
            r=cli('preview');self.assertEqual(r.returncode,0,r.stderr);preview=json.loads(r.stdout);digest=preview['previewSHA256'];self.assertEqual(sha(workspace),old_hash)
            out=root/'delivery';r=cli('apply',tail=(digest,out));self.assertEqual(r.returncode,0,r.stderr);self.assertEqual(json.loads(r.stdout),preview)
            new=json.loads((out/'production-workspace.json').read_text());receipt=json.loads((out/'production-handoff.json').read_text());self.assertEqual(receipt['previewSHA256'],digest)
            for field in ('sources','parameters','tasks','reviews','requiredDisciplines'):self.assertEqual(new[field],old[field])
            self.assertEqual(new['revision'],old['revision']+1);self.assertEqual(new['project']['revision'],old['project']['revision']+1);self.assertEqual(new['project']['id'],old['project']['id'])
            authoring=new['project']['bim']['authoring'];self.assertEqual((len(authoring['rooms']),len(authoring['walls']),len(authoring['openings'])),(2,7,1));self.assertEqual(receipt['staleTaskIds'],['old-schedule']);self.assertEqual(receipt['affectedTaskIds'],['old-schedule','dependent']);self.assertFalse(receipt['engineeringApproved'])
            for f in receipt['files']:self.assertEqual((sha(out/f['name']),(out/f['name']).stat().st_size),(f['sha256'],f['bytes']))
            native=json.loads((out/'model.json').read_text());self.assertEqual(native,new['project']);source_map=json.loads((out/'source-map.json').read_text());self.assertEqual(source_map['modelSHA256'],sha(out/'model.json'));self.assertEqual(source_map['ifcCreatedAt'],'2026-12-12T00:00:00.000Z')
            for f in source_map['files']:self.assertEqual(sha(out/f['name']),f['sha256'])
            dxfs=list(out.rglob('*.dxf'));self.assertTrue(dxfs)
            for f in dxfs:self.assertFalse(ezdxf.readfile(f).audit().errors)
            status=node("""import fs from 'node:fs';import assert from 'node:assert/strict';import {runDesignProduction} from './dist/core/design-production.js';import {buildingProjectKey} from './dist/core/building-project.js';import {importBIMIFC} from './dist/core/bim-exchange.js';
const w=JSON.parse(fs.readFileSync(process.argv[1],'utf8')),r=await runDesignProduction(w);assert.deepEqual(importBIMIFC(fs.readFileSync(process.argv[2],'utf8')).project,w.project);assert.deepEqual(r.tasks.map(t=>t.status),['stale','blocked','calculated']);assert.equal(r.reviews[0].status,'stale-record');w.tasks[0].projectKey=buildingProjectKey(w.project);const n=await runDesignProduction(w);assert.equal(n.tasks[0].status,'calculated');assert.equal(n.tasks[0].result.status,'requires-review');assert.equal(n.tasks[0].result.results.totals.roomCount,2);assert.ok(Math.abs(n.tasks[0].result.results.totals.spaceAreaM2-32)<=1e-8);assert.equal(n.tasks[0].result.results.totals.roomsWithoutOccupants,2);assert.equal(n.tasks[0].result.results.totals.doorCount,1);assert.equal(n.tasks[1].status,'calculated');assert.equal(n.tasks[2].resultSHA256,r.tasks[2].resultSHA256);assert.equal(n.reviews[0].status,'stale-record');assert.equal(n.readyForConstruction,false);console.log(JSON.stringify({before:r.tasks.map(t=>t.status),after:n.tasks.map(t=>t.status)}));""",out/'production-workspace.json',out/'model.ifc')
            stage=root/'browser-stage.zip'
            browser=node("""import fs from 'node:fs';import assert from 'node:assert/strict';import {createProductionController} from './dist/design-production-ui.js';import {createReviewedFloorWorkbench} from './dist/core/project-tasks/reviewed-floor-workbench.js';import {sha256,utf8} from './dist/core/production-data.js';
const [wp,pp,bp,out,...paths]=process.argv.slice(1),read=p=>fs.readFileSync(p,'utf8'),w=JSON.parse(read(wp)),project=JSON.parse(read(pp)),serialized=JSON.stringify(project),files=paths.map((p,i)=>({documentId:['dxf','report-0','report-1','admission'][i],bytes:new Uint8Array(fs.readFileSync(p))}));
const original={intake:{id:'INTAKE',storageRevision:1,files,dossier:{documents:await Promise.all(files.map(async f=>({id:f.documentId,bytes:f.bytes.length,sha256:await sha256(f.bytes)})))}},buildingRecord:{id:'MODEL',revision:1,project,bytes:utf8.encode(serialized).length,sha256:await sha256(serialized)}};
let selected={projectId:'PUBLIC-DOSSIER',buildingDocumentId:'MODEL'},current=structuredClone(original);const c=createProductionController();c.load(w,{isSynthetic:true});const flow=createReviewedFloorWorkbench(c,{readSelection:()=>selected,readCurrent:async()=>structuredClone(current)}),preview=()=>flow.preview(read(pp),read(bp));const before=c.serialize();
for(const change of [()=>{current.intake.storageRevision++},()=>{current.intake.files[0].bytes[0]^=1},()=>{current.buildingRecord.revision++},()=>{selected={...selected,projectId:'OTHER'}},()=>flow.cancel()]){current=structuredClone(original);selected={projectId:'PUBLIC-DOSSIER',buildingDocumentId:'MODEL'};const p=await preview();change();await assert.rejects(flow.apply(p.previewSHA256));assert.equal(c.serialize(),before);}
current=structuredClone(original);selected={projectId:'PUBLIC-DOSSIER',buildingDocumentId:'MODEL'};let p=await preview();await assert.rejects(flow.apply('0'.repeat(64)));assert.equal(c.serialize(),before);p=await preview();c.edit(x=>x.name='new input');const edited=c.serialize();await assert.rejects(flow.apply(p.previewSHA256));assert.equal(c.serialize(),edited);c.load(w,{isSynthetic:true});p=await preview();assert.equal(c.serialize(),before);const result=await flow.apply(p.previewSHA256);assert.equal(c.state().workspace.project.revision,w.project.revision+1);assert.equal(c.state().report,null);assert.equal(c.state().synthetic,true);assert.deepEqual(result.receipt.staleTaskIds,['old-schedule']);assert.deepEqual(c.state().workspace.tasks,w.tasks);fs.writeFileSync(out,result.archive);await assert.rejects(flow.apply(p.previewSHA256));console.log(JSON.stringify({negatives:8,previewSHA256:p.previewSHA256,files:result.receipt.files.length+1}));""",workspace,project,bindings,stage,source,reports[0],reports[1],ap)
            import zipfile
            with zipfile.ZipFile(stage) as archive:
                self.assertIsNone(archive.testzip())
                self.assertEqual(set(archive.namelist()),{str(f.relative_to(out)) for f in out.rglob('*') if f.is_file()})
                for name in archive.namelist(): self.assertEqual(archive.read(name),(out/name).read_bytes())
            print('workbench actual',browser.strip())
            # Actual DXF replay reaches the persistence boundary with exact new bytes; a rejected
            # commit must not adopt the model. Storage transaction itself has independent root tests.
            persist=node("""import fs from 'node:fs';import assert from 'node:assert/strict';import {createProductionController} from './dist/design-production-ui.js';import {createReviewedFloorWorkbench} from './dist/core/project-tasks/reviewed-floor-workbench.js';import {sha256,utf8,hashJSON} from './dist/core/production-data.js';
const [wp,pp,bp,afterPath,...paths]=process.argv.slice(1),read=p=>fs.readFileSync(p,'utf8'),w=JSON.parse(read(wp)),project=JSON.parse(read(pp)),after=JSON.parse(read(afterPath)),serialized=JSON.stringify(project),files=paths.map((p,i)=>({documentId:['dxf','report-0','report-1','admission'][i],bytes:new Uint8Array(fs.readFileSync(p))}));
const buildingRecord={id:'MODEL',revision:1,project,bytes:utf8.encode(serialized).length,sha256:await sha256(serialized)},expected={projectRevision:1,buildingId:'MODEL',buildingRevision:1,buildingSHA256:buildingRecord.sha256,buildingBytes:buildingRecord.bytes,productionRevision:1,productionSHA256:'1'.repeat(64)};
const intake={id:'INTAKE',storageRevision:1,files,dossier:{documents:await Promise.all(files.map(async f=>({id:f.documentId,bytes:f.bytes.length,sha256:await sha256(f.bytes)})))}};
const c=createProductionController();c.load(w,{isSynthetic:true});const original=c.serialize();let calls=0;
const flow=createReviewedFloorWorkbench(c,{readSelection:()=>({projectId:'PUBLIC-DOSSIER',buildingDocumentId:'MODEL'}),readCurrent:async()=>({intake,buildingRecord,expected}),persist:async(projectId,change,guard)=>{guard();calls++;assert.equal(projectId,'PUBLIC-DOSSIER');assert.deepEqual(change.expected,expected);assert.equal(await hashJSON(change.before),await hashJSON(w));assert.equal(await hashJSON(change.after),await hashJSON(after));assert.equal(change.receipt.newWorkspaceSHA256,await hashJSON(after));throw new Error('transaction rejected for boundary test');}});
let p=await flow.preview(read(pp),read(bp));await assert.rejects(flow.apply(p.previewSHA256),/transaction rejected/);assert.equal(c.serialize(),original);assert.equal(calls,1);
p=await flow.preview(read(pp),read(bp));expected.productionRevision++;await assert.rejects(flow.apply(p.previewSHA256));assert.equal(c.serialize(),original);assert.equal(calls,1);console.log(JSON.stringify({actualReplayBoundary:1,rejectedCommitPreservedWorkspace:true,changedSavedRevisionRejected:true}));""",workspace,project,bindings,out/'production-workspace.json',source,reports[0],reports[1],ap)
            print('persistence boundary actual',persist.strip())
            changed=json.loads(workspace.read_text());changed['revision']+=1;changed_path=write('changed.json',changed);bad_bind=json.loads(bindings.read_text());bad_bind['floors'][0]['reportSourceId']='report-1';bp=write('bad-bind.json',bad_bind);wrong=json.loads(workspace.read_text());wrong['sources'][0]['sha256']='0'*64;wp=write('wrong-hash.json',wrong);absent=json.loads(workspace.read_text());absent['project']=None;np=write('absent.json',absent);other=json.loads(project.read_text());other['revision']+=1;op=write('old-project-mismatch.json',other);cross=json.loads(bindings.read_text());cross['intakeProjectId']='OTHER';cp=write('cross.json',cross)
            negatives=[{'w':changed_path},{'b':bp},{'w':wp},{'w':np},{'p':op},{'b':cp},{'tail':('0'*64,root/'tampered')}]
            for i,kwargs in enumerate(negatives):
                target=root/f'negative-{i}';kwargs.setdefault('tail',(digest,target));r=cli('apply',**kwargs);self.assertNotEqual(r.returncode,0);self.assertFalse(target.exists())
            self.assertFalse((root/'tampered').exists());self.assertEqual(sha(workspace),old_hash)
            print('handoff actual',json.dumps({'nativeObjects':len(receipt['admittedObjectIds']),'files':len(receipt['files'])+1,'verifiedHashes':len(receipt['files']),'dxfReadback':len(dxfs),'negativeCases':len(negatives),'statuses':json.loads(status)}))

if __name__=='__main__':unittest.main()
