import test from 'node:test';
import assert from 'node:assert/strict';
import {createBuildingProject} from '../dist/core/building-project.js';
import {buildingViewFaces,projectBuildingFaces,rasterizeBuildingFaces,BuildingViewer} from '../dist/building-viewer.js';
import {deriveStairGeometry} from '../dist/core/building-stairs.js';

const RAD=Math.PI/180;
const inside=(p,poly)=>{let hit=false;for(let i=0,j=poly.length-1;i<poly.length;j=i++){const a=poly[i],b=poly[j];if((a.y>p.y)!==(b.y>p.y)&&p.x<(b.x-a.x)*(p.y-a.y)/(b.y-a.y)+a.x)hit=!hit;}return hit;};
const visible=(raster,faces,x,y)=>faces[raster.owners[Math.floor(y)*raster.width+Math.floor(x)]];

test('full roof hides internal walls at every sampled roof point and object picking follows visible geometry',()=>{
 const project=createBuildingProject(),before=structuredClone(project),building=project.buildings[0],top=project.levels.filter(l=>l.buildingId===building.id).sort((a,b)=>b.elevation-a.elevation)[0];
 let oldIncorrect=0,total=0;
 for(const [yaw,pitch] of [[-35,33],[45,38],[145,52]]){
   const {faces,projectPoint}=projectBuildingFaces(buildingViewFaces(project),project.site,{width:720,height:500,yaw:yaw*RAD,pitch:pitch*RAD});
   const raster=rasterizeBuildingFaces(faces,720,500,{outlines:true}),old=[...faces].sort((a,b)=>a.points.reduce((n,v)=>n+v.depth,0)/a.points.length-b.points.reduce((n,v)=>n+v.depth,0)/b.points.length);
   for(let x=2;x<building.width-2;x+=2)for(let y=2;y<building.depth-2;y+=2){
     const point=projectPoint([building.x+x,building.y+y,top.elevation+top.height]);
     const last=old.filter(f=>inside(point,f.points)).at(-1);if(yaw===-35&&last.meshKind!=='roof')oldIncorrect++;
     const face=visible(raster,faces,point.x,point.y);assert.equal(face.meshKind,'roof',`roof hidden at yaw=${yaw}, x=${x},y=${y}`);assert.equal(face.id,top.id);total++;
     const selected=BuildingViewer.prototype.pick3D.call({width:720,height:500,rasterFrame:{...raster,faces}},point);assert.deepEqual(selected,{kind:'levels',id:top.id});
   }
 }
 assert.ok(oldIncorrect>0,'fixture must reproduce the old whole-face painter failure');assert.equal(total,252);assert.deepEqual(project,before);
});

test('depth is compared per pixel when face depth orders cross, independent of submission order',()=>{
 const rect=(left,right,fill,id)=>({id,kind:'walls',fill,points:[{x:1,y:1,depth:left},{x:19,y:1,depth:right},{x:19,y:19,depth:right},{x:1,y:19,depth:left}]});
 const a=rect(9,1,'#ff0000','A'),b=rect(1,9,'#0000ff','B');
 for(const faces of [[a,b],[b,a]]){const r=rasterizeBuildingFaces(faces,20,20,{outlines:false});assert.equal(visible(r,faces,3,10).id,'A');assert.equal(visible(r,faces,16,10).id,'B');assert.deepEqual(Array.from(r.data.slice((10*20+3)*4,(10*20+3)*4+3)),[255,0,0]);assert.deepEqual(Array.from(r.data.slice((10*20+16)*4,(10*20+16)*4+3)),[0,0,255]);}
});

test('glass behind an opaque roof cannot paint over it; visible glass is composited in front',()=>{
 const face=(depth,fill,id,alpha=1)=>({id,kind:id==='roof'?'levels':'openings',fill,alpha,points:[{x:1,y:1,depth},{x:9,y:1,depth},{x:9,y:9,depth},{x:1,y:9,depth}]});
 const roof=face(5,'#aabbcc','roof'),behind=face(3,'#112233','glass',.75),front=face(7,'#112233','glass',.75);
 let faces=[behind,roof],r=rasterizeBuildingFaces(faces,10,10,{outlines:false});assert.equal(visible(r,faces,5,5).id,'roof');assert.deepEqual(Array.from(r.data.slice(55*4,55*4+3)),[170,187,204]);
 faces=[roof,front];r=rasterizeBuildingFaces(faces,10,10,{outlines:false});assert.equal(visible(r,faces,5,5).id,'glass');assert.deepEqual(Array.from(r.data.slice(55*4,55*4+3)),[55,72,89]);
});

test('explicit cutaway clips shared faces at the selected floor plus 1.2 metres and reveals interior space',()=>{
 const project=createBuildingProject(),level=project.levels[1],surfaces=buildingViewFaces(project,{levelId:level.id,cutaway:true});
 assert.ok(surfaces.every(f=>f.points.every(p=>p[2]<=level.elevation+1.2+1e-8)));assert.equal(surfaces.some(f=>f.meshKind==='roof'),false);
 const {faces}=projectBuildingFaces(surfaces,project.site,{width:640,height:440,pitch:55*RAD}),r=rasterizeBuildingFaces(faces,640,440,{outlines:false});
 const counts=new Map();for(const owner of r.owners){if(owner<0)continue;const kind=faces[owner].kind;counts.set(kind,(counts.get(kind)||0)+1);}assert.ok(counts.get('spaces')>100);assert.ok(counts.get('walls')>100);
});

test('upper-storey view leaves the real stair opening uncovered and exposes the shared mid-landing',()=>{
 const p=createBuildingProject(),s=deriveStairGeometry(p).stairs[0],l=p.levels.find(v=>v.id===s.toLevelId),b=p.buildings.find(v=>v.id===s.buildingId),surfaces=buildingViewFaces(p,{levelId:l.id,cutaway:true});
 assert.ok(surfaces.some(f=>f.meshKind==='stair-flight'));assert.ok(surfaces.some(f=>f.meshKind==='stair-landing'));
 const h=s.opening,point={x:b.x+h.x+h.width/2,y:b.y+h.y+h.depth/2};
 for(const surface of surfaces.filter(f=>f.kind==='spaces'&&f.points.every(v=>Math.abs(v[2]-(l.elevation+.012))<1e-7)))assert.equal(inside(point,surface.points.map(v=>({x:v[0],y:v[1]}))),false,'decorative space fill must not cap a floor penetration');
 const landing=s.landings[0],{faces,projectPoint}=projectBuildingFaces(surfaces,p.site,{width:900,height:650,pitch:89*RAD,yaw:0}),r=rasterizeBuildingFaces(faces,900,650,{outlines:false}),screen=projectPoint([b.x+landing.x+landing.width/2,b.y+landing.y+landing.depth/2,landing.topElevation]);
 assert.equal(visible(r,faces,screen.x,screen.y).meshKind,'stair-landing');
 const selected=BuildingViewer.prototype.pick3D.call({width:900,height:650,rasterFrame:{...r,faces}},screen);assert.deepEqual(selected,{kind:'spaces',id:s.lowerSpaceId});
});
