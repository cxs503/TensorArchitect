/** WP-011. Geometry at common, reviewed frame nodes. Nominal longitudinal
 * bar references only. No bar is extended and no splice is inferred. */
import {canonicalJSON,checkJSON,csv,hashJSON,id,rows,sha256,unique,utf8} from '../production-data.js';
import {checkRcStraightBond} from './rc-straight-bond.js';
import {exportProductionSheetDXF} from '../production-drawings.js';
import {segmentSegmentDistance} from '../mep-layout/pipe-clearance.js';

const tolMm=1e-5, directionTol=1e-10;
const fail=message=>{throw new RangeError(message);};
const scale=(p,k)=>p.map(x=>x*k);
const sub=(p,q)=>p.map((x,i)=>x-q[i]);
const dot=(p,q)=>p.reduce((s,x,i)=>s+x*q[i],0);
const norm=p=>Math.hypot(...p);
const xyz=p=>Array.isArray(p)&&p.length===3&&p.every(Number.isFinite);
const near=(p,q)=>xyz(p)&&xyz(q)&&norm(sub(p,q))<=tolMm;
const mm=x=>Math.round(x*1e6)/1e6;
const noRelease={anchorageVerified:false,continuityVerified:false,quantityRelease:false,
  regulatoryComplianceChecked:false,engineeringApproved:false,readyForConstruction:false};

function endpoint(m,end,node,other,g){
  const delta=sub(other,node),length=norm(delta);
  if(length<1)fail('Degenerate shared member');
  const direction=scale(delta,1/length);
  const common={memberId:m.id,objectId:m.objectId,end,direction};
  if(!g)return {...common,bars:null};
  const from=end==='from';
  if(g.units!=='mm'||g.hostId!==m.objectId||!near(from?g.originMm:g.endMm,node)||
     !near(from?g.endMm:g.originMm,other)||g.readyForConstruction!==false||g.engineeringApproved!==false)
    fail('Stale shared joint host '+m.id);
  const bars=rows(g.solids,'longitudinal bars',128).map(b=>{
    const pointMm=from?b.startMm:b.endMm,farMm=from?b.endMm:b.startMm;
    if(!xyz(pointMm)||!xyz(farMm)||!Number.isFinite(b.diameterMm)||b.diameterMm<1||b.diameterMm>100)
      fail('Invalid joint bar geometry');
    const setbackMm=dot(sub(pointMm,node),direction),span=sub(farMm,pointMm),run=dot(span,direction);
    if(setbackMm< -tolMm||run<.001||run+setbackMm>length+tolMm||
       !near(span,scale(direction,run))||Math.abs(setbackMm-(from?g.startCoverMm:g.endCoverMm))>tolMm)
      fail('Joint bar axis, extent or setback differs from host');
    return {barId:id(b.id),pointMm,farMm,diameterMm:b.diameterMm,setbackMm:mm(setbackMm)};
  });
  if(!bars.length)fail('Empty reviewed bar set');
  unique(bars.map(v=>v.barId),'joint bar ids');
  return {...common,bars};
}

// For opposing parallel runs the ends are flat disks. Their separation is
// exact for coaxial host directions. Else use finite segment distance minus
// radii, a conservative lower bound near a flat end. A negative bound alone
// does not establish overlap of the actual fabricated steel.
function comparePair(a,b,budget){
  const opposed=norm(sub(a.direction,scale(b.direction,-1)))<=directionTol;
  const base={memberA:a.memberId,objectA:a.objectId,memberB:b.memberId,objectB:b.objectId,opposed,
    alignedBars:null,minGapMm:null,clashCandidates:null};
  if(!a.bars||!b.bars)return {...base,status:'missing-geometry'};
  if(a.bars.length*b.bars.length>budget.left)return {...base,status:'comparison-limit'};
  budget.left-=a.bars.length*b.bars.length;
  const aligned=[],risks=[];
  let closest=null,diameterChanges=0;
  for(const x of a.bars)for(const y of b.bars){
    const ids={barA:x.barId,barB:y.barId},r=(x.diameterMm+y.diameterMm)/2;
    let witness;
    if(opposed){
      const diff=sub(x.pointMm,y.pointMm),axial=dot(a.direction,diff);
      const lateral=norm(sub(diff,scale(a.direction,axial)));
      const gap=Math.hypot(Math.max(0,axial),Math.max(0,lateral-r));
      witness={...ids,gapMm:mm(gap),lateralMm:mm(lateral),axialMm:mm(axial),aMm:x.pointMm,bMm:y.pointMm};
      if(lateral<=tolMm){
        const sameDiameter=Math.abs(x.diameterMm-y.diameterMm)<=tolMm;
        aligned.push({...ids,sameDiameter,axialMm:mm(axial)});
        if(!sameDiameter)diameterChanges++;
      }
    }else{
      const v=segmentSegmentDistance(...[x.pointMm,x.farMm,y.pointMm,y.farMm].map(p=>scale(p,.001)));
      witness={...ids,gapMm:mm(v.distanceM*1000-r),
        aMm:scale(v.aPointM,1000).map(mm),bMm:scale(v.bPointM,1000).map(mm)};
    }
    if(!closest||witness.gapMm<closest.gapMm)closest=witness;
    if(witness.gapMm<=tolMm)risks.push(witness);
  }
  const allAligned=opposed&&aligned.length===a.bars.length&&aligned.length===b.bars.length&&
    new Set(aligned.map(p=>p.barA)).size===aligned.length&&new Set(aligned.map(p=>p.barB)).size===aligned.length;
  const status=opposed?(!allAligned?'offset-or-unmatched':diameterChanges?'diameter-change':'aligned-unverified'):
    (risks.length?'envelope-review':'separated-envelopes');
  return {...base,status,method:opposed?'parallel-end-disks':'finite-capsule-bound',
    alignedBars:opposed?aligned.length:null,minGapMm:closest.gapMm,clashCandidates:risks.length,
    closest,risks,...(opposed?{aligned,diameterChanges}:{})};
}

/** Pure geometry on actual straight-bar solids. Missing entries stay unknown.
 * Project integration requires the verified package adapter below. */
