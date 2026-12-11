import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {hashJSON} from '../../dist/core/production-data.js';
import {measureFinishMaterialVariation as compare} from '../../dist/core/cost/finish-material-variation.js';
const near=(a,b)=>assert.ok(Math.abs(a-b)<=Math.max(1e-8,Math.abs(b)*1e-12),a+' != '+b);
const quote=valuePerM3=>({valuePerM3,source:'synthetic quote',region:'synthetic region',date:'2026-12-11'});
const layer=(id,materialId,thicknessM,wasteFraction,value)=>({id,materialId,thicknessM,wasteFraction,source:'synthetic assembly',rate:value===null?null:quote(value)});
function fixture(){
  const project={format:'tensorarchitect-building',schemaVersion:2,units:'m',id:'P',revision:1,buildings:[{id:'B',x:10,y:20,width:30,depth:20}],levels:[{id:'L',buildingId:'B',elevation:5,height:4}],spaces:[{id:'R',levelId:'L',x:2,y:3,width:6,depth:4},{id:'OTHER',levelId:'L',x:12,y:3,width:2,depth:2}]};
  const face=(offsetM,exclusions,layers)=>({offsetM,elevationSource:'synthetic elevation',exclusions,measurementSource:'synthetic quantity',finishSource:'synthetic finish',layers});
  const options={expectedRevision:1,currency:'CNY',selections:[{spaceId:'R',requiredClearHeightM:3,clearHeightSource:'synthetic target',floor:face(.2,[{id:'H',x:1,y:1,width:2,depth:1,source:'synthetic opening'}],[layer('F1','TILE',.02,.1,1000),layer('F2','SCREED',.05,0,200)]),ceiling:face(3.5,[],[layer('C1','BOARD',.025,.2,800)])}]};
  return {project,options};
}
async function bind(f){f.options.expectedRevision=f.project.revision;f.options.expectedProjectSHA256=await hashJSON(f.project);f.expectedOptionsSHA256=await hashJSON(f.options);return f;}
const run=async (a,b)=>compare({before:await bind(a),after:await bind(b)});
test('independent quantity-rate decomposition and material replacement, removal, addition',async()=>{
  const a=fixture(),b=structuredClone(a);b.project.spaces[0].width=7;b.project.revision++;const s=b.options.selections[0];s.floor.layers[0].rate.valuePerM3=1100;s.floor.layers.splice(1,1);s.floor.layers.push(layer('F3','MORTAR',.04,0,250));s.ceiling.layers[0].materialId='PANEL';s.ceiling.layers[0].rate=quote(900);
  const r=await run(a,b),l=id=>r.lines.find(x=>x.layerId===id);near(l('F1').delta,145.2);near(l('F1').quantityEffect,88);near(l('F1').rateEffect,57.2);near(l('F2').delta,-220);near(l('F3').delta,260);near(l('C1').delta,180);assert.equal(l('C1').kind,'replaced');assert.equal(l('C1').quantityEffect,null);near(r.completeDelta,365.2);near(r.pricedEffects.residual,0);near(r.materialQuantities.find(m=>m.materialId==='BOARD').procurementDeltaM3,-.72);near(r.materialQuantities.find(m=>m.materialId==='PANEL').procurementDeltaM3,.84);assert.equal(r.wholeProjectBudget,null);assert.equal(r.readyForConstruction,false);
});
test('120 independent parametric hand-reference cases',async()=>{
  let maxDelta=0,maxEffect=0;for(let i=0;i<120;i++){
    const a=fixture(),b=structuredClone(a),w=5+i*.025,h=.5+i*.01,t=.005+i*.0002,p=800+i*3; b.project.spaces[0].width=w;b.project.revision++;const s=b.options.selections[0];s.floor.exclusions[0].width=h;s.floor.layers[0].thicknessM=t;s.floor.layers[0].rate.valuePerM3=p;
    const r=await run(a,b),q=(w*4-h)*t*1.1,oldQ=22*.02*1.1,expected=q*p+(w*4-h)*.05*200+w*4*.025*1.2*800-1280;
    maxDelta=Math.max(maxDelta,Math.abs(r.completeDelta-expected));near(r.completeDelta,expected);const l=r.lines.find(x=>x.layerId==='F1');near(l.quantityEffect,(q-oldQ)*1000);near(l.rateEffect,q*(p-1000));maxEffect=Math.max(maxEffect,Math.abs(l.quantityEffect-(q-oldQ)*1000),Math.abs(l.rateEffect-q*(p-1000)));
  }console.log(JSON.stringify({cases:120,maxDeltaCNY:maxDelta,maxEffectCNY:maxEffect}));
});
test('unpriced retained, removed, added and replacement never become zero-priced savings',async()=>{
  const a=fixture(),b=structuredClone(a);a.options.selections[0].floor.layers[0].rate=null;a.options.selections[0].floor.layers[1].rate=null;b.options.selections[0].floor.layers.splice(1,1);b.options.selections[0].floor.layers.push(layer('F3','MORTAR',.04,0,null));b.options.selections[0].ceiling.layers[0].materialId='PANEL';b.options.selections[0].ceiling.layers[0].rate=null;
  const r=await run(a,b);assert.equal(r.completeDelta,null);assert.equal(r.unknown.length,4);assert.equal(r.lines.every(l=>l.delta===null),true);assert.equal(r.comparablePricedDelta,0);assert.equal(r.before.selectedMaterialTotal,null);assert.equal(r.after.selectedMaterialTotal,null);assert.equal(r.unknown.find(l=>l.layerId==='F2').afterUnpriced,false);
});
test('explicit scope, revision, currency, project identity and independent option digest checks',async()=>{
  const mutations=[b=>b.project.id='Q',b=>b.options.currency='USD',b=>b.project.spaces[0].width=7,b=>b.project.revision=0,b=>{b.project.spaces[0].id='NEW';b.options.selections[0].spaceId='NEW';b.project.revision++;},b=>b.options.selections.push(b.options.selections[0]),b=>b.options.selections[0].floor.layers[0].rate.valuePerM3=-1];for(const mutate of mutations){const a=fixture(),b=structuredClone(a);mutate(b);await assert.rejects(run(a,b));}
  const a=await bind(fixture()),b=await bind(fixture());b.options.selections[0].floor.layers[0].rate.valuePerM3++;await assert.rejects(compare({before:a,after:b}),/stale finish options/);b.expectedOptionsSHA256=await hashJSON(b.options);b.project.spaces[0].width++;await assert.rejects(compare({before:a,after:b}),/stale project/);
});
test('actual model and options saved/reopened, stale versions rejected, same-revision price-only edits supported',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'material-variation-'));try{const a=await bind(fixture()),b=structuredClone(a),file=join(dir,'snapshot.json');writeFileSync(file,JSON.stringify(b));let saved=JSON.parse(readFileSync(file));saved.options.selections[0].floor.layers[0].rate=quote(1200);await assert.rejects(compare({before:a,after:saved}),/stale/);await bind(saved);writeFileSync(file,JSON.stringify(saved));const r=await compare({before:a,after:JSON.parse(readFileSync(file))});near(r.completeDelta,96.8);near(r.pricedEffects.quantityEffect,0);near(r.pricedEffects.rateEffect,96.8);assert.equal(r.before.projectSHA256,r.after.projectSHA256);assert.notEqual(r.before.optionsSHA256,r.after.optionsSHA256);saved.project.spaces[0].width=7;saved.project.revision++;await bind(saved);writeFileSync(file,JSON.stringify(saved));const revised=await compare({before:a,after:JSON.parse(readFileSync(file))});near(revised.completeDelta,26*.02*1.1*1200+26*.05*200+28*.025*1.2*800-1280);assert.notEqual(r.inputsSHA256,revised.inputsSHA256);}finally{rmSync(dir,{recursive:true,force:true});}
});

// Same-scope material budget option acceptance.
import "./finish-budget-options.test.mjs";
