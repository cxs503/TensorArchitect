/**
 * Execute every shipped building type and architecture-study conversion.
 * This is a software/preset acceptance record, never a building-code approval.
 * A reviewed negative research fixture remains a failed design and is matched
 * by case ID plus exact check ID/code/source, not by a permissive error count.
 */
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {
  BUILDING_FAMILIES, TYPOLOGY_AXES, resolveBuildingProfile,
  createProjectForType, evaluateTypeRequirements
} from '../dist/core/building-types.js';
import {ARCHITECTURE_CASES} from '../dist/core/architecture-cases.js';
import {
  createMassingStudy, createBuildingFromStudy, massingMesh,
  MASSING_STRATEGIES
} from '../dist/core/architecture-massing.js';
import {analyzeBuildingProject} from '../dist/core/building-project.js';
import {analyzeBuildingDesignQuality} from '../dist/core/building-quality.js';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const sha256=value=>createHash('sha256').update(value).digest('hex');
const signature=check=>JSON.stringify([check.id,check.code??null,check.source??null]);
const signatures=checks=>checks.map(signature).sort();
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const counts=checks=>checks.reduce((result,check)=>{
  result[check.status]=(result[check.status]??0)+1;return result;
},{pass:0,fail:0,warning:0,pending:0,'not-applicable':0});

const projectFailure=code=>({id:code+':',code,source:'project-requirement'});
const research=(codes=[])=>Object.freeze({
  mode:codes.length?'expected-design-failure':'research-draft',
  expectedFailures:Object.freeze(codes.map(projectFailure)),
  reason:codes.length
    ? 'Original teaching massing retains its chosen envelope and fixed study site. Listed project-control conflicts must remain visible; this fixture is not a conforming design.'
    : 'Original teaching composition and its converted draft are software fixtures, with professional review still pending.',
  engineeringApproved:false
});

/** Explicitly reviewed defaults; legitimate changes require reviewing this list. */
export const RESEARCH_PRESET_EXPECTATIONS=Object.freeze({
  'villa-savoye':research(),
  'fallingwater':research(),
  'unite-marseille':research(['height','floor-area-ratio']),
  'sesc-pompeia':research(['floor-area-ratio','coverage']),
  'centre-pompidou':research(['floor-area-ratio','coverage']),
  'sydney-opera-house':research(['coverage']),
  'guggenheim-bilbao':research(['floor-area-ratio','coverage']),
  'sendai-mediatheque':research(['floor-area-ratio']),
  'rolex-learning-center':research(['coverage']),
  'twa-flight-center':research(['coverage']),
  'therme-vals':research(),
  'bibliotheca-alexandrina':research(['floor-area-ratio','coverage']),
  'marina-bay-sands':research(['height','floor-area-ratio','coverage']),
  'hsbc-hong-kong':research(['height','floor-area-ratio','coverage']),
  'salk-institute':research(['floor-area-ratio','coverage']),
  'fagus-factory':research(['coverage']),
  'paimio-sanatorium':research(['floor-area-ratio','coverage']),
  'lotus-temple':research(['coverage']),
  'beijing-national-stadium':research(['floor-area-ratio','coverage']),
  'kew-palm-house':research(['coverage']),
  'markthal-rotterdam':research(['floor-area-ratio','coverage']),
  'burj-khalifa':research(['height','floor-area-ratio','coverage']),
  'pantheon-rome':research(['coverage']),
  'new-gourna':research(['coverage'])
});

const professionalPendingCodes=[
  'survey-review','statutory-planning','fire-review','accessibility',
  'structure','mep','construction-details'
];

/** Full state is retained even when its release acceptance fails. */
export function collectDesignPresetRecord(id,kind,project,extra={}){
  const analysis=analyzeBuildingProject(project);
  const requirements=evaluateTypeRequirements(project.designProfile,project);
  const quality=analyzeBuildingDesignQuality(project);
  return {
    id,kind,...extra,
    projectSHA256:sha256(JSON.stringify(project)),
    designProfile:project.designProfile,
    site:project.site,
    constraints:project.constraints,
    provenance:project.provenance,
    metrics:analysis.summary,
    projectCheckCounts:counts(analysis.checks),
    projectChecks:analysis.checks,
    typeRequirements:requirements,
    designQuality:quality,
    engineeringApproved:false
  };
}