export function inspectSharedJoints(frame,byMember){
  if(frame.units?.length!=='m')fail('Metric frame required');
  const vertices=rows(frame.nodes,'nodes',4096),members=rows(frame.members,'members',4096);
  unique(vertices.map(v=>id(v.id)),'joint node ids');
  unique(members.map(m=>id(m.id)),'joint member ids');
  unique(members.map(m=>id(m.objectId)),'joint object ids');
  const nodes=new Map(vertices.map(v=>{
    if(!xyz(v.position))fail('Invalid joint position');
    return [v.id,{nodeId:v.id,positionMm:scale(v.position,1000),ends:[]}];
  }));
  const unknown=new Set(byMember.keys());
  for(const m of members){
    unknown.delete(m.id);
    const a=nodes.get(m.from),b=nodes.get(m.to);
    if(!a||!b||a===b)fail('Missing or repeated joint node');
    a.ends.push(endpoint(m,'from',a.positionMm,b.positionMm,byMember.get(m.id)));
    b.ends.push(endpoint(m,'to',b.positionMm,a.positionMm,byMember.get(m.id)));
  }
  if(unknown.size)fail('Unknown joint cage host');
  const joints=[...nodes.values()].filter(j=>j.ends.length>1);
  const budget={left:100000};
  let count=0;
  for(const [i,j] of joints.entries()){
    const pairs=[];
    count+=j.ends.length*(j.ends.length-1)/2;
    if(count>12000)fail('Shared joint pair budget exceeded');
    for(const [k,b] of j.ends.entries())for(let n=0;n<k;n++)pairs.push(comparePair(j.ends[n],b,budget));
    const missing=j.ends.filter(e=>!e.bars).map(e=>e.memberId);
    Object.assign(j,{pairs,missing,openEnds:j.ends.reduce((s,e)=>s+(e.bars?.length??0),0),
      drawing:j.ends.some(e=>e.bars)?'joints/joint-'+String(i+1).padStart(4,'0')+'.dxf':null});
  }
  return joints;
}

// Orthogonal centreline views in world axes. Each actual bar is cropped
// independently, so gaps between adjacent members remain visible.
export function drawJointReference(joint,reviewSHA256){
  const origin=joint.positionMm,primitives=[];
  const line=(a,b,layer='GEOMETRY')=>primitives.push({type:'line',a,b,layer});
  const note=(value,at,size)=>primitives.push({type:'text',value,at,size,layer:'NOTE'});
  const ends=joint.ends.flatMap(e=>e.bars??[]);
  if(!ends.length||!(/^[0-9a-f]{64}$/).test(reviewSHA256))fail('Joint geometry and reference digest required');
  const R=Math.max(250,...ends.map(b=>1.5*(norm(sub(b.pointMm,origin))+b.diameterMm)));
  const size=R/32;
  note('JOINT '+joint.nodeId,[-R,1.46*R],size*1.4);
  note('BINDING SHA256 '+reviewSHA256,[-R,1.35*R],size);
  note('REFERENCE ONLY / NOT FOR CONSTRUCTION / ANCHORAGE AND SPLICES UNVERIFIED',[-R,1.24*R],size);
  note('XYZ mm '+origin.map(mm).join(' ')+' / CROPPED 1:1 / COLUMN AND BEAM BAR AXES',[-R,1.13*R],size);
  for(const [i,[x,y,label]] of [[0,1,'XY'],[0,2,'XZ'],[1,2,'YZ']].entries()){
    const cx=i*2.4*R;
    const view=p=>[cx+p[x]-origin[x],p[y]-origin[y]];
    line([cx-R,0],[cx+R,0],'SYSTEM');line([cx,-R],[cx,R],'SYSTEM');
    note(label+' / mm',[cx-R,1.03*R],size);
    for(const b of ends){
      const a=view(b.pointMm),z=view(b.farMm),d=sub(z,a);
      if(norm(d)<=tolMm){
        primitives.push({type:'circle',center:a,radius:b.diameterMm/2,layer:'GEOMETRY'});
      }else{
        const t=Math.min(1,...d.map((v,k)=>v?((k?0:cx)+Math.sign(v)*R-a[k])/v:1));
        line(a,[a[0]+t*d[0],a[1]+t*d[1]]);
      }
    }
    for(const pair of joint.pairs){
      for(const risk of pair.risks??[]){
        const middle=risk.aMm.map((x,k)=>(x+risk.bMm[k])/2),pt=view(middle);
        if(Math.abs(pt[0]-cx)<=R&&Math.abs(pt[1])<=R)
          primitives.push({type:'circle',center:pt,radius:size,layer:'NOTE'});
      }
    }
  }
  note('NOTE RINGS = ENVELOPE / CONTACT REVIEW, SEE pairs.csv / MISSING '+joint.missing.length,[-R,-1.13*R],size);
  joint.ends.forEach((end,i)=>note(end.memberId+' / '+end.objectId+' / '+end.end+' / '+
    (end.bars?end.bars.length+' OPEN ENDS':'NO GEOMETRY'),[-R,-R*(1.25+i*.09)],size));
  return exportProductionSheetDXF({primitives});
}

/** Reproduce the existing hoop source digest from the actual calculation payload.
 * A syntactically valid digest or rehashed file manifest alone is not enough. */
export async function verifyJointActionBinding(calc){
  const binding=calc?.binding,ctx=calc?.actionContext,screen=calc?.hoopScreen;
  const digest=v=>typeof v==='string'&&/^[0-9a-f]{64}$/.test(v);
  const axes=['+y','-y','+z','-z'];
  if(!binding||typeof binding.memberId!=='string'||!binding.memberId||
     typeof binding.objectId!=='string'||!binding.objectId||!digest(binding.actionSHA256)||
     !digest(ctx?.replaySHA256)||!axes.includes(ctx?.sectionAxes?.x)||!axes.includes(ctx?.sectionAxes?.y)||
     ctx.sectionAxes.x[1]===ctx.sectionAxes.y[1]||!Array.isArray(calc.actions)||!calc.actions.length||
     screen?.hostId!==binding.objectId||screen?.sourceActionSHA256!==binding.actionSHA256)
    fail('Missing or mismatched joint action provenance; regenerate reviewed cage package');
  const actual=await hashJSON({replaySHA256:ctx.replaySHA256,memberId:binding.memberId,
    actions:calc.actions,sectionAxes:ctx.sectionAxes});
  if(actual!==binding.actionSHA256)fail('Joint signed action content differs from reviewed hoop digest');
  return actual;
}

const jointForceKeys=['N','Vy','Vz','T','My','Mz'];
/** Preserve simultaneous signed local end actions; never infer a splice or
 * convert an equilibrium witness into a capacity/anchorage approval. */
