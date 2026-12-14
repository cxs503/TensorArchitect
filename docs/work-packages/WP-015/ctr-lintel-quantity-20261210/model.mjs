/** Reconstruct the scoped support-centre quantity model and both editable construction workspaces. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {createBimProject,applyBimCommands} from '../../../../dist/core/bim-model.js';
import {emptyAuthoringData} from '../../../../dist/core/bim-authoring.js';
import {buildingProjectKey,normalizeBuildingProject} from '../../../../dist/core/building-project.js';
import {measureBimQuantities} from '../../../../dist/core/bim-measurement.js';
import {exportBimDrawingDXF,exportBimDrawingSVG} from '../../../../dist/core/bim-drawings.js';
import {exportBIMIFC} from '../../../../dist/core/bim-exchange.js';
import {createConstructionContext,analyzeConstructionWorkflow,exportConstructionBudgetCSV} from '../../../../dist/core/construction-workflow.js';
import {attachConstructionProject,createConstructionWorkspace,serializeConstructionWorkspace} from '../../../../dist/core/construction-session.js';

const [evidence,out]=process.argv.slice(2);
const original=JSON.parse(await fs.readFile(evidence,'utf8'));
let model=createBimProject({id:original.projectId,name:'Cannery Trail Residences · 南墙过梁支承中心段'});
model.spaces=[];model.walls=[];model.openings=[];model.program=[];
model.bim.authoring=emptyAuthoringData();model.levels=model.levels.slice(0,1);
model.levels[0].name='南墙过梁局部基准';
model.bim.suppressedDerivedIds=['slab-L01'];
model=normalizeBuildingProject(model);
const rows=[];
for(const s of original.stages){
  const dir=path.resolve(out,s.stage);await fs.mkdir(dir,{recursive:true});
  const geometry={kind:'segment',start:[0,0,s.depthM/2],end:[s.lengthM,0,s.depthM/2],section:'rectangle',width:s.widthM,height:s.depthM,wallThickness:0};
  const properties=[{set:'CTR',name:'原资料修订',type:'number',value:s.historicalSourceRevision,unit:''},
    ...s.originals.map(row=>({set:'CTR',name:row.originalName,type:'text',value:row.sha256,unit:''}))];
  const attributes={geometry,properties,description:'支承中心之间的毛矩形段。原模型和剖面各自验证。支座节点扣量和施工计价另行核实。'};
  const command=rows.length?{op:'update',collection:'elements',id:s.objectId,changes:attributes}:
    {op:'add',collection:'elements',value:{id:s.objectId,name:'南墙地下室过梁',category:'beam',levelId:model.levels[0].id,...attributes}};
  model=applyBimCommands(model,[command],{expectedRevision:model.revision});
  const quantity=measureBimQuantities(model),item=quantity.rows.find(row=>row.id===s.objectId);
  assert.equal(quantity.rows.filter(row=>row.physical).length,1);
  assert.ok(Math.abs(item.measuredNetVolume-s.beamGrossM3)<1e-9);
  const budget={currency:'USD',stage:'design-estimate',scope:'地下室南墙过梁支承中心段混凝土毛体积',scopeDeclaredComplete:false,items:[{
    id:'CTR-SOUTH-LINTEL-CONCRETE',name:'南墙过梁支承中心段混凝土毛体积',discipline:'structure',objectIds:[s.objectId],kind:'material',unit:'m³',quantitySource:'netVolume',quantity:null,unitRate:null,currency:'USD',factor:1,priceDate:null,priceSource:'',
    measurementBasis:'仅支承中心距内的等截面矩形梁。无孔洞或搭接实体，模型实体体积等于该段毛体积。支座内延长、钢筋、支模和相邻墙体未计。'
  }]};
  const context=createConstructionContext(model,{requiredDisciplines:['structure'],budget});
  const report=analyzeConstructionWorkflow(model,context);
  const line=report.budget.rows[0];
  assert.ok(Math.abs(line.calculatedQuantity-s.beamGrossM3)<1e-9);
  assert.equal(line.cost,null);assert.equal(report.budget.totalCost,null);
  const workspace=attachConstructionProject(createConstructionWorkspace({id:original.projectId}),model,{origin:'project'});
  workspace.context=context;workspace.brief='CTR 南墙过梁局部计量。使用实际模型和图纸，施工单价及专业接收待补。';
  const view={kind:'section',levelId:model.levels[0].id,axis:'y',position:model.buildings[0].y,scale:50,objectIds:[s.objectId],title:'CTR 南墙过梁计量剖面 · 来源 r'+s.historicalSourceRevision};
  const files={'drawing-index.json':JSON.stringify(report.drawings.index,null,2),'stage.construction-workspace.json':serializeConstructionWorkspace(workspace),'model.json':JSON.stringify(model,null,2),
    'quantity.json':JSON.stringify(quantity,null,2),'budget.json':JSON.stringify(report.budget,null,2),'budget.csv':exportConstructionBudgetCSV(report.budget),
    'model.ifc':exportBIMIFC(model),'section.dxf':exportBimDrawingDXF(model,view),'section.svg':exportBimDrawingSVG(model,view)};
  const outputs={};
  for(const [name,data] of Object.entries(files)){
    await fs.writeFile(path.join(dir,name),data);outputs[name]=createHash('sha256').update(data).digest('hex');
  }
  rows.push({sourceRevision:s.historicalSourceRevision,modelRevision:model.revision,modelKey:buildingProjectKey(model),
    objectId:s.objectId,quantityM3:line.calculatedQuantity,unitRate:line.unitRate,cost:line.cost,outputs});
}
assert.notEqual(rows[0].modelKey,rows[1].modelKey);
await fs.writeFile(path.resolve(out,'model-receipt.json'),JSON.stringify({projectId:original.projectId,rows,changeM3:rows[1].quantityM3-rows[0].quantityM3,constructionCostDelta:null,professionalAcceptance:false},null,2));
