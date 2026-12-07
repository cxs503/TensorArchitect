/** One reproducible model exercises authoring, stairs, services and calculation. */
import {createAuthoringDemoProject,addAuthoringStairCore} from './bim-authoring-commands.js';
import {normalizeBuildingProject} from './building-project.js';
import {createEngineeringDemo} from './bim-engineering.js';
import {bimBaseObjectRefs} from './bim-schema.js';

export function createIntegratedBimProject({id='TA-INTEGRATED-ACCEPTANCE',name='庭院教学中心 · 综合工程验收',floorCount=3}={}){
  let p=addAuthoringStairCore(createAuthoringDemoProject({id,name,floorCount}),{x:3,y:3,width:3,depth:6.4,idPrefix:'CORE'});
  p.bim.materials.push({id:'IM-STEEL',name:'钢材 · 验收假设',color:'#678e98',density:7850,unitCost:null,carbonFactor:null,description:'算例密度；单价和碳因子由项目输入。'});
  for(const category of ['column','beam','foundation','pipe','duct','equipment'])p.bim.types.push({id:'IT-'+category,name:({column:'框架柱',beam:'框架梁',foundation:'独立基础',pipe:'给水管',duct:'风管',equipment:'设备'})[category]+' · 验收类型',category,materialId:['column','beam','foundation'].includes(category)?'AM-CONCRETE':'IM-STEEL',description:'软件验收构件，不是已批准的设计规格。',classification:null,properties:[{set:'TA_Identity',name:'DesignStatus',type:'text',value:'验收假设待项目复核',unit:''}]});
  p.bim.systems.push({id:'I-WATER',name:'给水 · 验收系统',discipline:'plumbing',description:'用于连接与稳态网络求解验证；边界条件为示例假设。'},{id:'I-AIR',name:'送风 · 协调样例',discipline:'mechanical',description:'几何协调输入，尚未形成完整暖通设计。'});
  const add=(level,category,name,geometry,systemId=null)=>{const id='I-'+level.id+'-'+category+'-'+p.bim.elements.filter(e=>e.category===category&&e.levelId===level.id).length;p.bim.elements.push({id,name,category,levelId:level.id,typeId:'IT-'+category,materialId:null,systemId,phase:'new',locked:false,description:'综合软件验收样例；物理规格与荷载待实际项目定义。',classification:null,properties:[],geometry});return id;};
  for(const l of p.levels){
    const slab=p.bim.authoring.slabs.find(s=>s.levelId===l.id),type=p.bim.types.find(t=>t.id===slab.typeId),thickness=type.construction.layers.reduce((s,x)=>s+x.thickness,0),clear=l.height-thickness;
    for(const x of [7,21])for(const y of [4,15])add(l,'column',l.name+' 框架柱 '+x+'/'+y,{kind:'box',x:x-.225,y:y-.225,z:0,width:.45,depth:.45,height:clear,rotation:0});
    for(const y of [4,15])add(l,'beam',l.name+' 框架梁 Y'+y,{kind:'segment',start:[7,y,clear-.225],end:[21,y,clear-.225],section:'rectangle',width:.35,height:.45,wallThickness:0});
    add(l,'pipe',l.name+' 给水支管',{kind:'segment',start:[7.8,10,2.4],end:[7.8,15,2.4],section:'circle',diameter:.11,wallThickness:.005},'I-WATER');
    add(l,'pipe',l.name+' 给水横管',{kind:'segment',start:[7.8,15,2.4],end:[18,15,2.4],section:'circle',diameter:.11,wallThickness:.005},'I-WATER');
    add(l,'duct',l.name+' 送风主干',{kind:'segment',start:[18,3,clear-.35],end:[18,17,clear-.35],section:'rectangle',width:.55,height:.3,wallThickness:.005},'I-AIR');
  }
  const ground=p.levels[0];
  for(const x of [7,21])for(const y of [4,15])add(ground,'foundation','基础 '+x+'/'+y,{kind:'box',x:x-.75,y:y-.75,z:-.65,width:1.5,depth:1.5,height:.65,rotation:0});
  add(ground,'equipment','给水设备 · 验收实体',{kind:'box',x:6.8,y:10,z:.15,width:.8,depth:1.2,height:1.25,rotation:0},'I-WATER');
  // Mid-landings are independent IfcSlab products, not IfcStairFlight children
  // for quantity purposes. Assign their actual material as well as the flights;
  // otherwise their positive volume has no density/material in the schedule.
  for(const o of bimBaseObjectRefs(p).filter(o=>['stair','wall','door','slab','roof'].includes(o.category)))if(!p.bim.assignments.some(a=>a.objectId===o.id))p.bim.assignments.push({objectId:o.id,typeId:null,materialId:o.category==='door'?'AM-FRAME':'AM-CONCRETE',systemId:null,phase:'new',classification:null,properties:[]});
  p.provenance={kind:'integrated-engineering-acceptance',reference:'TensorArchitect integrated BIM acceptance fixture',note:'同一软件验收项目包含斜墙、庭院、关联空间、实际楼梯洞、复合构造、框架及机电实体。含有意保留的梁/风管协调冲突。结构演示采用明确的悬臂边界，机电计算采用示例压力与流量；均不代表整楼专业设计或工程批准。',geometryReviewed:false};
  p=normalizeBuildingProject(p);p.bim.engineering=createEngineeringDemo(p);return normalizeBuildingProject(p);
}