export function jointEndActionRows(frame,joints,calculations){
  const nodeMap=new Map(frame.nodes.map(n=>[n.id,n.position]));
  const members=new Map(frame.members.map(m=>[m.id,m]));
  const byMember=new Map();let caseRoster=null;
  for(const [memberId,calc] of calculations){
    const m=members.get(memberId),a=nodeMap.get(m?.from),b=nodeMap.get(m?.to);
    if(!m||!xyz(a)||!xyz(b)||calc.binding?.memberId!==memberId||calc.binding?.objectId!==m.objectId)
      fail('Joint calculation host mismatch');
    const length=norm(sub(b,a)),stations=new Map();
    if(!Array.isArray(calc.actions)||!calc.actions.length||calc.actions.length>512)
      fail('Missing or excessive joint actions');
    for(const action of calc.actions){
      const {caseId,station,xM,frameActionsSI,caseModelSHA256,sectionalCheck}=action;
      if(typeof caseId!=='string'||!caseId.trim()||!['end-i','end-j'].includes(station)||
        !Number.isFinite(xM)||Math.abs(xM-(station==='end-i'?0:length))>1e-8||
        !/^[0-9a-f]{64}$/.test(caseModelSHA256??'')||
        !jointForceKeys.every(k=>Number.isFinite(frameActionsSI?.[k]))||
        typeof sectionalCheck?.converged!=='boolean')
        fail('Invalid joint action station or signed force vector');
      if(!stations.has(caseId))stations.set(caseId,new Map());
      const ends=stations.get(caseId);
      if(ends.has(station))fail('Duplicate joint action station');
      ends.set(station,action);
    }
    for(const ends of stations.values())
      if(ends.size!==2||ends.get('end-i').caseModelSHA256!==ends.get('end-j').caseModelSHA256)
        fail('Incomplete or mixed joint action case');
    const roster=[...stations].map(([c,e])=>[c,e.get('end-i').caseModelSHA256]).sort((a,b)=>a[0].localeCompare(b[0]));
    if(caseRoster&&JSON.stringify(roster)!==JSON.stringify(caseRoster))
      fail('Inconsistent joint action case roster');
    caseRoster=roster;byMember.set(memberId,stations);
  }
  const output=[];
  for(const j of joints)for(const e of j.ends){
    const m=members.get(e.memberId);
    if(!m||m.objectId!==e.objectId||!['from','to'].includes(e.end)||m[e.end]!==j.nodeId)
      fail('Joint action endpoint mismatch');
    const common={nodeId:j.nodeId,memberId:e.memberId,objectId:e.objectId,end:e.end};
    const cases=byMember.get(e.memberId);
    if(!e.bars||!cases){
      output.push({...common,status:e.bars?'missing-calculation':'missing-geometry',caseId:null});
      continue;
    }
    for(const [caseId,ends] of cases){
      const a=ends.get(e.end==='from'?'end-i':'end-j');
      output.push({...common,status:'signed-end-action-reference',caseId,caseModelSHA256:a.caseModelSHA256,
        station:a.station,xM:a.xM,frameActionsSI:Object.fromEntries(jointForceKeys.map(k=>[k,a.frameActionsSI[k]])),
        equilibriumWitness:a.sectionalCheck.converged,bindingSHA256:calculations.get(e.memberId).bindingSHA256,
        actionSHA256:calculations.get(e.memberId).binding.actionSHA256});
    }
  }
  return output;
}

/** Map an admissible section strain witness to the actual nominal bar disk.
 * Compression is positive. This is demand triage only, not bond, stress,
 * anchorage length, circular-fiber equilibrium or construction approval. */
export function jointBarStrainRows(joints,endActions,geometry,calculations){
  const jointMap=new Map(joints.map(j=>[j.nodeId,j])),out=[];
  const push=row=>{if(out.length>=65536)fail('Joint bar strain row budget exceeded');out.push(row);};
  for(const row of endActions){
    const j=jointMap.get(row.nodeId),end=j?.ends.find(e=>e.memberId===row.memberId&&e.end===row.end);
    if(!end||end.objectId!==row.objectId)fail('Joint bar strain endpoint mismatch');
    const base={nodeId:row.nodeId,memberId:row.memberId,objectId:row.objectId,end:row.end,
      caseId:row.caseId,station:row.station??null,caseModelSHA256:row.caseModelSHA256??null,
      bindingSHA256:row.bindingSHA256??null,actionSHA256:row.actionSHA256??null};
    if(!end.bars||row.status!=='signed-end-action-reference'){
      for(const bar of end.bars??[null])push({...base,barId:bar?.barId??null,status:row.status});
      continue;
    }
    const calc=calculations.get(row.memberId),g=geometry.get(row.memberId);
    const action=calc?.actions.find(a=>a.caseId===row.caseId&&a.station===row.station);
    if(!action||action.caseModelSHA256!==row.caseModelSHA256||!g||g.hostId!==row.objectId||
       action.sectionalCheck?.converged!==row.equilibriumWitness)
      fail('Stale joint bar strain case or geometry');
    const actualBars=new Map(g.solids.map(b=>[b.id,b]));
    if(actualBars.size!==g.solids.length||actualBars.size!==end.bars.length)
      fail('Joint strain bar coverage mismatch');
    if(!row.equilibriumWitness){
      for(const bar of end.bars)push({...base,barId:bar.barId,status:'section-equilibrium-not-demonstrated'});
      continue;
    }
    const strain=action.sectionalCheck.witness?.strain,local=action.localAxes,section=calc.actionContext?.sectionAxes;
    const axes=['+y','-y','+z','-z'];
    if(!strain||!['center','gradientXPerMm','gradientYPerMm'].every(k=>Number.isFinite(strain[k]))||
       !Array.isArray(local)||local.length!==3||!local.every(xyz)||
       !axes.includes(section?.x)||!axes.includes(section?.y)||section.x[1]===section.y[1]||
       !['x','y','z'].every(k=>xyz(g.axes?.[k]))||!xyz(j.positionMm)||!xyz(end.direction))
      fail('Missing admissible strain witness or explicit section axes');
    const axis=s=>scale(local[s[1]==='y'?1:2],s[0]==='+'?1:-1);
    const vectorNear=(a,b)=>norm(sub(a,b))<=directionTol;
    if(local.some(a=>Math.abs(norm(a)-1)>directionTol)||
       Math.abs(dot(local[0],local[1]))>directionTol||Math.abs(dot(local[0],local[2]))>directionTol||
       Math.abs(dot(local[1],local[2]))>directionTol||
       !vectorNear(g.axes.x,axis(section.x))||!vectorNear(g.axes.y,axis(section.y))||
       !vectorNear(g.axes.z,local[0])||!vectorNear(end.direction,scale(local[0],end.end==='from'?1:-1)))
      fail('Joint strain axes differ from solved member and bar geometry');
    const gradient=Math.hypot(strain.gradientXPerMm,strain.gradientYPerMm);
    for(const bar of end.bars){
      const solid=actualBars.get(bar.barId);
      if(!solid||!xyz(bar.pointMm)||!Number.isFinite(bar.diameterMm)||bar.diameterMm<=0||
         !Number.isFinite(solid.xMm)||!Number.isFinite(solid.yMm)||
         solid.diameterMm!==bar.diameterMm)fail('Missing joint bar disk geometry');
      const offset=sub(bar.pointMm,j.positionMm),x=dot(offset,g.axes.x),y=dot(offset,g.axes.y);
      if(Math.abs(x-solid.xMm)>tolMm||Math.abs(y-solid.yMm)>tolMm)
        fail('Joint bar disk centroid differs from mapped section');
      const center=strain.center+strain.gradientXPerMm*x+strain.gradientYPerMm*y;
      const radius=bar.diameterMm/2,amplitude=radius*gradient,minimum=center-amplitude,maximum=center+amplitude;
      if(![center,minimum,maximum].every(Number.isFinite))fail('Nonfinite joint bar strain');
      push({...base,barId:bar.barId,status:'nominal-bar-strain-reference',diameterMm:bar.diameterMm,
        sectionXMm:x,sectionYMm:y,centroidStrain:center,minStrain:minimum,maxStrain:maximum,
        tensionPossible:minimum<0,compressionPossible:maximum>0});
    }
  }
  return out;
}

