import test from 'node:test';
import {solvePairedTreePressure} from '../../dist/core/hvac/paired-tree-pressure.js';
function fixture(){
  const source='Public synthetic manufactured reference; no project data',pressurePa=80,edges=[],rooms=[],reference=[];
  const add=(id,side,massK)=>{edges.push({id,side,massK,minDryAirKgS:0,maxDryAirKgS:10,source});return id;};
  add('S-root','supply',1.2);add('R-root','return',1.8);
  for(let j=1;j<=3;j++){add('S-riser-'+j,'supply',.5+j*.2);add('R-riser-'+j,'return',.6+j*.15);}
  for(let f=0;f<4;f++)for(let j=0;j<11;j++){
    const i=f*11+j,m=.04+.0003*i,spaceId='F'+(f+1)+'-R'+(j+1);
    const supplyPath=['S-root',...Array.from({length:f},(_,k)=>'S-riser-'+(k+1))];
    const returnPath=['R-root',...Array.from({length:3-f},(_,k)=>'R-riser-'+(k+1))];
    rooms.push({spaceId,supplyPath,returnPath,minimumDryAirKgS:.02,source});reference.push(m);
  }
  const referenceFlows=new Map(edges.map(e=>[e.id,0]));
  for(let i=0;i<rooms.length;i++)for(const k of [...rooms[i].supplyPath,...rooms[i].returnPath])referenceFlows.set(k,referenceFlows.get(k)+reference[i]);
  for(let i=0;i<rooms.length;i++){
    const x=rooms[i],shared=[...x.supplyPath,...x.returnPath].reduce((s,k)=>s+edges.find(e=>e.id===k).massK*referenceFlows.get(k)**2,0);
    const terminalK=(pressurePa-shared)/reference[i]**2;
    x.supplyPath.push(add('S-terminal-'+i,'supply',terminalK*.55));
    x.returnPath.push(add('R-terminal-'+i,'return',terminalK*.45));
  }
  return {raw:{pressurePa,pressureSource:source,edges,rooms},reference};
}
function requireCheck(ok,message){if(!ok)throw new Error(message);}
function near(a,b,relative=1e-8){requireCheck(Math.abs(a-b)<=relative*Math.max(1,Math.abs(b)),'numeric comparison '+a+' vs '+b);}
function independent(raw,result){
  requireCheck(result.conserved,'not conserved: '+result.status);
  const byId=new Map(result.roomRows.map(x=>[x.spaceId,x.dryAirKgS]));
  const flow=new Map(raw.edges.map(e=>[e.id,0]));
  for(const x of raw.rooms)for(const k of [...x.supplyPath,...x.returnPath])flow.set(k,flow.get(k)+byId.get(x.spaceId));
  for(const e of result.edgeRows){near(e.dryAirKgS,flow.get(e.id));near(e.lossPa,e.massK*flow.get(e.id)**2);}
  const k=new Map(raw.edges.map(e=>[e.id,e.massK]));
  for(const x of raw.rooms){const loss=[...x.supplyPath,...x.returnPath].reduce((s,e)=>s+k.get(e)*flow.get(e)**2,0);near(loss,raw.pressurePa);}
  near(result.totalDryAirKgS,[...byId.values()].reduce((a,b)=>a+b,0));
}
function testManufactured(){
  const {raw,reference}=fixture(),result=solvePairedTreePressure(raw);
  requireCheck(result.status==='pass-given-inputs','manufactured result');independent(raw,result);
  for(let i=0;i<reference.length;i++)near(result.roomRows[i].dryAirKgS,reference[i],1e-10);
  const total=reference.reduce((a,b)=>a+b,0);near(result.equivalentMassK,80/total**2,1e-9);
  return {raw,result,maxMassError:Math.max(...result.roomRows.map((x,i)=>Math.abs(x.dryAirKgS-reference[i])))};
}
function testRevision(){
  const {raw}=fixture(),before=solvePairedTreePressure(raw);
  raw.pressurePa*=4;const scaled=solvePairedTreePressure(raw);independent(raw,scaled);
  for(let i=0;i<before.roomRows.length;i++)near(scaled.roomRows[i].dryAirKgS,2*before.roomRows[i].dryAirKgS);
  near(scaled.equivalentMassK,before.equivalentMassK);
  raw.edges.find(e=>e.id==='S-riser-2').massK*=10;
  const changed=solvePairedTreePressure(raw);independent(raw,changed);
  requireCheck(changed.totalDryAirKgS<scaled.totalDryAirKgS,'resistance increase should reduce total mass');
  return {before:before.totalDryAirKgS,scaled:scaled.totalDryAirKgS,changed:changed.totalDryAirKgS,changedResidual:changed.maxPressureResidualPa};
}
function testNegatives(){
  const failures=[
    x=>x.rooms[1].supplyPath.push(x.rooms[0].supplyPath.at(-1)),
    x=>x.rooms[0].returnPath[0]='S-root',
    x=>x.rooms[0].supplyPath[0]='missing',
    x=>x.edges[0].source='',
    x=>x.rooms[0].minimumDryAirKgS=-1,
    x=>x.rooms[22].supplyPath.splice(1,0,'S-riser-3'),
    x=>x.edges.find(e=>e.id==='R-terminal-0').massK=0
  ];
  for(const mutate of failures){const {raw}=fixture();mutate(raw);let refused=false;try{solvePairedTreePressure(raw);}catch(e){refused=e instanceof TypeError||e instanceof RangeError;}requireCheck(refused,'invalid topology or data accepted');}
  const {raw}=fixture();raw.edges[0].maxDryAirKgS=.01;
  const limited=solvePairedTreePressure(raw);requireCheck(limited.conserved&&limited.status==='requires-correction','coefficient bound not reported');
  raw.edges[0].maxDryAirKgS=10;raw.rooms[0].minimumDryAirKgS=1;
  const unmet=solvePairedTreePressure(raw);requireCheck(unmet.status==='requires-correction'&&!unmet.roomRows[0].servicePassed,'room service failure hidden');
  return {rejected:failures.length,correctionCases:2};
}
test('paired tree: independently manufactured four-floor 44-room exact solution',testManufactured);
test('paired tree: pressure scaling and revised shared resistance',testRevision);
test('paired tree: invalid topology, missing source and range/service refusal',testNegatives);
