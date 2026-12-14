/** Rebuild the source-referenced local coordination detail and both quantity editions. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createBimProject,applyBimCommands,listBimObjects} from '../../../../dist/core/bim-model.js';
import {emptyAuthoringData} from '../../../../dist/core/bim-authoring.js';
import {buildingProjectKey,normalizeBuildingProject} from '../../../../dist/core/building-project.js';
import {measureBimQuantities,priceBimMeasurement} from '../../../../dist/core/bim-measurement.js';
import {createBimDrawingView,exportBimDrawingDXF,exportBimDrawingSVG} from '../../../../dist/core/bim-drawings.js';
import {exportBIMIFC} from '../../../../dist/core/bim-exchange.js';
import {createConstructionContext,analyzeConstructionWorkflow,exportConstructionBudgetCSV} from '../../../../dist/core/construction-workflow.js';
import {attachConstructionProject,createConstructionWorkspace,serializeConstructionWorkspace} from '../../../../dist/core/construction-session.js';
import {parseBuildingProject,serializeBuildingProject} from '../../../../dist/core/building-io.js';
import {createDesignProduction} from '../../../../dist/core/design-production.js';
import {previewStructuralWorkflow,applyStructuralWorkflow} from '../../../../dist/core/project-structural-workflow.js';
const [originalFile,receiptFile,out]=process.argv.slice(2);
const original=JSON.parse(await fs.readFile(originalFile)),received=JSON.parse(await fs.readFile(receiptFile));
assert.equal(received.sourceRevision,89);
const rfi=original.sources.find(s=>s.file==='rfi-response.pdf');
const stamp=original.annotations.find(a=>a.type==='Stamp');
assert.equal(stamp.number,'243R');
const inch=.0254,extent=45*inch,depth=original.estimate.hostDepthM,width=original.estimate.hostWidthM;
const bores=[{id:'FP-01',station:23.5*inch,offsetZ:0,diameter:3*inch},{id:'FP-02',station:40.5*inch,offsetZ:0,diameter:3*inch}];
const projectId=received.dossierId,objectId='B4-RFI1-DETAIL';
let model=createBimProject({id:projectId,name:'Cannery Trail Residences · B4 消防协调局部'});
model.spaces=[];model.walls=[];model.openings=[];model.program=[];model.levels=model.levels.slice(0,1);
model.levels[0].name='B4 局部基准';model.buildings[0].name='CTR 电梯前 · 局部坐标';
model.bim.authoring=emptyAuthoringData();model.bim.suppressedDerivedIds=['slab-L01'];
model=normalizeBuildingProject(model);
const level=model.levels[0],geometry={kind:'segment',start:[0,0,depth/2],end:[extent,0,depth/2],section:'rectangle',width,height:depth,wallThickness:0};
const quantities=[],rows=[];let firstPreview;
for(const phase of ['baseline','response']){
  const folder=path.join(out,phase);await fs.mkdir(folder,{recursive:true});
  const after=phase==='response';
  const properties=[{set:'CTR_RFI_1',name:'DetailExtentM',type:'number',value:extent,unit:'m'},
    {set:'CTR_RFI_1',name:'NativeSourceRevision',type:'number',value:received.sourceRevision},
    {set:'CTR_RFI_1',name:'RFI_SHA256',type:'text',value:rfi.sha256},
    {set:'CTR_RFI_1',name:'DrawingAnnotation',type:'text',value:'page 1 / '+stamp.number},
    {set:'CTR_RFI_1',name:'ReviewStage',type:'text',value:after?'Reconstructed RFI geometry':'Gross local reference geometry'}];
  const attrs={geometry:after?{...geometry,transverseBores:bores}:geometry,properties,
    description:'45 in 局部技术截段。纵向起点取自 RFI 图示左边界。实际整梁跨度、安装、承载力和价款待专业核实。'};
  model=applyBimCommands(model,[after?{op:'update',collection:'elements',id:objectId,changes:attrs}:
    {op:'add',collection:'elements',value:{id:objectId,category:'beam',name:'B4 · 两处消防管预留',levelId:level.id,...attrs}}],{expectedRevision:model.revision});
  model=parseBuildingProject(serializeBuildingProject(model));
  const [object]=listBimObjects(model),key=buildingProjectKey(model);
  assert.equal(object.id,objectId);
  const gross=extent*width*depth,net=gross-(after?original.estimate.cutoutVolumeM3:0);
  assert.ok(Math.abs(object.quantities.netVolume-net)<1e-12);
  const measurement=measureBimQuantities(model);quantities.push(measurement);
  assert.ok(Math.abs(measurement.rows[0].measuredNetVolume-net)<1e-12);
  const budget={currency:'USD',stage:'design-estimate',scope:'B4 局部净木材体积',scopeDeclaredComplete:false,items:[{
    id:'B4-WOOD',name:'B4 局部实体净量',discipline:'structure',objectIds:[objectId],kind:'material',unit:'m³',quantitySource:'netVolume',
    quantity:null,unitRate:null,currency:'USD',factor:1,priceDate:null,priceSource:'',measurementBasis:'仅图示 45 in 局部截段。原工程实际采购和结算资料未提供。'}]};
  const ctx=createConstructionContext(model,{requiredDisciplines:['structure','fire'],budget});
  const report=analyzeConstructionWorkflow(model,ctx),line=report.budget.rows[0];
  assert.ok(Math.abs(line.calculatedQuantity-net)<1e-12);assert.equal(line.cost,null);
  const workspace=attachConstructionProject(createConstructionWorkspace({id:projectId}),model,{origin:'project'});
  workspace.context=ctx;workspace.brief='核验同一处 B4 消防预留在局部修改前后的几何、图纸和数量。';
  const prod=createDesignProduction({project:model});prod.requiredDisciplines=['structure'];
  const preview=await previewStructuralWorkflow(prod,{objectIds:[objectId]});
  if(after){assert.ok(preview.unsupported.some(s=>s.objectId===objectId));assert.equal(preview.candidates.length,0);assert.throws(()=>priceBimMeasurement(model,quantities[0]));}
  else {assert.equal(preview.candidates.length,1);firstPreview=preview;}
  if(after)await assert.rejects(applyStructuralWorkflow(prod,firstPreview),/过期|重新预览|已变化/);
  const view={kind:'section',axis:'y',position:model.buildings[0].y,levelId:level.id,scale:10,objectIds:[objectId],title:'CTR B4 · '+(after?'答复后局部截面':'初核局部截面')};
  const drawing=createBimDrawingView(model,view);
  const data={'model.json':serializeBuildingProject(model),'model.ifc':exportBIMIFC(model),'section.svg':exportBimDrawingSVG(model,view),'section.dxf':exportBimDrawingDXF(model,view),
    'quantity.json':JSON.stringify(measurement,null,2),'structural-preview.json':JSON.stringify(preview,null,2),'budget.csv':exportConstructionBudgetCSV(report.budget),
    'workspace.json':serializeConstructionWorkspace(workspace),'drawing-index.json':JSON.stringify(report.drawings.index,null,2)};
  for(const [n,bytes] of Object.entries(data))await fs.writeFile(path.join(folder,n),bytes);
  rows.push({phase,revision:model.revision,key,objectId,grossM3:gross,netM3:net,quantityMethod:measurement.rows[0].method,cutLines:drawing.primitives.filter(p=>p.role==='cut').length,structuralCandidates:preview.candidates.length,structuralExclusions:preview.unsupported,rate:null,amount:null});
}
await fs.writeFile(path.join(out,'model-receipt.json'),JSON.stringify({projectId,sourceRevision:received.sourceRevision,rfiSHA256:rfi.sha256,graphicAnnotation:stamp.number,localExtentM:extent,bores,rows,removedVolumeM3:rows[0].netM3-rows[1].netM3,olderMeasurementRejected:true,olderStructuralPreviewRejected:true,professionalApproval:false},null,2)+'\n');
