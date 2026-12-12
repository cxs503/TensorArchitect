import test from 'node:test';
import assert from 'node:assert/strict';
import {buildRadialBackupDutyDelivery as solve} from '../../dist/core/electrical/radial-backup-duty-delivery.js';
const S='public synthetic assumptions',range=(min,max=min)=>({min,max}),loop=(r,R=r,x=0,X=x)=>({resistanceMOhm:range(r,R),reactanceMOhm:range(x,X),source:S});
const device=(id,t)=>({id,basis:'non-current-limiting-monotone-time-bounds',source:S,breakingCapacityMA:10000000,points:[{currentMA:100000,minimumOperationUS:t,maximumClearingUS:t+10000},{currentMA:10000000,minimumOperationUS:t-10000,maximumClearingUS:t}]});
function sample(){
 const branch=(id,from,to,r,t)=>({id,from,to,phaseLoop:loop(r,r+5,2,3),peLoop:loop(r,r+5,1,2),device:device('d'+id,t)});
 const network={basis:'radial-tns-a-pe-unloaded',sending:{id:'s',voltageMV:range(220000,240000),loop:loop(20,30,10,15),source:S},branches:[branch('1','s','a',20,300000),branch('2','a','b',40,180000)],scenarios:['a','b'].map(nodeId=>({nodeId,faultLoop:loop(0,10),maximumClearingUS:500000,source:S})),marginUS:30000,marginSource:S};
 const protection={basis:'single-primary-stuck-closed-independent-upstream',network,sourceDevice:device('main',600000),backupScenarios:['a','b'].map(nodeId=>({nodeId,maximumClearingUS:700000,source:S}))};
 const c={sectionMilliMM2:25000,kMilli:100000,maximumAdiabaticUS:1000000,source:S};
 const thermal={conductors:network.branches.map(b=>({branchId:b.id,phase:{...c},pe:{...c}})),rmsFactorPermille:1000,rmsFactorSource:S};
 return [protection,thermal];
}
test('same fault path, primary pass but backup duty not demonstrated',()=>{
 const y=solve(...sample());assert.equal(y.normal.allDeclaredChecksPassed,true);assert.equal(y.backup.allDeclaredPrimaryAndBackupTimeChecksPassed,true);assert.equal(y.allDeclaredChecksPassed,false);
 const a=y.rows.find(r=>r.nodeId==='a'&&r.role==='phase'),b=y.rows.filter(r=>r.nodeId==='b');assert.equal(a.status,'not-demonstrated-by-rectangle');assert.equal(a.maximumClearingUS,610000);assert.equal(a.backupDeviceId,'main');
 assert.equal(b.length,4);assert.ok(b.every(r=>r.backupDeviceId==='d1'&&r.maximumClearingUS===310000&&r.status==='pass-given-bounds'));assert.equal(y.tables[0].rows.length,6);assert.equal(y.readyForConstruction,false);
});
test('128 independent floating-point rectangle references',()=>{
 let maxRelative=0;for(let i=0;i<128;i++){
 const [p,t]=sample();t.rmsFactorPermille=1000+i;p.network.sending.voltageMV=range(220000+i*10,240000+i*10);const y=solve(p,t);
 for(const r of y.rows){
 const maxA=r.nodeId==='a'?Math.ceil(1000*p.network.sending.voltageMV.max/Math.hypot(60,13))/1000:Math.ceil(1000*p.network.sending.voltageMV.max/Math.hypot(140,16))/1000;
 const expected=maxA**2*(r.nodeId==='a'?.61:.31)*(t.rmsFactorPermille/1000)**2;
 const err=Math.abs(r.upperI2tA2S-expected)/expected;maxRelative=Math.max(maxRelative,err);assert.ok(err<1e-12);
 }
 }console.log('reference',JSON.stringify({cases:128,rows:768,maxRelative}));
});
test('exact capacity equality and one-unit decrease',()=>{
 const [p,t]=sample();p.network.sending.voltageMV=range(230000);p.network.sending.loop=loop(100);p.network.branches=[p.network.branches[0]];p.network.branches[0].phaseLoop=loop(100);p.network.branches[0].peLoop=loop(30);p.network.scenarios=[{...p.network.scenarios[0],faultLoop:loop(0)}];p.backupScenarios=p.backupScenarios.slice(0,1);p.backupScenarios[0].maximumClearingUS=1000000;p.sourceDevice.points.forEach(q=>{q.minimumOperationUS=990000;q.maximumClearingUS=1000000;});
 t.conductors=t.conductors.slice(0,1);for(const role of ['phase','pe'])t.conductors[0][role].sectionMilliMM2=10000;
 const y=solve(p,t);assert.equal(y.rows[0].exactDutyNumerator,y.rows[0].exactCapacityNumerator);assert.equal(y.rows[0].status,'pass-given-bounds');t.conductors[0].phase.sectionMilliMM2--;assert.equal(solve(p,t).rows[0].status,'not-demonstrated-by-rectangle');
});
test('missing limits, missing fault, coverage, duration and protection failures are retained',()=>{
 let [p,t]=sample();p.backupScenarios.pop();assert.equal(solve(p,t).rows.find(r=>r.nodeId==='b').status,'unresolved-backup-envelope');
 [p,t]=sample();p.network.scenarios.pop();assert.equal(solve(p,t).rows.filter(r=>r.status==='missing-fault-scenario').length,4);
 [p,t]=sample();p.sourceDevice.points[0].currentMA=4000000;assert.equal(solve(p,t).rows[0].status,'unresolved-backup-envelope');
 [p,t]=sample();t.conductors[0].phase.maximumAdiabaticUS=500000;assert.equal(solve(p,t).rows[0].status,'outside-adiabatic-duration');
 [p,t]=sample();p.backupScenarios[0].maximumClearingUS=609999;assert.equal(solve(p,t).rows[0].status,'backup-protection-not-demonstrated');
 [p,t]=sample();t.conductors.pop();assert.throws(()=>solve(p,t));
});
test('thermal input cannot replace the source-bound fault network or introduce accessors',()=>{
 const [p,t]=sample();assert.throws(()=>solve(p,{...t,network:p.network}));const u={...t};Object.defineProperty(u,'rmsFactorPermille',{get:()=>1000,enumerable:true});assert.throws(()=>solve(p,u));assert.throws(()=>solve(p,{conductors:t.conductors,rmsFactorPermille:1000}));});
