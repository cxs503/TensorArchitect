import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import os from 'node:os';import {spawnSync} from 'node:child_process';
import {coordinateAuthoredCeilingTerminals} from '../../dist/core/mep-layout/authored-ceiling-terminal.js';
import {normalizeBuildingProject} from '../../dist/core/building-project.js';
import {hashJSON,sha256} from '../../dist/core/production-data.js';
import {exportBIMIFC,importBIMIFC} from '../../dist/core/bim-exchange.js';
import {createBimDrawingSet} from '../../dist/core/bim-drawings.js';
const src='explicit synthetic terminal and opening',output=process.env.AUTHORED_TERMINAL_OUT;
let fixture=process.env.AUTHORED_TERMINAL_INPUT;
if(!fixture){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'authored-ceiling-'));const env={...process.env,AUTHORED_DUCT_OUT:dir};delete env.NODE_TEST_CONTEXT;const run=spawnSync(process.execPath,['--test','tests/mep-layout/authored-finish-duct-coordination.test.mjs'],{encoding:'utf8',env});assert.equal(run.status,0,run.stdout+'\n'+run.stderr);fixture=path.join(dir,'clear','input.json');}
const J=x=>JSON.stringify(x,null,2)+'\n';
async function build(mode){const input=JSON.parse(fs.readFileSync(fixture,'utf8')),p=input.project;p.revision+=mode==='conflict'?2:1;input.terminals=[];
 for(const [i,pair] of input.finishOptions.pairs.entries()){const o=pair.rooms[0],r=p.bim.authoring.rooms.find(r=>r.id===o.spaceId),a=r.profile[0],v=r.profile[1].map((x,j)=>x-a[j]),norm=Math.hypot(...v),u=v.map(x=>x/norm),n=[-u[1],u[0]],shift=mode==='conflict'&&i===1?.25:0;const pos=a.map((x,j)=>x+(1+shift)*u[j]+.7*n[j]);
  o.ceiling.exclusions.push({id:'OPEN-'+i,x:.9,y:.6,width:.6,depth:.6,source:src});p.bim.elements.push({id:'TERMINAL-'+i,name:'Synthetic terminal '+i,category:'equipment',levelId:r.levelId,typeId:null,materialId:null,systemId:'AIR-TEST',phase:'new',locked:false,description:src,classification:null,properties:[],geometry:{kind:'box',x:pos[0],y:pos[1],z:o.ceiling.offsetM-.03,width:.4,depth:.4,height:.3,rotation:Math.atan2(u[1],u[0])*180/Math.PI}});
  if(mode!=='missing'||i===0)input.terminals.push({spaceId:o.spaceId,openingId:'OPEN-'+i,equipmentId:'TERMINAL-'+i,geometrySource:src,requiredEdgeGapM:.05,gapSource:src});}
 input.project=normalizeBuildingProject(p);const digest=await hashJSON(input.project);input.finishOptions.expectedProjectSHA256=digest;input.finishOptions.expectedRevision=input.project.revision;for(const pair of input.finishOptions.pairs)for(const o of pair.rooms){o.expectedProjectSHA256=digest;o.expectedRevision=input.project.revision;}return input;
}
test('native multi-level ceiling terminal with actual ceiling deduction and local isolation',async()=>{assert.ok(fixture,'explicit fixture from prior source replay required');for(const mode of ['clear','conflict','missing']){const input=await build(mode),result=await coordinateAuthoredCeilingTerminals(input),r=result.manifest;console.log(JSON.stringify({mode,levels:r.levels.map(l=>({clear:l.scopeClear,rooms:l.rooms.map(r=>({space:r.spaceId,issues:r.issues,gap:r.terminal?.minimumEdgeGapM,net:r.ceilingNetM2})),total:l.coordinatedSelectedFinishTotal})),total:r.coordinatedSelectedFinishTotal,known:r.knownSubtotal}));assert.equal(r.levels[0].scopeClear,true);assert.equal(r.levels[1].scopeClear,mode==='clear');assert.ok(Math.abs(r.knownSubtotal-7379.2)<1e-7);assert.ok(Math.abs(r.levels[0].coordinatedSelectedFinishTotal-3673.6)<1e-7);assert.equal(r.coordinatedSelectedFinishTotal===null,mode!=='clear');for(const l of r.levels){assert.ok(Math.abs(l.rooms[0].ceilingDeductionM2-.36)<1e-8);assert.ok(Math.abs(l.rooms[0].ceilingNetM2-15.64)<1e-8);}if(mode==='conflict')assert.equal(r.levels[1].rooms[0].terminal.status,'opening-envelope-conflict');if(mode==='missing')assert.deepEqual(r.levels[1].unboundEquipmentIds,['TERMINAL-1']);
 const ifc=exportBIMIFC(input.project);assert.deepEqual(importBIMIFC(ifc).project,input.project);const files=[...result.files,{name:'model.ifc',content:ifc},{name:'model.json',content:J(input.project)},{name:'input.json',content:J(input)},{name:'coordination.json',content:J(r)},...createBimDrawingSet(input.project).files];if(output){const dir=path.join(output,mode);fs.mkdirSync(dir,{recursive:true});for(const f of files)fs.writeFileSync(path.join(dir,f.name),f.content);fs.writeFileSync(path.join(dir,'manifest.json'),J({projectSHA256:r.projectSHA256,inputsSHA256:r.inputsSHA256,files:await Promise.all(files.map(async f=>({name:f.name,sha256:await sha256(f.content)})))}));}
 if(mode==='clear'){const stale=structuredClone(input);stale.project.bim.elements.find(e=>e.id==='TERMINAL-1').geometry.x+=.25;stale.project.revision++;await assert.rejects(coordinateAuthoredCeilingTerminals(stale),/stale project/);const dup=structuredClone(input);dup.terminals.push(dup.terminals[0]);await assert.rejects(coordinateAuthoredCeilingTerminals(dup));const cross=structuredClone(input);cross.terminals[1].equipmentId='TERMINAL-0';await assert.rejects(coordinateAuthoredCeilingTerminals(cross));const other=structuredClone(input);other.terminals[1].spaceId='F0-R0';await assert.rejects(coordinateAuthoredCeilingTerminals(other));const clash=structuredClone(input),room=clash.project.bim.authoring.rooms.find(r=>r.id==='F1-R0'),delta=room.profile[1].map((x,i)=>x-room.profile[0][i]),norm=Math.hypot(...delta),v=[-delta[1]/norm,delta[0]/norm],g=clash.project.bim.elements.find(e=>e.id==='DUCT-1').geometry;for(const k of ['start','end']){g[k][0]-=1.1*v[0];g[k][1]-=1.1*v[1];g[k][2]=2.95;}clash.project.revision++;clash.project=normalizeBuildingProject(clash.project);const digest=await hashJSON(clash.project);clash.finishOptions.expectedProjectSHA256=digest;clash.finishOptions.expectedRevision=clash.project.revision;for(const pair of clash.finishOptions.pairs)for(const o of pair.rooms){o.expectedProjectSHA256=digest;o.expectedRevision=clash.project.revision;}const cr=(await coordinateAuthoredCeilingTerminals(clash)).manifest;assert.equal(cr.levels[0].scopeClear,true);assert.equal(cr.levels[1].scopeClear,false);assert.ok(cr.levels[1].rooms[0].issues.includes('terminal-duct-envelope-review:DUCT-1'));console.log(JSON.stringify({mode:'terminal-duct-conflict',issues:cr.levels[1].rooms[0].issues,obstacles:cr.levels[1].rooms[0].terminal.obstacles}));if(output){const d=path.join(output,'terminal-duct-conflict');fs.mkdirSync(d,{recursive:true});fs.writeFileSync(path.join(d,'input.json'),J(clash));fs.writeFileSync(path.join(d,'coordination.json'),J(cr));}}
 }});