/** Testable gate: unexpected additions AND disappeared expected failures block. */
export function validateDesignPresetRecord(record,expectation){
  const errors=[];
  const add=message=>errors.push(record.id+': '+message);
  if(!expectation){add('missing explicit acceptance expectation');return errors;}
  if(record.executionError){add('execution failed: '+record.executionError);return errors;}
  const failures=record.projectChecks.filter(check=>check.status==='fail');
  if(!same(signatures(failures),signatures(expectation.expectedFailures??[])))
    add('project failure set differs from the reviewed expectation: '+JSON.stringify({expected:signatures(expectation.expectedFailures??[]),actual:signatures(failures)}));
  if(record.metrics.geometryValid!==true||failures.some(check=>/(?:^|-)geometry$/.test(check.source??'')))add('geometry is invalid');
  if(record.typeRequirements.checks.some(check=>check.status==='fail'))add('type requirements failed');
  if(record.engineeringApproved!==false||record.metrics.engineeringApproved!==false||
      record.typeRequirements.engineeringApproved!==false||record.designQuality.engineeringApproved!==false||expectation.engineeringApproved!==false)
    add('a software fixture must never claim engineering approval');
  for(const code of professionalPendingCodes)
    if(!record.projectChecks.some(check=>check.code===code&&check.status==='pending'))add('missing professional pending state: '+code);
  for(const id of ['source.review','engineering.approval'])
    if(!record.typeRequirements.checks.some(check=>check.id===id&&check.status==='pending'))add('missing type pending state: '+id);
  if(record.designQuality.matchedRoomCount<=0||!Number.isFinite(record.designQuality.averageAbsoluteRelativeDeviationPercent))add('missing measured room quality');
  if(record.designQuality.status!=='pass'||record.designQuality.acceptance?.status!=='pass')
    add('measured programme count, use or target-area quality did not pass');
  if(expectation.mode==='type-default'&&record.provenance.kind!=='typology-concept')add('default type provenance changed');
  if(expectation.mode==='type-default'&&!/合成场地假设/.test(record.provenance.note))add('synthetic site derivation is not disclosed');
  if(expectation.mode!=='type-default'&&record.sourceStudy?.engineeringApproved!==false)add('research model boundary is missing');
  return errors;
}

function sourceIdentity(sourceRevision){
  const files=[
    ...fs.readdirSync(path.join(root,'dist/core')).filter(name=>name.endsWith('.js')).map(name=>'dist/core/'+name),
    'scripts/validate-design-presets.mjs',
    'scripts/release.mjs','package.json','.github/workflows/verify.yml',
    'tests/design-presets.test.mjs','tests/building-types.test.mjs'
  ].sort();
  const sourceHashes=Object.fromEntries(files.map(file=>[file,sha256(fs.readFileSync(path.join(root,file)))]));
  const git=args=>{const r=spawnSync('git',args,{cwd:root,encoding:'utf8'});return r.status===0?r.stdout.trim():null;};
  // Generated evidence can change during a release. Only execution inputs and
  // acceptance policy determine whether this record's source is dirty.
  const gitCommit=git(['rev-parse','HEAD']),state=git(['status','--porcelain','--untracked-files=normal','--',...files]);
  const sourceDirty=state===null?null:Boolean(state),sourceContentSHA256=sha256(JSON.stringify(sourceHashes));
  return {sourceRevision:sourceRevision??process.env.SOURCE_REVISION??process.env.GITHUB_SHA??
    (gitCommit?gitCommit+(sourceDirty?'+dirty':''):'source-'+sourceContentSHA256),gitCommit,sourceDirty,sourceContentSHA256,sourceHashes};
}