/** Nominal disk stress at the solved section, not actual bond force at a setback tip. */
// Integrate the positive part of a bounded affine stress on a unit disk.
// The normalized strip weight is 2 sqrt(1-x*x)/pi, -1 <= x <= 1.
function positiveDiskStress(center,amplitude,fy){
  if(amplitude===0)return Math.max(0,Math.min(fy,center));
  const clamp=x=>Math.max(-1,Math.min(1,x));
  const root=x=>Math.sqrt(Math.max(0,1-x*x));
  const cdf=x=>(Math.asin(x)+x*root(x))/Math.PI+.5;
  const moment=x=>-2*root(x)**3/(3*Math.PI);
  const a=clamp(-center/amplitude),b=clamp((fy-center)/amplitude);
  const mass=Math.max(0,cdf(b)-cdf(a));
  const linear=Math.max(0,Math.min(fy*mass,center*mass+amplitude*(moment(b)-moment(a))));
  return Math.max(0,Math.min(fy,linear+fy*(1-cdf(b))));
}

export function jointBarStressRows(strains,calculations){
  const out=[];
  for(const row of strains){
    const {nodeId,memberId,objectId,end,caseId,station,caseModelSHA256,bindingSHA256,actionSHA256,barId}=row;
    const base={nodeId,memberId,objectId,end,caseId,station,caseModelSHA256,bindingSHA256,actionSHA256,barId};
    if(row.status!=='nominal-bar-strain-reference'){out.push({...base,status:row.status});continue;}
    const calc=calculations.get(memberId),s=calc?.section?.steel,eu=calc?.section?.concrete?.ultimateStrain;
    if(calc?.binding?.memberId!==memberId||calc.binding.objectId!==objectId||
       calc.bindingSHA256!==bindingSHA256||calc.binding.actionSHA256!==actionSHA256||
       !/^[0-9a-f]{64}$/.test(calc.binding.sectionSHA256??'')||!s||
       typeof s.source!=='string'||!s.source.trim()||s.source.length>4000||
       !Number.isFinite(s.yieldMPa)||s.yieldMPa<10||s.yieldMPa>2000||
       !Number.isFinite(s.modulusMPa)||s.modulusMPa<10000||s.modulusMPa>400000||
       !Number.isFinite(eu)||eu<=0||!Number.isFinite(s.ultimateStrain)||
       s.ultimateStrain<Math.max(eu,s.yieldMPa/s.modulusMPa)||s.ultimateStrain>.2)
      fail('Missing or inconsistent reviewed joint steel material');
    const lo=row.minStrain,hi=row.maxStrain,ec=row.centroidStrain,d=row.diameterMm;
    if(![lo,hi,ec,d].every(Number.isFinite)||lo>ec||ec>hi||d<=0||d>100||
       Math.abs(ec-(lo/2+hi/2))>1e-12)
      fail('Invalid joint bar strain interval');
    const material={sectionSHA256:calc.binding.sectionSHA256,steelSource:s.source,
      yieldMPa:s.yieldMPa,modulusMPa:s.modulusMPa,ultimateStrain:s.ultimateStrain};
    if(Math.max(Math.abs(lo),Math.abs(hi))>s.ultimateStrain+1e-12){
      out.push({...base,...material,status:'physical-bar-strain-limit-exceeded'});continue;
    }
    const stress=e=>Math.max(-s.yieldMPa,Math.min(s.yieldMPa,s.modulusMPa*e));
    const low=stress(lo),high=stress(hi),center=stress(ec),area=Math.PI*d*d/4;
    const ey=s.yieldMPa/s.modulusMPa;
    const affineOrConstant=(lo>=-ey&&hi<=ey)||hi<=-ey||lo>=ey;
    const amplitude=s.modulusMPa*(hi/2-lo/2),offset=s.modulusMPa*ec;
    const compression=area*positiveDiskStress(offset,amplitude,s.yieldMPa);
    const tension=area*positiveDiskStress(-offset,amplitude,s.yieldMPa);
    const resultant=affineOrConstant?area*center:compression-tension;
    out.push({...base,...material,status:'nominal-bar-stress-reference',diameterMm:d,areaMm2:area,
      minStressMPa:low,maxStressMPa:high,centroidStressMPa:center,
      minAxialForceBoundN:area*low,maxAxialForceBoundN:area*high,
      exactAxialForceN:resultant,
      compressionResultantN:compression,tensionResultantN:tension,
      forceMethod:affineOrConstant?'affine-or-constant-disk-integral':'piecewise-analytic-disk-integral',
      anchorageVerified:false});
  }
  return out;
}

function schedules(joints,hash){
  const pairs=[['combinationResultSHA256','nodeId','memberA','objectA','memberB','objectB','status','opposed','alignedBars','minGapMm','clashCandidates']];
  const bars=[['combinationResultSHA256','nodeId','memberId','objectId','end','barId','diameterMm','xMm','yMm','zMm','setbackMm','anchorageVerified']];
  for(const j of joints){
    for(const p of j.pairs)pairs.push([hash,j.nodeId,p.memberA,p.objectA,p.memberB,p.objectB,p.status,p.opposed,p.alignedBars,p.minGapMm,p.clashCandidates]);
    for(const e of j.ends)for(const b of e.bars??[])bars.push([hash,j.nodeId,e.memberId,e.objectId,e.end,b.barId,b.diameterMm,...b.pointMm,b.setbackMm,false]);
  }
  return {'joints/pairs.csv':csv(pairs),'joints/bars.csv':csv(bars)};
}

/** Match the package's declared files and member geometry before generating
 * any joint reference. A missing cage is not inferred; partial RC coverage
 * stays partial. Valid package output is unchanged. */
export function indexSharedJointPackage(frame,pkg){
  const index=(list,label)=>{
    if(!Array.isArray(list))fail('Missing '+label);
    const out=new Map();
    for(const v of list){
      if(typeof v?.name!=='string'||!v.name||out.has(v.name))fail('Invalid or duplicate '+label+' path');
      out.set(v.name,v);
    }
    return out;
  };
  const filesByName=index(pkg.files,'cage file'),manifestFiles=index(pkg.manifest?.files,'cage manifest');
  if(filesByName.size!==manifestFiles.size||[...filesByName.keys()].some(n=>!manifestFiles.has(n)))
    fail('Joint package file coverage mismatch');
  const members=new Map(frame.members.map(m=>[m.id,m.objectId]));
  if(members.size!==frame.members.length)fail('Duplicate joint frame member');
  if(!Array.isArray(pkg.report?.coverage))fail('Missing cage member coverage');
  const claimed=new Set(),geometryRows=[];
  for(const c of pkg.report.coverage){
    if(!members.has(c.memberId)||members.get(c.memberId)!==c.objectId||!members.delete(c.memberId))
      fail('Unmatched cage member at joint');
    if(!Array.isArray(c.fileNames))fail('Missing cage member file list');
    if(c.status!=='nominal-cage-reference'){
      if(c.fileNames.length)fail('Blocked cage member declares files');
      continue;
    }
    for(const name of c.fileNames){
      if(typeof name!=='string'||claimed.has(name)||!filesByName.has(name))
        fail('Unknown or reused cage member file');
      claimed.add(name);
    }
    const names=c.fileNames.filter(n=>n.endsWith('/geometry.json'));
    if(names.length!==1)fail('Expected one joint geometry file per cage');
    const name=names[0];
    const match=/^(members\/[^/]+\/)geometry\.json$/.exec(name);
    if(!match)fail('Invalid joint member geometry directory');
    const expected=['geometry.json','calculation.json','schedule.csv','section.dxf','elevation.dxf'].map(n=>match[1]+n);
    if(c.fileNames.length!==expected.length||expected.some(n=>!c.fileNames.includes(n)))
      fail('Incomplete or mixed joint member file group');
    geometryRows.push({memberId:c.memberId,file:filesByName.get(name),sha256:manifestFiles.get(name).sha256});
  }
  for(const name of filesByName.keys())if(name.startsWith('members/')&&!claimed.has(name))
    fail('Orphan joint member file');
  return geometryRows;
}

