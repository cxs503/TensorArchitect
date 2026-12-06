// Reproduce delivery checks for the exact three candidates returned by the live call.
// This script does not call a model, change runtime sources, or change the live record.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {normalizeBuildingProject,analyzeBuildingProject} from '../dist/core/building-project.js';
import {createBuildingDelivery,serializeBuildingProject} from '../dist/core/building-io.js';
import {analyzeBuildingDesignQuality} from '../dist/core/building-quality.js';
import {deriveStairGeometry} from '../dist/core/building-stairs.js';

const root=path.resolve(import.meta.dirname,'..');
const fixtures=path.join(root,'examples/live-validation-v06');
const base=path.join(root,'artifacts/live-building-v06');
const directory=path.join(base,'independent-deliveries');
const startedAt=new Date().toISOString();
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const jsonHash=value=>hash(JSON.stringify(value));
const read=name=>JSON.parse(fs.readFileSync(path.join(fixtures,name),'utf8'));
const inputFiles=['request.json','generation.json','validation.json'];
const inputSHA256=Object.fromEntries(inputFiles.map(name=>[name,hash(fs.readFileSync(path.join(fixtures,name)))]));
const request=read('request.json'),generation=read('generation.json'),live=read('validation.json');
assert.equal(generation.kernelVersion,'0.6.0');
assert.equal(generation.alternatives.length,3);
assert.equal(new Set(generation.alternatives.map(a=>a.id)).size,3);
assert.equal(jsonHash({summary:generation.summary,kernelVersion:generation.kernelVersion,alternatives:generation.alternatives}),generation.run.outputHash);
for(const [file,expected] of Object.entries(live.sourceHashes))
  assert.equal(hash(fs.readFileSync(path.join(root,file))),expected,'source changed after the live call: '+file);
const requiredProgram=[
  {id:'P-education-primary-class',count:4,targetArea:68},
  {id:'P-education-primary-specialist',count:2,targetArea:90},
  {id:'P-education-primary-staff',count:1,targetArea:48},
  {id:'P-education-primary-service',count:1,targetArea:40}
];
for(const required of requiredProgram){
  const actual=request.project.program.find(p=>p.id===required.id);
  assert.ok(actual);assert.equal(actual.count,required.count);
  assert.equal(actual.targetArea,required.targetArea);assert.equal(actual.minArea,required.targetArea);
}
assert.deepEqual(request.project.levels.map(level=>level.height),[3.8,3.8]);
fs.mkdirSync(directory,{recursive:true});
const candidates=[];
for(const returned of generation.alternatives){
  assert.match(returned.id,/^[A-Za-z0-9_-]+$/);
  assert.equal(returned.source,'model-generated');assert.equal(returned.applicable,true);
  const project=normalizeBuildingProject(returned.project),analysis=analyzeBuildingProject(project);
  for(const field of ['site','buildings','levels','program','constraints','brief','designProfile'])
    assert.deepEqual(project[field],request.project[field],'model changed authoritative controls: '+field);
  assert.deepEqual(analysis,returned.analysis,'returned checks no longer reproduce');
  assert.equal(analysis.summary.errorCount,0);assert.equal(analysis.summary.engineeringApproved,false);
  const quality=analyzeBuildingDesignQuality(project);
  assert.deepEqual(quality,returned.designQuality);assert.equal(quality.status,'pass');
  const measuredPrograms=requiredProgram.map(requirement=>{
    const spaces=project.spaces.filter(space=>space.programId===requirement.id);
    assert.equal(spaces.length,requirement.count);
    const areas=spaces.map(space=>({id:space.id,name:space.name,levelId:space.levelId,width:space.width,depth:space.depth,areaM2:space.width*space.depth}));
    for(const area of areas)assert.ok(Math.abs(area.areaM2-requirement.targetArea)<=1e-5,'target mismatch: '+area.id);
    return {...requirement,actualCount:spaces.length,rooms:areas};
  });
  const stairGeometry=deriveStairGeometry(project);
  assert.equal(stairGeometry.summary.geometryComplete,true);
  assert.equal(stairGeometry.stairs.length,2);
  const stairs=stairGeometry.stairs.map(stair=>{
    assert.ok(Math.abs(stair.rise-3.8)<1e-10);assert.equal(stair.riserCount,22);
    assert.equal(stair.flights.length,2);assert.equal(stair.engineeringApproved??false,false);
    return {id:stair.id,kind:stair.kind,fromLevelId:stair.fromLevelId,toLevelId:stair.toLevelId,
      rise:stair.rise,riserCount:stair.riserCount,riserHeight:stair.riserHeight,treadDepth:stair.treadDepth,
      flightWidth:stair.flightWidth,flights:stair.flights.length,landings:stair.landings.length,
      opening:stair.opening};
  });
  const folder=path.join(directory,returned.id);fs.mkdirSync(folder,{recursive:true});
  const delivery=await createBuildingDelivery(project,{sourceRevision:live.sourceRevision});
  assert.equal(delivery.manifest.engineeringApproved,false);
  const projectText=serializeBuildingProject(project);
  assert.equal(delivery.manifest.projectSHA256,hash(projectText));
  const zipFile=path.join(folder,'delivery.zip'),reportFile=path.join(folder,'independent-file-validation.json');
  fs.writeFileSync(zipFile,delivery.bytes);
  fs.writeFileSync(path.join(folder,'returned-project.tensorarchitect-building.json'),projectText);
  const run=spawnSync(process.env.PYTHON||'python',[
    'scripts/validate-building-files.py','--zip',zipFile,'--output',reportFile,'--require-ifc'
  ],{cwd:root,encoding:'utf8',maxBuffer:4*1024*1024});
  fs.writeFileSync(path.join(folder,'independent-reader.log'),(run.stdout??'')+(run.stderr??''));
  assert.equal(run.status,0,returned.id+': '+(run.stderr||run.stdout||run.error?.message));
  const report=JSON.parse(fs.readFileSync(reportFile,'utf8'));
  assert.equal(report.status,'passed');assert.equal(report.ifc.status,'passed');assert.equal(report.ifc.schemaErrors,0);
  assert.equal(report.zipSHA256,hash(delivery.bytes));
  assert.equal(report.stairs.modeledConnections,2);assert.equal(report.ifc.stairVoidChecks,2);
  assert.equal(report.ifc.counts.IfcStair,2);assert.equal(report.ifc.counts.IfcStairFlight,4);
  candidates.push({id:returned.id,name:returned.name,status:'passed',parameters:returned.parameters,
    returnedCandidateJSONSHA256:jsonHash(returned.project),projectSHA256:hash(projectText),
    controlsUnchanged:true,measuredPrograms,areaEqualityToleranceM2:1e-5,
    designQuality:quality,analysisSummary:analysis.summary,stairs,
    delivery:{path:path.relative(root,zipFile),sha256:hash(delivery.bytes),bytes:delivery.bytes.byteLength,
      stage:delivery.manifest.stage,engineeringApproved:delivery.manifest.engineeringApproved},
    independentReport:{path:path.relative(root,reportFile),sha256:hash(fs.readFileSync(reportFile)),
      status:report.status,files:report.files,zipCRC:report.zipCRC,fileSHA256:report.fileSHA256,
      objStatus:report.obj.status,svgStatus:report.svg.status,csvStatus:report.csv.status,
      ifc:{status:report.ifc.status,reader:report.ifc.reader,readerVersion:report.ifc.readerVersion,
        schema:report.ifc.schema,schemaErrors:report.ifc.schemaErrors,counts:report.ifc.counts,
        actualGeometryShapes:report.ifc.actualGeometryShapes,
        wallBooleanVolumeChecks:report.ifc.wallBooleanVolumeChecks.length,
        spaceAreaChecks:report.ifc.spaceAreaChecks.length,
        stairPartChecks:report.ifc.stairPartChecks.length,stairVoidChecks:report.ifc.stairVoidChecks,
        professionalApplicationAcceptance:report.ifc.professionalApplicationAcceptance}},
    professionalPendingChecks:analysis.checks.filter(check=>check.status==='pending'),engineeringApproved:false});
}
for(const name of inputFiles)
  assert.equal(hash(fs.readFileSync(path.join(fixtures,name))),inputSHA256[name],'saved live evidence was modified');
