/** Discoverable tools are a capability base, not the set of permitted tasks.
 * Missing capability should create a development task in the agent runtime.
 * Adapter presence never implies that an external service is connected.
 */
import {normalizeAgentScene,analyzeAgentScene,agentSceneMesh,exportAgentSceneSVG,exportAgentSceneOBJ} from './agent-scene.js';
import {exportAgentSceneBlender} from './agent-blender.js';

const sceneEvidence=['tests/agent-scene.test.mjs'];
const sceneScope='有限坐标下的场景格式、几何拓扑、边界、显式数量/面积/路径检查；不证明美学、完整功能、法规或工程合格。';
const built=(id,name,description,outputs)=>({id,version:'1.0.0',name,description,availability:'builtin',inputFormat:'tensorarchitect-agent-scene',outputFormats:outputs,source:'dist/core/agent-scene.js',verification:{scope:sceneScope,evidenceFiles:sceneEvidence}});
const catalog=[
  built('scene.validate','场景几何校验','规范化通用多边形、路径、体块、圆柱与球体；自由语义类别，无预设项目类型。',['tensorarchitect-agent-scene']),
  built('scene.analyze','场景指标与要求检查','计算真实几何、场地范围与有明确输入的要求；未计算项目保持 unknown。',['application/json']),
  built('scene.mesh','实际场景网格','把同一场景转成三角面与可定位对象，供查看和渲染使用。',['indexed-triangle-mesh']),
  built('scene.export.svg','总平面 SVG','从实际场景投影产生可查看的矢量平面，不替代施工图。',['image/svg+xml']),
  built('scene.export.obj','场景 OBJ','导出同源、米制、Z 向上的三角网格，保留对象 ID。',['model/obj']),
  {...built('scene.export.blender','同源 Blender 脚本','把实际三角网格封装为安全载荷；脚本可在 Blender 中保存可编辑场景、真实渲染并记录来源哈希。脚本导出本身不等于已经渲染。',['text/x-python']),source:'dist/core/agent-blender.js',verification:{scope:'生成脚本的安全载荷、同源网格和独立可信样例的实际 CPU 渲染/场景回读；不证明公网渲染执行器已连接。',evidenceFiles:['tests/agent-blender.test.mjs','docs/validation/agent-scene/render-evidence.json','docs/validation/agent-scene/readback-evidence.json']}},
  {id:'building.layout',version:'1.0.0',name:'既定建筑平面布局',description:'在已有建筑包络和空间需求内生成正交房间；三种走道策略是此专项工具的适用范围。',availability:'builtin',inputFormat:'tensorarchitect-building-project + layout parameters',outputFormats:['tensorarchitect-building-project'],source:'dist/core/building-project.js',verification:{scope:'冻结需求的正交建筑空间布局；不适用于任意场地或景观任务。',evidenceFiles:['tests/design-mission.test.mjs','tests/building-project.test.mjs']}},
  {id:'building.windows',version:'1.0.0',name:'实际外窗检查',description:'检查指定空间需求是否存在实际暴露到室外的窗洞。',availability:'builtin',inputFormat:'building project + programIds',outputFormats:['application/json'],source:'dist/core/design-mission-geometry.js',verification:{scope:'窗洞与遮挡拓扑；不代表采光、通风或规范通过。',evidenceFiles:['tests/design-mission.test.mjs']}},
  {id:'building.connectivity',version:'1.0.0',name:'建筑交通连通检查',description:'从实际空间、门洞及楼梯形成连接图。',availability:'builtin',inputFormat:'tensorarchitect-building-project',outputFormats:['application/json'],source:'dist/core/design-mission-geometry.js',verification:{scope:'已建模的公共空间与真实开口连通性；不证明完整疏散和无障碍。',evidenceFiles:['tests/design-mission.test.mjs']}},
  {id:'building.export.ifc',version:'1.0.0',name:'建筑 IFC4 交付',description:'从规范建筑项目导出 IFC4；通用场景需要单独的语义转换模块。',availability:'builtin',inputFormat:'tensorarchitect-building-project',outputFormats:['application/x-step'],source:'dist/core/building-io.js',verification:{scope:'现有建筑实体与关联关系的导出范围；并非任意几何的无损 BIM 转换。',evidenceFiles:['tests/building-io.test.mjs','docs/building-engineering-delivery-validation.json']}},
  {id:'blender.render',version:'1.0.0',name:'Blender 实体建模与渲染适配',description:'可对接真实 Blender 执行服务；运行时必须另行确认连接、输入和返回证据。',availability:'external-adapter',inputFormat:'executor-specific project or scene',outputFormats:['application/x-blender','image/png','image/jpeg'],source:'server/mission-executors.js',verification:{scope:'已有独立 Blender 场景执行证据；本目录不证明持续服务已配置或本次任务已运行。',evidenceFiles:['docs/mission-blender-validation.json','tests/mission-executors.test.mjs']}},
  {id:'tensorfem.solve',version:'1.0.0',name:'TensorFEM 分析适配',description:'对明确的结构模型、材料、边界与荷载提交计算；需实际执行器。',availability:'external-adapter',inputFormat:'confirmed structural analysis model',outputFormats:['application/json'],source:'server/mission-executors.js',verification:{scope:'独立二维框架数值算例；不代表任意新建筑的完整结构验算。',evidenceFiles:['docs/mission-tensorfem-validation.json','tests/mission-tensor-result.test.mjs']}},
];
const freeze=value=>{if(value&&typeof value==='object'){Object.freeze(value);for(const child of Object.values(value))freeze(child);}return value;};
export const AGENT_TOOL_CATALOG=freeze(catalog);
export function listAgentTools(query='') { const q=typeof query==='string'?query:query?.query??'';if(typeof q!=='string'||q.length>1000)throw new TypeError('工具检索文字无效');const terms=q.toLowerCase().trim().split(/\s+/).filter(Boolean);return structuredClone(catalog.filter(item=>terms.every(term=>JSON.stringify(item).toLowerCase().includes(term)))); }
export function getAgentTool(id) { const item=catalog.find(tool=>tool.id===id);return item?structuredClone(item):null; }
export async function executeAgentTool(id,input) {
  const tool=getAgentTool(id);if(!tool)throw new RangeError('未发现工具 '+id+'；需要检索、组合或开发能力。');
  if(tool.availability==='external-adapter')return {executed:false,status:'requires-executor',toolId:id,message:'存在适配代码，须由运行时绑定和核验真实执行器；未进行本次计算。'};
  const scene=input?.scene??input;
  if(id==='scene.validate')return normalizeAgentScene(scene);
  if(id==='scene.analyze')return analyzeAgentScene(scene,input?.requirements??{});
  if(id==='scene.mesh')return agentSceneMesh(scene);
  if(id==='scene.export.svg')return exportAgentSceneSVG(scene);
  if(id==='scene.export.obj')return exportAgentSceneOBJ(scene);
  if(id==='scene.export.blender')return exportAgentSceneBlender(scene,{sourceHash:input?.sourceHash??input?.report?.sceneHash});
  if(id==='building.layout'){const {generateBuildingLayout}=await import('./building-project.js');return generateBuildingLayout(input.project,input.parameters??{});}
  if(id==='building.windows'){const {inspectMissionExteriorWindows}=await import('./design-mission-geometry.js');return inspectMissionExteriorWindows(input.project,input.programIds??[]);}
  if(id==='building.connectivity'){const {inspectMissionConnectivity}=await import('./design-mission-geometry.js');return inspectMissionConnectivity(input?.project??input);}
  if(id==='building.export.ifc'){const {exportBuildingIFC}=await import('./building-io.js');return exportBuildingIFC(input?.project??input);}
  throw new RangeError('工具尚无执行入口：'+id);
}
