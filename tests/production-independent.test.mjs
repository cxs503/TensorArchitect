/** Independent integration regressions: errors, dimensional bindings, physical sheet scale and retained content. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {createDesignProduction,createProductionTask,runDesignProduction} from '../dist/core/design-production.js';
import {createProductionSheets,exportProductionSheetSVG,exportProductionSheetDXF} from '../dist/core/production-drawings.js';
import {createBuildingProject} from '../dist/core/building-project.js';
import {runProductionTool} from '../dist/core/production-tools.js';
import {validTime,validateFileNames} from '../dist/core/production-data.js';

const metadata={projectName:'独立交付验证',discipline:'site',taskId:'independent-1',revision:1,inputSHA256:'a'.repeat(64)};
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,a+' != '+b);

async function blockedByUnit(workspace){
  let result;
  try{result=await runDesignProduction(workspace);}catch(error){assert.match(error.message,/单位|unit/i);return;}
  assert.equal(result.tasks[1].status,'blocked');assert.match(result.tasks[1].error.message,/单位|unit/i);
}

test('independent production review: a failed overload check blocks unrelated downstream execution',async()=>{
  const w=createDesignProduction(),up=createProductionTask('electrical.distribution-tree',{taskId:'up',example:true}),down=createProductionTask('site.grading',{taskId:'down',example:true});
  up.input.circuits[0].protection.ratingA=1;down.dependsOn=['up'];w.tasks=[up,down];const r=await runDesignProduction(w);
  assert.equal(r.tasks[0].status,'requires-correction');assert.ok(r.tasks[0].result.issues.some(i=>i.severity==='error'));assert.equal(r.tasks[1].status,'blocked');assert.equal(r.tasks[1].result,null);
});

test('independent production review: a caller cannot rename kWh as metres on an upstream result',async()=>{
  const w=createDesignProduction(),up=createProductionTask('energy.operational.calculate',{taskId:'energy',example:true}),down=createProductionTask('plumbing.pump-input-power',{taskId:'pump',example:true});
  down.bindings=[{targetPath:['totalHeadM'],source:{kind:'task',id:'energy',path:['results','results','totals','electricDemandKWh'],unit:'m'},targetUnit:'m'}];w.tasks=[up,down];await blockedByUnit(w);
});

test('independent production review: correct source units cannot be assigned to a dimensionally different target field',async()=>{
  const w=createDesignProduction(),up=createProductionTask('energy.operational.calculate',{taskId:'energy',example:true}),down=createProductionTask('plumbing.pump-input-power',{taskId:'pump',example:true});
  down.bindings=[{targetPath:['totalHeadM'],source:{kind:'task',id:'energy',path:['results','results','totals','electricDemandKWh'],unit:'kWh'},targetUnit:'kWh'}];w.tasks=[up,down];await blockedByUnit(w);
});

test('independent production review: one missing parameter blocks its consumer while independent work proceeds',async()=>{
  const w=createDesignProduction();w.parameters=[{id:'head',label:'待补扬程',discipline:'plumbing',kind:'number',unit:'m',value:null,status:'missing',source:'',confirmedBy:'',note:''}];
  const needs=createProductionTask('plumbing.pump-input-power',{taskId:'pump',example:true}),independent=createProductionTask('site.grading',{taskId:'site',example:true});needs.bindings=[{targetPath:['totalHeadM'],source:{kind:'parameter',id:'head'},targetUnit:'m'}];w.tasks=[needs,independent];
  const r=await runDesignProduction(w);assert.equal(r.tasks[0].status,'blocked');assert.equal(r.tasks[1].status,'calculated');assert.equal(r.summary.missingParameterCount,1);assert.equal(r.readyForConstruction,false);
});

test('independent production review: a changed BIM revision invalidates a model-bound schedule task',async()=>{
  const p=createBuildingProject({floorCount:1}),w=createDesignProduction({project:p});w.tasks=[createProductionTask('architecture.schedules',{taskId:'architecture',project:p,example:true})];w.project.revision++;const r=await runDesignProduction(w);assert.equal(r.tasks[0].status,'stale');assert.equal(r.tasks[0].inputSHA256,null);assert.equal(r.tasks[0].result,null);
});

test('independent production review: solved frame cases retain large-displacement applicability diagnostics',async()=>{
  const task=createProductionTask('structure.frame3d.combinations',{taskId:'frame-warning',example:true});task.input.loadCases[0].nodalLoads[0].forces=[1000,-2000000,3000000];
  const result=await runProductionTool(task.toolId,task.input),caseDiagnostics=result.results.loadCases.flatMap(c=>c.diagnostics??[]);
  assert.ok(caseDiagnostics.length>0,'independent oracle: the raw frame result has applicability diagnostics');assert.ok(result.issues.length>0,'production must not discard the solver applicability diagnostics');
});

test('independent production review: a long table value survives all paper continuations with no dropped characters',()=>{
  const content='Q'.repeat(7000),columns=Array.from({length:8},(_,i)=>({key:'c'+i,label:'列'+i})),sheets=createProductionSheets({tables:[{id:'continued',title:'长内容分栏',columns,rows:[{c0:content}]}]},metadata);
  assert.ok(sheets.length>1);const drawn=sheets.flatMap(s=>s.primitives).filter(p=>p.type==='text'&&/^Q+$/.test(p.value)).map(p=>p.value).join('');assert.equal(drawn,content);
  const refs=sheets.flatMap(s=>s.sourceReferences);let next=0;for(const ref of refs){assert.equal(ref.rowIndex,0);assert.equal(ref.lineStart,next);next+=ref.lineCount;assert.deepEqual(ref.columnKeys,columns.map(c=>c.key));}
  for(const s of sheets)for(const p of s.primitives)for(const coordinate of p.type==='line'?[p.a,p.b]:[p.at])assert.ok(coordinate[0]>=0&&coordinate[0]<=420&&coordinate[1]>=0&&coordinate[1]<=297);
});

test('independent production review: physical geometry scale and SVG/DXF paper coordinates agree',()=>{
  const sheets=createProductionSheets({diagrams:[{id:'actual-geometry',title:'10 m × 5 m 实际矩形',kind:'geometry',units:'m',lines:[{a:[1000,2000],b:[1010,2000]},{a:[1010,2000],b:[1010,2005]},{a:[1010,2005],b:[1000,2005]},{a:[1000,2005],b:[1000,2000]}]}]},metadata),sheet=sheets[0],scale=sheet.sourceReferences[0].scale,geometry=sheet.primitives.filter(p=>p.layer==='GEOMETRY');
  assert.equal(sheet.modelSpaceUnit,'mm');near(Math.hypot(geometry[0].b[0]-geometry[0].a[0],geometry[0].b[1]-geometry[0].a[1])*scale/1000,10);near(Math.hypot(geometry[1].b[0]-geometry[1].a[0],geometry[1].b[1]-geometry[1].a[1])*scale/1000,5);
  const dxf=exportProductionSheetDXF(sheet).trimEnd().split('\n'),pairs=[];for(let i=0;i<dxf.length;i+=2)pairs.push([Number(dxf[i]),dxf[i+1]]);const entities=[];let entity=null,inEntities=false;for(let i=0;i<pairs.length;i++){const [code,value]=pairs[i];if(code===2&&value==='ENTITIES'){inEntities=true;continue;}if(!inEntities)continue;if(code===0){if(entity)entities.push(entity);if(value==='ENDSEC')break;entity={type:value,tags:{}};}else if(entity)entity.tags[code]=value;}
  const svg=exportProductionSheetSVG(sheet),svgLines=[...svg.matchAll(/<line x1="([^"]+)" y1="([^"]+)" x2="([^"]+)" y2="([^"]+)"/g)].map(m=>m.slice(1).map(Number)),dxfLines=entities.filter(e=>e.type==='LINE');assert.equal(svgLines.length,dxfLines.length);for(let i=0;i<dxfLines.length;i++){const t=dxfLines[i].tags;near(Number(t[10]),svgLines[i][0]);near(Number(t[20]),297-svgLines[i][1]);near(Number(t[11]),svgLines[i][2]);near(Number(t[21]),297-svgLines[i][3]);}
  assert.ok(pairs.some(([code,value],i)=>code===9&&value==='$INSUNITS'&&pairs[i+1][1]==='4'));
});

test('independent production review: every DXF symbol table header has a unique nonzero handle',()=>{
  const sheet=createProductionSheets({tables:[{id:'simple',title:'独立明细',columns:[{key:'value',label:'值'}],rows:[{value:12}]}]},metadata)[0],lines=exportProductionSheetDXF(sheet).trimEnd().split('\n'),pairs=[];for(let i=0;i<lines.length;i+=2)pairs.push([Number(lines[i]),lines[i+1]]);
  const headers=[];for(let i=0;i<pairs.length;i++)if(pairs[i][0]===0&&pairs[i][1]==='TABLE'){const tags={};for(let j=i+1;j<pairs.length&&pairs[j][0]!==0;j++)tags[pairs[j][0]]=pairs[j][1];headers.push(tags);}
  assert.deepEqual(headers.map(t=>t[2]).sort(),['LAYER','LTYPE','STYLE']);for(const t of headers)assert.ok(/^[A-Fa-f0-9]+$/.test(t[5]??'')&&Number.parseInt(t[5],16)>0,t[2]+' requires a valid TABLE handle');assert.equal(new Set(headers.map(t=>t[5])).size,headers.length);
});

test('independent production review: audit dates and delivery names are validated before normalization can hide errors',()=>{
  assert.throws(()=>validTime('2026-02-30T10:00:00Z'),/日期|时间|date/i);assert.equal(validTime('2024-02-29T10:00:00+08:00'),'2024-02-29T02:00:00.000Z');
  assert.throws(()=>validateFileNames([{name:'file.txt '}]),/路径|文件|空格/);assert.throws(()=>validateFileNames([{name:'Folder/a.txt'},{name:'folder/b.txt'}]),/冲突/);assert.throws(()=>validateFileNames([{name:'a.txt'},{name:'A.TXT'}]),/重复/);
});
