import test from 'node:test';
import {combinationMemberActionRows} from '../../dist/core/structural/combination-member-action-rows.js';
function exercise(rows){
 const check=(v,msg)=>{if(!v)throw Error(msg);};
 const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
 const clone=v=>JSON.parse(JSON.stringify(v));
 const evidence=[];
 for(const [n,h] of [[2,3],[3,3.5]]){
  const reports=[];
  for(const revised of [false,true]){
   const H=h+(revised?.5:0),sourceModelSHA256=(revised?'b':'a').repeat(64),sourceRevision=1+Number(revised);
   const cases=[{id:'A',N:10000,V:1000},{id:'B',N:4000,V:9000}];
   const results=cases.map(({id,N,V},i)=>{
    const modelSHA256=(i?'d':'c').repeat(64);
    return {id,request:{expectedModelSHA256:modelSHA256},result:{caseId:id,sourceModelSHA256,sourceRevision,modelSHA256,frameMembers:Array.from({length:n},(_,j)=>({id:'M'+j,objectId:'O'+j,from:'N'+j,to:'N'+(j+1),localAxes:[[0,0,1],[1,0,0],[0,1,0]],localEndForces:[-N,-V,0,0,0,-V*(n-j)*H,N,V,0,0,0,V*(n-j-1)*H]}))}};
   });
   const input={sourceModelSHA256,sourceRevision,results},sha='e'.repeat(64),snapshot=clone(input),table=rows(input,sha);
   check(table.length===2*n+1,'row count');
   check(table[0].length===22,'header count');
   for(const [i,row] of table.slice(1).entries()){
    const c=cases[Math.floor(i/n)],j=i%n;
    check(eq(row.slice(0,9),[sourceModelSHA256,sourceRevision,sha,c.id,(c.id==='A'?'c':'d').repeat(64),'M'+j,'O'+j,'N'+j,'N'+(j+1)]),'identity');
    check(eq(row.slice(10),[-c.N,-c.V,0,0,0,-c.V*(n-j)*H,c.N,c.V,0,0,0,c.V*(n-j-1)*H]),'signed end forces');
    check(row[10]+row[16]===0&&row[11]+row[17]===0&&Math.abs(row[15]+row[21]+row[17]*H)<1e-8,'analytical member equilibrium');
   }
   check(!table.slice(1).some(r=>r[10]===-10000&&r[11]===-9000),'fabricated envelope');
   check(eq(input,snapshot),'input mutated');
   let rejected=0;
   const corruptions=[
    x=>x.results[1].result.sourceRevision++,
    x=>x.results[1].result.frameMembers.pop(),
    x=>x.results[1].result.frameMembers.push(x.results[1].result.frameMembers[0]),
    x=>x.results[1].result.frameMembers[0].to='WRONG',
    x=>x.results[1].result.frameMembers[0].localEndForces[0]=null,
    x=>x.results[1].result.modelSHA256='f'.repeat(64),
    x=>x.results[1].id='A',
    x=>x.results[1].result.frameMembers[0].localAxes[0][0]=1
   ];
   for(const corrupt of corruptions){const bad=clone(input);corrupt(bad);let thrown=false;try{rows(bad,sha);}catch(e){thrown=e instanceof RangeError;}check(thrown,'negative accepted');rejected++;}
   reports.push({revised,storeyHeightM:H,rows:table.length-1,components:(table.length-1)*12,rejected,baseMomentsNm:[table[1][15],table[n+1][15]]});
  }
  evidence.push({storeys:n,reports});
 }
 return evidence;
}
test('simultaneous combination member rows preserve analytical signed actions and reject mixed topology',()=>{exercise(combinationMemberActionRows);});