/** Input must come from the current solver and verifyReviewedCagePackage.
 * Recheck source, coverage and geometry file identity at the handoff. */
export async function buildSharedJointReview({frame,pkg}){
  const {report:r,manifest,manifestSHA256}=pkg;
  if(frame.sourceModelHash!==r.projectSHA256||frame.sourceRevision!==r.sourceRevision||
     await hashJSON(manifest)!==manifestSHA256||await hashJSON(r)!==manifest.reportSHA256)
    fail('Shared joint reference is stale');
  const geometry=new Map(),calculations=new Map();
  const fileMap=new Map(pkg.files.map(f=>[f.name,f])),manifestMap=new Map(manifest.files.map(f=>[f.name,f]));
  const coverageMap=new Map(r.coverage.map(c=>[c.memberId,c]));
  for(const {memberId,file,sha256:expectedSHA256} of indexSharedJointPackage(frame,pkg)){
    if(await sha256(file.content)!==expectedSHA256)fail('Stale joint geometry file');
    const record=JSON.parse(file.content),name=file.name.replace(/geometry\.json$/,'calculation.json');
    const cf=fileMap.get(name),entry=manifestMap.get(name);
    if(!cf||!entry||await sha256(cf.content)!==entry.sha256)fail('Stale joint calculation file');
    const calc=JSON.parse(cf.content),binding=calc.binding,c=coverageMap.get(memberId);
    if(!binding||binding.memberId!==memberId||binding.objectId!==c.objectId||
       binding.sectionSHA256!==c.sectionSHA256||binding.hoopReceiptSHA256!==r.hoopReceiptSHA256||
       binding.geometrySHA256!==await hashJSON(record)||await hashJSON(binding)!==calc.bindingSHA256||
       calc.bindingSHA256!==c.bindingSHA256||!/^[0-9a-f]{64}$/.test(binding.actionSHA256??''))
      fail('Stale joint calculation binding');
    if(!calc.section||await hashJSON(calc.section)!==binding.sectionSHA256)fail('Stale or missing reviewed joint section');
    await verifyJointActionBinding(calc);
    geometry.set(memberId,record.longitudinal);calculations.set(memberId,calc);
  }
  const joints=inspectSharedJoints(frame,geometry),endActions=jointEndActionRows(frame,joints,calculations);
  const barStrainReferences=jointBarStrainRows(joints,endActions,geometry,calculations);
  const barStressReferences=jointBarStressRows(barStrainReferences,calculations);
  const report={format:'tensorarchitect-shared-joint-reference',schemaVersion:1,
    projectSHA256:r.projectSHA256,sourceRevision:r.sourceRevision,combinationResultSHA256:r.combinationResultSHA256,
    cageManifestSHA256:manifestSHA256,units:'mm',toleranceMm:tolMm,directionTolerance:directionTol,joints,endActions,barStrainReferences,barStressReferences,...noRelease,
    limitations:['只核对同一已审节点相邻构件的名义直纵筋，未建模的锚固、搭接、弯钩、箍筋交会及实体传力未验证。',
      '反向平行杆按平端圆盘间距，其他杆按有限线段胶囊包络下界。接触或交会仅作几何复核提示。',
      '缺项及超出比较预算的构件对没有净距结论。纵筋轴线对齐不证明连接成立。',
      '节点端内力仅为同工况有符号局部截面作用参考；不表示节点平衡、钢筋锚固或搭接承载力。',
      '名义圆筋盘面应变范围从已收敛的等面积截面平截面应变见证与实际几何计算，压正拉负；不表示实际圆筋截面平衡、粘结或锚固长度。',
      '逐根名义钢筋应力采用同版截面明确材料的弹性理想塑性关系；按圆盘条带解析积分计算有符号轴力、拉压分量及应力极值力界（浮点精度）；拉压分量不等同于退让端实际粘结需求。不是退让端实际粘结力或连接承载力。']};
  const reviewSHA256=await hashJSON(report),pairs=joints.flatMap(j=>j.pairs);
  const drawings=joints.filter(j=>j.drawing).map(j=>({nodeId:j.nodeId,path:j.drawing}));
  const summary={joints:joints.length,memberPairs:pairs.length,opposedPairs:pairs.filter(p=>p.opposed).length,
    alignedPairs:pairs.filter(p=>p.status==='aligned-unverified').length,
    offsetPairs:pairs.filter(p=>p.status==='offset-or-unmatched').length,
    diameterChangePairs:pairs.filter(p=>p.status==='diameter-change').length,
    limitedPairs:pairs.filter(p=>p.status==='comparison-limit').length,
    missingJoints:joints.filter(j=>j.missing.length).length,
    openEnds:joints.reduce((s,j)=>s+j.openEnds,0),clashCandidates:pairs.reduce((s,p)=>s+(p.clashCandidates??0),0),
    drawings,referenceDXF:drawings.length,reviewSHA256,...noRelease};
  const actionCSV=csv([['sourceRevision','combinationResultSHA256','nodeId','memberId','objectId','end','status','caseId','caseModelSHA256','station','xM','N_N','Vy_N','Vz_N','T_Nm','My_Nm','Mz_Nm','equilibriumWitness','bindingSHA256','actionSHA256'],
    ...endActions.map(a=>[r.sourceRevision,r.combinationResultSHA256,a.nodeId,a.memberId,a.objectId,a.end,a.status,a.caseId,a.caseModelSHA256,a.station,a.xM,...jointForceKeys.map(k=>a.frameActionsSI?.[k]),a.equilibriumWitness,a.bindingSHA256,a.actionSHA256])]);
  const files={'joints/review.json':JSON.stringify(report)+'\n',...schedules(joints,r.combinationResultSHA256),'joints/end-actions.csv':actionCSV};
  let bytes=Object.values(files).reduce((s,v)=>s+utf8.encode(v).length,0);
  if(bytes>32*1024*1024)fail('Joint references exceed 32 MiB');
  for(const j of joints)if(j.drawing){
    const dxf=drawJointReference(j,reviewSHA256);
    bytes+=utf8.encode(dxf).length;
    if(bytes>32*1024*1024)fail('Joint references exceed 32 MiB');
    files[j.drawing]=dxf;
  }
  return {summary,files};
}

