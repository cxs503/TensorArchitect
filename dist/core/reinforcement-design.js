/** Explicit straight reinforcement, recomputed section check, native BIM and IFC. */
import {normalizeBuildingProject,buildingProjectKey} from './building-project.js';
import {applyBimCommands,createBimDemoProject} from './bim-model.js';
import {designRectangularConcreteFlexure,listStructuralDesignTools} from './structural-design.js';
import {checkJSON,plain,text,id,finite,clone,hashJSON} from './production-data.js';

import {biaxialToolId,biaxialDescriptor,runBiaxialProduction} from './structural-detailing/rc-biaxial-production.js';

const TOOL='structure.rc.detailing.straight';
const LIMITATIONS=[
 '仅把本次重算且满足显式要求的单层受拉纵筋布置为实心圆截面直筋；不是整根构件的完整配筋设计。',
 '纵向范围、端部退距由输入明确指定，不由截面抗弯计算推定；未计算锚固、搭接、截断、接头、箍筋或抗震构造。',
 '钢筋长度是当前直线实体长度，不是含弯折修正或施工损耗的加工下料长度；未生成弯钩或箍筋。',
 '关联采用当前原生 BIM 宿主、尺寸、钢筋材料 ID 和计算输入摘要；几何通过不证明材料、荷载或规范适用性已确认。',
];
const SOURCES=[
 {title:'buildingSMART IFC4 IfcReinforcingBar',url:'https://standards.buildingsmart.org/IFC/RELEASE/IFC4/FINAL/HTML/schema/ifcstructuralelementsdomain/lexical/ifcreinforcingbar.htm',use:'真实 IfcReinforcingBar 实体、直径、截面积及长度语义；圆截面用解析扫掠实体。'},
 {title:'buildingSMART IFC4 IfcReinforcingBarType',url:'https://standards.buildingsmart.org/IFC/RELEASE/IFC4/ADD1/HTML/schema/ifcstructuralelementsdomain/lexical/ifcreinforcingbartype.htm',use:'独立钢筋类别与属性字段顺序；不把折线长度作为弯折加工规则。'},
 ...listStructuralDesignTools().find(t=>t.id==='structure.rc.rectangular-flexure').sources,
];
const plus=(a,b)=>a.map((v,i)=>v+b[i]);
const times=(a,s)=>a.map(v=>v*s);
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const prop=(name,value,type='text',unit='')=>({set:'TA_Reinforcement',name,type,value,unit});
const column=(key,label,unit)=>({key,label,...(unit?{unit}:{})});

