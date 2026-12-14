import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {exportProductionSheetDXF} from '../../../../dist/core/production-drawings.js';
import {save,read} from './host.mjs';
const [source,out]=process.argv.slice(2).map(s=>path.resolve(s));
await fs.mkdir(out,{recursive:true});
const drawings=[];
for(const [label,filename] of [['A','dependent-A.json'],['B','recovered-B.json']]){
  const {scene,report}=await read(path.join(source,filename));
  assert.equal(scene.units,'m');
  for(const obj of scene.objects){
    const pts=obj.geometry.points.map(([x,y])=>[x*1000,y*1000]),width=obj.geometry.width;
    const primitives=pts.slice(1).map((b,i)=>({type:'line',a:pts[i],b,layer:'SYSTEM'}));
    const k=Math.floor((pts.length-1)/2),[a,b]=[pts[k],pts[k+1]];
    const dx=b[0]-a[0],dy=b[1]-a[1],distance=Math.hypot(dx,dy);assert.ok(distance>0);
    const mid=[(a[0]+b[0])/2,(a[1]+b[1])/2],offset=[-dy/distance*width*500,dx/distance*width*500];
    primitives.push({type:'line',a:mid.map((v,i)=>v-offset[i]),b:mid.map((v,i)=>v+offset[i]),layer:'GEOMETRY'});
    primitives.push({type:'text',value:'Lincoln Park / '+obj.id+' / '+label+' / '+width.toFixed(2)+' m',at:[mid[0]+2000,mid[1]+2000],size:320,layer:'TEXT'},
      {type:'text',value:'设计宽度，现状净宽待测。任务书 r'+report.projectBasis.sourceRevision,at:[mid[0]+2000,mid[1]+1500],size:270,layer:'NOTE'});
    const bytes=Buffer.from(exportProductionSheetDXF({primitives}),'utf8'),name='Lincoln-'+label+'-'+obj.id+'.dxf';
    await fs.writeFile(path.join(out,name),bytes);
    drawings.push({name,sourceFile:filename,sceneHash:report.sceneHash,taskId:report.taskId,objectId:obj.id,widthM:width,centerlineVertices:pts.length,
      sha256:createHash('sha256').update(bytes).digest('hex')});
  }
}
await save(path.join(out,'index.json'),drawings);