test('revised native terminal is rechecked with fixed scope and regenerated editable DXF',async()=>{
 const {recalculateAuthoredCeilingTerminalRevision}=await import('../../dist/core/mep-layout/authored-ceiling-terminal.js');
 const previous=await build('clear'),current=structuredClone(previous),priorSHA=await hashJSON(previous);
 const room=current.project.bim.authoring.rooms.find(r=>r.id==='F1-R0'),v=room.profile[1].map((x,i)=>x-room.profile[0][i]),n=Math.hypot(...v),g=current.project.bim.elements.find(e=>e.id==='TERMINAL-1').geometry;
 g.x+=.25*v[0]/n;g.y+=.25*v[1]/n;current.project.revision++;current.project=normalizeBuildingProject(current.project);
 const digest=await hashJSON(current.project);current.finishOptions.expectedProjectSHA256=digest;current.finishOptions.expectedRevision=current.project.revision;for(const pair of current.finishOptions.pairs)for(const o of pair.rooms){o.expectedProjectSHA256=digest;o.expectedRevision=current.project.revision;}
 const raw={previous,current,expectedPreviousInputsSHA256:priorSHA},r=await recalculateAuthoredCeilingTerminalRevision(raw),d=r.revision;
 assert.equal(d.previousInputsSHA256,priorSHA);assert.equal(d.currentProjectSHA256,digest);assert.equal(d.previousCoordinatedSelectedFinishTotal,7379.2);assert.equal(d.currentCoordinatedSelectedFinishTotal,null);assert.equal(d.coordinatedSelectedFinishDelta,null);assert.equal(d.knownSubtotalDelta,0);
 const changed=d.rooms.find(x=>x.spaceId==='F1-R0');assert.equal(changed.before.scopeClear,true);assert.equal(changed.after.scopeClear,false);assert.equal(changed.after.terminalStatus,'opening-envelope-conflict');assert.ok(Math.abs(changed.before.minimumEdgeGapM-.1)<1e-8);assert.ok(Math.abs(changed.after.minimumEdgeGapM+.15)<1e-8);assert.equal(changed.ceilingNetDeltaM2,0);assert.deepEqual(d.rooms.filter(x=>x.changed).map(x=>x.spaceId),['F1-R0']);
 assert.equal(r.files.filter(f=>f.name.endsWith('.dxf')).length,2);for(const f of r.files)assert.equal(await sha256(f.content),f.sha256);const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'terminal-revision-'));for(const f of r.files.filter(f=>f.name.endsWith('.dxf')))fs.writeFileSync(path.join(tmp,f.name),f.content);
 const py=spawnSync('python',['-c','import ezdxf,sys,pathlib; p=pathlib.Path(sys.argv[1]); files=sorted(p.glob("*.dxf")); assert len(files)==2; d=ezdxf.readfile(files[1]); assert not d.audit().errors; m=d.modelspace(); assert len(m.query("LINE"))>0; assert any("opening-envelope-conflict" in e.dxf.text for e in m.query("TEXT")); d.saveas(p/"reopened.dxf"); assert not ezdxf.readfile(p/"reopened.dxf").audit().errors',tmp],{encoding:'utf8'});assert.equal(py.status,0,py.stdout+'\n'+py.stderr);
 const priorBad={...raw,expectedPreviousInputsSHA256:'0'.repeat(64)};await assert.rejects(recalculateAuthoredCeilingTerminalRevision(priorBad),/previous input digest/);const bad=structuredClone(raw);bad.current.finishOptions.pairs[0].rooms[0].floor.rate.value+=1;await assert.rejects(recalculateAuthoredCeilingTerminalRevision(bad),/fixed selection/);const stale=structuredClone(raw);stale.current.finishOptions.expectedRevision--;await assert.rejects(recalculateAuthoredCeilingTerminalRevision(stale),/stale project/);
 console.log(JSON.stringify({revision:d.currentRevision,previousGap:changed.before.minimumEdgeGapM,currentGap:changed.after.minimumEdgeGapM,knownSubtotalDelta:d.knownSubtotalDelta,affected:d.rooms.filter(x=>x.changed).map(x=>x.spaceId),dxfReopened:true}));
});

