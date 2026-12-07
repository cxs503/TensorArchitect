/** Atomic architectural commands. The normalizer rebuilds grid/host/room/type dependencies. */
import {normalizeBuildingProject} from './building-project.js';
import {createBimProject,listBimObjects,bimQuantities} from './bim-model.js';
import {emptyAuthoringData,AUTHORING_COLLECTIONS,deriveAuthoringObjects,authoringObjectRefs} from './bim-authoring.js';
const clone=v=>structuredClone(v),same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const keys=(v,a,label)=>{if(!v||typeof v!=='object'||Array.isArray(v))throw new TypeError(label+' 须为对象');for(const k of Object.keys(v))if(!a.includes(k))throw new TypeError(label+' 未知字段 '+k);};
export function enableAuthoring(input){const p=normalizeBuildingProject(input);if(!p.bim)throw new RangeError('请先启用 BIM');if(p.bim.authoring)return p;p.bim.authoring=emptyAuthoringData();p.revision++;return normalizeBuildingProject(p);}
function assertLocks(before,after,commands,allowUnlock){
  const old=before.bim.authoring??emptyAuthoringData(),next=after.bim.authoring??emptyAuthoringData();
  for(const name of AUTHORING_COLLECTIONS)for(const item of old[name]){
    const parent=before.buildings.find(b=>b.id===item.buildingId),level=before.levels.find(l=>l.id===item.levelId),building=before.buildings.find(b=>b.id===level?.buildingId),host=old.walls.find(w=>w.id===item.wallId),hostLevel=before.levels.find(l=>l.id===host?.levelId),hostBuilding=before.buildings.find(b=>b.id===hostLevel?.buildingId);
    const explicitlyUnlocked=allowUnlock&&commands.some(c=>c.collection===name&&c.id===item.id&&c.op==='update'&&c.changes?.locked===false),locked=(item.locked&&!explicitlyUnlocked)||parent?.locked||level?.locked||building?.locked||host?.locked||hostLevel?.locked||hostBuilding?.locked;
    if(locked&&!same(item,next[name].find(x=>x.id===item.id)))throw new RangeError('修改影响锁定创作对象 '+item.id);
  }
  const oldObjects=deriveAuthoringObjects(before),newObjects=new Map(deriveAuthoringObjects(after).map(v=>[v.id,v]));
  for(const o of oldObjects){const l=before.levels.find(l=>l.id===o.levelId),b=before.buildings.find(b=>b.id===l.buildingId),w=old.walls.find(w=>w.id===o.hostId),unlocked=allowUnlock&&commands.some(c=>c.op==='update'&&c.id===o.id&&c.changes?.locked===false);if((o.locked&&!unlocked)||l.locked||b.locked||w?.locked){const n=newObjects.get(o.id);if(!n||!same(o.mesh.vertices,n.mesh.vertices)||!same(o.materialLayers,n.materialLayers))throw new RangeError('关联修改影响锁定构件 '+o.id);}}
  for(const o of deriveAuthoringObjects(after)){const l=after.levels.find(l=>l.id===o.levelId),b=after.buildings.find(b=>b.id===l.buildingId),previous=oldObjects.find(v=>v.id===o.id);if((l.locked||b.locked)&&(!previous||!same(previous.mesh.vertices,o.mesh.vertices)))throw new RangeError('不能向锁定楼层/建筑添加或修改创作构件 '+o.id);}
  for(const l of before.levels)if((l.locked||before.buildings.find(b=>b.id===l.buildingId)?.locked)&&!same(l,after.levels.find(x=>x.id===l.id)))throw new RangeError('不能修改锁定楼层 '+l.id);
  for(const w of before.walls)if(w.locked&&!same(w,after.walls.find(x=>x.id===w.id)))throw new RangeError('层高修改影响锁定基础墙 '+w.id);
}
export function applyAuthoringCommands(input,commands,{expectedRevision,allowUnlock=false}={}){
  const before=normalizeBuildingProject(input);if(!before.bim)throw new RangeError('请先启用 BIM');if(expectedRevision!==undefined&&expectedRevision!==before.revision)throw new RangeError('创作修改起点已过期');if(!Array.isArray(commands)||!commands.length||commands.length>300)throw new RangeError('创作命令须为 1–300 项');
  const out=clone(before);out.bim.authoring??=emptyAuthoringData();
  for(const c of commands){keys(c,['op','collection','id','value','changes','cascade'],'创作命令');
    if(c.op==='setLevel'){
      const level=out.levels.find(l=>l.id===c.id);if(!level)throw new RangeError('待修改楼层不存在');keys(c.changes,['height','elevation','slabThickness'],'楼层修改');if(c.cascade!==undefined&&typeof c.cascade!=='boolean')throw new TypeError('楼层级联须为布尔值');const oldHeight=level.height,oldElevation=level.elevation,oldClear=level.height-level.slabThickness;Object.assign(level,clone(c.changes));
      if(c.cascade){const delta=level.height-oldHeight+level.elevation-oldElevation;for(const l of out.levels)if(l.buildingId===level.buildingId&&l.id!==level.id&&l.elevation>oldElevation)l.elevation+=delta;}
      const newClear=level.height-level.slabThickness;for(const w of out.walls)if(w.levelId===level.id&&Math.abs(w.height-oldClear)<1e-8)w.height=newClear;continue;
    }
    if(!AUTHORING_COLLECTIONS.includes(c.collection))throw new RangeError('不支持的创作集合');const items=out.bim.authoring[c.collection],target=c.op==='add'?c.value?.id:c.id,index=items.findIndex(v=>v.id===target);
    if(c.op==='add'){if(index>=0)throw new RangeError('创作 ID 已存在 '+target);items.push(clone(c.value));}
    else if(c.op==='update'){if(index<0)throw new RangeError('创作对象不存在 '+target);if(!c.changes||typeof c.changes!=='object'||Array.isArray(c.changes))throw new TypeError('创作修改字段须为对象');if('id'in c.changes)throw new RangeError('稳定创作 ID 不能改写');if('locked'in c.changes&&!allowUnlock)throw new RangeError('锁定状态须显式修改');Object.assign(items[index],clone(c.changes));}
    else if(c.op==='remove'){if(index<0)throw new RangeError('创作对象不存在 '+target);items.splice(index,1);}
    else throw new RangeError('不支持的创作操作');
  }
  const result=normalizeBuildingProject(out);assertLocks(before,result,commands,allowUnlock);result.revision=before.revision+1;result.provenance.geometryReviewed=false;return result;
}
export function authoringQuantities(project){const p=normalizeBuildingProject(project);return bimQuantities(p,{objectIds:authoringObjectRefs(p).map(o=>o.id)});}
export function defaultAuthoringWall(project,{id='AW-'+crypto.randomUUID(),levelId=project.levels[0]?.id,startNodeId,endNodeId,name='自由墙'}={}){return {id,name,levelId,startNodeId,endNodeId,thickness:.2,heightMode:'level',height:3,typeId:null,materialId:null,kind:'external',locked:false,phase:'new'};}
export function defaultAuthoringOpening(project,{id='AO-'+crypto.randomUUID(),wallId=project.bim?.authoring?.walls[0]?.id,kind='window'}={}){return {id,name:kind==='door'?'门':'窗',wallId,kind,anchor:'ratio',offset:.5,width:kind==='door'?1:1.5,height:kind==='door'?2.1:1.2,sill:kind==='door'?0:.9,typeId:null,materialId:null,locked:false,phase:'new'};}

