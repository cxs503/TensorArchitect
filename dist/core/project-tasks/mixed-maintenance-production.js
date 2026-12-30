/** Current production adapter: recompute the native locator, never accept a caller-provided receipt. */
import {checkJSON,plain,hashJSON,id,sha256,validateFileNames,canonicalJSON,json} from '../production-data.js';
import {coordinateAuthoredCeilingTerminals} from '../mep-layout/authored-ceiling-terminal.js';
import {reviewAuthoredCeilingMixedMaintenance,receiveAuthoredCeilingMixedMaintenance} from '../mep-layout/authored-ceiling-mixed-maintenance.js';
import {buildCeilingMaintenanceViews} from '../mep-layout/ceiling-maintenance-views.js';
export const MIXED_MAINTENANCE_TOOL='interiors.mixed-maintenance.bim';
const example={project:null,finishOptions:{expectedProjectSHA256:null,expectedRevision:null,pairs:[]},routes:[],terminals:[],selection:{levelId:null,issueId:'unbound-level-equipment',objectId:null},zone:{id:null,minLocalM:[],maxLocalM:[],requiredClearanceM:null,source:null},obstacles:[]};
const limitations=['只校核明确选中的同层矩形及圆形管线包络；未选择或缺少来源的对象单独列出。','检修盒与净距均需显式来源；不推定真实检修路线、规范或施工批准。'];
const arr=x=>Array.isArray(x)?x:[];
const refs=x=>[...new Set(x.filter(v=>typeof v==='string'&&v.length))].sort();
export function mixedMaintenanceRefs(input){
 const pairs=arr(input.finishOptions?.pairs),rooms=pairs.flatMap(p=>arr(p?.rooms)),walls=rooms.flatMap(r=>arr(r?.selections));
 return {spaceIds:refs(rooms.map(r=>r?.spaceId)),objectIds:refs([input.selection?.objectId,...arr(input.obstacles).map(o=>o?.objectId),...arr(input.routes).map(r=>r?.segmentId),...arr(input.terminals).map(t=>t?.equipmentId),...pairs.map(p=>p?.openingId),...walls.map(w=>w?.wallId),...walls.flatMap(w=>arr(w?.revealDetails).map(d=>d?.openingId))])};
}
export function listMixedMaintenanceTools(){return [{id:MIXED_MAINTENANCE_TOOL,name:'当前 BIM 综合管线检修校核',discipline:'interiors',description:'从同版房间、管线及末端条件实际重建检修定位回执，校核显式设备、检修盒与矩形/圆形管线，保留未审对象。',inputExample:example,inputUnits:{length:'m'},limitations,sources:[]}];}
async function prepareNativeInput(raw){
 const input=structuredClone(checkJSON(raw));plain(input,[...Object.keys(example),'includeOrthographicViews'],'maintenance input');
 if(Object.hasOwn(input,'includeOrthographicViews')&&typeof input.includeOrthographicViews!=='boolean')throw new RangeError('invalid orthographic view selection');
 const {project,finishOptions,routes,terminals,selection,zone,obstacles}=input;
 if(!project||project.schemaVersion!==2||await hashJSON(project)!==finishOptions?.expectedProjectSHA256||project.revision!==finishOptions?.expectedRevision)throw new RangeError('stale or missing current model');
 const {manifest,files}=await coordinateAuthoredCeilingTerminals({project,finishOptions,routes,terminals});
 const locator=files.find(f=>f.name===manifest.reviewLocator.name);
 if(!locator||await sha256(locator.content)!==manifest.reviewLocator.sha256)throw new RangeError('native locator missing or altered');
 const expected={projectId:manifest.projectId,projectRevision:manifest.projectRevision,projectSHA256:manifest.projectSHA256,inputsSHA256:manifest.inputsSHA256,locatorSHA256:manifest.reviewLocator.sha256};
 return {trustedInput:{expected,locator,project,selection,zone,obstacles},manifest};
}
// Preserve historical receipts when the optional flag is absent or false.
const isViewFile=f=>f.name==='ceiling-maintenance-views.json'||/^ceiling-maintenance-[0-9]{3}-(xy|xz|yz)\.dxf$/.test(f.name);
async function appendOrthographicViews(raw,nativeFiles){
 if(raw.includeOrthographicViews!==true)return nativeFiles;
 const rectangular=nativeFiles.find(f=>f.name==='ceiling-maintenance-review.json');
 if(!rectangular)return nativeFiles;
 const views=buildCeilingMaintenanceViews(JSON.parse(rectangular.content));
 const files=await Promise.all(views.files.map(async f=>({...f,sha256:await sha256(f.content)})));
 const index={...views.index,reviewReportSHA256:rectangular.sha256,files:files.map(({name,sha256})=>({name,sha256}))};
 const content=json(index);
 return [...nativeFiles,...files,{name:'ceiling-maintenance-views.json',mime:'application/json',content,sha256:await sha256(content)}];
}
/** Verify native review bytes against a separately supplied resolved production input.
 * When called by the offline stage receiver, that input is frozen archive data,
 * not proof of current live workspace identity or professional authorship. */