test('room coordination issues are opened, retained and resolved only after actual model recheck',async()=>{
 const {recalculateAuthoredCeilingTerminalRevision:recheck}=await import('../../dist/core/mep-layout/authored-ceiling-terminal.js');
 const original=await build('clear'),conflict=structuredClone(original);
 const bind=async input=>{input.project.revision++;input.project=normalizeBuildingProject(input.project);const digest=await hashJSON(input.project);input.finishOptions.expectedProjectSHA256=digest;input.finishOptions.expectedRevision=input.project.revision;for(const pair of input.finishOptions.pairs)for(const o of pair.rooms){o.expectedProjectSHA256=digest;o.expectedRevision=input.project.revision;}};
 const move=(input,dx)=>{const room=input.project.bim.authoring.rooms.find(r=>r.id==='F1-R0'),v=room.profile[1].map((x,i)=>x-room.profile[0][i]),n=Math.hypot(...v),g=input.project.bim.elements.find(e=>e.id==='TERMINAL-1').geometry;g.x+=dx*v[0]/n;g.y+=dx*v[1]/n;};
 const run=async(previous,current)=>recheck({previous,current,expectedPreviousInputsSHA256:await hashJSON(previous)}),target=r=>r.revision.rooms.find(x=>x.spaceId==='F1-R0');
 move(conflict,.25);await bind(conflict);const opened=await run(original,conflict);
 assert.equal(target(opened).coordinationTransition,'introduced-review');assert.ok(target(opened).issueChanges.added.includes('opening-envelope-conflict'));assert.equal(opened.revision.currentCoordinatedSelectedFinishTotal,null);
 const unchanged=structuredClone(conflict);await bind(unchanged);const retained=await run(conflict,unchanged);assert.equal(target(retained).coordinationTransition,'persisting-review');assert.deepEqual(target(retained).issueChanges.added,[]);assert.ok(target(retained).issueChanges.retained.includes('opening-envelope-conflict'));assert.equal(retained.revision.currentCoordinatedSelectedFinishTotal,null);
 const repaired=structuredClone(unchanged);move(repaired,-.25);await bind(repaired);const resolved=await run(unchanged,repaired),r=resolved.revision,x=target(resolved);
 assert.equal(x.coordinationTransition,'resolved-review');assert.ok(x.issueChanges.removed.includes('opening-envelope-conflict'));assert.deepEqual(x.issueChanges.added,[]);assert.ok(Math.abs(x.after.minimumEdgeGapM-.1)<1e-8);assert.equal(r.previousCoordinatedSelectedFinishTotal,null);assert.equal(r.currentCoordinatedSelectedFinishTotal,7379.2);assert.equal(r.coordinatedSelectedFinishDelta,null);assert.equal(r.knownSubtotalDelta,0);assert.equal(r.engineeringApproved,false);assert.equal(r.readyForConstruction,false);
 assert.deepEqual(r.rooms.filter(q=>q.coordinationTransition!=='clear-unchanged').map(q=>q.spaceId),['F1-R0']);assert.equal(r.previousProjectSHA256,retained.revision.currentProjectSHA256);assert.equal(r.previousInputsSHA256,retained.revision.currentInputsSHA256);
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'terminal-resolution-'));try{const dxf=resolved.files.filter(f=>f.name.endsWith('.dxf'));assert.equal(dxf.length,2);for(const f of dxf){assert.equal(await sha256(f.content),f.sha256);fs.writeFileSync(path.join(tmp,f.name),f.content);}const py=spawnSync('python',['-c','import ezdxf,sys,pathlib; p=pathlib.Path(sys.argv[1]); d=ezdxf.readfile(sorted(p.glob("*.dxf"))[1]); assert not d.audit().errors; texts=[e.dxf.text for e in d.modelspace().query("TEXT")]; assert any("fits-declared-opening" in s for s in texts); assert not any("opening-envelope-conflict" in s for s in texts); d.saveas(p/"reopened.dxf"); assert not ezdxf.readfile(p/"reopened.dxf").audit().errors',tmp],{encoding:'utf8'});assert.equal(py.status,0,py.stdout+'\n'+py.stderr);}finally{fs.rmSync(tmp,{recursive:true,force:true});}
 console.log(JSON.stringify({opened:target(opened).coordinationTransition,retained:target(retained).coordinationTransition,resolved:x.coordinationTransition,gapM:x.after.minimumEdgeGapM,selectedTotal:r.currentCoordinatedSelectedFinishTotal,approved:r.engineeringApproved}));
});


test('world-coordinate drawing changes are reported even when local quantities and clearances stay the same',async()=>{
 const {recalculateAuthoredCeilingTerminalRevision:recheck}=await import('../../dist/core/mep-layout/authored-ceiling-terminal.js');
 const previous=await build('clear'),current=structuredClone(previous),old=await coordinateAuthoredCeilingTerminals(previous);
 current.project.buildings[0].x+=1;current.project.revision++;current.project=normalizeBuildingProject(current.project);
 const digest=await hashJSON(current.project);current.finishOptions.expectedProjectSHA256=digest;current.finishOptions.expectedRevision=current.project.revision;for(const pair of current.finishOptions.pairs)for(const o of pair.rooms){o.expectedProjectSHA256=digest;o.expectedRevision=current.project.revision;}
 const result=await recheck({previous,current,expectedPreviousInputsSHA256:await hashJSON(previous)}),d=result.revision;
 assert.equal(d.knownSubtotalDelta,0);assert.equal(d.coordinatedSelectedFinishDelta,0);assert.equal(d.rooms.length,4);
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'terminal-world-'));try{for(const [prefix,files] of [['old',old.files],['new',result.files]])for(const f of files.filter(f=>f.name.endsWith('.dxf'))){assert.equal(await sha256(f.content),f.sha256);fs.writeFileSync(path.join(tmp,prefix+'-'+f.name),f.content);}const py=spawnSync('python',['-c','import ezdxf,sys,pathlib; p=pathlib.Path(sys.argv[1]); olds=sorted(p.glob("old-*.dxf")); news=sorted(p.glob("new-*.dxf")); assert len(olds)==len(news)==2\nfor a,b in zip(olds,news):\n x,y=ezdxf.readfile(a),ezdxf.readfile(b); assert not x.audit().errors and not y.audit().errors; aa=list(x.modelspace().query("LINE")); bb=list(y.modelspace().query("LINE")); assert len(aa)==len(bb)>0\n for l,m in zip(aa,bb):\n  for k in ("start","end"):\n   u,v=getattr(l.dxf,k),getattr(m.dxf,k); assert abs(v.x-u.x-1000)<1e-6 and abs(v.y-u.y)<1e-6 and abs(v.z-u.z)<1e-6\n y.saveas(p/("reopened-"+b.name)); assert not ezdxf.readfile(p/("reopened-"+b.name)).audit().errors',tmp],{encoding:'utf8'});assert.equal(py.status,0,py.stdout+'\n'+py.stderr);}finally{fs.rmSync(tmp,{recursive:true,force:true});}
 assert.deepEqual(d.rooms.map(r=>r.spaceId).sort(),['F0-R0','F0-R1','F1-R0','F1-R1']);for(const r of d.rooms){assert.equal(r.coordinationTransition,'clear-unchanged');assert.equal(r.ceilingNetDeltaM2,0);assert.equal(r.worldGeometryChanged,true);assert.equal(r.changed,true);assert.notEqual(r.before.worldGeometrySHA256,r.after.worldGeometrySHA256);}
 const same=structuredClone(current);same.project.revision++;const sameSHA=await hashJSON(same.project);same.finishOptions.expectedProjectSHA256=sameSHA;same.finishOptions.expectedRevision=same.project.revision;for(const pair of same.finishOptions.pairs)for(const o of pair.rooms){o.expectedProjectSHA256=sameSHA;o.expectedRevision=same.project.revision;}
 const noChange=await recheck({previous:current,current:same,expectedPreviousInputsSHA256:await hashJSON(current)});assert.ok(noChange.revision.rooms.every(r=>!r.worldGeometryChanged&&!r.changed));assert.equal(d.engineeringApproved,false);assert.equal(d.readyForConstruction,false);
 console.log(JSON.stringify({worldShiftM:1,affectedRooms:d.rooms.filter(r=>r.worldGeometryChanged).map(r=>r.spaceId),costDelta:d.knownSubtotalDelta,unchangedNextVersion:noChange.revision.rooms.every(r=>!r.changed),dxfReopened:2}));
});