/** Follow-on callable for an explicitly reviewed physical straight anchorage.
 * Stations are mm along the actual bar, from its joint-side point toward farMm.
 * Section reference force is not presumed to act at the setback bar end.
 * Caller must retain the request and exact report for replay; no automatic approval. */
export async function reviewExplicitStraightAnchorage(args){
  return reviewExplicitStraightAnchorageInternal(args,false);
}
// Only the receipt builder can use its already validated private report snapshot.
async function reviewExplicitStraightAnchorageInternal({report,reviewSHA256,request},verified){
  if(!verified&&report!=null){checkJSON(report,{maxBytes:32*1024*1024});report=structuredClone(report);}
  if(request!=null){checkJSON(request);request=structuredClone(request);}
  const digest=v=>typeof v==='string'&&/^[0-9a-f]{64}$/.test(v);
  const source=v=>typeof v==='string'&&v.trim().length>0&&v.length<=4000;
  if(report?.format!=='tensorarchitect-shared-joint-reference'||report.schemaVersion!==1||
     !digest(reviewSHA256)||!digest(report.projectSHA256)||!digest(report.combinationResultSHA256)||
     report.sourceRevision==null||(!verified&&await hashJSON(report)!==reviewSHA256))
    fail('Stale straight anchorage joint report');
  if(!request||request.reviewSHA256!==reviewSHA256||request.sourceRevision!==report.sourceRevision||
     request.combinationResultSHA256!==report.combinationResultSHA256||request.conditionsReviewed!==true||
     !source(request.demandSource)||!source(request.geometrySource)||!source(request.limits?.source)||
     !Number.isFinite(request.demandSignedN))
    fail('Explicit current physical-station demand, geometry and reviewed limits required');
  const keys=['nodeId','memberId','objectId','end','barId','caseId','caseModelSHA256','bindingSHA256','actionSHA256'];
  if(!keys.every(k=>source(request[k]))||!['caseModelSHA256','bindingSHA256','actionSHA256'].every(k=>digest(request[k])))
    fail('Missing anchorage demand identity');
  const matches=report.barStressReferences.filter(row=>keys.every(k=>row[k]===request[k]));
  if(matches.length!==1||matches[0].status!=='nominal-bar-stress-reference'||
     !Number.isFinite(matches[0].exactAxialForceN))
    fail('Missing or non-admissible current bar stress reference');
  const reference=matches[0];
  const joints=report.joints.filter(j=>j.nodeId===request.nodeId);
  const ends=joints.length===1?joints[0].ends.filter(e=>['memberId','objectId','end'].every(k=>e[k]===request[k])):[];
  const bars=ends.length===1?(ends[0].bars??[]).filter(b=>b.barId===request.barId):[];
  if(bars.length!==1)fail('Missing or ambiguous physical anchorage bar');
  const bar=bars[0],direction=ends[0].direction;
  if(!xyz(bar.pointMm)||!xyz(bar.farMm)||!xyz(direction)||Math.abs(norm(direction)-1)>directionTol||
     !Number.isFinite(bar.diameterMm)||bar.diameterMm<=0||bar.diameterMm!==reference.diameterMm)
    fail('Invalid physical anchorage geometry');
  const span=sub(bar.farMm,bar.pointMm),length=dot(span,direction);
  if(length<=0||!near(span,scale(direction,length)))fail('Nonstraight physical anchorage bar');
  const input={mode:'anchorage',forceKN:Math.abs(request.demandSignedN)/1000,
    bar:{id:bar.barId,rangeMm:[0,length],diameterMm:bar.diameterMm,axisMm:[0,0],source:request.geometrySource},
    loadedStationMm:request.loadedStationMm,direction:request.direction,concreteRangeMm:request.concreteRangeMm,
    limits:request.limits,basis:request.demandSource};
  const screen=checkRcStraightBond(input);
  return {format:'tensorarchitect-explicit-straight-anchorage-screen',schemaVersion:1,
    reviewSHA256,sourceRevision:report.sourceRevision,combinationResultSHA256:report.combinationResultSHA256,
    identity:Object.fromEntries(keys.map(k=>[k,request[k]])),requestSHA256:await hashJSON(request),
    geometry:{pointMm:bar.pointMm,farMm:bar.farMm,lengthMm:length,stationOrigin:'joint-side-bar-point',
      loadedPointMm:bar.pointMm.map((x,i)=>x+request.loadedStationMm*direction[i])},
    input,sectionReferenceSignedN:reference.exactAxialForceN,physicalStationDemandSignedN:request.demandSignedN,
    demandTransferInferred:false,screen,...noRelease};
}

/** Explicit two-bar lap screening on existing physical straight segments.
 * Common station origin is bar A's joint-side point, positive toward its far end.
 * Concrete interval and force at the splice are supplied reviewed conditions,
 * not inferred from end section forces, host projection or apparent overlap. */