export function auditDesignPresets({sourceRevision,version,generatedAt=new Date().toISOString()}={}){
  const identity=sourceIdentity(sourceRevision);
  const types=[],cases=[],gateErrors=[];
  const typeExpectation={mode:'type-default',expectedFailures:[],engineeringApproved:false};
  for(const family of BUILDING_FAMILIES)for(const type of family.types){
    let record;
    try{
      const profile=resolveBuildingProfile({typeId:type.id});
      record=collectDesignPresetRecord(type.id,'type-default',createProjectForType(profile),{familyId:family.id});
    }catch(error){record={id:type.id,kind:'type-default',familyId:family.id,executionError:error.message,
      executionCode:error.code??null,diagnostics:error.diagnostics??null,engineeringApproved:false};}
    const errors=validateDesignPresetRecord(record,typeExpectation);
    record.acceptance={status:errors.length?'failed':'passed',expectation:typeExpectation,errors,engineeringApproved:false};
    types.push(record);gateErrors.push(...errors);
  }
  const catalogueIds=new Set(ARCHITECTURE_CASES.map(item=>item.id));
  for(const id of Object.keys(RESEARCH_PRESET_EXPECTATIONS))if(!catalogueIds.has(id))gateErrors.push(id+': stale research expectation; catalogue entry is absent');
  for(const item of ARCHITECTURE_CASES){
    let record;
    try{
      const study=createMassingStudy(item),mesh=massingMesh(study);
      if(mesh.vertices.some(vertex=>vertex.some(value=>!Number.isFinite(value))))throw new Error('non-finite study geometry');
      record=collectDesignPresetRecord(item.id,'research-conversion',createBuildingFromStudy(study),{
        familyId:item.familyId,
        sourceStudy:{strategy:study.strategy,parameters:study.parameters,provenance:study.provenance,
          engineeringApproved:mesh.engineeringApproved,vertexCount:mesh.vertices.length,faceCount:mesh.faces.length}
      });
    }catch(error){record={id:item.id,kind:'research-conversion',executionError:error.message,
      executionCode:error.code??null,diagnostics:error.diagnostics??null,engineeringApproved:false};}
    const expectation=RESEARCH_PRESET_EXPECTATIONS[item.id],errors=validateDesignPresetRecord(record,expectation);
    record.acceptance={status:errors.length?'failed':'passed',expectation:expectation??null,errors,engineeringApproved:false};
    cases.push(record);gateErrors.push(...errors);
  }
  const all=[...types,...cases];
  const maxDeviation=records=>{
    const measured=records.map(record=>record.designQuality?.maxAbsoluteRelativeDeviationPercent).filter(Number.isFinite);
    return measured.length?Math.max(...measured):null;
  };
  return {
    schemaVersion:1,kind:'executed-design-preset-validation',
    version:version??JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8')).version,
    generatedAt,execution:'this-release',...identity,
    scope:'All shipped default type projects and original research-study conversions. Software acceptance and explicit negative fixtures only; no statutory, professional or receiving-application approval.',
    counts:{families:BUILDING_FAMILIES.length,types:types.length,axes:Object.keys(TYPOLOGY_AXES).length,cases:cases.length,strategies:MASSING_STRATEGIES.length},
    summary:{
      executed:all.length,
      accepted:all.filter(record=>record.acceptance.status==='passed').length,
      typesWithProjectFailures:types.filter(record=>record.projectCheckCounts?.fail>0).length,
      researchWithProjectFailures:cases.filter(record=>record.projectCheckCounts?.fail>0).length,
      presetsWithQualityFailure:all.filter(record=>record.designQuality?.status!=='pass').length,
      typesMaximumTargetAreaDeviationPercent:maxDeviation(types),
      researchMaximumTargetAreaDeviationPercent:maxDeviation(cases),
      pendingProfessionalChecks:all.reduce((sum,record)=>sum+(record.projectCheckCounts?.pending??0),0)
    },
    gate:{status:gateErrors.length?'failed':'passed',errors:gateErrors},
    types,cases,engineeringApproved:false
  };
}

/** Write failure evidence before reporting failure, to keep CI diagnosis inspectable. */
export function writeDesignPresetValidation({output='docs/design-presets-validation.json',...options}={}){
  const report=auditDesignPresets(options),filename=path.resolve(root,output);
  fs.mkdirSync(path.dirname(filename),{recursive:true});
  const bytes=JSON.stringify(report,null,2)+'\n';fs.writeFileSync(filename,bytes);
  return {report,source:path.relative(root,filename).replaceAll(path.sep,'/'),sha256:sha256(bytes)};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
  const args=process.argv.slice(2);
  if(args.length&&!(args.length===2&&args[0]==='--output'))throw new Error('Usage: node scripts/validate-design-presets.mjs [--output path]');
  const {report,source,sha256:artifactSHA256}=writeDesignPresetValidation({output:args[1]??'docs/design-presets-validation.json'});
  console.log(JSON.stringify({status:report.gate.status,source,artifactSHA256,sourceRevision:report.sourceRevision,counts:report.counts,summary:report.summary,errors:report.gate.errors}));
  if(report.gate.status!=='passed')process.exitCode=1;
}