test('authored terminal receives declared circular pipe checks without rectangular dimensions',async()=>{
 const original=await build('clear'),before=JSON.stringify(original);
 const bind=async input=>{input.project.revision++;input.project=normalizeBuildingProject(input.project);const digest=await hashJSON(input.project);input.finishOptions.expectedProjectSHA256=digest;input.finishOptions.expectedRevision=input.project.revision;for(const pair of input.finishOptions.pairs)for(const o of pair.rooms){o.expectedProjectSHA256=digest;o.expectedRevision=input.project.revision;}};
 for(const i of [0,1]){
  const setup=structuredClone(original),terminal=setup.project.bim.elements.find(e=>e.id==='TERMINAL-'+i),g=terminal.geometry,a=g.rotation*Math.PI/180,u=[Math.cos(a),Math.sin(a)],v=[-u[1],u[0]],pid='PIPE-TERMINAL-'+i;
  const p=(x,z)=>[g.x+x*u[0]+g.depth/2*v[0],g.y+x*u[1]+g.depth/2*v[1],z];
  setup.project.bim.systems.push({id:'TERMINAL-PIPE-SYS',name:'Synthetic plumbing',discipline:'plumbing',description:src});
  setup.project.bim.elements.push({...structuredClone(terminal),id:pid,name:'Synthetic terminal obstacle',category:'pipe',systemId:'TERMINAL-PIPE-SYS',geometry:{kind:'segment',section:'circle',start:p(-.2,0),end:p(g.width+.2,0),diameter:.1,wallThickness:.005}});
  setup.routes.push({segmentId:pid,geometrySource:src,wrappingM:.02,wrappingSource:src,requiredClearanceM:.03,clearanceSource:src});
  let clear=null;
  for(const [gap,bareExpected,statusExpected] of [[.12,'separated','clear-for-declared-envelope'],[0,'boundary-review','bare-envelope-review'],[-.02,'overlap','bare-envelope-review']]){
   const input=structuredClone(setup),pipe=input.project.bim.elements.find(e=>e.id===pid).geometry,z=g.z+g.height+.05+gap;
   pipe.start[2]=pipe.end[2]=z;await bind(input);const snapshot=JSON.stringify(input),res=(await coordinateAuthoredCeilingTerminals(input)).manifest,room=res.levels[i].rooms.find(r=>r.terminal?.equipmentId===terminal.id),ob=room.terminal.obstacles.find(c=>c.segmentId===pid);
   assert.equal(ob.bare.relation,bareExpected);assert.equal(ob.status,statusExpected);assert.ok(Math.abs(ob.relation.marginM-(gap-.05))<1e-7);
   assert.equal(room.issues.includes('terminal-pipe-envelope-review:'+pid),gap!==.12);assert.equal(res.levels[1-i].scopeClear,true);assert.ok(Math.abs(res.knownSubtotal-7379.2)<1e-7);assert.equal(res.coordinatedSelectedFinishTotal===null,gap!==.12);assert.equal(JSON.stringify(input),snapshot);
   if(gap===.12){clear=res;const missing=structuredClone(input);missing.routes=missing.routes.filter(x=>x.segmentId!==pid);const mr=(await coordinateAuthoredCeilingTerminals(missing)).manifest;assert.equal(mr.coordinatedSelectedFinishTotal,null);assert.ok(mr.levels[i].rooms.some(r=>r.issues.includes('uncovered-nonterminal-services')));const stale=structuredClone(input);stale.project.revision++;await assert.rejects(coordinateAuthoredCeilingTerminals(stale),/stale project/);}
   else assert.deepEqual(res.levels[1-i].rooms,clear.levels[1-i].rooms);
  }
 }
 assert.equal(JSON.stringify(original),before);
});