export async function reviewExplicitStraightLap(args){
  return reviewExplicitStraightLapInternal(args,false);
}
// Only the receipt builder can use its already validated private report snapshot.
async function reviewExplicitStraightLapInternal({report,reviewSHA256,request},verified){
  if(!verified&&report!=null){checkJSON(report,{maxBytes:32*1024*1024});report=structuredClone(report);}
  if(request!=null){checkJSON(request);request=structuredClone(request);}
  const digest=v=>typeof v==='string'&&/^[0-9a-f]{64}$/.test(v);
  const source=v=>typeof v==='string'&&v.trim().length>0&&v.length<=4000;
  if(report?.format!=='tensorarchitect-shared-joint-reference'||report.schemaVersion!==1||
     !digest(reviewSHA256)||!digest(report.projectSHA256)||!digest(report.combinationResultSHA256)||
     report.sourceRevision==null||(!verified&&await hashJSON(report)!==reviewSHA256))
    fail('Stale straight lap joint report');
  if(!request||request.reviewSHA256!==reviewSHA256||request.sourceRevision!==report.sourceRevision||
     request.combinationResultSHA256!==report.combinationResultSHA256||request.conditionsReviewed!==true||
     !source(request.demandSource)||!source(request.geometrySource)||!source(request.concreteSource)||
     !source(request.spacingSource)||!source(request.limitsA?.source)||!source(request.limitsB?.source)||
     !Number.isFinite(request.demandSignedN))fail('Explicit current lap demand, geometry, concrete and limits required');
  const keys=['nodeId','memberId','objectId','end','barId','caseId','caseModelSHA256','bindingSHA256','actionSHA256'];
  function resolve(identity){
    if(!identity||!keys.every(k=>source(identity[k]))||
       !['caseModelSHA256','bindingSHA256','actionSHA256'].every(k=>digest(identity[k])))
      fail('Missing lap identity');
    const matches=report.barStressReferences.filter(row=>keys.every(k=>row[k]===identity[k]));
    if(matches.length!==1||matches[0].status!=='nominal-bar-stress-reference'||
       !Number.isFinite(matches[0].exactAxialForceN))fail('Missing admissible current lap stress reference');
    const joints=report.joints.filter(j=>j.nodeId===identity.nodeId);
    const ends=joints.length===1?joints[0].ends.filter(e=>['memberId','objectId','end'].every(k=>e[k]===identity[k])):[];
    const bars=ends.length===1?(ends[0].bars??[]).filter(b=>b.barId===identity.barId):[];
    if(bars.length!==1)fail('Missing or ambiguous physical lap bar');
    const bar=bars[0],direction=ends[0].direction;
    if(!xyz(bar.pointMm)||!xyz(bar.farMm)||!xyz(direction)||Math.abs(norm(direction)-1)>directionTol||
       !Number.isFinite(bar.diameterMm)||bar.diameterMm<=0||bar.diameterMm!==matches[0].diameterMm)
      fail('Invalid physical lap geometry');
    const span=sub(bar.farMm,bar.pointMm),length=dot(span,direction);
    if(length<=0||!near(span,scale(direction,length)))fail('Nonstraight physical lap bar');
    return {bar,direction,length,reference:matches[0],identity:Object.fromEntries(keys.map(k=>[k,identity[k]]))};
  }
  const a=resolve(request.barA),b=resolve(request.barB);
  if(!['nodeId','caseId','caseModelSHA256'].every(k=>a.identity[k]===b.identity[k])||
     ['memberId','objectId','barId'].every(k=>a.identity[k]===b.identity[k]))
    fail('Lap requires distinct bars at one node and same load case');
  if(Math.min(norm(sub(a.direction,b.direction)),norm(sub(a.direction,scale(b.direction,-1))))>directionTol)
    fail('Nonparallel lap axes');
  const origin=a.bar.pointMm,axis=a.direction;
  const start=sub(b.bar.pointMm,origin),finish=sub(b.bar.farMm,origin);
  const s=dot(start,axis),e=dot(finish,axis);
  const lateral=sub(start,scale(axis,s)),endLateral=sub(finish,scale(axis,e));
  if(!near(lateral,endLateral))fail('Nonparallel physical lap segments');
  const input={mode:'lap',forceKN:Math.abs(request.demandSignedN)/1000,
    bar:{id:'A',rangeMm:[0,a.length],diameterMm:a.bar.diameterMm,axisMm:[0,0],source:request.geometrySource},
    otherBar:{id:'B',rangeMm:[Math.min(s,e),Math.max(s,e)],diameterMm:b.bar.diameterMm,
      axisMm:[norm(lateral),0],source:request.geometrySource},
    concreteRangeMm:request.concreteRangeMm,limits:request.limitsA,otherLimits:request.limitsB,
    minimumClearSpacingMm:request.minimumClearSpacingMm,maximumClearSpacingMm:request.maximumClearSpacingMm,
    spacingSource:request.spacingSource,basis:request.demandSource};
  const screen=checkRcStraightBond(input);
  return {format:'tensorarchitect-explicit-straight-lap-screen',schemaVersion:1,reviewSHA256,
    sourceRevision:report.sourceRevision,combinationResultSHA256:report.combinationResultSHA256,
    barA:a.identity,barB:b.identity,requestSHA256:await hashJSON(request),
    geometry:{originMm:origin,axis,pointAMm:a.bar.pointMm,farAMm:a.bar.farMm,
      pointBMm:b.bar.pointMm,farBMm:b.bar.farMm,stationOrigin:'bar-A-joint-side-point',
      axisDistanceMm:norm(lateral),concreteSource:request.concreteSource},
    input,sectionReferenceSignedN:[a.reference.exactAxialForceN,b.reference.exactAxialForceN],
    physicalSpliceDemandSignedN:request.demandSignedN,demandTransferInferred:false,screen,...noRelease};
}

/** Replayable, explicitly scoped straight connection screening receipt.
 * A pass is only a screen under supplied conditions, never a release.
 * Missing/invalid local conditions are isolated; mixed revisions are rejected.
 * The caller supplies the trusted current report hash and persists the receipt. */
async function connectionReportSnapshot(report,reviewSHA256){
  if(report!=null){checkJSON(report,{maxBytes:32*1024*1024});report=structuredClone(report);}
  if(report?.format!=='tensorarchitect-shared-joint-reference'||report.schemaVersion!==1||
     !/^[a-f0-9]{64}$/.test(reviewSHA256??'')||!(/^[a-f0-9]{64}$/.test(report.projectSHA256??''))||
     !(/^[a-f0-9]{64}$/.test(report.combinationResultSHA256??''))||report.sourceRevision==null||
     await hashJSON(report)!==reviewSHA256)fail('Stale connection receipt source');
  return report;
}
export async function buildExplicitConnectionReceipt({report,reviewSHA256,requests}){
  checkJSON(requests,{maxBytes:2*1024*1024,maxItems:50000});requests=structuredClone(requests);
  const snapshot=await connectionReportSnapshot(report,reviewSHA256);
  return connectionReceiptFromSnapshot(snapshot,reviewSHA256,requests);
}
/** Batch without trusting a caller-provided verification flag; each receipt keeps its original limit. */
export async function buildExplicitConnectionReceiptBatch({report,reviewSHA256,requests}){
  checkJSON(requests,{maxBytes:16*1024*1024,maxItems:400000});requests=structuredClone(requests);
  if(!Array.isArray(requests)||!requests.length||requests.length>4096)fail('Connection batch request count');
  if(new Set(requests.map(v=>v?.id)).size!==requests.length)fail('Duplicate connection batch request');
  const snapshot=await connectionReportSnapshot(report,reviewSHA256), receipts=[];
  for(let i=0;i<requests.length;i+=128)receipts.push(await connectionReceiptFromSnapshot(snapshot,reviewSHA256,requests.slice(i,i+128)));
  return receipts;
}
async function connectionReceiptFromSnapshot(report,reviewSHA256,requests){
  checkJSON(requests,{maxBytes:2*1024*1024,maxItems:50000});requests=structuredClone(requests);
  checkJSON(requests,{maxBytes:2*1024*1024,maxItems:50000});
  if(!Array.isArray(requests)||!requests.length||requests.length>128)fail('Connection request count');
  const entries=[],ids=new Set();
  for(const item of requests){
    if(!item||typeof item!=='object'||Array.isArray(item)||
       Object.keys(item).some(k=>!['id','mode','request'].includes(k))||
       typeof item.id!=='string'||!(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/.test(item.id))||
       ids.has(item.id)||!['anchorage','lap'].includes(item.mode)||
       !item.request||typeof item.request!=='object'||Array.isArray(item.request))
      fail('Invalid or duplicate connection request');
    ids.add(item.id);
    for(const [key,value] of Object.entries({reviewSHA256,sourceRevision:report.sourceRevision,
      combinationResultSHA256:report.combinationResultSHA256}))
      if(Object.hasOwn(item.request,key)&&item.request[key]!==value)
        fail('Mixed connection request source');
  }
  // Snapshot the actual persisted requests, including incomplete conditions.
  const saved=JSON.parse(JSON.stringify(requests));
  for(const item of saved){
    const requestSHA256=await hashJSON(item.request);
    let result;
    try{
      result=structuredClone(await (item.mode==='anchorage'?reviewExplicitStraightAnchorageInternal:reviewExplicitStraightLapInternal)
        ({report,reviewSHA256,request:item.request},true));
    }catch(error){
      if(!(error instanceof RangeError))throw error;
      entries.push({id:item.id,mode:item.mode,requestSHA256,status:'blocked',reason:error.message,result:null});
      continue;
    }
    entries.push({id:item.id,mode:item.mode,requestSHA256,
      status:result.screen.pass?'screen-pass':'screen-fail',reason:null,result});
  }
  const receipt={format:'tensorarchitect-explicit-connection-receipt',schemaVersion:1,
    projectSHA256:report.projectSHA256,sourceRevision:report.sourceRevision,
    combinationResultSHA256:report.combinationResultSHA256,reviewSHA256,
    requests:saved,entries,coverage:'explicit-requests-only',
    counts:{requested:entries.length,screenPass:entries.filter(e=>e.status==='screen-pass').length,
      screenFail:entries.filter(e=>e.status==='screen-fail').length,blocked:entries.filter(e=>e.status==='blocked').length},
    ...noRelease};
  checkJSON(receipt,{maxBytes:8*1024*1024,maxItems:200000});
  return {receipt,receiptSHA256:await hashJSON(receipt)};
}

