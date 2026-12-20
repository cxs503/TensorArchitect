"""Public synthetic #522/#534/#546/#526/#537 replay. Run with a new output directory.
Requires the actual combined source tree, ezdxf, Shapely and Node. Not project acceptance.
"""
import sys, json, hashlib, importlib.util, subprocess
from pathlib import Path
import ezdxf
from shapely.geometry import Polygon
ROOT=Path(__file__).resolve().parents[3]
p=Path(sys.argv[1]).resolve();p.mkdir(parents=True,exist_ok=False)
sys.path.insert(0,str(ROOT/'tests/project-acceptance'))
from test_dxf_window_revision import WindowRevisionTest

def load(name):
 spec=importlib.util.spec_from_file_location(name,ROOT/'scripts/project-acceptance'/f'{name}.py'); m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
meter=load('review-native-metering')
t=WindowRevisionTest();t.setUp()
try:
 f=t.data; source=f.root/'floor-1.dxf'; d=ezdxf.readfile(source); m=d.modelspace();
 # Two actual explicitly drawn metering rings. The selected room is the right-hand rectangle.
 inner_points=[(5.1,.1),(9.9,.1),(9.9,3.9),(5.1,3.9)]
 inner=m.add_lwpolyline(inner_points,close=True).dxf.handle
 ret=m.add_lwpolyline([(5,0),(10,0),(10,4),(5,4)],close=True).dxf.handle
 inner_witnesses=[m.add_line(a,b).dxf.handle for a,b in zip(inner_points,inner_points[1:]+inner_points[:1])]
 # Explicit finite right-room perimeter witnesses from the same source, not synthesized by the reader.
 floor=f.plan['floors'][0]; entries=floor['selection']['entities']; label=floor['selection']['rooms'][1]['labelPath'][0]
 # original walls (including shared wall) and native door spans; right room uses the two shared openings
 wall=[e['handlePath'][0] for e in entries if e['kind']=='wall']+inner_witnesses; door=[e['handlePath'][0] for e in entries if e['kind']=='door'];
 # Existing #522 uses a block with unspecified block units, set explicit metres for #539.
 insert,child=entries[11]['handlePath'];d.blocks[d.entitydb[insert].dxf.name].units=6
 d.appids.new('PUBLIC_BINARY');d.entitydb[label].set_xdata('PUBLIC_BINARY',[(1004,b'\x00\xff\x0d\x0a')]);d.entitydb[child].set_xdata('PUBLIC_BINARY',[(1004,b'\x00\xff\x0d\x0a')]);d.saveas(source);f.rebind(1);orig=source.read_bytes()
 req=t.native(); win=t.check(req)
 print('native issues',win['before']['issues'],win['after']['issues'], 'width',win['before']['widthM'],win['after']['widthM'],file=sys.stderr)
 out=[]
 for side,path in [('before',source),('after',f.root/'edited.dxf')]:
  r=meter.review(path,hashlib.sha256(path.read_bytes()).hexdigest(),[label],[inner,ret],coverage_sources={'wall':wall,'opening':door},insert_coverage=[('frame',insert,child,'0')],level=t.meta['levelId'],frame=t.meta['frameId'])
  a=Polygon(r['rings'][inner]['verticesM']); b=Polygon(r['rings'][ret]['verticesM']); g=r['profileDifference']['geometricDifference']; assert abs(g['symmetricDifferenceM2']-a.symmetric_difference(b).area)<1e-9
  cov=r['edgeCoverage']['profiles'][inner]; print(side,cov['coveredM'],cov['uncoveredM'],r['edgeCoverage']['state'],file=sys.stderr)
  out.append(r)
 assert source.read_bytes()==orig
 (p/'native.json').write_text(json.dumps({'window':win,'metering':dict(zip(['before','after'],out))},allow_nan=False))
 for side,path in [('before',source),('after',f.root/'edited.dxf')]: (p/f'{side}.dxf').write_bytes(path.read_bytes())
finally:t.doCleanups()