test('clear-to-clear route revision preserves affected room evidence without changing finish quantities',async()=>{
 const {recalculateAuthoredCeilingTerminalRevision:recheck}=await import('../../dist/core/mep-layout/authored-ceiling-terminal.js');
 const bind=async input=>{input.project.revision++;input.project=normalizeBuildingProject(input.project);const digest=await hashJSON(input.project);input.finishOptions.expectedProjectSHA256=digest;input.finishOptions.expectedRevision=input.project.revision;for(const pair of input.finishOptions.pairs)for(const o of pair.rooms){o.expectedProjectSHA256=digest;o.expectedRevision=input.project.revision;}};
 const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,`${a} != ${b}`);
 for(const [i,moveM] of [[0,.05],[1,.10]]){
  const previous=await build('clear'),original=JSON.stringify(previous),current=structuredClone(previous),segmentId='DUCT-'+i,g=current.project.bim.elements.find(e=>e.id===segmentId).geometry;
  g.start[2]-=moveM;g.end[2]-=moveM;await bind(current);
  const raw={previous,current,expectedPreviousInputsSHA256:await hashJSON(previous)},out=await recheck(raw),d=out.revision;
  assert.equal(d.knownSubtotalDelta,0);assert.equal(d.coordinatedSelectedFinishDelta,0);
  assert.deepEqual(d.rooms.filter(r=>r.changed).map(r=>r.spaceId).sort(),['F'+i+'-R0','F'+i+'-R1']);
  for(const r of d.rooms){assert.equal(r.coordinationTransition,'clear-unchanged');assert.equal(r.worldGeometryChanged,false);assert.equal(r.ceilingNetDeltaM2,0);}
  const affected=d.rooms.filter(r=>r.changed);
  for(const room of affected){
   const check=s=>s.serviceChecks.find(c=>c.segmentId===segmentId&&c.kind==='finished');
   const a=check(room.before),b=check(room.after);
   assert.equal(a.status,'clear-for-declared-envelope');assert.equal(b.status,a.status);
   near(b.localStartM[2]-a.localStartM[2],-moveM);
   near(b.localEndM[2]-a.localEndM[2],-moveM);
   assert.notDeepEqual(a,b);
   const published=out.manifest.levels.flatMap(l=>l.rooms).find(r=>r.spaceId===room.spaceId);
   assert.deepEqual(published.serviceChecks,room.after.serviceChecks);
   if(room.spaceId.endsWith('-R0')){
    const top=i?2.6:2.5;
    near(a.bare.maxSignedProjectionGapM,3.05-.10-top);
    near(b.bare.maxSignedProjectionGapM,3.05-.10-top-moveM);
   }else assert.equal(room.after.terminalId,null);
  }
  const unchanged=d.rooms.filter(r=>!r.changed);assert.equal(unchanged.length,2);
  for(const room of unchanged)assert.deepEqual(room.before,room.after);
  const stale=structuredClone(raw);stale.current.finishOptions.expectedRevision--;await assert.rejects(recheck(stale),/stale project/);
  assert.equal(JSON.stringify(previous),original);assert.equal(d.engineeringApproved,false);assert.equal(d.readyForConstruction,false);
  const f=out.files.find(f=>f.name==='ceiling-terminal-revision.json');assert.equal(await sha256(f.content),f.sha256);assert.equal(await hashJSON(JSON.parse(f.content)),await hashJSON(d));
  console.log(JSON.stringify({level:i,routeMoveM:moveM,affected:affected.map(r=>r.spaceId),unchanged:unchanged.map(r=>r.spaceId),knownSubtotalDelta:d.knownSubtotalDelta}));
 }
});

test('located service zone review identity opens, persists through severity and resolves only after recheck',async()=>{
 const {recalculateAuthoredCeilingTerminalRevision:recheck}=await import('../../dist/core/mep-layout/authored-ceiling-terminal.js');
 const bind=async input=>{input.project.revision++;input.project=normalizeBuildingProject(input.project);const digest=await hashJSON(input.project);input.finishOptions.expectedProjectSHA256=digest;input.finishOptions.expectedRevision=input.project.revision;for(const pair of input.finishOptions.pairs)for(const o of pair.rooms){o.expectedProjectSHA256=digest;o.expectedRevision=input.project.revision;}};
 const run=async(previous,current)=>recheck({previous,current,expectedPreviousInputsSHA256:await hashJSON(previous)});
 for(const [i,top] of [[0,2.5],[1,2.6]]){
  const original=await build('clear'),saved=JSON.stringify(original),id='DUCT-'+i,issue='service-zone-review:finished:'+id,space='F'+i+'-R0';
  const move=async(previous,z)=>{const current=structuredClone(previous),g=current.project.bim.elements.find(e=>e.id===id).geometry;g.start[2]=g.end[2]=z;await bind(current);return current;};
  const contact=await move(original,top+.10),overlap=await move(contact,top-.05),restored=await move(overlap,3.05);
  const pick=o=>o.revision.rooms.find(r=>r.spaceId===space),witness=s=>s.serviceChecks.find(c=>c.kind==='finished'&&c.segmentId===id);
  const opened=await run(original,contact),retained=await run(contact,overlap),closed=await run(overlap,restored);
  const a=pick(opened),b=pick(retained),c=pick(closed);
  assert.equal(a.coordinationTransition,'introduced-review');assert.ok(a.issueChanges.added.includes(issue));
  assert.equal(witness(a.after).status,'bare-boundary-review');
  assert.equal(b.coordinationTransition,'persisting-review');assert.ok(b.issueChanges.retained.includes(issue));assert.ok(!b.issueChanges.added.includes(issue)&&!b.issueChanges.removed.includes(issue));
  assert.equal(witness(b.after).status,'bare-envelope-conflict');
  assert.equal(c.coordinationTransition,'resolved-review');assert.ok(c.issueChanges.removed.includes(issue));assert.equal(witness(c.after).status,'clear-for-declared-envelope');
  for(const [out,expectedGap] of [[opened,0],[retained,-.15],[closed,3.05-.10-top]]){
   const r=pick(out),w=witness(r.after);assert.ok(Math.abs(w.bare.maxSignedProjectionGapM-expectedGap)<1e-7);
   assert.equal(w.worldStartM.length,3);assert.equal(w.worldEndM.length,3);assert.equal(w.roomFrame.originWorldM.length,3);
   assert.equal(out.revision.knownSubtotalDelta,0);assert.equal(r.ceilingNetDeltaM2,0);
   assert.ok(out.revision.rooms.filter(q=>q.spaceId.startsWith('F'+(1-i)+'-')).every(q=>!q.changed));
   assert.equal(out.revision.engineeringApproved,false);assert.equal(out.revision.readyForConstruction,false);
  }
  assert.equal(opened.revision.currentCoordinatedSelectedFinishTotal,null);assert.equal(retained.revision.currentCoordinatedSelectedFinishTotal,null);assert.equal(closed.revision.currentCoordinatedSelectedFinishTotal,7379.2);
  const stale=structuredClone(restored);stale.finishOptions.expectedRevision--;await assert.rejects(run(overlap,stale),/stale project/);
  assert.equal(JSON.stringify(original),saved);
  console.log(JSON.stringify({level:i,issue,opened:a.issueChanges.added,retained:b.issueChanges.retained,removed:c.issueChanges.removed,knownSubtotalDelta:closed.revision.knownSubtotalDelta}));
 }
});