/** Recompute from the current trusted report, not just a supplied receipt hash. */
export async function replayExplicitConnectionReceipt({report,reviewSHA256,receipt,receiptSHA256}){
  if(report!=null){checkJSON(report,{maxBytes:32*1024*1024});report=structuredClone(report);}
  checkJSON(receipt,{maxBytes:8*1024*1024,maxItems:200000});receipt=structuredClone(receipt);
  checkJSON(receipt,{maxBytes:8*1024*1024,maxItems:200000});
  if(receipt?.format!=='tensorarchitect-explicit-connection-receipt'||receipt.schemaVersion!==1||
     !/^[a-f0-9]{64}$/.test(receiptSHA256??'')||await hashJSON(receipt)!==receiptSHA256)
    fail('Invalid connection receipt digest');
  const rebuilt=await buildExplicitConnectionReceipt({report,reviewSHA256,requests:receipt.requests});
  if(rebuilt.receiptSHA256!==receiptSHA256)fail('Connection receipt replay differs');
  return rebuilt;
}

/** Review-only files for the caller's existing delivery flow. Replay before
 * rendering; stations are millimetres along bar A, not building coordinates. */
export async function exportExplicitConnectionReview(args){
  const {receipt,receiptSHA256}=await replayExplicitConnectionReceipt(args);
  const files=[],data=[['sourceRevision','reviewSHA256','receiptSHA256','requestId','mode','status','nodeId','memberId','objectId','end','barId','caseId','demandSignedN','availableLengthMm','requiredLengthMm','capacityKN','clearSpacingMm','reason','drawing']];
  const safe=v=>typeof v==='string'&&/^[\s]*[=+@-]/.test(v)?"'"+v:v;
  for(const [i,e] of receipt.entries.entries()){
    const prefix=[receipt.sourceRevision,receipt.reviewSHA256,receiptSHA256,e.id,e.mode,e.status];
    if(!e.result){data.push([...prefix,null,null,null,null,null,null,null,null,null,null,null,e.reason,null]);continue;}
    const r=e.result,s=r.screen,inp=r.input,identities=e.mode==='lap'?[r.barA,r.barB]:[r.identity];
    const drawing='connection-'+String(i+1).padStart(4,'0')+'.dxf';
    const bars=e.mode==='lap'?[inp.bar,inp.otherBar]:[inp.bar];
    const lo=Math.min(inp.concreteRangeMm[0],...bars.map(b=>b.rangeMm[0]));
    const hi=Math.max(inp.concreteRangeMm[1],...bars.map(b=>b.rangeMm[1]));
    const size=Math.max(10,(hi-lo)/80),primitives=[];
    const line=(a,b,layer)=>primitives.push({type:'line',a,b,layer});
    const note=(value,at)=>primitives.push({type:'text',value,at,size,layer:'NOTE'});
    note('REVIEW ONLY / NOT FOR CONSTRUCTION / '+e.status,[lo,6*size]);
    note('RECEIPT SHA256 '+receiptSHA256,[lo,4.5*size]);
    note('REQUEST '+e.id+' / STATIONS mm / LATERAL SEPARATION SCHEMATIC',[lo,3*size]);
    line([inp.concreteRangeMm[0],0],[inp.concreteRangeMm[1],0],'SYSTEM');
    if(s.effectiveRangeMm)line([s.effectiveRangeMm[0],-size],[s.effectiveRangeMm[1],-size],'NOTE');
    for(const [j,b] of bars.entries()){
      const y=-(3+3*j)*size,k=identities[j],c=s.checks[j];
      line([b.rangeMm[0],y],[b.rangeMm[1],y],'GEOMETRY');
      note('BAR '+(j+1)+' / d='+b.diameterMm+' mm / available='+mm(c.availableLengthMm)+' / required='+mm(c.requiredLengthMm),[lo,y-size*1.5]);
      data.push([...prefix,k.nodeId,k.memberId,k.objectId,k.end,k.barId,k.caseId,
        e.mode==='lap'?r.physicalSpliceDemandSignedN:r.physicalStationDemandSignedN,
        c.availableLengthMm,c.requiredLengthMm,c.capacityKN,s.clearSpacingMm,null,drawing]);
    }
    if(e.mode==='anchorage')line([inp.loadedStationMm,-size],[inp.loadedStationMm,-4*size],'NOTE');
    files.push({name:drawing,mime:'application/dxf',content:exportProductionSheetDXF({primitives})});
  }
  files.unshift({name:'connection-review.csv',mime:'text/csv',content:csv(data.map(row=>row.map(safe)))},
    {name:'connection-receipt.json',mime:'application/json',content:JSON.stringify(receipt)+'\n'});
  const manifest=[];
  for(const f of files)manifest.push({name:f.name,mime:f.mime,bytes:utf8.encode(f.content).length,sha256:await sha256(f.content)});
  return {receiptSHA256,reviewSHA256:receipt.reviewSHA256,sourceRevision:receipt.sourceRevision,files,manifest,...noRelease};
}

/** Receive the original review-only bundle against a trusted current report
 * and receipt. A self-rehashed file inventory is not proof of correct content.
 * Edited CAD is a new candidate, not the originally issued review artifact. */
export async function receiveExplicitConnectionReview({report,reviewSHA256,receipt,receiptSHA256,bundle}){
  checkJSON(bundle,{maxBytes:64*1024*1024,maxItems:300000});
  bundle=structuredClone(bundle);
  const expected=await exportExplicitConnectionReview({report,reviewSHA256,receipt,receiptSHA256});
  if(canonicalJSON(bundle)!==canonicalJSON(expected))
    fail('Connection review artifact content or manifest differs from replay');
  return expected;
}