/** Fixed reproducible non-rectangular acceptance fixture, not a real commissioned design. */
export function createAuthoringDemoProject({name='斜墙庭院教学楼 · 参数联动验收',floorCount=3,id='TA-AUTHORING-ACCEPTANCE'}={}){
  const p=createBimProject({name,width:28,depth:20,floorCount,id});p.spaces=[];p.walls=[];p.openings=[];p.program=[];p.bim.authoring=emptyAuthoringData();p.bim.suppressedDerivedIds=p.levels.map(l=>'slab-'+l.id);
  p.bim.materials=[{id:'AM-BRICK',name:'砌体 · 验收假设',color:'#c5b59c',density:1800,unitCost:350,carbonFactor:.15,description:'几何与公式测试假设，需按项目数据替换'},{id:'AM-INSULATION',name:'保温 · 验收假设',color:'#e0cc8e',density:35,unitCost:600,carbonFactor:2.4,description:'测试假设'},{id:'AM-FINISH',name:'饰面 · 验收假设',color:'#e3ddd2',density:1600,unitCost:850,carbonFactor:.4,description:'测试假设'},{id:'AM-CONCRETE',name:'混凝土 · 验收假设',color:'#a8afa9',density:2400,unitCost:480,carbonFactor:.12,description:'测试假设'},{id:'AM-FRAME',name:'门窗组件等效材料 · 验收假设',color:'#4e8190',density:2500,unitCost:null,carbonFactor:null,description:'框扇不同材料尚未分项，此系数仅用于示例'}];
  const type=(id,name,category,materialId,extra={})=>({id,name,category,materialId,description:'可编辑参数化验收类型',classification:null,properties:[],...extra});
  p.bim.types=[type('AT-WALL','复合外墙 270','wall','AM-BRICK',{construction:{layers:[{name:'内饰面',materialId:'AM-FINISH',thickness:.015,function:'finish'},{name:'砌体',materialId:'AM-BRICK',thickness:.2,function:'structure'},{name:'保温',materialId:'AM-INSULATION',thickness:.04,function:'insulation'},{name:'外饰面',materialId:'AM-FINISH',thickness:.015,function:'finish'}]}}),type('AT-SLAB','楼板 220','slab','AM-CONCRETE',{construction:{layers:[{name:'混凝土板',materialId:'AM-CONCRETE',thickness:.2,function:'structure'},{name:'地面',materialId:'AM-FINISH',thickness:.02,function:'finish'}]}}),type('AT-ROOF','屋面 260','roof','AM-CONCRETE',{construction:{layers:[{name:'结构板',materialId:'AM-CONCRETE',thickness:.2,function:'structure'},{name:'保温',materialId:'AM-INSULATION',thickness:.04,function:'insulation'},{name:'面层',materialId:'AM-FINISH',thickness:.02,function:'finish'}]}}),type('AT-WINDOW','窗 1500 × 1200','window','AM-FRAME',{parameters:{width:1.5,height:1.2,frameWidth:.06,frameDepth:.1,panelThickness:.012,operation:'fixed'}}),type('AT-DOOR','门 1200 × 2100','door','AM-FRAME',{parameters:{width:1.2,height:2.1,frameWidth:.06,frameDepth:.1,panelThickness:.04,operation:'single-swing'}})];
  const building=p.buildings[0],a=p.bim.authoring,points=[[1,1],[21,1],[26,8],[23,18],[1,18]],court=[[9,6],[15,6],[15,12],[9,12]];
  a.grids=[{id:'AG-X1',name:'1',buildingId:building.id,axis:'x',position:1},{id:'AG-X2',name:'2',buildingId:building.id,axis:'x',position:21},{id:'AG-YA',name:'A',buildingId:building.id,axis:'y',position:1},{id:'AG-YB',name:'B',buildingId:building.id,axis:'y',position:18}];
  a.nodes=points.map(([x,y],i)=>({id:'AN-'+i,name:'外轮廓 '+(i+1),buildingId:building.id,x,y,gridXId:i===0||i===4?'AG-X1':i===1?'AG-X2':null,gridYId:i<2?'AG-YA':i===3||i===4?'AG-YB':null,locked:false}));
  a.nodes.push(...court.map(([x,y],i)=>({id:'AC-'+i,name:'庭院 '+(i+1),buildingId:building.id,x,y,gridXId:null,gridYId:null,locked:false})));
  for(const [levelIndex,level] of p.levels.entries()){
    const prefix='A'+levelIndex;
    for(let i=0;i<points.length;i++)a.walls.push({id:prefix+'-W'+i,name:level.name+' 外墙 '+(i+1),levelId:level.id,startNodeId:'AN-'+i,endNodeId:'AN-'+((i+1)%points.length),thickness:.27,heightMode:'level',height:3,typeId:'AT-WALL',materialId:null,kind:'external',locked:false,phase:'new'});
    for(let i=0;i<court.length;i++)a.walls.push({id:prefix+'-C'+i,name:level.name+' 庭院墙 '+(i+1),levelId:level.id,startNodeId:'AC-'+i,endNodeId:'AC-'+((i+1)%court.length),thickness:.27,heightMode:'level',height:3,typeId:'AT-WALL',materialId:null,kind:'external',locked:false,phase:'new'});
    a.openings.push({id:prefix+'-D0',name:level.name+' 出入口',wallId:prefix+'-W0',kind:'door',anchor:'ratio',offset:.35,width:1.2,height:2.1,sill:0,typeId:'AT-DOOR',materialId:null,locked:false,phase:'new'});
    for(let i=1;i<points.length;i++)a.openings.push({id:prefix+'-O'+i,name:level.name+' 窗 '+i,wallId:prefix+'-W'+i,kind:'window',anchor:'ratio',offset:.5,width:1.5,height:1.2,sill:.9,typeId:'AT-WINDOW',materialId:null,locked:false,phase:'new'});
    const expandedCourt=[[8.865,5.865],[15.135,5.865],[15.135,12.135],[8.865,12.135]];
    a.rooms.push({id:prefix+'-R',name:level.name+' 教学共享空间',levelId:level.id,kind:'other',profile:points,holes:[expandedCourt],boundary:points.map((_,i)=>({wallId:prefix+'-W'+i,reverse:false})),holeBoundaries:[[3,2,1,0].map(i=>({wallId:prefix+'-C'+i,reverse:true}))],typeId:null,materialId:null,locked:false,phase:'new'});
    const top=levelIndex===p.levels.length-1;
    a.slabs.push({id:prefix+'-S',name:level.name+(top?' 屋面':' 楼板'),levelId:level.id,category:top?'roof':'slab',replacesDerivedId:'slab-'+level.id,profile:points,holes:[court],nodeIds:points.map((_,i)=>'AN-'+i),holeNodeIds:[court.map((_,i)=>'AC-'+i)],z:0,attachment:'level-top',thickness:top?.26:.22,typeId:top?'AT-ROOF':'AT-SLAB',materialId:null,locked:false,phase:'new'});
  }
  p.provenance={kind:'authoring-acceptance-fixture',reference:'TensorArchitect arbitrary-plan acceptance fixture v1',note:'固定软件验收样例：斜墙、庭院、参数化框扇、复合做法、轴网和层高联动。未完成结构安全、机电及法规审查，非实际委托项目。',geometryReviewed:false};
  return normalizeBuildingProject(p);
}