test('explicit finished clear-height witness distinguishes boundary and deficit without inventing a target',async()=>{
 const {recalculateAuthoredCeilingTerminalRevision:recheck}=await import('../../dist/core/mep-layout/authored-ceiling-terminal.js');
 for(const [i,extra,status] of [[0,0,'boundary-review'],[1,.05,'below-target']]){
  const previous=await build('clear'),current=structuredClone(previous),saved=JSON.stringify(previous),space='F'+i+'-R1';
  const option=current.finishOptions.pairs[i].rooms.find(o=>o.spaceId===space),expected=option.ceiling.offsetM-option.floor.offsetM;
  option.requiredClearHeightM=expected+extra;option.clearHeightSource='explicit synthetic target variant';
  const initial=await coordinateAuthoredCeilingTerminals(previous),out=await coordinateAuthoredCeilingTerminals(current),room=out.manifest.levels[i].rooms.find(r=>r.spaceId===space),w=room.heightReview;
  assert.equal(w.status,status);assert.ok(Math.abs(w.clearHeightM-expected)<1e-9);assert.ok(Math.abs(w.requiredClearHeightM-expected-extra)<1e-9);assert.ok(Math.abs(w.marginM+extra)<1e-9);assert.equal(w.source,option.clearHeightSource);
  assert.ok(room.issues.includes('finished-clear-height-review'));assert.equal(room.scopeClear,false);assert.equal(room.terminal,null);assert.ok(room.serviceChecks.every(c=>c.status==='clear-for-declared-envelope'));
  assert.deepEqual(out.manifest.levels[1-i],initial.manifest.levels[1-i]);assert.equal(out.manifest.knownSubtotal,initial.manifest.knownSubtotal);assert.equal(out.manifest.coordinatedSelectedFinishTotal,null);assert.equal(out.manifest.engineeringApproved,false);
  const stale=structuredClone(current);stale.finishOptions.expectedRevision--;await assert.rejects(coordinateAuthoredCeilingTerminals(stale),/stale project/);
  const changed=structuredClone(current);changed.project.revision++;changed.project=normalizeBuildingProject(changed.project);const digest=await hashJSON(changed.project);changed.finishOptions.expectedProjectSHA256=digest;changed.finishOptions.expectedRevision=changed.project.revision;for(const pair of changed.finishOptions.pairs)for(const o of pair.rooms){o.expectedProjectSHA256=digest;o.expectedRevision=changed.project.revision;}
  await assert.rejects(recheck({previous,current:changed,expectedPreviousInputsSHA256:await hashJSON(previous)}),/fixed selection/);assert.equal(JSON.stringify(previous),saved);
  console.log(JSON.stringify({space,heightReview:w,knownSubtotal:out.manifest.knownSubtotal}));
 }
});


test('same-revision ceiling review locator binds actual drawing and object evidence without assigning unknown equipment to rooms',async()=>{
 const verify=async out=>{
  const m=out.manifest,f=out.files.find(f=>f.name==='ceiling-review-locator.json'),q=JSON.parse(f.content);
  assert.equal(await sha256(f.content),f.sha256);assert.deepEqual(m.reviewLocator,{name:f.name,sha256:f.sha256});
  for(const k of ['projectId','projectRevision','projectSHA256','inputsSHA256'])assert.equal(q[k],m[k]);
  assert.equal(q.units,'m');assert.equal(q.drawingUnits,'mm');assert.equal(q.engineeringApproved,false);assert.equal(q.readyForConstruction,false);
  for(const l of m.levels){
   const row=q.levels.find(x=>x.levelId===l.levelId),plan=m.plans.find(x=>x.levelId===l.levelId);
   assert.deepEqual(row.rooms.map(r=>r.spaceId),l.rooms.filter(r=>!r.scopeClear).map(r=>r.spaceId));
   assert.deepEqual(row.unboundEquipmentIds,l.unboundEquipmentIds);
   assert.deepEqual(row.uncoveredNonterminalServiceIds,l.uncoveredNonterminalServiceIds);
   for(const r of row.rooms){
    const original=l.rooms.find(x=>x.spaceId===r.spaceId),groups=plan.groups.filter(x=>x.spaceId===r.spaceId);
    assert.equal(r.reviewState,'requires-review');assert.deepEqual(r.issues,original.issues);
    assert.equal(r.drawing.name,plan.name);assert.equal(r.drawing.sha256,await sha256(out.files.find(f=>f.name===plan.name).content));
    assert.deepEqual(r.drawing.groups,groups);assert.deepEqual(r.drawing.roomBoundary,groups.find(g=>g.kind==='room'));
    assert.deepEqual(r.heightReview,original.heightReview);assert.deepEqual(r.terminal,original.terminal);
    // Compare the persisted JSON representation: JSON encodes IEEE -0 as 0.
    assert.deepEqual(r.serviceChecks,JSON.parse(JSON.stringify(original.serviceChecks.filter(c=>c.status!=='clear-for-declared-envelope'))));
    assert.equal(Object.hasOwn(r,'unboundEquipmentIds'),false);
   }
  }
  return q;
 };
 const initial=await build('clear'),saved=JSON.stringify(initial),clear=await coordinateAuthoredCeilingTerminals(initial),q0=await verify(clear);assert.ok(q0.levels.every(l=>!l.rooms.length));
 for(const mode of ['conflict','missing']){
  const input=await build(mode),res=await coordinateAuthoredCeilingTerminals(input),q=await verify(res);
  assert.equal(q.levels[0].rooms.length,0);assert.ok(q.levels[1].rooms.length>0);assert.equal(res.manifest.knownSubtotal,clear.manifest.knownSubtotal);
  if(mode==='missing')assert.deepEqual(q.levels[1].unboundEquipmentIds,['TERMINAL-1']);
  else assert.equal(q.levels[1].rooms.find(r=>r.spaceId==='F1-R0').terminal.equipmentId,'TERMINAL-1');
 }
 const current=structuredClone(initial),id='DUCT-0',g=current.project.bim.elements.find(e=>e.id===id).geometry;
 g.start[2]=g.end[2]=2.4;current.project.revision++;current.project=normalizeBuildingProject(current.project);
 const digest=await hashJSON(current.project);current.finishOptions.expectedProjectSHA256=digest;current.finishOptions.expectedRevision=current.project.revision;
 for(const pair of current.finishOptions.pairs)for(const o of pair.rooms){o.expectedProjectSHA256=digest;o.expectedRevision=current.project.revision;}
 const {recalculateAuthoredCeilingTerminalRevision:recheck}=await import('../../dist/core/mep-layout/authored-ceiling-terminal.js');
 const raw={previous:initial,current,expectedPreviousInputsSHA256:await hashJSON(initial)},out=await recheck(raw),q=await verify(out);
 assert.equal(q.projectSHA256,digest);assert.notEqual(q.inputsSHA256,q0.inputsSHA256);assert.equal(out.revision.knownSubtotalDelta,0);
 assert.ok(q.levels[0].rooms.some(r=>r.serviceChecks.some(c=>c.segmentId===id&&c.worldStartM.length===3)));
 assert.equal(q.levels[1].rooms.length,0);assert.equal(JSON.stringify(initial),saved);
 const stale=structuredClone(raw);stale.current.finishOptions.expectedRevision--;await assert.rejects(recheck(stale),/stale project/);
 console.log(JSON.stringify({reviewLocator:q.levels.map(l=>({level:l.levelId,rooms:l.rooms.map(r=>r.spaceId)})),knownSubtotalDelta:out.revision.knownSubtotalDelta}));
});

