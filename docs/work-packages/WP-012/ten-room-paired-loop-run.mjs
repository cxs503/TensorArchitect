import fs from 'node:fs';
import {normalizeBuildingProject} from '../../../dist/core/building-project.js';
import {hashJSON,canonicalJSON} from '../../../dist/core/production-data.js';
import {mixMoistAir} from '../../../dist/core/hvac/psychrometrics.js';
import {buildAirLoopThermalDuty} from '../../../dist/core/hvac/air-loop-thermal-duty.js';
const read=p=>JSON.parse(fs.readFileSync(p));const write=(p,x)=>fs.writeFileSync(p,JSON.stringify(x,null,2)+'\n');
const input=read('input/model.json'),demand=read('output/receipt.json');
if(await hashJSON(normalizeBuildingProject(input))!==demand.modelSHA256)throw Error('stale room demand/model binding');
if(demand.results.length!==2||demand.results.some(x=>x.rows.length!==22||x.rows.filter(y=>y.role==='conditioned').length!==10))throw Error('unsupported frozen demand coverage');
const src='Public synthetic pressure topology trial; not manufacturer, code or project data';
const vS=demand.states.supply.specificVolumeM3PerKgDryAir,vR=demand.states.room.specificVolumeM3PerKgDryAir,vO=demand.states.outdoor.specificVolumeM3PerKgDryAir,frac=demand.outdoorFraction;
const rhoS=(1+demand.states.supply.humidityRatio)/vS,rhoR=(1+demand.states.room.humidityRatio)/vR,rhoO=(1+demand.states.outdoor.humidityRatio)/vO;
const maxScenario=demand.results[1];const roomRows=maxScenario.rows.filter(r=>r.role==='conditioned');
const p=structuredClone(input);p.bim.elements=p.bim.elements.filter(e=>!['duct','equipment'].includes(e.category));
const ductTemplate=input.bim.elements.find(e=>e.category==='duct'),eqTemplate=input.bim.elements.find(e=>e.category==='equipment');
const routes=[],candidates=[];const component=(id,levelId,systemId,category,geometry)=>{p.bim.elements.push({...structuredClone(category==='duct'?ductTemplate:eqTemplate),id,name:id,levelId,systemId,category,geometry,description:src});};
const addD=(id,system,level,a,b,w,h,volume,rho,kLocal=0)=>{const l=Math.hypot(...a.map((x,i)=>x-b[i]));if(l<1e-8)throw Error('zero length');const t=.001,A=(w-2*t)*(h-2*t),D=2*(w-2*t)*(h-2*t)/((w-2*t)+(h-2*t));const K=rho/(2*A*A)*(.02*l/D+kLocal);const z=p.levels.find(x=>x.id===level).elevation;component(id,level,system,'duct',{kind:'segment',start:[a[0],a[1],a[2]-z],end:[b[0],b[1],b[2]-z],section:'rectangle',width:w,height:h,wallThickness:t});routes.push({id,system,level,a,b,w,h,t,l,A,D,K,kLocal,rho,volume});return {id,K,v:volume};};
const addE=(id,system,level,x,y,z,w,h,d,K,v)=>{const elev=p.levels.find(x=>x.id===level).elevation;component(id,level,system,'equipment',{kind:'box',x,y,z:z-elev,width:w,depth:d,height:h,rotation:0});candidates.push({id,system,level,K,v});return {id,K,v};};
const sHub=[22,8,2.8],rHub=[24,9,2.8];
const commonS=[addD('C-S','SYS-AIR','L01',[25,8,2.8],sHub,.7,.6,vS,rhoS,.5)],commonR=[addD('C-R','SYS-RETURN','L01',rHub,[25,9,2.8],.7,.6,vR,rhoR,.5)];
const fanE=addE('FAN-CAND','SYS-AHU','L01',25,7.5,2.4,.8,.8,.8,0,vS);
const mixed=mixMoistAir({pressurePa:101325,streams:[{temperatureC:32,relativeHumidity:.65,dryAirKgS:frac,sources:{temperatureC:src,relativeHumidity:src,dryAirKgS:src}},{temperatureC:26,relativeHumidity:.55,dryAirKgS:1-frac,sources:{temperatureC:src,relativeHumidity:src,dryAirKgS:src}}],sources:{pressurePa:src}}).outlet;
const vM=mixed.specificVolumeM3PerKgDryAir;
const coil=addE('COIL-CAND','SYS-AHU','L01',25,6.5,2.4,.8,.8,.8,65,vM);
const oa=[addD('OA-C','SYS-OA','L01',[27.7,5,2.8],[25,5,2.8],.6,.5,vO,rhoO,1)],ea=[addD('EA-C','SYS-EA','L01',[25,10,2.8],[27.7,10,2.8],.6,.5,vR,rhoR,1)],rc=[addD('RC-C','SYS-RETURN','L01',[25,9,2.8],[25,6,2.8],.5,.4,vR,rhoR,1)];
const oaD=addE('OA-DAMPER','SYS-OA','L01',25,5,2.4,.6,.6,.5,0,vO),rcD=addE('RC-DAMPER','SYS-RETURN','L01',25,6,2.4,.5,.5,.4,0,vR);oa.push(oaD);rc.push(rcD);
const branch=[];
for(const [i,r] of roomRows.entries()){
 const s=p.spaces.find(x=>x.id===r.spaceId);if(!s)throw Error('unknown room');const z=p.levels.find(x=>x.id===s.levelId).elevation+2.8;
 const supply=[s.x+s.width*.35,s.y+s.depth*.5,z],ret=[s.x+s.width*.65,s.y+s.depth*.5,z];
 const dims=r.minimumSupplyLPS>150?[.35,.3]:[.3,.25];
 const make=(tag,sys,hub,end,v,rho)=>{let legs=[],a=hub;const pre=[hub[0]-.15*(i%5),hub[1]+.13*(i%5),hub[2]];
 for(const [j,pt] of [[0,[pre[0],a[1],a[2]]],[1,pre]]){if(Math.hypot(...pt.map((x,k)=>x-a[k]))>1e-8){legs.push(addD(`${tag}-${i}-P${j}`,sys,'L01',a,pt,...dims,v,rho,.6));a=pt;}}
 if(z!==hub[2]){let up=[a[0],a[1],z];legs.push(addD(`${tag}-${i}-V`,sys,'L01',a,up,...dims,v,rho,.6));a=up;}
 let mid=[end[0],a[1],z];if(Math.hypot(...mid.map((x,j)=>x-a[j]))>1e-8){legs.push(addD(`${tag}-${i}-X`,sys,s.levelId,a,mid,...dims,v,rho,.6));a=mid;}
 if(Math.hypot(...end.map((x,j)=>x-a[j]))>1e-8)legs.push(addD(`${tag}-${i}-Y`,sys,s.levelId,a,end,...dims,v,rho,.6));return legs;};
 const sd=make('S','SYS-AIR',sHub,supply,vS,rhoS),rd=make('R','SYS-RETURN',rHub,ret,vR,rhoR);
 const st=addE(`ST-${i}`,'SYS-AIR',s.levelId,supply[0]-.15,supply[1]-.15,z-.15,.3,.3,.3,100,vS),rt=addE(`RT-${i}`,'SYS-RETURN',s.levelId,ret[0]-.15,ret[1]-.15,z-.15,.3,.3,.3,100,vR);
 sd.push(st);rd.reverse();rd.unshift(rt);branch.push({spaceId:r.spaceId,supply:sd,return:rd,st});
}
// Separate candidate only; normalized model hashes bind every component to the actual solver input.
const model=normalizeBuildingProject(p); const byId=new Map(model.bim.elements.map(x=>[x.id,x]));const modelHash=await hashJSON(model);
const as=async (x,K=x.K)=>({objectId:x.id,objectSHA256:await hashJSON(byId.get(x.id)),lossK:K,specificVolumeM3PerKgDryAir:x.v,minFlowM3S:0,maxFlowM3S:2.5,source:src});
const group=async a=>Promise.all(a.map(x=>as(x)));const kMass=a=>a.reduce((n,x)=>n+x.K*x.v*x.v,0);
// Preserve outdoor fraction by adding only nonnegative balancing losses to the passive path.
const Ke0=kMass([...oa,...ea]),Kr0=kMass(rc),ratio=(frac/(1-frac))**2;
const Ke=Math.max(Ke0,Kr0/ratio),Kr=Ke*ratio;
oaD.K+=(Ke-Ke0)/vO**2;rcD.K+=(Kr-Kr0)/vR**2;
const scenarios=[];let referenceCurve=null;
for(const scenario of demand.results){
 const req=new Map(scenario.rows.filter(x=>x.role==='conditioned').map(x=>[x.spaceId,x]));
 const target=branch.map(b=>req.get(b.spaceId).minimumSupplyDryAirKgS*1.01);const total=target.reduce((a,b)=>a+b,0);
 const baseK=branch.map(b=>kMass([...b.supply,...b.return]));const branchP=Math.max(...baseK.map((k,i)=>k*target[i]**2))+5;
 const dampers=branch.map((b,i)=>(branchP/target[i]**2-baseK[i])/vS**2);
 const rooms=await Promise.all(branch.map(async(b,i)=>({spaceId:b.spaceId,supply:await Promise.all(b.supply.map(x=>as(x,x.K+(x.id===b.st.id?dampers[i]:0)))),return:await group(b.return),minimumSupplyM3S:req.get(b.spaceId).minimumSupplyLPS/1000,maximumSupplyM3S:req.get(b.spaceId).minimumSupplyLPS/1000*1.1,minimumOutdoorDryAirKgS:req.get(b.spaceId).outdoorDryAirKgS,source:src})));
 const qm=total*vS, systemP=(kMass([...commonS,...commonR,coil])+1/(1/Math.sqrt(Ke)+1/Math.sqrt(Kr))**2)*total**2+branchP;
 if(!referenceCurve)referenceCurve=[{flowM3S:0,totalPressurePa:1.4*systemP,totalEfficiency:0},{flowM3S:qm,totalPressurePa:systemP,totalEfficiency:.6},{flowM3S:qm*1.5,totalPressurePa:.2*systemP,totalEfficiency:.5}];
 const fanPressure=s=>{const q=qm/s;if(q>referenceCurve.at(-1).flowM3S)return -Infinity;let i=q<=referenceCurve[1].flowM3S?0:1;const a=referenceCurve[i],b=referenceCurve[i+1];return s*s*(a.totalPressurePa+(b.totalPressurePa-a.totalPressurePa)*(q-a.flowM3S)/(b.flowM3S-a.flowM3S));};
 let low=.25,high=4;for(let j=0;j<100;j++){const mid=(low+high)/2;if(fanPressure(mid)<systemP)low=mid;else high=mid;}const speedRatio=(low+high)/2;
 const curve=referenceCurve.map(x=>({flowM3S:x.flowM3S*speedRatio,totalPressurePa:x.totalPressurePa*speedRatio**2,totalEfficiency:x.totalEfficiency}));
 const loopInput={project:model,expectedProjectSHA256:modelHash,topologySource:src,fan:{objectId:fanE.id,objectSHA256:await hashJSON(byId.get(fanE.id)),specificVolumeM3PerKgDryAir:vS,humidityRatio:demand.states.supply.humidityRatio,densityKgM3:rhoS,densitySource:src,curveSource:src+'; same inverse-designed synthetic reference fan; affinity-law speed scaling, not independent equipment selection',curve},commonSupply:await group(commonS),commonReturn:await group(commonR),internal:await group([coil]),recirculation:await group(rc),outdoor:await group(oa),exhaust:await group(ea),rooms};
 const air=(temperatureC,relativeHumidity)=>({temperatureC,relativeHumidity,source:src});const thermalInput={loopInput,pressurePa:101325,pressureSource:src,supply:air(14,.65),returnAir:air(26,.55),outdoor:air(32,.65),coil:{objectId:coil.id,minimumTemperatureC:5,maximumCoolingW:80000,maximumReheatW:12000,maximumCondensateKgS:.018,source:src+'; declared trial envelope'}};
 const solved=await buildAirLoopThermalDuty(thermalInput);const limited=structuredClone(thermalInput);limited.coil.maximumCoolingW=40000;const fail=await buildAirLoopThermalDuty(limited);if(fail.results.thermalDuty?.capacityPassed!==false)throw Error('capacity negative failed');
 const under=structuredClone(thermalInput);under.loopInput.fan.curve=curve.map(x=>({...x,totalPressurePa:x.totalPressurePa*.5}));const underResult=await buildAirLoopThermalDuty(under);if(!underResult.issues.some(x=>x.id.startsWith('service-')))throw Error('underfan negative failed');
 const stale=structuredClone(thermalInput);stale.loopInput.rooms[0].supply[0].objectSHA256='0'.repeat(64);let staleRejected=false;try{await buildAirLoopThermalDuty(stale)}catch(e){staleRejected=true;}if(!staleRejected)throw Error('stale accepted');
 scenarios.push({id:scenario.summary.scenarioId,target,branchP,dampers,systemP,speedRatio,thermalInput,solved,negative:{coilLimited:fail.status,coilPassed:fail.results.thermalDuty.capacityPassed,fanUnder:underResult.status,fanIssues:underResult.issues.map(x=>x.id),staleRejected}});
 console.log(scenario.summary.scenarioId,solved.status,solved.issues,solved.results.fan.operatingPoint,solved.results.thermalDuty?.thermal.coolingW);
}
write('new/model.json',model);write('new/receipt.json',{schema:'ten-room-paired-loop-candidate/1',sourceModelHash:await hashJSON(normalizeBuildingProject(input)),demandHash:await hashJSON(demand),modelHash,referenceCurve,routes,candidates,scenarios,unresolvedSpaceIds:demand.results[0].rows.filter(x=>x.role!=='conditioned').map(x=>x.spaceId),geometryAccepted:false,realCoverageDenominator:null,engineeringApproved:false,readyForConstruction:false});