export async function detailStraightReinforcement(input){
 checkJSON(input);plain(input,['project','hostId','calculation','layout'],'直筋设计输入');
 const project=normalizeBuildingProject(input.project),hostId=id(input.hostId,'宿主 ID'),host=project.bim?.elements.find(e=>e.id===hostId);
 if(!host||!['beam','column'].includes(host.category)||host.phase==='demolished')throw new RangeError('需要当前模型中未拆除的原生梁或柱宿主');
 const g=host.geometry;
 if(g.kind!=='segment'||g.section!=='rectangle'||g.wallThickness!==0)throw new RangeError('当前宿主仅支持矩形实心直线梁柱；未从其他几何猜测截面');
 const level=project.levels.find(l=>l.id===host.levelId),building=project.buildings.find(b=>b.id===level.buildingId);
 if(host.locked||level.locked||building.locked)throw new RangeError('宿主或楼层已锁定；不能向锁定设计添加钢筋');
 if(input.calculation?.objectId!==hostId)throw new RangeError('截面计算必须明确引用同一宿主 ID');
 const layout=input.layout;plain(layout,['idPrefix','materialId','source','startOffsetM','endOffsetM','geometryToleranceM'],'纵筋范围');
 const prefix=id(layout.idPrefix,'钢筋 ID 前缀');if(prefix.length>65)throw new RangeError('钢筋 ID 前缀超过65个字符');
 const materialId=id(layout.materialId,'钢筋材料 ID'),material=project.bim.materials.find(m=>m.id===materialId);
 if(!material)throw new RangeError('钢筋材料没有在当前模型中登记');
 const source=text(layout.source,'纵筋布置来源',4000),tolerance=finite(layout.geometryToleranceM,'几何容差 m',1e-10,.0001);
 const startOffset=finite(layout.startOffsetM,'起端退距 m',0,10000),endOffset=finite(layout.endOffsetM,'终端退距 m',0,10000);
 const section=input.calculation.section;
 if(!section||Math.abs(g.width-section.widthMm/1000)>tolerance||Math.abs(g.height-section.heightMm/1000)>tolerance)throw new RangeError('计算截面尺寸与当前 BIM 宿主不一致');
 const delta=g.end.map((v,i)=>v-g.start[i]),length=Math.hypot(...delta),axis=times(delta,1/length);
 if(startOffset+endOffset>=length-1e-6)throw new RangeError('两端退距占满纵筋范围');
 if(startOffset+1e-12<section.coverMm/1000||endOffset+1e-12<section.coverMm/1000)throw new RangeError('直筋端面退距小于本次明确输入的保护层');
 // This is the same explicit profile frame used by native BIM segment geometry / IFC.
 const reference=Math.abs(axis[2])>.99?[0,1,0]:[0,0,1],y0=cross(reference,axis),localY=times(y0,1/Math.hypot(...y0)),localZ=cross(axis,localY);
 const check=designRectangularConcreteFlexure(input.calculation),calculationSHA256=await hashJSON(input.calculation),sourceProjectKey=buildingProjectKey(project);
 const result={toolId:TOOL,status:check.status,results:{sourceProjectKey,hostId,calculationSHA256,calculation:check.results,hostLengthM:length,barLengthM:length-startOffset-endOffset,bars:[],generatedProject:null,scope:'single-layer-straight-longitudinal-reinforcement',completeMemberDetailing:false,anchorageDesigned:false},tables:[...check.tables],diagrams:[],issues:[...check.issues],limitations:[...LIMITATIONS],sources:clone(SOURCES),engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false};
 if(check.status!=='calculated'||!check.results.selected?.passed)return result;
 const inset=section.coverMm+section.stirrupDiameterMm;
 if(check.results.barPositions.some(p=>p.xMm-p.diameterMm/2<inset-1e-8||p.xMm+p.diameterMm/2>section.widthMm-inset+1e-8||p.yMm-p.diameterMm/2<inset-1e-8||p.yMm+p.diameterMm/2>section.heightMm-inset+1e-8)){
  result.status='requires-correction';result.issues.push({id:'bar-outside-host',severity:'error',message:'钢筋圆截面未完整容纳于宿主及本次显式保护层界限内；未生成实体。'});return result;
 }
 const startAt=plus(g.start,times(axis,startOffset)),endAt=plus(g.end,times(axis,-endOffset)),worldOrigin=[building.x,building.y,level.elevation];
 const commands=[],barLength=length-startOffset-endOffset;
 const bars=check.results.barPositions.map((p,i)=>{
  const barId=prefix+'-'+String(i+1).padStart(3,'0'),offset=plus(times(localY,p.xMm/1000-g.width/2),times(localZ,p.yMm/1000-g.height/2));
  const start=plus(startAt,offset),end=plus(endAt,offset),diameter=p.diameterMm/1000,area=Math.PI*diameter*diameter/4,volume=area*barLength;
  const properties=[prop('HostId',hostId),prop('CalculationInputSHA256',calculationSHA256),prop('SourceProjectKey',sourceProjectKey),prop('LayoutSource',source),prop('Shape','straight'),prop('CompleteMemberDetailing',false,'boolean'),prop('NominalDiameter',diameter,'number','m'),prop('BarLength',barLength,'number','m')];
  commands.push({op:'add',collection:'elements',value:{id:barId,name:input.calculation.memberId+' 直筋 '+(i+1),category:'rebar',levelId:host.levelId,typeId:null,materialId,systemId:null,phase:'new',locked:false,description:'本次截面重算关联的直线纵筋；端部、锚固、搭接、箍筋及抗震构造另行设计。',classification:null,properties,geometry:{kind:'segment',start,end,section:'circle',diameter,wallThickness:0}}});
  return {id:barId,hostId,materialId,diameterMm:p.diameterMm,xMm:p.xMm,yMm:p.yMm,lengthM:barLength,areaMm2:area*1e6,volumeM3:volume,massKg:material.density===null?null:volume*material.density,start:plus(start,worldOrigin),end:plus(end,worldOrigin)};
 });
 const generatedProject=applyBimCommands(project,commands,{expectedRevision:project.revision});
 result.results.bars=bars;result.results.generatedProject=generatedProject;result.results.generatedProjectKey=buildingProjectKey(generatedProject);
 result.results.totalLengthM=bars.length*barLength;result.results.totalVolumeM3=bars.reduce((s,b)=>s+b.volumeM3,0);result.results.totalMassKg=material.density===null?null:bars.reduce((s,b)=>s+b.massKg,0);
 result.tables.push({id:'straight-bars',title:'直线纵筋实体明细（不含锚固及加工修正）',columns:[column('id','钢筋 ID'),column('hostId','宿主 ID'),column('diameterMm','直径','mm'),column('lengthM','实体直长','m'),column('xMm','截面横坐标','mm'),column('yMm','截面纵坐标','mm'),column('volumeM3','实体体积','m³'),column('massKg','登记密度质量','kg')],rows:bars});
 const rect=(w,h)=>[[[0,0],[w,0]],[[w,0],[w,h]],[[w,h],[0,h]],[[0,h],[0,0]]].map(([a,b])=>({a,b}));
 result.diagrams.push({id:'reinforcement-section',title:'单层受拉直筋截面定位（箍筋未绘制）',kind:'geometry',units:'m',lines:rect(g.width,g.height),circles:bars.map(b=>({center:[b.xMm/1000,b.yMm/1000],radius:b.diameterMm/2000})),dimensions:[{a:[0,0],b:[g.width,0],offset:-.08},{a:[0,0],b:[0,g.height],offset:.08}],notes:['截面坐标从左下角起；尺寸单位 mm。','纵筋 '+bars.length+' 根，直径 '+bars[0].diameterMm+' mm。','箍筋、锚固、节点及抗震构造未设计。']});
 result.diagrams.push({id:'reinforcement-elevation',title:'直筋纵向范围与宿主定位',kind:'geometry',units:'m',lines:[...rect(length,g.height),...bars.map(b=>({a:[startOffset,b.yMm/1000],b:[length-endOffset,b.yMm/1000]}))],dimensions:[{a:[0,0],b:[length,0],offset:-Math.min(.25,length/20)},{a:[startOffset,g.height],b:[length-endOffset,g.height],offset:Math.min(.25,length/20)}],notes:['叠合的同层钢筋以截面图及明细表区分。','图示为已输入直线范围，端部锚固与搭接需另行设计。']});
 return result;
}

