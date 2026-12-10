/** Current-project adapter for the independently verified gravity drainage kernel. */
import {normalizeBuildingProject,buildingProjectKey} from '../building-project.js';
import {checkJSON,plain,id,text,choice,hashJSON} from '../production-data.js';
import {solveGravityDrainage} from '../plumbing/gravity-drainage.js';

export const GRAVITY_DRAINAGE_TOOL='plumbing.gravity-drainage.bim';
const limitations=['仅已明确用途、等内径、直线、圆形、空心 BIM 管段的稳态均匀自由水面 Manning 流。','不含回水、满管、有压、通气、支管汇流、局部损失、流速限值及规范审查；不自动推定管道用途或设计条件。'];
export function listGravityDrainageProductionTools(){return [{id:GRAVITY_DRAINAGE_TOOL,name:'当前 BIM 重力排水管段',discipline:'plumbing',description:'绑定当前项目、明确管段与流向，使用实际内径和坡度反求水深与排水能力；计算与同源 CAD、CSV 和计算书联动。',inputExample:{project:null,objectId:null,systemId:null,expectedProjectSHA256:null,direction:null,geometrySource:null,serviceSource:null,demandM3s:null,demandSource:null,manningN:null,roughnessSource:null,maxFillRatio:null,fillLimitSource:null},inputUnits:{length:'m',flow:'m³/s'},inputPathUnits:{demandM3s:'m³/s',manningN:'s/m^(1/3)',maxFillRatio:'1'},outputUnits:{'results.analysis.capacity.flowM3s':'m³/s','results.analysis.operating.flowM3s':'m³/s','results.analysis.operating.depthM':'m','results.analysis.operating.velocityMs':'m/s','results.analysis.operating.fillRatio':'1'},limitations,sources:[]}];}
export async function runGravityDrainageProductionTool(toolId,raw){
 if(toolId!==GRAVITY_DRAINAGE_TOOL)throw new RangeError('未知排水工具');
 checkJSON(raw);plain(raw,Object.keys(listGravityDrainageProductionTools()[0].inputExample),'BIM排水输入');
 const project=normalizeBuildingProject(raw.project),objectId=id(raw.objectId,'管段ID'),systemId=id(raw.systemId,'系统ID');
 const projectSHA256=await hashJSON(project);
 if(raw.expectedProjectSHA256!==projectSHA256)throw new RangeError('当前BIM内容SHA-256不匹配；必须明确复核并重新绑定');
 const object=project.bim.elements.find(e=>e.id===objectId),system=project.bim.systems.find(s=>s.id===systemId),g=object?.geometry;
 if(!object||object.category!=='pipe'||object.phase==='demolished'||object.systemId!==systemId||system?.discipline!=='plumbing'||g.kind!=='segment'||g.section!=='circle'||!(g.wallThickness>0))throw new RangeError('仅支持当前明确系统内未拆除的显式空心圆形直管段');
 const direction=choice(raw.direction,['start-to-end','end-to-start'],'明确排水流向'),geometrySource=text(raw.geometrySource,'几何依据',1400),serviceSource=text(raw.serviceSource,'重力排水用途及流向依据',1400);
 const level=project.levels.find(l=>l.id===object.levelId),building=project.buildings.find(b=>b.id===level.buildingId),origin=[building.x,building.y,level.elevation];
 const [up,down]=(direction==='start-to-end'?[g.start,g.end]:[g.end,g.start]).map(p=>p.map((x,i)=>x+origin[i]));
 const runM=Math.hypot(down[0]-up[0],down[1]-up[1]),dropM=up[2]-down[2];
 if(!(runM>1e-6&&dropM>0))throw new RangeError('明确流向必须沿非竖直管段向下；平管、逆坡和立管不支持');
 const slope=dropM/runM,diameterM=g.diameter-2*g.wallThickness,source=geometrySource+'; object='+objectId+'; projectSHA256='+projectSHA256;
 const analysis=solveGravityDrainage({diameterM,slope,demandM3s:raw.demandM3s,manningN:raw.manningN,maxFillRatio:raw.maxFillRatio,sources:{diameterM:source,slope:source+'; direction='+direction,manningN:text(raw.roughnessSource,'粗糙系数依据',2000),maxFillRatio:text(raw.fillLimitSource,'允许充满度依据',2000),demandM3s:text(raw.demandSource,'流量依据',2000)}});
 const association={objectId,systemId,projectSHA256,projectKey:buildingProjectKey(project),sourceRevision:project.revision,objectSHA256:await hashJSON({object,level,building,system}),geometrySource,serviceSource,direction,upstreamCenterM:up,downstreamCenterM:down,runM,dropM,outerDiameterM:g.diameter,wallThicknessM:g.wallThickness,innerDiameterM:diameterM,slope,geometrySourceVerified:false,engineeringConditionsVerified:false};
 const values=[['管段',objectId,''],['系统',systemId,''],['流向',direction,''],['水平长度',runM,'m'],['中心线高差',dropM,'m'],['内径',diameterM,'m'],['坡度',slope,'1'],['需求流量',raw.demandM3s,'m³/s'],['允许充满度',raw.maxFillRatio,'1'],['容量',analysis.capacity.flowM3s,'m³/s'],['状态',analysis.status,''],['正常水深',analysis.operating?.depthM??null,'m'],['流速',analysis.operating?.velocityMs??null,'m/s'],['实际充满度',analysis.operating?.fillRatio??null,'1'],['流量残差',analysis.flowResidualM3s,'m³/s']];
 const failed=!['solved','dry'].includes(analysis.status);
 return {toolId,discipline:'plumbing',version:'1.0.0',status:failed?'requires-correction':'calculated',results:{analysis,association},tables:[{id:'gravity-drainage-summary',title:'当前管段排水能力与输入条件',columns:[{key:'metric',label:'计算字段'},{key:'value',label:'结果'},{key:'unit',label:'单位'}],rows:values.map(([metric,value,unit])=>({metric,value,unit}))}],diagrams:[{id:'gravity-drainage-plan',title:'排水管段实际中心线平面定位',kind:'geometry',units:'m',lines:[{a:up.slice(0,2),b:down.slice(0,2)}],notes:['仅管段中心线定位，非安装施工图。','完整三维端点、流向、内径与来源见同任务计算书。']}],issues:failed?[{id:'gravity-drainage-correction',severity:'error',message:'排水需求超过给定容量或数值未收敛；不生成可用下游水力结果。'}]:[],limitations:[...limitations,...analysis.limitations],engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false};
}