const result={schemaVersion:1,kind:'independent-live-candidate-delivery-validation',status:'passed',
  isRealProject:false,version:live.version,sourceRevision:live.sourceRevision,
  sourceContentSHA256:live.sourceContentSHA256,startedAt,completedAt:new Date().toISOString(),
  execution:'actual-returned-candidates-exported-and-independently-parsed',
  modelRequestsPerformed:0,sourceHashVerification:'matched-all-live-record-inputs',
  liveRun:{id:generation.run.id,provider:generation.run.provider,model:generation.run.model,
    completedAt:generation.run.completedAt,outputHash:generation.run.outputHash,outputHashVerified:true},
  inputArtifactsSHA256:inputSHA256,
  inputDirectory:'examples/live-validation-v06',
  independentValidator:{path:'scripts/validate-building-files.py',sha256:hash(fs.readFileSync(path.join(root,'scripts/validate-building-files.py')))},
  reproducer:{path:'scripts/validate-building-live-deliveries.mjs',sha256:hash(fs.readFileSync(path.join(root,'scripts/validate-building-live-deliveries.mjs')))},
  reproducibleCommand:'node scripts/validate-building-live-deliveries.mjs',
  candidates,engineeringApproved:false,
  limitations:[
    'Uses the exact three candidates returned by the recorded real model call; no substitute candidate or additional model request was used.',
    'The school brief is synthetic and is not evidence of an authorized real building project.',
    'IfcOpenShell schema/OCC geometry checks and file consistency do not constitute Revit/ArchiCAD acceptance or professional sign-off.',
    'Stair treads, landings and slab openings use the disclosed software basis; structure, railings, fire safety and statutory compliance remain pending.'
  ]};
const output=path.join(base,'independent-delivery-validation.json');
fs.writeFileSync(output,JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify({status:result.status,output:path.relative(root,output),candidates:candidates.map(candidate=>({id:candidate.id,name:candidate.name,status:candidate.status,zipSHA256:candidate.delivery.sha256,ifcShapes:candidate.independentReport.ifc.actualGeometryShapes,ifcStairs:candidate.independentReport.ifc.counts.IfcStair,spaceAreas:candidate.measuredPrograms.map(program=>({count:program.actualCount,target:program.targetArea,actual:program.rooms.map(room=>room.areaM2)}))}))}));
