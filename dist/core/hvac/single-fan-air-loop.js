/** Single supply fan, paired room branches and passive outdoor/exhaust bypass.
 * Dry-air mass is conserved; volume and quadratic pressure losses use fixed
 * supplied air states. Explicit topology only, not a geometric port verifier. */
import {normalizeBuildingProject} from '../building-project.js';
import {checkJSON,plain,id,text,rows,finite,hashJSON} from '../production-data.js';
import {solveFanSystemOperatingPoint} from './fan-system-operating-point.js';
import {solvePairedTreePressure} from './paired-tree-pressure.js';
const exact=(x,k,l)=>{plain(x,k,l);if(k.some(v=>!Object.hasOwn(x,v)))throw new TypeError(l+' missing fields');};
const sum=a=>a.reduce((s,x)=>s+x,0), parallel=a=>1/sum(a.map(k=>1/Math.sqrt(k)))**2;
const close=(a,b)=>Math.abs(a-b)<=1e-10*Math.max(1,Math.abs(a),Math.abs(b));
const col=(key,label,unit)=>({key,label,...(unit?{unit}:{})});
export async function buildSingleFanAirLoop(raw){
 checkJSON(raw);raw=structuredClone(raw);const shared=Object.hasOwn(raw,'sharedTree');if(shared&&raw.sharedTree!==true)throw new TypeError('sharedTree must be true');
 exact(raw,['project','expectedProjectSHA256','topologySource','fan','commonSupply','commonReturn','internal','recirculation','outdoor','exhaust','rooms',...(shared?['sharedTree']:[])],'air loop');
 const p=normalizeBuildingProject(raw.project),digest=await hashJSON(p),topologySource=text(raw.topologySource,'topology source');
 if(raw.expectedProjectSHA256!==digest)throw new RangeError('stale project');
 const elements=new Map(p.bim.elements.map(e=>[e.id,e])),seen=new Set();
 const object=async x=>{const k=id(x.objectId),e=elements.get(k);if(!e||!['duct','equipment'].includes(e.category)||e.phase==='demolished'||seen.has(k)||x.objectSHA256!==await hashJSON(e))throw new RangeError('unknown, duplicate or stale component');seen.add(k);return e;};
 const f=raw.fan;exact(f,['objectId','objectSHA256','specificVolumeM3PerKgDryAir','humidityRatio','densityKgM3','densitySource','curveSource','curve'],'fan');
 if((await object(f)).category!=='equipment')throw new RangeError('fan must be equipment');
 const vs=finite(f.specificVolumeM3PerKgDryAir,'supply specific volume',.3,2),w=finite(f.humidityRatio,'supply humidity ratio',0,.1),rho=finite(f.densityKgM3,'fan density',.5,2);
 if(!close(rho,(1+w)/vs))throw new RangeError('fan density and supply state disagree');
 const treeComponents=new Map();
 const group=async (xs,label,side=null)=>{const a=[];for(const x of rows(xs,label,300)){exact(x,['objectId','objectSHA256','lossK','specificVolumeM3PerKgDryAir','minFlowM3S','maxFlowM3S','source'],label);const previous=shared&&side?treeComponents.get(x.objectId):null;
 if(previous){if(previous.side!==side||previous.digest!==await hashJSON(x))throw new RangeError('inconsistent shared component');a.push(previous.component);continue;}
 await object(x);const v=finite(x.specificVolumeM3PerKgDryAir,'specific volume',.3,2),k=finite(x.lossK,'quadratic loss',0,1e6),min=finite(x.minFlowM3S,'minimum flow',0,1000);a.push({...x,specificVolumeM3PerKgDryAir:v,lossK:k,minFlowM3S:min,maxFlowM3S:finite(x.maxFlowM3S,'maximum flow',min,1000),source:text(x.source,'coefficient and air state source'),massK:k*v*v});if(shared&&side)treeComponents.set(x.objectId,{side,digest:await hashJSON(x),component:a.at(-1)});}if(!a.length)throw new RangeError(label+' empty');return a;};
 const groups={};for(const k of ['commonSupply','commonReturn','internal','recirculation','outdoor','exhaust'])groups[k]=await group(raw[k],k);
 const vr=groups.commonReturn[0].specificVolumeM3PerKgDryAir,checkState=(a,v)=>{if(a.some(x=>!close(x.specificVolumeM3PerKgDryAir,v)))throw new RangeError('unsupported nonuniform supply or return state');};
 checkState(groups.commonSupply,vs);for(const k of ['commonReturn','recirculation','exhaust'])checkState(groups[k],vr);
 const allRooms=new Set([...p.spaces.map(x=>x.id),...(p.bim.authoring?.rooms??[]).filter(x=>x.phase!=='demolished').map(x=>x.id)]),served=new Set(),branches=[];
 const K=a=>sum(a.map(x=>x.massK));
 for(const x of rows(raw.rooms,'rooms',100)){exact(x,['spaceId','supply','return','minimumSupplyM3S','maximumSupplyM3S','minimumOutdoorDryAirKgS','source'],'room');const k=id(x.spaceId);if(!allRooms.has(k)||served.has(k))throw new RangeError('unknown or duplicate room');served.add(k);
  const supply=await group(x.supply,'room supply','supply'),ret=await group(x.return,'room return','return');checkState(supply,vs);checkState(ret,vr);
  const massK=K(supply)+K(ret),min=finite(x.minimumSupplyM3S,'minimum supply',0,1000);if(!(massK>0))throw new RangeError('room branch needs positive resistance');
  branches.push({spaceId:k,supply,ret,massK,minimumSupplyM3S:min,maximumSupplyM3S:finite(x.maximumSupplyM3S,'maximum supply',min,1000),minimumOutdoorDryAirKgS:finite(x.minimumOutdoorDryAirKgS,'minimum outdoor dry mass',0,1000),source:text(x.source,'room service source')});
 }
 if(!branches.length)throw new RangeError('no room branches');
 // Quadratic homogeneous trees: solve once at 1 Pa, then scale every mass to fan duty.
 const treeInput=shared?{pressurePa:1,pressureSource:'numerical normalization only',edges:[...treeComponents.values()].map(({side,component:c})=>({id:c.objectId,side,massK:c.massK,minDryAirKgS:0,maxDryAirKgS:1000,source:c.source})),rooms:branches.map(b=>({spaceId:b.spaceId,supplyPath:b.supply.map(c=>c.objectId),returnPath:b.ret.map(c=>c.objectId).reverse(),minimumDryAirKgS:0,source:b.source}))}:null;
 const tree=shared?solvePairedTreePressure(treeInput):null;
 if(shared&&!tree.conserved)throw new RangeError('paired tree normalization failed: '+tree.status);
 const kRoom=shared?tree.equivalentMassK:parallel(branches.map(x=>x.massK)),kExternal=K(groups.outdoor)+K(groups.exhaust),kRecirc=K(groups.recirculation);
 if(!(kExternal>0&&kRecirc>0))throw new RangeError('positive outdoor/exhaust and recirculation path resistance required');
 const kMix=parallel([kExternal,kRecirc]),kTotal=K(groups.commonSupply)+K(groups.commonReturn)+K(groups.internal)+kRoom+kMix;
 const fan=solveFanSystemOperatingPoint({basis:'fixed-speed-common-total-pressure',densityKgM3:rho,densitySource:f.densitySource,curveSource:f.curveSource,curve:f.curve,system:{offsetPa:0,resistancePaPerM6S2:kTotal/vs**2,source:'explicit serial/parallel dry-air mass pressure network'}});
 const association={projectSHA256:digest,inputSHA256:await hashJSON(raw),topologySource,objectIds:[...seen]},uncoveredSpaceIds=[...allRooms].filter(x=>!served.has(x));
 const base={toolId:'hvac.single-fan-air-loop.bim',discipline:'hvac',version:'1.0.0',engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,limitations:['Explicit paired branches or explicit shared radial trees with common supply/return trunks, single supply fan after internal losses, passive outdoor/exhaust and recirculation at equal external pressure. Fixed uniform supply and return air states, sourced quadratic total-pressure coefficients, ideal junctions; no stack/wind, leakage, independent fans, control, actual port geometry or thermal/coil recalculation. Object identity verified, supplied topology not verified against geometric ports.'],diagrams:[]};
 const op=fan.operatingPoint;if(!op||fan.status!=='solved-given-inputs')return {...base,status:'requires-correction',results:{association,fan,uncoveredSpaceIds},tables:[],issues:[{id:'fan-coverage',severity:'error',message:'Positive fan operating point not demonstrated.'}]};
 const m=op.flowM3S/vs,mo=m*Math.sqrt(kMix/kExternal),mr=m*Math.sqrt(kMix/kRecirc),components=[],roomRows=[];
 const scale=shared?m/tree.totalDryAirKgS:1,treeFlows=new Map(shared?tree.edgeRows.map(e=>[e.id,e.dryAirKgS*scale]):[]),treeRooms=new Map(shared?tree.roomRows.map(e=>[e.spaceId,e.dryAirKgS*scale]):[]),written=new Map(),sharedResiduals=[];
 if(shared&&m>1000)throw new RangeError('paired tree duty outside mass domain');
 const walk=(a,mass,start,path,side=null)=>{let pressure=start;for(const x of a){const actual=shared&&side?treeFlows.get(x.objectId):mass,q=actual*x.specificVolumeM3PerKgDryAir,loss=x.lossK*q*q,next=pressure-loss;const row={...x,path:shared&&side?side+'-tree':path,dryAirKgS:actual,flowM3S:q,inletPressurePa:pressure,outletPressurePa:next,lossPa:loss,withinRange:q>=x.minFlowM3S&&q<=x.maxFlowM3S};
 if(shared&&side&&written.has(x.objectId)){const old=written.get(x.objectId);sharedResiduals.push(old.inletPressurePa-pressure,old.outletPressurePa-next);}else{components.push(row);if(shared&&side)written.set(x.objectId,row);}pressure=next;}return pressure;};
 const collector=K(groups.exhaust)*mo**2,mixer=-K(groups.outdoor)*mo**2,fanIn=walk(groups.internal,m,mixer,'internal'),fanOut=fanIn+op.fanTotalPressurePa,supplyJ=walk(groups.commonSupply,m,fanOut,'commonSupply'),returnJ=collector+K(groups.commonReturn)*m*m;
 const pressureResiduals=[walk(groups.commonReturn,m,returnJ,'commonReturn')-collector,walk(groups.exhaust,mo,collector,'exhaust'),walk(groups.outdoor,mo,0,'outdoor')-mixer,walk(groups.recirculation,mr,collector,'recirculation')-mixer];
 for(const b of branches){const mass=shared?treeRooms.get(b.spaceId):m*Math.sqrt(kRoom/b.massK),q=mass*vs,oa=mass*mo/m,roomPressure=walk(b.supply,mass,supplyJ,'supply:'+b.spaceId,'supply'),end=walk(b.ret,mass,roomPressure,'return:'+b.spaceId,'return');pressureResiduals.push(end-returnJ);roomRows.push({spaceId:b.spaceId,dryAirKgS:mass,supplyFlowM3S:q,returnFlowM3S:mass*vr,outdoorDryAirKgS:oa,roomPressurePa:roomPressure,source:b.source,servicePassed:q>=b.minimumSupplyM3S&&q<=b.maximumSupplyM3S&&oa>=b.minimumOutdoorDryAirKgS});}
 const massResidualKgS=Math.max(Math.abs(m-mo-mr),Math.abs(m-sum(roomRows.map(x=>x.dryAirKgS)))),maxPressureResidualPa=Math.max(...pressureResiduals.concat(sharedResiduals).map(Math.abs)),conserved=massResidualKgS<=1e-10*Math.max(1,m)&&maxPressureResidualPa<=1e-10*Math.max(1,op.fanTotalPressurePa);
 const issues=[];if(!conserved)issues.push({id:'closure',severity:'error',message:'Pressure or dry mass residual exceeds tolerance.'});for(const x of components)if(!x.withinRange)issues.push({id:'range-'+x.objectId,severity:'error',message:'Solved flow outside supplied coefficient range.'});for(const x of roomRows)if(!x.servicePassed)issues.push({id:'service-'+x.spaceId,severity:'error',message:'Solved room supply or outdoor duty outside declared service limits.'});
 return {...base,status:issues.length?'requires-correction':'calculated',results:{association,fan,...(shared?{sharedTree:{model:tree.model,equivalentMassK:kRoom,normalizationResidualPa:tree.maxPressureResidualPa}}:{}),uncoveredSpaceIds,allProjectRoomObjectsMapped:uncoveredSpaceIds.length===0,totalDryAirKgS:m,outdoorDryAirKgS:mo,exhaustDryAirKgS:mo,recirculatedDryAirKgS:mr,outdoorFraction:mo/m,roomRows,components,nodePressuresPa:{collector,mixer,fanIn,fanOut,supplyJ,returnJ},massResidualKgS,maxPressureResidualPa,conserved},issues,tables:[{id:'loop-components',title:'Coupled air-loop pressure and flow',columns:[col('objectId','Object'),col('path','Path'),col('flowM3S','Volume flow','m3/s'),col('dryAirKgS','Dry air','kg/s'),col('inletPressurePa','Inlet','Pa'),col('outletPressurePa','Outlet','Pa'),col('lossPa','Loss','Pa'),col('source','Source')],rows:components},{id:'loop-rooms',title:'Solved room supply, return and outdoor air',columns:[col('spaceId','Room'),col('supplyFlowM3S','Supply','m3/s'),col('returnFlowM3S','Return','m3/s'),col('outdoorDryAirKgS','Outdoor dry air','kg/s'),col('roomPressurePa','Pressure reference','Pa'),col('servicePassed','Service')],rows:roomRows}]};
}