subprocess.run(["node","--input-type=module","-e","import {createDesignProduction,createProductionTask,normalizeDesignProduction,createProductionDelivery} from './dist/core/design-production.js';\nimport {createBuildingProject,normalizeBuildingProject} from './dist/core/building-project.js';\nimport {emptyBimData} from './dist/core/bim-schema.js';\nimport {emptyAuthoringData} from './dist/core/bim-authoring.js';\nimport {applyAuthoringCommands} from './dist/core/bim-authoring-commands.js';\nimport {hashJSON} from './dist/core/production-data.js';\nimport {compareWindowFinishRevision as compare} from './dist/core/interiors/window-finish-revision.js';\nimport {readFileSync,writeFileSync} from 'node:fs';\nimport {createHash} from 'node:crypto';\nimport assert from 'node:assert/strict';\nconst out=process.argv[1],data=JSON.parse(readFileSync(out+'/native.json','utf8')),w=data.window;\nconst p=createBuildingProject({floorCount:2});\nObject.assign(p,{id:w.projectId,schemaVersion:2,program:[],spaces:[],walls:[],openings:[],bim:emptyBimData()});\n\n// Make the actual selected native level identity explicit.\np.levels[0].id=w.levelId;\nconst a=p.bim.authoring=emptyAuthoringData(),levelId=w.levelId;\nconst xy=[[10,4],[5,4],[5,0],[10,0]];\na.nodes=xy.map(([x,y],i)=>({id:'N'+i,buildingId:p.buildings[0].id,x,y}));\nconst boundary=xy.map((_,i)=>{const wallId='W'+i;a.walls.push({id:wallId,startNodeId:'N'+i,endNodeId:'N'+((i+1)%4),levelId,kind:'external',thickness:.2,heightMode:'fixed',height:3});return {wallId};});\na.rooms.push({id:w.roomId,levelId,boundary});\na.openings.push({id:w.openingId,wallId:'W0',kind:'window',anchor:'start',offset:2,width:w.before.widthM,height:w.height.valueM,sill:1});\nconst initial=normalizeBuildingProject(p);\n\nconst revised=applyAuthoringCommands(initial,[{op:'update',id:w.openingId,collection:'openings',changes:{width:w.after.widthM,offset:3-w.after.widthM}}],{expectedRevision:initial.revision});\nasync function deliver(project){\n const raw=createDesignProduction({project}),schedule=createProductionTask('architecture.schedules',{taskId:'schedule',project});\n schedule.input={basis:{source:'Public synthetic test only'},units:'m',project:null,roomData:[],openingData:[]};schedule.spaceIds=[w.roomId];schedule.objectIds=[w.openingId];raw.tasks.push(schedule);\n const ws=normalizeDesignProduction(raw);\n const request={expectedWorkspaceSHA256:await hashJSON(ws),scheduleTaskId:'schedule',mechanical:{expectedProjectSHA256:await hashJSON(ws.project),sourceRevision:'public test '+project.revision,rooms:[{spaceId:w.roomId}]}};\n const result=await createProductionDelivery(ws,{roomCoordination:request});\n const group=result.manifest.files.filter(f=>f.name.startsWith('room-coordination/'));assert.equal(group.length,7);\n for(const item of group){const content=result.files.find(f=>f.name===item.name).content;assert.equal(createHash('sha256').update(content).digest('hex'),item.sha256);assert(Buffer.from(result.bytes).includes(Buffer.from(item.name)));}\n return {project:ws.project,c:result.roomCoordination,archive:result};\n}\nconst b=await deliver(initial),n=await deliver(revised);\nfor(const [side,v] of [['before',b],['after',n]]){writeFileSync(out+'/'+side+'-project.json',JSON.stringify(v.project));writeFileSync(out+'/'+side+'-delivery.zip',Buffer.from(v.archive.bytes));}\nconst finish={wallId:'W0',side:'left',bottomM:0,topM:2.8,skirtingHeightM:.1,measurementSource:'independent synthetic',currency:'CNY',revealDetails:[{openingId:w.openingId,depthM:{start:.06,end:.06,head:.06,sill:.06},source:'independent synthetic'}],rates:{wall:{value:50,source:'synthetic',region:'synthetic',date:'2026-12-20'},skirting:{value:100,source:'synthetic',region:'synthetic',date:'2026-12-20'},reveal:null}};\nconst x={beforeProject:b.project,afterProject:n.project,beforeCoordination:b.c,afterCoordination:n.c,nativeReview:w,nativeToModelOffsetM:[0,0],frameSource:'synthetic identical coordinates',finish,expectedNativeReviewSHA256:await hashJSON(w),expectedBeforeCoordinationSHA256:await hashJSON(b.c),expectedAfterCoordinationSHA256:await hashJSON(n.c),metering:{}};\nfor(const side of ['before','after']){const review=data.metering[side];x.metering[side]={review,expectedSHA256:await hashJSON(review),roomId:w.roomId,levelId,frameId:w.frameId,convention:'inner',selectionSource:'explicit synthetic ring'};}\nconst result=await compare(x),close=(a,b)=>assert.ok(Math.abs(a-b)<1e-8);\nfor(const s of [result.before,result.after]){assert.equal(s.metering.profileMatched,true);assert.equal(s.metering.confirmationBlocked,true);close(s.metering.distinctAreaBasis.netMinusNativeM2,-1.76);}\nclose(result.netFaceDeltaM2,-.5625);close(result.quantities.find(q=>q.role==='reveal').deltaM2,.045);close(result.quantities.find(q=>q.role==='skirting').deltaM2,0);close(result.candidateBudget.knownSubtotalDelta,-28.125);assert.equal(result.budget.totalDelta,null);assert.equal(result.candidateBudget.totalDelta,null);assert.equal(result.engineeringApproved,false);\nconst stale=structuredClone(x);stale.metering.after.review.profileDifference.geometricDifference.commonAreaM2=0;await assert.rejects(compare(stale),/stale metering/);\nconst missing=structuredClone(x);delete missing.metering;await assert.rejects(compare(missing),/room area evidence mismatch/);\nwriteFileSync(out+'/finish.json',JSON.stringify(result,null,2));console.log('Public native-to-archive-to-candidate-finish replay passed');\n",str(p)],cwd=ROOT,check=True)