test('receiving a current ceiling review uses actual locator and DXF bytes and refuses stale or unrelated evidence',async()=>{
 const {resolveAuthoredCeilingReviewLocation:resolve}=await import('../../dist/core/mep-layout/authored-ceiling-terminal.js');
 for(const i of [0,1]){
  const input=await build('clear'),segmentId='DUCT-'+i,levelSpace='F'+i+'-R0',issueId='service-zone-review:finished:'+segmentId;
  const g=input.project.bim.elements.find(e=>e.id===segmentId).geometry;g.start[2]=g.end[2]=2.4;
  input.project.revision++;input.project=normalizeBuildingProject(input.project);const digest=await hashJSON(input.project);
  input.finishOptions.expectedProjectSHA256=digest;input.finishOptions.expectedRevision=input.project.revision;
  for(const pair of input.finishOptions.pairs)for(const o of pair.rooms){o.expectedProjectSHA256=digest;o.expectedRevision=input.project.revision;}
  const out=await coordinateAuthoredCeilingTerminals(input),m=out.manifest,l=m.levels[i],room=l.rooms.find(r=>r.spaceId===levelSpace);
  assert.ok(room.issues.includes(issueId));
  const locator=out.files.find(f=>f.name===m.reviewLocator.name),drawing=out.files.find(f=>f.name===m.plans.find(p=>p.levelId===l.levelId).name);
  const expected={projectId:m.projectId,projectRevision:m.projectRevision,projectSHA256:m.projectSHA256,inputsSHA256:m.inputsSHA256,locatorSHA256:m.reviewLocator.sha256};
  const raw={expected,locator,drawing,selection:{levelId:l.levelId,spaceId:room.spaceId,issueId}},saved=JSON.stringify(raw);
  const resolved=await resolve(raw),persisted=JSON.parse(locator.content).levels.find(x=>x.levelId===l.levelId).rooms.find(x=>x.spaceId===room.spaceId);
  assert.deepEqual(resolved.room,persisted);assert.equal(resolved.issueId,issueId);assert.equal(resolved.locationScope,'room-review-context');assert.equal(resolved.engineeringApproved,false);assert.equal(resolved.readyForConstruction,false);
  for(const [mutate,pattern] of [
   [x=>x.expected.projectRevision++,/stale or foreign/],
   [x=>x.expected.projectId='FOREIGN',/stale or foreign/],
   [x=>x.expected.inputsSHA256='0'.repeat(64),/stale or foreign/],
   [x=>x.selection.issueId='missing',/issue missing/],
   [x=>x.selection.spaceId='missing',/room missing/],
   [x=>x.locator.content+=' ',/digest mismatch/],
   [x=>x.drawing.content+=' ',/digest mismatch/],
   [x=>x.drawing=out.files.find(f=>f.name===m.plans.find(p=>p.levelId!==l.levelId).name),/file identity mismatch/]
  ]){const bad=structuredClone(raw);mutate(bad);await assert.rejects(resolve(bad),pattern);}
  const rehashed=structuredClone(raw);rehashed.locator.content+=' ';rehashed.locator.sha256=await sha256(rehashed.locator.content);await assert.rejects(resolve(rehashed),/digest mismatch/);
  assert.equal(JSON.stringify(raw),saved);assert.equal(m.knownSubtotal,7379.2);
  console.log(JSON.stringify({reviewReceiver:room.spaceId,issueId,revision:resolved.projectRevision,knownSubtotal:m.knownSubtotal}));
 }
 const missing=await coordinateAuthoredCeilingTerminals(await build('missing')),m=missing.manifest,l=m.levels[1],room=l.rooms.find(r=>r.issues.includes('unbound-level-equipment'));
 const locator=missing.files.find(f=>f.name===m.reviewLocator.name),drawing=missing.files.find(f=>f.name===m.plans.find(p=>p.levelId===l.levelId).name);
 await assert.rejects(resolve({expected:{projectId:m.projectId,projectRevision:m.projectRevision,projectSHA256:m.projectSHA256,inputsSHA256:m.inputsSHA256,locatorSHA256:m.reviewLocator.sha256},locator,drawing,selection:{levelId:l.levelId,spaceId:room.spaceId,issueId:'unbound-level-equipment'}}),/level-only/);
});

