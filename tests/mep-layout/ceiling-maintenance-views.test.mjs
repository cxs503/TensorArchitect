import test from 'node:test';import assert from 'node:assert/strict';
import {buildCeilingMaintenanceViews as impl} from '../../dist/core/mep-layout/ceiling-maintenance-views.js';
import {rectangularZoneRelation as rel} from '../../dist/core/mep-layout/rectangular-zone-clearance.js';
test('maintenance projections retain actual SAT status and DXF dimensions',()=>{const count=(()=>{
let count=0;const ok=(v,m)=>{if(!v)throw Error(m);count++},near=(a,b)=>Math.abs(a-b)<1e-6;
for(const [s,o] of [[1,0],[1.5,10]])for(const [top,status] of [[3.05,'bare-envelope-conflict'],[2.9,'bare-boundary-review'],[2.6,'clear-for-declared-envelope']]){
 const a=[o,2,3],b=[o+4*s,2,3],lo=[o+s,1.9,top-.2*s],hi=[o+2*s,2.1,top];
 const bare=rel(a,b,.4,.2,lo,hi),wrapped=rel(a,b,.44,.24,lo,hi),margin=rel(a,b,.44,.24,lo.map(x=>x-.03),hi.map(x=>x+.03));
 const actual=bare.relation==='overlap'?'bare-envelope-conflict':bare.relation==='boundary-review'?'bare-boundary-review':wrapped.relation==='overlap'?'wrapping-envelope-conflict':wrapped.relation==='boundary-review'?'wrapping-boundary-review':margin.relation==='separated'?'clear-for-declared-envelope':'clearance-review';
 ok(actual===status,'SAT status');
 const q={units:'m',completeAccessVerified:false,engineeringApproved:false,readyForConstruction:false,projectId:'synthetic',projectRevision:1,projectSHA256:'0'.repeat(64),maintenanceInputsSHA256:'1'.repeat(64),locatorSHA256:'2'.repeat(64),location:{objectId:'E'},checks:[{zoneWorldMinM:lo,zoneWorldMaxM:hi,segmentWorldStartM:a,segmentWorldEndM:b,zone:{id:'Z',hostId:'E',levelId:'L'},segmentId:'D',segmentLevelId:'L',status:actual}]};
 const snapshot=JSON.stringify(q),out=impl(q);
 ok(out.files.length===3,'three files');ok(JSON.stringify(q)===snapshot,'immutable');
 for(const v of out.index.views){ok(v.status===status,'status');const f=out.files.find(x=>x.name===v.name),lines=f.content.trimEnd().split('\n'),ents=[];let e=null;for(let j=0;j<lines.length;j+=2){const [k,z]=[lines[j],lines[j+1]];if(k==='0'){e={kind:z};ents.push(e)}else if(e)e[k]=z;}const L=ents.filter(x=>x.kind==='LINE'),C=ents.filter(x=>x.kind==='CIRCLE');ok(L.length===(v.projectedPoint?4:5)&&C.length===(v.projectedPoint?1:0),'actual entities');ok(near(+L[0]['10'],v.zoneMinMm[0])&&near(+L[0]['20'],v.zoneMinMm[1])&&near(+L[0]['11'],v.zoneMaxMm[0]),'actual coordinates');const p=v.projectedPoint?C[0]:L[4];ok(near(+p['10'],v.centrelineStartMm[0])&&near(+p['20'],v.centrelineStartMm[1]),'centreline coordinates');}
 q.checks[0].zone.hostId='foreign';let refused=false;try{impl(q)}catch{refused=true}ok(refused,'foreign host');
}
return count;
})();assert.equal(count,96);});
