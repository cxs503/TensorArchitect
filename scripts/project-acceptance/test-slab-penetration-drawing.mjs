import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {createBuildingProject,normalizeBuildingProject} from '../../dist/core/building-project.js';
import {emptyBimData} from '../../dist/core/bim-schema.js';
import {hashJSON,sha256} from '../../dist/core/production-data.js';
import {createSlabPenetrationDrawing} from '../../dist/core/mep-layout/slab-penetration-drawing.js';
const src='Independent synthetic geometry and explicit allowances';
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,`${a} != ${b}`);
const rect=(x,y,w,d)=>[[x,y],[x+w,y],[x+w,y+d],[x,y+d]];
function fixture(name,floors,d,hole){
 const p=createBuildingProject({floorCount:floors});p.id=name;p.schemaVersion=2;p.bim=emptyBimData();
 const levelId=p.levels[0].id;const base={levelId,typeId:null,materialId:null,phase:'new',locked:false,description:src,classification:null,properties:[]};
 p.bim.systems.push({id:'water',name:'Water',discipline:'plumbing',description:src});
 for(const [id,x] of [['changed',2],['independent',5]])p.bim.elements.push({...base,id,name:id,category:'pipe',systemId:'water',geometry:{kind:'segment',start:[x,2,0],end:[x,2,3],section:'circle',diameter:d,wallThickness:.004}});
 p.bim.elements.push({...base,id:'slab',name:'Slab',category:'slab',systemId:null,geometry:{kind:'extrusion',profile:rect(0,0,8,5),holes:[rect(2-hole/2,2-hole/2,hole,hole),rect(5-hole/2,2-hole/2,hole,hole)],z:1,height:.2}});
 return normalizeBuildingProject(p);
}
const request=async p=>({project:p,expectedProjectSHA256:await hashJSON(p),crossings:['changed','independent'].map(pipeId=>({pipeId,slabId:'slab',geometrySource:src,insulationM:.02,insulationSource:src,radialAllowanceM:.01,allowanceSource:src}))});
for(const [name,floors,d,hole,shift] of [['residential',2,.08,.20,.10],['office',3,.12,.26,.15]])test(name,async()=>{
 const p=fixture(name,floors,d,hole),initial=JSON.stringify(p),req=await request(p),a=await createSlabPenetrationDrawing(req);const q=structuredClone(p);q.revision++;q.bim.elements.find(e=>e.id==='changed').geometry.end[0]+=shift;
 const newer=normalizeBuildingProject(q),b=await createSlabPenetrationDrawing(await request(newer));
 assert.equal(a.files.length,7);assert.equal(b.files.length,7);assert.equal(a.manifest.entries[0].status,'clear-for-declared-crossing');assert.notEqual(b.manifest.entries[0].status,'clear-for-declared-crossing');
 near(a.manifest.entries[0].openingWidthM,d+.06);near(b.manifest.entries[0].openingWidthM,(d+.06)*Math.hypot(1,shift/3)+shift*.2/3);
 near(a.manifest.entries[1].openingWidthM,b.manifest.entries[1].openingWidthM);assert.equal(a.manifest.entries[1].checkSHA256,b.manifest.entries[1].checkSHA256);assert.deepEqual(a.manifest.entries[1].views.map(v=>v.groups),b.manifest.entries[1].views.map(v=>v.groups));
 for(const pack of [a,b])for(const f of pack.files)assert.equal(await sha256(f.content),f.sha256);
 assert.equal(JSON.stringify(p),initial);assert.equal(b.manifest.engineeringApproved,false);
 await assert.rejects(createSlabPenetrationDrawing({...req,project:newer}),/pin/);await assert.rejects(createSlabPenetrationDrawing({...req,crossings:[...req.crossings,req.crossings[0]]}),/重复/);
 const missing=structuredClone(req);delete missing.crossings[0].insulationM;const c=await createSlabPenetrationDrawing(missing);assert.equal(c.manifest.entries[0].status,'blocked');assert.equal(c.manifest.entries[0].views.length,0);assert.equal(c.manifest.entries[1].status,'clear-for-declared-crossing');assert.equal(c.files.length,4);
 if(process.env.PENETRATION_OUT){for(const [tag,pack] of [['before',a],['after',b]]){const dir=`${process.env.PENETRATION_OUT}/${name}/${tag}`;await mkdir(dir,{recursive:true});for(const f of pack.files)await writeFile(dir+'/'+f.name,f.content);await writeFile(dir+'/manifest.json',JSON.stringify(pack.manifest));}}
 console.log(JSON.stringify({name,before:a.manifest.entries[0].openingWidthM,after:b.manifest.entries[0].openingWidthM,status:b.manifest.entries[0].status,independent:b.manifest.entries[1].status,files:a.files.length+b.files.length}));
});