test('level-only ceiling review resolves exact current native objects without assigning a room',async()=>{
 const {resolveAuthoredCeilingLevelReview:resolve}=await import('../../dist/core/mep-layout/authored-ceiling-terminal.js');
 for(const i of [0,1]){
  const input=await build('clear'),equipment='TERMINAL-'+i,service='DUCT-'+i;
  input.terminals=input.terminals.filter(t=>t.equipmentId!==equipment);
  input.routes=input.routes.filter(t=>t.segmentId!==service);
  const out=await coordinateAuthoredCeilingTerminals(input),m=out.manifest,level=m.levels[i],locator=out.files.find(f=>f.name===m.reviewLocator.name);
  assert.ok(level.unboundEquipmentIds.includes(equipment));assert.ok(level.uncoveredNonterminalServiceIds.includes(service));
  assert.equal(m.levels[1-i].scopeClear,true);assert.equal(m.knownSubtotal,7379.2);assert.equal(m.coordinatedSelectedFinishTotal,null);
  const expected={projectId:m.projectId,projectRevision:m.projectRevision,projectSHA256:m.projectSHA256,inputsSHA256:m.inputsSHA256,locatorSHA256:m.reviewLocator.sha256};
  for(const [issueId,objectId] of [['unbound-level-equipment',equipment],['uncovered-nonterminal-services',service]]){
   const raw={expected,locator,project:input.project,selection:{levelId:level.levelId,issueId,objectId}},saved=JSON.stringify(raw);
   const result=await resolve(raw),e=input.project.bim.elements.find(e=>e.id===objectId),l=input.project.levels.find(l=>l.id===level.levelId),b=input.project.buildings.find(b=>b.id===l.buildingId);
   assert.equal(result.objectId,objectId);assert.deepEqual(result.sourceGeometry,e.geometry);assert.deepEqual(result.buildingLevelOriginM,[b.x,b.y,l.elevation]);assert.equal(result.spaceId,null);assert.equal(result.locationScope,'level-object-review-context');assert.equal(result.engineeringApproved,false);assert.equal(result.readyForConstruction,false);
   for(const [mutate,pattern] of [
    [x=>x.project.revision++,/native model/],
    [x=>x.project.bim.elements.find(e=>e.id===objectId).name+=' changed',/native model/],
    [x=>x.selection.levelId=m.levels[1-i].levelId,/review object/],
    [x=>x.selection.objectId='missing',/review object/],
    [x=>x.selection.issueId=issueId==='unbound-level-equipment'?'uncovered-nonterminal-services':'unbound-level-equipment',/review object/],
    [x=>x.selection.spaceId='invented',/未知字段/],
    [x=>x.locator.content+=' ',/digest mismatch/],
    [x=>x.expected.projectRevision++,/stale or foreign/]
   ]){const bad=structuredClone(raw);mutate(bad);await assert.rejects(resolve(bad),pattern);}
   assert.equal(JSON.stringify(raw),saved);
   const repaired=await build('clear');repaired.project.revision++;repaired.project=normalizeBuildingProject(repaired.project);const digest=await hashJSON(repaired.project);
   repaired.finishOptions.expectedProjectSHA256=digest;repaired.finishOptions.expectedRevision=repaired.project.revision;
   for(const pair of repaired.finishOptions.pairs)for(const o of pair.rooms){o.expectedProjectSHA256=digest;o.expectedRevision=repaired.project.revision;}
   const next=await coordinateAuthoredCeilingTerminals(repaired),n=next.manifest,nextLocator=next.files.find(f=>f.name===n.reviewLocator.name);
   const nextExpected={projectId:n.projectId,projectRevision:n.projectRevision,projectSHA256:n.projectSHA256,inputsSHA256:n.inputsSHA256,locatorSHA256:n.reviewLocator.sha256};
   assert.equal(n.knownSubtotal,m.knownSubtotal);assert.ok(n.levels[i].scopeClear);
   await assert.rejects(resolve({...raw,expected:nextExpected,project:repaired.project}),/digest mismatch/);
   await assert.rejects(resolve({...raw,expected:nextExpected,project:repaired.project,locator:nextLocator}),/review object/);
  }
  console.log(JSON.stringify({level:level.levelId,unboundEquipment:equipment,uncoveredService:service,knownSubtotal:m.knownSubtotal,scope:'level-object-review-context'}));
 }
});

test('selected unbound equipment maintenance review reuses current native rectangular clearance',async()=>{
 const {reviewAuthoredCeilingMaintenance:review,deliverAuthoredCeilingMaintenanceViews:deliverViews}=await import('../../dist/core/mep-layout/authored-ceiling-terminal.js');
 for(const i of [0,1]){
  const input=await build('clear'),equipment='TERMINAL-'+i,service='DUCT-'+i;
  input.terminals=input.terminals.filter(t=>t.equipmentId!==equipment);
  const out=await coordinateAuthoredCeilingTerminals(input),m=out.manifest,l=m.levels[i],locator=out.files.find(f=>f.name===m.reviewLocator.name);
  const expected={projectId:m.projectId,projectRevision:m.projectRevision,projectSHA256:m.projectSHA256,inputsSHA256:m.inputsSHA256,locatorSHA256:m.reviewLocator.sha256};
  const g=input.project.bim.elements.find(e=>e.id===service).geometry;
  const [x,y,z]=g.start.map((v,j)=>(v+g.end[j])/2);
  const base={expected,locator,project:input.project,selection:{levelId:l.levelId,issueId:'unbound-level-equipment',objectId:equipment},segments:[{segmentId:service,geometrySource:src,wrappingM:.02,wrappingSource:src}]};
  for(const [top,status] of [[z+.05,'bare-envelope-conflict'],[z-g.height/2,'bare-boundary-review'],[z-.3,'clear-for-declared-envelope']]){
   const raw={...base,zone:{id:'ACCESS-'+i,minLocalM:[x-.1,y-.1,top-.2],maxLocalM:[x+.1,y+.1,top],requiredClearanceM:.03,source:src}};
   const saved=JSON.stringify(raw),received=await review(raw),r=received.report;
   const issued=await deliverViews(raw);assert.deepEqual(issued.report,r);assert.equal(issued.viewIndex.reviewReportSHA256,received.files[0].sha256);assert.equal(issued.viewIndex.views.length,3);assert.ok(issued.viewIndex.views.every(v=>v.status===status&&v.hostId===equipment));for(const file of issued.files)assert.equal(file.sha256,await sha256(file.content));
   assert.equal(r.checks[0].status,status);assert.equal(r.checks[0].zone.hostId,equipment);assert.equal(r.selectedRectangularChecksClear,status==='clear-for-declared-envelope');assert.equal(r.completeAccessVerified,false);assert.equal(r.location.spaceId,null);assert.equal(r.engineeringApproved,false);assert.equal(r.readyForConstruction,false);
   assert.equal(received.files[0].sha256,await sha256(received.files[0].content));assert.equal(JSON.stringify(raw),saved);
   if(status==='clear-for-declared-envelope')assert.ok(Math.abs(r.checks[0].clearanceRelation.maxSignedProjectionGapM-.15)<1e-8);
   for(const [mutate,pattern] of [
    [v=>v.project.revision++,/native model/],
    [v=>v.locator.content+=' ',/digest mismatch/],
    [v=>v.segments=[],/explicit obstacle/],
    [v=>v.segments[0].segmentId='DUCT-'+(1-i),/same-level obstacle/],
    [v=>delete v.zone.source,/source/],
    [v=>v.zone.minLocalM=v.zone.maxLocalM,/invalid box extent/]
   ]){const bad=structuredClone(raw);mutate(bad);await assert.rejects(review(bad),pattern);}
  }
  const repeated=await coordinateAuthoredCeilingTerminals(input);assert.equal(repeated.manifest.knownSubtotal,m.knownSubtotal);assert.deepEqual(repeated.manifest.levels[1-i],m.levels[1-i]);
 }
});
