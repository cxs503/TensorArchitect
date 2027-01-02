import {writeFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {buildFinishWallMaterialSections,buildFinishRevealMaterialSections} from '../../dist/core/interiors/finish-material-schedule.js';
const dir=mkdtempSync(join(tmpdir(),'ta-section-receive-'));
try {
function fixture(revision,span,depth,thicknesses){
 const bind={projectId:'synthetic-cross-'+span,projectRevision:revision,projectSHA256:'project-'+revision,optionsSHA256:'options-'+revision,sourceBindingsSHA256:'source-'+revision};
 const identity={levelId:'L2',spaceId:'R2',wallId:'W2'};
 const row={...identity,side:'left',edge:0,scheduleRowIndex:1,role:'wall',sourceObjectIds:['W2'],drawingFiles:['wall.dxf'],specificationStatus:'confirmed',specificationSource:'synthetic reviewed assembly',layers:thicknesses.map((thicknessMm,i)=>({materialId:'M'+i,description:'Synthetic layer',source:'synthetic',thicknessMm}))};
 const reveal={...row,scheduleRowIndex:2,role:'reveal',sourceObjectIds:['W2','O2'],drawingFiles:['reveal.dxf'],layers:[{materialId:'R',description:'Synthetic reveal',source:'synthetic',thicknessMm:3.5}]};
 const material={schema:'reviewed-finish-material-schedule/v1',...bind,rows:[row,reveal]};
 const delivery={schedule:bind,wallElevations:{schema:'reviewed-finish-wall-elevations/v1',...bind,faces:[{...identity,side:'left',edge:0,name:'wall.dxf',originWorldM:[5,-8,6],axisWorldXY:[0,1],rows:[{index:1,role:'wall'}],patches:[{role:'wall',scheduleRowIndex:1,localVerticesM:[[0,0],[4,0],[4,4],[0,4]],areaM2:16,firstEntityOrdinal:1}]}]},revealDevelopments:{...bind,patches:[{...identity,scheduleRowIndex:2,openingId:'O2',openingEdge:'start',name:'reveal.dxf',localVerticesM:[[0,0],[depth,0],[depth,2],[0,2]],areaM2:depth*2}]}};
 return {delivery,material,requests:[{id:'cut',source:'synthetic reviewed cut',scheduleRowIndex:1,sM:1,zFromM:.2,zToM:.2+span}]};
}
const manifest=[];
for(const [id,span,depth,t] of [['A',.77,.18,[1.25,9,14]],['B',2.15,.29,[2,6.25,10,20]]]){
 const a=fixture(1,span,depth,t),b=fixture(2,span+.1,depth,[...t.slice(0,-1),t.at(-1)+3]);
 const wall=x=>buildFinishWallMaterialSections(x.delivery,x.material,x.requests),rev=x=>buildFinishRevealMaterialSections(x.delivery,x.material);
 for(const [v,x,span2,ts] of [[1,a,span,t],[2,b,span+.1,[...t.slice(0,-1),t.at(-1)+3]]]){
  for(const [type,o,expected] of [['wall',wall(x),[span2*1000,...ts,ts.reduce((a,b)=>a+b,0)]],['reveal',rev(x),[depth*1000,3.5,3.5]]]){
   assert.equal(o.index.sections.length,1);assert.equal(o.index.readyForConstruction,false);
   const section=o.index.sections[0];const file=id+'-'+v+'-'+type+'.dxf';writeFileSync(dir+'/'+file,o.files.find(f=>f.name===section.name).content);manifest.push({file,expected,section});
  }
 }
 assert.equal(rev(a).files[0].content,rev(b).files[0].content);
 assert.throws(()=>buildFinishWallMaterialSections(b.delivery,a.material,b.requests),/revision mismatch/);
 assert.throws(()=>buildFinishRevealMaterialSections(b.delivery,a.material),/revision mismatch/);
 b.material.rows[0].layers[0].thicknessMm=null;assert.equal(wall(b).index.blocked[0].reason,'missing-layer-thickness');assert.equal(rev(b).index.sections.length,1);
}
writeFileSync(dir+'/manifest.json',JSON.stringify(manifest,null,2));console.log('generated',manifest.length);
execFileSync(process.env.PYTHON || 'python3',['-c',String.raw`from pathlib import Path
import json,ezdxf,math,sys
p=Path(sys.argv[1]);a=json.loads((p/'manifest.json').read_text());n=0
for item in a:
 doc=ezdxf.readfile(p/item['file']);m=list(doc.modelspace());assert doc.units==4,(item['file'],doc.units)
 for d,expected in zip(item['section']['dimensions'],item['expected'],strict=True):
  start=d['firstEntityOrdinal']-1; x,y,z,label=m[start:start+4];assert [q.dxftype() for q in (x,y,z,label)]==['LINE','LINE','LINE','TEXT'];assert math.isclose(z.dxf.start.distance(z.dxf.end),expected,abs_tol=1e-6);assert label.dxf.text==d['label'];n+=1
 ordinal=item['section']['dimensions'][0]['firstEntityOrdinal']+2
 label=m[ordinal];old=label.dxf.text;label.dxf.text=old+' EDIT';output=p/('edited-'+item['file']);doc.saveas(output);d2=ezdxf.readfile(output);assert d2.units==4;assert list(d2.modelspace())[ordinal].dxf.text==old+' EDIT'
 print(item['file'],'units mm; saved/reopened',len(m),'entities')
assert n==34 and len(a)==8
print('checked',n,'dimensions;',len(a),'edit/save/reopen')`,dir],{stdio:'inherit'});
} finally {rmSync(dir,{recursive:true,force:true});}