// Catalogue initialization also runs in a Worker global scope, where random
// APIs are unavailable. Only this static fixture gets a stable explicit ID;
// request-time BIM creation retains its normal random-ID behavior.
const EXAMPLE_PROJECT=createBimDemoProject({id:'SYNTHETIC-REINFORCEMENT-PRODUCTION'}),EXAMPLE_HOST=EXAMPLE_PROJECT.bim.elements.find(e=>e.category==='beam');
const EXAMPLE_CALCULATION=clone(listStructuralDesignTools().find(t=>t.id==='structure.rc.rectangular-flexure').inputExample);
EXAMPLE_CALCULATION.objectId=EXAMPLE_HOST.id;EXAMPLE_CALCULATION.section.widthMm=EXAMPLE_HOST.geometry.width*1000;EXAMPLE_CALCULATION.section.heightMm=EXAMPLE_HOST.geometry.height*1000;
const EXAMPLE={project:EXAMPLE_PROJECT,hostId:EXAMPLE_HOST.id,calculation:EXAMPLE_CALCULATION,layout:{idPrefix:'SYNTHETIC-STRAIGHT-REBAR',materialId:'MAT-STEEL',source:'合成直筋实体及导出校核；直线退距不是项目锚固设计',startOffsetM:.04,endOffsetM:.04,geometryToleranceM:1e-8}};
export function listReinforcementDesignTools(){return [{id:TOOL,name:'截面计算关联直筋 BIM 与定位图',discipline:'structure',description:'重新核对矩形受弯截面、宿主尺寸及明确端距，生成可编辑直筋实体、钢筋表、截面和纵向定位图。',inputExample:clone(EXAMPLE),inputUnits:{length:'m',sectionLength:'mm',moment:'kN·m'},inputPathUnits:{project:'project','calculation.momentDesignKNm':'kN·m','layout.startOffsetM':'m','layout.endOffsetM':'m','layout.geometryToleranceM':'m'},outputUnits:{'results.generatedProject':'project','results.bars.*.lengthM':'m','results.bars.*.diameterMm':'mm','results.totalLengthM':'m','results.totalVolumeM3':'m³','results.totalMassKg':'kg'},limitations:clone(LIMITATIONS),sources:clone(SOURCES)},biaxialDescriptor()];}
export async function runReinforcementDesignTool(toolId,input){if(toolId===biaxialToolId)return runBiaxialProduction(input);if(toolId!==TOOL)throw new RangeError('未知钢筋实体工具 '+toolId);return detailStraightReinforcement(input);}