/** Add a real restricted half-turn stair core using the existing stair kernel.
 * Source spaces/walls/doors remain editable; authored slabs receive actual linked
 * void profiles. Geometry and host references are validated in one transaction.
 */
export function addAuthoringStairCore(input,{x=3,y=3,width=3,depth=6.4,idPrefix='CORE',wallThickness=.18}={}){
  const before=normalizeBuildingProject(input);if(!before.bim?.authoring)throw new RangeError('楼梯替换宿主需要自由建筑创作项目');const p=clone(before);
  if(p.levels.some(level=>level.locked||p.buildings.find(b=>b.id===level.buildingId)?.locked))throw new RangeError('不能向锁定楼层/建筑添加楼梯间');
  for(const level of p.levels){
    const prefix=idPrefix+'-'+level.id,space={id:prefix+'-SPACE',name:level.name+' 楼梯间',levelId:level.id,programId:null,kind:'stair',x,y,width,depth,locked:false};p.spaces.push(space);
    const h=level.height-level.slabThickness,t=wallThickness,walls=[['S',x,y-t/2,x+width,y-t/2],['N',x,y+depth+t/2,x+width,y+depth+t/2],['W',x-t/2,y-t,x-t/2,y+depth+t],['E',x+width+t/2,y-t,x+width+t/2,y+depth+t]];
    for(const [side,x1,y1,x2,y2] of walls)p.walls.push({id:prefix+'-'+side,name:level.name+' 楼梯间 '+side,levelId:level.id,x1,y1,x2,y2,thickness:t,height:h,heightMode:'level',kind:'internal',locked:false});
    p.openings.push({id:prefix+'-DOOR',name:level.name+' 楼梯门',wallId:prefix+'-S',kind:'door',offset:(width-1.2)/2,width:1.2,height:2.2,sill:0,locked:false});
    const slab=p.bim.authoring.slabs.find(s=>s.replacesDerivedId==='slab-'+level.id);if(!slab)throw new RangeError('楼梯层没有明确的多边形楼板替换宿主 '+level.id);
    const outer=[[x-t,y-t],[x+width+t,y-t],[x+width+t,y+depth+t],[x-t,y+depth+t]];
    for(const room of p.bim.authoring.rooms.filter(r=>r.levelId===level.id)){if(room.holeBoundaries.length)room.extraHoles.push(outer);else room.holes.push(outer);}
  }
  const result=normalizeBuildingProject(p);assertLocks(before,result,[],false);result.revision=before.revision+1;result.provenance.geometryReviewed=false;return result;
}