export async function receiveMixedMaintenanceProductionEvidence(raw,reviewFiles){
 checkJSON(reviewFiles);const files=structuredClone(reviewFiles);
 if(!Array.isArray(files)||files.length<2||files.length>(raw.includeOrthographicViews===true?605:4))throw new RangeError('invalid maintenance review file coverage');
 for(const f of files){plain(f,['name','mime','content','sha256'],'maintenance review file');if(typeof f.content!=='string'||f.mime!==(isViewFile(f)&&f.name.endsWith('.dxf')?'application/dxf':'application/json')||typeof f.sha256!=='string'||!/^[a-f0-9]{64}$/.test(f.sha256))throw new RangeError('invalid maintenance review file');}
 validateFileNames(files);
 const {trustedInput,manifest}=await prepareNativeInput(raw),locator=trustedInput.locator,actual=files.find(f=>f.name===locator.name);
 if(!actual||canonicalJSON(actual)!==canonicalJSON(locator))throw new RangeError('maintenance locator native replay mismatch');
 const native=await receiveAuthoredCeilingMixedMaintenance({trustedInput,files:files.filter(f=>f.name!==locator.name&&!isViewFile(f))});
 const ordered=await appendOrthographicViews(raw,[locator,...native.receipt.files.map(f=>files.find(x=>x.name===f.name))]);
 const byName=new Map(files.map(f=>[f.name,f]));
 if(ordered.length!==files.length||ordered.some(f=>canonicalJSON(f)!==canonicalJSON(byName.get(f.name))))throw new RangeError('maintenance orthographic replay mismatch');
 return {...native,productionResult:buildMixedMaintenanceResult(MIXED_MAINTENANCE_TOOL,native.report,ordered,trustedInput.expected,manifest)};
}
export async function runMixedMaintenanceTool(toolId,raw){
 if(toolId!==MIXED_MAINTENANCE_TOOL)throw new RangeError('unknown maintenance tool');
 const {trustedInput,manifest}=await prepareNativeInput(raw),{expected,locator}=trustedInput;
 const review=await reviewAuthoredCeilingMixedMaintenance(trustedInput);
 const report=review.report,reviewFiles=await appendOrthographicViews(raw,[locator,...review.files]);
 for(const f of reviewFiles)if(await sha256(f.content)!==f.sha256)throw new RangeError('native review file digest mismatch');
 return buildMixedMaintenanceResult(toolId,report,reviewFiles,expected,manifest);
}
function buildMixedMaintenanceResult(toolId,report,reviewFiles,expected,manifest){
 const tableRows=[...report.checks.map(c=>({objectId:c.objectId,kind:c.kernel,status:c.status})),...report.unreviewed.map(c=>({objectId:c.objectId,kind:c.category??c.kernel??'unknown',status:c.reason})),...report.unselectedModeledObjects.map(c=>({objectId:c.objectId,kind:c.category,status:c.reason}))];
 const issues=tableRows.filter(r=>r.status!=='clear-for-declared-envelope').map((r,i)=>({id:'maintenance-'+i,severity:r.status==='not-selected-for-review'?'review':'error',message:r.objectId+'：'+r.status}));
 return {toolId,discipline:'interiors',version:'1.0.0',status:report.selectedScopeClear?'calculated':'requires-correction',results:{report,reviewFiles,upstream:{...expected,knownSubtotal:manifest.knownSubtotal,coordinatedSelectedFinishTotal:manifest.coordinatedSelectedFinishTotal??null}},tables:[{id:'mixed-maintenance',title:'所选检修包络与未审对象',columns:[{key:'objectId',label:'对象ID'},{key:'kind',label:'类型'},{key:'status',label:'判定'}],rows:tableRows}],diagrams:[],issues,limitations,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false};
}
